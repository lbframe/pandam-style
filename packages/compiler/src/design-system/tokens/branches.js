/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the branches of a resolved token value. The policy, the types
 * and the publication read them, so this module stays free of the engine.
 */

import { EMPTY_CONDITION } from '../policy/conditions';

/** The at-rules of a condition tree, sorted. */
export const atRulesOf = (tree) => tree.children.map(({ css }) => css).sort();

/** The branches of a resolved value; a string is one unconditional branch. */
export function branchesOf(value) {
  return typeof value === 'object' && value !== null
    ? value.branches
    : [{ tree: EMPTY_CONDITION, value }];
}

/** The at-rules of a branch as one text, for a diagnostic. */
export function branchLabel(tree) {
  return atRulesOf(tree).join(' and ');
}
