/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the ordered values of a token (CE-07.3).
 *
 * A browser accepts any text in a custom property, so two declarations of one
 * variable never fall back: the last one always stays. Each value after the
 * first is therefore a branch under an `@supports` that declares the value
 * itself, and the last branch that matches gives the value, as for every
 * conditional token (`tokens/conditional.js`).
 */

import {
  conditionKey,
  EMPTY_CONDITION,
  joinConditions,
} from '../policy/conditions';
import { count } from '../../observability/metrics';
import { isScalar } from './leaf';

export const MAX_FALLBACKS = 8;

/**
 * The branches of `list`, or null after a refusal. `inspect(value)` gives the
 * S1 result of a text, `propertyFor(text)` the CSS property whose declaration
 * tests it, or null. `refuse(reason, index, unsafe)` records a refusal.
 */
export function fallbackBranches(list, { inspect, propertyFor, refuse }) {
  count('fallback_lists');
  if (list.length < 2 || list.length > MAX_FALLBACKS) {
    refuse('fallback-count', null);
    return null;
  }
  const seen = new Set();
  const branches = [];
  Array.from(list).forEach((member, index) => {
    if (!isScalar(member)) return refuse('fallback-member', index);
    const { unsafe } = inspect(member);
    if (unsafe != null) return refuse(null, index, unsafe);
    const value = String(member);
    const property = propertyFor(value);
    if (property == null) return refuse('fallback-value', index);
    const test = `@supports (${property}: ${value.trim()})`;
    const { tree } = joinConditions([
      { children: [{ kind: 'supports', css: test }] },
    ]);
    // The key ignores the spaces that CSS ignores.
    const key = conditionKey(tree);
    if (seen.has(key)) return refuse('fallback-duplicate', index);
    seen.add(key);
    branches.push({ tree: index === 0 ? EMPTY_CONDITION : tree, value });
  });
  return branches.length === list.length ? branches : null;
}
