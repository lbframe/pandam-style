/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the place of a global rule in the cascade (CE-09.1).
 *
 * The rules are those of `lowerAtomicStyles`, on `:where(...)` instead of a
 * class. A class has a priority of 1,000 or more, and the rules below 1,000 are
 * the first group of the stylesheet: the first layer when layers are native, no
 * added specificity when they are lowered. Token variables are below 1.
 */

import { lowerAtomicStyles } from '../index';

/** The first priority of each place. A place holds the weights of styles / 1,000. */
export const GLOBAL_PLACES = Object.freeze({ reset: 1, rules: 500 });

// The direction is that of the root, as for classes. It is inside `:where()`:
// an ancestor selector would add specificity and never match the root itself.
const DIRECTIONS = {
  ltr: ":where(html:not([dir='rtl']), html:not([dir='rtl']) *)",
  rtl: ":where(html[dir='rtl'], html[dir='rtl'] *)",
};

// A shorthand under an attribute weighs as much as a bare physical longhand. For
// a class the attribute then decides, as the more specific selector.
const weightOf = ({ ltr, priority }, subject) =>
  ltr.startsWith(`${subject}{`) ? priority : priority + 0.5;

function bothDirections(rule, subject) {
  const on = (side) => (text) =>
    text.split(subject).join(subject + DIRECTIONS[side]);
  const { ltr, rtl, selectorGroups } = rule;
  return {
    ...rule,
    ltr: on('ltr')(ltr) + on('rtl')(rtl),
    rtl: null,
    ...(selectorGroups == null
      ? {}
      : {
          selectorGroups: ['ltr', 'rtl'].flatMap((side) =>
            selectorGroups.map((group) => group.map(on(side))),
          ),
        }),
  };
}

/** The `lower` of `compileStyles` for the elements of `subject`. */
export function globalLowering(subject, place) {
  return (normalized, options) => {
    const [compiled, injected, classPaths] = lowerAtomicStyles(normalized, {
      ...options,
      subject,
    });
    const rules = {};
    for (const [key, rule] of Object.entries(injected))
      rules[`${place}${subject}${key}`] = {
        ...(rule.rtl == null ? rule : bothDirections(rule, subject)),
        priority: GLOBAL_PLACES[place] + weightOf(rule, subject) / 1000,
      };
    return [compiled, rules, classPaths];
  };
}
