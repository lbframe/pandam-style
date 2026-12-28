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
  if (reason === 'selector')
    return 'Keep qualifiers on the styled element and put a single pseudo-element last. Write an ancestor as [data-open] & or keep other selectors in a stylesheet.';
  return '';
}
