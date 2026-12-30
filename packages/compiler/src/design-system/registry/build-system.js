/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - demonstrator assembly (ARC-02/ARC-03).
 * Un seul registre alimente politique, compilation et manifeste ;
 * les styles passent tous par le moteur du fork.
 */

import { props as coreProps } from '@pandamstyle/core';

import { buildRegistry, NO_FILES } from './index';
import { snapshotDefinition } from './ingress';
import { composeDefinition, locateInPackages, packagesOf } from './packages';
import { cut, privacyIn } from './refusals';
import { compileResourceRules, refusedIn } from './resource-rules';
import { createCanonicalDesignSystemSnapshot, deepFreeze } from './snapshot';
import {
  compileTokens,
  compileStyles,
  renderCss,
} from '../../engine/lowering/styles';
import { recipeLowering } from '../../engine/lowering/reuse';
import { defineRecipe } from '../recipes/compile';
import { compileStates, responsiveChain } from '../recipes/responsive';
import { recipePath } from '../recipes/validate';
import {
  definitionDiagnostic,
  definitionReferences,
  recipeStyleDiagnostic,
} from './diagnostics';
import { toRuntimeRefs, toThemeRefs } from '../../artifacts/javascript/refs';
import { token } from '../tokens/ref';
import { DECLARATION_SET_KEY } from '../policy/composite-forms';
import { effectivePropertiesOf } from '../policy/domains';
import { RESET_DEFINITION } from '../policy/global-domains';
import { definitionWidthWarning } from '../policy/width-units';
import { QUALIFIED_PLATFORM_PROFILES } from '../policy/interaction-domains';
import { reuseNumericFacts } from '../policy/numeric-facts';
import { designSystemTargetFacts, unitSummary } from '../../targets/evaluate';
import { refuseVariableKeys } from '../../targets/policy';
import { DEFAULT_PROFILE_REF } from '../../targets/resolve';
import { tokenGrammars, tokenNamer } from '../../targets/catalog';
import { Codes, PmsError, diagnostic } from '../../protocol/diagnostics';
import { checkExamples } from '../semantics/examples';
import {
  buildSemantics,
  declaresExamples,
  isPrivateIn,
  semanticEntities,
} from '../semantics/build';
import { vocabularyShapeOf } from '../semantics/references';
import { patternCatalogOf } from '../patterns/compile';
import {
  createMetadataReporter,
  privateEntityOrder,
} from '../semantics/diagnostics';
import { snapshotVocabulary } from '../semantics/views';
// Benchmark-only measurement hooks (Spike 1).
import { count, phase as perfPhase } from '../../observability/metrics';

/**
 * `context.targets` is the project's target resolution record (CE-01.1). When
 * present, the snapshot records it and the target facts of the design
 * system's own emitted rules. `context.authorTexts` is a holder a session
 * keeps across rebuilds; see buildRegistry. `context.recipeStyles` is another
 * one; see recipeLowering. `context.files` reads the files that resources name
 * (CE-09.2); a build without it refuses them.
 */
/**
 * CE-05.3: a platform extension that `propertyDomains` approves is CSS of one
 * platform only. The project must declare its targets, and each of them must
 * be the profile that has evidence for that platform. The refusal is here, so
 * that every entry that builds the design system refuses for the same reason.
 */
function refusePlatformRows(registry, targets) {
  const approved = Object.keys(registry.propertyDomains ?? {});
  if (approved.length === 0) return;
  const rows = effectivePropertiesOf(registry).descriptors;
  const errors = [];
  for (const property of approved) {
    const { status, platform, css, targetFeature } = rows[property];
    if (status !== 'platform') continue;
    const qualified = QUALIFIED_PLATFORM_PROFILES[platform];
    // An advisory resolution is the default profile: nothing was declared.
    const profiles = targets?.profiles ?? [{ ref: DEFAULT_PROFILE_REF }];
    for (const { ref } of profiles) {
      if (ref === qualified) continue;
      errors.push({
        ...diagnostic({
          code: Codes.TARGET_CAPABILITY_INCOMPATIBLE,
          severity: 'error',
          phase: 'targets',
          message: `${property} (${css}) is ${platform} CSS: declare the targets as ${qualified} only, or remove its approval. ${ref} is not that profile.`,
          source: null,
          rule: 'targets.capability.required',
          context: {
            feature: targetFeature,
            owner: 'design-system',
            property,
            value: null,
            profile: ref,
            state: 'incompatible',
          },
        }),
        // No enhancement covers it, and no page edit does.
        repair: {
          kind: 'edit-design-system-definition',
          applicable: false,
          target: { property },
          expected: { profile: qualified },
          reason: 'property domains and targets are author data',
        },
      });
    }
  }
  if (errors.length > 0) throw new PmsError(errors);
}

let resetRegistry = null;
/** The reset, compiled as the global rules of a definition of its own. */
function resetRules(options) {
  resetRegistry ??= buildRegistry(RESET_DEFINITION);
  return compileResourceRules(resetRegistry, {}, options, 'reset');
}

/**
 * CE-10.3: the packages that the definition names are composed first. Without
 * one, `input` is the definition itself.
 */
export function buildDesignSystem(input, options = {}, context = {}) {
  const definition = composeDefinition(input, context.files ?? NO_FILES);
  if (definition === input) return buildComposed(input, options, context);
  try {
    // The metadata of the packages is not in the inputs of the session.
    return buildComposed(definition, options, {
      ...context,
      inputs: undefined,
    });
  } catch (error) {
    if (!(error instanceof PmsError)) throw error;
    throw new PmsError(locateInPackages(definition, error.diagnostics));
  }
}

function buildComposed(definition, options, context) {
  if (context.previous != null)
    return refreshDesignSystemMetadata(definition, options, context);

  count('design_system_builds');
  const registry = perfPhase('ds_build_registry_ms', () =>
    buildRegistry(
      definition,
      context.inputs,
      context.authorTexts,
      context.files,
    ),
  );
  if (registry.diagnostics.some((d) => d.severity === 'error')) {
    throw new PmsError(registry.diagnostics);
  }
  refusePlatformRows(registry, context.targets ?? null);

  const tokenCompilation = perfPhase('ds_token_compile_ms', () =>
    compileTokens(registry, options),
  );
  const {
    varsByToken,
    themeClasses,
    varGroupHash,
    injected: tokenStyles,
  } = tokenCompilation;

  const isPrivate = privacyIn(registry);
  const variableKeys = refuseVariableKeys(
    registry.enhancements,
    (tokenId) => isPrivate('token', tokenId),
    varsByToken,
  );
  if (variableKeys.length > 0) throw new PmsError(variableKeys);

  const injected = { ...tokenStyles };
  const sources = [];
  if (registry.reset !== undefined)
    Object.assign(injected, resetRules(options));
  if (registry.resourceGraph != null) {
    Object.assign(
      injected,
      compileResourceRules(registry, varsByToken, options, 'rules', {
        file: (context.files ?? NO_FILES).file,
        placeOf: packagesOf(definition)?.placeOf,
        origins: definition.resourceOrigins ?? [],
        classNamePrefix: options.classNamePrefix,
        sources,
      }),
    );
  }
  const recipeInjected = {};

  const recipeReference = definitionReferences(
    'recipe',
    registry.recipes,
    (_recipe, id) => (isPrivate('recipe', id) ? 'private' : 'public'),
  );
  const tokenReference = definitionReferences(
    'token',
    registry.tokens,
    (_token, id) => (isPrivate('token', id) ? 'private' : 'public'),
  );
  const recipes = {};
  const widthWarnings = [...registry.widthWarnings];
  const { lower, keep } = recipeLowering(context.recipeStyles);
  perfPhase('ds_recipe_compile_ms', () => {
    for (const recipeId of registry.vocabularyDomains.allRecipeIds) {
      const recipe = registry.recipes[recipeId];
      const declared = { ...recipe, compoundVariants: recipe.compounds };
      const ownRules = recipe.responsive === undefined ? null : {};
      const pathOfClass = {};
      recipes[recipeId] = defineRecipe(
        {
          recipeId,
          systemId: registry.systemId,
          ...recipe,
        },
        (style, namespace, field, compoundIndex, path) => {
          count('ds_recipe_style_compilations');
          const {
            compiled,
            injected: rules,
            classPaths,
            mixedWidths,
          } = compileStyles({
            registry,
            varsByToken,
            namespaces: { [namespace]: style },
            role: 'system',
            allowPrivateTokens: true,
            locate: (_namespace, first, _arm, child) => [
              first,
              ...(child ?? []),
            ],
            diagnose: (code, rule, details, tokenId, facts) => {
              const { source: place, context } = details();
              const refused = refusedIn(registry, context);
              const isPublic = !isPrivate('recipe', recipeId);
              // The body of a named resource is not a part of the recipe.
              const inResource =
                place.at(-1) === '1' && place.at(-2) === DECLARATION_SET_KEY;
              return recipeStyleDiagnostic(
                code,
                rule,
                {
                  entity: recipeReference(recipeId),
                  field,
                  compoundIndex,
                  path: recipePath(declared, [...path, ...place], !isPublic),
                  ...(isPublic && refused !== undefined ? { refused } : {}),
                  ...(isPublic &&
                  context.property !== undefined &&
                  (!inResource || context.property === DECLARATION_SET_KEY)
                    ? { property: cut(context.property) }
                    : {}),
                  ...(tokenId === undefined
                    ? {}
                    : { token: tokenReference(tokenId) }),
                },
                isPublic ? facts : withoutKeys(facts),
              );
            },
            options,
            lower,
          });
          Object.assign(recipeInjected, rules);
          if (ownRules !== null) {
            Object.assign(ownRules, rules);
            Object.assign(pathOfClass, classPaths[namespace]);
          }
          // The first recipe or token is enough.
          for (const { property, pair } of mixedWidths)
            if (!widthWarnings.some(({ key }) => key === pair.key)) {
              // Read here only: it walks the whole recipe.
              const isPublic = !isPrivate('recipe', recipeId);
              widthWarnings.push(
                definitionWidthWarning(pair, isPublic, {
                  entity: recipeReference(recipeId),
                  field,
                  ...(isPublic ? { property } : {}),
                }),
              );
            }
          return compiled[namespace];
        },
        (spec) => {
          const { chain } = responsiveChain(
            recipe.responsive,
            registry.conditions,
          );
          const states = compileStates({
            spec,
            chain,
            rules: ownRules,
            pathOfClass,
            registry,
            options,
            refuse: (message) => {
              throw new PmsError([
                definitionDiagnostic({
                  code: Codes.INVALID_RECIPE,
                  rule: 'definition.recipes.responsive',
                  message,
                  entity: recipeReference(recipeId),
                  field: 'responsive',
                  path: ['responsive'],
                  reason: 'rule-limit',
                }),
              ]);
            },
          });
          Object.assign(recipeInjected, states.rules);
          return states;
        },
      );
    }
  });
  keep();
  Object.assign(injected, recipeInjected);

  // AG-03.1: metadata examples, compiled by the unchanged policy and then
  // discarded (design note §3.6). Every failure is collected, then thrown
  // together before any snapshot exists (I5).
  const exampleDiagnostics = metadataExampleDiagnostics(
    definition,
    registry,
    varsByToken,
    recipes,
    options,
  );
  if (exampleDiagnostics.length > 0) throw new PmsError(exampleDiagnostics);

  const themes = {};
  for (const name of Object.keys(themeClasses)) {
    themes[name] = { $$css: true, [varGroupHash]: themeClasses[name] };
  }
  const coreThemes = toThemeRefs(themes, registry.systemId);

  const props = (...args) =>
    coreProps(
      ...args.map((arg) => {
        const themeId = Object.keys(themes).find((id) => themes[id] === arg);
        return themeId === undefined
          ? toRuntimeRefs(arg, registry.systemId)
          : coreThemes[themeId];
      }),
    );

  const targets = context.targets ?? null;
  const targetFacts =
    targets == null
      ? null
      : perfPhase('ds_target_facts_ms', () =>
          designSystemTargetFacts({
            resolution: targets,
            summary: unitSummary(injected, () =>
              designSystemTargetSources(injected, varsByToken),
            ),
            enhancements: registry.enhancements,
            tokenOf: tokenNamer(registry.tokens, varsByToken),
          }),
        );

  const snapshot = perfPhase('ds_snapshot_build_ms', () =>
    createCanonicalDesignSystemSnapshot({
      registry,
      varsByToken,
      themeClasses,
      themes,
      recipes,
      cssRules: injected,
      properties: effectivePropertiesOf(registry),
      targets,
      targetFacts: targetFacts == null ? null : designSystemFacts(targetFacts),
    }),
  );
  const manifest = perfPhase('ds_manifest_ms', () => snapshot.tooling.manifest);

  return {
    snapshot,
    registry: snapshot.registry,
    varsByToken: snapshot.compiled.varsByToken,
    themes: snapshot.compiled.themes,
    themeClasses: snapshot.compiled.themeClasses,
    recipes: snapshot.compiled.recipes,
    create: styleCreator(registry, varsByToken, options, injected),
    token,
    props,
    manifest,
    renderCss: () => renderCss(injected),
    injected,
    widthWarnings,
    // CE-09.2: only for a definition that loads something.
    ...(sources.length === 0 ? {} : { sources, files: context.files }),
  };
}

/** The facts of a refused style without the keys that a private recipe holds. */
function withoutKeys(facts) {
  const {
    property: _property,
    shorthand: _shorthand,
    componentPath: _componentPath,
    replacement: _replacement,
    ...others
  } = facts ?? {};
  return others;
}

function styleCreator(registry, varsByToken, options, injected) {
  return (styles, callOptions = {}) => {
    const source = callOptions.source ?? 'consumer';
    // A page gives values that the evaluator built. A caller of this function
    // gives any object, so it is read as a definition is.
    const refuse = (reason, field) =>
      diagnostic({
        code: Codes.NON_STATIC_VALUE,
        phase: 'policy',
        rule: 'static-resolution',
        message: `The styles must be plain data (${reason}).`,
        source,
        context: { problem: 'argument-type', reason, field },
      });
    const namespaces = snapshotDefinition(styles, refuse);
    if (
      namespaces === null ||
      typeof namespaces !== 'object' ||
      Array.isArray(namespaces)
    )
      throw new PmsError([refuse('no-object', [])]);
    const result = compileStyles({
      registry,
      varsByToken,
      namespaces,
      role: 'consumer',
      allowPrivateTokens: false,
      source,
      options,
    });
    // Consumer rules join the same generation (ARC-14).
    Object.assign(injected, result.injected);
    return result;
  };
}

/** Revalidate data against the vocabulary of a fingerprint-matched build. */
function refreshDesignSystemMetadata(
  definition,
  options,
  { previous, inputs },
) {
  count('design_system_semantic_refreshes');
  const { snapshot, varsByToken, recipes } = previous;
  const policy = buildSemantics(
    definition,
    () =>
      vocabularyShapeOf({
        tokens: snapshot.registry.tokens,
        themeNames: Object.keys(snapshot.registry.themes),
        conditionNames: snapshot.registry.conditionOrder,
        recipes: snapshot.registry.recipes,
        patternIds: Object.keys(patternCatalogOf(snapshot.registry)),
        propertyKeys: Object.keys(snapshot.registry.propertyDomains),
        packages: snapshot.registry.packages,
      }),
    inputs,
  );
  if (policy.diagnostics.length > 0)
    throw new PmsError([
      ...snapshot.registry.diagnostics,
      ...policy.diagnostics,
    ]);
  const registry = Object.freeze({
    ...snapshot.registry,
    semantics: policy.semantics,
  });
  reuseNumericFacts(registry, snapshot.registry);
  const exampleDiagnostics = metadataExampleDiagnostics(
    definition,
    registry,
    varsByToken,
    recipes,
    options,
  );
  if (exampleDiagnostics.length > 0) throw new PmsError(exampleDiagnostics);
  // The committed snapshot is immutable. A revision gets its own accumulator
  // so previous consumer rules can never become new design-system rules.
  const injected = { ...snapshot.compiled.cssRules };
  return {
    ...previous,
    registry,
    snapshot: Object.freeze({ ...snapshot, registry }),
    injected,
    create: styleCreator(registry, varsByToken, options, injected),
    renderCss: () => renderCss(injected),
  };
}

function metadataExampleDiagnostics(
  definition,
  registry,
  varsByToken,
  recipes,
  options,
) {
  if (!declaresExamples(registry.semantics)) return [];
  const vocabulary = snapshotVocabulary({ registry });
  const entities = semanticEntities(registry.semantics, vocabulary);
  const diagnose = createMetadataReporter({
    order: privateEntityOrder(definition),
    isPrivate: isPrivateIn(vocabulary),
  });
  const diagnostics = [];
  checkExamples({
    entities,
    registry,
    varsByToken,
    recipes,
    options,
    report: (entity, field, cause) =>
      diagnostics.push(
        diagnose('metadata.invalid-example', entity.address, field, { cause }),
      ),
  });
  return diagnostics;
}

/**
 * The design system's own rules as target-evaluation sources. Each carries
 * the value grammar of the token custom properties it may declare (from the
 * token's category), so a token keyword is read where it is consumed.
 */
export function designSystemTargetSources(injected, varsByToken = null) {
  const grammars = tokenGrammars(varsByToken);
  const sources = [];
  for (const key of Object.keys(injected)) {
    const { ltr, rtl, generatedResets, selectorConditions } = injected[key];
    const owner = {
      role: 'design-system',
      file: null,
      line: null,
      column: null,
      label: 'design-system',
    };
    if (typeof ltr === 'string')
      sources.push({
        owner,
        css: ltr,
        grammars,
        generatedResets,
        selectorConditions,
      });
    if (typeof rtl === 'string')
      sources.push({
        owner,
        css: rtl,
        grammars,
        generatedResets,
        selectorConditions,
      });
  }
  return sources;
}

/**
 * The condition catalog used by target evaluation and diagnostics.
 */
export function conditionDefinitions(registry) {
  return (registry.conditionOrder ?? []).map(
    (name) => registry.conditions[name],
  );
}

const designSystemFactsCache = new WeakMap();

/**
 * The design-system scope of evaluated facts, deep-frozen once per facts
 * object: unchanged facts (a token value edit) keep the same frozen record,
 * which the snapshot does not walk again.
 */
function designSystemFacts(facts) {
  let scoped = designSystemFactsCache.get(facts);
  if (scoped == null) {
    scoped = deepFreeze({ ...facts, scope: 'design-system' });
    designSystemFactsCache.set(facts, scoped);
  }
  return scoped;
}
