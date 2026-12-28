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
  listSafe,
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

// `standard` selectors share one rule; each `vendor` one gets its own.
type SelectorBucket = { standard: Array<string>, vendor: Array<string> };

// Vendor and recent selectors must be independent rules. An unsupported one
// would otherwise invalidate the whole list in browsers that reject it.
function groupSelectors(
  className: string,
  base: string,
  pseudos: $ReadOnlyArray<string>,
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
      group = { standard: [], vendor: [] };
      groups.set(priority, group);
    }
    const selector =
      base + (suffix.includes(':where(') ? '.' + className : '') + suffix;
    if (element === '::thumb') {
      for (const variant of THUMB_VARIANTS)
        group.vendor.push(selector + variant);
    } else if (listSafe(selector + element))
      group.standard.push(selector + element);
    else group.vendor.push(selector + element);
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
  const base = ('.' + className).repeat(wrappers.length + 1);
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
  const groups = groupSelectors(className, base, pseudos);
  const rules: Array<InjectableStyle> = [];
  for (const [weight, { standard, vendor }] of groups) {
    const selectorGroups = vendor.map((selector) => [selector]);
    if (standard.length) selectorGroups.unshift(standard);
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
      ...(groups.size > 1 || standard.length + vendor.length > 1
        ? { selectorGroups, selectorConditions: pseudos }
        : {}),
    });
  }
  return rules.length === 1
    ? rules[0]
    : { ...rules[0], additionalRules: rules.slice(1) };
}
