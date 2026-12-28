/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

import type { EngineOptions, RawStyles, TStyleValue } from '../../types';

import flatMapExpandedShorthands from './index';
import { coveredShorthandsOf } from '../../../design-system/policy/descriptors';
import { createShortHash } from '../hash';
import { CompositeValue } from './CompositeValue';
import { lastMediaQueryWinsTransform } from '../../ordering/media-query/media-query-transform';
import * as messages from '../messages';

import {
  NullPreRule,
  PreRule,
  PreRuleSet,
  type AnyPreRule,
  type IPreRule,
} from './PreRule';

export function flattenRawStyleObject(
  style: RawStyles,
  options: EngineOptions,
  losses?: Set<string>,
): $ReadOnlyArray<$ReadOnly<[string, IPreRule]>> {
  let processedStyle = style;
  try {
    processedStyle = options.enableMediaQueryOrder
      ? lastMediaQueryWinsTransform(style)
      : style;
  } catch (error) {
    throw new Error(messages.INVALID_MEDIA_QUERY_SYNTAX);
  }
  return _flattenRawStyleObject(processedStyle, [], options, losses);
}

export function _flattenRawStyleObject(
  style: RawStyles,
  keyPath: $ReadOnlyArray<string>,
  options: EngineOptions,
  losses?: Set<string>,
): Array<$ReadOnly<[string, AnyPreRule]>> {
  const flattened: Array<$ReadOnly<[string, AnyPreRule]>> = [];
  const alternate =
    options.styleResolution === 'application-order' ||
    options.styleResolution === 'legacy-expand-shorthands';
  const ordered = alternate ? new Map<string, number>() : null;
  if (ordered) {
    for (const key in style) {
      if (style[key] instanceof CompositeValue) {
        const scope = coveredShorthandsOf(key);
        if (scope) ordered.set(scope.group, 0);
      }
    }
  }
  const nativeGroups = alternate ? new Map<string, string>() : null;
  const slot = (name: string): string =>
    'k' + createShortHash('<>' + [...keyPath, name].join('_'));
  for (const _key in style) {
    const value = style[_key];
    const key: string = _key.match(/var\(--[a-z0-9]+\)/)
      ? _key.slice(4, -1)
      : _key;

    const scope = alternate ? coveredShorthandsOf(key) : null;
    if (
      scope &&
      ordered &&
      ordered.has(scope.group) &&
      (value instanceof CompositeValue ||
        typeof value === 'string' ||
        typeof value === 'number')
    ) {
      // Class order in an HTML attribute cannot order CSS. Supply a finite
      // choice on either side of the native rules for composition.
      const declaration =
        value instanceof CompositeValue
          ? value
          : new CompositeValue([[key, value]]);
      const path = [...keyPath, key];
      const order = ordered.get(scope.group) ?? 0;
      ordered.set(scope.group, order + 1);
      const marker = [
        slot(scope.group),
        slot(key),
        order === 0 ? 'start' : 'next',
        order === 0 ? scope.slots.map(slot).join(',') : '',
        scope.clears.map(slot).join(','),
      ].join(':');
      // Keep native priorities (1000 through 4000) between the two
      // choices. A group has fewer than 1000 distinct catalog keys.
      const offset = order / 1000;
      flattened.push([
        '\u0000order:' + marker,
        new PreRule(key, declaration, path, 999 + offset),
      ]);
      flattened.push([
        '\u0000order:after:' + slot(key),
        new PreRule(key, declaration, path, 4001 + offset),
      ]);
      continue;
    }
    if (value instanceof CompositeValue) {
      // The legacy gap shorthand expands to slots, unlike numeric flex.
      if (
        options.styleResolution === 'legacy-expand-shorthands' &&
        key === 'gap'
      ) {
        for (const [member, component] of value.declarations) {
          flattened.push([
            member,
            new PreRule(member, component, [...keyPath, key]),
          ]);
        }
        continue;
      }
      flattened.push([key, new PreRule(key, value, [...keyPath, key])]);
      if (alternate) {
        for (const [member] of value.declarations) {
          flattened.push([member, new NullPreRule()]);
        }
      }
      continue;
    }

    // Default styles
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number'
    ) {
      const pairs: $ReadOnlyArray<[string, TStyleValue]> =
        flatMapExpandedShorthands([key, value], options);
      if (scope && nativeGroups && value !== null) {
        // Old projections can discard a preceding side or replace a logical
        // key with a physical one. Preserve the original output, and flag
        // groups that cannot be replayed as source-ordered declarations.
        for (const [name, component] of pairs) {
          if (component !== null && name !== key) {
            // A later group must cover both the authored edge and its
            // historical projection to discard this ambiguity.
            losses?.add(slot(key));
            losses?.add(slot(name));
          }
        }
        for (const family of scope.families) {
          const earlier = nativeGroups.get(family);
          if (earlier != null) {
            losses?.add(slot(earlier));
            losses?.add(slot(key));
          }
          nativeGroups.set(family, key);
        }
      }
      for (const [property, value] of pairs) {
        if (value === null) {
          flattened.push([property, new NullPreRule()]);
        } else {
          flattened.push([
            property,
            new PreRule(
              property,
              value,
              keyPath.includes(key)
                ? keyPath.map((k) => (k === key ? property : k))
                : [...keyPath, property],
            ),
          ]);
        }
      }
      continue;
    }

    // Fallback Styles
    if (Array.isArray(value)) {
      // Step 1: Expand properties to its constituent parts
      // Collect the various values for each value in the array
      // that belongs to the same property.
      const equivalentPairs: {
        [string]: Array<null | string | number>,
      } = {};
      for (const eachVal of value) {
        const pairs = flatMapExpandedShorthands([key, eachVal], options);
        for (const [property, val] of pairs) {
          if (Array.isArray(val)) {
            if (equivalentPairs[property] == null) {
              equivalentPairs[property] = [...val];
            } else {
              equivalentPairs[property].push(...val);
            }
          } else if (equivalentPairs[property] == null) {
            equivalentPairs[property] = [val];
          } else {
            equivalentPairs[property].push(val);
          }
        }
      }
      // Deduplicate
      Object.entries(equivalentPairs)
        // Remove Nulls
        .map(([property, values]) => [
          property,
          [...new Set(values.filter(Boolean))],
        ])
        // Deduplicate and default to null when no values are found
        .map(([property, values]) => [
          property,
          values.length === 0 ? null : values.length === 1 ? values[0] : values,
        ])
        // Push to flattened
        .forEach(([property, value]) => {
          if (value === null) {
            flattened.push([property, new NullPreRule()]);
          } else {
            flattened.push([
              property,
              new PreRule(
                property,
                value,
                keyPath.includes(_key)
                  ? keyPath.map((k) => (k === _key ? property : k))
                  : [...keyPath, property],
              ),
            ]);
          }
        });
      continue;
    }

    // Object Values for properties. e.g. { color: { hover: 'red', default: 'blue' } }
    if (
      typeof value === 'object' &&
      !key.startsWith(':') &&
      !key.startsWith('@') &&
      !key.startsWith('[')
    ) {
      const equivalentPairs: { [string]: { [string]: AnyPreRule } } = {};
      for (const condition in value) {
        const innerValue = value[condition];

        const pairs = _flattenRawStyleObject(
          { [key]: innerValue },
          keyPath.length > 0 ? [...keyPath, condition] : [key, condition],
          options,
        );
        for (const [property, preRule] of pairs) {
          if (equivalentPairs[property] == null) {
            equivalentPairs[property] = { [condition]: preRule };
          } else {
            equivalentPairs[property][condition] = preRule;
          }
        }
      }
      for (const [property, obj] of Object.entries(equivalentPairs)) {
        const sortedKeys = Object.keys(obj); //.sort();
        const rules: Array<AnyPreRule> = [];
        for (const condition of sortedKeys) {
          rules.push(obj[condition]);
        }
        // If there are many conditions with `null` values, we will collapse them into a single `null` value.
        // `PreRuleSet.create` takes care of that for us.
        flattened.push([property, PreRuleSet.create(rules)]);
      }
    }

    // Object Values for pseudos and at-rules. e.g. { ':hover': { color: 'red' } }
    if (
      typeof value === 'object' &&
      (key.startsWith(':') || key.startsWith('@') || key.startsWith('['))
    ) {
      const pairs = _flattenRawStyleObject(
        value,
        [...keyPath, _key],
        options,
        losses,
      );
      for (const [property, preRule] of pairs) {
        flattened.push([
          property.startsWith('\u0000order:') ? property : key + '_' + property,
          preRule,
        ]);
      }
    }
  }
  return flattened;
}
