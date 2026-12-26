/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { AGENT_SESSION_HOOKS } from '../../api/project.js';
import {
  digestCandidateBase,
  prepareCandidateChanges,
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
import {
  candidateScopeOf,
  checkedRepairSource,
  sourceMutationDenial,
} from '../source-authority.js';
import { createSourceJournal } from './source-journal.js';

// Private host entry for a repair that this binding simulated and retained.
// The host reads the input digest from the record of checkedRepairSource, and
// keeps it to repeat the request. No agent operation reaches this function.
export async function applyRetainedRepair(
  { session, binding, adapter },
  request,
) {
  // A session or binding without a source has no authority either, and
  // applyCheckedCandidate refuses it before it uses these readers.
  return applyCheckedCandidate(
    { session, binding, adapter, ...checkedRepairSource(session, binding) },
    request,
  );
}

/**
 * Private consumer of the Project Service's checked record. resolveCandidate
 * reads the owner's retained record for this binding, never a request payload
 * or a portable receipt. applyRetainedRepair above supplies it from the
 * candidate manager. The write advances no revision and publishes nothing.
 *
 * The host qualifies the adapter for the owner's disk store, where replacing
 * one path must preserve the contents of other paths. Its dependency reader
 * observes the current compiler identity (including dependency
 * resolution). Those inputs must be immutable during apply or covered by the
 * same lease as source mutations. Both readers are read-only and run inside
 * the owner step and the storage lease.
 *
 * Known limit: no deadline covers the adapter or the readers. One that never
 * settles keeps the owner queue and the storage lease blocked.
 */
export async function applyCheckedCandidate(
  {
    session,
    binding,
    adapter,
    resolveCandidate,
    readCompilerDigest,
    bindingId,
  },
  { sequence, candidateId, inputDigest, capability },
) {
  function authorize() {
    const denial = sourceMutationDenial(binding, session, capability);
    if (denial != null) throw new CandidateInputError(denial);
  }
  authorize();
  if (
    typeof candidateId !== 'string' ||
    candidateId.length === 0 ||
    candidateId.length > 128 ||
    typeof inputDigest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(inputDigest)
  ) {
    throw new CandidateInputError('candidate-mismatch');
  }
  const requestDigest = digestCandidateData([
    session.projectId,
    session.sessionId,
    candidateId,
    inputDigest,
    // Historical receipts must remain scoped after the retained record expires.
    ...(bindingId == null ? [] : [bindingId]),
  ]);
  const journal = createSourceJournal(adapter);
  return session[AGENT_SESSION_HOOKS].candidateApplyStep((captureBase) =>
    journal.runChecked(
      { sequence, requestDigest },
      async (readDigest) => {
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
          inputDigest !== candidate.inputDigest ||
          digestCandidateBase(base, compilerDigest) !== baseDigest ||
          digestCandidateData(evidence) !== evidenceDigest ||
          digestCandidateData(candidate.payload) !== candidate.payloadDigest
        ) {
          throw new CandidateInputError('candidate-mismatch');
        }

        const current = captureBase(base.revision);
        // baseDigest covers only the declared identities. Compare the whole
        // captured base so that no other field can differ from the check.
        if (digestCandidateData(current) !== digestCandidateData(base))
          throw new CandidateInputError('base-diverged');
        const prepared = prepareCandidateChanges(current, candidate.changes);
        if (
          prepared.changeHash !== candidate.changeHash ||
          digestCandidateData([baseDigest, prepared.changeHash]) !== inputDigest
        ) {
          throw new CandidateInputError('candidate-mismatch');
        }
        for (const change of prepared.changes) {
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
        if ((await readCompilerDigest()) !== compilerDigest)
          throw new CandidateInputError('compiler-identity-mismatch');
        if (
          resolveCandidate(candidateId) !== candidate ||
          candidate.state !== 'checked'
        ) {
          throw new CandidateInputError('unknown-candidate');
        }
        const { rootDir } = decodeCandidateData(current.config);
        const verified = verifyCandidateEvidence(rootDir, evidence, fs);
        if (!verified.verified)
          throw new CandidateInputError(verified.reason, verified.paths);

        const reads = createCandidateReadSet(current, fs);
        const replacements = reads.preconditions(prepared.changes);
        return prepared.changes.map(({ path, expectedSha256 }) => {
          // A replacement may not write through an alias. The preimage needs no
          // check of its encoding: the owner digests decoded text and the read
          // set digests bytes, so a source that is not UTF-8 has diverged.
          if (reads.observe(path).real !== path)
            throw new CandidateInputError('unsupported-source-edit', [path]);
          return { path, expectedSha256, content: replacements[path] };
        });
      },
      authorize,
    ),
  );
}
