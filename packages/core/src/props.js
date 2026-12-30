/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { assertCompiledRef } from './abi.js';
import { selectionError } from './selection-error.js';

function refuse(message, rule, context, expected) {
  throw selectionError(
    'PMS_UNVERIFIED_PROPS_SOURCE',
    message,
    rule,
    context,
    expected,
  );
}

function invalidInput(value) {
  refuse(
    'props() accepts compiled StyleRef and ThemeRef values, nested arrays, and conditional omissions only.',
    'runtime.props-input',
    {
      actualType: value === null ? 'null' : typeof value,
      kind: value && typeof value === 'object' ? (value.kind ?? null) : null,
    },
  );
}

/** Compose trusted-at-compile-time references using their opaque conflict keys. */
export function props(...inputs) {
  const refs = [];
  const activeArrays = new Set();

  function flatten(value) {
    if (value === null || value === undefined || value === false) return;
    if (Array.isArray(value)) {
      if (activeArrays.has(value)) {
        refuse(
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
      refuse(
        'props() cannot compose references from different design systems.',
        'runtime.props-system-identity',
        { expectedSystemId: systemId, actualSystemId: ref.systemId },
        { systemId },
      );
    }
  }

  const latestByConflict = new Map();
  let position = 0;
  for (const ref of refs) {
    for (const entry of ref.entries) {
      const conflictKey = entry[0];
      const winner = { className: entry[1], position };
      position++;
      if (entry.length === 3) {
        // CE-10.1: where a responsive selection says nothing in a state, the
        // earlier class stays, if it can.
        winner.meets = entry[2];
        const earlier = latestByConflict.get(conflictKey);
        if (winner.meets > 0 && earlier?.className) {
          if (winner.meets > 1 || earlier.meets >= 0)
            refuse(
              'A selection for some widths only cannot keep this earlier style in the others. Declare the property in the base of the recipe.',
              'runtime.props-partial-state',
              { conflictKey },
            );
          winner.className = earlier.className + ' ' + winner.className;
        }
      }
      latestByConflict.set(conflictKey, winner);
    }
  }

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
