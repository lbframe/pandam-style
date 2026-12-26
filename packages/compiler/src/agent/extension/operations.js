/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { addressKey } from '../../design-system/semantics/schema.js';
import {
  isLogicalPath,
  logicalPath,
  withDefinitionSource,
} from '../../project/candidate/base.js';
import {
  CandidateInputError,
  digestCandidateData,
} from '../../project/candidate/identity.js';
import { sameRevisionIdentity } from '../../protocol/identities.js';
import { candidateScopeOf, retainCheckedRepair } from '../source-authority.js';

const MAX_RESULTS = 32;
// Each count reads the usage index of the revision in a step of its own.
const MAX_COUNTED = 256;
const ORDER = ['removed', 'changed', 'added'];

const refuse = (reason) => {
  throw new CandidateInputError(reason);
};

// Keeps the last entries only. An evicted one and an unknown one are the same.
function remember(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_RESULTS) map.delete(map.keys().next().value);
}

/**
 * The compiler side of `extend.check`, `extend.apply` and `extend.result` for
 * one binding (AG-07.1 §3.13). `definitionFile` comes from the host, never from
 * a request. What it keeps is in memory and ends with the binding.
 */
export function createExtensionOperations({
  hooks,
  bindingOf,
  sources,
  definitionFile,
}) {
  const { rootDir, outDir } = hooks.paths();
  const absolute =
    definitionFile == null ? null : path.resolve(rootDir, definitionFile);
  const name = absolute == null ? null : logicalPath(rootDir, absolute);
  const file =
    name != null && isLogicalPath(name) && logicalPath(outDir, absolute) == null
      ? name
      : null;
  // The answers for the requesters, by request digest.
  const results = new Map();
  // The identities of the checks, for the answers of extend.apply.
  const checks = new Map();

  // One step of the owner, then the wait for its worker outside of it.
  async function run(beforeStart, start) {
    const { value } = await hooks.candidateStart(beforeStart, start);
    let result = value;
    if (value?.pending != null) {
      const outcome = await value.pending;
      result = (
        await hooks.candidateFinish((revision) =>
          value.finish(revision, outcome),
        )
      ).value;
    }
    return result;
  }

  async function withUsages(rev, entries, beforeStart) {
    const sorted = [...entries].sort(
      (left, right) => ORDER.indexOf(left.change) - ORDER.indexOf(right.change),
    );
    const counted = [];
    for (const [index, entry] of sorted.entries()) {
      let usages = null;
      if (entry.change !== 'added' && index < MAX_COUNTED) {
        const { value } = await hooks.impact(
          rev,
          {
            selector: { kind: 'address', address: entry.entity },
            scope: 'direct-compiler-sites',
            offset: 0,
            limit: 0,
          },
          beforeStart,
        );
        if (value.rejected == null)
          usages = {
            sites: value.total,
            complete: value.limitations.length === 0,
          };
      }
      counted.push({ ...entry, usages });
    }
    return counted;
  }

  async function inspect(
    { rev, edit, requestDigest, proposalDigest, target },
    { candidateId, changeHash },
    base,
    { capability, beforeStart, signal },
  ) {
    const scope = candidateScopeOf(bindingOf());
    const extension = { requestDigest, proposalDigest };
    const check = {
      extension,
      proposal: { proposalDigest, changeHash },
      capturedBaseDigest: digestCandidateData(base),
    };
    const { reason, payload, definitionCheck } = await run(null, (owner) =>
      owner
        .manager(scope, false)
        .operate(
          'check',
          { candidateId, changeHash },
          scope,
          owner.revision,
          signal,
          check,
        ),
    );
    if (definitionCheck == null || payload == null) refuse(reason);
    const { version: _version, sha256, vocabulary } = definitionCheck;
    const checked = {
      checkId: null,
      requestDigest,
      proposalDigest,
      baseRevision: base.revision,
      definition: { path: file, before: edit.expectedSha256, after: sha256 },
      verdict: { ok: payload.verdict.ok },
      diagnostics: payload.diagnostics,
      vocabulary:
        vocabulary == null
          ? null
          : await withUsages(rev, vocabulary, beforeStart),
    };
    const declared = (vocabulary ?? []).some(
      ({ change, entity }) =>
        change === 'added' && addressKey(entity) === addressKey(target),
    );
    const refused = reason ?? (declared ? null : 'target-not-declared');
    if (refused != null) return { ...checked, reason: refused };
    const promotion = await retainCheckedRepair(
      bindingOf(),
      candidateId,
      check,
      { capability, signal },
    );
    if (promotion.status !== 'retained') refuse(promotion.reason);
    return { ...checked, checkId: promotion.candidateId };
  }

  async function check(input, options) {
    if (file == null) refuse('definition-unavailable');
    const { rev, edit, requestDigest } = input;
    if (edit.path !== file) refuse('not-definition-file');
    const scope = candidateScopeOf(bindingOf());
    let base;
    const created = await run(options.beforeStart, (owner) => {
      base = withDefinitionSource(owner.capture(rev), {
        path: file,
        sha256: edit.expectedSha256,
      });
      return owner
        .manager(scope, true)
        .startCreate(base, [{ kind: 'edit', ...edit }], scope);
    });
    if (created.reason != null) refuse(created.reason);
    const { candidateId } = created.receipt;
    let checked;
    try {
      checked = await inspect(input, created.receipt, base, options);
    } finally {
      // The record that extend.apply takes is a separate one.
      await run(null, (owner) =>
        owner
          .manager(scope, false)
          ?.operate('discard', { candidateId }, scope, owner.revision),
      ).catch(() => {});
    }
    if (checked.checkId != null) remember(checks, checked.checkId, checked);
    // An evicted answer has no decision to add to, and nobody waits for it.
    const known = results.get(requestDigest);
    if (known != null)
      remember(results, requestDigest, {
        ...known,
        status: checked.checkId == null ? 'check-refused' : 'checked',
        reason: checked.reason ?? null,
        verdict: checked.verdict,
        vocabulary: checked.vocabulary,
      });
    return checked;
  }

  return Object.freeze({
    file,
    check,
    /** The decision of extend.propose, for the agent that asked. */
    propose(requestDigest, baseRevision, decision) {
      const known = results.get(requestDigest);
      // Repeating a proposal does not take a check back.
      if (
        decision.status === 'proposed' &&
        known != null &&
        known.status !== 'unresolved'
      )
        return;
      remember(results, requestDigest, {
        reason: null,
        reviewReason: null,
        proposalDigest: null,
        verdict: null,
        revision: null,
        publication: null,
        vocabulary: null,
        baseRevision,
        ...decision,
      });
    },
    decisionOf: (requestDigest) => results.get(requestDigest) ?? null,
    checkOf: (checkId) => checks.get(checkId) ?? null,
    apply: ({ rev, checkId }, options) =>
      sources.run({ rev, proposalId: checkId }, options, 'extend.apply'),
    applied(checkId, { state, reason, revision, ok, publication }) {
      const checked = checks.get(checkId);
      const known = results.get(checked?.requestDigest);
      if (known == null || known.status === 'applied') return;
      remember(results, checked.requestDigest, {
        ...known,
        status: state,
        reason,
        revision,
        verdict: ok == null ? null : { ok },
        publication,
      });
    },
    result(requestDigest, revision) {
      const known = results.get(requestDigest);
      if (known == null) return null;
      const open = ['proposed', 'checked', 'check-refused'].includes(
        known.status,
      );
      // An answer about an older revision needs a new request.
      return open && !sameRevisionIdentity(known.baseRevision, revision)
        ? { ...known, status: 'stale', vocabulary: null, verdict: null }
        : known;
    },
    clear() {
      results.clear();
      checks.clear();
    },
  });
}
