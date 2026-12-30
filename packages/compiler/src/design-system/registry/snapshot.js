/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The immutable compiler authority for one design-system identity.
 *
 * Registry entries, compiled references, the tooling catalog and the CSS
 * inputs are assembled once here. Consumer artifacts and agent domains are
 * projections of this object; callers must not infer vocabulary from a
 * generated artifact.
 */

import { count } from '../../observability/metrics';
import { patternCatalogOf } from '../patterns/compile';
import { propertyDomainsOf, propertyManifestOf } from '../policy/domains';
import { tokenValueRefusal } from '../policy/numeric-facts';
import { semanticsManifestOf } from '../semantics/projections';

const ABI_VERSION = 1;
const COMPILER_CONTRACT_VERSION = 'pms-0.1';
// Version 2 (CE-02.1): `supportedProperties` is replaced by `properties`, the
// projection of the effective property table.
// Version 3 (CE-02.2): every property domain is finite. The four former range
// rows (`opacity`, `flex`, `flexGrow`, `flexShrink`) carry `values` where a
// version 2 manifest required `range`, so a reader typed against version 2
// cannot read them: the version changes.
export const MANIFEST_SCHEMA_VERSION = 3;
const lexicalCompare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const DESIGN_SYSTEM_CAPABILITIES = Object.freeze({
  slots: true,
  compoundVariants: true,
  patterns: true,
  rawDynamicStyles: false,
});

export function deepFreeze(value, seen = new WeakSet()) {
  if (
    value === null ||
    (typeof value !== 'object' && typeof value !== 'function') ||
    seen.has(value)
  ) {
    return value;
  }
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    deepFreeze(value[key], seen);
  }
  return Object.freeze(value);
}

function cloneRules(rules) {
  return Object.fromEntries(
    Object.entries(rules).map(([key, rule]) => [key, { ...rule }]),
  );
}

function tokenRowsOf(registry) {
  return Object.keys(registry.tokens).map((tokenId) => {
    const token = registry.tokens[tokenId];
    return {
      tokenId,
      category: token.category,
      path: token.path,
      visibility: token.visibility,
      kind: token.ref == null ? 'primitive' : 'alias',
      ref: token.ref,
      resolvedValue: registry.resolvedValues[tokenId],
      ...conditionNamesOf(token),
    };
  });
}

// The conditions a conditional value names itself, never those of a target. A
// list of fallback values alone names none.
function conditionNamesOf({ branches = [] }) {
  const conditions = [
    ...new Set(branches.flatMap(({ conditions: names }) => names)),
  ].sort(lexicalCompare);
  return conditions.length === 0 ? {} : { conditions };
}

function publicTokenCatalog(tokenRows) {
  const rows = tokenRows.filter((token) => token.visibility === 'public');
  const tokens = {};
  for (const token of rows) {
    tokens[token.tokenId] = {
      category: token.category,
      ...(token.conditions === undefined
        ? {}
        : { conditions: token.conditions }),
    };
  }
  return tokens;
}

function publicSemanticTokenCatalog(tokenRows) {
  const publicIds = new Set(
    tokenRows
      .filter((token) => token.visibility === 'public')
      .map((token) => token.tokenId),
  );
  const semanticTokens = {};
  for (const token of tokenRows) {
    if (token.visibility !== 'public' || token.kind !== 'alias') continue;
    semanticTokens[token.tokenId] = {
      category: token.category,
      kind: token.kind,
      ...(token.ref != null && publicIds.has(token.ref)
        ? { ref: token.ref }
        : {}),
    };
  }
  return semanticTokens;
}

function recipeCatalogOf(recipes, definitions) {
  const out = {};
  for (const recipeId of Object.keys(recipes).sort(lexicalCompare)) {
    if (definitions[recipeId].visibility !== 'public') continue;
    const recipe = recipes[recipeId];
    out[recipeId] = {
      axisOrder: [...recipe.axisOrder],
      axes: Object.fromEntries(
        recipe.axisOrder.map((axis) => [axis, [...recipe.variantMap[axis]]]),
      ),
      defaults: { ...recipe.defaultVariants },
      ...(recipe.slotOrder === undefined
        ? {}
        : { slots: [...recipe.slotOrder] }),
      ...(definitions[recipeId].compounds.length === 0
        ? {}
        : {
            compoundVariants: definitions[recipeId].compounds.map(
              ({ when }) => ({ when }),
            ),
          }),
      ...(definitions[recipeId].responsive === undefined
        ? {}
        : { responsive: [...definitions[recipeId].responsive] }),
    };
  }
  return out;
}

/** Build and deeply freeze the complete canonical design-system snapshot. */
export function createCanonicalDesignSystemSnapshot({
  registry,
  varsByToken,
  themeClasses,
  themes,
  recipes,
  cssRules,
  properties,
  targets = null,
  targetFacts = null,
}) {
  const tokens = tokenRowsOf(registry);
  const publicTokens = tokens.filter((token) => token.visibility === 'public');
  const tokenCategories = [
    ...new Set(publicTokens.map((token) => token.category)),
  ].sort(lexicalCompare);
  const tokenPathsByCategory = Object.fromEntries(
    tokenCategories.map((category) => [
      category,
      publicTokens
        .filter((token) => token.category === category)
        .map((token) => token.tokenId),
    ]),
  );
  const conditionNames = [
    ...(registry.conditionOrder ?? Object.keys(registry.conditions)),
  ];
  const conditions = conditionNames.map((name) => ({
    name,
    definition: registry.conditions[name].definition,
    kind: registry.conditions[name].kind,
    tree: registry.conditions[name].tree,
  }));
  const themeIds = [
    'base',
    ...Object.keys(themeClasses)
      .filter((name) => name !== 'base')
      .sort(lexicalCompare),
  ];
  const publicRecipeIds = Object.keys(recipes)
    .filter((recipeId) => registry.recipes[recipeId].visibility === 'public')
    .sort(lexicalCompare);
  const recipesCatalog = recipeCatalogOf(recipes, registry.recipes);
  const publicTokenIds = new Set(publicTokens.map((token) => token.tokenId));
  const themeDetails = Object.fromEntries(
    themeIds
      .filter((name) => name !== 'base')
      .map((name) => {
        const metadata = registry.themeMetadata?.[name] ?? {};
        return [
          name,
          {
            extends: registry.themeParents?.[name] ?? 'base',
            declaredOverrides: (metadata.declaredOverrides ?? []).filter(
              (tokenId) => publicTokenIds.has(tokenId),
            ),
            overrides: (metadata.overrides ?? []).filter((tokenId) =>
              publicTokenIds.has(tokenId),
            ),
            remaps: Object.fromEntries(
              Object.entries(metadata.remaps ?? {}).filter(
                ([tokenId, target]) =>
                  publicTokenIds.has(tokenId) && publicTokenIds.has(target),
              ),
            ),
          },
        ];
      }),
  );
  const semanticTokens = tokens
    .filter((token) => token.kind === 'alias')
    .map(({ tokenId, category, path, visibility, kind, ref }) => ({
      tokenId,
      category,
      path,
      visibility,
      kind,
      ref,
    }));

  const identity = {
    systemId: registry.systemId,
    registryDigest: registry.registryDigest,
    abiVersion: ABI_VERSION,
    compilerContractVersion: COMPILER_CONTRACT_VERSION,
    manifestSchemaVersion: MANIFEST_SCHEMA_VERSION,
  };
  const capabilities = { ...DESIGN_SYSTEM_CAPABILITIES };
  const patterns = patternCatalogOf(registry);
  const publicResources = registry.resourceGraph?.public;
  const resourceVocabulary =
    publicResources != null && Object.keys(publicResources).length > 0
      ? { resources: publicResources }
      : {};
  const manifest = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    ...identity,
    capabilities,
    tokens: publicTokenCatalog(tokens),
    semanticTokens: publicSemanticTokenCatalog(tokens),
    tokenCategories,
    conditions,
    // Present only when declared, like the other CE-07.2 projections.
    ...(registry.markers.length === 0
      ? {}
      : { markers: [...registry.markers] }),
    ...(registry.packages === undefined ? {} : { packages: registry.packages }),
    themes: themeIds.filter((name) => name !== 'base'),
    themeDetails,
    recipes: recipesCatalog,
    patterns,
    properties: propertyManifestOf(properties),
    ...resourceVocabulary,
  };
  const propertyDomains = propertyDomainsOf(properties);
  const publicConditions = [...conditionNames];
  const candidateDomains = {
    tokens: {
      all: publicTokens.map((token) => token.tokenId),
      byCategory: tokenPathsByCategory,
    },
    recipes: {
      ids: publicRecipeIds,
      byRecipe: Object.fromEntries(
        publicRecipeIds.map((recipeId) => [
          recipeId,
          {
            axes: [...recipes[recipeId].axisOrder],
            values: Object.fromEntries(
              recipes[recipeId].axisOrder.map((axis) => [
                axis,
                [...recipes[recipeId].variantMap[axis]],
              ]),
            ),
            ...(recipes[recipeId].slotOrder === undefined
              ? {}
              : { slots: [...recipes[recipeId].slotOrder] }),
            ...(recipes[recipeId].spec.responsive === undefined
              ? {}
              : {
                  responsive: [...recipes[recipeId].spec.responsive.conditions],
                }),
          },
        ]),
      ),
    },
    themes: themeIds.filter((name) => name !== 'base'),
    conditions: publicConditions,
    patterns: { ids: Object.keys(patterns), byPattern: patterns },
    properties: propertyDomains,
    ...resourceVocabulary,
  };

  // The target members arrive deep-frozen from their producers (resolution
  // and evaluation); the snapshot freeze does not walk them again.
  const frozenMembers = new WeakSet();
  for (const member of [
    targets,
    targetFacts,
    properties,
    manifest.properties,
    propertyDomains,
    propertyDomains.byProperty,
  ]) {
    if (member != null && Object.isFrozen(member)) frozenMembers.add(member);
  }
  return deepFreeze(
    {
      documentKind: 'pandamstyle-canonical-design-system',
      identity,
      capabilities,
      // CE-01.1, additive: the target resolution record of the project and the
      // target facts of the design system's own emitted CSS. Each carries its own
      // schemaVersion. Null when the snapshot is built without targets.
      targets,
      targetFacts,
      // CE-02.1: the effective property table, the only source of property
      // domains for policy, types, the manifest and candidates. Pre-frozen and
      // shared while no design system overrides a domain.
      properties,
      registry,
      vocabulary: {
        ...resourceVocabulary,
        tokens,
        publicTokenPaths: publicTokens.map((token) => token.tokenId),
        tokenCategories,
        tokenPathsByCategory,
        semanticTokens,
        conditions,
        conditionNames,
        ...(manifest.markers === undefined
          ? {}
          : { markers: manifest.markers }),
        themes: themeIds,
        themeDetails,
        publicRecipeIds,
        recipes: recipesCatalog,
        patterns,
      },
      compiled: {
        varsByToken: { ...varsByToken },
        themeClasses: { ...themeClasses },
        themes: { ...themes },
        recipes: { ...recipes },
        cssRules: cloneRules(cssRules),
      },
      tooling: {
        manifest,
        candidateDomains,
        repairDomains: {
          tokensByCategory: tokenPathsByCategory,
          recipeAxes: candidateDomains.recipes.byRecipe,
          themes: candidateDomains.themes,
          conditions: candidateDomains.conditions,
          ...(manifest.markers === undefined
            ? {}
            : { markers: manifest.markers }),
          patterns: candidateDomains.patterns,
          properties: propertyDomains.byProperty,
        },
      },
    },
    frozenMembers,
  );
}

// Match JSON.stringify(document, null, 2) exactly. Only the top-level
// properties member is substituted. JSON escapes newlines inside strings.
const propertyDocuments = new WeakMap();
export function serializeManifest(document) {
  const properties = document.properties;
  let member = propertyDocuments.get(properties);
  if (member == null) {
    count('property_document_serializations');
    member = JSON.stringify(properties, null, 2).replaceAll('\n', '\n  ');
    propertyDocuments.set(properties, member);
  }
  return (
    JSON.stringify({ ...document, properties: null }, null, 2).replace(
      '\n  "properties": null',
      () => '\n  "properties": ' + member,
    ) + '\n'
  );
}

/**
 * The `manifest.json` document: the vocabulary manifest plus, additively, the
 * target summary and the design system's target requirements (D-BP-13).
 *
 * The generated design module keeps embedding `tooling.manifest` itself, so
 * the module bytes do not depend on targets.
 */
export function manifestDocumentOf(snapshot) {
  const base = snapshot.tooling.manifest;
  const semantics = semanticsManifestOf(snapshot);
  if (snapshot.targets == null)
    return semantics == null ? base : { ...base, semantics };
  const record = snapshot.targets;
  return {
    ...base,
    targets: {
      schemaVersion: 1,
      digest: record.digest,
      enforcement:
        record.provenance.origin === 'default' ? 'advisory' : 'enforced',
      origin: record.provenance.origin,
      profiles: record.profiles.map((profile) => ({
        ref: profile.ref,
        query: profile.query,
        platform: profile.platform,
        engines: profile.engines.map((target) => ({
          engine: target.engine,
          floor: target.floor,
        })),
        excluded: profile.excluded.length,
      })),
    },
    targetRequirements: {
      schemaVersion: 1,
      digest: snapshot.targetFacts?.digest ?? null,
      features: (snapshot.targetFacts?.features ?? [])
        .filter((feature) => feature.required)
        .map((feature) => feature.feature),
    },
    ...(semantics == null ? {} : { semantics }),
  };
}

/** Read an agent candidate domain without consulting generated catalog data. */
export function candidateDomainOf(snapshot, query = {}) {
  const domain = snapshot.tooling.candidateDomains.tokens;
  const ids =
    query.category == null
      ? domain.all
      : (domain.byCategory[query.category] ?? []);
  return query.allowPrivate === true
    ? snapshot.vocabulary.tokens
        .filter(
          (token) =>
            query.category == null || token.category === query.category,
        )
        .map((token) => token.tokenId)
    : ids;
}

/** Read the public repair domain corresponding to a structured expectation. */
export function repairDomainOf(snapshot, query = {}) {
  const domains = snapshot.tooling.repairDomains;
  switch (query.kind) {
    case 'token': {
      if (query.category == null) return domains.tokensByCategory;
      const ids = Object.hasOwn(domains.tokensByCategory, query.category)
        ? domains.tokensByCategory[query.category]
        : [];
      if (query.property == null) return ids;
      return ids.filter(
        (id) =>
          tokenValueRefusal(snapshot.registry, query.property, id) == null,
      );
    }
    case 'recipe':
      return query.recipeId == null
        ? domains.recipeAxes
        : (domains.recipeAxes[query.recipeId] ?? null);
    case 'theme':
      return domains.themes;
    case 'condition':
      return domains.conditions;
    case 'marker':
      return domains.markers ?? [];
    case 'pattern':
      return query.patternId == null
        ? domains.patterns
        : (domains.patterns.byPattern[query.patternId] ?? null);
    case 'property':
      return query.property == null
        ? domains.properties
        : typeof query.property === 'string' &&
            Object.hasOwn(domains.properties, query.property)
          ? domains.properties[query.property]
          : null;
    default:
      return null;
  }
}

/** Runtime-safe names and compiled refs derived from the canonical snapshot. */
export function runtimeProjectionOf(snapshot) {
  const themes = snapshot.vocabulary.themes.map((themeId) =>
    Object.freeze([themeId, snapshot.compiled.themes[themeId]]),
  );
  const recipes = snapshot.vocabulary.publicRecipeIds.map((recipeId) =>
    Object.freeze([recipeId, snapshot.compiled.recipes[recipeId]]),
  );
  return Object.freeze({
    identity: snapshot.identity,
    manifest: snapshot.tooling.manifest,
    themes: Object.freeze(themes),
    recipes: Object.freeze(recipes),
  });
}
