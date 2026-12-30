/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.2 (#69): text, layer and animation bundles, which are resources of the
 * kind `declarations`. A bundle is worth the same declarations written at the
 * place of its `$use`: in `create`, a recipe, a slot and a compound, under
 * conditions, beside another bundle and own declarations, with `null`.
 */

'use strict';

const { loadCompiler } = require('./session-helpers');

const c = loadCompiler();
const { token } = c;
const use = (name) => ({ $use: ['$resource', name] });
const ref = (name) => ['$resource', name];

const TITLE = {
  fontFamily: token('fontFamilies.brand'),
  fontSize: { base: token('fontSizes.md'), wide: token('fontSizes.xl') },
  fontWeight: token('fontWeights.bold'),
  whiteSpace: 'nowrap',
};
const LAYER = {
  position: 'relative',
  zIndex: token('zIndices.raised'),
  backgroundImage: ref('sky'),
  boxShadow: { base: ref('soft'), hover: ref('deep') },
  overflow: 'hidden',
};
const MOTION = {
  animationName: { base: ref('pulse'), calm: 'none' },
  animationDuration: token('durations.slow'),
  opacity: { hover: 0.5 },
};
// What a bundle gives when its own `$use` is written out.
const FLAT = {
  title: TITLE,
  layer: LAYER,
  motion: MOTION,
  hero: { ...TITLE, ...LAYER, whiteSpace: null, position: 'absolute' },
};
const shadow = (blur) => [
  { x: 0, y: token('spacing.s'), blur, color: token('colors.ink') },
];
const RESOURCES = {
  brand: {
    kind: 'fontFace',
    value: { family: 'Brand', faces: [{ src: [{ local: 'Brand' }] }] },
  },
  sky: {
    kind: 'gradient',
    value: [
      {
        direction: 'to right',
        colors: [token('colors.ink'), token('colors.sky')],
      },
    ],
  },
  soft: { kind: 'shadow', value: shadow(token('spacing.s')) },
  deep: { kind: 'shadow', value: shadow(token('spacing.m')) },
  pulse: {
    kind: 'keyframes',
    value: { from: { opacity: 1 }, to: { opacity: 0.5 } },
  },
  title: { kind: 'declarations', value: TITLE },
  layer: { kind: 'declarations', value: LAYER },
  motion: { kind: 'declarations', value: MOTION },
  hero: {
    kind: 'declarations',
    value: {
      ...use('title'),
      ...LAYER,
      whiteSpace: null,
      position: 'absolute',
    },
  },
};
const definitionOf = (more = {}) => ({
  systemId: 'bundles',
  tokens: {
    fontFamilies: { brand: { value: [ref('brand'), 'sans-serif'] } },
    fontSizes: { md: { value: '16px' }, xl: { value: '24px' } },
    fontWeights: { bold: { value: 700 } },
    zIndices: { raised: { value: 2 } },
    spacing: { s: { value: '4px' }, m: { value: '12px' } },
    colors: { ink: { value: '#123456' }, sky: { value: '#abcdef' } },
    durations: { slow: { value: '900ms' } },
  },
  conditions: {
    wide: '@media (min-width: 48rem)',
    hover: ':hover',
    calm: '@media (prefers-reduced-motion: reduce)',
  },
  propertyDomains: { animationName: { values: ['none'] } },
  ...more,
  resources: { ...RESOURCES, ...more.resources },
});

const system = c.buildDesignSystem(definitionOf());

/**
 * A list of declarations and bundles as one style, twice: with `$use`, and
 * written out. An object holds one `$use`, so a list has at most one at each
 * place; a second bundle is under a condition.
 */
function* writes(entries, path = []) {
  for (const [key, value] of Object.entries(entries)) {
    if (key === '$use') yield* writes(FLAT[value[1]], path);
    else if (key.startsWith('_')) yield* writes(value, [...path, key]);
    else if (value !== null && value.constructor === Object && !isToken(value))
      for (const [name, own] of Object.entries(value))
        yield [name === 'base' ? path : [...path, `_${name}`], key, own];
    else yield [path, key, value];
  }
}
const isToken = (value) => Object.getOwnPropertySymbols(value).length > 0;
function writtenOut(style) {
  const out = {};
  for (const [path, key, value] of writes(style)) {
    let block = out;
    for (const name of path) block = block[name] ??= {};
    block[key] = value;
  }
  return out;
}

const rulesOf = ({ injected }) =>
  Object.entries(injected)
    .map(([name, { ltr, priority }]) => `${priority} ${name} ${ltr}`)
    .sort();
const expectSame = (style) => {
  const [a, b] = [style, writtenOut(style)].map((x) => system.create({ x }));
  expect(rulesOf(a)).toEqual(rulesOf(b));
  // The keys that the style removes or replaces in an earlier one.
  const keysOf = ({ compiled }) =>
    Object.entries(compiled.x)
      .map(([key, value]) => `${key} ${value}`)
      .sort();
  expect(keysOf(a)).toEqual(keysOf(b));
  return a;
};

test('a bundle is its declarations at the place where it is used', () => {
  const OWN = [
    { whiteSpace: null },
    { position: 'absolute' },
    { opacity: 0.8 },
    { fontSize: token('fontSizes.xl') },
    { boxShadow: null },
    { display: { wide: 'flex' } },
    { _hover: { overflow: null, position: 'absolute' } },
    { _wide: { animationName: 'none' } },
  ];
  let seed = 69;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  let rules = 0;
  for (let index = 0; index < 300; index++) {
    const names = Object.keys(FLAT);
    const parts = [
      use(names[next(4)]),
      ...Array.from({ length: next(4) }, () => OWN[next(OWN.length)]),
      // Not under a condition that the bundle has itself: see the last test.
      ...(next(2) === 0 ? [] : [{ _wide: use(['layer', 'motion'][next(2)]) }]),
      ...(next(2) === 0 ? [{ _calm: { _hover: use('title') } }] : []),
    ].sort(() => next(3) - 1);
    // A spread keeps the first place of a key and its last value: one place.
    const style = {};
    for (const part of parts)
      for (const [key, value] of Object.entries(part)) {
        delete style[key];
        style[key] = value;
      }
    rules += Object.keys(expectSame(style).injected).length;
  }
  expect(rules).toBeGreaterThan(2000);
});

test('the later of a bundle and an own declaration wins, also in props', () => {
  const css = (...styles) => {
    const all = styles.map((x) => system.create({ x }));
    const { className } = system.props(all.map(({ compiled }) => compiled.x));
    const rules = Object.assign({}, ...all.map(({ injected }) => injected));
    return className.split(' ').map((name) => rules[name]?.ltr ?? name);
  };
  const has = (list, text) => list.some((rule) => rule.includes(text));
  expect(
    has(css({ ...use('layer'), position: 'absolute' }), 'position:relative'),
  ).toBe(false);
  expect(
    has(css({ position: 'absolute', ...use('layer') }), 'position:absolute'),
  ).toBe(false);
  // Two bundles, in both orders.
  const [first, last] = [use('layer'), use('hero')];
  expect(has(css(first, last), 'position:absolute')).toBe(true);
  expect(has(css(first, last), 'position:relative')).toBe(false);
  expect(has(css(last, first), 'position:relative')).toBe(true);
  // `null` removes one declaration of the bundle and keeps the others.
  // As by hand, `null` takes the base arm and `hover: null` the other one.
  const removed = css(use('layer'), {
    boxShadow: { base: null, hover: null },
  });
  expect(has(removed, 'box-shadow')).toBe(false);
  expect(has(removed, 'overflow:hidden')).toBe(true);
  const [kept, ...others] = css(use('layer'), { boxShadow: null }).filter(
    (rule) => rule.includes('box-shadow'),
  );
  expect([kept.includes(':hover'), others]).toEqual([true, []]);
});

test('a recipe, a slot and a compound take a bundle as its declarations', () => {
  const recipesOf = (own) => ({
    card: {
      slots: ['root', 'title'],
      base: {
        root: { ...own(use('layer')), opacity: 0.8 },
        title: own(use('title')),
      },
      variants: {
        tone: {
          loud: { root: { _wide: own(use('motion')) }, title: {} },
          calm: {},
        },
        size: { sm: {}, md: { title: own({ ...use('hero'), opacity: null }) } },
      },
      compoundVariants: [
        {
          tone: 'loud',
          size: 'md',
          css: { root: own({ ...use('motion'), display: 'grid' }) },
        },
      ],
    },
  });
  const [a, b] = [(own) => own, writtenOut].map((own) =>
    c.buildDesignSystem(definitionOf({ recipes: recipesOf(own) })),
  );
  expect(a.renderCss()).toBe(b.renderCss());
  for (const tone of ['loud', 'calm'])
    for (const size of ['sm', 'md']) {
      const [x, y] = [a, b].map((own) => own.recipes.card({ tone, size }));
      for (const slot of ['root', 'title'])
        expect(a.props(x[slot])).toEqual(b.props(y[slot]));
    }
});

test('what a bundle holds is published with it, and only then', () => {
  const css = (name) => c.renderCss(system.create({ x: use(name) }).injected);
  expect(css('motion')).toContain('@keyframes pms-kf-');
  expect(css('title')).not.toContain('@keyframes');
  expect(css('layer')).toContain('linear-gradient(to right');
  // The face belongs to the token, which the bundle names.
  expect(system.renderCss()).toContain('@font-face');
  expect(css('title')).toContain(system.varsByToken['fontFamilies.brand']);
});

const refusalsOf = (run) => {
  try {
    run();
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error.diagnostics;
  }
  return [];
};

test('a bundle has the conditions of its declarations, not twice', () => {
  // The refusal is the one of the same declarations written by hand.
  const [bundle, hand] = [
    { _wide: use('title') },
    { _wide: writtenOut(use('title')) },
  ].map((x) => refusalsOf(() => system.create({ x })));
  expect(bundle.map(({ code, context }) => [code, context.reason])).toEqual([
    ['PMS_UNKNOWN_CONDITION', 'duplicate'],
  ]);
  expect(bundle[0].rule).toBe(hand[0].rule);
});

test('a bundle opens nothing that the policy or the visibility closes', () => {
  const hidden = {
    secretEdge: {
      kind: 'declarations',
      visibility: 'private',
      value: { position: 'relative' },
    },
  };
  const withSecret = c.buildDesignSystem(
    definitionOf({
      resources: hidden,
      recipes: { box: { base: use('secretEdge') } },
    }),
  );
  expect(withSecret.renderCss()).toContain('position:relative');
  const [page] = refusalsOf(() => withSecret.create({ x: use('secretEdge') }));
  const [absent] = refusalsOf(() => withSecret.create({ x: use('absent') }));
  expect([page.code, page.rule]).toEqual([absent.code, absent.rule]);

  // [resources, the code of the refusal]
  for (const [resources, code] of [
    [{ ...hidden, open: value(use('secretEdge')) }, 'PMS_PRIVATE_RESOURCE'],
    [{ open: value({ width: '7%' }) }, 'PMS_INVALID_RESOURCE'],
    [{ open: value({ objectFit: 'cover' }) }, 'PMS_INVALID_RESOURCE'],
    [{ open: value({ _absent: { display: 'flex' } }) }, 'PMS_INVALID_RESOURCE'],
    [{ open: value({ '& > *': { display: 'flex' } }) }, 'PMS_INVALID_RESOURCE'],
    [{ open: value(use('absent')) }, 'PMS_MISSING_RESOURCE'],
    [{ open: value(use('soft')) }, 'PMS_RESOURCE_KIND'],
    [{ a: value(use('b')), b: value(use('a')) }, 'PMS_RESOURCE_CYCLE'],
  ])
    expect(
      refusalsOf(() => c.buildDesignSystem(definitionOf({ resources }))).map(
        (own) => own.code,
      ),
    ).toEqual([code]);
});

const value = (style) => ({ kind: 'declarations', value: style });
