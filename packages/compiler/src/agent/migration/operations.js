/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import compilerManifest from '../../../package.json' with { type: 'json' };
import {
  applyCandidateEdits,
  prepareCandidateChanges,
} from '../../project/candidate/base.js';
import {
  CandidateInputError,
  hashCandidateBytes,
} from '../../project/candidate/identity.js';
import { createCandidateReadSet } from '../../project/candidate/read-set.js';
import { classifyError } from '../../protocol/envelope.js';
import { checkIsolated } from '../repair/isolated-check.js';
import { retainCheckedRepair } from '../source-authority.js';
import { preflightMigrationApply, prepareMigrationBatch } from './batch.js';

/**
 * The version pairs that this package declares. `none` is a file that does not
 * use PandamStyle yet. No other version was published with a migration.
 */
export const MIGRATION_PAIRS = Object.freeze([
  Object.freeze({ fromVersion: 'none', toVersion: compilerManifest.version }),
]);

const MAX_PLANS = 8;

const refuse = (reason) => {
  throw new CandidateInputError(reason);
};
const declaredPair = ({ fromVersion, toVersion }) =>
  MIGRATION_PAIRS.find(
    (pair) => pair.fromVersion === fromVersion && pair.toVersion === toVersion,
  );

// The batch holds whole texts. The agent sends edits by position, because a
// request cannot hold a page, and each one is applied to the text that it read.
function batchChanges(base, changes, scope) {
  if (changes.length === 0) return [];
  for (const { path } of changes) {
    if (!scope.includes(path)) refuse('out-of-scope');
    if (!Object.hasOwn(base.sources, path)) refuse('uncovered-source');
    if (Object.hasOwn(base.hostSourceOverlays, path))
      refuse('unsupported-source-edit');
  }
  if (new Set(changes.map(({ path }) => path)).size !== changes.length)
    refuse('invalid-batch');
  const reads = createCandidateReadSet(base, fs);
  const readSource = (path) => {
    try {
      return reads.readSource(path);
    } catch (error) {
      // The name leads to a file outside of the project.
      if (['outside-root', 'undeclared'].includes(error.reason))
        refuse('unsupported-source-edit');
      throw error;
    }
  };
  return prepareCandidateChanges(
    base,
    changes.map((change) => ({ kind: 'edit', ...change })),
  ).changes.map((change) => ({
    path: change.path,
    expectedSha256: change.expectedSha256,
    content: applyCandidateEdits(readSource(change.path), change),
  }));
}

// What an agent reads of a batch: the identities of its files, not their text.
const answer = ({ revision, planDigest, changes, gaps }, rest) => ({
  revision,
  planDigest,
  files: changes.map(({ path, expectedSha256, content }) => ({
    path,
    before: expectedSha256,
    after: hashCandidateBytes(content),
  })),
  gaps,
  ...rest,
});

/**
 * The compiler side of `migration.plan` and `migration.apply` for one binding.
 * The agent supplies the edits and the gaps, and nothing here adds one. The
 * plans are in memory and end with the binding.
 */
export function createMigrationOperations({ hooks, bindingOf, sources }) {
  const plans = new Map();
  // What the last plan left in the old styling, for measurement.collect.
  let lastPlan = null;

  function prepare(base, { fromVersion, toVersion, scope, changes, gaps }) {
    if (
      changes.length + gaps.length === 0 ||
      gaps.some(
        ({ declaration, reason }) =>
          declaration.trim() === '' || reason.trim() === '',
      )
    )
      refuse('invalid-batch');
    const batch = prepareMigrationBatch(
      base,
      {
        ...declaredPair({ fromVersion, toVersion }),
        changes: batchChanges(base, changes, scope),
        gaps,
      },
      { fromVersion, toVersion, scope },
    );
    if (batch.state === 'refused') refuse(batch.reason);
    return batch;
  }

  function planned(batch, rest) {
    lastPlan = Object.freeze({
      revision: batch.revision,
      declarations: batch.gaps.length,
      files: new Set(batch.gaps.map(({ path }) => path)).size,
    });
    return answer(batch, { reason: null, diagnostics: [], ...rest });
  }

  return Object.freeze({
    async plan(input, { capability, beforeStart, signal }) {
      const { rev, changes } = input;
      let batch;
      if (changes.length === 0) {
        beforeStart?.();
        batch = prepare(await hooks.candidateBase(rev), input);
        return planned(batch, { planId: null, verdict: null });
      }
      return checkIsolated(
        { hooks, binding: bindingOf(), beforeStart, signal },
        {
          capture: (owner) => {
            const base = owner.capture(rev);
            batch = prepare(base, input);
            return { base, proposalDigest: batch.planDigest };
          },
          changes: changes.map((change) => ({ kind: 'edit', ...change })),
          kind: { migration: true },
        },
        async ({ candidateId, check, checked: { reason, payload } }) => {
          if (payload == null) refuse(reason);
          const { verdict, diagnostics } = payload;
          if (reason != null)
            return answer(batch, {
              planId: null,
              verdict,
              reason,
              diagnostics,
            });
          const promotion = await retainCheckedRepair(
            bindingOf(),
            candidateId,
            check,
            { capability, signal },
          );
          if (promotion.status !== 'retained') refuse(promotion.reason);
          const planId = promotion.candidateId;
          plans.delete(planId);
          plans.set(planId, batch);
          if (plans.size > MAX_PLANS) plans.delete(plans.keys().next().value);
          return planned(batch, { planId, verdict, diagnostics });
        },
      );
    },

    /** Runs in the owner step of the write, under the lease of the store. */
    preflight(
      bindingKey,
      { captureBase, capability, candidateId, planDigest, scope },
    ) {
      const plan = plans.get(candidateId);
      if (plan == null) refuse('unknown-plan');
      let checked;
      try {
        checked = preflightMigrationApply(
          { bindingKey, capability, plan, captureBase },
          { planDigest, scope },
        );
      } catch (error) {
        // The plan holds the revision, so the request has none to correct.
        const { outcome, reason } = classifyError(error);
        if (outcome === 'stale-revision' && reason === 'revision-mismatch')
          refuse('plan-stale');
        throw error;
      }
      if (checked.state === 'refused') refuse(checked.reason);
    },

    apply: ({ planId, planDigest, scope }, options) =>
      sources
        .run(
          { proposalId: planId, planDigest, scope },
          options,
          'migration.apply',
        )
        .catch((error) => {
          // The record of the check expired before the plan.
          if (error?.reason === 'unknown-candidate') refuse('unknown-plan');
          throw error;
        }),

    lastPlan: () => lastPlan,
    clear() {
      plans.clear();
      lastPlan = null;
    },
  });
}
