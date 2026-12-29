/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - two widths of one property, one in `px` and one in `rem` or
 * `em` (#504). The stylesheet always has the same order for them, but the font
 * size that a reader sets in the browser decides which width is the larger one.
 * The compiler reports each such pair once and refuses nothing.
 */

import {
  mixedWidthWinner,
  readWidthSpan,
  widthSpanForChain,
} from '../../engine/ordering/rules';
import { Codes, diagnostic } from '../../protocol/diagnostics';
import { isBaseCondition } from './condition-names';
import { conditionKey } from './conditions';

const RULE = 'conditions.mixed-width-units';

// The kinds of units, as bits.
const PIXELS = 1;
const RELATIVE = 2;
const BOTH = PIXELS | RELATIVE;

const readers = new WeakMap();

/**
 * Reads the widths of a query, once for each query of a design system. Every
 * query comes from its conditions, which bound the answers and hold them.
 */
export function widthReaderOf(conditions) {
  let read = readers.get(conditions);
  if (read === undefined) {
    const spans = new Map();
    read = (css) => {
      if (!spans.has(css)) spans.set(css, readWidthSpan(css));
      return spans.get(css);
    };
    readers.set(conditions, read);
  }
  return read;
}

const kindOf = (limit) =>
  limit?.unit == null ? 0 : limit.unit === 'px' ? PIXELS : RELATIVE;

function kindsOf(tree, read) {
  let kinds = 0;
  for (const { kind, css } of tree.children) {
    if (kind !== 'media') continue;
    const span = read(css);
    if (span != null) kinds |= kindOf(span.min) | kindOf(span.max);
  }
  return kinds;
}

const mixing = new WeakMap();

/**
 * Whether the conditions of a registry can have widths in both kinds of units.
 * This looks at the text, so that a design system with one unit parses nothing.
 */
function mixesWidthUnits(conditions) {
  if (!mixing.has(conditions)) {
    const widths = Object.values(conditions)
      .flatMap(({ tree }) => tree?.children ?? [])
      .filter(({ kind, css }) => kind === 'media' && /width/i.test(css))
      .map(({ css }) => css);
    mixing.set(
      conditions,
      widths.some((css) => /[\d.]px\b/i.test(css)) &&
        widths.some((css) => /[\d.]r?em\b/i.test(css)),
    );
  }
  return mixing.get(conditions);
}

/**
 * Finds the pairs of arms of one value that mix units, or null for a design
 * system whose conditions cannot. The finder takes the arms `{ tree, names }`
 * and gives `{ key, arms }`, with the arm that wins last; `key` identifies the
 * two queries. It gives a pair of queries only once.
 */
export function mixedWidthFinder(conditions) {
  if (!mixesWidthUnits(conditions)) return null;
  const read = widthReaderOf(conditions);
  const seenValues = new Set();
  const seenPairs = new Set();
  return (arms) => {
    let kinds = 0;
    for (const { tree } of arms) kinds |= kindsOf(tree, read);
    if (kinds !== BOTH) return [];
    // Most values repeat the conditions of an earlier one.
    const value = JSON.stringify(arms.map(({ names }) => names));
    if (seenValues.has(value)) return [];
    seenValues.add(value);
    const widths = arms
      .map((arm) => ({
        arm,
        span: widthSpanForChain(
          arm.tree.children.map(({ css }) => css),
          read,
        ),
      }))
      .filter(({ span }) => span != null);
    const pairs = [];
    widths.forEach((second, index) => {
      for (const first of widths.slice(0, index)) {
        const winner = mixedWidthWinner(first.span, second.span);
        if (winner == null) continue;
        const [a, b] = [first.arm, second.arm];
        const key = [conditionKey(a.tree), conditionKey(b.tree)]
          .sort()
          .join('\n');
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        pairs.push({ key, arms: winner === 0 ? [b, a] : [a, b] });
      }
    });
    return pairs;
  };
}

const REASON =
  'one in px and the other in rem or em. The font size that a reader sets in the browser decides which width is the larger one, and the stylesheet keeps one order.';

const namesOf = (path) => path.filter((name) => !isBaseCondition(name));

/** The warning for a pair in a style. `source` is the place of an arm. */
export function pageWidthWarning({ key, arms }, property, source) {
  const conditionPaths = arms.map(({ names }) => namesOf(names));
  const [loser, winner] = conditionPaths.map((names) => names.join('.'));
  return {
    key,
    diagnostic: diagnostic({
      code: Codes.MIXED_WIDTH_UNITS,
      severity: 'warning',
      phase: 'policy',
      rule: RULE,
      message: `The conditions ${loser} and ${winner} of ${property} have widths in different units, ${REASON} When both match, ${winner} wins. Declare both conditions in one unit.`,
      source,
      context: { property, conditionPaths, winner: conditionPaths[1] },
    }),
  };
}

/**
 * The warning for a pair in the definition. `site` names the entity; its
 * conditions are named only for a public one.
 */
export function definitionWidthWarning({ key, arms }, isPublic, site) {
  const conditionPaths = arms.map(({ names }) => namesOf(names));
  return {
    key,
    diagnostic: diagnostic({
      code: Codes.MIXED_WIDTH_UNITS,
      severity: 'warning',
      phase: 'registry',
      rule: RULE,
      message: `Two conditions of one value have widths in different units, ${REASON} Declare both conditions in one unit.`,
      source: 'design-system',
      context: {
        ...site,
        ...(isPublic ? { conditionPaths, winner: conditionPaths[1] } : {}),
      },
    }),
  };
}

/**
 * One diagnostic for each pair of queries of a revision. A style comes before
 * the definition, because it has a place in a file.
 */
export function widthWarnings(definition, pages) {
  const byPlace = (a, b) =>
    (a.location?.line ?? 0) - (b.location?.line ?? 0) ||
    (a.location?.column ?? 0) - (b.location?.column ?? 0);
  const byKey = new Map();
  const add = (entry) => {
    if (!byKey.has(entry.key)) byKey.set(entry.key, entry.diagnostic);
  };
  for (const { warnings } of pages
    .filter((page) => page.warnings.length > 0)
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)))
    [...warnings]
      .sort((a, b) => byPlace(a.diagnostic, b.diagnostic))
      .forEach(add);
  definition.forEach(add);
  return [...byKey.values()];
}
