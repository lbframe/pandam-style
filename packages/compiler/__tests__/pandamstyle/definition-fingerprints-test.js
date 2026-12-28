/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const { baseDefinition, compiler } = require('./metadata-helpers');
const { definitionFingerprints: fingerprints, token } = compiler;

test.each([
  [NaN, Infinity],
  [0, -0],
  ['\ud800', '\ud801'],
  [token('colors.paper'), 'token-ref:colors.paper'],
  [[undefined], Array(1)],
  [{ meta: undefined }, {}],
  [
    { a: 1, b: 2 },
    { b: 2, a: 1 },
  ],
  [Object.create(null), {}],
])('the typed definition version distinguishes %p and %p', (first, second) => {
  const left = fingerprints(first).version;
  const right = fingerprints(second).version;
  expect(left).toMatch(/^[a-f0-9]{64}$/);
  expect(right).toMatch(/^[a-f0-9]{64}$/);
  expect(left).not.toBe(right);
});

test('descriptors that expose mutable behaviour and proxies yield no reusable identity', () => {
  let reads = 0;
  const getter = () => {
    reads++;
    return 42;
  };
  for (const value of [
    () => 1,
    Symbol('secret'),
    1n,
    new Date(),
    Object.defineProperty({}, 'value', { get: getter, enumerable: true }),
    Object.defineProperty({}, 'value', { value: 42, enumerable: false }),
    Object.defineProperty([42], '0', { enumerable: false }),
    Object.defineProperty([42], '0', { get: getter }),
    Object.assign([42], { extra: 'extra' }),
    new Proxy(
      {},
      {
        ownKeys() {
          reads++;
          return [];
        },
      },
    ),
  ]) {
    expect(fingerprints(value)).toEqual({ version: null, compilation: null });
  }
  expect(reads).toBe(0);
  expect(fingerprints(Object.freeze([42])).version).toBe(
    fingerprints([42]).version,
  );
});

test('the version preserves aliases and cycles, and only compilation reuse is refused', () => {
  const a = {};
  const b = {};
  a.self = a;
  b.self = b;
  expect(fingerprints(a).version).toMatch(/^[a-f0-9]{64}$/);
  expect(fingerprints(a)).toEqual(fingerprints(b));
  expect(fingerprints(a).compilation).toBeNull();
  const shared = { left: a, right: a };
  expect(fingerprints(shared).version).not.toBe(
    fingerprints({ left: a, right: b }).version,
  );
});

test('the compilation fingerprint omits only supported metadata occurrences', () => {
  const definition = baseDefinition();
  const original = fingerprints(definition);
  definition.tokens.colors.paper.meta = { description: 'Paper.' };
  const withMeta = fingerprints(definition);
  expect(withMeta.version).not.toBe(original.version);
  expect(withMeta.compilation).toBe(original.compilation);
  definition.recipes.button.variants.tone.meta = {};
  expect(fingerprints(definition).compilation).not.toBe(original.compilation);
  delete definition.recipes.button.variants.tone.meta;
  definition.themes.dark.tokens = {
    colors: { paper: { value: '#eee', meta: {} } },
  };
  const unsupported = fingerprints(definition);
  delete definition.themes.dark.tokens.colors.paper.meta;
  expect(fingerprints(definition).compilation).not.toBe(
    unsupported.compilation,
  );
});
