/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Reuse of the atomic lowering of recipe styles between two builds of one
 * session (#509).
 *
 * `lowerAtomicStyles` depends on a normalized
 * style, in which a condition is its CSS and a token is its variable, and the
 * engine options. A token value is in neither, so the edit of one gives every
 * recipe the lowering it had. Both arguments are kept with a result, and it is
 * used again only when they are equal in full, key order included.
 * The condition registry only scopes the media query parser cache.
 *
 * What reads the registry (the policy, privacy, targets, diagnostics and width
 * warnings) runs before the lowering, in every build, and is never kept.
 */

import { count } from '../../observability/metrics';
import { deepFreeze } from '../../design-system/registry/snapshot';
import { CompositeValue } from '../atomic/preprocess-rules/CompositeValue';
import { lowerAtomicStyles } from '../index';

const sameItems = (a, b, same) =>
  a.length === b.length && a.every((item, index) => same(item, b[index]));

const sameTuple = (a, b) => sameItems(a, b, Object.is);

/** Equality of two normalized styles. A value of another form is never equal. */
function sameStyle(a, b) {
  if (Object.is(a, b)) return a === null || typeof a !== 'object';
  if (a === null || b === null) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof CompositeValue)
    return (
      b instanceof CompositeValue &&
      sameItems(a.declarations, b.declarations, sameTuple) &&
      sameTuple(a.generatedResets, b.generatedResets)
    );
  if (b instanceof CompositeValue || Array.isArray(a) || Array.isArray(b))
    return false;
  const keys = Object.keys(a);
  return (
    sameTuple(keys, Object.keys(b)) &&
    keys.every((key) => sameStyle(a[key], b[key]))
  );
}

function sameOptions(a, b) {
  // The measurement callback changes no result.
  const names = (options) =>
    Object.keys(options).filter((name) => name !== '__pmsCount');
  const keys = names(a);
  return (
    keys.length === names(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]))
  );
}

/**
 * The lowering of one build. `holder` belongs to the session and holds the
 * styles of its last complete build only: `keep` replaces them, so nothing
 * stays of a style that the definition no longer has. Without a holder,
 * nothing is kept.
 */
export function recipeLowering(holder) {
  if (holder == null) return { lower: lowerAtomicStyles, keep() {} };
  const known = holder.styles;
  const styles = new Map();
  return {
    lower(normalized, options, conditions) {
      const name = Object.keys(normalized).join('\n');
      let entry = known?.get(name);
      if (
        entry == null ||
        !sameOptions(entry.options, options) ||
        !sameStyle(entry.normalized, normalized)
      ) {
        count('recipe_style_lowerings');
        const result = lowerAtomicStyles(normalized, options, conditions);
        entry = { normalized, options, result: deepFreeze(result) };
      }
      styles.set(name, entry);
      return entry.result;
    },
    keep() {
      holder.styles = styles;
    },
  };
}
