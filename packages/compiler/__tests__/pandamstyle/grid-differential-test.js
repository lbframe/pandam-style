/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.2 (#52): a style that uses no grid resource and no grid placement has
 * the same classes, rules, priorities, removals and `props` results as before,
 * in the three style resolution modes, and the `grid` pattern keeps its output.
 *
 * The digests below were computed by this file on `main` at 5395aceb: it uses
 * nothing that CE-04.2 adds. The styles are seeded combinations of what a grid
 * could already use, the equal columns, gaps and alignment of CE-04.1, with a
 * named resource of CE-03.2, under a selector list, `:not()`, `@supports`,
 * `@media` and a pseudo-element.
 *
 * `PMS_DIFFERENTIAL_CASES` widens the run; the digests hold for 400 only.
 */

const { createHash } = require('crypto');
const { loadCompiler } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const CASES = Number(process.env.PMS_DIFFERENTIAL_CASES ?? 400);

const EQUAL = [1, 2, 3, 4, 5, 6].map((n) => `repeat(${n}, minmax(0, 1fr))`);
const PLACE = ['start', 'center', 'stretch'];
const system = compiler.buildDesignSystem({
  systemId: 'ce042-differential',
  tokens: {
    spacing: { a: { value: '4px' }, b: { value: '8px' } },
    sizes: { m: { value: '10rem' } },
    colors: { c: { value: '#123456' } },
  },
  conditions: {
    list: ':hover, :active',
    not: ':not(:disabled)',
    before: '::before',
    grid: '@supports (display: grid)',
    wide: '@media (min-width: 40rem)',
  },
  resources: {
    lift: {
      kind: 'shadow',
      value: [{ x: 0, y: token('spacing.a'), color: token('colors.c') }],
    },
  },
  propertyDomains: {
    justifyItems: { values: PLACE },
    justifySelf: { values: PLACE },
    placeItems: { values: PLACE },
    placeSelf: { values: PLACE },
    alignContent: { values: PLACE },
    order: { values: [-1, 0, 1] },
  },
});

const a = token('spacing.a');
const b = token('spacing.b');
const POOL = [
  ['display', ['grid', 'flex', 'none']],
  ['gridTemplateColumns', EQUAL],
  ['gridTemplateColumns', EQUAL],
  ['gap', [a, b]],
  ['rowGap', [a, b]],
  ['columnGap', [a, b]],
  ['justifyItems', PLACE],
  ['justifySelf', PLACE],
  ['placeItems', PLACE],
  ['placeSelf', PLACE],
  ['alignContent', PLACE],
  ['alignItems', ['center', 'stretch']],
  ['order', [-1, 0, 1]],
  ['minWidth', ['0', token('sizes.m')]],
  ['boxShadow', [['$resource', 'lift']]],
];
const CONDITIONS = [null, null, null, 'list', 'not', 'before', 'grid', 'wide'];

function namespaces() {
  let seed = 0x42;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  return Object.fromEntries(
    Array.from({ length: CASES }, (_, i) => {
      const style = {};
      for (let k = 1 + next(4); k > 0; k--) {
        const [property, values] = POOL[next(POOL.length)];
        const value = values[next(values.length)];
        const first = CONDITIONS[next(CONDITIONS.length)];
        const second = CONDITIONS[next(CONDITIONS.length)];
        style[property] =
          first == null
            ? value
            : second == null || second === first
              ? { base: value, [first]: value }
              : { [first]: { [second]: value } };
      }
      return [`n${i}`, style];
    }),
  );
}

test.each([
  [
    'property-specificity',
    '186a378064663366a3c11deee457cd322ab0d9c05bae5eeaec6fb32dbec1eb8c',
  ],
  [
    'application-order',
    'c95056af713c1c1d2830c24663ab6820f3751831cb98b7b7fb7487ff40fa90c4',
  ],
  [
    'legacy-expand-shorthands',
    '2626b19b46fec8634cfb7d76fda8dd920381f9b3c0bfc941ce5c053b9b733c4d',
  ],
])('%s output is the one of main', (styleResolution, expected) => {
  const styles = namespaces();
  EQUAL.forEach((_, i) => {
    styles[`pattern${i}`] = compiler.patternStyles('grid', {
      columns: i + 1,
      gap: a,
    });
  });
  const result = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: styles,
    options: { styleResolution },
  });
  const names = Object.keys(result.compiled);
  const refs = names.map((name) =>
    JSON.parse(
      JSON.stringify(toStyleRef(result.compiled[name], 'ce042-differential')),
    ),
  );
  // Later references remove or join earlier ones.
  const merged = refs.map(
    (ref, i) =>
      props(ref, refs[(i * 7 + 3) % refs.length], refs[(i + 1) % refs.length])
        .className,
  );
  const digest = createHash('sha256')
    .update(JSON.stringify([result.compiled, result.injected, merged]))
    .digest('hex');
  expect(names).toHaveLength(CASES + EQUAL.length);
  if (CASES === 400) expect(digest).toBe(expected);
  else process.stdout.write(`differential ${styleResolution} ${digest}\n`);
});
