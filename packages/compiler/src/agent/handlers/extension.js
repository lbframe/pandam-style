/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { recordInfo } from '../../protocol/canonical-json.js';
import {
  AgentCodes,
  AgentError,
  classifyError,
} from '../../protocol/envelope.js';
import { classifyCandidate } from './candidate.js';
import {
  agentPage,
  continuation,
  envelopePage,
  pack,
  pageWindow,
  rejectRequest,
} from './pages.js';
import { applyChecked } from './repair.js';

function parentOf(target) {
  if (target?.value !== undefined)
    return { recipe: target.recipe, variant: target.variant };
  if (target?.variant !== undefined || target?.slot !== undefined)
    return { recipe: target.recipe };
  return null;
}

function unresolvedReason(request, { targetExists, parentExists }) {
  const { gapType, intent, missingConcept, proposal } = request;
  if (gapType !== 'missing-vocabulary') return gapType;
  if (
    proposal == null ||
    request.affectedUsages.length === 0 ||
    request.alternatives.length === 0 ||
    request.expectedVerification.length === 0 ||
    [
      intent,
      missingConcept,
      proposal.summary,
      ...Object.values(proposal.target),
      ...request.alternatives,
      ...request.expectedVerification,
    ].some((text) => text.trim() === '')
  )
    return 'incomplete-evidence';
  if (proposal.target.pattern !== undefined) return 'compiler-owned-pattern';
  if (!parentExists) return 'parent-unavailable';
  if (targetExists) return 'target-already-declared';
  return null;
}

async function checkRequest({ input, beforeStart, hooks }, operation) {
  const {
    intent,
    missingConcept,
    affectedUsages,
    alternatives,
    gapType,
    proposal,
    expectedVerification,
  } = input.request;
  const target = proposal?.target ?? null;
  const { identities, value } = await hooks.extensionTargets(
    input.rev,
    { operation, target, parent: parentOf(target) },
    beforeStart,
  );
  // Every input is in the request or in the envelope, so the digest is no
  // fingerprint of a private value (#318, #331).
  const requestDigest = recordInfo([
    'pandamstyle-extension-request-v1',
    identities.revision,
    identities.designSystem,
    identities.discovery,
    intent,
    missingConcept,
    affectedUsages,
    alternatives,
    gapType,
    target == null
      ? null
      : Object.keys(target)
          .sort()
          .map((key) => [key, target[key]]),
    proposal?.summary ?? null,
    expectedVerification,
  ]).sha256;
  return {
    identities,
    requestDigest,
    reason: unresolvedReason(input.request, value),
  };
}

const proposalDigestOf = (requestDigest) =>
  recordInfo(['pandamstyle-extension-proposal-v1', requestDigest]).sha256;

const unresolved = (reason, reviewReason = null) => ({
  status: 'unresolved',
  reason,
  reviewReason,
});

export async function extensionRequest(ctx) {
  const { identities, requestDigest, reason } = await checkRequest(
    ctx,
    'extend.request',
  );
  return {
    identities,
    result: {
      requestDigest,
      decision: reason == null ? { status: 'ready' } : unresolved(reason),
    },
  };
}

export async function extensionPropose(ctx) {
  const { identities, requestDigest, reason } = await checkRequest(
    ctx,
    'extend.propose',
  );
  if (ctx.input.requestDigest !== requestDigest)
    throw rejectRequest('extension-request-mismatch');
  const reviewReason = ctx.input.unresolvedReason;
  if (reviewReason?.trim() === '') throw rejectRequest('blank-review-reason');
  const decision =
    reason != null || reviewReason != null
      ? unresolved(reason ?? 'review-unresolved', reviewReason)
      : {
          status: 'proposed',
          proposalDigest: proposalDigestOf(requestDigest),
          verification: 'pending',
        };
  const { verification: _verification, ...kept } = decision;
  ctx.binding.candidateScope.extension.propose(
    requestDigest,
    identities.revision,
    { ...kept, alternatives: ctx.input.request.alternatives },
  );
  return { identities, result: { requestDigest, decision } };
}

const refusals = {
  'invalid-input': [
    AgentCodes.INVALID_REQUEST,
    ['not-definition-file', 'unknown-proposal', 'extension-proposal-mismatch'],
  ],
  'constraint-violation': [
    AgentCodes.CANDIDATE_REJECTED,
    [
      'request-unresolved',
      'definition-not-static',
      'definition-differs',
      'target-not-declared',
      'unsupported-source-edit',
      'ambiguous-candidate-evidence',
      'candidate-mismatch',
    ],
  ],
  'limit-exceeded': [
    AgentCodes.LIMIT_EXCEEDED,
    ['retained-candidate-capacity'],
  ],
  'unsupported-capability': [
    AgentCodes.OPERATION_UNSUPPORTED,
    ['definition-unavailable'],
  ],
};

function refusal(reason) {
  const known = Object.entries(refusals).find(([, [, reasons]]) =>
    reasons.includes(reason),
  );
  if (known == null) return classifyCandidate(reason);
  const [outcome, [code]] = known;
  return classifyError(
    new AgentError({ outcome, code, reason, stage: 'execution' }),
  );
}

// An operation that writes, or that runs a candidate, needs a second grant. The
// registry names it on the effect, and the host decides who holds it.
function requireEveryGrant(ctx, name) {
  const grant = ctx.missingGrantOf(ctx.registry.byName[name], ctx.grants);
  if (grant != null)
    throw new AgentError({
      outcome: 'denied-access',
      code: AgentCodes.ACCESS_DENIED,
      reason: 'missing-grant',
      stage: 'request',
      capability: `grant:${grant}`,
    });
}

const totalsOf = (entries) => {
  if (entries == null) return null;
  const count = (kind) =>
    entries.filter(({ change }) => change === kind).length;
  return {
    status: entries.length === 0 ? 'same' : 'changed',
    added: count('added'),
    changed: count('changed'),
    removed: count('removed'),
  };
};

// `extend.result` serves every page, so a continuation needs no edit text.
function vocabularyPage(ctx, entries, requestDigest) {
  const { offset, limit } = pageWindow(ctx);
  const packed = pack(ctx, {
    records: entries.slice(offset, offset + limit),
    offset,
    total: entries.length,
  });
  return {
    page: agentPage('vocabulary-changes', offset, packed, entries.length),
    envelope: {
      page: envelopePage(offset, limit, packed, entries.length),
      references: packed.truncated
        ? [
            continuation(
              { ...ctx, input: { requestDigest } },
              'extend.result',
              packed.nextOffset,
              limit,
            ),
          ]
        : [],
    },
  };
}

export const MAX_DIAGNOSTICS = 8;

const valuePolicyReasons = new Set([
  'not-in-domain',
  'non-canonical',
  'number-not-length',
  'non-finite',
  'precision',
  'css-wide-keyword',
  'null-value',
  'unsafe-text',
  'token-value-out-of-domain',
  'tokenizer-error',
  'unbalanced',
  'token-kind',
  'breakout',
  'important',
  'comment',
  'escape',
  'function-not-approved',
  'url-token',
  'fallback-count',
  'fallback-member',
  'fallback-value',
  'fallback-duplicate',
  'font-resource',
  'font-member',
]);

// The author gets the place and the rule. A message could name what the
// definition keeps private. The closed value-policy reasons are safe to share.
export const diagnosticEntry = ({ code, rule, severity, source, context }) => ({
  code,
  rule: rule ?? null,
  severity,
  file: source?.file ?? null,
  line: source?.line ?? null,
  ...(valuePolicyReasons.has(context?.reason)
    ? { reason: context.reason }
    : {}),
});

const checkSteps = {
  'candidate-invalid': 'edit-definition',
  'target-not-declared': 'edit-definition',
};

/**
 * `extend.check`: checks an edit of the definition as an isolated candidate.
 * It writes nothing. Only a valid check has an id that `extend.apply` takes.
 */
export async function extensionCheck(ctx) {
  requireEveryGrant(ctx, 'extend.check');
  const { extension, reasonOf } = ctx.binding.candidateScope;
  const { identities, requestDigest, reason } = await checkRequest(
    ctx,
    'extend.check',
  );
  if (ctx.input.requestDigest !== requestDigest)
    throw rejectRequest('extension-request-mismatch');
  const refuse = (code) => ({ identities, classified: refusal(code) });
  if (ctx.input.proposalDigest !== proposalDigestOf(requestDigest))
    return refuse('extension-proposal-mismatch');
  const decision = extension.decisionOf(requestDigest);
  if (reason != null || decision?.status === 'unresolved')
    return refuse('request-unresolved');
  if (decision == null) return refuse('unknown-proposal');
  let checked;
  try {
    checked = await extension.check(
      {
        rev: ctx.input.rev,
        edit: ctx.input.edit,
        requestDigest,
        proposalDigest: ctx.input.proposalDigest,
        target: ctx.input.request.proposal.target,
      },
      {
        beforeStart: ctx.beforeStart,
        capability: ctx.capability,
        signal: ctx.signal,
      },
    );
  } catch (error) {
    const known = reasonOf(error);
    if (known == null) throw error;
    return refuse(known);
  }
  const { diagnostics, vocabulary, reason: refused, ...links } = checked;
  const shown = pack(ctx, {
    records: diagnostics.slice(0, MAX_DIAGNOSTICS).map(diagnosticEntry),
    offset: 0,
    total: diagnostics.length,
  });
  const { page, envelope } = vocabularyPage(
    ctx,
    vocabulary ?? [],
    requestDigest,
  );
  return {
    identities,
    ...envelope,
    classified: refused == null ? undefined : refusal(refused),
    result: {
      ...links,
      diagnostics: { total: diagnostics.length, entries: shown.records },
      vocabulary: totalsOf(vocabulary),
      page,
      next: [
        {
          step:
            refused != null
              ? checkSteps[refused]
              : ctx.grants.includes('mutate-sources')
                ? 'apply-check'
                : 'request-mutate-sources-grant',
        },
      ],
    },
  };
}

/** `extend.apply`: writes the edit of a valid check, and nothing else. */
export async function extensionApply(ctx) {
  requireEveryGrant(ctx, 'extend.apply');
  const { extension } = ctx.binding.candidateScope;
  const { checkId } = ctx.input;
  const answer = await applyChecked(
    ctx,
    (options) => extension.apply(ctx.input, options),
    {
      'propose-again': 'check-again',
      'refresh-diagnostics': 'request-again',
      'edit-source': 'edit-definition',
    },
  );
  const checked = extension.checkOf(checkId);
  const { state, revision, verdict, publication } = answer.result;
  // A refusal before the write changes nothing about the check.
  if (state !== 'not-applied' || answer.classified?.reason === 'conflict')
    extension.applied(checkId, {
      state,
      reason: answer.classified?.reason ?? null,
      revision,
      ok: verdict?.ok,
      publication,
    });
  return {
    ...answer,
    result: {
      checkId,
      requestDigest: checked?.requestDigest ?? null,
      proposalDigest: checked?.proposalDigest ?? null,
      baseRevision: checked?.baseRevision ?? null,
      definition: checked?.definition ?? null,
      vocabulary: totalsOf(checked?.vocabulary),
      ...answer.result,
    },
  };
}

const resultSteps = {
  unresolved: 'clarify-request',
  proposed: 'wait-for-check',
  'check-refused': 'wait-for-check',
  checked: 'wait-for-apply',
  applied: 'refresh-context',
  'not-applied': 'request-again',
  interrupted: 'wait-for-review',
  stale: 'request-again',
};

/** `extend.result`: what became of a request, for the agent that holds it. */
export async function extensionResult(ctx) {
  const { requestDigest } = ctx.input;
  ctx.beforeStart?.();
  const { identities, value } = await ctx.hooks.candidateFinish((revision) =>
    ctx.binding.candidateScope.extension.result(requestDigest, revision),
  );
  if (value == null) throw rejectRequest('unknown-request');
  const { vocabulary, alternatives, ...kept } = value;
  const { page, envelope } = vocabularyPage(
    ctx,
    vocabulary ?? [],
    requestDigest,
  );
  return {
    identities,
    ...envelope,
    result: {
      requestDigest,
      ...kept,
      alternatives: pack(ctx, {
        records: alternatives.map((text) => ({ text })),
        offset: 0,
        total: alternatives.length,
      }).records,
      vocabulary: totalsOf(vocabulary),
      page,
      next: [{ step: resultSteps[value.status] }],
    },
  };
}
