/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - numeric facts of token values (CE-02.2 §3.5).
 *
 * A token admitted by its category can still carry a number its property
 * cannot take: a `-4px` spacing token is a valid margin and an invalid
 * padding. At registry build, each base value and each theme's resolved value
 * is tokenized once (CSS Syntax 3, `@csstools/css-tokenizer`) into its numeric
 * facts: null when an untyped value is not a whitespace-separated list of
 * numeric tokens, else the list of `{ value, unit }` components with the
 * decoded number, so magnitude, bounds and precision are checkable. A single
 * `nan`/`infinity`/`-infinity` identifier is the non-finite fact. CE-03.1 values
 * that need category grammar carry shape facts in the same memo. Their extra
 * cache key is the resolved category.
 *
 * At use, every component, in the base and in every theme, must satisfy the
 * row's `scalar` (policy/descriptors.js): its component count, units, bounds,
 * 4 fraction digits and |v| <= 1e6. The facts are derived data: a WeakMap
 * keyed by the registry, never stored in the registry, the snapshot or a
 * digest (their input values are already in the registry digest payload).
 */

import { tokenize } from '@csstools/css-tokenizer';
import { descriptorKeys, descriptorOf } from './descriptors';
import { CSS_WIDE_KEYWORDS } from './domains';
import { numericConstraint } from './grammar';
import {
  checkNumericLiteral,
  componentReason,
  isCanonicalSpelling,
} from './literals';
import { SCALAR_TOKEN_CATEGORIES } from './scalar-token-bindings';
import {
  MATH_FUNCTIONS,
  scalarShapeFacts,
  isSingleColor,
} from './scalar-token-grammar';
import { count } from '../../observability/metrics';
import { branchesOf, branchLabel } from '../tokens/branches';

/** The fact of a single non-finite identifier (`NaN`, `Infinity`). */
export const NON_FINITE = Object.freeze({ nonFinite: true });
const NON_FINITE_NAMES = new Set(['nan', 'infinity', '-infinity']);
const TYPED_CATEGORIES = new Set([...SCALAR_TOKEN_CATEGORIES, 'shadows']);
const RESOURCE_COLOR = Symbol('resourceColor');

/** The numeric facts of one value text, or null (an unchecked shape). */
export function numericFactsOfValue(text, tokens = null) {
  if (typeof text !== 'string') return null;
  const components = [];
  let nonFinite = false;
  for (const token of tokens ?? tokenize({ css: text })) {
    const [type, , , , data] = token;
    if (type === 'whitespace-token' || type === 'EOF-token') continue;
    if (type === 'number-token') {
      components.push(Object.freeze({ value: data.value, unit: null }));
    } else if (type === 'percentage-token') {
      components.push(Object.freeze({ value: data.value, unit: '%' }));
    } else if (type === 'dimension-token') {
      components.push(
        Object.freeze({ value: data.value, unit: data.unit.toLowerCase() }),
      );
    } else if (
      type === 'ident-token' &&
      NON_FINITE_NAMES.has(String(data.value).toLowerCase())
    ) {
      nonFinite = true;
      components.push(null);
    } else {
      return null;
    }
  }
  if (components.length === 0) return null;
  if (nonFinite) return components.length === 1 ? NON_FINITE : null;
  return Object.freeze(components);
}

// registry -> where its token facts come from and the facts derived so far.
const factsByRegistry = new WeakMap();

/**
 * Records where a registry's numeric facts come from; a token's facts,
 * a frozen list of `{ theme, facts }` (`theme` null for the base value; only
 * the values with facts), are derived on its first use (numericFactsOf), so
 * a rebuild derives them only for the tokens whose use sites are checked
 * again. Called by buildRegistry with `inspect`, its S1 inspector
 * (policy/value-safety.js `authorTextInspector`), whose tokens the facts
 * reuse: a token value is tokenized once, at registry build; without it a
 * text is tokenized here. With `holder` (`{ facts, entries }`, kept by the
 * caller across builds), the facts of a text the previous build derived are
 * reused, and so is a token's entry list when its themes and facts are the
 * same, which keeps the token's use-site verdicts (tokenValueRefusal); the
 * new maps keep only this build's texts and tokens. Facts are frozen and a
 * pure function of the text.
 */
export function recordNumericFacts(registry, inspect = null, holder = null) {
  const record = {
    inspect,
    previousFacts: holder?.facts ?? null,
    previousTypedFacts: holder?.typedFacts ?? null,
    previousEntries: holder?.entries ?? null,
    facts: new Map(),
    typedFacts: new Map(),
    entries: new Map(),
    themeNames: Object.keys(registry.themes ?? {}).sort(),
  };
  if (holder != null) {
    holder.facts = record.facts;
    holder.typedFacts = record.typedFacts;
    holder.entries = record.entries;
  }
  factsByRegistry.set(registry, record);
  return record;
}

/** A metadata-only refresh keeps the same token and theme values. */
export function reuseNumericFacts(registry, previous) {
  const record = factsByRegistry.get(previous);
  if (record != null) factsByRegistry.set(registry, record);
}

function factsOfText(record, text) {
  if (typeof text !== 'string') return numericFactsOfValue(text);
  let facts = record.facts.get(text);
  if (facts !== undefined) return facts;
  facts = record.previousFacts?.get(text);
  if (facts === undefined) {
    const inspected = record.inspect?.(text, 'value') ?? null;
    facts = numericFactsOfValue(
      text,
      inspected?.unsafe == null ? (inspected?.tokens ?? null) : null,
    );
  }
  record.facts.set(text, facts);
  return facts;
}

const LENGTH_TOKENS = new Set([
  'number-token',
  'percentage-token',
  'dimension-token',
]);

/**
 * The facts of a `spacing` value that is not a list of numbers (CE-04.1):
 * `{ identifiers, count, foreign }` over its top-level components, identifiers
 * in lowercase; the content of a math function stays unchecked. `foreign` marks a component no layout row takes: a hash, a
 * string, a list separator or a function that gives no length. Null when the
 * value is one math function, which stays unchecked.
 */
function identifierFacts(tokens) {
  const identifiers = [];
  let count = 0;
  let depth = 0;
  let foreign = false;
  for (const [type, , , , data] of tokens) {
    if (type === 'function-token' || type === '(-token') {
      if (depth === 0) {
        count++;
        foreign ||= !MATH_FUNCTIONS.has(String(data?.value).toLowerCase());
      }
      depth++;
    } else if (type === ')-token') {
      depth--;
    } else if (
      depth > 0 ||
      type === 'whitespace-token' ||
      type === 'EOF-token'
    ) {
      continue;
    } else {
      count++;
      if (type === 'ident-token') {
        identifiers.push(String(data.value).toLowerCase());
      } else if (!LENGTH_TOKENS.has(type)) {
        foreign = true;
      }
    }
  }
  if (identifiers.length === 0 && !foreign && count < 2) return null;
  return Object.freeze({
    identifiers: Object.freeze(identifiers),
    count,
    foreign,
  });
}

function factsForCategory(record, text, category) {
  // A `spacing` token is shared by rows that take different keywords, so what
  // is not a number in it is a fact too. A numeric value takes the same path as
  // before.
  const identified = category === 'spacing' && typeof text === 'string';
  if (!TYPED_CATEGORIES.has(category)) {
    const numeric = factsOfText(record, text);
    if (numeric !== null || !identified) return numeric;
  }
  let factsByText = record.typedFacts.get(category);
  if (factsByText == null) {
    factsByText = new Map();
    record.typedFacts.set(category, factsByText);
  }
  let facts = factsByText.get(text);
  if (facts !== undefined) return facts;
  facts = record.previousTypedFacts?.get(category)?.get(text);
  if (facts === undefined) {
    const inspected = record.inspect?.(text, 'value');
    const tokens =
      inspected?.tokens ??
      (typeof text === 'string' ? tokenize({ css: text }) : []);
    const numeric = numericFactsOfValue(text, tokens);
    facts = identified
      ? identifierFacts(tokens)
      : numeric === NON_FINITE
        ? numeric
        : Object.freeze(scalarShapeFacts(category, tokens, numeric));
  }
  factsByText.set(text, facts);
  return facts;
}

const testsByCategory = new Map();

/**
 * `(category, text) -> css property | null` for the members of a fallback list
 * (CE-07.3): the first property of the catalog that takes the category and
 * whose scalar takes this value, so an `@supports` that declares the value on
 * it tests the value alone. The catalog decides, whatever a project approves.
 */
export function fallbackTestFinder(inspect) {
  const record = {
    inspect,
    facts: new Map(),
    typedFacts: new Map(),
  };
  return (category, text) => {
    // A font stack is one value and already an ordered list.
    if (category === 'fontFamilies') return null;
    let rows = testsByCategory.get(category);
    if (rows === undefined) {
      rows = descriptorKeys()
        .map(descriptorOf)
        .filter(({ standard }) => standard?.tokens.includes(category));
      testsByCategory.set(category, rows);
    }
    const words = text.trim().toLowerCase();
    if (CSS_WIDE_KEYWORDS.includes(words) || words === 'revert-layer')
      return null;
    if (category === 'colors' && !isSingleColor(text)) return null;
    const facts = factsForCategory(record, text, category);
    return (
      rows.find(
        ({ scalar }) =>
          scalar == null ||
          facts == null ||
          refusalOfFacts(scalar, { theme: null, facts }) == null,
      )?.css ?? null
    );
  };
}

const NO_FACTS = Object.freeze([]);

/** Use the typed text memo only when a layer consumes a color. */
export function resourceColorIsValid(registry, tokenId) {
  const record = factsByRegistry.get(registry) ?? recordNumericFacts(registry);
  let facts = record.typedFacts.get(RESOURCE_COLOR);
  if (facts == null) {
    facts = new Map();
    record.typedFacts.set(RESOURCE_COLOR, facts);
  }
  function valid(text) {
    let result = facts.get(text);
    if (result === undefined) {
      result =
        record.previousTypedFacts?.get(RESOURCE_COLOR)?.get(text) ??
        isSingleColor(text);
      facts.set(text, result);
    }
    return result;
  }
  return tokenValuesOf(registry, tokenId).every(({ text }) => valid(text));
}

/**
 * Every literal a token can take: `[{ theme, condition, text }]`, the base
 * first (`theme` null), then each theme, with one row per conditional branch
 * (`condition` null for the unconditional one).
 */
export function tokenValuesOf(registry, tokenId) {
  const record = factsByRegistry.get(registry) ?? recordNumericFacts(registry);
  const out = [];
  const add = (theme, value) => {
    if (typeof value !== 'object' || value === null) {
      out.push({ theme, condition: null, text: value });
      return;
    }
    for (const branch of branchesOf(value)) {
      const condition =
        branch.tree.children.length === 0 ? null : branchLabel(branch.tree);
      out.push({ theme, condition, text: branch.value });
    }
  };
  add(null, registry.resolvedValues?.[tokenId]);
  for (const theme of record.themeNames) {
    if (Object.hasOwn(registry.themes[theme], tokenId))
      add(theme, registry.themes[theme][tokenId]);
  }
  return out;
}

const constraintsByType = new Map();
function constraintOf(type) {
  let constraint = constraintsByType.get(type);
  if (constraint == null) {
    constraint = numericConstraint(type);
    constraintsByType.set(type, constraint);
  }
  return constraint;
}

/**
 * A numeric literal of a structured resource (CE-05.2), one of `types`:
 * `{ text }` in its canonical spelling, or `{ reason }`.
 */
export function resourceNumber(types, value) {
  const result = checkNumericLiteral(types.map(constraintOf), value);
  if (result == null) return { reason: 'number' };
  if (!result.ok) return { reason: result.reason };
  return isCanonicalSpelling(value, result.canonical)
    ? { text: String(result.canonical) }
    : { reason: 'non-canonical' };
}

/** The numeric facts of one token: `[{ theme, facts }]`, possibly empty. */
export function numericFactsOf(registry, tokenId) {
  // A registry built elsewhere: recorded now, without an inspector.
  const record = factsByRegistry.get(registry) ?? recordNumericFacts(registry);
  let kept = record.entries.get(tokenId);
  if (kept !== undefined) return kept;
  if (!Object.hasOwn(registry.tokens ?? {}, tokenId)) return NO_FACTS;
  const entries = [];
  const { category } = registry.tokens[tokenId];
  for (const { theme, condition, text } of tokenValuesOf(registry, tokenId)) {
    const facts = factsForCategory(record, text, category);
    if (facts != null)
      entries.push(
        condition == null ? { theme, facts } : { theme, condition, facts },
      );
  }
  const prior = record.previousEntries?.get(tokenId);
  if (entries.length === 0) {
    kept = NO_FACTS;
  } else if (
    prior != null &&
    prior.length === entries.length &&
    prior.every(
      (e, i) =>
        e.theme === entries[i].theme &&
        e.condition === entries[i].condition &&
        e.facts === entries[i].facts,
    )
  ) {
    kept = prior;
  } else {
    // Only the list that escapes needs freezing. A prior list is deep frozen.
    count('numeric_fact_entry_freezes', entries.length);
    for (const entry of entries) Object.freeze(entry);
    kept = Object.freeze(entries);
  }
  record.entries.set(tokenId, kept);
  return kept;
}

// A verdict is a pure function of the scalar and the token's frozen entry
// list: entries -> scalar -> verdict, shared by the registries that kept the
// same list.
const verdicts = new WeakMap();

function checkFacts(scalar, entries) {
  for (const entry of entries) {
    const refusal = refusalOfFacts(scalar, entry);
    if (refusal != null)
      return entry.condition == null
        ? refusal
        : { ...refusal, condition: entry.condition };
  }
  return null;
}

function refusalOfFacts(scalar, { theme, facts }) {
  if (facts === NON_FINITE) {
    return { reason: 'non-finite', theme, component: 0 };
  }
  if (facts.identifiers !== undefined) {
    const [min, max] = scalar.count;
    if (facts.count < min || facts.count > max) {
      return {
        reason: 'token-value-out-of-domain',
        theme,
        cause: 'component-count',
        count: facts.count,
      };
    }
    // The row's own keywords: its size keywords, or `identifiers`.
    const taken = scalar.identifiers ?? scalar.keywords;
    if (facts.foreign || facts.identifiers.some((id) => !taken?.includes(id))) {
      return {
        reason: 'token-value-out-of-domain',
        theme,
        cause: 'grammar',
      };
    }
    return null;
  }
  if (facts.shape === true) {
    const cause =
      facts.keyword != null && !scalar.keywords?.includes(facts.keyword)
        ? 'grammar'
        : (facts.cause ??
          facts.parts?.find((part) => scalar.without?.includes(part)));
    if (cause != null)
      return {
        reason:
          cause === 'non-finite' ? 'non-finite' : 'token-value-out-of-domain',
        theme,
        cause,
      };
    return null;
  }
  const [min, max] = scalar.count;
  if (facts.length < min || facts.length > max) {
    return {
      reason: 'token-value-out-of-domain',
      theme,
      cause: 'component-count',
      count: facts.length,
    };
  }
  for (let i = 0; i < facts.length; i++) {
    const cause = componentReason(scalar.constraints, facts[i]);
    if (cause != null) {
      return {
        reason:
          cause === 'non-finite' ? 'non-finite' : 'token-value-out-of-domain',
        theme,
        component: i,
        cause,
      };
    }
  }
  return null;
}

/**
 * Why a token's value cannot be used on a property (CE-02.2 §3.5), or null.
 * `{ reason, theme, condition?, component?, cause?, count? }`; `reason` is
 * `token-value-out-of-domain` or `non-finite`. Memoised per entry list and
 * scalar, so a rebuild that kept a token's entries reuses its verdicts.
 */
export function tokenValueRefusal(registry, property, tokenId) {
  const scalar = descriptorOf(property)?.scalar ?? null;
  if (scalar == null) return null;
  const entries = numericFactsOf(registry, tokenId);
  let byScalar = verdicts.get(entries);
  if (byScalar == null) {
    byScalar = new Map();
    verdicts.set(entries, byScalar);
  }
  if (byScalar.has(scalar)) return byScalar.get(scalar);
  const verdict = checkFacts(scalar, entries);
  byScalar.set(scalar, verdict);
  return verdict;
}

const sizeConstraints = new Map();

/**
 * One size of a structured resource (CE-05.4): `{ text }` for a canonical
 * literal of `grammar`, `{ tokenId }` for a `spacing` token that is one
 * non-negative length or percentage in the base and in every theme, or
 * `{ reason }`. The resource graph has already resolved the token and checked
 * its visibility.
 */
export function resourceSize(registry, value, tokenId, grammar) {
  if (tokenId != null) {
    if (registry.tokens[tokenId].category !== 'spacing') {
      return { reason: 'spacing-token-required' };
    }
    // The scalar of a padding, whatever the project approves for padding.
    return tokenValueRefusal(registry, 'paddingTop', tokenId) == null
      ? { tokenId }
      : { reason: 'token-size' };
  }
  let constraints = sizeConstraints.get(grammar);
  if (constraints == null) {
    constraints = grammar.split(' | ').map(numericConstraint);
    sizeConstraints.set(grammar, constraints);
  }
  const size = checkNumericLiteral(constraints, value);
  if (size?.ok !== true) return { reason: size?.reason ?? 'size-form' };
  return isCanonicalSpelling(value, size.canonical)
    ? { text: String(size.canonical) }
    : { reason: 'non-canonical' };
}

// CE-04.2: the sizes of a grid track, a length or percentage and a flex factor.
const TRACK_SIZES = ['<length-percentage [0,\u221E]>', '<flex [0,\u221E]>'].map(
  numericConstraint,
);

/**
 * One size of a grid resource (CE-04.2): `{ type, text }` for a literal,
 * `{ type, tokenId }` for a token that is one length or percentage in the base
 * and in every theme, or `{ reason }`. `type` is 'fixed' or 'flex'. The
 * resource graph has already resolved the token and checked its visibility.
 */
export function trackSize(registry, value, tokenId) {
  if (tokenId != null) {
    const { category } = registry.tokens[tokenId];
    if (category !== 'sizes' && category !== 'spacing') {
      return { reason: 'size-token-required' };
    }
    // The scalar of a padding: one nonnegative length or percentage, and no
    // keyword. It is the catalog's, whatever the project approves for padding.
    return tokenValueRefusal(registry, 'paddingTop', tokenId) == null
      ? { type: 'fixed', tokenId }
      : { reason: 'track-size' };
  }
  const size = checkNumericLiteral(TRACK_SIZES, value);
  if (size?.ok !== true) {
    return {
      reason:
        size?.reason ??
        (typeof value === 'object' ? 'track-form' : 'track-size'),
    };
  }
  if (!isCanonicalSpelling(value, size.canonical)) {
    return { reason: 'non-canonical' };
  }
  const text = String(size.canonical);
  return { type: text.endsWith('fr') ? 'flex' : 'fixed', text };
}

// properties table -> category -> the token's use contexts: one property per
// distinct scalar among the effective rows that admit the category, in key
// order.
const contextsByTable = new WeakMap();

export function useContextsOf(properties, category) {
  let byCategory = contextsByTable.get(properties);
  if (byCategory == null) {
    byCategory = new Map();
    contextsByTable.set(properties, byCategory);
  }
  let contexts = byCategory.get(category);
  if (contexts === undefined) {
    const seen = new Set();
    contexts = [];
    for (const key of Object.keys(properties.descriptors).sort()) {
      if (!properties.descriptors[key].domain?.tokens?.includes(category)) {
        continue;
      }
      const scalar = descriptorOf(key)?.scalar ?? null;
      if (scalar == null) continue;
      // `identifiers` is left out: it only judges identifier tokens, whose
      // identifiers are part of the use-verdict key itself.
      const shape = JSON.stringify([
        scalar.constraints,
        scalar.count,
        scalar.keywords,
      ]);
      if (seen.has(shape)) continue;
      seen.add(shape);
      contexts.push(key);
    }
    contexts = Object.freeze(contexts);
    byCategory.set(category, contexts);
  }
  return contexts;
}

// use contexts -> entries -> key, both held weakly: a kept entry list keeps
// its key, and a context list (owned by its property table) is released
// with the table, never retained by a permanent entry list (NO_FACTS).
const verdictKeys = new WeakMap();

/**
 * The use-site verdicts of a token (CE-02.2 §3.5), as a compact key: its
 * tokenValueRefusal result for each distinct scalar among the effective
 * properties (`properties`, the snapshot's table) that admit its category;
 * null when no such property has a scalar. Equal keys mean every use site
 * of the token has the same verdict and diagnostic; a Project Service
 * session keys a file's dependency on the token by it, so an edit that
 * changes no verdict revalidates nothing and one that does revalidates the
 * files using the token.
 */
export function tokenUseVerdicts(registry, tokenId, properties) {
  const token = registry.tokens?.[tokenId];
  if (token == null) return null;
  const contexts = useContextsOf(properties, token.category);
  if (contexts.length === 0) return null;
  const entries = numericFactsOf(registry, tokenId);
  let byEntries = verdictKeys.get(contexts);
  if (byEntries == null) {
    byEntries = new WeakMap();
    verdictKeys.set(contexts, byEntries);
  }
  let key = byEntries.get(entries);
  if (key === undefined) {
    const verdicts = contexts.map((property) =>
      tokenValueRefusal(registry, property, tokenId),
    );
    for (const { facts } of entries) {
      if (facts.identifiers !== undefined) verdicts.push(facts.identifiers);
    }
    key = JSON.stringify(verdicts);
    byEntries.set(entries, key);
  }
  return key;
}

/** The scalar of a property, for diagnostics: `{ constraints, count }`. */
export function scalarOf(property) {
  return descriptorOf(property)?.scalar ?? null;
}
