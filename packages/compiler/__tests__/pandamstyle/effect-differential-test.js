/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.2 (#60): a style that uses none of the new vocabulary has the same
 * classes, rules, priorities, removals, published sheet and `props` results as
 * before, in the three style resolution modes.
 *
 * The digests below were computed by this file on `main` at 5395aceb, which it
 * runs on unchanged: it uses nothing that CE-05.2 adds. The styles are seeded
 * combinations of values that `main` admits, by default or approved, with every
 * background, shadow, opacity and filter form that it has: tokens, literals,
 * the `background` record, and `shadow` and `gradient` resources by name and
 * written in the style. They sit under a selector list, `:not()`, `@supports`,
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

const open = (value) => ({ value, visibility: 'public' });
const [c, d] = [token('colors.c'), token('colors.d')];
const a = token('spacing.a');
const layers = [
  { x: 0, y: a, blur: a, color: c },
  { x: a, y: 0, spread: a, color: d, inset: true },
];
const gradients = [
  { direction: 'to left', colors: [c, d] },
  { colors: [d, c, d] },
];
const ref = (name) => ['$resource', name];
const definition = {
  systemId: 'ce052-differential',
  tokens: {
    spacing: { a: open('4px') },
    colors: { c: open('#123456'), d: open('rgb(1 2 3 / 0.5)') },
    shadows: { s: open('0 1px 2px #123456, inset 0 0 1px red') },
    filters: { f: open('blur(2px) grayscale(0.2)') },
    opacities: { o: open('0.33') },
  },
  conditions: {
    list: ':hover, :active',
    not: ':not(:disabled)',
    before: '::before',
    grid: '@supports (display: grid)',
    wide: '@media (min-width: 40rem)',
  },
  // Vocabulary that `main` already approves.
  propertyDomains: {
    isolation: { values: ['auto', 'isolate'] },
    backgroundClip: {
      values: ['border-box', 'padding-box', 'content-box', 'text'],
    },
  },
  resources: {
    lift: { kind: 'shadow', value: layers },
    shade: { kind: 'gradient', value: gradients },
    panel: {
      kind: 'declarations',
      value: { boxShadow: ref('lift'), backgroundColor: c, opacity: 0.5 },
    },
  },
};
const system = compiler.buildDesignSystem(definition);

// [property, values]: every value is admitted by `main`.
const POOL = [
  ['backgroundColor', [c, d]],
  ['backgroundClip', ['border-box', 'padding-box', 'content-box', 'text']],
  ['backgroundImage', [ref('shade'), gradients]],
  ['boxShadow', [token('shadows.s'), ref('lift'), layers]],
  ['textShadow', [token('shadows.s')]],
  ['opacity', [0, 0.5, 1, token('opacities.o')]],
  ['filter', ['grayscale(1)', token('filters.f')]],
  ['isolation', ['auto', 'isolate']],
  ['color', [c, d]],
  ['userSelect', ['none']],
  ['padding', [a]],
  ['display', ['flex', 'block', 'none']],
];
// Forms that only the default mode admits.
const COMPOSITES = [
  [
    'background',
    [
      [{ backgroundColor: c }],
      [{ backgroundColor: d, backgroundClip: 'text' }],
    ],
  ],
  ['padding', [[a, a]]],
];
const CONDITIONS = [null, null, null, 'list', 'not', 'before', 'grid', 'wide'];

function namespaces(mode) {
  const pool =
    mode === 'property-specificity' ? [...POOL, ...COMPOSITES] : POOL;
  let seed = 0x52;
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
      if (next(8) === 0) style.$use = ref('panel');
      return [`n${i}`, style];
    }),
  );
}

// Taken again for #504: only the place of rules under `wide`, a width in `rem`,
// changed in the stylesheet. The classes and the rules are the earlier ones.
// Taken again for CE-07.3: only the place of `:active` and `:hover:not(:disabled)`
// changed in the stylesheet, two conditions of one weight on one property. The
// classes and the rules are the earlier ones, and the specificity decides that pair.
test.each([
  [
    'property-specificity',
    'c6a0fb71139fa5bda7838f387f8e69cd0c6fd59ba95e63c4d9f107cf47e2fe7f',
  ],
  [
    'application-order',
    '4995067b64563042e11a1d09e1fc27781b655d9ee3b0c3b1e18957117f1b8a78',
  ],
  [
    'legacy-expand-shorthands',
    '8a96c04b4d7d049fa980e18b77f5bf13bae0c7571ba870ec06dff55d5a53281c',
  ],
])('%s output is the one of main', (styleResolution, expected) => {
  const result = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: namespaces(styleResolution),
    options: { styleResolution },
  });
  const names = Object.keys(result.compiled);
  const refs = names.map((name) =>
    JSON.parse(
      JSON.stringify(toStyleRef(result.compiled[name], 'ce052-differential')),
    ),
  );
  // Later references remove or join earlier ones.
  const merged = refs.map(
    (own, i) =>
      props(own, refs[(i * 7 + 3) % refs.length], refs[(i + 1) % refs.length])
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
  if (CASES === 400) expect(digest).toBe(expected);
  else process.stdout.write(`differential ${styleResolution} ${digest}\n`);
});
