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
 * first, so that a guard does not change the order of the states it guards. An
 * attribute that must hold is heavier than each of them (#530).
 */

import { withoutStrings } from './rule-text';

export const PSEUDO_CLASS_PRIORITIES = {
  ':is': 40,
  ':where': 40,
  ':not': 40,
  ':has': 45,
  ':dir': 50,
  ':lang': 51,
  ':first-child': 52,
  ':first-of-type': 53,
  ':last-child': 54,
  ':last-of-type': 55,
  ':only-child': 56,
  ':only-of-type': 57,
  ':nth-child': 60,
  ':nth-last-child': 61,
  ':nth-of-type': 62,
  ':nth-last-of-type': 63, // 'nth-last-of-type' is the same priority as 'nth-of-type
  ':empty': 70,
  ':link': 80,
  ':any-link': 81,
  ':local-link': 82,
  ':target-within': 83,
  ':target': 84,
  ':visited': 85,
  ':enabled': 91,
  ':required': 93,
  ':optional': 94,
  ':read-only': 95,
  ':read-write': 96,
  ':placeholder-shown': 97,
  ':in-range': 98,
  ':out-of-range': 99,
  ':default': 100,
  ':checked': 101,
  ':indeterminate': 101,
  ':blank': 102,
  ':valid': 103,
  ':invalid': 104,
  ':user-invalid': 105,
  ':autofill': 110,
  ':picture-in-picture': 120,
  ':modal': 121,
  ':fullscreen': 122,
  ':paused': 123,
  ':playing': 124,
  ':current': 125,
  ':past': 126,
  ':future': 127,
  ':hover': 130,
  ':focus-within': 140,
  ':focus': 150,
  ':focus-visible': 160,
  ':active': 170,
  // CE-07.3: above every interaction, as `[aria-disabled]` is. StyleX: 92.
  ':disabled': 175,
};

// Among the states that must hold, an attribute: above every pseudo-class, and in
// a relationship below the next relationship.
export const ATTRIBUTE_STATE_PRIORITY = 180;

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
    else if (part[0] === '[')
      arm[arm.length - 1].push({ name: '[', list: null });
    else if (/^:[^:]/.test(part))
      arm[arm.length - 1].push({ name: part.toLowerCase(), list: null });
    else arm[arm.length - 1].push(null);
  }
  // Spaces around a list open an empty compound.
  return arms.map((arm) => arm.filter((compound) => compound.length > 0));
}

// Two attributes say no more than one: their text decides, as for one alone.
const heavyFirst = (weights) =>
  weights
    .filter(
      (w, i) => w !== ATTRIBUTE_STATE_PRIORITY || weights.indexOf(w) === i,
    )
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
  if (name === '[') return { own: [ATTRIBUTE_STATE_PRIORITY], related: [] };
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

/**
 * One of the arms must hold: a list weighs as its heaviest one. An attribute that
 * one arm does not have need not hold, so the pseudo-classes decide there.
 */
function statesOfList(arms) {
  const all = arms.map(statesOfArm);
  const must = (side) => {
    const isHeld = all.every((arm) =>
      arm[side].includes(ATTRIBUTE_STATE_PRIORITY),
    );
    return (weight) => isHeld || weight !== ATTRIBUTE_STATE_PRIORITY;
  };
  const [own, related] = [must('own'), must('related')];
  return all
    .map((arm) => ({
      own: arm.own.filter(own),
      related: arm.related.filter(related),
    }))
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

const statesOf = (selector) => statesOfList(parse(selector.match(PART) ?? []));

/** What a selector compares by, before its text. */
export function stateKey(selector) {
  return keyOf(statesOf(selector));
}

/** Whether the element that a selector matches must have an attribute. */
export function holdsAttribute(selector) {
  return (
    selector.includes('[') &&
    statesOf(selector).own.includes(ATTRIBUTE_STATE_PRIORITY)
  );
}
