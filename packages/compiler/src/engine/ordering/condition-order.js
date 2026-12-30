/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the order of two conditions of equal weight (CE-07.3).
 *
 * Two rules of one property and one priority can match together. Their
 * conditions decide which one is later in the stylesheet, so the declared value
 * never does. A media query on a width has its own order before this one
 * (`compareWidthSortKeys`); its width is left out here.
 *
 * Every step compares the same facts of both rules, so this is a total order.
 */

import { MEDIA_KEYWORDS } from '../../design-system/policy/conditions';
import { withoutStrings } from './rule-text';
import { selectorOf, stateKey } from './state-order';

const CLASSES = ['@supports', '@media', '@container'];
const MEDIA_RANKS = Object.keys(MEDIA_KEYWORDS);
const PRINT_RANK = MEDIA_RANKS.length + 1;
const CONTAINER_FUNCTIONS = ['style', 'scroll-state'];
const SIZES = {
  width: 'width',
  'inline-size': 'width',
  height: 'height',
  'block-size': 'height',
  'aspect-ratio': 'aspect-ratio',
  resolution: 'resolution',
};
const PIXELS = { '': 1, dppx: 1, x: 1, dpi: 1 / 96, dpcm: 2.54 / 96 };
// A word after a colon is a value: `(any-hover: hover)`.
const FEATURE = /(?<![\w-]|:\s*)(?:(min|max)-)?([a-z][a-z-]*[a-z])(?![\w(-])/g;
const NUMBER = /(\d*\.?\d+)(?:\s*\/\s*(\d*\.?\d+)|([a-z%]+))?/g;

const UNCONDITIONAL = { facts: [], span: () => null, text: '' };

// `.x1{color:red}`: nothing but the class of the rule.
const UNCONDITIONAL_RULE = /^\.[\w-]+\{/;

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A function of a text that remembers a limited number of answers. */
export function bounded(read) {
  const known = new Map();
  return (text, ...rest) => {
    let answer = known.get(text);
    if (answer === undefined) {
      if (known.size === 1000) known.clear();
      answer = read(text, ...rest);
      known.set(text, answer);
    }
    return answer;
  };
}

/** The sizes of a query, read as if each one were a width in pixels. */
function spanOf(query, sizes, readSpan) {
  if (sizes.length !== 1) return null;
  const text = query
    .replace(FEATURE, (whole, bound, name) =>
      SIZES[name] === undefined
        ? whole
        : `${bound === undefined ? '' : `${bound}-`}width`,
    )
    .replace(NUMBER, (whole, size, divisor, unit = '') =>
      PIXELS[unit] === undefined
        ? whole
        : `${(Number(size) / Number(divisor ?? 1)) * PIXELS[unit]}px`,
    );
  return readSpan(`@media ${text}`);
}

/** What one at-rule compares by, or null for a media query on a width only. */
function factsOf(prelude, readSpan) {
  const kind = CLASSES.findIndex((name) => prelude.startsWith(name));
  const text = prelude.slice(CLASSES[kind]?.length ?? 0).trim();
  if (kind < 1)
    return { kind, rank: 0, sizes: '', choice: 0, span: () => null, text };
  const isMedia = kind === 1;
  // A width has already been compared. The text decides what is left of it.
  const marks = withoutStrings(text);
  const query = (
    isMedia
      ? marks.replace(/\([^()]*(?<![\w-])(?:min-|max-)?width\b[^()]*\)/gi, '')
      : // The name of a container is no feature.
        marks.replace(/^(?!not\b)[\w-]+(?=\s|$)/i, '')
  ).toLowerCase();
  let rank = 0;
  let choice = 0;
  let hasFeature = false;
  const sizes = new Set();
  for (const [, , name] of query.matchAll(FEATURE)) {
    if (SIZES[name] !== undefined) sizes.add(SIZES[name]);
    const place = !isMedia
      ? 0
      : name === 'print'
        ? PRINT_RANK
        : MEDIA_RANKS.indexOf(name) + 1;
    hasFeature ||= !['and', 'or', 'not', 'only', 'all', 'screen'].includes(
      name,
    );
    if (place <= rank) continue;
    rank = place;
    // The later keyword of a feature is the narrower one. Alone, the feature
    // is wider than each of its keywords.
    const value = new RegExp(`${name}\\s*:\\s*([\\w-]+)`).exec(query)?.[1];
    choice = (MEDIA_KEYWORDS[name] ?? '').split(' ').indexOf(value) + 1;
  }
  if (!isMedia)
    for (const [index, name] of CONTAINER_FUNCTIONS.entries())
      if (query.includes(`${name}(`)) rank = index + 1;
  if (isMedia && !hasFeature && query.trim() !== marks.toLowerCase())
    return null;
  const names = [...sizes].sort();
  let span;
  return {
    kind,
    rank,
    sizes: names.join(),
    choice,
    // Parsed for a tie only.
    span: () =>
      span === undefined ? (span = spanOf(query, names, readSpan)) : span,
    text: isMedia ? query.trim() : text,
  };
}

function bySpan(a, b, compareSpans) {
  const [first, second] = [a.span(), b.span()];
  return first == null || second == null
    ? Number(first == null) - Number(second == null)
    : compareSpans(first, second, true, true);
}

function compareFacts(a, b, compareSpans) {
  const byClass =
    a.kind - b.kind ||
    a.rank - b.rank ||
    byText(a.sizes, b.sizes) ||
    a.choice - b.choice;
  if (byClass !== 0 || a.text === b.text) return byClass;
  return bySpan(a, b, compareSpans) || byText(a.text, b.text);
}

/**
 * The conditions of a rule, as `compare` reads them. `factsOf(rule, marks)`, with
 * the marks of `withoutStrings`, parses the text once, on the first tie that needs it, and null is a rule without any
 * condition. The caller keeps the facts as long as the rule.
 *
 * `compare(a, b)`, for two rules of equal property and priority: the at-rules
 * from the heaviest, the states that must hold, the selectors without the class
 * of the rule, then what the width order leaves open: the size of the width, and
 * the text of the at-rules. `preludesOf` gives the at-rules of a rule.
 */
export function createConditionOrder({ preludesOf, readSpan, compareSpans }) {
  const order = (a, b) => compareFacts(a, b, compareSpans);
  const chainOf = bounded((text, preludes) => {
    const facts = preludes
      .map((prelude) => factsOf(prelude, readSpan))
      .filter((entry) => entry != null)
      .sort((a, b) => order(b, a));
    // A width alone in the chain, which the width order can leave open.
    const span = () =>
      preludes.length === 1 && text.startsWith('@media ')
        ? readSpan(text)
        : null;
    return { facts, span, text };
  });
  const statesOf = bounded(stateKey);
  function read(rule, marks) {
    const preludes = rule[0] === '@' ? preludesOf(rule, marks) : [];
    const chain =
      preludes.length === 0
        ? UNCONDITIONAL
        : chainOf(preludes.join('{'), preludes);
    const selector = selectorOf(rule, marks);
    return { chain, selector, states: statesOf(selector) };
  }
  function compareRead(a, b) {
    const [first, second] = [a.chain, b.chain];
    const length = Math.min(first.facts.length, second.facts.length);
    for (let i = 0; i < length; i++) {
      const compared = order(first.facts[i], second.facts[i]);
      if (compared !== 0) return compared;
    }
    return (
      first.facts.length - second.facts.length ||
      byText(a.states, b.states) ||
      byText(a.selector, b.selector) ||
      (first.text === second.text
        ? 0
        : bySpan(first, second, compareSpans) ||
          byText(first.text, second.text))
    );
  }
  const NONE = { chain: UNCONDITIONAL, selector: '', states: '' };
  return {
    factsOf(rule, marks) {
      if (UNCONDITIONAL_RULE.test(rule)) return null;
      let facts;
      return () => (facts ??= read(rule, marks));
    },
    compare: (a, b) =>
      a === null && b === null
        ? 0
        : compareRead(a === null ? NONE : a(), b === null ? NONE : b()),
  };
}
