/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { digestTypedData } from './fingerprints';
import { entityRecordsOf } from './projections';
import { addressKey, kindOfAddress } from './schema';

// What the design system itself writes for a public entry. The consumer record
// has no value, so a new value alone would not show there. A private entry is
// never looked at, also when a public one refers to it.
function ownDeclarations({ registry, vocabulary }) {
  const tokens = new Map(
    vocabulary.tokens
      .filter(({ visibility }) => visibility === 'public')
      .map(({ tokenId, kind, ref, resolvedValue }) => [
        tokenId,
        [
          kind,
          kind === 'alias'
            ? ref
            : (registry.tokens[tokenId].branches ?? resolvedValue),
          Object.entries(registry.themeOverrides ?? {})
            .filter(([, overrides]) => Object.hasOwn(overrides, tokenId))
            .map(([theme, overrides]) => [theme, overrides[tokenId]]),
        ],
      ]),
  );
  return (entity) => {
    switch (kindOfAddress(entity)) {
      case 'token':
        return digestTypedData(tokens.get(entity.token));
      case 'recipe':
        return digestTypedData(registry.recipes[entity.recipe]);
      default:
        return null;
    }
  };
}

/**
 * What a new design system adds, changes and removes in the public vocabulary,
 * from two validated snapshots. An entry says that it changed, and not how.
 */
export function publicVocabularyDelta(before, after) {
  const index = (snapshot) =>
    new Map(
      entityRecordsOf(snapshot).map((record) => [
        addressKey(record.entity),
        record,
      ]),
    );
  const [left, right] = [index(before), index(after)];
  const [was, is] = [ownDeclarations(before), ownDeclarations(after)];
  const entries = [];
  for (const [key, { entity }] of right)
    if (!left.has(key)) entries.push({ change: 'added', entity });
  for (const [key, { entity, digest }] of left) {
    const next = right.get(key);
    if (next === undefined) entries.push({ change: 'removed', entity });
    else if (next.digest !== digest || was(entity) !== is(entity))
      entries.push({ change: 'changed', entity });
  }
  return entries;
}
