/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { compareText } from './text-order.js';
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
    (category) => repairDomain({ kind: 'token', category, property }) ?? [],
  );
}

const CONDITION_SAFETY_RULES = [
  'tokenizer-error',
  'unbalanced',
  'token-kind',
  'breakout',
  'important',
  'comment',
  'escape',
  'function-not-approved',
  'url-token',
].map((reason) => `value-safety.${reason}`);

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
    case 'spacing-reference':
    case 'token-reference': {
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
  'token-reference': {
    kind: 'use-token-of-category',
    list: 'token',
    step: 'discover',
  },
  'empty-condition-map': { kind: 'supply-pattern-parameter-value' },
  'condition-depth': { kind: 'supply-pattern-parameter-value' },
  'conflicting-base-entries': { kind: 'choose-pattern-base-entry' },
};

const ambiguous = (...alternatives) => ({
  class: null,
  confidence: 'ambiguous',
  alternatives,
});

// A literal where a token is required. The replacement also needs an import
// and a `token()` call, which no producer checks at the site: the list says
// what exists and the repair stays a placeholder. A `token()` call that names
// a wrong token has both, and its producer validates each path.
const declarationValue = {
  subject: ['property', 'conditionPath', 'value'],
  positionIncludesSubject: true,
  target: ['property'],
};
const replaceWithToken = {
  ...declarationValue,
  reason: 'token-required',
  kind: 'replace-with-token',
  list: 'token',
  step: 'discover',
  discover: declaredTokens,
  emptyVocabulary: true,
};

const authoringKey = (css) =>
  css.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

/** The admitted authoring key the catalogue names instead of this property. */
function admittedReplacement({ context }, { repairDomain }) {
  if (typeof context.replacement !== 'string') return null;
  const property = authoringKey(context.replacement);
  return repairDomain?.({ kind: 'property', property }) == null
    ? null
    : property;
}

// The catalogue names a replacement. Nothing compiles the declaration with it,
// so the rename never claims more than its shape.
const renamedProperty = {
  subject: ['property'],
  positionIncludesSubject: true,
  target: ['property'],
  variant: (record, options) => {
    const replacement = admittedReplacement(record, options);
    return replacement == null
      ? {
          reason: 'no-admissible-replacement',
          kind: 'unknown',
          step: 'report',
        }
      : {
          reason: 'replacement-unvalidated',
          kind: 'rename-property',
          targetFacts: { replacement },
          step: 'edit-source',
        };
  },
};

const unprovenValue = {
  cause: ambiguous('composition', 'compiler-capability'),
  kind: 'make-static',
};
const wrongArguments = {
  cause: established('composition'),
  kind: 'use-static-arguments',
};
// Closed classes of a value the compiler cannot evaluate. Only an argument of
// the wrong count or type is the author's mistake whatever the analysis does.
const nonStaticProblems = {
  'argument-count': wrongArguments,
  'argument-type': wrongArguments,
  'computed-key': unprovenValue,
  'computed-member': unprovenValue,
  'dynamic-name': unprovenValue,
  'dynamic-slot': { ...unprovenValue, list: 'slot', discover: admittedList },
  'member-of-non-object': unprovenValue,
  'missing-value': unprovenValue,
  'mutable-input': unprovenValue,
  'object-method': unprovenValue,
  'property-form': unprovenValue,
  'reassigned-binding': unprovenValue,
  'spread-not-object': unprovenValue,
  'token-path-not-static': unprovenValue,
  'undefined-property': unprovenValue,
  'uninitialized-binding': unprovenValue,
  'unsupported-expression': unprovenValue,
};
const nonStatic = {
  subject: ['problem'],
  positionIncludesSubject: true,
  target: [],
  step: 'edit-source',
  problems: nonStaticProblems,
};

function admittedList({ context }) {
  return Array.isArray(context.admitted) ? context.admitted : undefined;
}

// A gap is incomplete validation whatever the request is. The producers of
// the coverage phase name no role, because no transform read the file.
const coverageGap = {
  unattributed: true,
  subject: ['request', 'source', 'form'],
  positionIncludesSubject: true,
  cause: established('incomplete-validation'),
};
const unresolvedModule = {
  ...coverageGap,
  target: ['request', 'form'],
  step: 'edit-source',
  variant: ({ context }) => {
    const request = context.request ?? context.source;
    return request == null || request === '<computed>'
      ? {
          reason: request == null ? 'missing-request' : 'computed-request',
          kind: 'make-import-static',
        }
      : {
          reason: 'unresolved-request',
          kind: 'resolve-the-reference',
          targetFacts: { request },
        };
  },
};
const unreadFile = {
  ...coverageGap,
  target: [],
  kind: 'unknown',
  unavailable: 'requires-host',
  step: 'resync',
};

// Each registered rule states which public facts name the violation. Every
// public code has an entry here, in `definitionContracts` or in
// `sessionContracts`. A rule outside the three keeps the v1 projection and
// carries no continuity claim.
const contracts = new Map([
  ...[
    ['PMS_INVALID_RESOURCE/registry.resources', 'resource-reference-shape'],
    ['PMS_MISSING_RESOURCE/registry.resources', 'resource-unavailable'],
    ['PMS_RESOURCE_KIND/registry.resources', 'resource-kind-mismatch'],
    [
      'PMS_INVALID_RESOURCE/supported-properties.resource-form',
      'resource-value-shape',
    ],
  ].map(([key, reason]) => [
    key,
    {
      subject: ['property', 'componentPath'],
      reason,
      cause: established('composition'),
      kind: 'unknown',
      target: ['property'],
      step: 'edit-source',
    },
  ]),
  [
    'PMS_FORBIDDEN_VALUE/category-strict',
    {
      ...replaceWithToken,
      variant: ({ context }) =>
        context.tokenId == null
          ? null
          : {
              subject: ['property', 'conditionPath', 'tokenId'],
              reason: context.reason,
              kind: 'use-token-of-category',
              step: 'edit-source',
              validate: true,
            },
    },
  ],
  [
    'PMS_FORBIDDEN_VALUE/property-domain',
    {
      ...declarationValue,
      reason: 'outside-property-domain',
      kind: 'replace-with-value',
      list: 'value',
      step: 'edit-source',
      discover: ({ context }, { repairDomain }) =>
        repairDomain?.({ kind: 'property', property: context.property })
          ?.values,
      // The record pages one list. The second fix names the categories, and
      // the category selector of `diagnostics.candidates` pages each of them.
      alternative: ({ context }, { repairDomain }) => {
        const categories = repairDomain?.({
          kind: 'property',
          property: context.property,
        })?.tokens.filter(
          (category) =>
            repairDomain({
              kind: 'token',
              category,
              property: context.property,
            }).length > 0,
        );
        return categories == null || categories.length === 0
          ? null
          : {
              kind: 'replace-with-token',
              applicability: 'placeholder',
              target: { property: context.property, categories },
              prerequisites: [],
              unavailable: null,
            };
      },
      validate: true,
    },
  ],
  // No producer raises this code: a page gets the unknown-token answer for a
  // private name. The entry keeps the same answer for a record that has it.
  [
    'PMS_TOKEN_NOT_PUBLIC/visibility.consumer',
    {
      subject: ['property', 'conditionPath', 'tokenId'],
      positionIncludesSubject: true,
      reason: 'token-unavailable',
      kind: 'use-declared-token',
      list: 'token',
      target: ['property', 'tokenId'],
      step: 'discover',
      discover: declaredTokens,
      emptyVocabulary: true,
    },
  ],
  ['PMS_UNSUPPORTED_PROPERTY/supported-properties.alias', renamedProperty],
  ['PMS_UNSUPPORTED_PROPERTY/supported-properties.deprecated', renamedProperty],
  [
    'PMS_UNSUPPORTED_PROPERTY/supported-properties.vendor-extension',
    renamedProperty,
  ],
  [
    'PMS_UNSUPPORTED_PROPERTY/supported-properties.custom-property',
    {
      subject: ['property'],
      positionIncludesSubject: true,
      reason: 'compiler-owned-custom-property',
      cause: established('composition'),
      kind: 'unknown',
      target: ['property'],
      step: 'report',
    },
  ],
  ...CONDITION_SAFETY_RULES.map((rule) => [
    `PMS_UNKNOWN_CONDITION/${rule}`,
    {
      subject: ['key'],
      positionIncludesSubject: true,
      reason: rule.slice('value-safety.'.length),
      cause: established('composition'),
      kind: 'unknown',
      target: [],
      step: 'report',
    },
  ]),
  [
    'PMS_UNSUPPORTED_PROPERTY/supported-properties.unrecognized',
    {
      subject: ['property'],
      positionIncludesSubject: true,
      reason: 'property-unrecognized',
      cause: ambiguous('composition', 'compiler-capability'),
      kind: 'rename-property',
      list: 'property',
      target: ['property'],
      step: 'edit-source',
      discover: (_, { repairDomain }) => {
        const properties = repairDomain?.({ kind: 'property' });
        return properties == null ? undefined : Object.keys(properties);
      },
    },
  ],
  ['PMS_NON_STATIC_VALUE/static-resolution', nonStatic],
  ['PMS_NON_STATIC_VALUE/token.usage', nonStatic],
  ['PMS_NON_STATIC_VALUE/patterns.static-input', nonStatic],
  ['PMS_NON_STATIC_VALUE/patterns.static-name', nonStatic],
  [
    'PMS_NON_STATIC_VALUE/recipe.slots',
    { ...nonStatic, subject: ['problem', 'recipeId'], target: ['recipeId'] },
  ],
  [
    'PMS_INVALID_RECIPE_SLOT/recipe.slots',
    {
      subject: ['recipeId', 'slot'],
      positionIncludesSubject: true,
      reason: 'slot-undeclared',
      kind: 'use-declared-slot',
      list: 'slot',
      target: ['recipeId', 'slot'],
      step: 'edit-source',
      discover: admittedList,
      validate: true,
    },
  ],
  [
    'PMS_UNSUPPORTED_FEATURE/static-resolution.prototype-name',
    {
      subject: ['namespace'],
      positionIncludesSubject: true,
      reason: 'reserved-namespace-name',
      cause: established('composition'),
      kind: 'rename-namespace',
      target: ['namespace'],
      step: 'edit-source',
    },
  ],
  [
    'PMS_ROLE_VIOLATION/profile.closed.roles',
    {
      subject: ['key', 'imported', 'source'],
      positionIncludesSubject: true,
      cause: established('composition'),
      step: 'edit-source',
      variant: ({ context }) =>
        context.key == null
          ? {
              reason: 'author-entry-point',
              kind: 'remove-the-import',
              target: ['imported', 'source'],
            }
          : {
              reason: 'self-declared-authority',
              kind: 'remove-authority-key',
              target: ['key'],
              // A reserved name is never data. `role` and `trusted` can also
              // name an axis or a parameter the author meant.
              equivalent: context.scope === 'reserved-namespace',
            },
    },
  ],
  [
    'PMS_UNVERIFIED_PROPS_SOURCE/provenance.props-argument',
    {
      subject: ['argumentIndex'],
      positionIncludesSubject: true,
      reason: 'unproven-props-argument',
      cause: ambiguous('composition', 'compiler-capability'),
      kind: 'pass-compiled-reference',
      target: ['argumentIndex'],
      step: 'edit-source',
    },
  ],
  [
    'PMS_UNVERIFIED_PROVENANCE/provenance.binding',
    {
      subject: ['mode'],
      positionIncludesSubject: true,
      reason: 'provenance-not-durable',
      cause: ambiguous('composition', 'compiler-capability'),
      kind: 'keep-inside-helpers',
      target: [],
      step: 'edit-source',
    },
  ],
  ['PMS_COVERAGE_GAP/coverage.local-imports', unresolvedModule],
  ['PMS_COVERAGE_GAP/coverage.dynamic-modules', unresolvedModule],
  [
    'PMS_COVERAGE_GAP/coverage.relay-depth',
    {
      ...coverageGap,
      subject: ['source', 'exported', 'local'],
      reason: 'relay-depth-exceeded',
      kind: 'use-forwarded-binding',
      target: ['source', 'exported', 'maxRelayDepth'],
      step: 'edit-source',
    },
  ],
  [
    'PMS_COVERAGE_GAP/coverage.source-syntax',
    {
      ...coverageGap,
      reason: 'syntax-error',
      kind: 'fix-syntax',
      target: [],
      step: 'edit-source',
    },
  ],
  [
    'PMS_COVERAGE_GAP/coverage.roots',
    { ...unreadFile, reason: 'root-missing' },
  ],
  [
    'PMS_COVERAGE_GAP/coverage.readable',
    { ...unreadFile, reason: 'file-unreadable' },
  ],
  [
    'PMS_COVERAGE_GAP/coverage.expected-vs-analysed',
    { ...unreadFile, reason: 'file-not-analysed' },
  ],
  // The compiler cannot tell a stale generated file from an import of another
  // project's output.
  [
    'PMS_GENERATED_ARTIFACT_MISMATCH/provenance.generated-artifact',
    {
      subject: ['source'],
      positionIncludesSubject: true,
      reason: 'generated-artifact-not-owned',
      cause: ambiguous('composition', 'environment'),
      kind: 'unknown',
      target: ['source'],
      step: 'report',
    },
  ],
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
      validate: true,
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
      validate: true,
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
      validate: true,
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
    'PMS_UNSUPPORTED_PROPERTY_FORM/supported-properties.composite-mode',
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
    'PMS_UNKNOWN_CONDITION/conditions.raw-key',
    {
      phases: ['policy'],
      subject: ['namespace', 'property', 'condition'],
      positionIncludesSubject: true,
      vocabulary: 'condition',
      kind: 'use-declared-condition',
      list: 'condition',
      target: ['namespace', 'property', 'condition'],
      step: 'discover',
    },
  ],
  [
    'PMS_UNKNOWN_CONDITION/conditions.intersection',
    {
      phases: ['policy'],
      subject: ['namespace', 'property', 'condition'],
      positionIncludesSubject: true,
      reason: 'condition-intersection',
      kind: 'use-declared-condition',
      target: ['namespace', 'property', 'condition'],
      step: 'edit-source',
    },
  ],
  [
    'PMS_UNKNOWN_CONDITION/recipe.responsive-map',
    {
      phases: ['build-selection'],
      subject: ['recipeId', 'axis', 'condition'],
      reason: 'invalid-responsive-map',
      kind: 'use-declared-condition',
      list: 'condition',
      target: ['recipeId', 'axis', 'condition'],
      step: 'edit-source',
      discover: admittedList,
    },
  ],
  [
    'PMS_UNKNOWN_CONDITION/patterns.raw-condition-key',
    {
      phases: ['patterns'],
      subject: ['patternId', 'parameter', 'condition'],
      positionIncludesSubject: true,
      vocabulary: 'condition',
      kind: 'use-declared-condition',
      list: 'condition',
      target: ['patternId', 'parameter', 'condition'],
      step: 'discover',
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
    'PMS_UNKNOWN_CONDITION/registry.markers',
    {
      phases: ['transform'],
      subject: ['markerName'],
      reason: 'site-admissibility-unproven',
      kind: 'unknown',
      target: ['markerName'],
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
      authorKind: 'declare-enhancement',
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
      authorKind: 'declare-enhancement',
    },
  ],
]);

const definitionRules = {
  PMS_INVALID_RESOURCE: [
    'definition.resources',
    'definition.recipes.css.registry.resources',
    'definition.recipes.css.supported-properties.resource-form',
  ],
  PMS_MISSING_RESOURCE: [
    'definition.resources',
    'definition.recipes.css.registry.resources',
    'definition.packages',
  ],
  PMS_RESOURCE_KIND: [
    'definition.resources',
    'definition.recipes.css.registry.resources',
  ],
  PMS_RESOURCE_CYCLE: ['definition.resources'],
  PMS_PRIVATE_RESOURCE: ['definition.resources'],
  PMS_UNKNOWN_TOKEN: [
    'definition.tokens.empty-segment',
    'definition.tokens.reference',
    'definition.themes.unknown-override',
    'definition.themes.reference',
    'definition.recipes.css.registry.tokens',
    'definition.packages',
  ],
  PMS_DUPLICATE_TOKEN: ['definition.tokens.duplicate'],
  PMS_TOKEN_CYCLE: ['definition.tokens.cycle'],
  PMS_INVALID_TOKEN_CATEGORY: [
    'definition.tokens.category',
    'definition.themes.category',
    'definition.recipes.css.category-strict',
  ],
  PMS_FORBIDDEN_VALUE: [
    'definition.tokens.shape',
    'definition.tokens.fallback',
    ...CONDITION_SAFETY_RULES,
    'value-safety.non-finite',
    'definition.recipes.css.category-strict',
    'definition.recipes.css.structural-domain',
    'definition.recipes.css.property-domain',
  ],
  PMS_INVALID_THEME: [
    'definition.themes.shape',
    'definition.themes.parent-type',
    'definition.themes.overrides-shape',
  ],
  PMS_UNKNOWN_THEME: ['definition.themes.unknown-parent'],
  PMS_THEME_CYCLE: ['definition.themes.inheritance-cycle'],
  PMS_THEME_TOKEN_CYCLE: ['definition.themes.token-cycle'],
  PMS_UNKNOWN_CONDITION: [
    'definition.conditions.shape',
    'definition.tokens.condition',
    'definition.recipes.responsive',
    'definition.recipes.css.conditions.named-only',
    'definition.recipes.css.conditions.raw-key',
    'definition.recipes.css.conditions.intersection',
    ...CONDITION_SAFETY_RULES,
    ...CONDITION_SAFETY_RULES.map((rule) => `definition.recipes.css.${rule}`),
    'definition.packages',
  ],
  PMS_INVALID_RECIPE: [
    'definition.recipes.shape',
    'definition.recipes.compounds-shape',
    'definition.recipes.compound-no-axis',
    'definition.recipes.responsive',
  ],
  PMS_INVALID_RECIPE_SLOT: [
    'definition.recipes.slots',
    'definition.recipes.unknown-slot',
  ],
  PMS_INVALID_VARIANT_KEY: [
    'definition.recipes.axis-name',
    'definition.recipes.unknown-axis',
  ],
  PMS_INVALID_VARIANT_VALUE: [
    'definition.recipes.unknown-value',
    'definition.recipes.default-type',
    'definition.recipes.compound-empty-domain',
    'definition.recipes.compound-duplicate-value',
  ],
  PMS_AMBIGUOUS_RECIPE_COMPOUND: [
    'definition.recipes.compound-duplicate-predicate',
  ],
  PMS_UNSUPPORTED_FEATURE: ['definition.recipes.jsx'],
  PMS_UNSUPPORTED_PROPERTY_FORM: [
    'definition.recipes.css.supported-properties.composite-forms',
    'definition.recipes.css.supported-properties.composite-mode',
  ],
  PMS_UNSUPPORTED_PROPERTY: [
    'definition.recipes.css.supported-properties.not-admitted',
    'definition.recipes.css.supported-properties.alias',
    'definition.recipes.css.supported-properties.deprecated',
    'definition.recipes.css.supported-properties.platform-extension',
    'definition.recipes.css.supported-properties.unrecognized',
    'definition.recipes.css.supported-properties.custom-property',
    'definition.recipes.css.supported-properties.vendor-extension',
  ],
  PMS_INVALID_DEFINITION: [
    'definition.system-id',
    'definition.shape',
    'definition.packages',
  ],
  PMS_INVALID_PROPERTY_DOMAIN: [
    'property-domains.malformed',
    'property-domains.unknown-property',
    'property-domains.composite-form',
    'property-domains.platform-extension',
    'property-domains.malformed-entry',
    'property-domains.unknown-member',
    'property-domains.empty',
    'property-domains.malformed-member',
    'property-domains.malformed-value',
    'property-domains.duplicate',
    'property-domains.outside-standard',
    'property-domains.empty-category',
    'property-domains.pattern-conflict',
    'property-domains.range-removed',
    'property-domains.grammar-mismatch',
    'property-domains.grammar-unsupported',
    'property-domains.unit-not-applicable',
    'property-domains.out-of-bounds',
    'property-domains.non-integer',
    'property-domains.non-canonical',
    'property-domains.non-finite',
    'property-domains.precision',
    'property-domains.css-wide-unsupported',
    'property-domains.unsafe-text',
    'property-domains.unresolved-name',
  ],
  PMS_INVALID_METADATA: [
    'metadata.malformed',
    'metadata.unsupported-position',
    'metadata.unknown-field',
    'metadata.field-type',
    'metadata.text',
    'metadata.too-large',
    'metadata.total-too-large',
    'metadata.unknown-child',
    'metadata.unknown-reference',
    'metadata.private-reference',
    'metadata.self-reference',
    'metadata.reference-kind',
    'metadata.replacement-kind',
    'metadata.replacement-cycle',
    'metadata.invalid-example',
    'metadata.private-identifier',
  ],
};
const configurationRules = {
  PMS_INVALID_TARGET_CONFIG: [
    'targets.config',
    'targets.query.syntax',
    'targets.query.clock',
    'targets.query.ambient',
    'targets.query.unclassified',
    'targets.query.resolution',
    'targets.profile.unknown',
    'targets.below-minimum',
  ],
  PMS_INCOMPATIBLE_TARGET_ENGINE: ['targets.engine.none-announced'],
  PMS_INVALID_ENHANCEMENT_POLICY: ['targets.enhancement.policy'],
};
const configurationWarnings = {
  PMS_INCOMPATIBLE_TARGET_ENGINE: [
    'targets.engine.obsolete',
    'targets.engine.unannounced',
  ],
  PMS_TARGET_ENHANCEMENT_INEFFECTIVE: ['targets.enhancement.ineffective'],
};

const rowsOf = (rules, contract) =>
  Object.entries(rules).flatMap(([code, names]) =>
    names.map((rule) => [`${code}/${rule}`, contract]),
  );

/** At least one announced engine is known to lack the feature. */
const knownIncompatibility = ({ context }) =>
  context.engines?.some(({ state }) => state === 'incompatible') === true
    ? established('target-incompatibility')
    : ambiguous('target-incompatibility', 'compiler-capability');

// The declarations of the design system and its browser targets. A page cannot
// edit either, so each fix names the role that can and offers nothing else.
// A `blocking` rule leaves no current design system: a current one proves that
// its diagnostic is gone.
const definitionContracts = new Map([
  ...rowsOf(definitionRules, {
    scope: 'definition',
    kind: 'edit-design-system-definition',
    blocking: true,
  }),
  ...rowsOf(configurationRules, {
    scope: 'configuration',
    kind: 'edit-configuration',
    blocking: true,
  }),
  ...rowsOf(configurationWarnings, {
    scope: 'configuration',
    kind: 'edit-configuration',
  }),
  // The queries are declared in the definition, also when a page combines them.
  ...rowsOf(
    { PMS_MIXED_WIDTH_UNITS: ['conditions.mixed-width-units'] },
    { scope: 'definition', kind: 'edit-design-system-definition' },
  ),
  [
    'PMS_TARGET_ENHANCEMENT_DEGRADED/targets.enhancement.degraded',
    {
      scope: 'configuration',
      cause: knownIncompatibility,
      reason: 'declared-fallback-applies',
      kind: null,
    },
  ],
]);

const reportEnvironment = {
  cause: established('environment'),
  step: 'report',
};
const refreshStale = { cause: established('stale-state'), step: 'refresh' };
const correctRequest = { cause: established('request'), step: 'fix-request' };
const afterRefresh = { cause: unknown, step: 'refresh' };

/** `PMS_INVALID_REVISION` by its closed `context.reason`. */
const invalidRevisionReasons = {
  'malformed-identity': correctRequest,
  'foreign-identity': correctRequest,
  'foreign-ticket': correctRequest,
  'uncovered-source': correctRequest,
  'not-initialized': correctRequest,
  'already-initialized': correctRequest,
  'not-validated': correctRequest,
  // These state a failed precondition. The records of the revision say why.
  'revision-invalid': afterRefresh,
  'no-publishable-candidate': afterRefresh,
  'outside-root-retention': afterRefresh,
  'design-system-unavailable': afterRefresh,
  'snapshot-disabled': {
    cause: established('compiler-capability'),
    step: 'report',
  },
  'publication-disabled': correctRequest,
  'output-owned': {
    cause: established('authority'),
    step: 'request-capability',
  },
  'no-css-artifact': reportEnvironment,
  'no-generated-artifacts': reportEnvironment,
};

// Failures of one request or session. No edit of a project repairs them, and
// a record of one request is never compared with another.
const sessionContracts = new Map([
  ['PMS_STALE_REVISION', refreshStale],
  ['PMS_SUPERSEDED_REVISION', refreshStale],
  ['PMS_SESSION_CLOSED', refreshStale],
  ['PMS_INVALID_REVISION', { reasons: invalidRevisionReasons }],
  ['PMS_ABI_MISMATCH', reportEnvironment],
  ['PMS_GENERATED_ARTIFACT_MISMATCH', reportEnvironment],
  ['PMS_UNSAFE_AUDIT_PATH', reportEnvironment],
  // The arguments of the raw SDK, the session configuration among them.
  ['PMS_INVALID_REQUEST', correctRequest],
  ['PMS_INVALID_CONFIG', correctRequest],
  ['PMS_INVALID_OUTPUT', reportEnvironment],
  ['PMS_WATCHER_UNAVAILABLE', reportEnvironment],
]);

/** Every contract of the compiler, for the tests that prove it exhaustive. */
export function diagnosticContractKeys() {
  return {
    page: [...contracts.keys()],
    definition: [...definitionContracts.keys()],
    session: [...sessionContracts.keys()],
    invalidRevisionReasons: Object.keys(invalidRevisionReasons),
    nonStaticProblems: Object.keys(nonStaticProblems),
  };
}

/** A diagnostic of the design-system definition or the target configuration. */
function definitionContractOf({ code, rule, phase } = {}) {
  // The same condition safety rule applies to registry text and page keys.
  if (phase === 'policy' && rule?.startsWith('value-safety.')) return undefined;
  return definitionContracts.get(`${code}/${rule}`);
}

export function isDefinitionDiagnostic(diagnostic) {
  return definitionContractOf(diagnostic) != null;
}

const hasPrivateReference = (value) =>
  value != null &&
  typeof value === 'object' &&
  (value.visibility === 'private' ||
    Object.values(value).some(hasPrivateReference));

// These rules can fail at several places of one entity. The record of a private
// declaration names none of them, so two such violations can look the same,
// and none of them has an identity.
const UNPLACED_RULES = [
  /^definition\.resources$/,
  /^definition\.recipes\.(?!(?:jsx|slots|compounds-shape)$)/,
  /^definition\.tokens\.(?:empty-segment|duplicate|shape)$/,
  /^definition\.themes\.unknown-override$/,
  /^property-domains\.malformed-value$/,
];

// A position in a list or a map: removing an earlier entry moves the others.
const hasPosition = ({ field }) =>
  Array.isArray(field) && field.some((step) => typeof step !== 'string');

// The digests cover the public context only, which the record already shows.
// The ordinal of a private entity moves with the other private entities, so
// its anchor is never matched across revisions.
function definitionIdentity({ code, rule, context }, { scope: kind }) {
  // A vocabulary list is no fact of the violation.
  const {
    entity,
    admitted: _admitted,
    candidates: _candidates,
    engines: _engines,
    ...subject
  } = context;
  const place =
    entity ??
    (rule === 'definition.system-id'
      ? { field: 'systemId' }
      : typeof context.property === 'string'
        ? { property: context.property }
        : typeof context.feature === 'string'
          ? {
              feature: context.feature,
              profile: context.profile ?? null,
              owner: context.owner ?? null,
            }
          : typeof (context.profile ?? context.ref) === 'string'
            ? { profile: context.profile ?? context.ref }
            : null);
  // Without a place, two violations could not be told apart.
  if (
    place == null ||
    hasPosition(context) ||
    UNPLACED_RULES.some((unplaced) => unplaced.test(rule))
  )
    return null;
  const anchor = hasPrivateReference(context) ? 'private-entity' : 'entity';
  const scope = { kind };
  const site = recordInfo([1, scope, 'design-system', anchor, place]).sha256;
  return {
    schemaVersion: 1,
    id: recordInfo([1, site, code, rule, subject]).sha256,
    site,
    group: null,
    anchor,
    scope,
    sourceDigest: null,
  };
}

const pick = (context, keys) =>
  Object.fromEntries(
    keys
      .filter((key) => context[key] !== undefined)
      .map((key) => [key, context[key]]),
  );

function definitionRecord(record, contract, diagnostic) {
  const { rule, context } = record;
  const { admitted: _admitted, ...publicContext } = context;
  const fix =
    contract.kind == null
      ? null
      : {
          kind: contract.kind,
          applicability: 'not-applicable',
          target:
            diagnostic.repair?.target ??
            pick(context, [
              'entity',
              'field',
              'property',
              'feature',
              'profile',
              'ref',
            ]),
          prerequisites: ['role:design-system'],
          unavailable: 'requires-design-system-role',
        };
  const expected = { ...record.expected, visibility: null, static: null };
  return {
    ...record,
    role: 'design-system',
    context: publicContext,
    expected,
    candidates: [],
    candidatesTotal: 0,
    candidatesTruncated: false,
    candidatesQuery: {},
    repair: {
      kind: fix?.kind ?? 'unknown',
      applicable: false,
      target: fix?.target ?? null,
      expected,
      reason: fix?.unavailable ?? 'no-action-required',
    },
    cause: {
      ...(contract.cause?.(record) ?? established('definition')),
      reason: contract.reason ?? rule,
      exhaustive: false,
    },
    fixes: fix == null ? [] : [fix],
    next: [{ step: 'report' }],
    identity: definitionIdentity(record, contract),
    relations: [],
  };
}

function sessionRecord(record, contract) {
  const reason = record.context.reason ?? null;
  const selected =
    contract.reasons == null
      ? contract
      : Object.hasOwn(contract.reasons, reason)
        ? contract.reasons[reason]
        : { cause: unknown, step: 'report' };
  return {
    ...record,
    candidatesQuery: {},
    cause: {
      ...selected.cause,
      reason: reason ?? record.rule ?? 'unknown',
      exhaustive: false,
    },
    fixes: [],
    next: [{ step: selected.step }],
    identity: null,
    relations: [],
  };
}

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
  const anchorPath = structural ?? [
    source.line ?? context.line ?? null,
    source.column,
  ];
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
  const matched = (entry, index) => {
    const current = sites.get(entry.site) ?? [];
    if (current.includes(entry.id))
      return { index, state: 'persisting', evidence: 'same-id' };
    return current.length === 0
      ? null
      : {
          index,
          state: 'superseded',
          evidence: 'same-site',
          replacements: current.slice(0, 8),
          replacementsTotal: current.length,
        };
  };
  return baseline.entries.map((entry, index) => {
    const unknown = (evidence) => ({ index, state: 'unknown', evidence });
    if (!sameProject) return unknown('foreign-baseline');
    const key = `${entry.code}/${entry.rule}`;
    const definition = definitionContracts.get(key);
    if (definition == null && !contracts.has(key))
      return unknown('unknown-contract');
    if (['definition', 'configuration'].includes(entry.scope.kind)) {
      const match = entry.anchor === 'entity' ? matched(entry, index) : null;
      if (match != null) return match;
      if (accepted)
        return { index, state: 'resolved', evidence: 'revision-accepted' };
      if (available && definition?.blocking)
        return { index, state: 'resolved', evidence: 'definition-accepted' };
      if (entry.anchor !== 'entity') return unknown('private-anchor');
      return unknown(available ? 'revision-not-accepted' : 'first-error-phase');
    }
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
      const match = matched(entry, index);
      if (match != null) return match;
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
  const key = `${code}/${rule}`;
  const definition = definitionContractOf(record);
  if (definition != null)
    return definitionRecord(record, definition, diagnostic);
  const base = contracts.get(key);
  if (base == null) {
    const session = sessionContracts.get(code);
    return session == null ? null : sessionRecord(record, session);
  }
  const problem = base.problems;
  if (problem != null && !Object.hasOwn(problem, context.problem)) return null;
  const contract = {
    ...base,
    ...problem?.[context.problem],
    ...base.dispositions?.get(context.disposition),
    ...base.variant?.(record, options),
  };
  if (
    contract.authorKind != null &&
    role !== 'page' &&
    context.enforcement !== 'advisory'
  )
    return definitionRecord(
      record,
      {
        scope: 'definition',
        kind: contract.authorKind,
        reason: contract.reason,
        cause: () => contract.cause,
      },
      { repair: { target: { feature: context.feature } } },
    );
  // The rest of the projection admits only consumer source facts.
  if (
    (contract.phases != null && !contract.phases.includes(record.phase)) ||
    !(role === 'page' || (role == null && contract.unattributed)) ||
    context.enforcement === 'advisory'
  )
    return null;

  const target = {
    ...Object.fromEntries(
      contract.target.map((name) => [name, context[name] ?? null]),
    ),
    ...contract.targetFacts,
  };
  const vocabulary =
    contract.vocabulary == null || !record.coverage.analysed
      ? null
      : options.repairDomain?.({ kind: contract.vocabulary });
  const discovered =
    contract.list === 'condition' && contract.discover == null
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
        : contract.equivalent
          ? 'equivalent'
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
  if (contract.list === 'value' && context.canonical !== undefined) {
    const index = entries.findIndex(({ value }) => value === context.canonical);
    if (index > 0) entries.unshift(...entries.splice(index, 1));
  }
  // Token prefixes are ordered by name. Paging uses the declaration order.
  const inline =
    contract.list === 'token'
      ? [...entries].sort((a, b) => compareText(a.value, b.value))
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
    expected.range = null;
  }
  const fix = {
    kind: contract.kind,
    applicability,
    target,
    prerequisites: [],
    unavailable,
    ...(domain?.list === 'fix' ? { candidates: list } : {}),
  };
  const alternative = contract.alternative?.(record, options);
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
        ['condition', 'pattern-value', 'token'].includes(contract.list)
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
    fixes: alternative == null ? [fix] : [fix, alternative],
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
