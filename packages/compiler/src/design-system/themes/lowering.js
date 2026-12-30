/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

import type { EngineOptions, InjectableStyle } from '../../engine/types';

import createHash from '../../engine/atomic/hash';
import {
  collectVarRules,
  renderVarRule,
  varRulePriority,
} from '../tokens/vars-utils';
import { isCSSType } from '../tokens/types';
import { defaultOptions } from '../../engine/ordering/defaults';

// It takes an object of variables with their values and the original set of variables to override
// and returns a hashed className with variables overrides.
//
export default function projectTheme(
  themeVars: { +__varGroupHash__: string, +[string]: string },
  variables: { +[string]: string | { +default: string, +[string]: string } },
  options?: EngineOptions,
): [{ $$css: true, +[string]: string }, { [string]: InjectableStyle }] {
  if (typeof themeVars.__varGroupHash__ !== 'string') {
    throw new Error(
      'Can only override variables theme created with defineVars().',
    );
  }

  const { classNamePrefix } = { ...defaultOptions, ...options };

  const rules: Map<string, $FlowFixMe> = new Map();

  // Sort the set of variables to get a consistent unique hash value
  const sortedKeys = Object.keys(variables).sort();

  for (const key of sortedKeys) {
    const value = isCSSType(variables[key])
      ? variables[key].value
      : variables[key];
    const nameHash = themeVars[key].slice(6, -1);
    collectVarRules(key, { nameHash, value }, rules);
  }

  // The class is a hash of the rules in a stable order, the unconditional one
  // first. A level is part of the hash, since it is part of the meaning.
  const ordered = [...rules].sort(
    ([a, { level: first }], [b, { level: second }]) =>
      first - second || (a < b ? -1 : 1),
  );
  const textForHash = ordered
    .map(([, rule]) =>
      rule.level === 0
        ? `default{${rule.declarations.join('')}}`
        : `${rule.level}:${renderVarRule('', rule)}`,
    )
    .join('');

  const overrideClassName = classNamePrefix + createHash(textForHash);

  const stylesToInject: { [string]: InjectableStyle } = {};

  for (const [id, rule] of ordered) {
    const suffix = rule.level === 0 ? '' : `-${createHash(id)}`;
    const selector = `.${overrideClassName}, .${overrideClassName}:root`;
    stylesToInject[overrideClassName + suffix] = {
      ltr: renderVarRule(selector, rule),
      priority: varRulePriority(0.5, rule.level),
      rtl: null,
      variables: { selector, ...rule },
    };
  }

  const themeClass = `${overrideClassName} ${themeVars.__varGroupHash__}`;

  return [
    {
      [themeVars.__varGroupHash__]: themeClass,
      $$css: true,
    },
    stylesToInject,
  ];
}
