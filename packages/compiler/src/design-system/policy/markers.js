/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-07.2 markers: the finite identities through which one element's style
 * depends on another element (docs/research/ce-07.2-design-note.md).
 *
 * A definition lists marker names. A relationship condition names one of them,
 * and a page applies it with `props(markers.<name>)`. The class is derived from
 * the system and the name, so neither side ever types it.
 */

import createHash from '../../engine/atomic/hash';

// No atomic class can spell the hyphen: hashes are base 36.
const PREFIX = 'pms-';

// relation -> [text before the marker compound, text after it].
export const MARKER_RELATIONS = Object.freeze({
  ancestor: ['', ' *'],
  parent: ['', ' > *'],
  descendant: [':has(', ')'],
  child: [':has(> ', ')'],
  'sibling-before': ['', ' ~ *'],
  'previous-sibling': ['', ' + *'],
  'sibling-after': [':has(~ ', ')'],
  'next-sibling': [':has(+ ', ')'],
});

export const isMarkerName = (name) =>
  typeof name === 'string' && /^[\w-]+$/.test(name) && name !== '__proto__';

export const markerClassName = (systemId, name) =>
  PREFIX + createHash(`marker:${systemId}:${name}`);

/** The reference `props()` composes. Its own class is its conflict slot. */
export function markerRef(systemId, name) {
  const className = markerClassName(systemId, name);
  return {
    kind: 'pandamstyle-style-ref',
    abiVersion: 1,
    systemId,
    entries: [[className, className]],
  };
}

export function markerSelector(systemId, name, relation, state) {
  const [before, after] = MARKER_RELATIONS[relation];
  return `:where(${before}.${markerClassName(systemId, name)}${state}${after})`;
}

// A tail such as ` *)` also ends ` > *)`, so the longer forms are read first.
const BY_LENGTH = Object.entries(MARKER_RELATIONS).sort(
  ([, [a, b]], [, [c, d]]) => c.length + d.length - (a.length + b.length),
);
const COMPOUND = /^[0-9a-z]+([:[].*)$/;

/** The relation and state of a lowered relationship selector, else null. */
export function readMarkerSelector(selector) {
  if (!selector.startsWith(':where(') || !selector.includes('.' + PREFIX))
    return null;
  for (const [relation, [before, after]] of BY_LENGTH) {
    const head = `:where(${before}.${PREFIX}`;
    const tail = `${after})`;
    if (!selector.startsWith(head) || !selector.endsWith(tail)) continue;
    const state = COMPOUND.exec(selector.slice(head.length, -tail.length))?.[1];
    if (state != null) return { relation, state };
  }
  return null;
}
