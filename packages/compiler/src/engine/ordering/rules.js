/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * This file contains the CSS ordering behavior required from StyleX 0.19.1's
 * `packages/@stylexjs/babel-plugin/src/index.js`. The general Babel plugin
 * visitor is intentionally excluded; PandamStyle owns this bounded CSS API.
 *
 * @flow strict
 */

import { bounded, createConditionOrder } from './condition-order';
import { compareText } from '../../protocol/text-order';
import { withoutStrings } from './rule-text';
import { GLOBAL_SUBJECT } from './state-order';
import { renderLiveVariables } from './variables';
import { MediaQuery } from './media-query/media-query';
import { applyTransforms } from '../../targets/transforms';
import { count } from '../../observability/metrics';
import type { SelectorGroups, VariableRule } from '../types';
import type { MediaQueryRule } from './media-query/media-query';
import {
  LOGICAL_FLOAT_END_VAR,
  LOGICAL_FLOAT_START_VAR,
} from '../atomic/preprocess-rules/legacy-expand-shorthands';

export type Rule = [
  string,
  {
    ltr: string,
    selectorGroups?: SelectorGroups,
    rtl?: null | string,
    constKey?: string,
    constVal?: string | number,
    // CE-10.1: the at-rules around a copy for one state of a recipe, each one
    // with its brace. The copy has the place of the rule inside them.
    within?: string,
    // The parts of a rule that declares variables of tokens.
    variables?: VariableRule,
  },
  number,
];

type LayerConfig =
  | boolean
  | $ReadOnly<{
      before?: $ReadOnlyArray<string>,
      after?: $ReadOnlyArray<string>,
      prefix?: string,
    }>;

type CSSRulesOptions = $ReadOnly<{
  useLayers?: LayerConfig,
  // The variables to declare. Without it, the rules of the tokens stay whole.
  liveVariables?: $ReadOnlySet<string>,
  __pmsPerfPhase?: <T>(name: string, work: () => T) => T,
  ...
}>;

type CSSRulesConfig = boolean | CSSRulesOptions;

function usesLogicalFloat(text: string): boolean {
  if (
    !text.includes(LOGICAL_FLOAT_START_VAR) &&
    !text.includes(LOGICAL_FLOAT_END_VAR)
  )
    return false;
  const marks = withoutStrings(text);
  return (
    marks.includes(LOGICAL_FLOAT_START_VAR) ||
    marks.includes(LOGICAL_FLOAT_END_VAR)
  );
}

function getLogicalFloatVars(rules: Array<Rule>): string {
  const hasLogicalFloat = rules.some(
    ([, { ltr, rtl }]) =>
      usesLogicalFloat(String(ltr)) ||
      (rtl ? usesLogicalFloat(String(rtl)) : false),
  );

  return hasLogicalFloat
    ? `:root, [dir="ltr"] {
  ${LOGICAL_FLOAT_START_VAR}: left;
  ${LOGICAL_FLOAT_END_VAR}: right;
}
[dir="rtl"] {
  ${LOGICAL_FLOAT_START_VAR}: right;
  ${LOGICAL_FLOAT_END_VAR}: left;
}
`
    : '';
}

type WidthUnit = 'px' | 'rem' | 'em';

// One end of the widths that a query matches. `value` is in pixels at the
// initial font size of a browser, 16px. A zero has no unit.
type WidthLimit = $ReadOnly<{ value: number, unit: WidthUnit | null }>;

type WidthBound = $ReadOnly<{
  kind: 'min' | 'max',
  limit: WidthLimit,
  // Read out of a `not`.
  negated: boolean,
}>;

// The widths that a query matches: from `min`, to `max`, or between both.
type WidthSpan = $ReadOnly<{
  kind: 'min' | 'max' | 'range',
  min: WidthLimit | null,
  max: WidthLimit | null,
  // False for a range or a negation written in `px` only. The declaration text
  // orders these, as in earlier versions, so that their output does not change.
  ordered: boolean,
}>;

// A rule's width span plus the at-rule context it sits in. Only rules with
// an identical context are comparable: a breakpoint nested under `@supports`
// says nothing about one nested under a different condition.
type WidthSortKey = $ReadOnly<{
  context: string,
  widths: $ReadOnlyArray<$ReadOnly<{ query: string, span: WidthSpan }>>,
  nested: boolean,
}>;

// In a media query `rem` and `em` both refer to the initial font size, so they
// compare exactly. Against `px` this is the size of a browser that nobody
// configured; `mixedWidthWinner` finds the pairs for which it matters.
const PIXELS_PER_UNIT: { +[string]: number } = { px: 1, rem: 16, em: 16 };

// The distance that the parser puts between a strict bound and its value.
const STRICT_STEP = 0.01;

function widthLimitOf(value: mixed): WidthLimit | null {
  // Zero is the one length that needs no unit. Any other unitless number is
  // invalid CSS for a media feature — the browser drops the whole query — so
  // leave those unsorted rather than assume px.
  if (value === 0) {
    return { value: 0, unit: null };
  }
  // A `Fraction` value (e.g. `aspect-ratio`) is array-shaped, not a length.
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const size = value.value;
  if (typeof size !== 'number') {
    return null;
  }
  // Zero is zero in any unit.
  if (size === 0) {
    return { value: 0, unit: null };
  }
  // Units are ASCII case-insensitive.
  const unit = String(value.unit).toLowerCase();
  if (unit !== 'px' && unit !== 'rem' && unit !== 'em') {
    return null;
  }
  return { value: size * PIXELS_PER_UNIT[unit], unit };
}

// The `min-width`/`max-width` bounds a media query imposes, or null if it
// cannot be sorted by them: `or` can split the matched range in two, and a
// bound in another unit or in `calc()` is not read.
function collectWidthBounds(rule: MediaQueryRule): Array<WidthBound> | null {
  if (rule.type === 'pair') {
    // Media feature names are ASCII case-insensitive.
    const key = rule.key.toLowerCase();
    const kind =
      key === 'min-width' ? 'min' : key === 'max-width' ? 'max' : null;
    // A non-width feature (e.g. `orientation`) constrains no width.
    if (kind == null) {
      return [];
    }
    const limit = widthLimitOf(rule.value);
    return limit == null ? null : [{ kind, limit, negated: false }];
  }
  if (rule.type === 'and') {
    const bounds: Array<WidthBound> = [];
    for (const r of rule.rules) {
      const found = collectWidthBounds(r);
      if (found == null) {
        return null;
      }

      bounds.push(...found);
    }

    return bounds;
  }

  // A negated media type (e.g. `not screen`) inverts the whole expression.
  if (rule.type === 'media-keyword') {
    return rule.not ? null : [];
  }

  // The complement of one bound is the strict bound on the other side.
  if (rule.type === 'not' && rule.rule.type === 'pair') {
    const bounds = collectWidthBounds(rule.rule);
    if (bounds == null || bounds.length !== 1) {
      return null;
    }
    const { kind, limit } = bounds[0];
    const step = STRICT_STEP * PIXELS_PER_UNIT[limit.unit ?? 'px'];
    return [
      kind === 'min'
        ? {
            kind: 'max',
            limit: { ...limit, value: limit.value - step },
            negated: true,
          }
        : {
            kind: 'min',
            limit: { ...limit, value: limit.value + step },
            negated: true,
          },
    ];
  }

  return null;
}

// A tie between units needs an order too: the declared value never decides
// between two units.
const UNIT_RANK: { +[string]: number } = { px: 0, rem: 1, em: 2 };

function compareLimits(a: WidthLimit | null, b: WidthLimit | null): number {
  if (a == null || b == null) {
    return 0;
  }
  return (
    a.value - b.value || UNIT_RANK[a.unit ?? 'px'] - UNIT_RANK[b.unit ?? 'px']
  );
}

// Reads the widths of a media query, or null if it has none to sort by. This
// parses the query: a caller with many declarations keeps the answers.
export type WidthReader = (prelude: string) => WidthSpan | null;
export function readWidthSpan(prelude: string): WidthSpan | null {
  count('width_queries_parsed');
  let parsed;
  try {
    parsed = MediaQuery.parser.parseToEnd(prelude);
  } catch {
    return null;
  }
  const bounds = collectWidthBounds(parsed.queries);
  if (bounds == null || bounds.length === 0) {
    return null;
  }

  // Of two bounds on one side, the narrower one holds.
  let min: WidthLimit | null = null;
  let max: WidthLimit | null = null;
  for (const { kind, limit } of bounds) {
    if (kind === 'min') {
      min = min == null || compareLimits(limit, min) > 0 ? limit : min;
    } else {
      max = max == null || compareLimits(limit, max) < 0 ? limit : max;
    }
  }
  return {
    kind: min == null ? 'max' : max == null ? 'min' : 'range',
    min,
    max,
    ordered:
      (bounds.length === 1 && !bounds[0].negated) ||
      bounds.some(({ limit }) => limit.unit === 'rem' || limit.unit === 'em'),
  };
}

// The leading at-rule preludes of a rule, outermost first, e.g.
// `@supports (x){@media (y){.a{…}}}` -> ['@supports (x)', '@media (y)'].
function atRulePreludes(rule: string, marks: string): Array<string> {
  const preludes = [];
  let index = 0;
  while (rule[index] === '@') {
    const brace = marks.indexOf('{', index);
    if (brace === -1) {
      break;
    }

    preludes.push(rule.slice(index, brace).trimEnd());
    index = brace + 1;
  }

  return preludes;
}

// The width queries can be on either side of another media query in the
// canonical chain. Remove their text before grouping by the common conditions.
// Sorting the spans also aligns chains that share more than one width: replacing
// one span moves the sorted list in the same direction as that span moves.
export function widthSpanForChain(
  preludes: $ReadOnlyArray<string>,
  read: WidthReader = readWidthSpan,
): WidthSortKey | null {
  if (preludes.length === 1) {
    const query = preludes[0];
    if (!query.startsWith('@media ')) return null;
    const span = read(query);
    return span == null
      ? null
      : { context: '@media', widths: [{ query, span }], nested: false };
  }

  const widths = [];
  let mediaCount = 0;
  const context = preludes.map((query) => {
    if (!query.startsWith('@media ')) return query;
    mediaCount++;
    const span = read(query);
    if (span == null) return query;
    widths.push({ query, span });
    return '@media';
  });
  if (widths.length === 0) return null;
  if (mediaCount > 1) context.sort().reverse();
  widths.sort((a, b) => compareSpans(a.span, b.span, true, true));
  return { context: context.join('{'), widths, nested: true };
}

function orderedWidthKey(key: WidthSortKey | null): WidthSortKey | null {
  if (key == null || (!key.nested && !key.widths[0].span.ordered)) return null;
  return key;
}

export function widthSortKeyForChain(
  preludes: $ReadOnlyArray<string>,
  read?: WidthReader,
): WidthSortKey | null {
  return orderedWidthKey(widthSpanForChain(preludes, read));
}

const isRelative = (limit: WidthLimit): boolean => limit.unit !== 'px';

const mixesUnits = (a: WidthLimit | null, b: WidthLimit | null): boolean =>
  a != null &&
  b != null &&
  a.unit != null &&
  b.unit != null &&
  isRelative(a) !== isRelative(b);

/**
 * Which of two at-rule chains wins when both match, 0 or 1, if the font size
 * that a reader sets in the browser can change which width is the larger one;
 * otherwise null. The keys come from `widthSpanForChain`.
 */
export function mixedWidthWinner(
  a: WidthSortKey | null,
  b: WidthSortKey | null,
): 0 | 1 | null {
  if (a == null || b == null || a.context !== b.context) return null;
  const onlyIn = (first: WidthSortKey, second: WidthSortKey) =>
    first.widths.filter(
      ({ query }) => !second.widths.some((width) => width.query === query),
    );
  const left = onlyIn(a, b);
  const right = onlyIn(b, a);
  if (left.length !== 1 || right.length !== 1) return null;
  const { span: x } = left[0];
  const { span: y } = right[0];
  if (
    x.kind !== y.kind ||
    !(mixesUnits(x.min, y.min) || mixesUnits(x.max, y.max))
  )
    return null;
  return compareWidthSortKeys(orderedWidthKey(a), orderedWidthKey(b)) > 0
    ? 0
    : 1;
}

// The property name a rule declares, e.g. `.a{width:500px}` -> `width`.
// Breakpoints are ordered within a property, so the property has to be
// compared without its value — two breakpoints for the same property differ
// in value by definition, and comparing that first would preempt the order.
function declaredPropertyName(
  rule: string,
  marks: string = withoutStrings(rule),
): string {
  const declaration = marks.slice(marks.lastIndexOf('{') + 1);
  const colon = declaration.indexOf(':');
  return colon === -1 ? declaration : declaration.slice(0, colon);
}

const SPAN_RANK = { min: 0, max: 1, range: 2 };

function compareSpans(
  a: WidthSpan,
  b: WidthSpan,
  nestedA: boolean,
  nestedB: boolean,
): number {
  const kind = SPAN_RANK[a.kind] - SPAN_RANK[b.kind];
  if (kind !== 0) return kind;
  if (a.kind === 'range' && a.min != null && b.min != null) {
    // Keep the unit tie-break in its old place for a lone media query.
    // In a nested range compare both ends before breaking ties by unit.
    const lowerUnitA = nestedA ? 0 : UNIT_RANK[a.min.unit ?? 'px'];
    const lowerUnitB = nestedB ? 0 : UNIT_RANK[b.min.unit ?? 'px'];
    return (
      a.min.value - b.min.value ||
      lowerUnitA - lowerUnitB ||
      compareLimits(b.max, a.max) ||
      compareLimits(a.min, b.min)
    );
  }
  return compareLimits(a.min, b.min) || compareLimits(b.max, a.max);
}

// A total ordering over width sort keys, so the sort stays consistent no
// matter which pairs get compared: rules with more widths first, so that a
// condition without a width wins over a width, then grouped by at-rule context
// (one context holds one number of widths), then `min-width` ascending ahead of `max-width` descending
// — the conventional mobile-first order — and ranges last. Of two spans, one
// that lies inside the other comes after it.
export function compareWidthSortKeys(
  a: WidthSortKey | null,
  b: WidthSortKey | null,
): number {
  if (a == null || b == null) {
    if (a == null && b == null) {
      return 0;
    }

    return a == null ? 1 : -1;
  }

  const count = b.widths.length - a.widths.length;
  if (count !== 0) return count;

  if (a.context !== b.context) {
    // Distinct context strings must stay in distinct groups even when the
    // locale considers their spellings equivalent.
    return (
      compareText(a.context, b.context) || (a.context < b.context ? -1 : 1)
    );
  }

  for (let i = 0; i < a.widths.length; i++) {
    const order = compareSpans(
      a.widths[i].span,
      b.widths[i].span,
      a.nested,
      b.nested,
    );
    if (order !== 0) return order;
  }
  return 0;
}

function measurePandamStylePhase<T>(
  config: CSSRulesConfig | void,
  name: string,
  work: () => T,
): T {
  const callback =
    config != null && typeof config === 'object' ? config.__pmsPerfPhase : null;
  return typeof callback === 'function' ? callback(name, work) : work();
}

function processStylexRules(
  rules: Array<Rule>,
  config?: CSSRulesConfig,
): string {
  // Benchmark-only callback supplied by the compiler. Ordinary StyleX callers
  // have no dependency on PandamStyle observability.
  return measurePandamStylePhase(config, 'css_serialize_ms', () =>
    processStylexRulesInner(rules, config),
  );
}

function processStylexRulesInner(
  rules: Array<Rule>,
  config?: CSSRulesConfig,
): string {
  const rawConfig =
    typeof config === 'boolean' ? { useLayers: config } : (config ?? {});
  const rawUseLayers = rawConfig.useLayers ?? false;
  const useLayers = rawUseLayers !== false;
  const layersBefore =
    typeof rawUseLayers === 'object' ? (rawUseLayers.before ?? []) : [];
  const layersAfter =
    typeof rawUseLayers === 'object' ? (rawUseLayers.after ?? []) : [];
  const layerPrefix =
    typeof rawUseLayers === 'object' ? (rawUseLayers.prefix ?? '') : '';

  if (rules.length === 0) {
    return '';
  }

  const constantRules = rules.filter(
    ([, ruleObj]) => ruleObj?.constKey != null && ruleObj?.constVal != null,
  );
  const nonConstantRules = rules.filter(
    ([, ruleObj]) => !(ruleObj?.constKey != null && ruleObj?.constVal != null),
  );

  const constsMap: Map<string, string | number> = new Map();
  for (const [keyhash, ruleObj] of constantRules) {
    // $FlowFixMe[incompatible-type] - null check above
    const constVal: string | number = ruleObj.constVal;
    const constName = `var(--${keyhash})`;
    constsMap.set(constName, constVal);
  }

  function resolveConstant(
    value: string | number,
    visited: Set<string> = new Set(),
  ): string | number {
    if (typeof value !== 'string') return value;
    const regex = /var\((--[A-Za-z0-9_-]+)\)/g;
    let result: string = value;
    let match: RegExp$matchResult | null;
    while ((match = regex.exec(result)) !== null) {
      if (match == null) continue;
      const ref = match[1];
      if (visited.has(ref)) {
        throw new Error(`circular reference detected for constant ${ref}`);
      }
      const refKey = `var(${ref})`;
      const refValue = constsMap.get(refKey);
      if (refValue == null) continue;
      visited.add(ref);
      const replacement = resolveConstant(refValue, visited);
      result = result.replace(match[0], () => replacement.toString());
      visited.delete(ref);
      regex.lastIndex = 0;
    }
    return result;
  }

  for (const [key, value] of constsMap.entries()) {
    constsMap.set(key, resolveConstant(value));
  }

  const sortedRules: Array<Rule> = measurePandamStylePhase(
    config,
    'rule_sort_ms',
    () =>
      nonConstantRules
        .map(([key, { ...styleObj }, priority]): Rule => {
          const directions: Array<'ltr' | 'rtl'> = ['ltr', 'rtl'];
          directions.forEach((dir) => {
            let original = styleObj[dir];
            for (const [varRef, constValue] of constsMap.entries()) {
              if (typeof original !== 'string') continue;
              const replacement = String(constValue);
              original = original.replaceAll(varRef, () => replacement);
              if (replacement.startsWith('var(') && replacement.endsWith(')')) {
                const inside = replacement.slice(4, -1).trim();
                const commaIdx = inside.indexOf(',');
                const targetName = (
                  commaIdx >= 0 ? inside.slice(0, commaIdx) : inside
                ).trim();
                const constName = varRef.slice(4, -1);
                original = original.replaceAll(
                  `${constName}:`,
                  `${targetName}:`,
                );
              }
              styleObj[dir] = original;
            }
          });
          return [key, styleObj, priority];
        })
        .sort(createRuleComparator()),
  );

  let lastKPri = -1;
  const grouped = sortedRules.reduce((acc: Array<Array<Rule>>, rule) => {
    const [key, styleObj, priority] = rule;
    const priorityLevel = Math.floor(priority / 1000);

    if (priorityLevel === lastKPri) {
      acc[acc.length - 1].push([key, styleObj, priority]);
      return acc;
    }

    lastKPri = priorityLevel;
    acc.push([[key, styleObj, priority]]);
    return acc;
  }, []);

  const logicalFloatVars = measurePandamStylePhase(config, 'styleq_ms', () =>
    getLogicalFloatVars(sortedRules),
  );

  // Delegates to the shared implementation rather than restating it, so the
  // full aggregator and the incremental one cannot name layers differently.
  const layerName = (index: number): string => layerNameFor(index, layerPrefix);

  const header = useLayers
    ? '\n@layer ' +
      [
        ...layersBefore,
        ...grouped.map((_, index) => layerName(index)),
        ...layersAfter,
      ].join(', ') +
      ';\n'
    : '';

  const collectRules = (rules: Array<Rule>, index: number): string =>
    Array.from(new Map(rules.map(([a, b]) => [a, b])).values())
      .flatMap((rule) => transformRuleEntry(rule, index, rawConfig))
      .join('\n');

  const collectedCSS = measurePandamStylePhase(config, 'css_join_ms', () =>
    grouped
      .map((group, index) => {
        // A `priorityLevel` (Math.floor(priority / 1000)) can mix rules that must
        // stay outside layers (`@property`, `@keyframes`, `@position-try` are all
        // priority 0) with rules that belong inside them (CSS custom properties
        // are priority 1). Deciding based on `group[0][2]` alone would let the
        // first rule's priority pull the whole group out of its layer, so we
        // partition the group by whether each rule is layerable (priority > 0).
        if (!useLayers) {
          return collectRules(group, index);
        }

        const layerable = group.filter(([, , pri]) => pri > 0);
        const unlayered = group.filter(([, , pri]) => pri === 0);

        const parts = [];
        if (unlayered.length > 0) {
          parts.push(collectRules(unlayered, index));
        }
        // Don't put @property, @keyframe, @position-try in layers
        const layered = collectRules(layerable, index);
        if (layered !== '') {
          parts.push(`@layer ${layerName(index)}{\n${layered}\n}`);
        }
        return parts.join('\n');
      })
      // The variables can be all of a group, and none of them live.
      .filter((text) => text !== '')
      .join('\n'),
  );

  return logicalFloatVars + header + collectedCSS;
}

// What the comparator reads of one rule: never the value of a declaration
// before the conditions have been compared.
type RuleFacts = $ReadOnly<{
  text: string,
  block: string,
  property: string,
  width: WidthSortKey | null,
  conditions: null | (() => mixed),
  isCopy: boolean,
}>;

// What the comparator reads depends on the text of a rule only, so it is kept from
// one sort to the next, and from one edit to the next: a limited number of queries
// and chains, and the facts of a rule as long as the rule itself. A query can occur
// in many chains, and each declaration can have another class for the same chain.
const spanOfQuery: (query: string) => WidthSpan | null = bounded(readWidthSpan);
const widthOfChain: (
  chain: string,
  preludes: Array<string>,
) => WidthSortKey | null = bounded((_chain, preludes) =>
  widthSpanForChain(preludes, spanOfQuery),
);
const conditionOrder = createConditionOrder({
  preludesOf: atRulePreludes,
  readSpan: spanOfQuery,
  compareSpans,
});
const knownRules: WeakMap<Rule[1], RuleFacts> = new WeakMap();

function getWidthSortKey(rule: string, marks: string): WidthSortKey | null {
  if (rule[0] !== '@') {
    return null;
  }
  const preludes = atRulePreludes(rule, marks);
  const key = widthOfChain(preludes.join('{'), preludes);
  if (key != null && !key.nested) {
    const { span } = key.widths[0];
    if (span.kind === 'range' || !span.ordered) {
      // A state is in the selector, not the at-rule chain. An atomic rule
      // under one @media repeats its class twice, before adding any state.
      const start = marks.indexOf('{') + 1;
      const selector = marks.slice(start, marks.indexOf('{', start));
      const atomic =
        GLOBAL_SUBJECT.exec(selector) ?? /(\.[\w-]+)\1(?![\w-])/.exec(selector);
      if (atomic != null && atomic[0] !== selector)
        return { ...key, nested: true };
    }
  }
  return orderedWidthKey(key);
}

function factsOf(style: Rule[1]): RuleFacts {
  const { ltr, within } = style;
  let facts = knownRules.get(style);
  if (facts === undefined || facts.text !== ltr) {
    count('css_rules_read');
    const rule =
      within == null
        ? ltr
        : ltr.slice(within.length, 1 - within.split('{').length);
    const marks = withoutStrings(rule);
    facts = {
      text: ltr,
      block: rule.slice(marks.lastIndexOf('{')),
      property: declaredPropertyName(rule, marks),
      width: getWidthSortKey(rule, marks),
      conditions: conditionOrder.factsOf(rule, marks),
      isCopy: within != null,
    };
    knownRules.set(style, facts);
  }
  return facts;
}

function createRuleComparator(): (first: Rule, second: Rule) => number {
  return (
    [, first, firstPriority]: Rule,
    [, second, secondPriority]: Rule,
  ): number => {
    const priorityComparison = firstPriority - secondPriority;
    if (priorityComparison !== 0) return priorityComparison;
    const a = factsOf(first);
    const b = factsOf(second);

    // Breakpoints compete within a property, after the cascade priority.
    const nameComparison = compareText(a.property, b.property);
    if (nameComparison !== 0) return nameComparison;

    const mqComparison = compareWidthSortKeys(a.width, b.width);
    if (mqComparison !== 0) return mqComparison;

    // The variables of tokens keep the order in which they are written.
    if (firstPriority >= 1) {
      const conditionComparison = conditionOrder.compare(
        a.conditions,
        b.conditions,
      );
      if (conditionComparison !== 0) return conditionComparison;
    }

    // The copy for a state wins over a plain class of the same property and
    // conditions: the plain one is what the other states show.
    if (a.isCopy !== b.isCopy) return a.isCopy ? 1 : -1;

    const blockComparison = compareText(a.block, b.block);
    if (blockComparison !== 0) return blockComparison;
    return compareText(a.text, b.text);
  };
}

// Use the original groups instead of parsing emitted CSS. A comma in a
// functional selector or an attribute never becomes a branch boundary.
function rewriteSelectors(
  css: string,
  groups: SelectorGroups,
  index: number,
  prefix: string,
): string {
  const ladder = ':not(#\\#)'.repeat(index);
  const marks = withoutStrings(css);
  let start = 0;
  let result = '';
  for (const group of groups) {
    const original = group.join(', ');
    const offset = marks.indexOf(withoutStrings(original) + '{', start);
    if (offset < 0) throw new Error('Missing emitted selector group');
    result += css.slice(start, offset);
    result += group
      .map(
        (selector) =>
          prefix +
          selector.replace(/(?:::[\w-]+)?$/, (element) => ladder + element),
      )
      .join(', ');
    start = offset + original.length;
  }
  return result + css.slice(start);
}

const THEME_SELECTOR = /\.([a-zA-Z0-9]+), \.[a-zA-Z0-9]+:root/g;

function repeatThemeClass(rule: string): string {
  if (!rule.includes(':root')) return rule;
  const marks = withoutStrings(rule);
  return rule.replace(THEME_SELECTOR, (selector, name, offset) =>
    marks.startsWith(selector, offset)
      ? `.${name}.${name}, .${name}.${name}:root`
      : selector,
  );
}

/** One rule's final text for one layer group. The body of `collectRules`. */
function transformRuleEntry(
  rule: Rule[1],
  index: number,
  config?: CSSRulesConfig,
): Array<string> {
  const rawUseLayers =
    typeof config === 'boolean' ? config : ((config ?? {}).useLayers ?? false);
  const useLayers = rawUseLayers !== false;

  // `rule` is the VALUE of `new Map(rules.map(([a, b]) => [a, b]))`, i.e. the
  // InjectableStyle, not the rule tuple. The key distinguishes priority
  // groups for a class, so deduplication retains every group.
  const live =
    typeof config === 'boolean' ? null : (config?.liveVariables ?? null);
  if (rule.variables != null && live != null) {
    const ltr = renderLiveVariables(rule.variables, live);
    if (ltr == null) return [];
    const { variables: _, ...rest } = rule;
    return transformRuleEntry({ ...rest, ltr }, index, config);
  }
  // The CE-01.2 transformation stage: after ordering (which read the
  // untransformed text), before the final text and every digest over it.
  const groups = rule.selectorGroups;
  if (groups != null) {
    const level = useLayers ? 0 : index;
    const render = (text: string, prefix: string) =>
      applyTransforms(rewriteSelectors(text, groups, level, prefix));
    const rtlText = rule.rtl;
    return rtlText
      ? [
          render(rule.ltr, "html:not([dir='rtl']) "),
          render(rtlText, "html[dir='rtl'] "),
        ]
      : [render(rule.ltr, '')];
  }
  const ltr = applyTransforms(rule.ltr);
  const rtl = rule.rtl == null ? rule.rtl : applyTransforms(rule.rtl);
  let ltrRule = ltr,
    rtlRule = rtl;

  if (!useLayers) {
    ltrRule = addSpecificityLevel(ltrRule, index);
    rtlRule = rtlRule && addSpecificityLevel(rtlRule, index);
  }

  // check if the selector looks like .xtrlmmh, .xtrlmmh:root
  // if so, turn it into .xtrlmmh.xtrlmmh, .xtrlmmh.xtrlmmh:root
  // This is to ensure the themes always have precedence over the
  // default variable values
  ltrRule = repeatThemeClass(ltrRule);
  rtlRule = rtlRule && repeatThemeClass(rtlRule);

  return rtlRule
    ? [
        addAncestorSelector(ltrRule, "html:not([dir='rtl'])"),
        addAncestorSelector(rtlRule, "html[dir='rtl']"),
      ]
    : [ltrRule];
}

/** The `@layer` preamble for a stylesheet with `groupCount` groups. */
function layerHeader(config: CSSRulesConfig, groupCount: number): string {
  const rawConfig =
    typeof config === 'boolean' ? { useLayers: config } : (config ?? {});
  const rawUseLayers = rawConfig.useLayers ?? false;
  const useLayers = rawUseLayers !== false;
  const layersBefore =
    typeof rawUseLayers === 'object' ? (rawUseLayers.before ?? []) : [];
  const layersAfter =
    typeof rawUseLayers === 'object' ? (rawUseLayers.after ?? []) : [];
  const layerPrefix =
    typeof rawUseLayers === 'object' ? (rawUseLayers.prefix ?? '') : '';
  if (!useLayers) return '';
  return (
    '\n@layer ' +
    [
      ...layersBefore,
      ...Array.from({ length: groupCount }, (_, i) =>
        layerNameFor(i, layerPrefix),
      ),
      ...layersAfter,
    ].join(', ') +
    ';\n'
  );
}

function layerNameFor(index: number, layerPrefix: string): string {
  return layerPrefix
    ? `${layerPrefix}.priority${index + 1}`
    : `priority${index + 1}`;
}

/**
 * The logical-float preamble, and the constant substitution that has to happen
 * BEFORE ordering, because the comparator reads the substituted text.
 */
function splitConstantRules(rules: Array<Rule>): {
  constantRules: Array<Rule>,
  nonConstantRules: Array<Rule>,
} {
  const constantRules = rules.filter(
    ([, ruleObj]) => ruleObj?.constKey != null && ruleObj?.constVal != null,
  );
  const nonConstantRules = rules.filter(
    ([, ruleObj]) => !(ruleObj?.constKey != null && ruleObj?.constVal != null),
  );
  return { constantRules, nonConstantRules };
}

/**
 * Adds an ancestor selector in a media-query-aware way.
 *
 * Helper function for `processStylexRules`.
 */
function addAncestorSelector(
  selector: string,
  ancestorSelector: string,
): string {
  // These at-rules contain declarations, not selectors, so we cannot add one.
  if (
    selector.startsWith('@keyframes') ||
    selector.startsWith('@position-try')
  ) {
    return selector;
  }
  if (!selector.startsWith('@')) {
    return `${ancestorSelector} ${selector}`;
  }

  const marks = withoutStrings(selector);
  const atRuleBracketIndex = marks.indexOf('{', marks.lastIndexOf('@'));
  const mediaQueryPart = selector.slice(0, atRuleBracketIndex + 1);
  const rest = selector.slice(atRuleBracketIndex + 1);
  return `${mediaQueryPart}${ancestorSelector} ${rest}`;
}

/**
 * Adds :not(#\#) to bump up specificity. as a polyfill for @layer
 */
function addSpecificityLevel(selector: string, index: number): string {
  if (
    selector.startsWith('@keyframes') ||
    selector.startsWith('@position-try')
  ) {
    return selector;
  }
  const pseudo = Array.from({ length: index })
    .map(() => ':not(#\\#)')
    .join('');

  // A pseudo-element in @supports selector(...) belongs to the query.
  // Search for the specificity insertion point only inside the selector.
  const marks = withoutStrings(selector);
  const brace = marks.lastIndexOf('{');
  const start = selector.startsWith('@')
    ? marks.lastIndexOf('{', brace - 1) + 1
    : 0;
  const element = marks.indexOf('::', start);
  const lastOpenCurly = element >= 0 ? element : brace;
  const beforeCurly = selector.slice(0, lastOpenCurly);
  const afterCurly = selector.slice(lastOpenCurly);

  return `${beforeCurly}${pseudo}${afterCurly}`;
}

export {
  addAncestorSelector,
  addSpecificityLevel,
  createRuleComparator,
  declaredPropertyName,
  getLogicalFloatVars as logicalFloatVars,
  layerHeader,
  processStylexRules,
  splitConstantRules,
  transformRuleEntry,
};
