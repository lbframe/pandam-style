/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { assertCompiledRef } from './abi.js';
import { selectionError } from './selection-error.js';

function invalidInput(value) {
  throw selectionError(
    'PMS_UNVERIFIED_PROPS_SOURCE',
    'props() accepts compiled StyleRef and ThemeRef values, nested arrays, and conditional omissions only.',
    'runtime.props-input',
    {
      actualType: value === null ? 'null' : typeof value,
      kind: value && typeof value === 'object' ? (value.kind ?? null) : null,
    },
  );
}

// A compatibility group has a finite selection before or after ordinary
// entries. The compiler supplies the opaque coverage and ambiguity sets.
function selectOrder(latest, groups, losses) {
  function unsupported() {
    throw selectionError(
      'PMS_UNSUPPORTED_FEATURE',
      'Cannot order these overlapping composite references in this compatibility mode. Put the declarations in one style block or use property-specificity.',
      'runtime.composite-order',
    );
  }
  for (const { slots, blocks } of groups.values()) {
    const live = blocks
      .map((block) => block.filter((entry) => latest.get(entry.key) === entry))
      .filter((block) => block.length);
    const native = slots
      .map((key) => latest.get(key))
      .filter((entry) => entry?.className != null && entry.after == null);
    if (losses && slots.some((key) => losses.has(key))) unsupported();
    if (!live.length) continue;
    if (live.length > 2 || (native.length && live.length > 1)) unsupported();
    const first = live[0][0].position;
    const later = native.some((entry) => entry.position > first);
    const earlier = native.some((entry) => entry.position < first);
    if (earlier && later) unsupported();
    if (earlier || live.length === 2) {
      for (const entry of live[live.length - 1]) entry.className = entry.after;
    }
  }
}

/** Compose trusted-at-compile-time references using their opaque conflict keys. */
export function props(...inputs) {
  const refs = [];
  const activeArrays = new Set();

  function flatten(value) {
    if (value === null || value === undefined || value === false) return;
    if (Array.isArray(value)) {
      if (activeArrays.has(value)) {
        throw selectionError(
          'PMS_UNVERIFIED_PROPS_SOURCE',
          'props() cannot compose a cyclic input array.',
          'runtime.props-input',
          { reason: 'cyclic-array' },
        );
      }
      activeArrays.add(value);
      for (const item of value) flatten(item);
      activeArrays.delete(value);
      return;
    }
    if (typeof value !== 'object') invalidInput(value);
    refs.push(assertCompiledRef(value));
  }

  for (const input of inputs) flatten(input);
  if (refs.length === 0) return {};

  const systemId = refs[0].systemId;
  for (const ref of refs) {
    if (ref.systemId !== systemId) {
      throw selectionError(
        'PMS_UNVERIFIED_PROPS_SOURCE',
        'props() cannot compose references from different design systems.',
        'runtime.props-system-identity',
        { expectedSystemId: systemId, actualSystemId: ref.systemId },
        { systemId },
      );
    }
  }

  const latestByConflict = new Map();
  let position = 0;
  let groups;
  let losses;
  for (const ref of refs) {
    for (let i = 0; i < ref.entries.length; i++) {
      const [conflictKey, className] = ref.entries[i];
      if (conflictKey.startsWith('\u0000order:')) {
        const [, id, key, boundary, slots, clears] = conflictKey.split(':');
        const next = ref.entries[++i];
        if (
          !id ||
          !key ||
          !clears ||
          next?.[0] !== '\u0000order:after:' + key ||
          !className ||
          !next[1]
        )
          invalidInput(ref);
        groups ??= new Map();
        if (!groups.has(id))
          groups.set(id, { slots: slots.split(','), blocks: [] });
        const group = groups.get(id);
        if (boundary === 'start' && slots) group.blocks.push([]);
        else if (boundary !== 'next' || !group.blocks.length) invalidInput(ref);
        const entry = { key, className, after: next[1], position: position++ };
        for (const clear of clears.split(',')) {
          latestByConflict.delete(clear);
          losses?.delete(clear);
        }
        latestByConflict.set(key, entry);
        group.blocks[group.blocks.length - 1].push(entry);
        continue;
      }
      if (className === null && latestByConflict.get(conflictKey)?.after)
        continue;
      latestByConflict.set(conflictKey, { className, position });
      position++;
    }
    if (ref.orderLosses) {
      losses ??= new Set();
      for (const key of ref.orderLosses) losses.add(key);
    }
  }

  if (groups) selectOrder(latestByConflict, groups, losses);
  const latestByClass = new Map();
  for (const winner of latestByConflict.values()) {
    if (winner.className === null) continue;
    latestByClass.set(winner.className, winner.position);
  }
  const classNames = [...latestByClass.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([className]) => className);

  return classNames.length === 0 ? {} : { className: classNames.join(' ') };
}
