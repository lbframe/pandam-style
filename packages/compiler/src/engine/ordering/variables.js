/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

/**
 * Which variables of tokens the stylesheet declares (CE-12.3): those that
 * something reads. The name of a variable is a digest that only two outputs
 * hold: a rule, and the code of a page that keeps `token()` in a constant. So a
 * name that is in neither has no reader, whatever runs. In a rule each `--name`
 * counts, not only `var(--name)`: a condition can hold a style query.
 */

import type { InjectableStyle, VariableRule } from '../types';

import { renderVarRule } from '../../design-system/tokens/vars-utils';

const NAME = /--[A-Za-z_][\w-]*/g;
const NONE: $ReadOnlyArray<string> = Object.freeze([]);

/** The names of variables that a text holds, each one once. */
export function variableNames(text: string): $ReadOnlyArray<string> {
  if (!text.includes('--')) return NONE;
  const names = text.match(NAME);
  return names == null ? NONE : [...new Set(names)];
}

/** The names that a rule reads. The rules of the tokens declare, and read none. */
export function variablesReadBy(rule: InjectableStyle): $ReadOnlyArray<string> {
  return rule.variables == null
    ? variableNames(rule.ltr + (rule.rtl ?? ''))
    : NONE;
}

/**
 * The variables that stay, of those that the rules of the tokens declare. The
 * value of one can hold the name of another.
 */
export function liveVariables(
  rules: $ReadOnlyArray<VariableRule>,
  isRead: (name: string) => boolean,
): Set<string> {
  const live = new Set<string>();
  const chained = [];
  for (const { declarations } of rules)
    for (const declaration of declarations) {
      const end = declaration.indexOf(':');
      const name = declaration.slice(0, end);
      if (isRead(name)) live.add(name);
      if (declaration.includes('--', end))
        chained.push([name, variableNames(declaration.slice(end))]);
    }
  for (let size = -1; size !== live.size; ) {
    size = live.size;
    for (const [name, names] of chained)
      if (live.has(name)) for (const other of names) live.add(other);
  }
  return live;
}

/** The same answer from a whole project: its rules, and the names in its code. */
export function liveVariablesOf(
  rules: $ReadOnlyArray<$ReadOnly<[string, InjectableStyle, number]>>,
  namesInCode: Iterable<string>,
): Set<string> {
  const read = new Set(namesInCode);
  const declaring = [];
  for (const [, rule] of rules) {
    if (rule.variables != null) declaring.push(rule.variables);
    for (const name of variablesReadBy(rule)) read.add(name);
  }
  return liveVariables(declaring, (name) => read.has(name));
}

/** The text of a rule of the tokens with these variables, or null without one. */
export function renderLiveVariables(
  { selector, level, atRule, declarations }: VariableRule,
  live: $ReadOnlySet<string>,
): string | null {
  const kept = declarations.filter((text) =>
    live.has(text.slice(0, text.indexOf(':'))),
  );
  return kept.length === 0
    ? null
    : renderVarRule(selector, { level, atRule, declarations: kept });
}
