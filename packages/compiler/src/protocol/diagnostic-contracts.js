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

function declaredTokens({ context: { property } }, { repairDomain }) {
  if (property == null) {
    const categories = repairDomain?.({ kind: 'token' });
    return categories == null ? undefined : Object.values(categories).flat();
  }
  const domain = repairDomain?.({ kind: 'property', property });
  if (domain == null) return undefined;
  return domain.tokens.flatMap(
    (category) => repairDomain({ kind: 'token', category }) ?? [],
  );
}

function patternDomain(record, { repairDomain }) {
  if (!record.coverage.analysed) return undefined;
  const { patternId, parameter } = record.context;
  const pattern = repairDomain?.({ kind: 'pattern', patternId });
  switch (record.context.problem) {
    case 'unknown-pattern':
      return pattern?.ids;
    case 'unknown-parameter':
      return pattern == null ? undefined : Object.keys(pattern.parameters);
    case 'parameter-value':
      return pattern?.parameters[parameter]?.values;
    case 'spacing-reference': {
      const category = pattern?.parameters[parameter]?.category;
      return category == null
        ? undefined
        : repairDomain({ kind: 'token', category });
    }
    default:
      return undefined;
  }
}

const patternParameters = {
  'argument-count': {
    kind: 'use-static-pattern-arguments',
    arguments: true,
    phases: ['transform'],
  },
  'spread-argument': {
    kind: 'use-static-pattern-arguments',
    arguments: true,
    phases: ['transform'],
  },
  'parameter-object': {
    kind: 'use-static-pattern-object',
    form: 'static-object',
  },
  'unknown-parameter': {
    kind: 'use-declared-pattern-parameter',
    list: 'pattern-parameter',
    step: 'discover',
  },
  'parameter-value': {
    kind: 'use-pattern-parameter-domain',
    list: 'pattern-value',
    step: 'discover',
    validate: true,
  },
  'spacing-reference': {
    kind: 'use-spacing-token',
    list: 'token',
    step: 'discover',
  },
  'empty-condition-map': { kind: 'supply-pattern-parameter-value' },
  'conflicting-base-entries': { kind: 'choose-pattern-base-entry' },
};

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
    'PMS_UNKNOWN_PATTERN/patterns.constrained-domain',
    {
      phases: ['patterns'],
      subject: ['problem'],
      target: [],
      reason: 'unknown-pattern',
      kind: 'use-declared-pattern',
      list: 'pattern',
      step: 'discover',
      discover: patternDomain,
      cause: {
        class: null,
        confidence: 'ambiguous',
        alternatives: ['composition', 'compiler-capability'],
      },
    },
  ],
  [
    'PMS_INVALID_PATTERN_PARAMETER/patterns.constrained-domain',
    {
      phases: ['patterns'],
      subject: ['problem', 'patternId', 'parameter', 'condition'],
      target: ['patternId', 'parameter'],
      positionIncludesSubject: true,
      step: 'edit-source',
      discover: patternDomain,
      cause: established('composition'),
      problems: patternParameters,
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
    'PMS_FORBIDDEN_STYLE_CHANNEL/profile.closed.style-channel',
    {
      phases: ['coverage', 'imports'],
      subject: ['attribute', 'source', 'form'],
      reason: 'forbidden-style-channel',
      cause: established('composition'),
      kind: 'remove-the-channel',
      target: ['attribute', 'source', 'form'],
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
    'PMS_UNVERIFIED_JSX_SPREAD/profile.closed.jsx-spread',
    {
      phases: ['coverage'],
      subject: [],
      reason: 'unproven-jsx-spread',
      cause: {
        class: null,
        confidence: 'ambiguous',
        alternatives: ['composition', 'compiler-capability'],
      },
      kind: 'spread-proven-props',
      target: [],
      step: 'edit-source',
    },
  ],
  [
    'PMS_UNKNOWN_CONDITION/conditions.named-only',
    {
      phases: ['policy'],
      subject: ['namespace', 'property', 'condition'],
      positionIncludesSubject: true,
      group: ({ condition }) => ['condition', condition],
      vocabulary: 'condition',
      kind: 'use-declared-condition',
      list: 'condition',
      target: ['namespace', 'property', 'condition'],
      step: 'discover',
      validate: true,
    },
  ],
  [
    'PMS_UNKNOWN_CONDITION/patterns.constrained-domain',
    {
      phases: ['patterns'],
      subject: ['patternId', 'parameter', 'condition'],
      positionIncludesSubject: true,
      group: ({ condition }) => ['condition', condition],
      vocabulary: 'condition',
      kind: 'use-declared-condition',
      list: 'condition',
      target: ['patternId', 'parameter', 'condition'],
      step: 'discover',
      validate: true,
    },
  ],
  [
    'PMS_UNKNOWN_CONDITION/registry.themes',
    {
      phases: ['transform'],
      subject: ['themeName'],
      reason: 'site-admissibility-unproven',
      kind: 'unknown',
      target: ['themeName'],
      step: 'discover',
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
  const anchorPath = structural ?? [source.line, source.column];
  // An indirect condition can share the enclosing call's source position
  // with other keys. Its public subject identifies the affected entry there.
  if (structural == null && contract.positionIncludesSubject)
    anchorPath.push(code, rule, ...subject);
  const site = recordInfo([1, scope, role, anchor, anchorPath]).sha256;
  return {
    schemaVersion: 1,
    id: recordInfo([1, site, code, rule, subject]).sha256,
    site,
    group:
      contract.group == null
        ? null
        : recordInfo([1, scope.kind, contract.group(context)]).sha256,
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
    // Only the repair comparison supplies this proof: the file compiled in a
    // cold project whose revision other files still keep refused.
    if (refused == null && present && proof.accepted === true)
      return { index, state: 'resolved', evidence: 'file-accepted' };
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
  const problem = base?.problems;
  if (problem != null && !Object.hasOwn(problem, context.problem)) return null;
  const contract =
    problem != null
      ? { ...base, ...problem[context.problem] }
      : base?.dispositions == null
        ? base
        : { ...base, ...base.dispositions.get(context.disposition) };
  // The added projection admits only consumer source facts. Definitions need
  // typed, audience-safe references before their facts can feed an identity.
  if (
    contract == null ||
    (contract.phases != null && !contract.phases.includes(record.phase)) ||
    role !== 'page' ||
    context.enforcement === 'advisory'
  )
    return null;

  const target = Object.fromEntries(
    contract.target.map((key) => [key, context[key] ?? null]),
  );
  const vocabulary =
    contract.vocabulary == null || !record.coverage.analysed
      ? null
      : options.repairDomain?.({ kind: contract.vocabulary });
  const discovered =
    contract.list === 'condition'
      ? vocabulary
      : contract.discover?.(record, options);
  const validatedValues =
    contract.validate &&
    Array.isArray(diagnostic.validatedValues) &&
    (contract.vocabulary == null || vocabulary != null)
      ? diagnostic.validatedValues
      : null;
  const proof =
    vocabulary != null && validatedValues != null
      ? new Set(validatedValues)
      : null;
  const validated =
    contract.list === 'pattern-value'
      ? discovered?.filter((value) => validatedValues?.includes(value))
      : proof == null
        ? validatedValues
        : vocabulary.filter((value) => proof.has(value));
  const emptyDomain =
    contract.vocabulary != null &&
    (vocabulary?.length === 0 || validated?.length === 0);
  const vocabularyMissing =
    vocabulary?.length === 0 ||
    (discovered?.length === 0 && contract.emptyVocabulary === true);
  const noPublicToken = vocabularyMissing && contract.list === 'token';
  const applicability =
    validated?.length > 0
      ? 'valid-choice'
      : emptyDomain || noPublicToken || contract.kind === 'unknown'
        ? 'not-applicable'
        : 'placeholder';
  const unavailable =
    emptyDomain || noPublicToken
      ? 'empty-domain'
      : applicability === 'not-applicable'
        ? (contract.unavailable ?? 'unknown')
        : null;
  const domain =
    validated?.length > 0
      ? { list: 'fix', values: validated }
      : discovered == null || emptyDomain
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
  // Token prefixes are ordered by name. Paging uses the declaration order.
  const inline =
    contract.list === 'token'
      ? [...entries].sort((a, b) => a.value.localeCompare(b.value))
      : entries;
  const prefix = inline.slice(0, options.limit);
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
  if (contract.vocabulary != null) expected.category = null;
  if (base.problems != null) {
    expected.static = true;
    if (contract.form != null) expected.form = contract.form;
    if (contract.arguments) {
      expected.arguments = { maximum: 1, spread: false, form: 'static-object' };
    }
  }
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
  const reason =
    contract.vocabulary == null
      ? (contract.reason ?? context.problem)
      : validated?.length > 0
        ? 'undeclared-condition'
        : vocabulary?.length === 0
          ? 'empty-vocabulary'
          : validated?.length === 0
            ? 'no-admissible-entry'
            : 'site-admissibility-unproven';
  const step = noPublicToken
    ? 'request-extension'
    : !emptyDomain
      ? applicability === 'valid-choice' &&
        ['condition', 'pattern-value'].includes(contract.list)
        ? 'edit-source'
        : contract.step
      : vocabulary?.length === 0
        ? 'request-extension'
        : 'report';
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
      reason,
      exhaustive: false,
    },
    fixes: [fix],
    next: [
      ...(applicability === 'valid-choice'
        ? [{ step: 'choose-candidate' }]
        : []),
      { step },
    ],
    identity: identityOf(record, contract, diagnostic, options.sourceDigestOf),
    relations: [],
  };
}
