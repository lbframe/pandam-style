/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - effective property domains (CE-02.1, CE-02.2).
 *
 * `effectiveDomain` is the only function that computes the domain a design
 * system admits for a property. Every consumer (value acceptance, generated
 * types, the manifest, diagnostics, repair and target candidates) reads the
 * effective rows built here, never a descriptor's `standard` or `default`.
 *
 * A design system narrows or approves a property's domain through
 * `propertyDomains` (`normalizePropertyDomains`, run in `buildRegistry`): an
 * override may hold only members of the descriptor's `standard` domain, and it
 * is the WHOLE effective domain. Without overrides, every row is the
 * compiler-owned default and the table is one shared, frozen object.
 *
 * CE-02.2: every domain is finite (`values`, `tokens`, `resources`). An
 * author literal is in `standard` when it is a standard value, a keyword
 * branch of the descriptor grammar, a canonical numeric literal satisfying a
 * numeric branch (policy/literals.js), or one of the CSS-wide keywords
 * `inherit`, `initial`, `unset` and `revert`. Anything else is refused with
 * the rule of its class; nothing is rewritten silently.
 */

import {
  CATALOG_VERSION,
  ENFORCED_FIELDS,
  catalogDigest,
  descriptorKeys,
  descriptorOf,
  digestOfRows,
  grammarOf,
} from './descriptors';
import { count } from '../../observability/metrics';
import { clip, Codes, diagnostic } from '../../protocol/diagnostics';
import {
  createPatternIR,
  patternCatalogOf,
  patternEmissions,
} from '../patterns/compile';
import {
  eachValue,
  negatedToken,
  OPTIONAL_PATTERNS,
} from '../patterns/optional';
import { token, tokenPathOf } from '../tokens/ref';
import { isResourceReference, resourceHint } from './composite-forms';
import { unsafeValueClass } from './value-safety';
import { LAYOUT_READERS } from './layout-domains';
import { readGridLines, unresolvedGridNames } from './grid-domains';
import { SURFACE_ROWS } from './surface-domains';
import { readPosition } from './media-domains';
import { MOTION_READERS, READER_NOTES } from './motion-domains';
import { TYPOGRAPHY_READERS } from './typography-domains';
import { RESETS } from './global-domains';
import { numericConstraint } from './grammar';
import {
  CSS_ZERO,
  checkNumericLiteral,
  isCanonicalSpelling,
  readNumeric,
} from './literals';

export const PROPERTY_CATALOG_KIND = 'pandamstyle-property-catalog';
// 2 (CE-02.2): a domain has no `range` member any more.
export const PROPERTY_CATALOG_SCHEMA_VERSION = 2;

/** CSS-wide keywords an author may approve per property (CE-02.2). */
export const CSS_WIDE_KEYWORDS = Object.freeze([
  'inherit',
  'initial',
  'unset',
  'revert',
]);
// Its meaning depends on cascade layers (CE-07): never approvable here.
const CSS_WIDE_UNSUPPORTED = Object.freeze(['revert-layer']);

// CE-07.3: what no declaration can say, with the reason. The policy and
// `propertyDomains` give the same text.
export const IMPORTANT_NOTE =
  'No declaration can be important: importance reverses the order of the cascade layers, so a base value would win over its own states.';
export const ALL_NOTE =
  '`all` is not admitted: it would reset what every other class of the element declares, in an order that no conflict key describes. Write `null` to remove one declaration, or an approved `initial`, `unset` or `revert` on one property.';

// CE-05.1: rows on which a CSS-wide keyword would turn the focus ring off.
const KEEPS_RING = new Set(
  SURFACE_ROWS.filter((row) => row.keepsRing).map((row) => row.key),
);

const RING_NOTE =
  "The definition approves the styles of a ring in `propertyDomains.outlineStyle`. Nothing removes the focus ring of the browser: leave the declaration out, or draw your own ring with `outline: [{ outlineStyle: 'solid' }]`.";
// #520: what to write in place of a property that stays refused.
const PROPERTY_NOTES = new Map([
  [
    'clip',
    "Hide a text that a screen reader still reads with the pattern `visuallyHidden`, which the definition lists in `patterns`. Clip a box with `clipPath: 'inset(50%)'`.",
  ],
  [
    'WebkitTapHighlightColor',
    'The browser draws this highlight on a touch. Write the look of a pressed element under `:active`. To remove the highlight, write the property on `html` in a stylesheet of the application.',
  ],
  ...[...KEEPS_RING].map((key) => [key, RING_NOTE]),
]);

/** The end of a refusal that names the supported way, or an empty text. */
export function propertyNote(property) {
  const key = property?.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  const note = PROPERTY_NOTES.get(key);
  return note == null ? '' : ` ${note}`;
}

/**
 * The effective domain of a descriptor. With an override, exactly the
 * override: a member it does not restate is empty, whatever `default` holds.
 * Without one, the descriptor's `default`. Null for a row without a domain
 * (composite forms, platform extensions) and for an opt-in row (CE-04.1),
 * whose `default` is empty, until an override approves it.
 */
export function effectiveDomain(descriptor, override = null) {
  if (descriptor == null || descriptor.default == null) return null;
  if (override == null) {
    const { values, tokens } = descriptor.default;
    return values.length === 0 && tokens.length === 0
      ? null
      : descriptor.default;
  }
  return Object.freeze({
    values: Object.freeze([...(override.values ?? [])]),
    tokens: Object.freeze([...(override.tokens ?? [])]),
    resources: Object.freeze([]),
  });
}

/**
 * The CSS zero, defined once. Where a domain lists the CSS zero `'0'` (a
 * length or keyword list), the numeric `0` of style objects is the same value:
 * the domain stores `'0'`, acceptance admits both spellings, and the generated
 * types admit both. On a legacy numeric row (`opacity`, `flex*`), `0` is a
 * number like any other and `'0'` is not admitted, as in Alpha 1.
 */
export { CSS_ZERO };

/** The stored spelling of an approved literal: `'0'` for the CSS zero. */
export function canonicalLiteral(value, standardValues) {
  return (value === 0 || value === CSS_ZERO) &&
    standardValues.includes(CSS_ZERO)
    ? CSS_ZERO
    : value;
}

/** The literals a domain's generated type admits: both zero spellings. */
export function literalTypeValues(domain) {
  return domain.values.includes(CSS_ZERO)
    ? [...domain.values, 0]
    : [...domain.values];
}

const sameValue = (a, b) =>
  a === b || (a === 0 && b === CSS_ZERO) || (a === CSS_ZERO && b === 0);
const hasValue = (values, value) => values.some((v) => sameValue(v, value));

/** Whether domain `a` admits nothing that domain `b` does not. */
function domainWithin(a, b) {
  return (
    a.values.every((v) => hasValue(b.values, v)) &&
    a.tokens.every((t) => b.tokens.includes(t))
  );
}

// A form that is vocabulary only where a row is approved: a bundle (CE-06.1)
// on its own row, a record on the row `when` names (CE-05.1).
function approvedForm(form, domain, overrides) {
  if (form?.kind === 'bundle') return domain == null ? null : form;
  if (form?.kind !== 'record') return form;
  const overrideOf = (key) =>
    overrides != null && Object.hasOwn(overrides, key) ? overrides[key] : null;
  if (form.when != null && overrideOf(form.when) == null) return null;
  // A record offers the fields whose rows are admitted, and resets the others.
  const admits = (key) =>
    effectiveDomain(descriptorOf(key), overrideOf(key)) != null;
  const fields = Object.entries(form.fields);
  const offered = fields.filter(([, keys]) => keys.every(admits));
  // #582: a row with its own literals can be approved without a field.
  const names = offered.map(([key]) => key);
  if (names.length === 0 || form.required.some((key) => !names.includes(key)))
    return null;
  return Object.freeze({
    ...form,
    fields: Object.freeze(Object.fromEntries(offered)),
    resets: Object.freeze([
      ...fields.filter((e) => !offered.includes(e)).flatMap(([, keys]) => keys),
      ...form.resets,
    ]),
  });
}

function effectiveRow(descriptor, override = null, overrides = null) {
  const domain = effectiveDomain(descriptor, override);
  const out = {};
  for (const field of ENFORCED_FIELDS) {
    if (field === 'domain') out.domain = domain;
    else if (field === 'origin') {
      // `narrowed` admits nothing the compiler default does not; `approved`
      // admits a standard member the default leaves out.
      out.origin =
        override == null
          ? 'default'
          : domainWithin(domain, descriptor.default)
            ? 'narrowed'
            : 'approved';
    } else if (field === 'composite') {
      out.composite = approvedForm(descriptor.composite, domain, overrides);
    } else out[field] = descriptor[field];
  }
  return Object.freeze(out);
}

let defaultProperties = null;

function buildProperties(overrides) {
  const descriptors = Object.create(null);
  const rows = [];
  for (const key of descriptorKeys()) {
    const descriptor = descriptorOf(key);
    const override =
      overrides != null && Object.hasOwn(overrides, key)
        ? overrides[key]
        : null;
    const row =
      override == null &&
      defaultProperties != null &&
      descriptor.composite?.kind !== 'record'
        ? defaultProperties.descriptors[key]
        : effectiveRow(descriptor, override, overrides);
    descriptors[key] = row;
    rows.push(row);
  }
  return Object.freeze({
    kind: PROPERTY_CATALOG_KIND,
    schemaVersion: PROPERTY_CATALOG_SCHEMA_VERSION,
    catalogVersion: CATALOG_VERSION,
    catalogDigest: catalogDigest(),
    digest: digestOfRows(rows, ENFORCED_FIELDS),
    descriptors: Object.freeze(descriptors),
  });
}

// Tables with overrides, by the canonical text of the normalized overrides:
// an unchanged `propertyDomains` keeps the same table object across design
// system rebuilds, so identity-keyed memos (target candidates) keep hitting.
const tablesByOverrides = new Map();
const TABLE_CACHE_LIMIT = 16;

/**
 * The effective property table of a design-system registry: the snapshot's
 * `properties` member. Built from the registry's normalized `propertyDomains`
 * and the compiler defaults, never from any other input.
 */
export function effectivePropertiesOf(registry) {
  if (defaultProperties == null) defaultProperties = buildProperties(null);
  const overrides = registry?.derivedDomains ?? registry?.propertyDomains;
  if (overrides == null || Object.keys(overrides).length === 0) {
    return defaultProperties;
  }
  const key = JSON.stringify(overrides);
  let table = tablesByOverrides.get(key);
  if (table == null) {
    table = buildProperties(overrides);
    if (tablesByOverrides.size >= TABLE_CACHE_LIMIT) tablesByOverrides.clear();
    tablesByOverrides.set(key, table);
  }
  return table;
}

/**
 * The author's `propertyDomains` with an entry for each property of `literals`
 * that has none: its default domain and that literal (CE-08.2). Null when the
 * author wrote them all.
 */
export function derivedDomains(propertyDomains, literals) {
  const added = Object.entries(literals).filter(
    ([key]) => !Object.hasOwn(propertyDomains, key),
  );
  if (added.length === 0) return null;
  const out = { ...propertyDomains };
  for (const [key, literal] of added) {
    const { values, tokens } = descriptorOf(key).default;
    out[key] = {
      values: [...values, literal],
      ...(tokens.length === 0 ? {} : { tokens }),
    };
  }
  return deepFreeze(
    Object.fromEntries(
      Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)),
    ),
  );
}

// ---------------------------------------------------------------------------
// `propertyDomains`: design-system author data.

const MEMBERS = new Set(['values', 'tokens']);
// CE-02.1's continuous `range` member; CE-02.2 removes it (enumerate values).
const REMOVED_MEMBERS = new Set(['range']);
// AG-03.1: an entry may also hold `meta`. It is validated and stored by the
// metadata side table (`registry.semantics.propertyDomains`), never in the
// normalized entry, the effective table or `snapshot.properties` (design note
// §3.1.1, agreed with the CE owner, CE note amended by #138).
const META_MEMBER = 'meta';

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return (
    (proto === Object.prototype || proto === null) &&
    Object.getOwnPropertySymbols(value).length === 0
  );
}

function domainError(rule, message, context) {
  const error = diagnostic({
    code: Codes.INVALID_PROPERTY_DOMAIN,
    severity: 'error',
    phase: 'registry',
    message,
    source: null,
    rule: `property-domains.${rule}`,
    context: Object.fromEntries(
      Object.entries(context).map(([name, fact]) => [name, clip(fact)]),
    ),
  });
  return {
    ...error,
    // Author data: no page-role repair edits the design-system definition.
    repair: {
      kind: 'edit-design-system-definition',
      applicable: false,
      target: { property: error.context.property ?? null },
      expected: null,
      reason: 'property domains are design-system author data',
    },
  };
}

const NUMERIC_RULE_MESSAGES = {
  'non-finite': 'is not a finite number',
  'out-of-bounds': 'is outside the bounds of the grammar',
  'number-not-length': 'is a unitless number where the grammar takes a unit',
  'unit-not-applicable': 'has a unit the grammar does not take',
  'non-integer': 'is not an integer',
  precision: 'has more than 4 fraction digits',
};

/** The canonical text of one word of a numeric type, or null. */
function numericText(type, word) {
  const read = checkNumericLiteral([numericConstraint(type)], word);
  return read?.ok === true ? String(read.canonical) : null;
}
const positionSize = (word) => numericText('<length-percentage>', word);
// Grammar branch -> the reader of its approved literals. It returns `{ canonical }`
// or `{ rule }`, a rule of `READER_NOTES` or of the grammar.
const LITERAL_READERS = new Map([
  ...LAYOUT_READERS,
  ...MOTION_READERS,
  ...TYPOGRAPHY_READERS,
]);
const readerTools = {
  numeric: numericText,
  isProperty: (key) => descriptorOf(key)?.status === 'standard',
};

// A CSS identifier a definition may choose as a name: not a custom property
// name, nor a word that a `<custom-ident>` consumer reserves.
const CUSTOM_IDENT = /^-?[A-Za-z_][A-Za-z0-9_-]*$/;
const RESERVED_IDENTS = [
  ...CSS_WIDE_KEYWORDS,
  ...CSS_WIDE_UNSUPPORTED,
  'default',
  'none',
  'and',
  'or',
  'not',
];
const isCustomIdent = (value) =>
  typeof value === 'string' &&
  CUSTOM_IDENT.test(value) &&
  !RESERVED_IDENTS.includes(value.toLowerCase());

/**
 * Whether an author literal is a value of a descriptor's `standard` domain
 * (CE-02.2). Returns `{ stored }` (its one canonical spelling) or
 * `{ rule, message, canonical?, constraint? }` naming the refusal.
 */
function approvableValue(descriptor, value) {
  const { standard } = descriptor;
  const property = descriptor.key;
  const shown = JSON.stringify(value);
  // S1 (CE-02.2 §4.2): an approved literal is emitted as written; a number
  // as its canonical text. A number's magnitude is the numeric rules' to
  // name (non-finite, out-of-bounds) below.
  if (typeof value === 'string' || typeof value === 'number') {
    const unsafe = unsafeValueClass(value, 'value');
    if (
      unsafe != null &&
      !(typeof value === 'number' && unsafe.reason === 'non-finite')
    ) {
      return {
        rule: 'unsafe-text',
        message: `${shown} is not safe CSS (${unsafe.reason}${unsafe.function === undefined ? '' : `: ${unsafe.function}`}).${unsafe.reason === 'important' ? ` ${IMPORTANT_NOTE}` : ''}`,
        reason: unsafe.reason,
      };
    }
  }
  // CE-06.1: a value of a bundle row undoes what another value sets, and a
  // CSS-wide keyword would undo nothing.
  // CE-05.1: `initial`, `unset` and `inherit` can turn an outline off.
  if (
    (descriptor.composite?.kind === 'bundle' || KEEPS_RING.has(property)) &&
    CSS_WIDE_KEYWORDS.includes(String(value).trim().toLowerCase())
  ) {
    return {
      rule: 'grammar-mismatch',
      message: `${shown} is not a value of ${property} (${descriptor.grammar}).`,
    };
  }
  // A reviewed standard value, exactly; the CSS zero in both spellings only
  // where the standard domain lists the CSS zero (a numeric row's 0 is a
  // number, never '0').
  if (
    standard.values.includes(value) ||
    ((value === 0 || value === CSS_ZERO) && standard.values.includes(CSS_ZERO))
  ) {
    return { stored: canonicalLiteral(value, standard.values) };
  }
  if (typeof value === 'string') {
    if (CSS_WIDE_KEYWORDS.includes(value)) return { stored: value };
    const lower = value.trim().toLowerCase();
    if (CSS_WIDE_UNSUPPORTED.includes(lower)) {
      return {
        rule: 'css-wide-unsupported',
        message: `${shown} cannot be approved: its meaning depends on cascade layers.`,
      };
    }
    const grammar = grammarOf(property);
    if (grammar.keywords.includes(value)) return { stored: value };
    const keyword =
      CSS_WIDE_KEYWORDS.find((k) => k === lower) ??
      grammar.keywords.find((k) => k.toLowerCase() === lower) ??
      standard.values.find(
        (v) => typeof v === 'string' && v.toLowerCase() === lower,
      );
    if (keyword !== undefined) {
      return {
        rule: 'non-canonical',
        message: `${shown} is spelled ${JSON.stringify(keyword)} in ${property}.`,
        canonical: keyword,
      };
    }
  }
  // CE-04.2: a grid placement, one line or several.
  const { lines } = grammarOf(property);
  if (lines != null) {
    const { rule, canonical } = readGridLines(value, lines);
    if (rule != null) {
      return {
        rule,
        message: `${shown} is not a value of ${property}: a line is auto, a nonzero integer, a name, or a span of at least 1.`,
      };
    }
    return canonical === value
      ? { stored: value }
      : {
          rule: 'non-canonical',
          message: `${shown} is spelled ${JSON.stringify(canonical)}.`,
          canonical,
        };
  }
  const numeric = checkNumericLiteral(standard.numeric, value);
  if (numeric != null) {
    if (numeric.ok) {
      if (isCanonicalSpelling(value, numeric.canonical)) {
        return { stored: numeric.canonical };
      }
      return {
        rule: 'non-canonical',
        message: `${shown} is spelled ${JSON.stringify(numeric.canonical)}.`,
        canonical: numeric.canonical,
      };
    }
    return {
      rule:
        numeric.reason === 'number-not-length'
          ? 'unit-not-applicable'
          : numeric.reason,
      message: `${shown} ${NUMERIC_RULE_MESSAGES[numeric.reason]} of ${property} (${descriptor.grammar}).`,
      constraint: standard.numeric.map(describeConstraint),
    };
  }
  // Only an opaque branch could match: a compiler gap, not an authoring error.
  const grammar = grammarOf(property);
  // CE-05.4: a `<position>` branch has its own reader.
  if (grammar.opaque.includes('<position>')) {
    const position = readPosition(value, positionSize);
    if (position.canonical === String(value)) return { stored: value };
    if (position.canonical != null) {
      return {
        rule: 'non-canonical',
        message: `${shown} is spelled ${JSON.stringify(position.canonical)}.`,
        canonical: position.canonical,
      };
    }
    return {
      rule: position.rule,
      message: `${shown} is not an admitted value of ${property} (${descriptor.grammar}).`,
    };
  }
  // CE-08.2 and CE-06.2: names of properties, an easing function, two words, or
  // several keywords in the order of the grammar.
  const read = LITERAL_READERS.get(
    grammar.opaque.find((branch) => LITERAL_READERS.has(branch)),
  );
  if (read != null) {
    const { rule, canonical } = read(value, {
      ...readerTools,
      property,
    });
    if (canonical === value) return { stored: value };
    if (canonical != null) {
      return {
        rule: 'non-canonical',
        message: `${shown} is spelled ${JSON.stringify(canonical)}.`,
        canonical,
      };
    }
    return {
      rule: 'grammar-mismatch',
      message: `${shown} is not a value of ${property}${Object.hasOwn(READER_NOTES, rule) ? `: ${READER_NOTES[rule]}` : ` (${descriptor.grammar})`}.`,
    };
  }
  // CE-04.3: a `<custom-ident>` branch takes the names a definition writes.
  if (grammar.opaque.includes('<custom-ident>') && isCustomIdent(value)) {
    return { stored: value };
  }
  if (grammar.opaque.length > 0 && !standard.closed) {
    // CE-08.1: no entry can name a rule that the compiler does not emit.
    if (grammar.opaque.some((branch) => branch.includes('<keyframes-name>'))) {
      return {
        rule: 'grammar-unsupported',
        message: `${shown} cannot be approved for ${property}: no \`@keyframes\` rule has this name. ${resourceHint(property)} That needs no entry here.`,
      };
    }
    return {
      rule: 'grammar-unsupported',
      // #498: a system color is a color as any other, and a color is a token.
      message: standard.tokens.includes('colors')
        ? `${shown} cannot be approved for ${property}: the color literals it takes are ${standard.values.join(', ')}. Declare any other color, a system color included, as a token in tokens.colors.`
        : `${shown} cannot be approved for ${property}: the compiler admits only its reviewed values and grammar keywords and numbers (${descriptor.grammar}).${propertyNote(property)}`,
    };
  }
  return {
    rule: 'grammar-mismatch',
    message: `${shown} is not a value of ${property} (${descriptor.grammar}).${propertyNote(property)}`,
  };
}

/** A JSON description of a numeric constraint, for diagnostics. */
export function describeConstraint(constraint) {
  return {
    type: constraint.type,
    min: constraint.min,
    max: constraint.max,
    ...(constraint.units.length > 0 ? { units: [...constraint.units] } : {}),
  };
}

/**
 * Validates and normalizes `definition.propertyDomains`. Each key names a
 * standard, admitted property; each entry holds only `values` and `tokens`,
 * each a member of the descriptor's `standard` domain (see the module
 * comment for what a value of `standard` is). Returns
 * `{ propertyDomains, diagnostics }`; `propertyDomains` holds the valid
 * entries, sorted by key, frozen.
 */
export function normalizePropertyDomains(input, tokens = {}) {
  const diagnostics = [];
  const out = {};
  const fail = (rule, message, context) =>
    diagnostics.push(domainError(rule, message, context));
  if (input == null)
    return { propertyDomains: Object.freeze(out), diagnostics };
  if (!isPlainRecord(input)) {
    fail(
      'malformed',
      '`propertyDomains` must be a plain object keyed by property.',
      {
        property: null,
      },
    );
    return { propertyDomains: Object.freeze(out), diagnostics };
  }
  const categories = new Set();
  for (const id of Object.keys(tokens)) categories.add(tokens[id].category);
  for (const property of Object.keys(input).sort()) {
    const descriptor = descriptorOf(property);
    const entry = input[property];
    const at = { property };
    if (descriptor == null) {
      fail(
        'unknown-property',
        property === 'all'
          ? ALL_NOTE
          : `"${property}" is not a property the compiler describes.${propertyNote(property)}`,
        {
          ...at,
          // The rows admitted by default: an opt-in row (CE-04.1, CE-04.3)
          // has an empty default, and naming them all would not fit the
          // byte budget of one diagnostic.
          admitted: descriptorKeys().filter((k) => {
            const domain = descriptorOf(k).default;
            return (
              domain != null && domain.values.length + domain.tokens.length > 0
            );
          }),
        },
      );
      continue;
    }
    if (descriptor.form === 'rejected-composite') {
      fail(
        'composite-form',
        `"${property}" is a refused composite form; declare its longhands.`,
        at,
      );
      continue;
    }
    if (descriptor.status !== 'standard' && descriptor.default == null) {
      fail(
        'platform-extension',
        `"${property}" is a platform extension; platform extensions are not admitted.${propertyNote(property)}`,
        {
          ...at,
          platform: descriptor.platform,
        },
      );
      continue;
    }
    if (!isPlainRecord(entry)) {
      fail(
        'malformed-entry',
        `propertyDomains.${property} must be an object with values or tokens.`,
        at,
      );
      continue;
    }
    const members = Object.keys(entry).filter((m) => m !== META_MEMBER);
    const removed = members.filter((m) => REMOVED_MEMBERS.has(m));
    if (removed.length > 0) {
      fail(
        'range-removed',
        `propertyDomains.${property}.range was removed (CE-02.2): every domain is finite; list the approved numbers in values.`,
        {
          ...at,
          member: 'range',
          admitted: [...MEMBERS],
        },
      );
      continue;
    }
    const unknown = members.filter((m) => !MEMBERS.has(m));
    if (unknown.length > 0) {
      fail(
        'unknown-member',
        `propertyDomains.${property} has unknown member(s): ${unknown.join(', ')}.`,
        {
          ...at,
          member: unknown[0],
          admitted: [...MEMBERS],
        },
      );
      continue;
    }
    if (members.length === 0) {
      fail(
        'empty',
        `propertyDomains.${property} must restate at least one of values, tokens.`,
        at,
      );
      continue;
    }
    const standard = descriptor.standard;
    const normalized = {};
    let ok = true;
    for (const member of ['values', 'tokens']) {
      if (!Object.hasOwn(entry, member)) continue;
      const list = entry[member];
      if (!Array.isArray(list) || list.length === 0) {
        fail(
          'malformed-member',
          `propertyDomains.${property}.${member} must be a non-empty array.`,
          {
            ...at,
            member,
          },
        );
        ok = false;
        continue;
      }
      const seen = [];
      for (const value of list) {
        if (
          member === 'values' &&
          typeof value === 'number' &&
          !Number.isFinite(value)
        ) {
          fail(
            'non-finite',
            `propertyDomains.${property}.values holds ${String(value)}; a numeric value is finite.`,
            { ...at, member, value: String(value) },
          );
          ok = false;
          continue;
        }
        const primitive =
          member === 'tokens'
            ? typeof value === 'string'
            : typeof value === 'string' || typeof value === 'number';
        if (!primitive) {
          fail(
            'malformed-value',
            `propertyDomains.${property}.${member} holds a value that is not a ${member === 'tokens' ? 'category name' : 'string or finite number'}.`,
            {
              ...at,
              member,
              value: typeof value === 'number' ? String(value) : typeof value,
            },
          );
          ok = false;
          continue;
        }
        if (seen.some((v) => sameValue(v, value))) {
          fail(
            'duplicate',
            `propertyDomains.${property}.${member} lists ${JSON.stringify(value)} twice.`,
            {
              ...at,
              member,
              value,
            },
          );
          ok = false;
          continue;
        }
        if (member === 'values') {
          const verdict = approvableValue(descriptor, value);
          if (verdict.rule != null) {
            fail(verdict.rule, verdict.message, {
              ...at,
              member,
              value,
              ...(verdict.canonical === undefined
                ? {}
                : { canonical: verdict.canonical }),
              ...(verdict.constraint == null
                ? {}
                : { constraint: verdict.constraint }),
              ...(verdict.reason == null ? {} : { reason: verdict.reason }),
              admitted: [...standard.values],
            });
            ok = false;
            continue;
          }
          seen.push(verdict.stored);
          continue;
        }
        seen.push(value);
        if (!standard.tokens.includes(value)) {
          fail(
            'outside-standard',
            `${JSON.stringify(value)} is not an approvable token category of ${property}.`,
            {
              ...at,
              member,
              value,
              admitted: [...standard.tokens],
            },
          );
          ok = false;
          continue;
        }
        if (member === 'tokens' && !categories.has(value)) {
          fail(
            'empty-category',
            `propertyDomains.${property} approves the token category "${value}", which declares no token.`,
            {
              ...at,
              member,
              value,
            },
          );
          ok = false;
        }
      }
      normalized[member] = seen;
    }
    if (ok) out[property] = normalized;
  }
  return { propertyDomains: deepFreeze(out), diagnostics };
}

/**
 * CE-04.2: the approved grid placements that name an area or a line no resource
 * of the definition defines. `definedLines` is called only when one has a name.
 */
export function unresolvedPlacements(propertyDomains, definedLines) {
  const diagnostics = [];
  let defined = null;
  for (const [property, { values = [] }] of Object.entries(propertyDomains)) {
    if (grammarOf(property).lines == null) continue;
    for (const value of values) {
      // A CSS-wide keyword is no name.
      if (typeof value !== 'string' || CSS_WIDE_KEYWORDS.includes(value)) {
        continue;
      }
      defined ??= definedLines();
      for (const name of unresolvedGridNames(property, value, defined)) {
        diagnostics.push(
          domainError(
            'unresolved-name',
            `propertyDomains.${property} approves ${JSON.stringify(value)}, but no areas or tracks resource defines ${JSON.stringify(name)}.`,
            { property, member: 'values', value, name },
          ),
        );
      }
    }
  }
  return diagnostics;
}

/**
 * Pattern conflicts of an effective table: every literal value and token
 * category a pattern can emit must stay admitted, so the manifest never
 * advertises a pattern selection the policy would refuse.
 */
export function patternConflicts(properties) {
  const diagnostics = [];
  if (properties === defaultProperties) return diagnostics;
  const emissions = patternEmissions();
  for (const patternId of Object.keys(emissions)) {
    for (const [property, emitted] of Object.entries(emissions[patternId])) {
      const row = propertyRow(properties, property);
      if (row == null || row.origin === 'default') continue;
      for (const value of emitted.values) {
        if (!literalAllowed(row.domain, value)) {
          diagnostics.push(
            domainError(
              'pattern-conflict',
              `The ${property} domain excludes ${JSON.stringify(value)}, which patterns.${patternId}() emits.`,
              {
                property,
                member: 'values',
                value,
                patternId,
                admitted: admittedValues(row.domain),
              },
            ),
          );
        }
      }
      for (const category of emitted.tokens) {
        if (!row.domain.tokens.includes(category)) {
          diagnostics.push(
            domainError(
              'pattern-conflict',
              `The ${property} domain excludes ${category} tokens, which patterns.${patternId}() emits.`,
              {
                property,
                member: 'tokens',
                value: category,
                patternId,
                admitted: [...row.domain.tokens],
              },
            ),
          );
        }
      }
    }
  }
  return diagnostics;
}

// The entry of `propertyDomains` as an author writes it.
const entryText = ({ values = [], tokens = [], range }) =>
  `{ ${[
    ...(values.length === 0 ? [] : [`values: ${listText(values)}`]),
    ...(range == null
      ? []
      : [`range: { min: ${range.min}, max: ${range.max} }`]),
    ...(tokens.length === 0 ? [] : [`tokens: ${listText(tokens)}`]),
  ].join(', ')} }`;
const listText = (list) =>
  `[${list.map((value) => (typeof value === 'string' ? `'${value}'` : value)).join(', ')}]`;

/**
 * What a named pattern can write in this definition, by property:
 * `{ [property]: { values, tokens } }`. Enumerated through `createPatternIR`,
 * as `patternEmissions`, over every combination of its named values, without
 * tokens and with all of them.
 */
function patternRequirements(patternId, registry) {
  const { parameters } = patternCatalogOf(registry)[patternId];
  let calls = [{}];
  const refs = {};
  for (const [name, { category, values }] of Object.entries(parameters)) {
    if (category != null) {
      if (Object.values(registry.tokens).some((t) => t.category === category))
        refs[name] = token(`${category}.any`);
      continue;
    }
    // Every condition gives the same declarations.
    const own =
      OPTIONAL_PATTERNS[patternId].parameters[name].names === 'conditions'
        ? []
        : values;
    calls = calls.flatMap((call) => [
      call,
      ...own.map((value) => ({ ...call, [name]: value })),
    ]);
  }
  const out = {};
  for (const call of calls.flatMap((own) => [own, { ...own, ...refs }])) {
    const { declarations } = createPatternIR(patternId, call, {
      registry,
      refKind: 'author',
    });
    for (const [property, written] of Object.entries(declarations)) {
      eachValue(written, (value) => {
        if (isResourceReference(value)) return;
        const path = tokenPathOf(
          negatedToken(value, 'author') ?? value,
          'author',
        );
        const { values, tokens } = (out[property] ??= {
          values: new Set(),
          tokens: new Set(),
        });
        if (path == null) values.add(value);
        else tokens.add(path.slice(0, path.indexOf('.')));
      });
    }
  }
  return out;
}

/**
 * CE-10.2: what the named patterns of a definition need and it does not have.
 * Each message holds the whole entry to write, which keeps what the property
 * already takes, so a page never meets a pattern that the policy refuses.
 */
export function patternApprovals(registry) {
  const diagnostics = [];
  const properties = effectivePropertiesOf(registry);
  const declared = new Set(
    Object.values(registry.tokens).map((token) => token.category),
  );
  const wanted = {};
  const missing = (patternId, member, name, text) =>
    diagnostics.push(
      domainError(
        'pattern-conflict',
        `patterns.${patternId}() needs ${member}.${name}. Add ${text} to ${member}.`,
        { property: null, member, value: name, patternId },
      ),
    );
  for (const patternId of registry.patterns) {
    const {
      conditions = {},
      resources = {},
      tokens = {},
    } = OPTIONAL_PATTERNS[patternId];
    for (const [name, css] of Object.entries(conditions)) {
      const own = Object.hasOwn(registry.conditions, name)
        ? registry.conditions[name].tree.children
        : [];
      if (own.length !== 1 || own[0].css !== css)
        missing(patternId, 'conditions', name, `${name}: '${css}'`);
    }
    for (const [tokenId, value] of Object.entries(tokens)) {
      if (
        registry.tokens[tokenId]?.visibility === 'public' &&
        registry.resolvedValues[tokenId] === value
      )
        continue;
      const [category, name] = tokenId.split('.');
      missing(
        patternId,
        `tokens.${category}`,
        name,
        `${name}: { value: ${value} }`,
      );
    }
    for (const [name, { kind, value }] of Object.entries(resources)) {
      const node = registry.resourceGraph?.nodes[name];
      if (
        node?.kind !== kind ||
        node.visibility !== 'public' ||
        JSON.stringify(node.body) !== JSON.stringify(value)
      )
        missing(
          patternId,
          'resources',
          name,
          `${name}: { kind: '${kind}', value: ${listText(value)} }`,
        );
    }
    for (const [property, need] of Object.entries(
      patternRequirements(patternId, registry),
    )) {
      const domain = propertyRow(properties, property)?.domain;
      const values = [...need.values].filter(
        (value) => domain == null || !literalAllowed(domain, value),
      );
      const tokens = [...need.tokens].filter(
        (category) => domain == null || !domain.tokens.includes(category),
      );
      if (values.length === 0 && tokens.length === 0) continue;
      // Two patterns can need the same property: one entry for both.
      wanted[property] ??= { patternId, values: new Set(), tokens: new Set() };
      for (const value of values) wanted[property].values.add(value);
      for (const category of tokens) wanted[property].tokens.add(category);
    }
  }
  for (const [property, { patternId, values, tokens }] of Object.entries(
    wanted,
  )) {
    const entry =
      registry.propertyDomains[property] ?? descriptorOf(property).default;
    const text = entryText({
      ...entry,
      values: [...(entry?.values ?? []), ...values],
      tokens: [
        ...(entry?.tokens ?? []).filter((category) => declared.has(category)),
        ...tokens,
      ],
    });
    const literal = values.size > 0;
    diagnostics.push(
      domainError(
        'pattern-conflict',
        `patterns.${patternId}() needs values that ${property} does not take. Write ${property}: ${text} in propertyDomains.`,
        {
          property,
          member: literal ? 'values' : 'tokens',
          value: literal ? [...values][0] : [...tokens][0],
          patternId,
          admitted: [],
        },
      ),
    );
  }
  return diagnostics;
}

/**
 * CE-10.3: what the packages of a definition say that they need, and it does not
 * admit. One entry for each property has the needs of every package.
 */
export function packageApprovals(
  packages,
  definition,
  propertyDomains,
  tokens,
) {
  const diagnostics = [];
  const properties = effectivePropertiesOf({ propertyDomains });
  const declared = new Set(
    Object.values(tokens).map(({ category }) => category),
  );
  const wanted = new Map();
  const identityOf = (prefix) => {
    const { name, version } = packages.identities.find(
      (identity) => identity.prefix === prefix,
    );
    return { prefix, name, version };
  };
  for (const { prefix, needs } of packages.needs) {
    const read = normalizePropertyDomains(needs.propertyDomains, tokens);
    diagnostics.push(
      ...read.diagnostics.map((item) => ({
        ...item,
        message: `The needs of the package ${JSON.stringify(prefix)}: ${item.message}`,
      })),
    );
    for (const [property, need] of Object.entries(read.propertyDomains)) {
      const domain = propertyRow(properties, property)?.domain;
      const { values, tokens: categories } = (
        wanted.has(property)
          ? wanted
          : wanted.set(property, { by: [], values: [], tokens: [] })
      ).get(property);
      const lacks = [
        ...(need.values ?? [])
          .filter((value) => domain == null || !hasValue(domain.values, value))
          .map((value) => [values, value]),
        ...(need.tokens ?? [])
          .filter((name) => domain == null || !domain.tokens.includes(name))
          .map((name) => [categories, name]),
      ];
      if (lacks.length > 0) wanted.get(property).by.push(prefix);
      for (const [members, member] of lacks)
        if (!hasValue(members, member)) members.push(member);
    }
    if (needs.reset !== undefined && needs.reset !== definition.reset)
      diagnostics.push(
        domainError(
          'package-needs',
          RESETS.includes(needs.reset)
            ? `The package ${JSON.stringify(prefix)} needs a reset. If the project accepts it, write reset: '${needs.reset}' in the definition.`
            : `The package ${JSON.stringify(prefix)} needs a reset that this compiler does not have.`,
          { property: null, member: 'reset', package: identityOf(prefix) },
        ),
      );
  }
  for (const [property, { by, values, tokens: categories }] of wanted) {
    if (by.length === 0) continue;
    const entry =
      propertyDomains[property] ?? descriptorOf(property).default ?? {};
    const text = entryText({
      values: [...(entry.values ?? []), ...values],
      tokens: [
        ...(entry.tokens ?? []).filter((category) => declared.has(category)),
        ...categories,
      ],
    });
    diagnostics.push(
      domainError(
        'package-needs',
        `${by.length === 1 ? 'The package' : 'The packages'} ${by.map((prefix) => JSON.stringify(prefix)).join(' and ')} ${by.length === 1 ? 'needs' : 'need'} values that ${property} does not take. If the project accepts them, write ${property}: ${text} in propertyDomains.`,
        {
          property,
          member: values.length > 0 ? 'values' : 'tokens',
          value: values.length > 0 ? values[0] : categories[0],
          package: identityOf(by[0]),
          admitted: [],
        },
      ),
    );
  }
  return diagnostics;
}

const PROTOTYPE_NAMES = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  'prototype',
]);

/**
 * True for `__proto__`, `constructor`, `prototype` and every other
 * Object.prototype member name: never a property, refused before any
 * condition dispatch.
 */
export function isPrototypeName(key) {
  return typeof key === 'string' && PROTOTYPE_NAMES.has(key);
}

/** The effective row of an authoring key, or null. Own keys only. */
export function propertyRow(properties, key) {
  return typeof key === 'string' && Object.hasOwn(properties.descriptors, key)
    ? properties.descriptors[key]
    : null;
}

/** True when a row admits values: a standard property that is not a refused form. */
export function isAdmitted(row) {
  return row != null && row.domain != null;
}

/** Whether a literal (non-token) value belongs to a domain. */
export function literalAllowed(domain, value) {
  if (domain.values.includes(value)) return true;
  // The CSS zero (see CSS_ZERO): a domain listing '0' admits numeric 0.
  return value === 0 && domain.values.includes(CSS_ZERO);
}

/** The admitted values of a domain as reported in diagnostics. */
export function admittedValues(domain) {
  return [...domain.values];
}

/**
 * Why a literal is not in a row's effective domain (CE-02.2), computed on the
 * refusal path only: `{ reason, canonical? }`. `canonical` is the in-domain
 * spelling of a value written differently. Reasons: `null-value`,
 * `css-wide-keyword`, `non-finite`, `important`, `unsafe-text`,
 * `non-canonical`, `number-not-length`, `precision`, `not-in-domain`.
 */
export function refusalReason(row, value) {
  if (value === null || value === undefined) return { reason: 'null-value' };
  const domain = row.domain;
  const descriptor = descriptorOf(row.key);
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return { reason: 'non-finite' };
  }
  const unsafe =
    typeof value === 'string' ? unsafeValueClass(value, 'value') : null;
  if (unsafe != null) {
    return {
      reason: unsafe.reason === 'important' ? 'important' : 'unsafe-text',
    };
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    const spelled = domain.values.find(
      (v) => typeof v === 'string' && v.toLowerCase() === lower,
    );
    if (spelled !== undefined) {
      return { reason: 'non-canonical', canonical: spelled };
    }
    if (
      CSS_WIDE_KEYWORDS.includes(lower) ||
      CSS_WIDE_UNSUPPORTED.includes(lower)
    ) {
      return { reason: 'css-wide-keyword' };
    }
  }
  const lines = grammarOf(row.key)?.lines;
  if (lines != null && ['string', 'number'].includes(typeof value)) {
    const { canonical } = readGridLines(value, lines);
    return canonical !== value && literalAllowed(domain, canonical)
      ? { reason: 'non-canonical', canonical }
      : { reason: 'not-in-domain' };
  }
  const numeric = checkNumericLiteral(descriptor?.standard?.numeric, value);
  if (numeric != null) {
    if (numeric.ok) {
      if (
        !isCanonicalSpelling(value, numeric.canonical) &&
        literalAllowed(domain, numeric.canonical)
      ) {
        return { reason: 'non-canonical', canonical: numeric.canonical };
      }
      return { reason: 'not-in-domain' };
    }
    if (
      ['number-not-length', 'precision', 'non-finite'].includes(numeric.reason)
    ) {
      return { reason: numeric.reason };
    }
    return { reason: 'not-in-domain' };
  }
  // A number on a row whose grammar has no numeric branch: still a number
  // where a length is written with a unit, when the domain lists lengths.
  const reading = readNumeric(value);
  if (
    reading?.number === true &&
    reading.value !== 0 &&
    domain.values.some((v) => readNumeric(v)?.unit != null)
  ) {
    return { reason: 'number-not-length' };
  }
  return { reason: 'not-in-domain' };
}

const domainOfCssCache = new WeakMap();

/**
 * CSS (kebab-case) property -> admitted finite values, or null, for the
 * candidates of target diagnostics. One function per effective table, so the
 * target evaluation memo, keyed on its identity, keeps hitting while the table
 * is unchanged and is recomputed when it changes.
 */
export function domainOfCssFor(properties) {
  let domainOf = domainOfCssCache.get(properties);
  if (domainOf == null) {
    const byCss = new Map();
    for (const row of Object.values(properties.descriptors)) {
      if (isAdmitted(row) && row.domain.values.length > 0) {
        byCss.set(row.css, row.domain.values);
      }
    }
    domainOf = (cssProperty) => byCss.get(String(cssProperty)) ?? null;
    // Cross-revision candidate caches key on the table, not on the function.
    domainOf.digest = properties.digest;
    domainOfCssCache.set(properties, domainOf);
  }
  return domainOf;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const kebab = (key) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
const manifestCache = new WeakMap();

export function admittedCompositePresets(properties, row) {
  const form = row.composite;
  if (form?.preset == null || row.origin !== 'default') return [];
  return Object.entries(form.preset)
    .filter(([, values]) => {
      const members =
        form.kind === 'tuple'
          ? form.slots.map((key, index) => [key, values[index]])
          : Object.entries(values).flatMap(([field, value]) =>
              form.fields[field].map((key) => [key, value]),
            );
      return members.every(([key, value]) =>
        literalAllowed(propertyRow(properties, key).domain, value),
      );
    })
    .map(([name]) => name);
}

/**
 * The manifest projection of an effective table: admitted rows and composite
 * or refused forms, keyed by authoring key. Empty members, a `css` equal to the
 * kebab-case key, a form other than `rejected-composite` and the `default`
 * origin are omitted: the generated design module embeds this object, and its
 * size is budgeted.
 */
export function propertyManifestOf(properties) {
  let manifest = manifestCache.get(properties);
  if (manifest == null) {
    const byProperty = {};
    for (const row of Object.values(properties.descriptors)) {
      // An approved platform row is vocabulary as any other (CE-05.3).
      if (row.status !== 'standard' && row.domain == null) continue;
      // An opt-in row that the system does not approve is no vocabulary.
      if (
        row.domain == null &&
        row.composite == null &&
        row.form !== 'rejected-composite'
      ) {
        continue;
      }
      const entry = {};
      if (row.css !== kebab(row.key)) entry.css = row.css;
      if (row.domain != null) {
        if (row.domain.values.length > 0) entry.values = [...row.domain.values];
        if (row.domain.tokens.length > 0) entry.tokens = [...row.domain.tokens];
      }
      if (row.composite != null) {
        count('composite_manifest_builds');
        const { preset, when: _when, ...shape } = row.composite;
        const names = admittedCompositePresets(properties, row);
        entry.composite =
          names.length === 0
            ? shape
            : {
                ...shape,
                preset: Object.fromEntries(
                  names.map((name) => [name, preset[name]]),
                ),
              };
      } else if (row.form === 'rejected-composite') entry.form = row.form;
      if (row.aliases.length > 0) entry.aliases = row.aliases;
      if (row.origin !== 'default') entry.origin = row.origin;
      byProperty[row.key] = entry;
    }
    manifest = deepFreeze({
      catalogVersion: properties.catalogVersion,
      digest: properties.digest,
      byProperty,
    });
    manifestCache.set(properties, manifest);
  }
  return manifest;
}

const domainsCache = new WeakMap();

/**
 * Admitted authoring keys and their effective domains, for agent candidate
 * and repair queries. The domain objects are the rows' own frozen domains.
 */
export function propertyDomainsOf(properties) {
  let domains = domainsCache.get(properties);
  if (domains == null) {
    const keys = [];
    const byProperty = {};
    for (const row of Object.values(properties.descriptors)) {
      if (!isAdmitted(row) && row.composite == null) continue;
      keys.push(row.key);
      byProperty[row.key] = row.domain ?? {
        values: [],
        tokens: [],
        resources: [],
      };
    }
    domains = deepFreeze({ keys, byProperty });
    domainsCache.set(properties, domains);
  }
  return domains;
}
