/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.3 (#61): a style that uses none of the new rows has the same classes,
 * rules, priorities, removals, published sheet and `props` results as before,
 * in the three style resolution modes.
 *
 * The digests below were computed by this file on the base commit 30c7f0e3,
 * which it runs on unchanged: it uses nothing that CE-05.3 adds. The styles are
 * seeded combinations of the interaction values that the base admits, by
 * default or approved (`userSelect`, `pointerEvents`, `caretColor`), among box,
 * text and color properties, under selector lists, `:not()`, `@supports`,
 * `@media` and a pseudo-element.
 */

const { createHash } = require('crypto');
const { loadCompiler } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const CASES = 400;

const open = (value) => ({ value, visibility: 'public' });
const definition = {
  systemId: 'ce053-differential',
  tokens: {
    spacing: { a: open('4px'), b: open('8px'), n: open('-4px') },
    colors: { c: open('#123456') },
  },
  conditions: {
    list: ':hover, :active',
    not: ':not(:disabled)',
    before: '::before',
    grid: '@supports (display: grid)',
    wide: '@media (min-width: 40rem)',
  },
  // Vocabulary that the base already approves.
  propertyDomains: {
    userSelect: { values: ['none', 'text', 'all', 'auto'] },
    pointerEvents: { values: ['none', 'auto'] },
    caretColor: { values: ['auto', 'transparent'], tokens: ['colors'] },
    overflow: { values: ['hidden', 'visible', 'auto'] },
  },
};
const system = compiler.buildDesignSystem(definition);

const a = token('spacing.a');
const b = token('spacing.b');
const n = token('spacing.n');

// [property, values]: every value is admitted by the base.
const POOL = [
  ['userSelect', ['none', 'text', 'all', 'auto']],
  ['pointerEvents', ['none', 'auto']],
  ['caretColor', ['auto', 'transparent', token('colors.c')]],
  ['overflow', ['hidden', 'visible', 'auto']],
  ['display', ['flex', 'block', 'grid', 'none']],
  ['color', [token('colors.c')]],
  ['margin', [a, n]],
  ['padding', [a, b]],
  ['width', ['100%', '24px']],
  ['opacity', [0, 0.5, 1]],
];
// Forms that only the default mode admits.
const COMPOSITES = [
  ['margin', [[a, b]]],
  ['padding', [[a, b, a, b]]],
  ['flex', ['none', [1, 1, '0%']]],
];
const CONDITIONS = [null, null, null, 'list', 'not', 'before', 'grid', 'wide'];

function namespaces(mode) {
  const pool =
    mode === 'property-specificity' ? [...POOL, ...COMPOSITES] : POOL;
  let seed = 0x53;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  return Object.fromEntries(
    Array.from({ length: CASES }, (_, i) => {
      const style = {};
      for (let k = 1 + next(4); k > 0; k--) {
        const [property, values] = pool[next(pool.length)];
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

// Taken again for #504: only the place of rules under `wide`, a width in `rem`,
// changed in the stylesheet. The classes and the rules are the earlier ones.
// Taken again for CE-07.3: only the place of `:active` and `:hover:not(:disabled)`
// changed in the stylesheet, two conditions of one weight on one property. The
// classes and the rules are the earlier ones, and the specificity decides that pair.
// The `application-order` digest was taken again for #595: only the entries that
// remove a longhand changed. The rules and the stylesheet are the earlier ones.
test.each([
  [
    'property-specificity',
    'ba7d265518c62f9fae1c8efb70047d382acfa5459c1d3cee538097992f62aab1',
  ],
  [
    'application-order',
    'c3c823c2d3745050a48cc963d9153be9210892ca717fe8ef7f3b4388d1b6f44e',
  ],
  [
    'legacy-expand-shorthands',
    '1e670877122ca85d07c1773655197dc6c78942bd0d02d14dd62430cb55350b30',
  ],
])('%s output is the one of the base', (styleResolution, expected) => {
  const result = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: namespaces(styleResolution),
    options: { styleResolution },
  });
  const names = Object.keys(result.compiled);
  const refs = names.map((name) =>
    JSON.parse(
      JSON.stringify(toStyleRef(result.compiled[name], 'ce053-differential')),
    ),
  );
  // Later references remove or join earlier ones.
  const merged = refs.map(
    (ref, i) =>
      props(ref, refs[(i * 7 + 3) % refs.length], refs[(i + 1) % refs.length])
        .className,
  );
  const sheet = compiler.processStylexRules(
    Object.entries(result.injected).map(([key, rule]) => [
      key,
      rule,
      rule.priority,
    ]),
    { useLayers: false },
  );
  const digest = createHash('sha256')
    .update(JSON.stringify([result.compiled, result.injected, merged, sheet]))
    .digest('hex');
  expect(names).toHaveLength(CASES);
  expect(Object.keys(result.injected).length).toBeGreaterThan(200);
  expect(digest).toBe(expected);
});
