/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.4 (#53): a style that uses no media, shape or SVG paint feature of
 * this issue has the same classes, rules, priorities, removals and `props`
 * results as before, in the three style resolution modes.
 *
 * The digests below were computed by this file on `main` at 5395aceb: it uses
 * nothing that CE-05.4 adds. The styles are seeded combinations of what was
 * already there on the rows that CE-05.4 touches or sits beside, `fill`,
 * `stroke`, `clipPath`, `aspectRatio`, `opacity` and a named resource, under a
 * selector list, `:not()`, `@supports`, `@media` and a pseudo-element.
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

const system = compiler.buildDesignSystem({
  systemId: 'ce054-differential',
  tokens: {
    spacing: { a: { value: '4px' }, b: { value: '8px' } },
    colors: { c: { value: '#123456' }, d: { value: '#abcdef' } },
    ratios: { wide: { value: '16 / 9' } },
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
    fill: { values: ['currentColor'], tokens: ['colors'] },
  },
});

const c = token('colors.c');
const d = token('colors.d');
const POOL = [
  ['fill', ['currentColor', c, d]],
  ['stroke', [c, d]],
  ['color', [c, d]],
  ['clipPath', ['inset(50%)']],
  ['aspectRatio', ['auto', token('ratios.wide')]],
  ['opacity', [0, 0.5, 1]],
  ['pointerEvents', ['none']],
  ['boxShadow', [['$resource', 'lift']]],
  ['padding', [token('spacing.a'), [token('spacing.a'), token('spacing.b')]]],
];
const CONDITIONS = [null, null, null, 'list', 'not', 'before', 'grid', 'wide'];

function namespaces() {
  let seed = 0x54;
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
        // A composite or a resource takes no condition.
        style[property] =
          first == null || Array.isArray(value)
            ? value
            : second == null || second === first
              ? { base: value, [first]: value }
              : { [first]: { [second]: value } };
      }
      return [`n${i}`, style];
    }),
  );
}

// The `application-order` digest was taken again for #595: only the entries that
// remove a longhand changed. The rules and the stylesheet are the earlier ones.
test.each([
  [
    'property-specificity',
    '34c8e59060a8e0a7c1b302a435848e0dcd03fbb144266adecb3315a6ef9d4d3a',
  ],
  [
    'application-order',
    'c3f0dd7eef954c51212b58b7840bd8609bd57f37b175c2566e84666820106b71',
  ],
  [
    'legacy-expand-shorthands',
    'c0de25df4c1a407df1ce140b96889afa2a4fad3c5fb2bc237912e18a5eba6f3f',
  ],
])('%s output is the one of main', (styleResolution, expected) => {
  const styles = namespaces();
  // A tuple has no legacy form.
  if (styleResolution !== 'property-specificity') {
    for (const style of Object.values(styles)) {
      if (Array.isArray(style.padding)) delete style.padding;
    }
  }
  const result = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: styles,
    options: { styleResolution },
  });
  const names = Object.keys(result.compiled);
  const refs = names.map((name) =>
    JSON.parse(
      JSON.stringify(toStyleRef(result.compiled[name], 'ce054-differential')),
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
  expect(names).toHaveLength(CASES);
  if (CASES === 400) expect(digest).toBe(expected);
  else process.stdout.write(`differential ${styleResolution} ${digest}\n`);
});
