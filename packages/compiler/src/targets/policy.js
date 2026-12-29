/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Design-system enhancement policies (definition field `enhancements`).
 *
 * Only the design-system author declares that an emitted feature is an
 * optional progressive enhancement, and must name its fallback policy. Page
 * source cannot reach this field: it lives in the definition.
 *
 * CE-01.1 fallback kinds:
 *   degrade            the engine ignores the construct; the author accepts
 *                      the degraded result. Reported as degraded, never as
 *                      equivalent.
 *   alternative-value  part of the schema; its CSS emission (ordered
 *                      system-owned fallbacks) is re-deferred by CE-01.2 to
 *                      CE-07.3 (#62): declaration level only, never through a
 *                      custom property, reported as degraded. Refused until
 *                      then.
 */

import {
  featureByKey,
  holdsColor,
  readTokenKey,
  readVariableKey,
  tokenKeyOf,
  tokenVariables,
} from './catalog';
import { Codes, diagnostic } from '../protocol/diagnostics';

export const FALLBACK_KINDS = Object.freeze(['degrade', 'alternative-value']);
const POLICY_KEYS = new Set(['feature', 'fallback']);
const FALLBACK_KEYS = new Set(['kind', 'note', 'property', 'value']);

function policyError(message, context) {
  return diagnostic({
    code: Codes.INVALID_ENHANCEMENT_POLICY,
    severity: 'error',
    phase: 'targets',
    message,
    source: null,
    rule: 'targets.enhancement.policy',
    context,
  });
}

/**
 * Why a policy key written with a token name matches no color token, or null.
 * A policy on a token that was renamed must not stay without a word.
 */
function tokenKeyFault(tokenId, token, shown) {
  if (token == null)
    return `Enhancement policy ${shown} matches no token: ${tokenId == null ? 'its token' : JSON.stringify(tokenId)} is not declared. If the token was renamed, write its new name in the key.`;
  return holdsColor(token.category)
    ? null
    : `Enhancement policy ${shown} matches no value: its token holds no color.`;
}

/**
 * The refusals of the policies whose key holds a generated variable name. That
 * name changes with the token, the system and the class prefix, so such a
 * policy could cover nothing, or something else, without a word (#498).
 */
export function refuseVariableKeys(enhancements, isPrivateToken, varsByToken) {
  return enhancements.flatMap(({ feature }) => {
    const held = readVariableKey(feature);
    if (held == null) return [];
    const tokenId = tokenVariables(varsByToken).get(held.variable);
    const expected =
      tokenId != null && !isPrivateToken(tokenId)
        ? tokenKeyOf(tokenId, held.rest)
        : null;
    return [
      policyError(
        `Enhancement policy ${feature} is written with a generated name, which is not stable. ${expected == null ? `No public token has this name: write ${tokenKeyOf('<token>', held.rest)} with the authored name of the token.` : `Write ${expected}.`}`,
        { index: null, feature, expected },
      ),
    ];
  });
}

/**
 * Normalizes `definition.enhancements` against the declared `tokens`. Returns
 * `{ enhancements, diagnostics }`.
 */
export function normalizeEnhancements(
  value,
  tokens = null,
  isPrivateToken = (id) => tokens?.[id]?.visibility === 'private',
) {
  const diagnostics = [];
  if (value == null) return { enhancements: [], diagnostics };
  if (!Array.isArray(value)) {
    diagnostics.push(
      policyError('`enhancements` must be a list of policies.', {
        index: null,
      }),
    );
    return { enhancements: [], diagnostics };
  }
  const out = [];
  const seen = new Set();
  value.forEach((policy, index) => {
    if (policy == null || typeof policy !== 'object' || Array.isArray(policy)) {
      diagnostics.push(
        policyError(
          'An enhancement policy is an object `{ feature, fallback }`.',
          { index },
        ),
      );
      return;
    }
    const unknown = Object.keys(policy).filter((key) => !POLICY_KEYS.has(key));
    if (unknown.length > 0) {
      diagnostics.push(
        policyError(
          `Unknown enhancement policy field(s): ${unknown.join(', ')}.`,
          { index, fields: unknown },
        ),
      );
      return;
    }
    const tokenId =
      tokens != null && typeof policy.feature === 'string'
        ? readTokenKey(policy.feature)?.tokenId
        : undefined;
    const token =
      tokenId !== undefined && Object.hasOwn(tokens, tokenId)
        ? tokens[tokenId]
        : null;
    // A key that names a private token is refused by its place only.
    const isPrivate = tokenId !== undefined && isPrivateToken(tokenId);
    const shown = isPrivate ? `enhancements[${index}]` : String(policy.feature);
    const named = isPrivate ? {} : { feature: policy.feature };
    const fault =
      tokenId === undefined
        ? null
        : tokenKeyFault(isPrivate ? null : tokenId, token, shown);
    if (fault != null) {
      diagnostics.push(policyError(fault, { index, ...named }));
      return;
    }
    const record = featureByKey(policy.feature);
    if (record == null) {
      diagnostics.push(
        policyError(
          `"${shown}" is not a feature key of the PandamStyle catalog.`,
          {
            index,
            ...(isPrivate ? {} : { feature: policy.feature ?? null }),
          },
        ),
      );
      return;
    }
    if (seen.has(policy.feature)) {
      diagnostics.push(
        policyError(`Feature ${shown} has two enhancement policies.`, {
          index,
          ...named,
        }),
      );
      return;
    }
    const fallback = policy.fallback;
    if (
      fallback == null ||
      typeof fallback !== 'object' ||
      Array.isArray(fallback)
    ) {
      diagnostics.push(
        policyError(`Enhancement ${shown} must declare a fallback policy.`, {
          index,
          ...named,
        }),
      );
      return;
    }
    const unknownFallback = Object.keys(fallback).filter(
      (key) => !FALLBACK_KEYS.has(key),
    );
    if (!FALLBACK_KINDS.includes(fallback.kind) || unknownFallback.length > 0) {
      diagnostics.push(
        policyError(
          `Fallback of ${shown} must be one of ${FALLBACK_KINDS.join(', ')} with no other field.`,
          {
            index,
            ...named,
            fallback,
            accepted: [...FALLBACK_KINDS],
          },
        ),
      );
      return;
    }
    if (fallback.kind === 'alternative-value') {
      diagnostics.push(
        policyError(
          `Fallback "alternative-value" for ${shown} is not emitted yet: its CSS emission is deferred to CE-07.3 (#62). Use "degrade" or keep the feature required.`,
          { index, ...named, fallback, deferredTo: 'CE-07.3' },
        ),
      );
      return;
    }
    if (fallback.note != null && typeof fallback.note !== 'string') {
      diagnostics.push(
        policyError(`Fallback note of ${shown} must be a string.`, {
          index,
          ...named,
        }),
      );
      return;
    }
    seen.add(policy.feature);
    out.push({
      feature: policy.feature,
      fallback: {
        kind: 'degrade',
        ...(fallback.note == null ? {} : { note: fallback.note }),
      },
    });
  });
  out.sort((a, b) =>
    a.feature < b.feature ? -1 : a.feature > b.feature ? 1 : 0,
  );
  return { enhancements: out, diagnostics };
}
