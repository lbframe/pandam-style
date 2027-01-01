/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 */

import type {
  RawStyles,
  InjectableStyle,
  EngineOptions,
  FlatCompiledStyles,
} from '../types';
import type { ComputedStyle, IPreRule } from './preprocess-rules/PreRule';

import { createShortHash } from './hash';
import { defaultOptions } from '../ordering/defaults';
import { flattenRawStyleObject } from './preprocess-rules/flatten-raw-style-obj';
import { validateNamespace } from './preprocess-rules/basic-validation';
// Benchmark-only measurement callback provided privately by the compiler. No
// collector means no callback; StyleX remains independent of compiler modules.
//
// `atomic_lower_ms` is deliberately NOT measured here: pandamstyle/compiler.js
// times the `styleXCreateSet` call that reaches this function, which is the same
// interval and does not include the policy work that precedes it. Two timers on
// one interval would double-count it, and a phase that is counted twice is worse
// than a phase that is counted once.

type TPropTuple = [+key: string, +styles: $ReadOnlyArray<ComputedStyle>];

type ClassPathsInNamespace = {
  +[className: string]: $ReadOnlyArray<string>,
};

type TClassNameTuples = $NonMaybeType<ComputedStyle>;

/** What a namespace declares: each key once, where its last declaration is. */
export function flattenNamespace(
  namespace: RawStyles,
  options: EngineOptions,
): $ReadOnlyArray<$ReadOnly<[string, IPreRule]>> {
  // filterReverse to remove duplicate keys and keep the last one always.
  // This is the same behaviour as Object.fromEntries, except it maintains
  // order correctly and is more efficient.
  const seenProperties = new Set<string>();
  return flattenRawStyleObject(namespace, options).reduceRight(
    (arr, curr) => {
      if (seenProperties.has(curr[0])) {
        return arr;
      }
      seenProperties.add(curr[0]);
      arr.unshift(curr);
      return arr;
    },
    [] as Array<$ReadOnly<[string, IPreRule]>>,
  );
}

// This takes the object of styles passed to `stylex.create` and transforms it.
//   The transformation replaces style values with classNames.
//
// It also collects all injected styles along the way.
// It then returns a tuple of the transformed style Object and an object of injected styles.
//
// This function does some basic validation, and then uses `styleXCreateNamespace` to transform
// each namespace within,
//
// Before returning, it ensures that there are no duplicate styles being injected.
export default function lowerAtomicStyles(
  namespaces: { +[string]: RawStyles },
  options?: EngineOptions = defaultOptions,
): [
  { [string]: FlatCompiledStyles },
  { [string]: InjectableStyle },
  { +[string]: ClassPathsInNamespace },
] {
  const pmsCount = options.__pmsCount;
  const resolvedNamespaces: { [string]: FlatCompiledStyles } = {};
  const injectedStyles: { [string]: InjectableStyle } = {};
  const namespaceToClassPaths: { [string]: ClassPathsInNamespace } = {};

  for (const namespaceName of Object.keys(namespaces)) {
    const namespace = namespaces[namespaceName];
    const classPathsInNamespace: { [string]: $ReadOnlyArray<string> } = {};

    validateNamespace(namespace);

    const flattenedNamespace = flattenNamespace(namespace, options);

    const compiledNamespaceTuples: $ReadOnlyArray<TPropTuple> =
      flattenedNamespace.map(([key, value]) => {
        // Skip variables-as-keys to avoid regression to dynamic styles output
        if (!key.startsWith('--')) {
          return [`k${createShortHash('<>' + key)}`, value.compiled(options)];
        } else {
          return [key, value.compiled(options)];
        }
      });

    const namespaceObj: {
      [string]: null | string,
    } = {};
    for (const [key, value] of compiledNamespaceTuples) {
      // Remove nulls
      const classNameTuples: $ReadOnlyArray<TClassNameTuples> = value
        .map((v) => (Array.isArray(v) ? v : null))
        .filter(Boolean);

      classNameTuples.forEach(([_className, _, classesToOriginalPath]) => {
        // $FlowFixMe[unsafe-object-assign]
        Object.assign(classPathsInNamespace, classesToOriginalPath);
      });

      const classNames = classNameTuples.map(([className]) => className);
      const uniqueClassNames = new Set(classNames);
      const className = Array.from(uniqueClassNames).join(' ');
      namespaceObj[key] = className !== '' ? className : null;

      for (const [className, injectable] of classNameTuples) {
        if (injectedStyles[className] == null) {
          // A class still contributes one atom. Its priority groups need
          // distinct collection keys so each can be sorted and retired.
          if (injectable.additionalRules == null) {
            injectedStyles[className] = injectable;
          } else {
            const { additionalRules, ...first } = injectable;
            injectedStyles[className] = first;
            for (const rule of additionalRules) {
              const { generatedResets } = first;
              injectedStyles[className + ':' + rule.priority] =
                generatedResets == null ? rule : { ...rule, generatedResets };
            }
          }
          if (typeof pmsCount === 'function') pmsCount('atoms');
        }
        if (typeof pmsCount === 'function') pmsCount('atom_contributions');
      }
    }
    resolvedNamespaces[namespaceName] = { ...namespaceObj, $$css: true };
    namespaceToClassPaths[namespaceName] = classPathsInNamespace;
  }

  return [resolvedNamespaces, injectedStyles, namespaceToClassPaths];
}
