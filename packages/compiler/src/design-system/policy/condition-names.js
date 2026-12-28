/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

export const MAX_CONDITIONS = 8;
export const isBaseCondition = (name) => name === 'base' || name === 'default';
export const rawConditionKey = (name) =>
  /^\s*[:@[&#.>~+]/.test(name) || /[\s[\]&,]/.test(name.trim());

// Input has passed the condition grammar. Only top-level commas separate
// branches. Strings, attribute values and functional arguments stay intact.
export function selectorArms(css) {
  if (!css.includes(',')) return [css];
  const arms = [];
  let depth = 0,
    quote = '',
    start = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    else if (ch === ',' && depth === 0) {
      arms.push(css.slice(start, i).trim());
      start = i + 1;
    }
  }
  arms.push(css.slice(start).trim());
  return arms;
}

// Selectors every supported engine parses (CSS level 3).
const LEVEL_3 = new Set(
  'active after before checked disabled empty enabled first-child first-letter first-line first-of-type focus hover last-child last-of-type link not nth-child nth-last-child nth-last-of-type nth-of-type only-child only-of-type root target visited'.split(
    ' ',
  ),
);

// A browser drops a whole rule for one selector it does not know. This names
// what a selector needs beyond level 3: arms that need the same can share.
export function recentSelectors(selector) {
  const bare = selector.replace(/\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]/g, '');
  // `:not()` and `:lang()` lists, and `of` in `:nth-child()`, are level 4.
  const needs = new Set(
    /:(?:not|lang)\([^)]*,|\sof\s/i.test(bare) ? ['level-4'] : [],
  );
  for (const [, name] of bare.matchAll(/::?([a-zA-Z-]+)/g))
    if (!LEVEL_3.has(name.toLowerCase())) needs.add(name.toLowerCase());
  return [...needs].sort().join(' ');
}

// The same bounded product is used at admission, emission and target checks.
// Keep the terminal pseudo-element separate while adding further qualifiers.
export function selectorProduct(selectors) {
  let branches = [{ suffix: '', element: '', parts: [] }];
  for (const selector of selectors) {
    const arms = selectorArms(selector);
    if (branches.length * arms.length > MAX_CONDITIONS ** 2)
      return { reason: 'selector-limit' };
    const next = [];
    for (const arm of arms) {
      const element = /::[\w-]+$/.exec(arm)?.[0] ?? '';
      const suffix = arm.slice(0, arm.length - element.length);
      for (const prior of branches) {
        if (element && prior.element && prior.element !== element)
          return { reason: 'pseudo-element' };
        next.push({
          suffix: prior.suffix + suffix,
          element: element || prior.element,
          parts: [...prior.parts, arm],
        });
      }
    }
    branches = next;
  }
  return { branches };
}

export function conditionHint(reason) {
  if (reason === 'pseudo-element')
    return 'Use separate rules for different pseudo-elements.';
  if (reason === 'selector-limit')
    return 'Split the intersection into groups of at most 64 selector branches.';
  if (reason === 'marker')
    return "Declare the marker in the definition's markers list.";
  if (reason === 'relation')
    return 'Use ancestor, parent, descendant, child, sibling-before, previous-sibling, sibling-after or next-sibling.';
  if (reason === 'selector')
    return 'Keep qualifiers on the styled element and put a single pseudo-element last. Write an ancestor as [data-open] & or keep other selectors in a stylesheet.';
  return '';
}
