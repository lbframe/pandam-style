/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

'use strict';

import type { EngineOptions, InjectableStyle } from '../../types';
import { defaultOptions } from '../../ordering/defaults';

import {
  recentSelectors,
  selectorProduct,
} from '../../../design-system/policy/condition-names';
import generateLtr from '../direction/generate-ltr';
import generateRtl from '../direction/generate-rtl';
import getPriority from '../../ordering/property-priorities';

const THUMB_VARIANTS = [
  '::-webkit-slider-thumb',
  '::-moz-range-thumb',
  '::-ms-thumb',
];

// `shared` selectors are listed by what they need; each `vendor` one is alone.
type SelectorBucket = {
  shared: Map<string, Array<string>>,
  vendor: Array<string>,
};

// Vendor and recent selectors must be independent rules. An unsupported one
// would otherwise invalidate the whole list in browsers that reject it.
function groupSelectors(
  className: string,
  base: string,
  pseudos: $ReadOnlyArray<string>,
  isGlobal: boolean,
): Map<number, SelectorBucket> {
  const { branches } = selectorProduct(pseudos);
  if (branches == null) throw new Error('Unvalidated selector intersection');
  const groups = new Map<number, SelectorBucket>();
  for (const { suffix, element, parts } of branches) {
    // Preserve the original boundaries between nested conditions. A compound
    // selector can have a different priority from the sum of its components.
    const priority = parts.reduce((sum, arm) => sum + getPriority(arm), 0);
    let group = groups.get(priority);
    if (!group) {
      // Level 3 needs nothing and stays first.
      group = { shared: new Map([['', []]]), vendor: [] };
      groups.set(priority, group);
    }
    const selector = isGlobal
      ? base + (suffix === '' ? '' : `:where(${suffix})`)
      : base + (suffix.includes(':where(') ? '.' + className : '') + suffix;
    if (element === '::thumb') {
      for (const variant of THUMB_VARIANTS)
        group.vendor.push(selector + variant);
    } else if (element.startsWith('::-')) group.vendor.push(selector + element);
    else {
      const needs = recentSelectors(selector + element);
      const list = group.shared.get(needs);
      if (list) list.push(selector + element);
      else group.shared.set(needs, [selector + element]);
    }
  }
  return groups;
}

export function generateCSSRule(
  className: string,
  key: string,
  value: string | $ReadOnlyArray<string>,
  pseudos: $ReadOnlyArray<string>,
  atRules: $ReadOnlyArray<string>,
  constRules: $ReadOnlyArray<string>,
  options: EngineOptions = defaultOptions,
): InjectableStyle {
  const pairs: $ReadOnlyArray<[string, string]> = Array.isArray(value)
    ? value.map((eachValue) => [key, eachValue])
    : [[key, value]];

  return generateDeclarationRule(
    className,
    key,
    pairs,
    pseudos,
    atRules,
    constRules,
    options,
  );
}

export function generateDeclarationRule(
  className: string,
  key: string,
  pairs: $ReadOnlyArray<[string, string]>,
  pseudos: $ReadOnlyArray<string>,
  atRules: $ReadOnlyArray<string>,
  constRules: $ReadOnlyArray<string>,
  options: EngineOptions,
): InjectableStyle {
  const ltrPairs = pairs.map((pair) => generateLtr(pair, options));
  const ltrDecls = ltrPairs.map((pair) => pair.join(':')).join(';');

  const rtlDecls = pairs
    .map((pair) => generateRtl(pair, options))
    .filter(Boolean)
    .map((pair) => pair.join(':'))
    .join(';');

  const wrappers = atRules.concat(constRules);
  // CE-09.1: a global rule has elements instead of a class.
  const { subject } = options;
  const base = subject ?? ('.' + className).repeat(wrappers.length + 1);
  const priority =
    getPriority(key) +
    atRules.map(getPriority).reduce((a, b) => a + b, 0) +
    constRules.map(getPriority).reduce((a, b) => a + b, 0);
  const wrap = (css: string) =>
    wrappers.reduce((rule, at) => `${at}{${rule}}`, css);
  if (!pseudos.length) {
    return {
      priority,
      ltr: wrap(`${base}{${ltrDecls}}`),
      rtl: rtlDecls ? wrap(`${base}{${rtlDecls}}`) : null,
    };
  }
  const groups = groupSelectors(className, base, pseudos, subject != null);
  const rules: Array<InjectableStyle> = [];
  for (const [weight, { shared, vendor }] of groups) {
    const selectorGroups = [
      ...Array.from(shared.values()).filter((list) => list.length > 0),
      ...vendor.map((selector) => [selector]),
    ];
    const count = selectorGroups.reduce((n, list) => n + list.length, 0);
    const render = (decls: string) =>
      wrap(
        selectorGroups
          .map((selectors) => `${selectors.join(', ')}{${decls}}`)
          .join(''),
      );
    rules.push({
      priority: priority + weight,
      ltr: render(ltrDecls),
      rtl: rtlDecls ? render(rtlDecls) : null,
      ...(groups.size > 1 || count > 1
        ? { selectorGroups, selectorConditions: pseudos }
        : {}),
    });
  }
  return rules.length === 1
    ? rules[0]
    : { ...rules[0], additionalRules: rules.slice(1) };
}
