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

import {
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
import { tokenPathOf } from '../../design-system/tokens/ref';
import { compositeAliasOf } from '../../design-system/policy/descriptors';
import { tupleComponentIndex } from '../../design-system/policy/composite-forms';
import { CompositeValue } from '../atomic/preprocess-rules/CompositeValue';
import {
  admittedValues,
  effectivePropertiesOf,
  isPrototypeName,
  literalAllowed,
  propertyDomainsOf,
  propertyRow,
  refusalReason,
  describeConstraint,
} from '../../design-system/policy/domains';
import {
  scalarOf,
  tokenValueRefusal,
} from '../../design-system/policy/numeric-facts';
import { unsafeValueClass } from '../../design-system/policy/value-safety';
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
    baseValues[varKeyOf(tokenId)] = registry.resolvedValues[tokenId];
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
      overrides[varKeyOf(tokenId)] = registry.themes[themeName][tokenId];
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

const BASE_CONDITION = 'default';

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

/** A registered condition name: an own key of the registry's conditions. */
function hasCondition(registry, name) {
  return typeof name === 'string' && Object.hasOwn(registry.conditions, name);
}

function isBaseCondition(name) {
  return name === 'base' || name === BASE_CONDITION;
}

function conditionMapKeys(value, refKind) {
  return value !== null &&
    typeof value === 'object' &&
    tokenPathOf(value, refKind) == null &&
    !Array.isArray(value)
    ? Object.keys(value)
    : [];
}

function conditionBlockKind(key, value) {
  if (key.startsWith('_') && value !== null && typeof value === 'object') {
    return 'named';
  }
  if (key.startsWith(':') || key.startsWith('@') || key.startsWith('[')) {
    return 'literal';
  }
  return null;
}

// A substitution must preserve other declarations that lower to the same
// condition definition and property in this namespace.
export function occupiedStyleConditions(registry, styles, properties, refKind) {
  const occupied = new Set();
  for (const [key, value] of Object.entries(styles)) {
    const blockKind = conditionBlockKind(key, value);
    if (blockKind == null) {
      if (!properties.has(key)) continue;
      for (const name of conditionMapKeys(value, refKind)) {
        if (!isBaseCondition(name) && hasCondition(registry, name)) {
          occupied.add(registry.conditions[name].definition);
        }
      }
      continue;
    }

    const name = key.slice(1);
    if (blockKind === 'named' && !hasCondition(registry, name)) continue;
    if (
      value != null &&
      Object.keys(value).some((prop) => properties.has(prop))
    ) {
      occupied.add(
        blockKind === 'literal' ? key : registry.conditions[name].definition,
      );
    }
  }
  return occupied;
}

/**
 * Normalizes a declaration value into { condition, tokenRef|literal } entries.
 * Property-oriented public form ({ base, <cond> }) normalized into blocks (D-05).
 */
function expandValue(
  property,
  value,
  registry,
  source,
  namespace,
  refKind,
  diagnose,
  diagnostics,
) {
  const keys = conditionMapKeys(value, refKind);
  // Keep raw values, including objects with no statically named keys. An
  // empty condition map would silently drop the declaration.
  if (keys.length === 0) return [[null, value, null]];
  const entries = [];
  for (const name of keys) {
    const base = isBaseCondition(name);
    if (!base && !hasCondition(registry, name)) {
      diagnostics.push(
        diagnose(Codes.UNKNOWN_CONDITION, 'conditions.named-only', () => ({
          message: `Unknown condition "${name}" on ${property}.`,
          source,
          context: {
            namespace,
            property,
            condition: name,
            conditionPath: [name],
            admitted:
              registry.vocabularyDomains?.conditionNames ??
              Object.keys(registry.conditions),
          },
        })),
      );
      continue;
    }
    entries.push([base ? null : name, value[name], name]);
  }
  return entries;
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
 * profile), a recognized name, or an unrecognized one (prototype keys
 * included).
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

function unsupportedProperty(property, properties, row, where, diagnose) {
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
  const recognized = row == null ? recognizedProperty(property) : null;
  if (row == null && recognized == null && VENDOR_KEY.test(property)) {
    const standard = propertyRow(properties, unprefixedKey(property));
    return diagnose(
      Codes.UNSUPPORTED_PROPERTY,
      'supported-properties.vendor-extension',
      () => ({
        message: `The vendor extension ${property} is not a supported property.`,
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
  const disposition =
    row != null
      ? 'scoped-platform-extension'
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
      context.css = row?.css ?? recognized.css;
      context.disposition = disposition;
      if (recognized?.replacement != null) {
        context.replacement = recognized.replacement;
      }
      if (rule === 'supported-properties.platform-extension') {
        context.platform = row?.platform ?? null;
      }
    }
    return {
      message: `Property not covered by the profile: ${property}.`,
      source: where,
      context,
    };
  });
}

/** Keys of a refused value in the evaluated namespaces, outermost first. */
function valueKeysOf(...keys) {
  return keys.filter((key) => key != null);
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
  // The common scalar path stays on the existing validator.
  if (!Array.isArray(value) && value !== 'none') return checkValue(input);
  const row = propertyRow(effectivePropertiesOf(registry), property);
  const form = row?.composite;
  if (form == null) return checkValue(input);
  const preset = value === 'none' && Object.hasOwn(form.preset ?? {}, value);
  if (!Array.isArray(value) && !preset) return checkValue(input);
  if (preset && row.domain != null && row.origin !== 'default') {
    return checkValue(input);
  }

  const message = compositeModeMessage(input.styleResolution);
  if (message != null) {
    const facts = { property, styleResolution: input.styleResolution };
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

  const start = diagnostics.length;
  const path = valueKeysOf(namespace, blockKey, property, entryKey);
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
    const lowered = checkValue({
      ...input,
      property: key,
      value: component,
      valueKeys: [...path, ...child],
      locate: () => locate?.(child),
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
      if (!Object.hasOwn(form.fields, key))
        fail(['0', key], `unknown component ${key}`);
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
  namespace,
  blockKey = null,
  entryKey = null,
  valueKeys = valueKeysOf(namespace, blockKey, property, entryKey),
}) {
  // Provenance: the location of the declaration inside the page, when known.
  const where = locate?.() ?? source;
  const properties = effectivePropertiesOf(registry);
  const row = propertyRow(properties, property);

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
  if (row == null || row.domain == null) {
    diagnostics.push(
      unsupportedProperty(property, properties, row, where, diagnose),
    );
    return null;
  }

  const domain = row.domain;
  // The rule names the shape of the domain, as Alpha 1 did: `category-strict`
  // for a token-only domain, `structural-domain` for literal values,
  // `property-domain` for a domain that mixes both.
  const tokenOnly = domain.tokens.length > 0 && domain.values.length === 0;
  const literalOnly = domain.tokens.length === 0;
  const valueRule = tokenOnly
    ? 'category-strict'
    : literalOnly
      ? 'structural-domain'
      : 'property-domain';
  const categories = domain.tokens;
  const category = categories.length === 1 ? categories[0] : null;

  // The `compiler` mode accepts ONLY compiler-stamped TokenRefs: a page object
  // imitating the internal shape is not proof.
  const tokenId = tokenPathOf(value, refKind);
  if (tokenId == null || literalOnly) {
    if (tokenId == null && literalAllowed(domain, value)) return value;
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
    if (literalOnly) {
      diagnostics.push(
        diagnose(
          Codes.FORBIDDEN_VALUE,
          valueRule,
          () => ({
            message: `${JSON.stringify(value)} is not a value that ${property} takes.`,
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
        valueRule,
        () => ({
          message: tokenOnly
            ? `${JSON.stringify(value)} is not allowed for ${property}. It takes a token of ${category ?? categories.join(' or ')}.`
            : `${JSON.stringify(value)} is not allowed for ${property}.`,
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
          message: `${tokenId} cannot be used on ${property}: its ${refusal.theme == null ? 'value' : `value in theme ${refusal.theme}`} ${refusal.cause === 'component-count' ? `has ${refusal.count} components` : refusal.reason === 'non-finite' ? 'is not finite' : `is not a ${property} value (${refusal.cause})`}.`,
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
function unsafeConditionKey(registry, key) {
  let byKey = conditionKeySafety.get(registry);
  if (byKey == null) {
    byKey = new Map();
    conditionKeySafety.set(registry, byKey);
  }
  if (!byKey.has(key)) byKey.set(key, unsafeValueClass(key, 'condition'));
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
 * Returns { compiled, injected, classPaths } or throws PmsError.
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
  diagnose = policyDiagnostic,
  options = {},
}) {
  count('style_compilations');
  const diagnostics = [];
  const normalized = {};
  const systemId = registry.systemId;
  const policyStart = process.hrtime.bigint();

  for (const nsName of Object.keys(namespaces)) {
    const ns = namespaces[nsName];
    const outNs = {};
    for (const key of Object.keys(ns)) {
      const value = ns[key];
      // An Object.prototype name is never a property nor a condition block:
      // refused here, before the `_condition` and `:`/`@`/`[` dispatch.
      if (isPrototypeName(key)) {
        diagnostics.push(
          unsupportedProperty(
            key,
            effectivePropertiesOf(registry),
            null,
            locate?.(nsName, key, null) ?? source,
            diagnose,
          ),
        );
        continue;
      }
      // Author syntax `_hover` (carried over from Panda): named condition resolved
      // to its canonical definition before lowering.
      const blockKind = conditionBlockKind(key, value);
      if (blockKind === 'named') {
        const condName = key.slice(1);
        const condDef = hasCondition(registry, condName)
          ? registry.conditions[condName].definition
          : null;
        if (condDef == null) {
          diagnostics.push(
            diagnose(Codes.UNKNOWN_CONDITION, 'conditions.named-only', () => ({
              message: `Unknown condition "${condName}" (block ${key}).`,
              source: locate?.(nsName, key, null) ?? source,
              context: {
                namespace: nsName,
                condition: condName,
                conditionPath: [condName],
                admitted:
                  registry.vocabularyDomains?.conditionNames ??
                  Object.keys(registry.conditions),
              },
            })),
          );
          continue;
        }
        if (!Object.prototype.hasOwnProperty.call(outNs, condDef)) {
          setOwnStyleValue(outNs, condDef, {});
        }
        const conditionStyles = outNs[condDef];
        for (const prop of Object.keys(value)) {
          const lowered = checkDeclaration({
            styleResolution: options.styleResolution,
            property: prop,
            value: value[prop],
            role,
            allowPrivateTokens,
            registry,
            varsByToken,
            source,
            refKind,
            systemId,
            locate:
              locate &&
              ((child) =>
                locate(
                  nsName,
                  key,
                  null,
                  child == null ? null : [prop, ...child],
                )),
            namespace: nsName,
            blockKey: key,
            conditionPath: [condName],
            diagnose,
            diagnostics,
            onToken,
          });
          if (lowered === null) {
            delete conditionStyles[prop];
          } else {
            setOwnStyleValue(conditionStyles, prop, lowered);
          }
        }
        continue;
      }
      if (blockKind === 'literal') {
        // The literal key reaches the emitted selector verbatim.
        const unsafe = unsafeConditionKey(registry, key);
        if (unsafe != null) {
          diagnostics.push(
            diagnose(
              Codes.UNKNOWN_CONDITION,
              `value-safety.${unsafe.reason}`,
              () => ({
                message: `The condition block ${JSON.stringify(key)} is not safe CSS (${unsafe.reason}${unsafe.function === undefined ? '' : `: ${unsafe.function}`}).`,
                source: locate?.(nsName, key, null) ?? source,
                context: {
                  key,
                  reason: unsafe.reason,
                  offset: unsafe.offset,
                  ...(unsafe.function === undefined
                    ? {}
                    : { function: unsafe.function }),
                  conditionPath: [key],
                },
              }),
              undefined,
              { reason: unsafe.reason, offset: unsafe.offset },
            ),
          );
          continue;
        }
        for (const prop of Object.keys(value)) {
          const lowered = checkDeclaration({
            styleResolution: options.styleResolution,
            property: prop,
            value: value[prop],
            role,
            allowPrivateTokens,
            registry,
            varsByToken,
            source,
            refKind,
            systemId,
            locate:
              locate &&
              ((child) =>
                locate(
                  nsName,
                  key,
                  null,
                  child == null ? null : [prop, ...child],
                )),
            namespace: nsName,
            blockKey: key,
            conditionPath: [key],
            diagnose,
            diagnostics,
            onToken,
          });
          if (lowered !== null) {
            if (!Object.prototype.hasOwnProperty.call(outNs, key)) {
              setOwnStyleValue(outNs, key, {});
            }
            setOwnStyleValue(outNs[key], prop, lowered);
          }
        }
        continue;
      }
      for (const [condName, inner, entryKey] of expandValue(
        key,
        value,
        registry,
        source,
        nsName,
        refKind,
        diagnose,
        diagnostics,
      )) {
        const condDef =
          condName == null || !hasCondition(registry, condName)
            ? null
            : registry.conditions[condName].definition;
        const lowered = checkDeclaration({
          styleResolution: options.styleResolution,
          property: key,
          value: inner,
          role,
          allowPrivateTokens,
          registry,
          varsByToken,
          source,
          refKind,
          systemId,
          locate:
            locate &&
            ((child) =>
              locate(
                nsName,
                key,
                condName,
                child == null ? null : valueKeysOf(entryKey, ...child),
              )),
          namespace: nsName,
          entryKey,
          conditionPath: condName == null ? [] : [condName],
          diagnose,
          diagnostics,
          onToken,
        });
        if (lowered === null) continue;
        if (condDef == null) {
          setOwnStyleValue(outNs, key, lowered);
        } else {
          if (!Object.prototype.hasOwnProperty.call(outNs, condDef)) {
            setOwnStyleValue(outNs, condDef, {});
          }
          setOwnStyleValue(outNs[condDef], key, lowered);
        }
      }
    }
    setOwnStyleValue(normalized, nsName, outNs);
  }

  if (diagnostics.length > 0) {
    throw new PmsError(diagnostics);
  }

  const engineOptions = {
    ...normalizeEngineOptions(options),
    __pmsCount: perfCollector() === null ? null : count,
  };
  // Atomic lowering is timed separately, so the policy figure EXCLUDES it.
  // Two nested numbers that are added by a reader is one number reported wrong;
  // the two phases are disjoint here, which makes the split exact rather than
  // an estimate.
  const lowerStart = process.hrtime.bigint();
  const [compiled, injected, classPaths] = lowerAtomicStyles(
    normalized,
    engineOptions,
  );
  const lowerNs = Number(process.hrtime.bigint() - lowerStart);
  const collector = perfCollector();
  if (collector != null) {
    collector.addDuration('atomic_lower_ms', lowerNs);
    collector.addDuration(
      'policy_ms',
      Number(process.hrtime.bigint() - policyStart) - lowerNs,
    );
  }
  return { compiled, injected, classPaths };
}

/** Collects and sorts injectable rules by priority -> CSS text. */
export function renderCss(injectedByKey) {
  const entries = Object.entries(injectedByKey).map(([key, s]) => ({
    key,
    ltr: s.ltr,
    priority: s.priority ?? 0,
  }));
  entries.sort((a, b) => a.priority - b.priority);
  return entries.map((e) => applyTransforms(e.ltr)).join('\n');
}
