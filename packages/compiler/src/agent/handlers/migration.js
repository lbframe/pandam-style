/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  AgentCodes,
  AgentError,
  classifyError,
} from '../../protocol/envelope.js';
import { Codes } from '../../protocol/diagnostics.js';
import { DENIAL_REASONS } from '../capabilities.js';
import { classifyCandidate } from './candidate.js';
import { diagnosticEntry, MAX_DIAGNOSTICS } from './extension.js';
import { pack } from './pages.js';
import { applyChecked } from './repair.js';

// The reasons of a plan that no candidate operation has.
const refusals = {
  'invalid-batch': ['invalid-input', AgentCodes.INVALID_REQUEST],
  'version-pair': ['unsupported-capability', AgentCodes.OPERATION_UNSUPPORTED],
  'source-precondition': ['stale-revision', Codes.STALE_REVISION],
  'retained-candidate-capacity': ['limit-exceeded', AgentCodes.LIMIT_EXCEEDED],
  ...Object.fromEntries(
    [
      'out-of-scope',
      'uncovered-source',
      'unresolved-source',
      'unsupported-source-edit',
      'ambiguous-candidate-evidence',
      'candidate-mismatch',
      'candidate-not-accepted',
    ].map((reason) => [
      reason,
      ['constraint-violation', AgentCodes.CANDIDATE_REJECTED],
    ]),
  ),
  ...Object.fromEntries(
    DENIAL_REASONS.map((reason) => [
      reason,
      ['denied-access', AgentCodes.ACCESS_DENIED],
    ]),
  ),
};

function refusal(reason) {
  if (!Object.hasOwn(refusals, reason)) return classifyCandidate(reason);
  const [outcome, code] = refusals[reason];
  return classifyError(
    new AgentError({
      outcome,
      code,
      reason,
      stage: 'execution',
      capability: outcome === 'denied-access' ? 'grant:simulate' : null,
    }),
  );
}

/**
 * `migration.plan`: checks a batch that the agent wrote as an isolated
 * candidate. It writes nothing. Only a valid batch has an id that
 * `migration.apply` takes.
 */
export async function migrationPlan(ctx) {
  const { migration, reasonOf, sources } = ctx.binding.candidateScope;
  let planned;
  let known = null;
  try {
    planned = await migration.plan(ctx.input, {
      beforeStart: ctx.beforeStart,
      capability: ctx.capability,
      signal: ctx.signal,
    });
  } catch (error) {
    known = reasonOf(error);
    if (known == null) throw error;
  }
  const { identities } = await ctx.hooks.candidateFinish(() => null);
  if (planned == null) return { identities, classified: refusal(known) };
  const { planId, verdict, reason, diagnostics, files, gaps } = planned;
  // Each list says how many entries it has, so a small response cuts it openly.
  const declared = pack(ctx, {
    records: gaps,
    offset: 0,
    total: gaps.length,
  });
  const shown = pack(ctx, {
    records: diagnostics.slice(0, MAX_DIAGNOSTICS).map(diagnosticEntry),
    offset: 0,
    total: diagnostics.length,
  });
  const { fromVersion, toVersion } = ctx.input;
  const state =
    reason != null ? 'refused' : planId == null ? 'no-edits' : 'checked';
  const canApply = sources.available && ctx.grants.includes('mutate-sources');
  return {
    identities,
    classified: reason == null ? undefined : refusal(reason),
    result: {
      state,
      planId,
      planDigest: planId == null ? null : planned.planDigest,
      baseRevision: planned.revision,
      fromVersion,
      toVersion,
      files,
      gaps: { total: gaps.length, entries: declared.records },
      verdict,
      diagnostics: { total: diagnostics.length, entries: shown.records },
      next: [
        {
          step: {
            refused: 'plan-again',
            'no-edits': 'report',
            checked: canApply ? 'apply-plan' : 'edit-source',
          }[state],
        },
      ],
    },
  };
}

/** `migration.apply`: writes the checked edits of a plan, and nothing else. */
export async function migrationApply(ctx) {
  const { migration } = ctx.binding.candidateScope;
  const answer = await applyChecked(
    ctx,
    (options) => migration.apply(ctx.input, options),
    { 'propose-again': 'plan-again', 'refresh-diagnostics': 'plan-again' },
  );
  return { ...answer, result: { planId: ctx.input.planId, ...answer.result } };
}
