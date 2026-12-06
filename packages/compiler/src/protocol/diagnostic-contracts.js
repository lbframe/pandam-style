/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { recordInfo } from './canonical-json.js';

const unknown = { class: null, confidence: 'unknown', alternatives: [] };
const established = (kind) => ({
  class: kind,
  confidence: 'established',
  alternatives: [],
});

function declaredTokens({ context }, { repairDomain }) {
  const domain = repairDomain?.({
    kind: 'property',
    property: context.property,
  });
  if (domain == null) return undefined;
  return domain.tokens.flatMap(
    (category) => repairDomain({ kind: 'token', category }) ?? [],
  );
}

// Each registered rule states which public facts name the violation. Rules
// outside this tranche retain the v1 projection and carry no continuity claim.
const contracts = new Map([
  [
    'PMS_UNKNOWN_TOKEN/registry.tokens',
    {
      subject: ['property', 'conditionPath', 'tokenId'],
      reason: 'token-unavailable',
      kind: 'use-declared-token',
      list: 'token',
      target: ['property', 'tokenId'],
      step: 'discover',
      discover: declaredTokens,
      emptyVocabulary: true,
    },
  ],
  [
    'PMS_INVALID_TOKEN_CATEGORY/category-strict',
    {
      subject: ['property', 'conditionPath', 'tokenId'],
      reason: 'token-category-mismatch',
      kind: 'use-token-of-category',
      list: 'token',
      target: ['property', 'tokenId'],
      step: 'discover',
      discover: declaredTokens,
      emptyVocabulary: true,
    },
  ],
  [
    'PMS_FORBIDDEN_VALUE/structural-domain',
    {
      subject: ['property', 'conditionPath', 'value'],
      reason: 'outside-structural-domain',
      kind: 'replace-with-value',
      list: 'value',
      target: ['property'],
      step: 'edit-source',
      discover: ({ context }, { repairDomain }) =>
        repairDomain?.({ kind: 'property', property: context.property })
          ?.values,
    },
  ],
  [
    'PMS_UNSUPPORTED_FEATURE/registry.recipes',
    {
      subject: ['recipeId'],
      reason: 'recipe-unavailable',
      kind: 'use-declared-recipe',
      list: 'recipe',
      target: ['recipeId'],
      step: 'discover',
      emptyVocabulary: true,
      discover: (_, { entities }) =>
        entities?.().flatMap(({ entity }) =>
          entity.recipe != null && Object.keys(entity).length === 1
            ? [entity.recipe]
            : [],
        ),
    },
  ],
  [
    'PMS_INVALID_VARIANT_KEY/recipe.bounded-domain',
    {
      subject: ['recipeId', 'axis'],
      reason: 'invalid-variant-selection',
      kind: 'use-declared-variant',
      list: 'variant-axis',
      target: ['recipeId', 'axis'],
      step: 'edit-source',
      discover: ({ context }, { repairDomain }) =>
        repairDomain?.({ kind: 'recipe', recipeId: context.recipeId })?.axes,
    },
  ],
  [
    'PMS_INVALID_VARIANT_VALUE/recipe.bounded-domain',
    {
      subject: ['recipeId', 'axis', 'value'],
      reason: 'invalid-variant-value',
      kind: 'use-declared-variant-value',
      list: 'variant-value',
      target: ['recipeId', 'axis'],
      step: 'edit-source',
      validate: true,
      discover: ({ context }, { repairDomain }) => {
        const recipe = repairDomain?.({
          kind: 'recipe',
          recipeId: context.recipeId,
        });
        return recipe?.axes.includes(context.axis)
          ? recipe.values[context.axis]
          : undefined;
      },
    },
  ],
  [
    'PMS_FORBIDDEN_IMPORT/profile.closed.imports',
    {
      subject: ['source', 'form'],
      reason: 'forbidden-module-request',
      cause: established('composition'),
      kind: 'remove-the-import',
      target: ['source', 'form'],
      step: 'edit-source',
    },
  ],
  [
    'PMS_FORBIDDEN_IMPORT/module.forwarding',
    {
      subject: ['source', 'exported', 'local'],
      reason: 'missing-or-ambiguous-export',
      cause: {
        class: null,
        confidence: 'ambiguous',
        alternatives: ['composition', 'project-vocabulary'],
      },
      kind: 'use-forwarded-binding',
      target: ['source', 'exported'],
      step: 'edit-source',
    },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY_FORM/supported-properties.composite-forms',
    {
      subject: ['property'],
      reason: 'composite-property-refused',
      cause: established('composition'),
      kind: 'use-longhand',
      target: ['property'],
      step: 'edit-source',
    },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY/supported-properties.not-admitted',
    {
      subject: ['property'],
      reason: 'property-disposition-unverified',
      kind: 'unknown',
      target: ['property'],
      step: 'report',
      dispositions: new Map([
        [
          'canonical-property',
          {
            reason: 'property-outside-compiler-profile',
            cause: established('compiler-capability'),
            unavailable: 'requires-compiler-capability',
          },
        ],
        [
          'system-resource',
          { reason: 'system-resource-required', step: 'discover' },
        ],
        [
          'incompatible-runtime-requirement',
          {
            reason: 'incompatible-runtime-requirement',
            cause: established('composition'),
          },
        ],
      ]),
    },
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY/supported-properties.platform-extension',
    {
      subject: ['property'],
      reason: 'property-outside-compiler-profile',
      cause: established('compiler-capability'),
      kind: 'unknown',
      unavailable: 'requires-compiler-capability',
      target: ['property'],
      step: 'report',
    },
  ],
  [
    'PMS_TARGET_CAPABILITY_UNKNOWN/targets.capability.evidence',
    {
      subject: ['feature', 'profile'],
      reason: 'support-evidence-missing',
      cause: {
        class: null,
        confidence: 'ambiguous',
        alternatives: ['target-incompatibility', 'compiler-capability'],
      },
      kind: 'unknown',
      target: ['feature', 'profile'],
      step: 'report',
    },
  ],
  [
    'PMS_TARGET_CAPABILITY_INCOMPATIBLE/targets.capability.required',
    {
      subject: ['feature', 'profile'],
      reason: 'target-requirement-not-met',
      cause: established('target-incompatibility'),
      kind: 'unknown',
      target: ['feature', 'profile'],
      step: 'report',
    },
  ],
]);

function identityOf(record, contract, diagnostic, sourceDigestOf) {
  const { source, role, code, rule, context } = record;
  const file = source.file;
  if (file == null || path.isAbsolute(file) || file.startsWith('../'))
    return null;
  const scope = { kind: 'file', file };
  const structural = diagnostic.anchorPath;
  const anchor = structural == null ? 'position' : 'structural';
  const anchorPath = structural ?? [source.line, source.column];
  const site = recordInfo([1, scope, role, anchor, anchorPath]).sha256;
  const subject = contract.subject.map((key) => context[key] ?? null);
  if (
    subject.some(
      (value, index) =>
        contract.subject[index] === 'value' &&
        value != null &&
        typeof value === 'object',
    )
  )
    return null;
  // The runtime's non-scalar variant error does not carry the rejected value.
  if (code === 'PMS_INVALID_VARIANT_VALUE' && !Object.hasOwn(context, 'value'))
    return null;
  return {
    schemaVersion: 1,
    id: recordInfo([1, site, code, rule, subject]).sha256,
    site,
    group: null,
    anchor,
    scope,
    sourceDigest: sourceDigestOf?.(file) ?? null,
  };
}

/** Only facts supplied by the compared revision can establish continuity. */
export function compareDiagnostics(
  baseline,
  revision,
  document,
  fileEvidenceOf,
) {
  const sites = new Map();
  for (const { identity } of document.diagnostics) {
    if (identity == null) continue;
    const records = sites.get(identity.site) ?? [];
    records.push(identity.id);
    sites.set(identity.site, records);
  }
  const sameProject = baseline.origin.projectId === revision.projectId;
  const available = document.designSystem.systemId != null;
  const accepted =
    available && document.ok && document.completeness.status === 'complete';
  return baseline.entries.map((entry, index) => {
    const unknown = (evidence) => ({ index, state: 'unknown', evidence });
    if (!sameProject) return unknown('foreign-baseline');
    if (!contracts.has(`${entry.code}/${entry.rule}`))
      return unknown('unknown-contract');
    const proof = fileEvidenceOf(entry.scope.file);
    if (proof?.present === false) return unknown('scope-absent');
    const present = available && proof?.present === true;
    const digest = present ? proof.sourceDigest : null;
    // A validated whole revision proves acceptance only for a positively
    // identified consumer file. Older adapters may have no digest.
    const refused =
      entry.anchor === 'private-entity'
        ? 'private-anchor'
        : entry.anchor === 'position' &&
            digest != null &&
            entry.sourceDigest != null &&
            digest !== entry.sourceDigest
          ? 'unanchored-source-changed'
          : null;
    if (
      entry.anchor !== 'private-entity' &&
      refused == null &&
      present &&
      (entry.anchor === 'structural' ||
        (digest != null && entry.sourceDigest === digest))
    ) {
      const current = sites.get(entry.site) ?? [];
      if (current.includes(entry.id))
        return { index, state: 'persisting', evidence: 'same-id' };
      if (current.length > 0)
        return {
          index,
          state: 'superseded',
          evidence: 'same-site',
          replacements: current.slice(0, 8),
          replacementsTotal: current.length,
        };
    }
    if (accepted && present)
      return { index, state: 'resolved', evidence: 'revision-accepted' };
    if (refused != null) return unknown(refused);
    if (!available) return unknown('design-system-unavailable');
    if (
      !present ||
      (entry.anchor === 'position' &&
        (entry.sourceDigest == null || digest == null))
    )
      return unknown('evidence-unavailable');
    return unknown('revision-not-accepted');
  });
}

export function actionableDiagnostic(record, diagnostic, options) {
  const { code, rule, role, context } = record;
  const base = contracts.get(`${code}/${rule}`);
  // The added projection admits only consumer source facts. Definitions need
  // typed, audience-safe references before their facts can feed an identity.
  if (base == null || role !== 'page' || context.enforcement === 'advisory')
    return null;
  const disposition = base.dispositions?.get(context.disposition);
  const contract = disposition == null ? base : { ...base, ...disposition };

  const target = Object.fromEntries(
    contract.target.map((key) => [key, context[key] ?? null]),
  );
  const discovered = contract.discover?.(record, options);
  const vocabularyMissing =
    discovered?.length === 0 && contract.emptyVocabulary === true;
  const noPublicToken = vocabularyMissing && contract.list === 'token';
  const validated =
    contract.validate && Array.isArray(diagnostic.validatedValues)
      ? diagnostic.validatedValues
      : null;
  const applicability =
    validated?.length > 0
      ? 'valid-choice'
      : contract.kind === 'unknown' || noPublicToken
        ? 'not-applicable'
        : 'placeholder';
  const unavailable =
    applicability !== 'not-applicable'
      ? null
      : noPublicToken
        ? 'requires-design-system-role'
        : (contract.unavailable ?? 'unknown');
  const domain =
    validated?.length > 0
      ? { list: 'fix', values: validated }
      : discovered == null
        ? null
        : { list: 'expected', values: discovered };
  const reference =
    domain == null
      ? null
      : {
          kind: 'from-diagnostic',
          index: options.index,
          list: domain.list,
        };
  const entries = domain?.values.map((value) => ({ value })) ?? [];
  const prefix = entries.slice(0, options.limit);
  const list =
    domain == null
      ? null
      : {
          domain: reference,
          kind: contract.list,
          scope: 'consumer-visible',
          complete: true,
          total: entries.length,
          truncated: prefix.length < entries.length,
        };
  if (domain != null) options.onDomain?.(reference, entries);

  const expected = {
    ...record.expected,
    domain: domain?.list === 'expected' ? { ...list, entries: prefix } : null,
  };
  if (contract.list === 'token') expected.visibility = 'public';
  if (diagnostic.phase === 'targets') {
    expected.states = diagnostic.expected?.states ?? [];
    expected.profile = context.profile ?? null;
  }
  if (contract.list === 'value') {
    expected.visibility = null;
    expected.range =
      options.repairDomain?.({ kind: 'property', property: context.property })
        ?.range ?? null;
  }
  const fix = {
    kind: contract.kind,
    applicability,
    target,
    prerequisites: [],
    unavailable,
    ...(domain?.list === 'fix' ? { candidates: list } : {}),
  };
  // The canonical list has a single read path; avoid keeping an unbounded
  // duplicate in either the legacy context or the compatibility repair.
  const { admitted: _admitted, ...publicContext } = context;
  return {
    ...record,
    context: publicContext,
    expected,
    candidates: domain?.list === 'fix' ? prefix : [],
    candidatesTotal: domain?.list === 'fix' ? list.total : 0,
    candidatesTruncated: domain?.list === 'fix' && list.truncated,
    candidatesQuery:
      reference == null
        ? {}
        : {
            method: 'diagnostics.candidates',
            domain: reference,
            offset: 0,
            limit: options.limit,
            revision: record.revision,
          },
    repair: {
      kind: fix.kind,
      applicable: applicability !== 'not-applicable',
      target,
      expected: {
        ...expected,
        domain: domain?.list === 'expected' ? list : null,
      },
      reason: unavailable,
    },
    cause: {
      ...(contract.cause ??
        (applicability === 'valid-choice'
          ? established('composition')
          : vocabularyMissing
            ? established('project-vocabulary')
            : unknown)),
      reason: contract.reason,
      exhaustive: false,
    },
    fixes: [fix],
    next: [
      ...(applicability === 'valid-choice'
        ? [{ step: 'choose-candidate' }]
        : []),
      { step: noPublicToken ? 'report' : contract.step },
    ],
    identity: identityOf(record, contract, diagnostic, options.sourceDigestOf),
    relations: [],
  };
}
