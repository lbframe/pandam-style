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

import { selectorProduct } from '../../../design-system/policy/condition-names';
import generateLtr from '../direction/generate-ltr';
import generateRtl from '../direction/generate-rtl';
import getPriority from '../../ordering/property-priorities';

const THUMB_VARIANTS = [
  '::-webkit-slider-thumb',
  '::-moz-range-thumb',
  '::-ms-thumb',
];

function buildNestedCSSRule(
  className: string,
  decls: string,
  pseudos: $ReadOnlyArray<string>,
  atRules: $ReadOnlyArray<string>,
  constRules: $ReadOnlyArray<string>,
): string {
  const combinedAtRules = atRules.concat(constRules);
  const base = ('.' + className).repeat(combinedAtRules.length + 1);
  if (!pseudos.length) {
    return combinedAtRules.reduce(
      (rule, at) => `${at}{${rule}}`,
      `${base}{${decls}}`,
    );
  }
  const { branches } = selectorProduct(pseudos);
  if (branches == null) throw new Error('Unvalidated selector intersection');
  const selectors: Array<string> = [];
  const vendor: Array<string> = [];
  for (const { suffix, element } of branches) {
    const selector =
      base + (suffix.includes(':where(') ? '.' + className : '') + suffix;
    // Keep vendor-specific selectors in independent rules. A browser that
    // rejects one selector would otherwise discard the entire selector list.
    if (element === '::thumb') {
      for (const variant of THUMB_VARIANTS) vendor.push(selector + variant);
    } else if (element.startsWith('::-')) vendor.push(selector + element);
    else selectors.push(selector + element);
  }
  const rules = selectors.length ? [selectors.join(', '), ...vendor] : vendor;
  return combinedAtRules.reduce(
    (rule, at) => `${at}{${rule}}`,
    rules.map((selector) => `${selector}{${decls}}`).join(''),
  );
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

  const ltrRule = buildNestedCSSRule(
    className,
    ltrDecls,
    pseudos,
    atRules,
    constRules,
  );
  const rtlRule = !rtlDecls
    ? null
    : buildNestedCSSRule(className, rtlDecls, pseudos, atRules, constRules);

  const priority =
    getPriority(key) +
    pseudos.map(getPriority).reduce((a, b) => a + b, 0) +
    atRules.map(getPriority).reduce((a, b) => a + b, 0) +
    constRules.map(getPriority).reduce((a, b) => a + b, 0);

  return { priority, ltr: ltrRule, rtl: rtlRule };
}
