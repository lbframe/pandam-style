/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Every position of a definition, with every sort of wrong value: the compiler
 * either accepts it or answers with a diagnostic that an agent can use. The
 * positions come from the definition itself, so a new kind of entity is covered
 * when `baseDefinition()` has one.
 */

'use strict';

const { attempt, baseDefinition, compiler } = require('./metadata-helpers');

const CODES = new Set(Object.values(compiler.Codes));
const LONG = 'x'.repeat(20000);
const BYTES = 10000;

const WRONG = {
  undefined,
  null: null,
  NaN,
  Infinity,
  'a negative number': -1,
  'a number': 42,
  true: true,
  'an empty string': '',
  'a long string': LONG,
  'the name of an inherited member': 'constructor',
  'an inherited name as a key': { constructor: {} },
  'an empty object': {},
  'an empty array': [],
  'a value that closes its rule': 'red;}body{display:none}/*',
  'two lines': 'a\nb',
};
const KEYS = ['constructor', '__proto__', 'toString', 'unknownKey', LONG];

function positionsOf(value, at = [], found = [at]) {
  if (value !== null && typeof value === 'object')
    for (const key of Object.keys(value)) {
      found.push([...at, key]);
      positionsOf(value[key], [...at, key], found);
    }
  return found;
}

const valueAt = (definition, position) =>
  position.reduce((value, key) => value[key], definition);

/** What makes the answer to this definition useless to an agent. */
function faultsOf(definition) {
  let diagnostics;
  try {
    ({ diagnostics = [] } = attempt(definition));
  } catch (error) {
    // `attempt` rethrows an error without diagnostics. A session answers it
    // with PMS_SESSION_INTERNAL.
    return [`raw ${error.name}: ${error.message.slice(0, 80)}`];
  }
  return diagnostics.flatMap((diagnostic) => {
    const { code, message, rule } = diagnostic;
    return [
      !CODES.has(code) && `${code} is not a public code`,
      !rule && `${code} has no rule`,
      // eslint-disable-next-line no-control-regex
      /[\n\u001b]/.test(message) && `${rule}: more than one line of text`,
      JSON.stringify(diagnostic).length > BYTES &&
        `${rule}: more than ${BYTES} characters`,
    ].filter(Boolean);
  });
}

const POSITIONS = positionsOf(baseDefinition());

test.each(Object.keys(WRONG))('%s at each position', (name) => {
  const faults = POSITIONS.filter((position) => position.length > 0)
    .map((position) => {
      const definition = baseDefinition();
      const key = position.at(-1);
      valueAt(definition, position.slice(0, -1))[key] = WRONG[name];
      return [position.join('.'), faultsOf(definition)];
    })
    .filter(([, found]) => found.length > 0);
  expect(faults).toEqual([]);
});

test.each(KEYS.map((key) => [key.slice(0, 12), key]))(
  'the key %s in each object',
  (_label, key) => {
    const faults = POSITIONS.map((position) => {
      const definition = baseDefinition();
      const owner = valueAt(definition, position);
      if (
        owner === null ||
        typeof owner !== 'object' ||
        !Object.isExtensible(owner)
      )
        return [position, []];
      Object.defineProperty(owner, key, {
        configurable: true,
        enumerable: true,
        value: {},
        writable: true,
      });
      return [position.join('.'), faultsOf(definition)];
    }).filter(([, found]) => found.length > 0);
    expect(faults).toEqual([]);
  },
);

test('the cases reach refusals of every collection', () => {
  const rules = new Set(
    POSITIONS.filter((position) => position.length > 0).flatMap((position) => {
      const definition = baseDefinition();
      valueAt(definition, position.slice(0, -1))[position.at(-1)] = null;
      return (attempt(definition).diagnostics ?? []).map(({ rule }) => rule);
    }),
  );
  expect(rules.size).toBeGreaterThan(8);
});
