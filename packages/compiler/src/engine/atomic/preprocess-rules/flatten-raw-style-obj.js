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
import { CompositeValue } from './CompositeValue';
import {
  applicationSlotsOf,
  coveredShorthandsOf,
  descriptorOf,
  overlappingApplicationKeys,
} from '../../../design-system/policy/descriptors';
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
): $ReadOnlyArray<$ReadOnly<[string, IPreRule]>> {
  let processedStyle = style;
  try {
    processedStyle = options.enableMediaQueryOrder
      ? lastMediaQueryWinsTransform(style)
      : style;
  } catch (error) {
    throw new Error(messages.INVALID_MEDIA_QUERY_SYNTAX);
  }
  return _flattenRawStyleObject(processedStyle, [], options);
}

export function _flattenRawStyleObject(
  style: RawStyles,
  keyPath: $ReadOnlyArray<string>,
  options: EngineOptions,
): Array<$ReadOnly<[string, AnyPreRule]>> {
  const flattened: Array<$ReadOnly<[string, AnyPreRule]>> = [];
  const sourceOrder: Map<string, number> =
    options.styleResolution === 'application-order' ||
    options.styleResolution === 'legacy-expand-shorthands'
      ? overlappingApplicationKeys(
          Object.keys(style).filter(
            (key) =>
              style[key] instanceof CompositeValue ||
              typeof style[key] === 'number' ||
              typeof style[key] === 'string',
          ),
        )
      : new Map();
  for (const _key in style) {
    const value = style[_key];
    const key: string = _key.match(/var\(--[a-z0-9]+\)/)
      ? _key.slice(4, -1)
      : _key;

    const order = sourceOrder.get(key);
    if (
      order != null &&
      (value instanceof CompositeValue ||
        typeof value === 'string' ||
        typeof value === 'number')
    ) {
      const declaration =
        value instanceof CompositeValue
          ? value
          : new CompositeValue([[key, value]]);
      flattened.push([
        key,
        new PreRule(key, declaration, [...keyPath, key], order),
      ]);
      continue;
    }
    if (value instanceof CompositeValue) {
      flattened.push([key, new PreRule(key, value, [...keyPath, key])]);
      if (options.styleResolution === 'application-order') {
        for (const [property] of value.declarations) {
          flattened.push([property, new NullPreRule()]);
        }
        for (const shorthand of coveredShorthandsOf(key)) {
          flattened.push([shorthand, new NullPreRule()]);
        }
        for (const slot of applicationSlotsOf(key)) {
          flattened.push([slot, new NullPreRule()]);
        }
      } else if (options.styleResolution === 'legacy-expand-shorthands') {
        for (const [slot] of flatMapExpandedShorthands([key, null], options)) {
          if (slot !== key) flattened.push([slot, new NullPreRule()]);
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
      if (
        options.styleResolution === 'legacy-expand-shorthands' &&
        descriptorOf(key)?.composite != null &&
        !pairs.some(([slot]) => slot === key)
      ) {
        flattened.push([key, new NullPreRule()]);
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
      const pairs = _flattenRawStyleObject(value, [...keyPath, _key], options);
      for (const [property, preRule] of pairs) {
        flattened.push([key + '_' + property, preRule]);
      }
    }
  }
  return flattened;
}
