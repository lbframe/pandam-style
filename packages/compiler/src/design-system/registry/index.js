/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - canonical registry (ARC-07/ARC-08, D-03/D-04).
 * Token semantics carried over from @pandacss/token-dictionary
 * (chakra-ui/panda @ 1a310482, packages/token-dictionary): identity by path
 * `category.segment`, references between tokens, per-theme views.
 * Panda emission replaced: the registry produces inputs for the fork
 * du fork (defineVars/createTheme), pas de CSS propre.
 */

import { normalizeEnhancements } from '../../targets/policy';
import {
  derivedDomains,
  effectivePropertiesOf,
  normalizePropertyDomains,
  patternConflicts,
  packageApprovals,
  patternApprovals,
  unresolvedPlacements,
} from '../policy/domains';
import { undoLiterals } from '../policy/composite-forms';
import { definedGridLines } from '../policy/grid-domains';
import { createHash } from 'crypto';
import { isDeepStrictEqual } from 'node:util';
import { count } from '../../observability/metrics';
import { diagnostic, PmsError, Codes } from '../../protocol/diagnostics';
import { recordNumericFacts } from '../policy/numeric-facts';
import {
  joinConditions,
  parseCondition,
  parseRelation,
} from '../policy/conditions';
import {
  conditionHint,
  isBaseCondition,
  MAX_CONDITIONS,
} from '../policy/condition-names';
import { authorTextInspector } from '../policy/value-safety';
import { validateRecipeDefinition } from '../recipes/validate';
import { PATTERN_IDS } from '../patterns/compile';
import { OPTIONAL_PATTERN_IDS } from '../patterns/optional';
import { buildSemantics } from '../semantics/build';
import { vocabularyShapeOf } from '../semantics/references';
import { referringArms } from '../tokens/conditional';
import { isConditionalInput, isTokenLeaf } from '../tokens/leaf';
import {
  definitionDiagnostic,
  definitionReferences,
  valueSafetyDiagnostic,
} from './diagnostics';
import {
  keepPrivacy,
  privacyOf,
  refusedName,
  refusedValue,
  shownPath,
} from './refusals';
import { tokenBranches } from './token-branches';
import { assertCollections } from './ingress';
import { packagesOf } from './packages';
import { fontFinder } from './global-rules';
import { buildResourceGraph } from './resources';
import { digestTypedData } from '../semantics/fingerprints';

const lexicalCompare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** CE-09.2: the files of a build that has no project. */
export const NO_FILES = Object.freeze({
  file: () => ({ reason: 'file-context' }),
  package: () => ({ reason: 'file-context' }),
});

function canonicalize(value) {
  if (Array.isArray(value)) {
    // Semantic order preserved (axisOrder, cycle paths...)
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      out[k] = canonicalize(value[k]);
    }
    return out;
  }
  return value;
}

export function registryDigest(registryPayload) {
  const json = JSON.stringify(canonicalize(registryPayload));
  return createHash('sha256').update(json).digest('hex').slice(0, 16);
}

function flattenTokens(
  category,
  node,
  prefix,
  out,
  diagnostics,
  duplicates,
  safety,
  entityOf = () => null,
  trail = null,
) {
  const start = trail ?? [{ index: safety.categories.indexOf(category) }];
  const at = (key) => ({ index: Object.keys(node).indexOf(key) });
  // A private token, or a group, which can hold private ones only, is placed
  // by position.
  const report = (code, rule, message, key, refused) => {
    const entry = node[key];
    const tokenPath = prefix === '' ? key : `${prefix}.${key}`;
    const isNamed =
      !safety.isPrivate(`${category}.${tokenPath}`) &&
      (entry === null || typeof entry !== 'object' || isTokenLeaf(entry));
    diagnostics.push(
      definitionDiagnostic({
        code,
        rule,
        message,
        field: 'tokens',
        entity: entityOf(),
        path: [
          'tokens',
          ...(isNamed ? shownPath([category, tokenPath]) : [...start, at(key)]),
        ],
        ...(isNamed && refused !== undefined
          ? { refused: refusedValue(refused, safety.hides) }
          : {}),
      }),
    );
  };
  for (const key of Object.keys(node)) {
    // AG-03.1: a `meta` key in a token group is never a path segment; it is
    // reported as `metadata.unsupported-position` (semantics/build.js).
    if (key === 'meta') continue;
    if (key === '') {
      report(
        Codes.UNKNOWN_TOKEN,
        'definition.tokens.empty-segment',
        'A token path contains an empty segment.',
        key,
      );
      continue;
    }
    const path = prefix === '' ? key : `${prefix}.${key}`;
    const entry = node[key];
    if (isTokenLeaf(entry)) {
      const tokenId = `${category}.${path}`;
      const conditional =
        typeof entry.ref !== 'string' && isConditionalInput(entry.value);
      if (
        !conditional &&
        entry.value != null &&
        typeof entry.value !== 'string' &&
        typeof entry.value !== 'number'
      ) {
        report(
          Codes.FORBIDDEN_VALUE,
          'definition.tokens.shape',
          'A token declaration must contain a supported value or reference.',
          key,
          entry.value,
        );
        continue;
      }
      // S1 tokenizes the value once; its numeric facts reuse the tokens.
      if (entry.value != null && !conditional) {
        const { unsafe } = safety.inspect(entry.value, 'value');
        if (unsafe != null) safety.refusals.set(tokenId, unsafe);
      }
      if (out[tokenId] != null) {
        duplicates.add(tokenId);
        report(
          Codes.DUPLICATE_TOKEN,
          'definition.tokens.duplicate',
          'Several declarations use the same token address.',
          key,
        );
        continue;
      }
      out[tokenId] = {
        tokenId,
        category,
        path,
        visibility: entry.visibility === 'private' ? 'private' : 'public',
        value: entry.value != null && !conditional ? String(entry.value) : null,
        ref: typeof entry.ref === 'string' ? entry.ref : null,
      };
      if (conditional) safety.conditional.set(tokenId, entry.value);
    } else if (entry !== null && typeof entry === 'object') {
      flattenTokens(
        category,
        entry,
        path,
        out,
        diagnostics,
        duplicates,
        safety,
        entityOf,
        [...start, at(key)],
      );
    } else {
      report(
        Codes.FORBIDDEN_VALUE,
        'definition.tokens.shape',
        'A token declaration must contain a supported value or reference.',
        key,
        entry,
      );
    }
  }
}

// `systemId` is copied into every identity and generated file, so it is bounded
// where it enters (AG-01.1). The diagnostic echoes its type and size only.
const MAX_SYSTEM_ID_BYTES = 128;

function assertSystemId(definition) {
  const systemId = definition?.systemId;
  const bytes =
    typeof systemId === 'string' ? Buffer.byteLength(systemId, 'utf8') : null;
  if (bytes != null && bytes > 0 && bytes <= MAX_SYSTEM_ID_BYTES) return;
  throw new PmsError([
    diagnostic({
      code: Codes.INVALID_DEFINITION,
      phase: 'design-system',
      rule: 'definition.system-id',
      message: `The design-system definition requires a systemId string of 1 to ${MAX_SYSTEM_ID_BYTES} UTF-8 bytes.`,
      context: {
        field: 'systemId',
        actualType: systemId === null ? 'null' : typeof systemId,
        bytes,
      },
    }),
  ]);
}

/**
 * `authorTexts` is a holder the caller keeps across builds of one
 * definition (a session): S1 results and numeric facts of the token texts
 * that did not change are reused (policy/value-safety.js
 * `authorTextInspector`, policy/numeric-facts.js `recordNumericFacts`).
 */
export function buildRegistry(
  definition,
  metadataInputs,
  authorTexts = null,
  files = NO_FILES,
) {
  assertSystemId(definition);
  // CE-10.3: the facts of the packages in this definition, or null.
  const packages = packagesOf(definition);
  assertCollections(definition, packages);
  const diagnostics = [];
  const {
    systemId,
    tokens = {},
    themes = {},
    conditions = {},
    markers = [],
    recipes = {},
  } = definition;
  const tokensOut = {};
  // S1 for the token, theme and condition texts; the numeric facts reuse
  // its tokens.
  const inspect = authorTextInspector(authorTexts);
  const privacy = privacyOf(definition);
  const hides = (kind, name) => privacy[kind](name);
  const visibilityOf = (kind) => (_declaration, name) =>
    privacy[kind](name) ? 'private' : 'public';
  const safety = {
    inspect,
    refusals: new Map(),
    conditional: new Map(),
    categories: Object.keys(tokens),
    isPrivate: privacy.token,
    hides,
  };
  const duplicateTokenIds = new Set();

  for (const category of Object.keys(tokens)) {
    if (category === 'meta') continue; // AG-03.1: unsupported position
    flattenTokens(
      category,
      tokens[category],
      '',
      tokensOut,
      diagnostics,
      duplicateTokenIds,
      safety,
    );
  }

  const tokenReference = definitionReferences(
    'token',
    tokensOut,
    visibilityOf('token'),
    duplicateTokenIds,
  );
  const assertSafeTokens = (entityOf = () => null) => {
    for (const [tokenId, unsafe] of safety.refusals) {
      const token = tokenReference(tokenId);
      diagnostics.push(
        valueSafetyDiagnostic(
          Codes.FORBIDDEN_VALUE,
          unsafe,
          'A token value cannot be serialized as safe CSS.',
          { field: 'tokens', entity: entityOf() ?? token, token },
        ),
      );
    }
    if (safety.refusals.size > 0) throw new PmsError(diagnostics);
  };
  assertSafeTokens();
  // The branch of a public conditional token that holds a bad reference.
  const branchSite = (tokenId, arm) =>
    arm?.conditions === undefined || privacy.token(tokenId)
      ? {}
      : { conditionPath: arm.conditions };
  const failToken = (code, rule, message, tokenId, facts = {}) => {
    throw new PmsError([
      definitionDiagnostic({
        code,
        rule,
        message,
        field: 'ref',
        entity: tokenReference(tokenId),
        ...facts,
      }),
    ]);
  };
  // What a public token wrote, and the token that a reference reaches.
  const isPublicToken = (tokenId) =>
    Object.hasOwn(tokensOut, tokenId) &&
    !privacy.token(tokenId) &&
    !duplicateTokenIds.has(tokenId);
  const refusedReference = (tokenId, ref) =>
    !isPublicToken(tokenId) || duplicateTokenIds.has(ref)
      ? {}
      : { refused: refusedName('token', ref, privacy.token(ref)) };
  const renderTheme = definitionReferences(
    'theme',
    themes,
    visibilityOf('theme'),
  );
  const themeReference = (name) => (name === 'base' ? null : renderTheme(name));
  // Resolved before the tokens only when one of them uses a condition.
  let conditionTable = null;

  // CE-09.1: the fonts that a token or a theme names.
  const fonts = fontFinder(definition.resources, privacy.resource);
  const branches = tokenBranches({
    conditions,
    fonts,
    conditionTable: () => (conditionTable ??= resolveConditions()),
    tokenReference,
    themeReference,
    isPublicToken,
    inspect,
    diagnostics,
  });
  branches.bind(safety.conditional, tokensOut, null);

  // Reference and cycle resolution (ARC-08). No silent fallback.
  const resolved = {};
  const visiting = [];
  const resolveToken = (tokenId) => {
    if (resolved[tokenId]) return resolved[tokenId];
    const t = tokensOut[tokenId];
    if (t == null) {
      failToken(
        Codes.UNKNOWN_TOKEN,
        'definition.tokens.reference',
        'A token references an undeclared token.',
        tokenId,
        { reference: null },
      );
    }
    if (visiting.includes(tokenId)) {
      failToken(
        Codes.TOKEN_CYCLE,
        'definition.tokens.cycle',
        'Token references form a cycle.',
        tokenId,
        {
          cycle: {
            names: [...visiting.slice(visiting.indexOf(tokenId)), tokenId],
            referenceOf: tokenReference,
          },
        },
      );
    }
    visiting.push(tokenId);
    const value = branches.valueOf(
      t,
      (ref, arm) => {
        const target = Object.hasOwn(tokensOut, ref) ? tokensOut[ref] : null;
        if (target == null) {
          failToken(
            Codes.UNKNOWN_TOKEN,
            'definition.tokens.reference',
            'A token references an undeclared token.',
            tokenId,
            {
              reference: null,
              ...refusedReference(tokenId, ref),
              ...branchSite(tokenId, arm),
            },
          );
        }
        if (target.category !== t.category) {
          failToken(
            Codes.INVALID_TOKEN_CATEGORY,
            'definition.tokens.category',
            'A token references a different token category.',
            tokenId,
            {
              reference: tokenReference(ref),
              ...refusedReference(tokenId, ref),
              ...branchSite(tokenId, arm),
            },
          );
        }
        return resolveToken(ref);
      },
      null,
      tokenId,
    );
    visiting.pop();
    resolved[tokenId] = value;
    return value;
  };
  for (const tokenId of Object.keys(tokensOut)) {
    resolveToken(tokenId);
  }

  // Themes form a validated inheritance graph. Each compiled theme is a
  // sparse, complete override against the base token set so it can be applied
  // as one scoped class to any element, including a nested subtree.
  const themeNames = Object.keys(themes).sort(lexicalCompare);
  const themeParents = {};
  const themeOverrides = {};
  const failTheme = (code, themeName, rule, field, message, facts = {}) => {
    throw new PmsError([
      definitionDiagnostic({
        code,
        rule,
        message,
        field,
        entity: themeReference(themeName),
        ...facts,
        // What a private theme holds is not named.
        ...(privacy.theme(themeName)
          ? { refused: undefined, path: undefined }
          : {}),
      }),
    ]);
  };

  for (const themeName of themeNames) {
    const themeDefinition = themes[themeName];
    if (
      themeName === 'base' ||
      themeDefinition == null ||
      typeof themeDefinition !== 'object' ||
      Array.isArray(themeDefinition)
    ) {
      failTheme(
        Codes.INVALID_THEME,
        themeName,
        'definition.themes.shape',
        'themes',
        'A theme must be an object and "base" is reserved.',
        {
          refused:
            themeName === 'base'
              ? refusedName('theme', 'base')
              : refusedValue(themeDefinition, hides),
        },
      );
    }
    const parent =
      themeDefinition.extends === undefined ? 'base' : themeDefinition.extends;
    if (typeof parent !== 'string' || parent.length === 0) {
      failTheme(
        Codes.INVALID_THEME,
        themeName,
        'definition.themes.parent-type',
        'extends',
        'A theme must extend "base" or another named theme.',
        { refused: refusedValue(parent, hides) },
      );
    }
    themeParents[themeName] = parent;
    const overrides =
      themeDefinition.tokens === undefined ? {} : themeDefinition.tokens;
    if (
      overrides == null ||
      typeof overrides !== 'object' ||
      Array.isArray(overrides)
    ) {
      failTheme(
        Codes.INVALID_THEME,
        themeName,
        'definition.themes.overrides-shape',
        'tokens',
        'Theme token overrides must form an object.',
        { refused: refusedValue(overrides, hides) },
      );
    }
    const flat = {};
    const duplicates = new Set();
    // Read for a refusal only: it walks the whole theme.
    const entityOf = () => themeReference(themeName);
    safety.categories = Object.keys(overrides);
    safety.isPrivate = (id) => privacy.theme(themeName) || privacy.token(id);
    for (const category of Object.keys(overrides)) {
      if (category === 'meta') continue; // AG-03.1: unsupported position
      flattenTokens(
        category,
        overrides[category],
        '',
        flat,
        diagnostics,
        duplicates,
        safety,
        entityOf,
      );
    }
    assertSafeTokens(entityOf);
    branches.bind(safety.conditional, flat, themeName);
    themeOverrides[themeName] = flat;
    for (const tokenId of Object.keys(flat)) {
      const base = tokensOut[tokenId];
      if (base == null) {
        failTheme(
          Codes.UNKNOWN_TOKEN,
          themeName,
          'definition.themes.unknown-override',
          'tokens',
          'A theme override matches no declared token.',
          {
            token: null,
            ...(privacy.token(tokenId)
              ? {}
              : {
                  refused: refusedName('token', tokenId),
                  path: ['tokens'],
                }),
          },
        );
      }
      const override = flat[tokenId];
      for (const arm of referringArms(override)) {
        const { ref } = arm;
        const target = Object.hasOwn(tokensOut, ref) ? tokensOut[ref] : null;
        if (target == null) {
          failTheme(
            Codes.UNKNOWN_TOKEN,
            themeName,
            'definition.themes.reference',
            'tokens',
            'A theme override references an undeclared token.',
            {
              token: tokenReference(tokenId),
              ...(isPublicToken(tokenId)
                ? { path: shownPath(['tokens', tokenId]) }
                : {}),
              reference: null,
              ...refusedReference(tokenId, ref),
              ...branchSite(tokenId, arm),
            },
          );
        }
        if (target.category !== base.category) {
          failTheme(
            Codes.INVALID_TOKEN_CATEGORY,
            themeName,
            'definition.themes.category',
            'tokens',
            'A theme override references a different token category.',
            {
              token: tokenReference(tokenId),
              ...(isPublicToken(tokenId)
                ? { path: shownPath(['tokens', tokenId]) }
                : {}),
              reference: tokenReference(ref),
              ...refusedReference(tokenId, ref),
              ...branchSite(tokenId, arm),
            },
          );
        }
      }
    }
  }

  const themeVisit = new Map();
  const themeOrder = [];
  const visitTheme = (themeName, stack = []) => {
    const state = themeVisit.get(themeName);
    if (state === 'visited') return;
    if (state === 'visiting') {
      const cycleStart = stack.indexOf(themeName);
      const cycle = [...stack.slice(cycleStart), themeName];
      failTheme(
        Codes.THEME_CYCLE,
        themeName,
        'definition.themes.inheritance-cycle',
        'extends',
        'Theme inheritance forms a cycle.',
        { cycle: { names: cycle, referenceOf: themeReference } },
      );
    }
    themeVisit.set(themeName, 'visiting');
    const parent = themeParents[themeName];
    if (parent !== 'base') {
      if (!Object.hasOwn(themes, parent)) {
        failTheme(
          Codes.UNKNOWN_THEME,
          themeName,
          'definition.themes.unknown-parent',
          'extends',
          'A theme extends an undeclared theme.',
          {
            reference: null,
            refused: refusedName('theme', parent, privacy.theme(parent)),
          },
        );
      }
      visitTheme(parent, [...stack, themeName]);
    }
    themeVisit.set(themeName, 'visited');
    themeOrder.push(themeName);
  };
  for (const themeName of themeNames) visitTheme(themeName);

  const resolveThemeOverride = (
    contextTheme,
    sourceTheme,
    tokenId,
    visiting,
  ) => {
    const override = themeOverrides[sourceTheme][tokenId];
    if (override != null) {
      return branches.valueOf(
        override,
        (ref) => resolveThemeToken(contextTheme, ref, visiting),
        contextTheme,
        tokenId,
      );
    }
    const parent = themeParents[sourceTheme];
    if (parent !== 'base') {
      return resolveThemeOverride(contextTheme, parent, tokenId, visiting);
    }
    return resolved[tokenId];
  };
  // The tokens already resolved in the theme being compiled. Without it, two
  // arms that refer to one chain would each walk it again.
  let themeValues = new Map();
  const resolveThemeToken = (themeName, tokenId, visiting = []) => {
    if (themeValues.has(tokenId)) return themeValues.get(tokenId);
    if (visiting.includes(tokenId)) {
      const cycle = [...visiting.slice(visiting.indexOf(tokenId)), tokenId];
      failTheme(
        Codes.THEME_TOKEN_CYCLE,
        themeName,
        'definition.themes.token-cycle',
        'tokens',
        'Theme token references form a cycle.',
        {
          token: tokenReference(tokenId),
          cycle: { names: cycle, referenceOf: tokenReference },
        },
      );
    }
    const value = resolveThemeOverride(themeName, themeName, tokenId, [
      ...visiting,
      tokenId,
    ]);
    themeValues.set(tokenId, value);
    return value;
  };

  const themeDefs = {};
  const themeMetadata = {};
  for (const themeName of themeOrder) {
    themeValues = new Map();
    const inheritedTokens = new Set();
    let ancestor = themeName;
    while (ancestor !== 'base') {
      for (const tokenId of Object.keys(themeOverrides[ancestor])) {
        inheritedTokens.add(tokenId);
      }
      ancestor = themeParents[ancestor];
    }
    const effective = {};
    for (const tokenId of [...inheritedTokens].sort(lexicalCompare)) {
      const value = resolveThemeToken(themeName, tokenId);
      if (value !== resolved[tokenId]) effective[tokenId] = value;
    }
    const remaps = {};
    for (const tokenId of [...inheritedTokens].sort(lexicalCompare)) {
      let sourceTheme = themeName;
      while (sourceTheme !== 'base') {
        const override = themeOverrides[sourceTheme][tokenId];
        if (override != null) {
          if (override.ref != null) remaps[tokenId] = override.ref;
          break;
        }
        sourceTheme = themeParents[sourceTheme];
      }
    }
    themeDefs[themeName] = effective;
    themeMetadata[themeName] = {
      extends: themeParents[themeName],
      declaredOverrides: Object.keys(themeOverrides[themeName]).sort(
        lexicalCompare,
      ),
      overrides: Object.keys(effective),
      remaps,
    };
  }

  function resolveConditions() {
    // Resolve by name before publication. Ingress has already copied the
    // author-owned condition objects and removed metadata.
    // Only successful resolutions are shared. Compare the entire graph, so
    // indirect aliases invalidate too. Rebuild the ordered list and references
    // from this revision's input even when only key order changed.
    const prior = authorTexts?.conditions;
    // A relationship also depends on the markers and on the system they hash.
    const markerInputs = markers.length === 0 ? null : [systemId, ...markers];
    const resolvedConditions =
      prior != null &&
      isDeepStrictEqual(prior.inputs, conditions) &&
      isDeepStrictEqual(prior.markers, markerInputs)
        ? prior.resolved
        : new Map();
    const conditionReference = definitionReferences(
      'condition',
      conditions,
      () => 'public',
    );
    function resolveCondition(name, path) {
      if (path.includes(name))
        return { problem: { reason: 'cycle', offset: 0 } };
      if (path.length >= MAX_CONDITIONS)
        return { problem: { reason: 'depth', offset: 0 } };
      if (resolvedConditions.has(name)) {
        const cached = resolvedConditions.get(name);
        return cached.height + path.length > MAX_CONDITIONS
          ? { problem: { reason: 'depth', offset: 0 } }
          : cached;
      }
      const c = conditions[name];
      let result;
      if (
        isBaseCondition(name) ||
        !/^[\w-]+$/.test(name) ||
        !Object.hasOwn(conditions, name)
      ) {
        result = { problem: { reason: 'name', offset: 0 } };
      } else if (
        c != null &&
        typeof c === 'object' &&
        Object.hasOwn(c, 'all')
      ) {
        if (
          c.selector != null ||
          c.atRule != null ||
          !Array.isArray(c.all) ||
          c.all.length === 0 ||
          c.all.length > MAX_CONDITIONS ||
          Array.from(c.all).some((entry) => typeof entry !== 'string')
        ) {
          result = { problem: { reason: 'shape', offset: 0 } };
        } else {
          const branches = c.all.map((entry) =>
            resolveCondition(entry, [...path, name]),
          );
          result = branches.find((branch) => branch.tree == null) ?? {
            ...joinConditions(branches.map(({ tree }) => tree)),
            height: 1 + Math.max(...branches.map(({ height }) => height)),
          };
        }
      } else if (c?.marker !== undefined || c?.relation !== undefined) {
        count('condition_parses');
        const parsed =
          c.atRule != null
            ? { problem: { reason: 'shape', offset: 0 } }
            : !markers.includes(c.marker)
              ? { problem: { reason: 'marker', offset: 0 } }
              : parseRelation(
                  {
                    systemId,
                    marker: c.marker,
                    relation: c.relation,
                    selector: c.selector,
                  },
                  inspect,
                );
        result =
          parsed.atom == null
            ? parsed
            : {
                ...joinConditions([{ children: [parsed.atom] }]),
                height: 1,
              };
      } else if (c?.selector != null && c?.atRule != null) {
        result = { problem: { reason: 'shape', offset: 0 } };
      } else {
        const def = typeof c === 'string' ? c : (c?.selector ?? c?.atRule);
        count('condition_parses');
        const parsed = parseCondition(def, inspect);
        const atom = parsed.atom;
        if (atom == null) result = parsed;
        else if (
          (c?.selector != null && atom.kind !== 'selector') ||
          (c?.atRule != null && atom.kind === 'selector')
        ) {
          result = { problem: { reason: 'shape', offset: 0 } };
        } else {
          result = { ...joinConditions([{ children: [atom] }]), height: 1 };
        }
      }
      if (result.tree != null || path.length === 0)
        resolvedConditions.set(name, result);
      return result;
    }
    const problems = [];
    const conds = {};
    const conditionOrder = [];
    for (const name of Object.keys(conditions)) {
      const { tree, problem, unsafe } = resolveCondition(name, []);
      if (problem != null) {
        problems.push(
          definitionDiagnostic({
            code: Codes.UNKNOWN_CONDITION,
            rule: 'definition.conditions.shape',
            message:
              `Invalid condition definition (${problem.reason}). ${conditionHint(problem.reason)}`.trim(),
            field: 'conditions',
            entity: conditionReference(name),
            reason: problem.reason,
            offset: problem.offset,
          }),
        );
        continue;
      }
      if (unsafe != null) {
        problems.push(
          valueSafetyDiagnostic(
            Codes.UNKNOWN_CONDITION,
            unsafe,
            'A condition cannot be serialized as safe CSS.',
            { field: 'conditions', entity: conditionReference(name) },
          ),
        );
        continue;
      }
      const atom = tree.children.length === 1 ? tree.children[0] : null;
      conds[name] = {
        name,
        definition: atom?.css ?? null,
        kind:
          atom == null
            ? 'intersection'
            : atom.kind === 'selector'
              ? 'selector'
              : 'at-rule',
        tree,
      };
      conditionOrder.push(name);
    }

    if (authorTexts != null) {
      authorTexts.conditions =
        problems.length === 0 && conditionOrder.length > 0
          ? {
              inputs: conditions,
              markers: markerInputs,
              resolved: resolvedConditions,
            }
          : null;
    }
    return { conds, conditionOrder, problems };
  }
  conditionTable ??= resolveConditions();
  const { conds, conditionOrder, problems } = conditionTable;
  diagnostics.push(...problems);

  // Recipes: base + axes + defaults; axisOrder = declaration order (ARC-10).
  const recs = {};
  const recipeReference = definitionReferences(
    'recipe',
    recipes,
    visibilityOf('recipe'),
  );
  for (const recipeId of Object.keys(recipes)) {
    recs[recipeId] = validateRecipeDefinition(
      recipeId,
      recipes[recipeId],
      recipeReference,
      privacy,
      // A refused condition has its own diagnostic.
      problems.length === 0 ? conds : null,
    );
  }

  // CE-01.1: optional progressive enhancements, declared by the
  // design-system author only, each with a fallback policy.
  const enhancementPolicy = normalizeEnhancements(
    definition.enhancements,
    tokensOut,
    privacy.token,
  );
  diagnostics.push(...enhancementPolicy.diagnostics);
  const enhancements = enhancementPolicy.enhancements;

  // CE-02.1: design-system property domains. Author data only: validated
  // against each descriptor's `standard` domain; an entry is the whole
  // effective domain of its property.
  const domainPolicy = normalizePropertyDomains(
    definition.propertyDomains,
    tokensOut,
  );
  diagnostics.push(...domainPolicy.diagnostics);
  const propertyDomains = domainPolicy.propertyDomains;
  if (domainPolicy.diagnostics.length === 0) {
    diagnostics.push(
      ...patternConflicts(effectivePropertiesOf({ propertyDomains })),
      ...(packages === null
        ? []
        : packageApprovals(packages, definition, propertyDomains, tokensOut)),
    );
  }

  // CE-10.2: the named patterns, in the order of the compiler. Absent when
  // the definition names none, so its digest and its output do not change.
  const patterns =
    (definition.patterns ?? []).length === 0
      ? {}
      : {
          patterns: OPTIONAL_PATTERN_IDS.filter((id) =>
            definition.patterns.includes(id),
          ),
        };

  // AG-03.1: the canonical metadata side table. It is built from the
  // definition's `meta` values against the declared vocabulary and is NOT in
  // the digest payload below: no compiled record holds metadata (design note
  // §3.1, I2).
  const semanticPolicy = buildSemantics(
    definition,
    () =>
      vocabularyShapeOf({
        tokens: tokensOut,
        themeNames,
        conditionNames: conditionOrder,
        recipes: recs,
        patternIds: [...PATTERN_IDS, ...(patterns.patterns ?? [])],
        propertyKeys: Object.keys(propertyDomains),
        packages: packages?.identities,
      }),
    metadataInputs,
  );
  diagnostics.push(...semanticPolicy.diagnostics);

  const payload = {
    systemId,
    tokens: tokensOut,
    resolved,
    themeDefs,
    themeParents,
    themeOverrides,
    // Singleton trees are a derivation of the previously hashed CSS. Keep
    // that identity while including the members of new intersections.
    conds: Object.fromEntries(
      Object.entries(conds).map(([name, { tree, ...condition }]) => [
        name,
        condition.kind === 'intersection' ? { ...condition, tree } : condition,
      ]),
    ),
    // Condition order is retained because it can affect stable projection and
    // cascade tie-breaking even though the condition map is canonicalized by
    // key for the digest.
    conditionOrder,
    recs,
    // Present only when declared, so a definition without enhancements keeps
    // the registry digest it always had.
    ...(enhancements.length === 0 ? {} : { enhancements }),
    ...(markers.length === 0 ? {} : { markers }),
    ...(definition.reset === undefined ? {} : { reset: definition.reset }),
    ...patterns,
    ...(packages === null ? {} : { packages: packages.identities }),
    // Likewise: a definition without property domains keeps its digest.
    ...(Object.keys(propertyDomains).length === 0 ? {} : { propertyDomains }),
  };
  const allTokenIds = Object.keys(tokensOut);
  const publicTokenIds = allTokenIds.filter(
    (tokenId) => tokensOut[tokenId].visibility === 'public',
  );
  const allTokenIdsByCategory = {};
  const publicTokenIdsByCategory = {};
  for (const tokenId of allTokenIds) {
    const { category, visibility } = tokensOut[tokenId];
    (allTokenIdsByCategory[category] ??= []).push(tokenId);
    if (visibility === 'public') {
      (publicTokenIdsByCategory[category] ??= []).push(tokenId);
    }
  }
  const vocabularyDomains = {
    allTokenIds,
    publicTokenIds,
    allTokenIdsByCategory,
    publicTokenIdsByCategory,
    conditionNames: [...conditionOrder],
    themeNames: Object.keys(themeDefs).sort(lexicalCompare),
    allRecipeIds: Object.keys(recs).sort(lexicalCompare),
    publicRecipeIds: Object.keys(recs)
      .filter((recipeId) => recs[recipeId].visibility === 'public')
      .sort(lexicalCompare),
  };
  const registry = {
    systemId,
    tokens: tokensOut,
    resolvedValues: resolved,
    themes: themeDefs,
    themeParents,
    themeOverrides,
    themeMetadata,
    conditions: conds,
    conditionOrder,
    markers: [...markers],
    ...(definition.reset === undefined ? {} : { reset: definition.reset }),
    ...patterns,
    ...(packages === null ? {} : { packages: packages.identities }),
    ...(definition.approvedStylesheets === undefined
      ? {}
      : { approvedStylesheets: [...definition.approvedStylesheets] }),
    recipes: recs,
    enhancements,
    propertyDomains,
    semantics: semanticPolicy.semantics,
    vocabularyDomains,
    diagnostics,
    widthWarnings: branches.widthWarnings,
    registryDigest: registryDigest(payload),
  };
  keepPrivacy(registry, privacy);
  if (definition.resources !== undefined) {
    const graph = buildResourceGraph(
      definition.resources,
      registry,
      files,
      packages,
    );
    if (graph != null) {
      registry.resourceGraph = graph;
      if (fonts.used.size > 0) graph.fonts = [...fonts.used].sort();
      registry.registryDigest = registryDigest([
        registry.registryDigest,
        digestTypedData(definition.resources),
        ...(graph.files ?? []),
      ]);
      const derived = derivedDomains(
        propertyDomains,
        undoLiterals(graph.nodes),
      );
      if (derived != null) registry.derivedDomains = derived;
    }
  }
  diagnostics.push(
    ...unresolvedPlacements(propertyDomains, () =>
      definedGridLines(Object.values(registry.resourceGraph?.nodes ?? {})),
    ),
  );
  if (registry.patterns !== undefined && diagnostics.length === 0)
    diagnostics.push(...patternApprovals(registry));
  // CE-02.2: the numeric facts of token values, derived from the S1 tokens on
  // a token's first use.
  recordNumericFacts(registry, inspect, authorTexts);
  return registry;
}
