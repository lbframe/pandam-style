/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.1 (#51): a style that uses none of the new vocabulary has the same
 * classes, rules, priorities, removals and `props` results as before, in the
 * three style resolution modes.
 *
 * The digests below were computed by this file on `main` at 23f7343b, which it
 * runs on unchanged: it uses nothing that CE-04.1 adds. The styles are seeded
 * combinations of the values that `main` admits, by default or approved, under
 * a selector list, `:not()`, `@supports`, `@media` and a pseudo-element. The
 * three block-end longhands are left out: CE-04.1 changes them on purpose.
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
  systemId: 'ce041-differential',
  tokens: {
    spacing: { a: open('4px'), b: open('8px'), n: open('-4px') },
    sizes: { m: open('10rem') },
    colors: { c: open('#123456') },
    radii: { r: open('4px') },
    zIndices: { z: open(2) },
    ratios: { v: open('16 / 9') },
  },
  conditions: {
    list: ':hover, :focus-visible',
    not: ':not(:disabled)',
    before: '::before',
    grid: '@supports (display: grid)',
    wide: '@media (min-width: 40rem)',
  },
  // Vocabulary that `main` already approves.
  propertyDomains: {
    display: {
      values: [
        'flex',
        'inline-flex',
        'block',
        'grid',
        'none',
        'inline-grid',
        'inline-block',
      ],
    },
    position: {
      values: ['static', 'relative', 'absolute', 'sticky', 'fixed'],
    },
    width: {
      values: ['100%', 'auto', 'min-content', 'fit-content'],
      tokens: ['sizes', 'spacing'],
    },
    marginTop: { values: ['auto', '0', '-4px', '10%'], tokens: ['spacing'] },
    insetInlineStart: { values: ['auto', '0'], tokens: ['spacing'] },
    boxSizing: { values: ['border-box', 'content-box'] },
    alignItems: {
      values: [
        'stretch',
        'flex-start',
        'flex-end',
        'center',
        'baseline',
        'start',
        'end',
      ],
    },
    alignSelf: { values: ['flex-start', 'center', 'end', 'auto'] },
  },
};
const system = compiler.buildDesignSystem(definition);

const a = token('spacing.a');
const b = token('spacing.b');
const n = token('spacing.n');
const c = token('colors.c');
const size = token('sizes.m');

// [property, values]: every value is admitted by `main`.
const SIDES = [
  'Top',
  'Right',
  'Bottom',
  'Left',
  'BlockStart',
  'InlineStart',
  'InlineEnd',
];
const POOL = [
  ...SIDES.map((side) => [
    `margin${side}`,
    side === 'Top' ? [a, 'auto'] : [a, n],
  ]),
  ...SIDES.map((side) => [`padding${side}`, [a, b]]),
  ['top', [a, n]],
  ['right', [a, n]],
  ['bottom', [a, n]],
  ['left', [a, n]],
  ['insetBlockStart', [a, n]],
  ['insetInlineStart', [a, 'auto', '0']],
  ['insetInlineEnd', [a, n]],
  ['margin', [a, n]],
  ['padding', [a, b]],
  ['marginBlock', [a, n]],
  ['marginInline', ['auto']],
  ['paddingBlock', [a, b]],
  ['paddingInline', [a, b]],
  ['gap', [a, b]],
  ['rowGap', [a]],
  ['columnGap', [b]],
  ['display', ['flex', 'block', 'grid', 'none', 'inline-grid']],
  ['position', ['static', 'relative', 'absolute', 'sticky', 'fixed']],
  ['width', ['100%', 'auto', 'min-content', size, a]],
  ['height', ['100%', '24px', size]],
  ['minWidth', ['0', '100%', size]],
  ['maxWidth', ['100%', '320px', size]],
  ['minHeight', ['auto', size]],
  ['maxHeight', ['none', size]],
  ['inlineSize', ['auto', size]],
  ['blockSize', ['auto', size]],
  ['flexBasis', ['auto', '0%', '0', size]],
  ['flex', [0, 1, 2]],
  ['flexGrow', [0, 1]],
  ['flexShrink', [0, 1]],
  ['flexDirection', ['row', 'column']],
  ['alignItems', ['center', 'start', 'end', 'stretch']],
  ['alignSelf', ['flex-start', 'center', 'end', 'auto']],
  ['justifyContent', ['flex-start', 'center', 'space-between']],
  ['boxSizing', ['border-box', 'content-box']],
  ['aspectRatio', ['auto', token('ratios.v')]],
  ['zIndex', ['auto', token('zIndices.z')]],
  ['overflow', ['hidden']],
  ['color', [c]],
  ['opacity', [0, 0.5, 1]],
];
// Forms that only the default mode admits.
const COMPOSITES = [
  ['margin', [[a, b]]],
  ['padding', [[a, b, a, b]]],
  ['inset', [[a, b]]],
  ['insetBlock', [[a, b]]],
  ['marginInline', [[a, b]]],
  ['gap', [[a, b]]],
  ['flex', ['none', [1, 1, '0%']]],
];
const CONDITIONS = [null, null, null, 'list', 'not', 'before', 'grid', 'wide'];

function namespaces(mode) {
  const pool =
    mode === 'property-specificity' ? [...POOL, ...COMPOSITES] : POOL;
  let seed = 0x41;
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

/** Two pseudo-elements cannot meet: such a path is refused, before and after. */
function compileAll(styles, options) {
  return compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: styles,
    options,
  });
}

test.each([
  [
    'property-specificity',
    '36bc9c1312f1b4e6aebe80c4e3e53caeacc4565bb88e78e663715c1c713648f1',
  ],
  [
    'application-order',
    '196f7f9238f30682c4649bd1917d2e4696b644c64effc5f2fcffd5673db0bb2d',
  ],
  [
    'legacy-expand-shorthands',
    '5182101899b659219aa5b473e2babd7bb6d89a36b494fdd82b8c0a79fec75e9c',
  ],
])('%s output is the one of main', (styleResolution, expected) => {
  const result = compileAll(namespaces(styleResolution), { styleResolution });
  const names = Object.keys(result.compiled);
  const refs = names.map((name) =>
    JSON.parse(
      JSON.stringify(toStyleRef(result.compiled[name], 'ce041-differential')),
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
