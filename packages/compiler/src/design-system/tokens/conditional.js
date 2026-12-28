/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - conditional token values (CE-03.3).
 *
 * A token value is a scalar or the condition map of styles. A resolved value
 * is a string, or `{ branches: [{ tree, value }] }`: canonical conditions and
 * literals, the first one unconditional. The LAST branch that matches gives the
 * value. Nothing here runs for a definition that has only scalar values.
 */

import getPriority from '../../engine/ordering/property-priorities';
import {
  compareWidthSortKeys,
  widthSortKeyForChain,
} from '../../engine/ordering/rules';
import {
  conditionKey,
  EMPTY_CONDITION,
  impliesCondition,
  joinConditions,
  meetConditions,
} from '../policy/conditions';
import { isBaseCondition, MAX_CONDITIONS } from '../policy/condition-names';
import { tokenPathOf } from './ref';
import { atRuleChain } from './vars-utils';

export const MAX_BRANCHES = MAX_CONDITIONS ** 2;

const isScalar = (value) =>
  typeof value === 'string' || typeof value === 'number';
const referenceOf = (value) => tokenPathOf(value, 'author');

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
 * Whether the `value` of a token is a condition map or a `token()`. A token
 * path may also have a segment named `value`: its node holds tokens, never a
 * bare arm.
 */
export function isConditionalInput(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return false;
  if (referenceOf(value) != null) return true;
  const isArm = (arm) => isScalar(arm) || referenceOf(arm) != null;
  const keys = Object.keys(value);
  if (keys.some((key) => isBaseCondition(key) && isArm(value[key])))
    return true;
  return (
    !isTokenLeaf(value) &&
    keys.some((key) => isArm(value[key]) || isConditionalInput(value[key]))
  );
}

/**
 * The arms of a token value, in the order in which they apply:
 * `{ conditions, tree, value, ref, path }`. `treeOf(name)` gives the tree of a
 * declared condition. `refuse(reason, path)` records a refusal; `path` holds
 * `{ name, index }` steps. `widths` keeps what was read of the queries.
 */
export function conditionArms(input, { treeOf, refuse, widths }) {
  const arms = [];
  const visit = (value, tree, path) => {
    const ref = referenceOf(value);
    if (ref != null || isScalar(value)) {
      const conditions = path
        .map(({ name }) => name)
        .filter((name) => !isBaseCondition(name));
      arms.push({
        conditions,
        tree,
        value: ref == null ? value : null,
        ref,
        path,
      });
      return;
    }
    const keys =
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value)
        : [];
    if (keys.length === 0) {
      refuse('shape', path);
      return;
    }
    keys.forEach((name, index) => {
      const next = [...path, { name, index }];
      if (path.length >= MAX_CONDITIONS) {
        refuse('depth', next);
      } else if (isBaseCondition(name)) {
        if (keys.slice(0, index).some(isBaseCondition))
          refuse('duplicate', next);
        else visit(value[name], tree, next);
      } else {
        const own = treeOf(name);
        if (own == null) {
          refuse('unknown', next);
        } else if (
          own.children.some(({ kind }) => !['media', 'supports'].includes(kind))
        ) {
          refuse('condition-kind', next);
        } else {
          const joined =
            tree === EMPTY_CONDITION
              ? { tree: own }
              : joinConditions([tree, own]);
          if (joined.tree == null) refuse(joined.problem.reason, next);
          else visit(value[name], joined.tree, next);
        }
      }
    });
  };
  visit(input, EMPTY_CONDITION, []);
  if (!arms.some(({ tree }) => tree === EMPTY_CONDITION))
    refuse('no-default', []);
  return orderArms(arms, widths);
}

// The order of overlapping style rules: the weight of the at-rules, then the
// pixel width. The written order decides between the others.
function orderArms(arms, widths) {
  if (arms.length < 2) return arms;
  const chains = new Map(arms.map((arm) => [arm, atRulesOf(arm.tree)]));
  const weights = new Map(
    arms.map((arm) => [
      arm,
      chains.get(arm).reduce((sum, rule) => sum + getPriority(rule), 0),
    ]),
  );
  // Reading a width parses the query: once for each chain, and only for a tie.
  const widthOf = (arm) => {
    const chain = chains.get(arm);
    const id = chain.join('{');
    if (!widths.has(id)) widths.set(id, widthSortKeyForChain(chain));
    return widths.get(id);
  };
  // The sort is stable.
  return [...arms].sort(
    (a, b) =>
      weights.get(a) - weights.get(b) ||
      compareWidthSortKeys(widthOf(a), widthOf(b)),
  );
}

const atRulesOf = (tree) => tree.children.map(({ css }) => css).sort();

/**
 * The resolved value of ordered arms. `resolve(ref, arm)` gives the resolved
 * value of a token. An arm keeps its place, whatever its target holds. `intern`
 * makes equal values identical.
 */
export function resolveArms(arms, resolve, refuse, intern) {
  let branches = [];
  for (const arm of arms) {
    const target = arm.ref == null ? String(arm.value) : resolve(arm.ref, arm);
    for (const { tree, value } of branchesOf(target)) {
      const met = meetConditions(arm.tree, tree);
      if (met.tree == null) {
        if (met.problem.reason === 'contradiction') continue;
        refuse(met.problem.reason, arm.path);
        continue;
      }
      // A later branch that matches whenever an earlier one does hides it.
      branches = branches.filter(
        (earlier) => !impliesCondition(earlier.tree, met.tree),
      );
      branches.push({ tree: met.tree, value });
      if (branches.length > MAX_BRANCHES) refuse('branch-limit', arm.path);
    }
  }
  if (branches.length === 1) return branches[0].value;
  const key = JSON.stringify(
    branches.map(({ tree, value }) => [conditionKey(tree), value]),
  );
  if (!intern.has(key)) intern.set(key, { branches });
  return intern.get(key);
}

/** The arms of a declaration that refer to a token. */
export function referringArms(declaration) {
  return (declaration.branches ?? [declaration]).filter(
    ({ ref }) => ref != null,
  );
}

/** The branches of a resolved value; a string is one unconditional branch. */
export function branchesOf(value) {
  return typeof value === 'object' && value !== null
    ? value.branches
    : [{ tree: EMPTY_CONDITION, value }];
}

/** The input of the variable engine: a string, or at-rule chains in order. */
export function variableValueOf(value) {
  if (typeof value !== 'object') return value;
  return Object.fromEntries(
    value.branches.map((branch, index) => [
      index === 0 ? 'default' : atRuleChain(atRulesOf(branch.tree)),
      branch.value,
    ]),
  );
}

/** The at-rules of a branch as one text, for a diagnostic. */
export function branchLabel(tree) {
  return atRulesOf(tree).join(' and ');
}
