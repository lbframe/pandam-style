/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

import type { CSSType } from './types';

// The keys of a map are `default` and at-rules, or chains of them
// (`atRuleChain`), in the order in which they apply: the last one that matches
// gives the value.
export type VarsConfigValue =
  | string
  | $ReadOnly<{ default: VarsConfigValue, [string]: VarsConfigValue }>;

export type VarsConfig = $ReadOnly<{
  [string]: VarsConfigValue | CSSType<>,
}>;

type VarsRule = {
  +level: number,
  +atRule: string,
  +declarations: Array<string>,
};

const SPLIT_TOKEN = '__$$__';

export function atRuleChain(atRules: $ReadOnlyArray<string>): string {
  return [...atRules].sort().join(SPLIT_TOKEN);
}

/**
 * Adds the declarations of one variable. Its values take successive levels,
 * so the order of each variable holds whatever the others use. Level 0 is the
 * unconditional value.
 */
export function collectVarRules(
  key: string,
  { nameHash, value }: { +nameHash: string, +value: VarsConfigValue },
  rules: Map<string, VarsRule>,
): void {
  let level = 0;
  const visit = (current: VarsConfigValue, atRules: Array<string>): void => {
    if (typeof current === 'string' || typeof current === 'number') {
      const atRule = atRuleChain(atRules);
      const id =
        atRules.length === 0 ? 'default' : `${++level}${SPLIT_TOKEN}${atRule}`;
      let rule = rules.get(id);
      if (rule == null) {
        rule = { level, atRule, declarations: [] };
        rules.set(id, rule);
      }
      rule.declarations.push(`--${nameHash}:${String(current)};`);
      return;
    }
    // $FlowFixMe[invalid-compare]
    if (current == null) return;
    if (current.default === undefined) {
      throw new Error('Default value is not defined for ' + key + ' variable.');
    }
    visit(current.default, atRules);
    for (const atRule of Object.keys(current)) {
      if (atRule !== 'default') visit(current[atRule], [...atRules, atRule]);
    }
  };
  visit(value, []);
}

/** A rule in its at-rules. */
export function renderVarRule(
  selector: string,
  { level, atRule, declarations }: VarsRule,
): string {
  const rule = `${selector}{${declarations.join('')}}`;
  return level === 0
    ? rule
    : atRule
        .split(SPLIT_TOKEN)
        .reduce((inner, prelude) => `${prelude}{${inner}}`, rule);
}

// A list has at most 64 values, so no base level reaches the first level of a
// theme (0.5), and no theme level reaches an ordinary rule.
export function varRulePriority(first: number, level: number): number {
  return first + level / 10000;
}

export function getDefaultValue(value: VarsConfigValue): ?string {
  if (typeof value === 'string' || typeof value === 'number') {
    return value.toString();
  }
  if (value == null) {
    return null;
  }
  return getDefaultValue(value.default);
}
