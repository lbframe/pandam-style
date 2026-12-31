/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-06.1 (#57): a style that uses none of the new vocabulary has the same
 * classes, rules, priorities, removals, published sheet and `props` results as
 * before, in the three style resolution modes.
 *
 * The digests below were computed by this file on `main` at 23f7343b, which it
 * runs on unchanged: it uses nothing that CE-06.1 adds. The styles are seeded
 * combinations of values that `main` admits, by default or approved, with the
 * text and box properties that the new bundles declare (`display`, `overflow`,
 * `whiteSpace`) among them, under a selector list, `:not()`, `@supports`,
 * `@media` and a pseudo-element. `:focus-visible` is left out: CE-07.2 changes
 * its priority on purpose.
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
const definition = {
  systemId: 'ce061-differential',
  tokens: {
    spacing: { a: open('4px'), b: open('8px'), n: open('-4px') },
    colors: { c: open('#123456') },
    fontSizes: { f: open('14px') },
    lineHeights: { l: open('20px') },
    letterSpacings: { s: open('1px') },
    fontFamilies: { m: open('monospace') },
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
    textAlign: { values: ['left', 'start', 'end', 'center', 'justify'] },
    whiteSpace: {
      values: ['nowrap', 'normal', 'pre', 'pre-wrap', 'pre-line'],
    },
    overflow: { values: ['hidden', 'visible', 'clip', 'auto'] },
    textDecorationLine: { values: ['none', 'underline', 'line-through'] },
  },
};
const system = compiler.buildDesignSystem(definition);

const a = token('spacing.a');
const b = token('spacing.b');
const n = token('spacing.n');

// [property, values]: every value is admitted by `main`.
const POOL = [
  ['textAlign', ['left', 'start', 'end', 'center', 'justify']],
  ['whiteSpace', ['nowrap', 'normal', 'pre', 'pre-wrap', 'pre-line']],
  ['overflow', ['hidden', 'visible', 'clip', 'auto']],
  ['display', ['flex', 'inline-flex', 'block', 'grid', 'none', 'inline-block']],
  ['color', [token('colors.c')]],
  ['fontSize', [token('fontSizes.f')]],
  ['fontFamily', [token('fontFamilies.m')]],
  ['fontStyle', ['normal', 'italic']],
  ['lineHeight', [token('lineHeights.l')]],
  ['letterSpacing', [token('letterSpacings.s')]],
  ['textDecorationLine', ['none', 'underline', 'line-through']],
  ['textUnderlineOffset', [a, n]],
  ['margin', [a, n]],
  ['marginTop', [a, n]],
  ['padding', [a, b]],
  ['paddingInlineStart', [a, b]],
  ['width', ['100%', 'fit-content', '24px']],
  ['maxWidth', ['100%', '320px']],
  ['opacity', [0, 0.5, 1]],
];
// Forms that only the default mode admits.
const COMPOSITES = [
  ['margin', [[a, b]]],
  ['padding', [[a, b, a, b]]],
  ['flex', ['none', [1, 1, '0%']]],
  [
    'font',
    [[{ fontSize: token('fontSizes.f'), fontFamily: token('fontFamilies.m') }]],
  ],
];
const CONDITIONS = [null, null, null, 'list', 'not', 'before', 'grid', 'wide'];

function namespaces(mode) {
  const pool =
    mode === 'property-specificity' ? [...POOL, ...COMPOSITES] : POOL;
  let seed = 0x61;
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
    'f091fbd3ce05e2ee568a4ab0cff24aa9091aea83368fbb417f07a2b364d811c2',
  ],
  [
    'application-order',
    '6232ebc61f601b2ec8b1acc0819960f7f4878d3a42a6b9bbc31e9f52e6136374',
  ],
  [
    'legacy-expand-shorthands',
    '49ab0927a5ce9973b0f25703318c00bb83a312284eab7b1087dfa289d6e30321',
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
      JSON.stringify(toStyleRef(result.compiled[name], 'ce061-differential')),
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
  if (CASES === 400) expect(digest).toBe(expected);
  else process.stdout.write(`differential ${styleResolution} ${digest}\n`);
});
