/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - compilation pipeline (ARC-05).
 * Registry -> policy validation -> lowering through the canonical
 * PandamStyle-owned atomic, token-variable, and theme engine.
 * No parallel CSS emission: every rule comes out of the engine.
 */

import { createHash } from 'node:crypto';
import {
  createRuleComparator,
  lowerAtomicStyles,
  lowerTokenVariables,
  normalizeEngineOptions,
  projectTheme,
} from '../index';

import {
  diagnostic,
  PmsError,
  Codes,
  compositeModeMessage,
} from '../../protocol/diagnostics';
import { variableValueOf } from '../../design-system/tokens/conditional';
import { tokenPathOf } from '../../design-system/tokens/ref';
import { negatedToken } from '../../design-system/patterns/optional';
import { compositeAliasOf } from '../../design-system/policy/descriptors';
import {
  DECLARATION_SET_KEY,
  isResourceReference,
  lowerResourceLayer,
  lowerResourceLayers,
  lowerShadowLayer,
  recordField,
  resourceHint,
  resourceKinds,
  structuredResourceProperty,
  takesFrames,
  tupleComponentIndex,
} from '../../design-system/policy/composite-forms';
import {
  resourceLookup,
  referenceRefusal,
  resourceMessage,
  resourceSupports,
} from '../../design-system/registry/resources';
import { PROPERTY_SPECIFICITY_ONLY } from '../../design-system/policy/layout-domains';
import { mixedWidthFinder } from '../../design-system/policy/width-units';
import { CompositeValue } from '../atomic/preprocess-rules/CompositeValue';
import { flattenNamespace } from '../atomic/create-set';
import dashify from '../atomic/utils/dashify';
import getPriority from '../ordering/property-priorities';
import transformValue from '../atomic/utils/transform-value';
import { compareText } from '../../protocol/text-order';
import generateLtr from '../atomic/direction/generate-ltr';
import {
  admittedValues,
  ALL_NOTE,
  propertyNote,
  effectivePropertiesOf,
  IMPORTANT_NOTE,
  isPrototypeName,
  literalAllowed,
  propertyDomainsOf,
  propertyRow,
  refusalReason,
  describeConstraint,
} from '../../design-system/policy/domains';
import {
  numericFactsOf,
  resourceColorIsValid,
  resourceNumber,
  resourceSize,
  scalarOf,
  tokenValueRefusal,
  tokenValuesOf,
  trackSize,
} from '../../design-system/policy/numeric-facts';
import {
  conditionKey,
  EMPTY_CONDITION,
  equivalentConditions,
  joinConditions,
  parseCondition,
} from '../../design-system/policy/conditions';
import {
  conditionHint,
  isBaseCondition,
  MAX_CONDITIONS,
  rawConditionKey,
} from '../../design-system/policy/condition-names';
import { namedMessage } from '../../design-system/registry/refusals';
import { recognizedProperty } from '../../design-system/policy/recognized';
// Benchmark-only measurement hooks (Spike 1).
import { count, perfCollector } from '../../observability/metrics';
import { applyTransforms } from '../../targets/transforms';

// Stable variable identity: systemId + tokenId (D-03). The upstream hash
// is computed over `${exportId}.${key}`, independent of the checkout path.
function varKeyOf(tokenId) {
  return tokenId.replace(/[.-]/g, '_');
}

const lexicalCompare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Compiles the registry tokens into CSS variables + theme classes.
 * Retourne { varsByToken, themeClasses, injected }.
 */
export function compileTokens(registry, options = {}) {
  count('ds_token_compilations');
  const engineOptions = normalizeEngineOptions(options);
  const baseValues = {};
  const tokenIds =
    registry.vocabularyDomains?.allTokenIds ?? Object.keys(registry.tokens);
  for (const tokenId of tokenIds) {
    baseValues[varKeyOf(tokenId)] = variableValueOf(
      registry.resolvedValues[tokenId],
    );
  }
  const [varsObj, varsStyles] = lowerTokenVariables(baseValues, {
    ...engineOptions,
    exportId: registry.systemId,
  });

  const varsByToken = {};
  for (const tokenId of tokenIds) {
    varsByToken[tokenId] = varsObj[varKeyOf(tokenId)];
  }

  const injected = { ...varsStyles };
  const themeClasses = { base: varsObj.__varGroupHash__ };
  const themeNames =
    registry.vocabularyDomains?.themeNames ??
    Object.keys(registry.themes).sort(lexicalCompare);
  for (const themeName of themeNames) {
    const overrides = {};
    for (const tokenId of Object.keys(registry.themes[themeName]).sort(
      lexicalCompare,
    )) {
      overrides[varKeyOf(tokenId)] = variableValueOf(
        registry.themes[themeName][tokenId],
      );
    }
    if (Object.keys(overrides).length === 0) {
      themeClasses[themeName] = varsObj.__varGroupHash__;
      continue;
    }
    const [themeClassObj, themeStyles] = projectTheme(
      varsObj,
      overrides,
      engineOptions,
    );
    Object.assign(injected, themeStyles);
    themeClasses[themeName] = themeClassObj[varsObj.__varGroupHash__];
  }
  return {
    varsByToken,
    themeClasses,
    varGroupHash: varsObj.__varGroupHash__,
    injected,
  };
}

/** Resolve a token before a style use can read its category or compiled value. */
export function lookupStyleToken(registry, tokenId, role) {
  const entry = Object.hasOwn(registry.tokens, tokenId)
    ? registry.tokens[tokenId]
    : null;
  // Alpha 1's visibility.consumer refusal could distinguish a private token
  // from a missing one. Both now follow the same registry.tokens path.
  return role === 'consumer' && entry?.visibility !== 'public' ? null : entry;
}

/**
 * Memoised admissible-token lists, keyed on the REGISTRY OBJECT.
 *
 * Keyed on the object rather than on a string, so a second design system in the
 * same process cannot read the first one's list: the cache dies with the
 * registry it describes, and there is no invalidation key to get wrong.
 */
const admittedCache = new WeakMap();

function admittedTokens(registry, property, categories, allowPrivateTokens) {
  let byKey = admittedCache.get(registry);
  if (byKey == null) {
    byKey = new Map();
    admittedCache.set(registry, byKey);
  }
  let byVisibility = byKey.get(property);
  if (byVisibility == null) {
    byVisibility = {};
    byKey.set(property, byVisibility);
  }
  const key = allowPrivateTokens ? 'all' : 'public';
  const hit = byVisibility[key];
  if (hit !== undefined) return hit;
  const canonicalDomains = registry.vocabularyDomains;
  const list = [];
  for (const category of categories) {
    list.push(
      ...(allowPrivateTokens
        ? (canonicalDomains?.allTokenIdsByCategory?.[category] ??
          Object.keys(registry.tokens).filter(
            (id) => registry.tokens[id].category === category,
          ))
        : (canonicalDomains?.publicTokenIdsByCategory?.[category] ??
          Object.keys(registry.tokens).filter(
            (id) =>
              registry.tokens[id].category === category &&
              registry.tokens[id].visibility === 'public',
          ))),
    );
  }
  const admitted = list.filter(
    (id) => tokenValueRefusal(registry, property, id) == null,
  );
  byVisibility[key] = admitted;
  return admitted;
}

function conditionMapKeys(value, refKind) {
  return value !== null &&
    typeof value === 'object' &&
    tokenPathOf(value, refKind) == null &&
    // Pass untrusted token-shaped values to scalar validation as a single leaf.
    !(
      value.kind === 'pandamstyle-token-ref' && typeof value.path === 'string'
    ) &&
    !Array.isArray(value)
    ? Object.keys(value)
    : [];
}

/**
 * Whether a namespace or a block can hold declarations: a plain object that is
 * no token. A date, a map or an instance has no declaration of its own to read.
 */
function isStyleRecord(value, refKind) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return (
    (proto === null || Object.getPrototypeOf(proto) === null) &&
    !Array.isArray(value) &&
    tokenPathOf(value, refKind) == null
  );
}

// Both declaration shapes append authorized trees in exactly the same way.
// This also gives repair discovery the same occupied condition/property pairs.
function walkStyleConditions(
  registry,
  styles,
  refKind,
  write,
  refuse,
  include,
  onCondition,
) {
  const { conditions } = registry;
  const { descriptors } = effectivePropertiesOf(registry);
  function rawKey(key) {
    count('condition_key_probes');
    return rawConditionKey(key);
  }
  function select(name, tree, path, names, property, block) {
    if (!block && isBaseCondition(name)) return tree;
    const raw = rawKey(name);
    if (raw || !Object.hasOwn(conditions, name)) {
      refuse(raw ? 'raw' : 'unknown', name, path, names, property);
      return null;
    }
    const joined =
      tree === EMPTY_CONDITION
        ? { tree: conditions[name].tree }
        : joinConditions([tree, conditions[name].tree]);
    if (joined.tree == null)
      refuse(joined.problem.reason, name, path, names, property);
    else onCondition?.(name, path);
    return joined.tree ?? null;
  }
  function valueEntries(
    prop,
    value,
    tree,
    path,
    names,
    block,
    depth,
    resourceSite,
  ) {
    const keys = conditionMapKeys(
      value,
      resourceSite == null ? refKind : 'author',
    );
    if (keys.length === 0) {
      write(prop, value, tree, path, names, block, resourceSite);
      return;
    }
    for (const [index, name] of keys.entries()) {
      const next = [...path, name];
      const nextNames = [...names, name];
      if (depth >= MAX_CONDITIONS) {
        refuse('depth', name, next, nextNames, prop);
      } else if (
        isBaseCondition(name) &&
        keys.slice(0, index).some(isBaseCondition)
      ) {
        refuse('duplicate', name, next, nextNames, prop);
      } else {
        const branch = select(name, tree, next, nextNames, prop, false);
        if (branch != null)
          valueEntries(
            prop,
            value[name],
            branch,
            next,
            nextNames,
            block,
            depth + 1,
            resourceSite,
          );
      }
    }
  }
  function visit(style, tree, path, names, resourceSite = null) {
    for (const key of Object.keys(style)) {
      const value = style[key];
      const next = [...path, key];
      if (key === DECLARATION_SET_KEY) {
        const site = resourceSite ?? next;
        const body = include?.(value, site, names);
        if (body != null) visit(body, tree, path, names, site);
      } else if (isPrototypeName(key)) {
        write(key, value, tree, next, names, path[0], resourceSite);
      } else if (Object.hasOwn(descriptors, key)) {
        valueEntries(
          key,
          value,
          tree,
          next,
          names,
          path[0],
          names.length,
          resourceSite,
        );
      } else if (rawKey(key)) {
        refuse('raw', key, next, [...names, key], null);
      } else if (key.startsWith('_') && key.length > 1) {
        const name = key.slice(1);
        const nextNames = [...names, name];
        if (names.length >= MAX_CONDITIONS) {
          refuse('depth', name, next, nextNames, null);
        } else if (
          !isStyleRecord(value, resourceSite == null ? refKind : 'author')
        ) {
          refuse('shape', name, next, nextNames, null);
        } else {
          const branch = select(name, tree, next, nextNames, null, true);
          if (branch != null)
            visit(value, branch, next, nextNames, resourceSite);
        }
      } else {
        valueEntries(
          key,
          value,
          tree,
          next,
          names,
          path[0],
          names.length,
          resourceSite,
        );
      }
    }
  }
  if (isStyleRecord(styles, refKind)) visit(styles, EMPTY_CONDITION, [], []);
  else refuse('namespace', null, [], [], null);
}

export function occupiedStyleConditions(registry, styles, properties, refKind) {
  const occupied = new Set();
  walkStyleConditions(
    registry,
    styles,
    refKind,
    (property, _value, tree) => {
      if (tree !== EMPTY_CONDITION && properties.has(property))
        occupied.add(conditionKey(tree));
    },
    () => {},
    (value) =>
      resourceLookup(
        registry.resourceGraph,
        value,
        (_kind, node) => resourceSupports(node, DECLARATION_SET_KEY),
        false,
      ).node?.body,
  );
  return occupied;
}

// Rule of an unsupported property, by its CE-00.1 disposition. Recognition
// authorizes nothing: every one of these is rejected.
const UNSUPPORTED_RULES = Object.freeze({
  'canonical-property': 'supported-properties.not-admitted',
  'system-resource': 'supported-properties.not-admitted',
  'incompatible-runtime-requirement': 'supported-properties.not-admitted',
  'normalized-alias': 'supported-properties.alias',
  'deprecated-or-experimental': 'supported-properties.deprecated',
  'scoped-platform-extension': 'supported-properties.platform-extension',
});

/**
 * PMS_UNSUPPORTED_PROPERTY for a property without an admitted domain: a
 * platform-extension row (recognition-only in CE-02.1, whatever the target
 * profile), a recognized name (an opt-in row that the system does not approve
 * included), or an unrecognized one (prototype keys included).
 */
// CE-02.2 §4.3: a vendor-prefixed authoring key with no recognized row, and
// the authoring key of the standard property it would prefix.
const VENDOR_KEY =
  /^(?:(?:Webkit|Moz|O)(?=[A-Z])|ms(?=[A-Z])|-(?:webkit|moz|ms|o)-)/;
function unprefixedKey(property) {
  return property
    .replace(VENDOR_KEY, '')
    .replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    .replace(/^./, (c) => c.toLowerCase());
}

function unsupportedProperty(
  property,
  properties,
  row,
  where,
  diagnose,
  literal,
) {
  const replacement = row == null ? compositeAliasOf(property) : null;
  if (replacement != null) {
    return diagnose(
      Codes.UNSUPPORTED_PROPERTY,
      'supported-properties.alias',
      () => ({
        message: `Use ${replacement} in place of ${property}.`,
        source: where,
        context: {
          property,
          css: property.replace(
            /[A-Z]/g,
            (letter) => `-${letter.toLowerCase()}`,
          ),
          disposition: 'normalized-alias',
          replacement,
        },
      }),
      undefined,
      { replacement },
    );
  }
  // The compiler owns every emitted custom property: a page or recipe key
  // `--*` is never a property.
  if (row == null && property.startsWith('--')) {
    return diagnose(
      Codes.UNSUPPORTED_PROPERTY,
      'supported-properties.custom-property',
      () => ({
        message: `Custom properties are compiler-owned; ${property} cannot be declared.`,
        source: where,
        context: { property },
      }),
    );
  }
  const platform = row?.status === 'platform' ? row : null;
  const recognized = platform == null ? recognizedProperty(property) : null;
  if (row == null && recognized == null && VENDOR_KEY.test(property)) {
    const standard = propertyRow(properties, unprefixedKey(property));
    return diagnose(
      Codes.UNSUPPORTED_PROPERTY,
      'supported-properties.vendor-extension',
      () => ({
        message: `The vendor extension ${property} is not a supported property.${propertyNote(property)}`,
        source: where,
        context: {
          property,
          ...(standard != null && standard.status === 'standard'
            ? { replacement: standard.css }
            : {}),
        },
      }),
    );
  }
  // CE-08.1: a property that only a resource supplies is no gap of the compiler.
  const hint = platform == null ? resourceHint(property) : null;
  const disposition =
    platform != null
      ? 'scoped-platform-extension'
      : hint != null
        ? 'system-resource'
        : (recognized?.disposition ?? null);
  const rule =
    (disposition == null ? null : UNSUPPORTED_RULES[disposition]) ??
    'supported-properties.unrecognized';
  return diagnose(Codes.UNSUPPORTED_PROPERTY, rule, () => {
    const context = { property };
    if (rule === 'supported-properties.unrecognized') {
      if (disposition != null) context.disposition = disposition;
      context.admitted = propertyDomainsOf(properties).keys;
    } else {
      context.css = platform?.css ?? recognized.css;
      context.disposition = disposition;
      if (recognized?.replacement != null) {
        context.replacement = recognized.replacement;
      }
      if (rule === 'supported-properties.platform-extension') {
        context.platform = platform?.platform ?? null;
      }
    }
    return {
      message:
        property === 'all'
          ? ALL_NOTE
          : `${literal === undefined ? `Property not covered by the profile: ${property}` : `${JSON.stringify(literal)} is not a value that ${property} takes`}.${hint == null ? '' : ` ${hint}`}${propertyNote(property)}`,
      source: where,
      context,
    };
  });
}

/** Keys of a refused value in the evaluated namespaces, outermost first. */
function valueKeysOf(...keys) {
  return keys.filter((key) => key != null);
}

function resourceUse(input, value, property, child) {
  const {
    registry,
    role,
    allowPrivateTokens,
    onResource,
    locate,
    source,
    diagnose,
    diagnostics,
  } = input;
  const { node, code } = resourceLookup(
    registry.resourceGraph,
    value,
    (_kind, node) => resourceSupports(node, property, registry.propertyDomains),
    allowPrivateTokens,
    role,
  );
  if (node == null) {
    diagnostics.push(
      diagnose(
        code,
        'registry.resources',
        () => ({
          ...referenceRefusal(
            registry.resourceGraph,
            value,
            code,
            property,
            role,
          ),
          source: locate?.([...child, '1']) ?? source,
        }),
        undefined,
        { property },
      ),
    );
  } else onResource?.(node.id);
  return node;
}

function checkStructuredResource(input, kind) {
  const { property, value, locate, source, diagnose, diagnostics } = input;
  const start = diagnostics.length;
  const refuse = (path, reason) => {
    diagnostics.push(
      diagnose(
        Codes.INVALID_RESOURCE,
        'supported-properties.resource-form',
        () => ({
          message: namedMessage(
            `${resourceMessage(Codes.INVALID_RESOURCE)} Reason: ${reason}.`,
            { path: [property, ...path] },
          ),
          source: locate?.(path) ?? source,
          context: { property, componentPath: path, reason },
        }),
        undefined,
        { property, componentPath: path, reason },
      ),
    );
  };
  const { compose, lower } = resourceKinds[kind];
  if (lower != null) {
    const text = lower(
      value,
      (size, path, grammar) => {
        const { registry, varsByToken, refKind } = input;
        const ref = tokenPathOf(size, refKind);
        // A grid track says its type; the other structures name a grammar.
        const { reason, tokenId, text, type } =
          grammar == null
            ? trackSize(registry, size, ref)
            : resourceSize(registry, size, ref, grammar);
        if (reason == null) {
          const css = text ?? varsByToken[tokenId];
          return grammar == null ? { text: css, type } : css;
        }
        refuse(path, reason);
        return null;
      },
      refuse,
    );
    return diagnostics.length === start ? text : null;
  }
  const component = (key, value, path, grammar) => {
    const tokenId = tokenPathOf(value, input.refKind);
    if (tokenId == null) {
      refuse(path, 'expected-token');
      return null;
    }
    // A part of a structure is no declaration of `key`: what the project
    // approves for the property `color` says nothing of a shadow's color.
    const lowered = checkValue({
      ...input,
      property: key,
      value,
      catalogRow: propertyRow(effectivePropertiesOf(null), key),
      locate: () => locate?.(path),
    });
    if (lowered == null) return null;
    input.onResource?.(tokenId, 'resource-component');
    if (grammar === 'length') {
      const values = tokenValuesOf(input.registry, tokenId);
      const entries = numericFactsOf(input.registry, tokenId);
      if (
        entries.length !== values.length ||
        entries.some(({ facts }) => facts.length !== 1 || facts[0].unit === '%')
      ) {
        refuse(path, 'length-required');
        return null;
      }
    } else if (!resourceColorIsValid(input.registry, tokenId)) {
      refuse(path, 'single-color-required');
      return null;
    }
    return lowered;
  };
  /** The resource of one of `kinds` that a reference names, or null. */
  const nodeOf = (value, kinds, path) => {
    const { node, code } = resourceLookup(
      input.registry.resourceGraph,
      value,
      (own) => kinds.includes(own),
      input.allowPrivateTokens,
      input.role,
    );
    if (node != null) return node;
    diagnostics.push(
      diagnose(code, 'registry.resources', () => ({
        ...referenceRefusal(
          input.registry.resourceGraph,
          value,
          code,
          property,
          input.role,
        ),
        source: locate?.([...path, '1']) ?? source,
      })),
    );
    return null;
  };
  // What a structure may hold besides closed keywords (policy/effect-domains).
  const tools = {
    refuse,
    named: input.namedResource,
    property,
    // CE-06.2: the counter or the counter style of a structure.
    resource: (value, wanted, path) => {
      if (isResourceReference(value)) return nodeOf(value, [wanted], path);
      refuse(path, `${wanted}-reference`);
      return null;
    },
    color: (value, path) => component('color', value, path, 'color'),
    spacing: (value, path, signed) =>
      component(signed ? 'marginLeft' : 'paddingLeft', value, path, 'length'),
    numeric: (value, types, path) => {
      const { text = null, reason } = resourceNumber(types, value);
      if (text == null) refuse(path, reason);
      return text;
    },
    shadow: (value, path) => {
      if (
        value === null ||
        typeof value !== 'object' ||
        Reflect.ownKeys(value).some(
          (key) => !['x', 'y', 'blur', 'color'].includes(key),
        )
      ) {
        refuse(path, 'layer-shape');
        return null;
      }
      return lowerShadowLayer(value, path, tools);
    },
    image: (value, path) => {
      let layers = [value];
      if (isResourceReference(value)) {
        const node = nodeOf(value, ['gradient', 'asset'], path);
        if (node == null) return null;
        if (node.cssName != null) return node.cssName;
        layers = node.body;
        if (layers.length !== 1) {
          refuse(path, 'single-gradient');
          return null;
        }
      }
      return lowerResourceLayer('gradient', layers[0], path, tools);
    },
  };
  if (compose == null) {
    const result = lowerResourceLayers(kind, value, property, tools);
    return diagnostics.length === start ? result : null;
  }
  if (!Array.isArray(value)) {
    refuse([], 'expected-list');
    return null;
  }
  const result = compose(value, tools);
  if (diagnostics.length !== start) return null;
  if (typeof result === 'string') return result;
  return new CompositeValue(result.declarations, result.resets);
}

/** Whether the style resolution has no composite values, with the diagnostic. */
function refusesComposite(input) {
  const message = compositeModeMessage(input.styleResolution);
  if (message == null) return false;
  refuseInMode(input, message);
  return true;
}

// CE-07.3: the lowered `null`. A declaration gives it, never a refusal.
const REMOVED = Symbol('removed declaration');

/**
 * `null` on a property that this caller can declare: by a value, a composite or
 * a resource. The refusals of another property are those of any value.
 */
function removeDeclaration(input) {
  const { property, registry, allowPrivateTokens } = input;
  const row = propertyRow(effectivePropertiesOf(registry), property);
  if (row?.domain != null) return checkValue(input);
  if (row?.composite != null) return refusesComposite(input) ? null : REMOVED;
  const suppliedBy = (node) =>
    (allowPrivateTokens || node.visibility === 'public') &&
    resourceSupports(node, property, registry.propertyDomains);
  const node = Object.values(registry.resourceGraph?.nodes ?? {}).find(
    suppliedBy,
  );
  if (node == null) return checkValue(input);
  return resourceKinds[node.kind].group && refusesComposite(input)
    ? null
    : REMOVED;
}

/**
 * CE-10.2: a token with the other sign, which `patterns.bleed` writes. The
 * property takes the token as usual, and the token is also a padding, the one
 * that the element leaves: one length or percentage that is not negative.
 */
function checkNegated(input, value) {
  const start = input.diagnostics.length;
  const own = { ...input, value };
  const lowered = checkValue(own);
  if (input.diagnostics.length > start) return null;
  const padding = 'paddingInlineStart';
  checkValue({
    ...own,
    property: padding,
    catalogRow: propertyRow(effectivePropertiesOf(null), padding),
    onToken: null,
  });
  return input.diagnostics.length > start ||
    tokenPathOf(value, input.refKind) == null
    ? null
    : `calc(-1 * ${lowered})`;
}

function checkDeclaration(input) {
  const {
    property,
    value,
    registry,
    locate,
    source,
    namespace,
    blockKey,
    entryKey,
    conditionPath,
    diagnostics,
    diagnose,
  } = input;
  // CE-04.3: a name that a historical mode replaces by a physical property.
  if (
    input.styleResolution !== 'property-specificity' &&
    PROPERTY_SPECIFICITY_ONLY.has(property)
  ) {
    const message = compositeModeMessage(input.styleResolution, property);
    const domain = propertyRow(
      effectivePropertiesOf(registry),
      property,
    )?.domain;
    if (message != null && domain != null) return refuseInMode(input, message);
  }
  if (value === null && input.removable) return removeDeclaration(input);
  const negated = negatedToken(value, input.refKind);
  if (negated != null) return checkNegated(input, negated);
  // The common scalar path stays on the existing validator.
  if (!Array.isArray(value) && value !== 'none') return checkValue(input);
  const row = propertyRow(effectivePropertiesOf(registry), property);
  if (isResourceReference(value)) {
    const node = resourceUse(input, value, property, []);
    if (node == null) return null;
    if (node.cssName != null) {
      // An entry of the author shuts out a resource, unless the entry admits the
      // kind or the kind has a literal that undoes it (CE-08.2).
      const { approved, undo } = resourceKinds[node.kind];
      if (
        row != null &&
        row.origin !== 'default' &&
        undo == null &&
        !approved?.includes(property)
      )
        return checkValue(input);
      // The rule of a counter style is one of the definition.
      if (node.rule != null) input.onKeyframes?.(node);
      // CE-06.2: a counter has a declaration for each of its properties.
      return node.declares?.[property] ?? node.cssName;
    }
    return checkDeclaration({
      ...input,
      value: node.body,
      refKind: 'author',
      locate: () => locate?.(['1']),
      namedResource: true,
      resourceKind: node.kind,
    });
  }
  // CE-05.2: the value of a resource is read by its own kind. A property alone
  // does not tell: `background` also takes a component record.
  const { resourceKind } = input;
  const composed = resourceKinds[resourceKind]?.compose != null;
  if (
    composed ||
    (Array.isArray(value) &&
      (input.namedResource || registry.resourceGraph != null))
  ) {
    const kind =
      composed || resourceKinds[resourceKind]?.named != null
        ? resourceKind
        : structuredResourceProperty(property, registry.propertyDomains);
    // CE-05.1, CE-05.4: a kind's `approved` property takes its resources where
    // the system approves it, beside the approved keywords; on any other row an
    // override is the whole domain.
    if (
      kind != null &&
      (row == null ||
        row.origin === 'default' ||
        resourceKinds[kind].approved?.includes(property)) &&
      (input.namedResource || registry.resourceGraph.layerKinds.includes(kind))
    ) {
      if (!input.namedResource) input.onResource?.(kind, 'resource-layer');
      // A group of declarations is a composite value.
      if (resourceKinds[kind].group && refusesComposite(input)) return null;
      return checkStructuredResource(input, kind);
    }
  }
  const form = row?.composite;
  // A bundle (CE-06.1) is written as a plain value: `checkValue` lowers it.
  if (form == null || form.kind === 'bundle') return checkValue(input);
  const preset = value === 'none' && Object.hasOwn(form.preset ?? {}, value);
  if (!Array.isArray(value) && !preset) return checkValue(input);
  if (preset && row.domain != null && row.origin !== 'default') {
    return checkValue(input);
  }

  if (refusesComposite(input)) return null;

  const start = diagnostics.length;
  const path =
    input.valueKeys ?? valueKeysOf(namespace, blockKey, property, entryKey);
  const fail = (child, reason) => {
    diagnostics.push(
      diagnose(
        Codes.UNSUPPORTED_PROPERTY_FORM,
        'supported-properties.composite-forms',
        () => ({
          message: `Invalid ${property} composite: ${reason}.`,
          source: locate?.(child) ?? source,
          context: { property, conditionPath, componentPath: child, reason },
        }),
      ),
    );
  };
  const declarations = new Map();
  const generatedResets = [];
  function reset(key) {
    generatedResets.push(key);
    declarations.set(key, 'initial');
  }
  function write(key, component, child) {
    const check = isResourceReference(component)
      ? checkDeclaration
      : checkValue;
    const lowered = check({
      ...input,
      property: key,
      value: component,
      // A component is part of one declaration: it cannot be removed alone.
      removable: false,
      valueKeys: [...path, ...child],
      locate: (part = []) => locate?.([...child, ...part]),
      diagnose: (code, rule, details, tokenId, facts) =>
        diagnose(
          code,
          rule,
          () => {
            const detail = details();
            return {
              ...detail,
              context: {
                ...detail.context,
                shorthand: property,
                componentPath: child,
              },
            };
          },
          tokenId,
          {
            ...facts,
            property: key,
            shorthand: property,
            componentPath: child,
          },
        ),
    });
    if (lowered !== null) declarations.set(key, lowered);
  }
  if (form.kind === 'tuple') {
    const tuple = preset ? form.preset.none : value;
    if (tuple.length < form.min || tuple.length > form.slots.length) {
      fail(
        [],
        `expected ${form.min === form.slots.length ? form.min : `${form.min} to ${form.slots.length}`} components`,
      );
    }
    form.slots.forEach((key, index) => {
      const sourceIndex = tupleComponentIndex(index, tuple.length);
      if (sourceIndex < tuple.length)
        write(key, tuple[sourceIndex], preset ? [] : [String(sourceIndex)]);
    });
  } else {
    const fields = preset ? form.preset.none : value[0];
    const plain =
      fields != null &&
      typeof fields === 'object' &&
      !Array.isArray(fields) &&
      (Object.getPrototypeOf(fields) === Object.prototype ||
        Object.getPrototypeOf(fields) === null) &&
      Reflect.ownKeys(fields).every((key) => typeof key === 'string');
    if ((!preset && value.length !== 1) || !plain) {
      fail([], 'expected one component record');
      return null;
    }
    for (const key of form.required) {
      if (!Object.hasOwn(fields, key)) fail(['0'], `missing ${key}`);
    }
    for (const key of Object.keys(fields)) {
      if (Object.hasOwn(form.fields, key)) continue;
      // CE-08.2: a field whose row is not admitted has the refusal of its row.
      if (recordField(property, key)) write(key, fields[key], ['0', key]);
      else fail(['0', key], `unknown component ${key}`);
    }
    for (const [field, keys] of Object.entries(form.fields)) {
      for (const key of keys) {
        if (Object.hasOwn(fields, field))
          write(key, fields[field], preset ? [] : ['0', field]);
        else reset(key);
      }
    }
    for (const key of form.resets) reset(key);
  }
  if (diagnostics.length !== start) return null;
  return new CompositeValue([...declarations], generatedResets);
}

function refuseInMode(
  {
    property,
    styleResolution,
    locate,
    source,
    conditionPath,
    diagnostics,
    diagnose,
  },
  message,
) {
  const facts = { property, styleResolution };
  diagnostics.push(
    diagnose(
      Codes.UNSUPPORTED_PROPERTY_FORM,
      'supported-properties.composite-mode',
      () => ({
        message,
        source: locate?.([]) ?? source,
        context: { ...facts, conditionPath },
      }),
      undefined,
      facts,
    ),
  );
  return null;
}

function checkValue({
  property,
  value,
  role,
  allowPrivateTokens,
  refKind = 'author',
  registry,
  varsByToken,
  source,
  systemId,
  locate,
  conditionPath,
  diagnose,
  diagnostics,
  onToken,
  styleResolution,
  namespace,
  blockKey = null,
  entryKey = null,
  valueKeys = valueKeysOf(namespace, blockKey, property, entryKey),
  catalogRow = null,
  removable = false,
}) {
  // Provenance: the location of the declaration inside the page, when known.
  const where = locate?.() ?? source;
  const properties = effectivePropertiesOf(registry);
  const row = catalogRow ?? propertyRow(properties, property);

  if (row != null && row.form === 'rejected-composite') {
    diagnostics.push(
      diagnose(
        Codes.UNSUPPORTED_PROPERTY_FORM,
        'supported-properties.composite-forms',
        () => ({
          message: `The composite form "${property}" is refused in P0; use longhand properties.`,
          source: where,
          context: { property },
        }),
      ),
    );
    return null;
  }
  const named =
    takesFrames(property) &&
    row?.domain != null &&
    !(value === null && removable);
  if (
    row == null ||
    row.domain == null ||
    (named && !literalAllowed(row.domain, value))
  ) {
    diagnostics.push(
      unsupportedProperty(
        property,
        properties,
        row,
        where,
        diagnose,
        named ? value : undefined,
      ),
    );
    return null;
  }

  if (value === null && removable) return REMOVED;

  const domain = row.domain;
  const tokenOnly = domain.tokens.length > 0 && domain.values.length === 0;
  const literalOnly = domain.tokens.length === 0;
  const categories = domain.tokens;
  const category = categories.length === 1 ? categories[0] : null;

  // The `compiler` mode accepts ONLY compiler-stamped TokenRefs: a page object
  // imitating the internal shape is not proof.
  const tokenId = tokenPathOf(value, refKind);
  if (tokenId == null || literalOnly) {
    if (tokenId == null && literalAllowed(domain, value)) {
      const form = row.composite;
      if (form?.kind !== 'bundle') return value;
      // CE-06.1: the other declarations this value needs, in one class.
      const sets = form.sets[typeof value === 'number' ? '<integer>' : value];
      if (sets == null) return value;
      const message = compositeModeMessage(styleResolution);
      // An entry of `revert` only gives back what another value set, and a
      // mode without bundles set nothing.
      if (
        message != null &&
        Object.values(sets).every((own) => own === 'revert')
      ) {
        return value;
      }
      if (message == null) {
        const own = form.property ?? property;
        return new CompositeValue(
          Object.entries(
            Object.hasOwn(sets, own) ? sets : { ...sets, [own]: value },
          ),
        );
      }
      const facts = { property, styleResolution };
      diagnostics.push(
        diagnose(
          Codes.UNSUPPORTED_PROPERTY_FORM,
          'supported-properties.composite-mode',
          () => ({
            message,
            source: where,
            context: { ...facts, conditionPath },
          }),
          undefined,
          facts,
        ),
      );
      return null;
    }
    // CE-02.2: why the literal is refused, computed on this path only, and
    // the in-domain spelling of a value written differently, first.
    const refusal = tokenId == null ? refusalReason(row, value) : null;
    const why =
      refusal == null
        ? {}
        : {
            reason: refusal.reason,
            ...(refusal.canonical === undefined
              ? {}
              : { canonical: refusal.canonical }),
          };
    const admitted = admittedValues(domain);
    const at =
      refusal?.canonical === undefined
        ? -1
        : admitted.indexOf(refusal.canonical);
    if (at > 0) admitted.unshift(...admitted.splice(at, 1));
    const facts = refusal == null ? undefined : { reason: refusal.reason };
    const note =
      refusal?.reason === 'important'
        ? ` ${IMPORTANT_NOTE}`
        : propertyNote(property);
    // The default opacity grid keeps its literal repair contract when a
    // typed token is also available. Explicit domains use their own shape.
    if (literalOnly || (property === 'opacity' && row.origin === 'default')) {
      diagnostics.push(
        diagnose(
          Codes.FORBIDDEN_VALUE,
          'structural-domain',
          () => ({
            message: `${JSON.stringify(value)} is not a value that ${property} takes.${note}`,
            source: where,
            valueKeys,
            context: {
              property,
              value,
              ...why,
              admitted,
              conditionPath,
              ...(row.origin === 'default' ? {} : { origin: row.origin }),
            },
          }),
          undefined,
          facts,
        ),
      );
      return null;
    }
    // The admissible-token list, derived from the registry already in hand
    // and memoised per (registry, domain, visibility): see `admittedTokens`.
    diagnostics.push(
      diagnose(
        Codes.FORBIDDEN_VALUE,
        tokenOnly ? 'category-strict' : 'property-domain',
        () => ({
          message: tokenOnly
            ? `${JSON.stringify(value)} is not allowed for ${property}. It takes a token of ${category ?? categories.join(' or ')}.${note}`
            : `${JSON.stringify(value)} is not allowed for ${property}.${note}`,
          source: where,
          valueKeys,
          context: {
            property,
            category,
            ...(tokenOnly ? {} : { admitted }),
            value,
            ...why,
            systemId,
            candidates: admittedTokens(
              registry,
              property,
              categories,
              allowPrivateTokens,
            ),
            conditionPath,
            ...(row.origin === 'default' ? {} : { origin: row.origin }),
          },
        }),
        undefined,
        facts,
      ),
    );
    return null;
  }
  const entry = lookupStyleToken(registry, tokenId, role);
  if (entry == null) {
    diagnostics.push(
      diagnose(Codes.UNKNOWN_TOKEN, 'registry.tokens', () => ({
        message: `Unknown token: ${tokenId}.`,
        source: where,
        valueKeys,
        context: {
          property,
          tokenId,
          systemId,
          category,
          visibility: null,
          candidates: admittedTokens(
            registry,
            property,
            categories,
            allowPrivateTokens,
          ),
          conditionPath,
        },
      })),
    );
    return null;
  }
  if (!categories.includes(entry.category)) {
    diagnostics.push(
      diagnose(
        Codes.INVALID_TOKEN_CATEGORY,
        'category-strict',
        () => ({
          message: `${property} exige un token ${category ?? categories.join(' | ')} ; ${tokenId} est ${entry.category}.`,
          source: where,
          valueKeys,
          context: {
            property,
            systemId,
            expected: category ?? [...categories],
            actual: entry.category,
            tokenId,
            visibility: entry.visibility,
            conditionPath,
          },
        }),
        tokenId,
      ),
    );
    return null;
  }
  // CE-02.2 §3.5: the token's numeric value, in the base and in every theme,
  // must be a value of the property (a negative spacing token is a margin,
  // never a padding).
  const refusal = tokenValueRefusal(registry, property, tokenId);
  if (refusal != null) {
    const scalar = scalarOf(property);
    diagnostics.push(
      diagnose(
        Codes.FORBIDDEN_VALUE,
        'category-strict',
        () => ({
          message: `${tokenId} cannot be used on ${property}: its value${refusal.theme == null ? '' : ` in theme ${refusal.theme}`}${refusal.condition == null ? '' : ` under ${refusal.condition}`} ${refusal.cause === 'component-count' ? `has ${refusal.count} components` : refusal.reason === 'non-finite' ? 'is not finite' : `is not a ${property} value (${refusal.cause})`}.`,
          source: where,
          valueKeys,
          context: {
            property,
            tokenId,
            systemId,
            category: entry.category,
            reason: refusal.reason,
            theme: refusal.theme,
            ...(refusal.component === undefined
              ? {}
              : { component: refusal.component }),
            ...(refusal.cause === undefined ? {} : { cause: refusal.cause }),
            constraint: {
              count: [...scalar.count],
              constraints: scalar.constraints.map(describeConstraint),
            },
            candidates: admittedTokens(
              registry,
              property,
              categories,
              allowPrivateTokens,
            ),
            conditionPath,
          },
        }),
        tokenId,
        { reason: refusal.reason },
      ),
    );
    return null;
  }
  onToken?.(tokenId);
  return varsByToken[tokenId];
}

// CE-02.2 S1 on condition-block keys, the one compile-path entry of the
// safety predicate: memoised per key string per registry, so each distinct
// key is tokenized once per design-system revision.
const conditionKeySafety = new WeakMap();
function inspectRawCondition(registry, key) {
  let byKey = conditionKeySafety.get(registry);
  if (byKey == null) {
    byKey = new Map();
    conditionKeySafety.set(registry, byKey);
  }
  if (!byKey.has(key)) byKey.set(key, parseCondition(key));
  return byKey.get(key);
}

function setOwnStyleValue(target, key, value) {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

// Definition producers use the same decisions without constructing the
// consumer diagnostic's author strings or vocabulary lists.
function policyDiagnostic(code, rule, details, _tokenId, _definitionFacts) {
  return diagnostic({ code, rule, phase: 'policy', ...details() });
}

/**
 * Compiles PandamStyle declaration namespaces.
 * signature : compileStyles({ registry, varsByToken, namespaces, role, source, options })
 * Returns { compiled, injected, classPaths, mixedWidths } or throws PmsError.
 * `mixedWidths` holds `{ property, pair, source }`, once for each pair of
 * conditions of one property whose widths are in `px` and in `rem` or `em`.
 * `source()` finds the place.
 */
export function compileStyles({
  registry,
  varsByToken,
  namespaces,
  role = 'consumer',
  allowPrivateTokens = false,
  source = null,
  refKind = 'author',
  locate = null,
  onToken = null,
  onResource = null,
  onCondition = null,
  onNormalized = null,
  namedResource = false,
  resourceKind = null,
  removable = true,
  diagnose = policyDiagnostic,
  options = {},
  lower = lowerAtomicStyles,
}) {
  count('style_compilations');
  const diagnostics = [];
  const normalized = {};
  const mixedWidths = [];
  const findMixed = mixedWidthFinder(registry.conditions);
  const systemId = registry.systemId;
  // The `@keyframes` rules that the namespaces name, by name (CE-08.1).
  const keyframes = new Map();
  const onKeyframes =
    registry.resourceGraph == null
      ? null
      : ({ cssName, rule }) => keyframes.set(cssName, rule);
  const engineOptions = {
    ...normalizeEngineOptions(options),
    __pmsCount: perfCollector() === null ? null : count,
  };
  const policyStart = process.hrtime.bigint();

  for (const nsName of Object.keys(namespaces)) {
    const ns = namespaces[nsName];
    const outNs = {};
    /** property -> its conditional arms */
    const armsOf = new Map();
    const sourceAt = (path, names, atKey = false, atValue = false) =>
      locate?.(
        nsName,
        path[0],
        path.length === 2 && !path[0].startsWith('_')
          ? (names[0] ?? null)
          : null,
        atValue || path.length > 1 ? path.slice(1) : null,
        atKey,
      ) ?? source;
    walkStyleConditions(
      registry,
      ns,
      refKind,
      (property, value, tree, path, conditionPath, blockKey, resourceSite) => {
        const lowered = checkDeclaration({
          styleResolution: options.styleResolution,
          property,
          value,
          role,
          allowPrivateTokens,
          registry,
          varsByToken,
          source,
          refKind: resourceSite == null ? refKind : 'author',
          systemId,
          locate: (child) =>
            sourceAt(
              resourceSite == null
                ? child == null
                  ? path
                  : [...path, ...child]
                : [...resourceSite, '1'],
              conditionPath,
              false,
              child != null,
            ),
          namespace: nsName,
          blockKey,
          entryKey: blockKey == null ? path[1] : null,
          valueKeys: [nsName, ...path],
          conditionPath,
          diagnose,
          diagnostics,
          onToken,
          onResource,
          onKeyframes,
          // A declaration set may hold a structure inline: the definition
          // checked it, so its use has the same verdict.
          namedResource: namedResource || resourceSite != null,
          resourceKind,
          removable,
        });
        if (lowered === null && blockKey == null) return;
        let destination = outNs;
        // All keys on this path come from resolved immutable registry trees.
        for (const { css } of tree.children) {
          if (!Object.hasOwn(destination, css))
            setOwnStyleValue(destination, css, {});
          destination = destination[css];
        }
        // A second value of a property, which a `$use` or a block brings: it is
        // where it is written, not where the first one was. The order says
        // nothing in the default resolution.
        if (
          lowered === null ||
          (engineOptions.styleResolution !== 'property-specificity' &&
            Object.hasOwn(destination, property))
        )
          delete destination[property];
        if (lowered !== null)
          setOwnStyleValue(
            destination,
            property,
            lowered === REMOVED ? null : lowered,
          );
        if (
          findMixed != null &&
          tree !== EMPTY_CONDITION &&
          // A refused value gives no style, a removal no rule.
          lowered !== null &&
          lowered !== REMOVED
        ) {
          if (!armsOf.has(property)) armsOf.set(property, []);
          armsOf.get(property).push({
            tree,
            names: conditionPath,
            source: () => sourceAt(path, conditionPath),
          });
        }
      },
      (reason, name, path, conditionPath, property) => {
        if (reason === 'namespace') {
          diagnostics.push(
            diagnose(Codes.NON_STATIC_VALUE, 'static-resolution', () => ({
              message: `The style namespace "${nsName}" must be an object of declarations.`,
              source: locate?.(nsName, null, null, null, false) ?? source,
              context: { namespace: nsName, problem: 'argument-type' },
            })),
          );
          return;
        }
        const where = sourceAt(path, conditionPath, true);
        const context = {
          namespace: nsName,
          ...(property == null ? {} : { property }),
          condition: name,
          conditionPath,
        };
        if (reason === 'raw') {
          const parsed = inspectRawCondition(registry, name);
          if (parsed.unsafe != null) {
            const { reason: unsafe, offset, function: fn } = parsed.unsafe;
            diagnostics.push(
              diagnose(
                Codes.UNKNOWN_CONDITION,
                `value-safety.${unsafe}`,
                () => ({
                  message: `The condition key ${JSON.stringify(name)} is not safe CSS (${unsafe}${fn == null ? '' : `: ${fn}`}).`,
                  source: where,
                  context: {
                    ...context,
                    key: name,
                    reason: unsafe,
                    offset,
                    ...(fn == null ? {} : { function: fn }),
                  },
                }),
                undefined,
                { reason: unsafe, offset },
              ),
            );
            return;
          }
          const equivalent = equivalentConditions(registry.conditions, parsed);
          const hint =
            equivalent.length === 0
              ? 'Use a declared condition or request one with extend.request.'
              : `Use ${equivalent.map((entry) => (property == null ? `_${entry}` : entry)).join(' or ')}.`;
          const replacement =
            equivalent[0] == null
              ? undefined
              : property == null
                ? `_${equivalent[0]}`
                : equivalent[0];
          diagnostics.push(
            diagnose(
              Codes.UNKNOWN_CONDITION,
              'conditions.raw-key',
              () => ({
                message: `Raw condition key ${JSON.stringify(name)} is not allowed. ${hint}`,
                source: where,
                context: { ...context, key: name, admitted: equivalent },
              }),
              undefined,
              { replacement },
            ),
          );
          return;
        }
        const unknown = reason === 'unknown';
        diagnostics.push(
          diagnose(
            Codes.UNKNOWN_CONDITION,
            unknown ? 'conditions.named-only' : 'conditions.intersection',
            () => ({
              message: unknown
                ? `Unknown condition "${name}".`
                : `Invalid condition path (${reason}). ${conditionHint(reason)}`.trim(),
              source: where,
              context: {
                ...context,
                ...(unknown
                  ? {
                      admitted:
                        registry.vocabularyDomains?.conditionNames ??
                        Object.keys(registry.conditions),
                    }
                  : { reason }),
              },
            }),
            undefined,
            unknown ? undefined : { reason },
          ),
        );
      },
      (value, path, names) =>
        resourceUse(
          {
            registry,
            role,
            allowPrivateTokens,
            onResource,
            diagnose,
            diagnostics,
            source,
            locate: (child) =>
              sourceAt([...path, ...child], names, false, true),
          },
          value,
          DECLARATION_SET_KEY,
          [],
        )?.body,
      onCondition,
    );
    setOwnStyleValue(normalized, nsName, outNs);
    for (const [property, arms] of armsOf)
      for (const pair of findMixed(arms))
        mixedWidths.push({ property, pair, source: pair.arms[1].source });
  }

  if (diagnostics.length > 0) {
    throw new PmsError(diagnostics);
  }
  onNormalized?.(normalized);

  // Atomic lowering is timed separately, so the policy figure EXCLUDES it.
  // Two nested numbers that are added by a reader is one number reported wrong;
  // the two phases are disjoint here, which makes the split exact rather than
  // an estimate.
  const lowerStart = process.hrtime.bigint();
  const [compiled, injected, classPaths] = lower(normalized, engineOptions);
  const lowerNs = Number(process.hrtime.bigint() - lowerStart);
  const collector = perfCollector();
  if (collector != null) {
    collector.addDuration('atomic_lower_ms', lowerNs);
    collector.addDuration(
      'policy_ms',
      Number(process.hrtime.bigint() - policyStart) - lowerNs,
    );
  }
  return {
    compiled,
    injected:
      keyframes.size === 0 ? injected : withKeyframes(injected, keyframes),
    classPaths,
    mixedWidths,
  };
}

/**
 * The rules with the `@keyframes` that one of them names. A name travels with
 * its rule: whoever publishes the class publishes the animation, and nobody
 * else does. A name that a later declaration replaced is in no rule.
 */
function withKeyframes(injected, keyframes) {
  const rules = Object.values(injected);
  const used = [...keyframes].filter(([name]) =>
    rules.some(({ ltr }) => ltr.includes(name)),
  );
  return { ...injected, ...Object.fromEntries(used) };
}

/**
 * The declarations of one frame in the order in which the classes of a style
 * apply, since a frame has no classes and its last declaration wins. The style
 * resolution decides, as for a style, what a later declaration removes and
 * which longhands a shorthand becomes.
 */
export function frameDeclarations(frame, options) {
  return flattenNamespace(frame, normalizeEngineOptions(options))
    .filter(([, rule]) => rule.value != null)
    .map(([, { property, value }]) => {
      const css = dashify(property);
      return { property, value, css, priority: getPriority(css) };
    })
    .sort((a, b) => a.priority - b.priority || compareText(a.css, b.css))
    .map(({ property, value }) => [property, value]);
}

/**
 * The name and the rule of `[offset, declarations]` frames. The name is a
 * digest of the emitted frames: equal animations share one rule, and the name
 * says nothing of the resource.
 */
export function lowerKeyframes(frames, options) {
  const engineOptions = normalizeEngineOptions(options);
  const framesCss = [...frames]
    .sort(([a], [b]) => a - b)
    .map(([offset, declarations]) => {
      const body = declarations
        .map(([key, value]) =>
          generateLtr(
            [dashify(key), transformValue(key, value, engineOptions)],
            engineOptions,
          ).join(':'),
        )
        .join(';');
      return `${offset}%{${body}}`;
    })
    .join('');
  const digest = createHash('sha256').update(framesCss).digest('hex');
  const cssName = `pms-kf-${digest.slice(0, 20)}`;
  return {
    cssName,
    rule: {
      ltr: `@keyframes ${cssName}{${framesCss}}`,
      rtl: null,
      priority: 0,
    },
  };
}

/** Collects injectable rules in the order of the stylesheet -> CSS text. */
export function renderCss(injectedByKey) {
  return Object.entries(injectedByKey)
    .map(([key, rule]) => [key, rule, rule.priority ?? 0])
    .sort(createRuleComparator())
    .map(([, { ltr }]) => applyTransforms(ltr))
    .join('\n');
}
