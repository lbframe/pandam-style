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
import {
  agentPage,
  continuation,
  envelopePage,
  pack,
  pageWindow,
  rejectRequest,
} from './pages.js';

const STATUSES = ['proposed', 'ambiguous', 'unsupported', 'consequence'];

// A simulation proves what the compiler accepts, and none of these.
const NOT_ESTABLISHED = [
  'visual-intent',
  'runtime-behaviour',
  'formatting-lint-and-types',
  'files-outside-compiler-coverage',
  'unsaved-editor-text',
];

const refusalCodes = {
  'invalid-input': AgentCodes.INVALID_REQUEST,
  'stale-revision': Codes.STALE_REVISION,
  'denied-access': AgentCodes.ACCESS_DENIED,
  'constraint-violation': AgentCodes.CANDIDATE_REJECTED,
  'unsupported-capability': AgentCodes.OPERATION_UNSUPPORTED,
  'limit-exceeded': AgentCodes.LIMIT_EXCEEDED,
  cancelled: AgentCodes.CANCELLED,
};

function refusal(outcome, reason) {
  const code =
    reason === 'session-closed' ? Codes.SESSION_CLOSED : refusalCodes[outcome];
  return code == null
    ? classifyCandidate(reason)
    : classifyError(
        new AgentError({
          outcome,
          code,
          reason,
          stage: 'execution',
          capability: outcome === 'denied-access' ? 'grant:simulate' : null,
        }),
      );
}

// The capture can refuse a base that no candidate could use. The reasons are
// those of `candidate.create`.
async function captured(ctx, run) {
  try {
    return await run(ctx.binding.candidateScope.repair);
  } catch (error) {
    const reason = ctx.binding.candidateScope.reasonOf(error);
    if (reason == null) throw error;
    return { refused: { classified: classifyCandidate(reason) } };
  }
}

/** `repair.propose`: a pure computation on the validated current revision. */
export async function repairPropose(ctx) {
  const response = await captured(ctx, (repair) =>
    repair.propose(ctx.input, {
      beforeStart: ctx.beforeStart,
      // The same ceiling for both views, so that they cut the same lists.
      maxEntryBytes: ctx.registry.views.compact.recordCeiling,
    }),
  );
  if (response.refused != null) return response.refused;
  const { identities, entries, rejected } = response;
  if (rejected != null) throw rejectRequest(rejected);
  const { offset, limit } = pageWindow(ctx);
  const packed = pack(ctx, {
    records: entries.slice(offset, offset + limit),
    offset,
    total: entries.length,
  });
  const totals = Object.fromEntries(
    STATUSES.map((status) => [
      status,
      entries.filter((entry) => entry.status === status).length,
    ]),
  );
  return {
    identities,
    ...(totals.proposed > 0
      ? {}
      : {
          classified: refusal('constraint-violation', 'no-applicable-repair'),
        }),
    result: {
      totals,
      page: agentPage('repairs', offset, packed, entries.length),
    },
    page: envelopePage(offset, limit, packed, entries.length),
    references: packed.truncated
      ? [continuation(ctx, 'repair.propose', packed.nextOffset, limit)]
      : [],
  };
}

function effectsOf({ effects }) {
  const simulated = effects?.simulated;
  if (simulated == null) return null;
  const { target, other, revealedOrIntroduced } = simulated;
  return {
    target: { state: target.state, evidence: target.evidence },
    other: other ?? null,
    revealedOrIntroduced: revealedOrIntroduced ?? null,
  };
}

// The candidate of a simulation is internal, so nobody can inspect it.
const refusalSteps = {
  'candidate-capacity': 'discard-candidate',
  'check-concurrency': 'wait-for-check',
  'time-limit': 'retry-later',
  'memory-limit': 'retry-later',
  cancelled: 'retry-later',
  'before-start': 'retry-later',
};
const nextOf = (reason, next) =>
  Object.hasOwn(refusalSteps, reason)
    ? [{ step: refusalSteps[reason] }]
    : next.map(({ step }) => ({
        step: step === 'inspect-candidate-failure' ? 'report' : step,
      }));

const promotionOutcomes = {
  'retained-candidate-capacity': ['limit-exceeded', 'wait-for-expiry'],
  cancelled: ['cancelled', 'retry-later'],
  'session-closed': ['stale-revision', 'bind-open-session'],
  revoked: ['denied-access', 'request-simulate-grant'],
  'base-diverged': ['stale-revision', 'refresh-diagnostics'],
  'base-revision-advanced': ['stale-revision', 'refresh-diagnostics'],
  'revision-mismatch': ['stale-revision', 'refresh-diagnostics'],
  'unknown-candidate': ['invalid-input', 'retry-later'],
};

function conclusionOf(
  { status, outcome, reason, next, promotion, ...result },
  canApply,
) {
  if (status === 'refused')
    return {
      classified: refusal(outcome, reason),
      next: nextOf(reason, next),
      proposalId: null,
    };
  if (promotion.status === 'retained') {
    // A rejected verdict stays the outcome. The record is kept all the same,
    // because its target is resolved.
    const accepted = result.simulation.verdict.ok;
    return {
      classified: accepted
        ? undefined
        : refusal('constraint-violation', 'candidate-invalid'),
      next: [
        {
          step: !accepted
            ? 'inspect-diagnostic'
            : canApply
              ? 'apply-proposal'
              : 'edit-source',
        },
      ],
      proposalId: promotion.candidateId,
    };
  }
  const [known, step] = promotionOutcomes[promotion.reason] ?? [
    promotion.status === 'ineligible' ? 'constraint-violation' : null,
    promotion.status === 'ineligible' ? 'inspect-diagnostic' : 'retry-later',
  ];
  return {
    classified: refusal(known, promotion.reason),
    next: [{ step }],
    proposalId: null,
  };
}

/**
 * `repair.simulate`: checks one proposal as an isolated candidate. The record
 * that it keeps has an opaque name, and no digest of it is served.
 */
export async function repairSimulate(ctx) {
  const response = await captured(ctx, (repair) =>
    repair.simulate(ctx.input, {
      beforeStart: ctx.beforeStart,
      capability: ctx.capability,
      signal: ctx.signal,
    }),
  );
  if (response.refused != null) return response.refused;
  const { identities, result, target } = response;
  const { classified, next, proposalId } = conclusionOf(
    result,
    ctx.binding.candidateScope.sources.available &&
      ctx.grants.includes('mutate-sources'),
  );
  return {
    identities,
    classified,
    result: {
      proposalId,
      selection: ctx.input.selection,
      changeHash: ctx.input.changeHash,
      target,
      verdict: result.simulation?.verdict ?? null,
      effects: effectsOf(result),
      attempt: result.attempt ?? null,
      decision: 'caller',
      equivalence: 'none',
      notEstablished: NOT_ESTABLISHED,
      unreleasedCandidate: result.unreleasedCandidate ?? null,
      next,
    },
  };
}

// reason -> [outcome, step]. A reason that is not here is a fault.
const applyRefusals = {
  'unknown-candidate': ['invalid-input', 'propose-again'],
  'unknown-plan': ['invalid-input', 'propose-again'],
  'plan-stale': ['stale-revision', 'refresh-diagnostics'],
  'base-diverged': ['stale-revision', 'refresh-diagnostics'],
  'compiler-identity-mismatch': ['stale-revision', 'propose-again'],
  'candidate-incomplete': ['constraint-violation', 'propose-again'],
  'candidate-invalid': ['constraint-violation', 'propose-again'],
  'candidate-mismatch': ['constraint-violation', 'propose-again'],
  'unsupported-source-edit': ['constraint-violation', 'edit-source'],
  'outside-source-roots': ['constraint-violation', 'edit-source'],
  'out-of-scope': ['constraint-violation', 'widen-scope'],
  'recovery-required': ['constraint-violation', 'review-files'],
  'journal-invalid': ['constraint-violation', 'remove-source-journal'],
  'writer-busy': ['limit-exceeded', 'retry-later'],
  'source-store-timeout': ['limit-exceeded', 'review-files'],
  'source-store-failed': ['internal-error', 'review-files'],
  'host-unavailable': ['internal-error', 'retry-later'],
  'source-apply-unavailable': ['unsupported-capability', 'edit-source'],
};
const applySteps = {
  'denied-access': 'request-mutate-sources-grant',
  'stale-revision': 'refresh-diagnostics',
  cancelled: 'retry-later',
};
const applyCodes = { ...refusalCodes, 'internal-error': AgentCodes.INTERNAL };

const applyFailure = (outcome, reason) =>
  classifyError(
    new AgentError({
      outcome,
      code: applyCodes[outcome],
      reason,
      stage: 'execution',
      capability: outcome === 'denied-access' ? 'grant:mutate-sources' : null,
    }),
  );

function applyRefusal(error) {
  const { reason } = error;
  if (Object.hasOwn(applyRefusals, reason ?? '')) {
    const [outcome, step] = applyRefusals[reason];
    return {
      classified: applyFailure(outcome, reason),
      step,
    };
  }
  // An error of the owner about the revision has its own classification, and
  // any other one becomes an internal error without its text.
  const classified = DENIAL_REASONS.includes(reason)
    ? applyFailure('denied-access', reason)
    : classifyError(error);
  return {
    classified,
    step: applySteps[classified.outcome] ?? 'inspect-diagnostic',
  };
}

function applied({ state, outcome }) {
  if (state === 'not-applied')
    return ['constraint-violation', 'conflict', 'refresh-diagnostics'];
  if (state === 'interrupted')
    return ['constraint-violation', 'interrupted', 'review-files'];
  if (outcome.ok === false)
    return ['constraint-violation', 'revision-invalid', 'inspect-diagnostic'];
  // Only extend.apply looks: the host loaded another definition than the check.
  if (outcome.definitionDiffers === true)
    return ['constraint-violation', 'definition-differs', 'check-revision'];
  if (outcome.publication === 'published')
    return [null, null, 'check-revision'];
  return outcome.publication === 'not-published'
    ? ['constraint-violation', 'not-published', 'inspect-host']
    : ['constraint-violation', 'publication-not-observed', 'check-revision'];
}

/**
 * Writes checked bytes through `run`, once, and reports what the development
 * host made of them. Every answer after the capability check has a state of the
 * sources and a next step. `steps` renames the steps of another operation.
 */
export async function applyChecked(ctx, run, steps = {}) {
  const { sources } = ctx.binding.candidateScope;
  let report;
  try {
    if (!sources.available)
      report = { error: { reason: 'source-apply-unavailable' } };
    else
      report = await run({
        beforeStart: ctx.beforeStart,
        capability: ctx.capability,
      });
    if (report.previous != null)
      report = { error: { reason: 'recovery-required' }, ...report };
  } catch (error) {
    report = { error };
  }
  const { identities } = await ctx.hooks.candidateFinish(() => null);
  const refused = report.error == null ? null : applyRefusal(report.error);
  const [outcome, reason, step] =
    refused == null ? applied(report) : [null, null, refused.step];
  const { revision, ok, publication, generationId } = report.outcome ?? {};
  return {
    identities,
    classified:
      refused?.classified ??
      (outcome == null ? undefined : applyFailure(outcome, reason)),
    result: {
      state:
        report.state ??
        (report.error.began === true ? 'interrupted' : 'not-applied'),
      files: report.files ?? [],
      revision: revision ?? null,
      verdict: ok == null ? null : { ok },
      publication: {
        status: publication ?? 'not-published',
        generationId: generationId ?? null,
      },
      previous: report.previous ?? null,
      next: [{ step: steps[step] ?? step }],
    },
  };
}

/** `repair.apply`: writes the checked bytes of a retained simulation. */
export async function repairApply(ctx) {
  const { sources } = ctx.binding.candidateScope;
  const answer = await applyChecked(ctx, (options) =>
    sources.run(ctx.input, options),
  );
  return {
    ...answer,
    result: { proposalId: ctx.input.proposalId, ...answer.result },
  };
}
