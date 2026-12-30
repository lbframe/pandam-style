/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the order of two selectors of equal weight (CE-07.3).
 *
 * A guard hides a state from the weights: `:hover:not(:disabled)` and
 * `:active:not(:disabled)` both weigh 40. The key of a selector is therefore the
 * weights of the pseudo-classes that must hold for it to match, the heaviest
 * first, so that a guard does not change the order of the states it guards.
 */

import { PSEUDO_CLASS_PRIORITIES } from './property-priorities';
import { withoutStrings } from './rule-text';

const PART =
  /\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]|::?[\w-]+\(?|\(|\)|,|\s*[>~+]\s*|\s+|[^\s>~+(),:[\]]+/g;
const COMBINATOR = /^\s*[>~+]?\s*$/;
const NOTHING = { own: [], related: [] };

/** What a global rule has instead of a class (`engine/lowering/globals.js`). */
export const GLOBAL_SUBJECT = /^:where\([^()]*\)/;

/** The selectors of a rule, one list, without the class or elements of the rule. */
export function selectorOf(rule, marks = withoutStrings(rule)) {
  let start = 0;
  while (rule[start] === '@') start = marks.indexOf('{', start) + 1;
  // The rules for vendor and recent selectors repeat one declaration block.
  const last = marks.lastIndexOf('{');
  const block = rule.slice(last, marks.indexOf('}', last) + 1);
  const selector = rule
    .slice(start, last + block.length)
    .split(block)
    .slice(0, -1)
    .join(', ');
  const own = (GLOBAL_SUBJECT.exec(selector) ?? /\.[\w-]+/.exec(selector))?.[0];
  return own === undefined ? selector : selector.split(own).join('');
}

/** A selector list: its arms, each one its compounds, each one its parts. */
function parse(parts) {
  const arms = [[[]]];
  while (parts.length > 0) {
    const part = parts.shift();
    if (part === ')') break;
    const arm = arms[arms.length - 1];
    if (part === ',') arms.push([[]]);
    else if (part.endsWith('(')) {
      arm[arm.length - 1].push({
        name: part.slice(0, -1).toLowerCase(),
        list: parse(parts),
      });
    } else if (COMBINATOR.test(part)) arm.push([]);
    else if (/^:[^:]/.test(part))
      arm[arm.length - 1].push({ name: part.toLowerCase(), list: null });
    else arm[arm.length - 1].push(null);
  }
  // Spaces around a list open an empty compound.
  return arms.map((arm) => arm.filter((compound) => compound.length > 0));
}

const heavyFirst = (weights) =>
  [...weights]
    .sort((a, b) => b - a)
    .map((weight) => String(weight).padStart(3, '0'))
    .join('');
const keyOf = ({ own, related }) => `${heavyFirst(own)} ${heavyFirst(related)}`;

const joined = (all) => ({
  own: all.flatMap(({ own }) => own),
  related: all.flatMap(({ related }) => related),
});
const asRelated = ({ own, related }) => ({
  own: [],
  related: [...own, ...related],
});

/** The states that must hold for one part of a compound. */
function statesOfPart(part) {
  if (part === null) return NOTHING;
  const { name, list } = part;
  if (name === ':not') return statesOfNone(list);
  if (name === ':has') return asRelated(statesOfList(list));
  // `:is()` and `:where()` say nothing but their list. The list of the others
  // is a number, a language, or a number `of` a selector.
  const own =
    name === ':is' || name === ':where'
      ? []
      : [PSEUDO_CLASS_PRIORITIES[name] ?? 40];
  return list === null
    ? { own, related: [] }
    : joined([{ own, related: [] }, statesOfList(list)]);
}

/** One arm: its last compound is the element, the others are around it. */
function statesOfArm(arm) {
  return joined(
    arm.map((compound, i) => {
      const states = joined(compound.map(statesOfPart));
      return i === arm.length - 1 ? states : asRelated(states);
    }),
  );
}

/** One of the arms must hold: a list weighs as its heaviest one. */
function statesOfList(arms) {
  return arms
    .map(statesOfArm)
    .reduce((a, b) => (keyOf(b) > keyOf(a) ? b : a), NOTHING);
}

/** No arm holds. Only an arm that is itself a negation then says a state. */
function statesOfNone(arms) {
  return joined(
    arms.map((arm) => {
      const part = arm.length === 1 && arm[0].length === 1 ? arm[0][0] : null;
      if (part?.name === ':not') return statesOfList(part.list);
      if (part?.name === ':is' || part?.name === ':where')
        return statesOfNone(part.list);
      return NOTHING;
    }),
  );
}

/** What a selector compares by, before its text. */
export function stateKey(selector) {
  return keyOf(statesOfList(parse(selector.match(PART) ?? [])));
}
