/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-10.1: only a design system with a responsive recipe imports this module.

import { defineSelector } from './recipe.js';
import { invalidSpec, isRecord, select } from './recipe-select.js';
import { selectionError } from './selection-error.js';

/**
 * The selection of each state, from the maps of a selection. A condition that a
 * map leaves out keeps the value of the smaller widths.
 */
function statesOf({ recipeId, responsive }, selected) {
  const names = ['base', ...responsive.conditions];
  const states = names.map(() => Object.create(null));
  for (const axis of Object.keys(selected)) {
    const map = selected[axis];
    if (!isRecord(map)) {
      for (const state of states) state[axis] = map;
      continue;
    }
    const own = (name) => (Object.hasOwn(map, name) ? map[name] : undefined);
    const keys = Object.keys(map);
    const condition = keys.find(
      (key) => key !== 'default' && !names.includes(key),
    );
    const problem =
      condition !== undefined
        ? `cannot use "${condition}"`
        : keys.length === 0
          ? 'is empty'
          : Object.hasOwn(map, 'base') && Object.hasOwn(map, 'default')
            ? 'has both base and default'
            : null;
    if (problem !== null)
      throw selectionError(
        'PMS_UNKNOWN_CONDITION',
        `The map of ${recipeId}.${axis} ${problem}. It takes ${names.join(', ')}.`,
        'recipe.responsive-map',
        { recipeId, axis, condition: condition ?? null, admitted: names },
        { axis, conditions: names },
      );
    let value = own('default');
    names.forEach((name, index) => {
      if (own(name) !== undefined) value = own(name);
      states[index][axis] = value;
    });
  }
  return states;
}

/**
 * One reference for all the states. Its entries hold the classes of a key in
 * each state, and a third item says how they meet an earlier entry of the key:
 *
 *   absent  one class in every state, as in any reference
 *   0       every state has its own class or removal: it replaces the earlier one
 *   1       some states say nothing: there the earlier class stays
 *   2       the same, but the earlier class cannot stay (see `props()`)
 */
function mergeStates(spec, refs) {
  const { classes, exact = [] } = spec.responsive;
  const keys = new Map();
  refs.forEach((ref, state) => {
    for (const [key, className] of ref.entries) {
      if (!keys.has(key)) keys.set(key, Array(refs.length).fill(undefined));
      keys.get(key)[state] = className;
    }
  });
  const entries = Array.from(keys, ([key, own]) => {
    if (own.every((className) => className === own[0])) return [key, own[0]];
    const isExact = exact.includes(key);
    // The class of a later state wins over a plain one of the same form, so the
    // first state needs no range when each of the others has a class. A key of
    // several forms has a copy for the first state where it needs one.
    const names = own.map((className, state) =>
      className == null ||
      (state === 0 &&
        own.every(Boolean) &&
        (!isExact || classes[className]?.[0] === null))
        ? className
        : classes[className]?.[state] ||
          invalidSpec('a class has no copy for a state', {
            recipeId: spec.recipeId,
          }),
    );
    return [
      key,
      names.filter(Boolean).join(' ') || null,
      own.includes(undefined) ? (isExact || own.includes(null) ? 2 : 1) : 0,
    ];
  });
  return Object.freeze({
    ...refs[0],
    entries: Object.freeze(entries.map((entry) => Object.freeze(entry))),
  });
}

function selectByState(spec, selected) {
  if (!Object.values(selected).some((value) => isRecord(value)))
    return select(spec, selected);
  const refs = statesOf(spec, selected).map((state) => select(spec, state));
  if (spec.slotOrder === undefined) return mergeStates(spec, refs);
  return Object.freeze(
    Object.fromEntries(
      spec.slotOrder.map((slot) => [
        slot,
        mergeStates(
          spec,
          refs.map((ref) => ref[slot]),
        ),
      ]),
    ),
  );
}

/** The selector of a recipe that names conditions in `responsive`. */
export function defineResponsiveRecipeSelector(spec) {
  return defineSelector(spec, selectByState);
}
