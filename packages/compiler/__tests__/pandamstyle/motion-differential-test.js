/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-08.2 (#64): a style that uses nothing of this issue has the same classes,
 * rules, priorities, removals and `props` results as before, in the three
 * style resolution modes, and so has the stylesheet of the definition.
 *
 * The digests below were computed by this file with the compiler of b3b086a3:
 * it uses nothing that CE-08.2 adds. The styles are seeded combinations of what
 * was already there on the code that CE-08.2 touches: the animation and
 * transition records, the other records, filter lists, `transforms` tokens and
 * animation names, under a selector list, `:not()`, `@supports`, `@media` and
 * a pseudo-element.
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
const ref = (name) => ['$resource', name];
const [slow, quick] = ['durations.slow', 'durations.quick'].map(token);
const [c, d] = ['colors.c', 'colors.d'].map(token);
const [a, b] = ['spacing.a', 'spacing.b'].map(token);
const out = token('easings.out');
const line = token('borderWidths.line');

const FADE = [{ transitionProperty: 'all', transitionDuration: quick }];

const definition = {
  systemId: 'ce082-differential',
  tokens: {
    spacing: { a: { value: '4px' }, b: { value: '8px' } },
    colors: { c: { value: '#123456' }, d: { value: '#abcdef' } },
    durations: { slow: { value: '1s' }, quick: { value: '150ms' } },
    easings: { out: { value: 'cubic-bezier(0, 0, 0.2, 1)' } },
    transforms: { up: { value: 'translateY(-2px) scale(1.1)' } },
    borderWidths: { line: { value: '1px' } },
  },
  conditions: {
    list: ':hover, :active',
    not: ':not(:disabled)',
    before: '::before',
    grid: '@supports (display: grid)',
    wide: '@media (min-width: 40rem)',
    still: '@media (prefers-reduced-motion: reduce)',
  },
  resources: {
    lift: { kind: 'shadow', value: [{ x: 0, y: a, color: c }] },
    soft: {
      kind: 'filter',
      value: [
        { blur: a },
        { brightness: 1.2 },
        { hueRotate: '20deg' },
        { dropShadow: { x: 0, y: a, color: c } },
      ],
    },
    clear: { kind: 'filter', value: ['none'] },
    pulse: { kind: 'keyframes', value: { '50%': { opacity: 0.5, color: d } } },
    enter: {
      kind: 'animation',
      value: [{ animationName: ref('pulse'), animationDuration: slow }],
    },
  },
  propertyDomains: {
    transform: { values: ['none'], tokens: ['transforms'] },
    animationTimingFunction: {
      values: ['ease', 'step-end'],
      tokens: ['easings'],
    },
    transitionTimingFunction: { values: ['linear'], tokens: ['easings'] },
  },
  recipes: {
    box: {
      base: { animation: ref('enter'), transform: token('transforms.up') },
      variants: {
        on: { yes: { transition: FADE, filter: ref('soft') }, no: {} },
      },
    },
  },
};
const build = (styleResolution) =>
  compiler.buildDesignSystem(
    // A tuple has no legacy form.
    styleResolution === 'property-specificity'
      ? definition
      : { ...definition, recipes: {} },
    { styleResolution },
  );

const POOL = [
  ['animationName', [ref('pulse'), null]],
  ['animationDuration', [slow, quick]],
  ['animationDelay', [quick]],
  ['animationIterationCount', ['infinite']],
  ['animationTimingFunction', [out, 'ease', 'step-end']],
  ['transitionProperty', ['all', 'none']],
  ['transitionDuration', [slow, quick]],
  ['transitionTimingFunction', [out, 'linear']],
  ['transform', [token('transforms.up'), 'none', null]],
  ['filter', [ref('soft'), ref('clear')]],
  ['backdropFilter', [ref('soft')]],
  ['opacity', [0, 0.5, 1]],
  ['padding', [a, b]],
  ['paddingLeft', [a, b]],
];
const COMPOSITES = [
  ['animation', ['none', ref('enter')]],
  ['animation', [[{ animationDuration: slow, animationTimingFunction: out }]]],
  ['animation', [[{ animationName: ref('pulse'), animationDelay: quick }]]],
  ['transition', ['none', FADE]],
  ['transition', [[{ transitionProperty: 'all', transitionDelay: quick }]]],
  ['border', [[{ borderWidth: line, borderStyle: 'solid', borderColor: c }]]],
  ['margin', [[a, b]]],
];
const CONDITIONS = [
  ...[null, null, null],
  ...['list', 'not', 'before', 'grid', 'wide', 'still'],
];

function namespaces(pool) {
  let seed = 0x64;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  return Object.fromEntries(
    Array.from({ length: CASES }, (_, i) => {
      const style = {};
      for (let k = 1 + next(5); k > 0; k--) {
        const [property, values] = pool[next(pool.length)];
        const value = values[next(values.length)];
        const first = CONDITIONS[next(CONDITIONS.length)];
        const second = CONDITIONS[next(CONDITIONS.length)];
        style[property] =
          first == null || value === null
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
// Two digests were taken again for #474: a frame has the order of a style, so the
// one frame of `pulse` writes `color` before `opacity`. The animation has another
// name, and with it the classes that name it. Nothing else changed.
test.each([
  [
    'property-specificity',
    '92bff75c21d0a9ac8be933cbd447347a26c4823d2a4577b9471629d93c781ad8',
  ],
  [
    'application-order',
    '4f25b690fb7b43be62ff08b15d628db894d4a7e4e4ae2ada5081a704f86758e9',
  ],
  [
    'legacy-expand-shorthands',
    'eead00d3e6bfcfc6ee7ad262d4d3d0acfc0f3d258ddf1330d98a5715683ed8ba',
  ],
])('%s output is the one of the base', (styleResolution, expected) => {
  const system = build(styleResolution);
  const { compiled, injected } = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: namespaces(
      styleResolution === 'property-specificity'
        ? [...POOL, ...COMPOSITES]
        : POOL,
    ),
    options: { styleResolution },
  });
  const names = Object.keys(compiled);
  const refs = names.map((name) =>
    JSON.parse(
      JSON.stringify(toStyleRef(compiled[name], 'ce082-differential')),
    ),
  );
  // Later references remove or join earlier ones.
  const merged = refs.map(
    (own, i) =>
      props(own, refs[(i * 7 + 3) % refs.length], refs[(i + 1) % refs.length])
        .className,
  );
  const digest = createHash('sha256')
    .update(JSON.stringify([compiled, injected, merged, system.renderCss()]))
    .digest('hex');
  expect(names).toHaveLength(CASES);
  if (CASES === 400) expect(digest).toBe(expected);
  else process.stdout.write(`differential ${styleResolution} ${digest}\n`);
});
