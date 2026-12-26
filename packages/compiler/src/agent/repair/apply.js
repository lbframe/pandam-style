/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { AGENT_SESSION_HOOKS } from '../../api/project.js';
import {
  digestCandidateBase,
  logicalPath,
  prepareCandidateChanges,
  withDefinitionSource,
} from '../../project/candidate/base.js';
import {
  CandidateInputError,
  decodeCandidateData,
  digestCandidateData,
} from '../../project/candidate/identity.js';
import {
  createCandidateReadSet,
  verifyCandidateEvidence,
} from '../../project/candidate/read-set.js';
import { MAX_SOURCE_FILES } from '../schemas.js';
import {
  candidateScopeOf,
  checkedRepairSource,
  sourceMutationDenial,
} from '../source-authority.js';
import { createSourceJournal } from './source-journal.js';
import { SourceStoreError, withDeadline } from './source-write-adapter.js';

// Above the longest identity pass that the default limits of a worker allow.
const COMPILER_DEADLINE_MS = 60_000;
// The operation that names its files one by one keeps a smaller answer.
const MAX_REPAIR_FILES = 8;
const maxFilesOf = (name) =>
  name === 'migration.apply' ? MAX_SOURCE_FILES : MAX_REPAIR_FILES;

/** Names a request of an operation in the journal, for any owner. */
export const repairRequestDigest = (
  candidateId,
  name = 'repair.apply',
  planDigest = null,
) =>
  digestCandidateData([
    name,
    candidateId,
    ...(planDigest == null ? [] : [planDigest]),
  ]);

// Applies a repair that this binding simulated and retained, or the edit of the
// definition or the migration plan that it checked: `name` says which.
// `repair.apply` names the candidate and passes `rev` and `scope`.
// `migration.apply` passes the digest of its plan, which has the revision, and
// its own `preflight` compares both. A private caller passes the
// sequence and the input digest of the record instead, and keeps both to repeat
// its request.
export async function applyRetainedRepair(
  { session, binding, adapter },
  request,
  name = 'repair.apply',
) {
  // A session or binding without a source has no authority either, and
  // applyCheckedCandidate refuses it before it uses these readers.
  return applyCheckedCandidate(
    {
      session,
      binding,
      adapter,
      ...checkedRepairSource(session, binding, name),
      name,
    },
    request,
  );
}

/**
 * Private consumer of the Project Service's checked record. resolveCandidate
 * reads the owner's retained record for this binding, never a request payload
 * or a portable receipt. applyRetainedRepair above supplies it from the
 * candidate manager. The write advances no revision and publishes nothing: the
 * development host does both, as for any saved source.
 *
 * The host qualifies the adapter for the owner's disk store, where replacing
 * one path must preserve the contents of other paths. Its dependency reader
 * observes the current compiler identity (including dependency
 * resolution). Those inputs must be immutable during apply or covered by the
 * same lease as source mutations. Both readers are read-only and run inside
 * the owner step and the storage lease.
 *
 * The adapter and the compiler reader each have a deadline, so neither can keep
 * the owner queue and the storage lease blocked.
 */
export async function applyCheckedCandidate(
  {
    session,
    binding,
    adapter,
    resolveCandidate,
    readCompilerDigest,
    bindingId,
    preflight,
    name,
  },
  { sequence, candidateId, inputDigest, capability, rev, scope, planDigest },
) {
  function authorize() {
    const denial = sourceMutationDenial(
      binding,
      session,
      capability,
      name === 'extend.apply' ? ['extend-design-system'] : [],
    );
    if (denial != null) throw new CandidateInputError(denial);
  }
  authorize();
  const operation = rev !== undefined || name === 'migration.apply';
  if (
    typeof candidateId !== 'string' ||
    candidateId.length === 0 ||
    candidateId.length > 128 ||
    (!operation &&
      (typeof inputDigest !== 'string' || !/^[a-f0-9]{64}$/.test(inputDigest)))
  ) {
    throw new CandidateInputError('candidate-mismatch');
  }
  // Historical receipts must remain scoped after the retained record expires.
  // The one of the operation must also be found after a crash of the owner. Its
  // digest holds no session, and the journal compares the origin.
  const requestDigest = operation
    ? repairRequestDigest(candidateId, name, planDigest)
    : digestCandidateData([
        session.projectId,
        session.sessionId,
        candidateId,
        inputDigest,
        ...(bindingId == null ? [] : [bindingId]),
      ]);
  const journal = createSourceJournal(adapter);
  return session[AGENT_SESSION_HOOKS].candidateApplyStep((captureBase) =>
    journal.runChecked(
      operation
        ? { requestDigest, origin: { sessionId: session.sessionId, bindingId } }
        : { sequence, requestDigest },
      async (readDigest) => {
        // The errors of the owner say what is wrong with the revision.
        if (preflight != null)
          preflight({
            captureBase,
            capability,
            candidateId,
            planDigest,
            scope,
          });
        else if (operation) captureBase(rev);
        const candidate = resolveCandidate(candidateId);
        if (
          candidate == null ||
          candidate.id !== candidateId ||
          candidate.scope !== candidateScopeOf(binding)
        )
          throw new CandidateInputError('unknown-candidate');
        const { base, baseDigest, compilerDigest, evidence, evidenceDigest } =
          candidate;
        const verdict = candidate.payload?.verdict;
        if (
          candidate.state !== 'checked' ||
          evidence == null ||
          verdict?.complete !== true
        ) {
          throw new CandidateInputError('candidate-incomplete');
        }
        if (verdict.ok !== true)
          throw new CandidateInputError('candidate-invalid');
        if (
          typeof compilerDigest !== 'string' ||
          !/^[a-f0-9]{64}$/.test(compilerDigest) ||
          (!operation && inputDigest !== candidate.inputDigest) ||
          digestCandidateBase(base, compilerDigest) !== baseDigest ||
          digestCandidateData(evidence) !== evidenceDigest ||
          digestCandidateData(candidate.payload) !== candidate.payloadDigest
        ) {
          throw new CandidateInputError('candidate-mismatch');
        }

        // The base of an extension names the definition file as a source. The
        // digest of that file is read from the disk below, with the others.
        const { definitionSource } = base;
        const current = withDefinitionSource(
          captureBase(base.revision),
          definitionSource,
        );
        // baseDigest covers only the declared identities. Compare the whole
        // captured base so that no other field can differ from the check.
        if (digestCandidateData(current) !== digestCandidateData(base))
          throw new CandidateInputError('base-diverged');
        const prepared = prepareCandidateChanges(current, candidate.changes);
        if (
          prepared.changeHash !== candidate.changeHash ||
          digestCandidateData([baseDigest, prepared.changeHash]) !==
            candidate.inputDigest
        ) {
          throw new CandidateInputError('candidate-mismatch');
        }
        const { rootDir, roots } = decodeCandidateData(current.config);
        // The answer of the operation lists every file.
        if (operation && prepared.changes.length > maxFilesOf(name))
          throw new CandidateInputError('unsupported-source-edit');
        for (const change of prepared.changes) {
          if (scope != null && !scope.includes(change.path))
            throw new CandidateInputError('out-of-scope', [change.path]);
          const file = path.resolve(rootDir, change.path);
          if (
            change.path !== definitionSource?.path &&
            !roots.some((root) => logicalPath(root, file) !== null)
          )
            throw new CandidateInputError('outside-source-roots', [
              change.path,
            ]);
          if (
            change.kind !== 'edit' ||
            Object.hasOwn(current.hostSourceOverlays, change.path)
          ) {
            throw new CandidateInputError('unsupported-source-edit', [
              change.path,
            ]);
          }
        }
        for (const [file, digest] of Object.entries(current.sources)) {
          if (
            !Object.hasOwn(current.hostSourceOverlays, file) &&
            (await readDigest(file)) !== digest
          ) {
            throw new CandidateInputError('base-diverged', [file]);
          }
        }
        const compiler = await withDeadline(
          COMPILER_DEADLINE_MS,
          readCompilerDigest,
          () => new SourceStoreError('source-store-timeout'),
        );
        if (compiler !== compilerDigest)
          throw new CandidateInputError('compiler-identity-mismatch');
        if (
          resolveCandidate(candidateId) !== candidate ||
          candidate.state !== 'checked'
        ) {
          throw new CandidateInputError('unknown-candidate');
        }
        const verified = verifyCandidateEvidence(rootDir, evidence, fs);
        if (!verified.verified)
          throw new CandidateInputError(verified.reason, verified.paths);

        const reads = createCandidateReadSet(current, fs);
        const replacements = reads.preconditions(prepared.changes);
        return prepared.changes.map(({ path: file, expectedSha256 }) => {
          // A replacement may not write through an alias. The preimage needs no
          // check of its encoding: the owner digests decoded text and the read
          // set digests bytes, so a source that is not UTF-8 has diverged.
          if (reads.observe(file).real !== file)
            throw new CandidateInputError('unsupported-source-edit', [file]);
          return { path: file, expectedSha256, content: replacements[file] };
        });
      },
      authorize,
    ),
  );
}
