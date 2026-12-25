/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { recordInfo } from '../../protocol/canonical-json.js';
import { rejectRequest } from './pages.js';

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
  return {
    identities,
    result: {
      requestDigest,
      decision:
        reason != null || reviewReason != null
          ? unresolved(reason ?? 'review-unresolved', reviewReason)
          : {
              status: 'proposed',
              proposalDigest: recordInfo([
                'pandamstyle-extension-proposal-v1',
                requestDigest,
              ]).sha256,
              verification: 'pending',
            },
    },
  };
}
