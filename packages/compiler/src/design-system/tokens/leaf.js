/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - what a token leaf is. The workers read definitions with these
 * predicates, so this module stays free of the policy and engine modules.
 */

import { isBaseCondition } from '../policy/condition-names';
import { tokenPathOf } from './ref';

export const isScalar = (value) =>
  typeof value === 'string' || typeof value === 'number';
export const referenceOf = (value) => tokenPathOf(value, 'author');

/** A record of a definition. A token is a value, never a body to read. */
export const isDefinitionRecord = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  referenceOf(value) == null;

/** The token leaf predicate of every reader of a definition. */
export function isTokenLeaf(entry) {
  return (
    entry !== null &&
    typeof entry === 'object' &&
    (isScalar(entry.value) ||
      typeof entry.ref === 'string' ||
      (Object.hasOwn(entry, 'value') && isConditionalInput(entry.value)))
  );
}

/**
 * Whether the `value` of a token is a condition map, a list of fallback values
 * or a `token()`. A token path may also have a segment named `value`: its node
 * holds tokens, never a bare arm.
 */
export function isConditionalInput(value) {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value) || referenceOf(value) != null) return true;
  const isArm = (arm) =>
    isScalar(arm) || Array.isArray(arm) || referenceOf(arm) != null;
  const keys = Object.keys(value);
  if (keys.some((key) => isBaseCondition(key) && isArm(value[key])))
    return true;
  return (
    !isTokenLeaf(value) &&
    keys.some((key) => isArm(value[key]) || isConditionalInput(value[key]))
  );
}
