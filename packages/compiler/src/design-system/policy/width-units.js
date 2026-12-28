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

import { mixedWidthWinner } from '../../engine/ordering/rules';
import { Codes, diagnostic } from '../../protocol/diagnostics';
import { isBaseCondition } from './condition-names';
import { conditionKey } from './conditions';

const RULE = 'conditions.mixed-width-units';

const mixing = new WeakMap();

/** Whether the conditions of a registry have widths in both kinds of units. */
export function mixesWidthUnits(conditions) {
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
 * The pairs of arms of one value that mix units: `{ key, arms }`, with the arm
 * that wins last. `key` identifies the two queries.
 */
export function mixedWidthPairs(arms) {
  const pairs = [];
  arms.forEach((second, index) => {
    for (const first of arms.slice(0, index)) {
      const chains = [first, second].map(({ tree }) =>
        tree.children.map(({ css }) => css),
      );
      const winner = mixedWidthWinner(chains[0], chains[1]);
      if (winner == null) continue;
      pairs.push({
        key: [first, second]
          .map(({ tree }) => conditionKey(tree))
          .sort()
          .join('\n'),
        arms: winner === 0 ? [second, first] : [first, second],
      });
    }
  });
  return pairs;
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
  for (const { warnings } of [...pages].sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : 0,
  ))
    [...warnings]
      .sort((a, b) => byPlace(a.diagnostic, b.diagnostic))
      .forEach(add);
  definition.forEach(add);
  return [...byKey.values()];
}
