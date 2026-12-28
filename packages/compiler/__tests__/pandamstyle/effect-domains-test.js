/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.2 (#60): the `background`, `mask` and `filter` resources, the wider
 * `gradient` and `shadow` ones, and the opt-in effect rows: what is accepted
 * and written, what is refused and where, order and resets, composition by
 * recipes, slots, themes and conditions, generated vocabulary, targets and
 * incremental builds. What a browser paints is in `effect-render-test.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadCompiler } = require('./session-helpers');

const compiler = loadCompiler();
const { token, targets } = compiler;
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];

const open = (value) => ({ value, visibility: 'public' });
const ref = (name) => ['$resource', name];
const [red, ink] = [token('colors.red'), token('colors.ink')];
const gap = token('spacing.gap');
const fade = { colors: [red, ink] };
const tokens = {
  colors: { red: open('#f00'), ink: open('#123') },
  spacing: {
    gap: open('8px'),
    back: open('-8px'),
    part: open('10%'),
    two: open('1px 2px'),
  },
  filters: { soft: open('blur(2px)') },
  opacities: { dim: open('0.35') },
};
const definition = {
  systemId: 'ce052-domains',
  tokens,
  themes: { dark: { tokens: { colors: { red: { value: '#900' } } } } },
  conditions: {
    hover: ':hover',
    list: ':hover, :active',
    off: ':not([data-on])',
    before: '::before',
    grid: '@supports (display: grid)',
    wide: '@media (min-width: 40rem)',
  },
};
const build = (resources, extra = {}, options = {}) =>
  compiler.buildDesignSystem({ ...definition, ...extra, resources }, options);

function refused(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics != null) return error.diagnostics[0];
    throw error;
  }
  throw new Error('nothing was refused');
}

/** The declarations of one rule, with the tokens by name. */
function written(system, style) {
  const { injected } = system.create({ n: style });
  const names = Object.entries(system.varsByToken).map(([id, css]) => [
    css,
    `$${id.split('.')[1]}`,
  ]);
  return Object.values(injected).map((rule) =>
    names.reduce(
      (text, [css, name]) => text.replaceAll(css, name),
      rule.ltr.slice(rule.ltr.indexOf('{') + 1, -1),
    ),
  );
}
const one = (kind, value, property = kind) =>
  written(build({ r: { kind, value } }), { [property]: ref('r') })[0];
/** The declarations that a structure states: its resets are left out. */
const stated = (text) =>
  text.split(';').filter((declaration) => !declaration.endsWith(':initial'));

describe('layers', () => {
  const system = build({
    shade: { kind: 'gradient', value: [{ direction: 'to left', ...fade }] },
    hero: {
      kind: 'background',
      value: [
        {
          image: ref('shade'),
          position: { x: { right: gap }, y: 'top' },
          size: { width: '40px' },
          repeat: { x: 'round', y: 'no-repeat' },
          blend: 'screen',
        },
        { image: 'none' },
        { image: fade, size: 'cover', clip: 'padding-box', color: ink },
      ],
    },
    edge: {
      kind: 'mask',
      value: [
        { image: ref('shade'), composite: 'intersect', repeat: 'space' },
        { image: fade, position: { y: '25%' } },
      ],
    },
    flat: { kind: 'background', value: [{ color: red }] },
    none: { kind: 'background', value: ['none'] },
    whole: { kind: 'mask', value: ['none'] },
  });
  const LEFT = 'linear-gradient(to left,$red,$ink)';
  const DOWN = 'linear-gradient($red,$ink)';

  test('a background', () => {
    expect(written(system, { background: ref('hero') })).toEqual([
      [
        `background-image:${LEFT},none,${DOWN}`,
        'background-position:right $gap top 0,0% 0%,0% 0%',
        'background-size:40px auto,auto,cover',
        'background-repeat:round no-repeat,repeat,repeat',
        'background-attachment:initial',
        'background-origin:initial',
        'background-clip:border-box,border-box,padding-box',
        'background-blend-mode:screen,normal,normal',
        'background-color:$ink',
      ].join(';'),
    ]);
  });

  test('a mask', () => {
    expect(written(system, { mask: ref('edge') })).toEqual([
      [
        `mask-image:${LEFT},${DOWN}`,
        'mask-position:0% 0%,center 25%',
        'mask-size:initial',
        'mask-repeat:space,repeat',
        'mask-origin:initial',
        'mask-clip:initial',
        'mask-composite:intersect,add',
      ].join(';'),
    ]);
  });

  test('every value of a kind declares the same properties', () => {
    const properties = (style) =>
      written(system, style).map((text) =>
        text.split(';').map((declaration) => declaration.split(':')[0]),
      );
    const [hero] = properties({ background: ref('hero') });
    expect(properties({ background: ref('none') })).toEqual([hero]);
    expect(properties({ background: ref('flat') })).toEqual([hero]);
    expect(properties({ mask: ref('whole') })).toEqual(
      properties({ mask: ref('edge') }),
    );
    expect(stated(written(system, { background: ref('none') })[0])).toEqual([]);
    expect(stated(written(system, { background: ref('flat') })[0])).toEqual([
      'background-color:$red',
    ]);
  });

  test.each([
    [{ x: 'left' }, 'left center'],
    [{ y: 'bottom' }, 'center bottom'],
    [{ x: '10%', y: '-4px' }, '10% -4px'],
    [{ x: gap, y: 0 }, '$gap 0'],
    [{ x: { right: '8px' } }, 'right 8px top 50%'],
    [{ x: { left: 0 }, y: { bottom: gap } }, 'left 0 bottom $gap'],
    [{ x: '10%', y: { bottom: '1px' } }, 'left 10% bottom 1px'],
    [{ x: 'right', y: { top: '1px' } }, 'right 0 top 1px'],
  ])('position %j', (position, css) => {
    expect(stated(one('mask', [{ image: fade, position }]))).toContain(
      `mask-position:${css}`,
    );
  });
});

describe('gradients of a definition', () => {
  test.each([
    [{ direction: '45deg' }, 'linear-gradient(45deg,$red,$ink)'],
    [
      { direction: 'to top left', repeating: true },
      'repeating-linear-gradient(to top left,$red,$ink)',
    ],
    [{ type: 'radial' }, 'radial-gradient($red,$ink)'],
    [
      {
        type: 'radial',
        shape: 'circle',
        extent: 'closest-side',
        center: { x: 'left', y: '20%' },
      },
      'radial-gradient(circle closest-side at left 20%,$red,$ink)',
    ],
    [
      {
        type: 'conic',
        from: '0.25turn',
        center: { x: { right: '1px' } },
        colors: [red, { color: ink, at: ['90deg', '50%'] }],
      },
      'conic-gradient(from .25turn at right 1px top 50%,$red,$ink 90deg 50%)',
    ],
    [
      { colors: [{ color: red, at: 0 }, { color: ink, at: '12px' }, red] },
      'linear-gradient($red 0,$ink 12px,$red)',
    ],
  ])('%j', (fields, css) => {
    const [text] = one(
      'gradient',
      [{ ...fade, ...fields }],
      'backgroundImage',
    ).split(';');
    expect(text).toBe(`background-image:${css}`);
  });
});

describe('filters and shadows', () => {
  const list = [
    { blur: '4px' },
    { blur: gap },
    { brightness: 1.2 },
    { contrast: '150%' },
    { saturate: 0 },
    { grayscale: 1 },
    { invert: '20%' },
    { opacity: 0.5 },
    { sepia: 0.25 },
    { hueRotate: '-20deg' },
    { dropShadow: { x: 0, y: gap, blur: gap, color: red } },
  ];
  test.each(['filter', 'backdropFilter'])('%s', (property) => {
    const text = one('filter', list, property);
    expect(text.slice(text.indexOf(':') + 1)).toBe(
      'blur(4px) blur($gap) brightness(1.2) contrast(150%) saturate(0) ' +
        'grayscale(1) invert(20%) opacity(.5) sepia(.25) hue-rotate(-20deg) ' +
        'drop-shadow(0 $gap $gap $red)',
    );
    expect(one('filter', ['none'], property)).toMatch(/:none$/);
  });

  test('a shadow without spread and inset is a text shadow too', () => {
    const plain = [
      { x: 0, y: gap, color: red },
      { x: gap, y: 0, blur: gap, color: ink },
    ];
    const system = build({
      plain: { kind: 'shadow', value: plain },
      alias: { kind: 'shadow', value: ref('plain') },
      spread: { kind: 'shadow', value: [{ ...plain[0], spread: gap }] },
      inset: { kind: 'shadow', value: [{ ...plain[0], inset: true }] },
      none: { kind: 'shadow', value: ['none'] },
    });
    for (const name of ['plain', 'alias']) {
      expect(written(system, { textShadow: ref(name) })).toEqual([
        'text-shadow:0 $gap 0 $red,$gap 0 $gap $ink',
      ]);
      expect(written(system, { boxShadow: ref(name) })).toEqual([
        'box-shadow:0 $gap 0 0 $red,$gap 0 $gap 0 $ink',
      ]);
    }
    expect(written(system, { textShadow: ref('none') })).toEqual([
      'text-shadow:none',
    ]);
    for (const name of ['spread', 'inset']) {
      expect(system.create({ n: { boxShadow: ref(name) } })).toBeDefined();
      expect(
        refused(() => system.create({ n: { textShadow: ref(name) } })),
      ).toMatchObject({
        code: 'PMS_RESOURCE_KIND',
        context: { property: 'textShadow' },
      });
    }
    expect(
      Object.entries(system.snapshot.vocabulary.resources).map(
        ([name, { properties }]) => [name, properties],
      ),
    ).toEqual([
      ['plain', ['boxShadow', 'textShadow']],
      ['alias', ['boxShadow', 'textShadow']],
      ['spread', ['boxShadow']],
      ['inset', ['boxShadow']],
      ['none', ['boxShadow', 'textShadow']],
    ]);
  });
});

describe('refused in a definition', () => {
  const image = fade;
  // [kind, value, reason, path below the property]
  const CASES = [
    ['background', [], 'layer-count', []],
    ['background', Array(17).fill({ image }), 'layer-count', []],
    ['background', [{ image }, 'none'], 'layer-shape', ['1']],
    ['background', [{ image, sise: 'cover' }], 'layer-shape', ['0']],
    ['background', [{ size: 'cover' }], 'layer-image', ['0']],
    ['background', [{}], 'layer-image', ['0']],
    [
      'background',
      [{ image, color: red }, { image }],
      'color-of-last-layer',
      ['0', 'color'],
    ],
    ['background', [{ color: 'red' }], 'expected-token', ['0', 'color']],
    ['background', [{ image: 'url(a.png)' }], 'layer-shape', ['0', 'image']],
    [
      'background',
      [{ image: { colors: [red] } }],
      'gradient-colors',
      ['0', 'image', 'colors'],
    ],
    ['background', [{ image, size: 'big' }], 'keyword', ['0', 'size']],
    [
      'background',
      [{ image, size: { width: '-1px' } }],
      'out-of-bounds',
      ['0', 'size', 'width'],
    ],
    [
      'background',
      [{ image, size: { width: 4 } }],
      'number-not-length',
      ['0', 'size', 'width'],
    ],
    [
      'background',
      [{ image, position: 'left' }],
      'position',
      ['0', 'position'],
    ],
    [
      'background',
      [{ image, position: { x: 'top' } }],
      'number',
      ['0', 'position', 'x'],
    ],
    [
      'background',
      [{ image, position: { x: { bottom: '1px' } } }],
      'expected-token',
      ['0', 'position', 'x'],
    ],
    [
      'background',
      [{ image, position: { x: 'calc(1px + 1%)' } }],
      'number',
      ['0', 'position', 'x'],
    ],
    [
      'background',
      [{ image, repeat: { x: 'repeat-x' } }],
      'keyword',
      ['0', 'repeat', 'x'],
    ],
    ['background', [{ image, origin: 'text' }], 'keyword', ['0', 'origin']],
    ['background', [{ image, clip: 'no-clip' }], 'keyword', ['0', 'clip']],
    [
      'background',
      [{ image, blend: 'plus-lighter' }],
      'keyword',
      ['0', 'blend'],
    ],
    [
      'background',
      [{ image, attachment: 'sticky' }],
      'keyword',
      ['0', 'attachment'],
    ],
    ['mask', [{ image, blend: 'multiply' }], 'layer-shape', ['0']],
    ['mask', [{ image, color: red }], 'layer-shape', ['0']],
    ['mask', [{ image, clip: 'text' }], 'keyword', ['0', 'clip']],
    [
      'mask',
      [{ image, composite: 'source-over' }],
      'keyword',
      ['0', 'composite'],
    ],
    ['filter', [], 'filter-count', []],
    ['filter', [{ blur: '-1px' }], 'out-of-bounds', ['0', 'blur']],
    ['filter', [{ blur: 2 }], 'number-not-length', ['0', 'blur']],
    ['filter', [{ blur: '2%' }], 'unit-not-applicable', ['0', 'blur']],
    [
      'filter',
      [{ blur: token('spacing.back') }],
      'token-value-out-of-domain',
      ['0', 'blur'],
    ],
    [
      'filter',
      [{ blur: token('spacing.part') }],
      'length-required',
      ['0', 'blur'],
    ],
    ['filter', [{ blur: '2.0px' }], 'non-canonical', ['0', 'blur']],
    [
      'filter',
      [{ brightness: '1px' }],
      'unit-not-applicable',
      ['0', 'brightness'],
    ],
    ['filter', [{ contrast: -1 }], 'out-of-bounds', ['0', 'contrast']],
    ['filter', [{ grayscale: 1.5 }], 'out-of-bounds', ['0', 'grayscale']],
    ['filter', [{ opacity: '120%' }], 'out-of-bounds', ['0', 'opacity']],
    ['filter', [{ saturate: Infinity }], 'non-finite', ['0', 'saturate']],
    ['filter', [{ hueRotate: 90 }], 'number-not-length', ['0', 'hueRotate']],
    [
      'filter',
      [{ hueRotate: '1px' }],
      'unit-not-applicable',
      ['0', 'hueRotate'],
    ],
    ['filter', [{ url: '#a' }], 'filter-function', ['0']],
    ['filter', [{ toString: 1 }], 'filter-function', ['0']],
    ['filter', [{ blur: '1px', sepia: 1 }], 'filter-function', ['0']],
    ['filter', ['blur(1px)'], 'filter-function', ['0']],
    [
      'filter',
      [{ dropShadow: { x: 0, y: 0, color: red, spread: gap } }],
      'layer-shape',
      ['0', 'dropShadow'],
    ],
    [
      'filter',
      [{ dropShadow: { x: '1px', y: 0, color: red } }],
      'expected-token',
      ['0', 'dropShadow', 'x'],
    ],
    ['gradient', [{ ...fade, type: 'mesh' }], 'gradient-type', ['0', 'type']],
    [
      'gradient',
      [{ ...fade, repeating: 1 }],
      'expected-boolean',
      ['0', 'repeating'],
    ],
    [
      'gradient',
      [{ ...fade, shape: 'circle' }],
      'gradient-field',
      ['0', 'shape'],
    ],
    [
      'gradient',
      [{ ...fade, type: 'conic', direction: '1deg' }],
      'gradient-field',
      ['0', 'direction'],
    ],
    [
      'gradient',
      [{ ...fade, direction: 'left' }],
      'gradient-direction',
      ['0', 'direction'],
    ],
    [
      'gradient',
      [{ ...fade, direction: '45' }],
      'number-not-length',
      ['0', 'direction'],
    ],
    [
      'gradient',
      [{ colors: [red, { color: ink, at: '1deg' }] }],
      'unit-not-applicable',
      ['0', 'colors', '1', 'at'],
    ],
    [
      'gradient',
      [{ colors: [red, { color: ink, at: ['1%', '2%', '3%'] }] }],
      'stop-position',
      ['0', 'colors', '1', 'at'],
    ],
    [
      'gradient',
      [{ colors: [red, { at: '1%' }] }],
      'expected-token',
      ['0', 'colors', '1', 'color'],
    ],
  ];
  test.each(CASES)('%s %j: %s', (kind, value, reason, where) => {
    const diagnostic = refused(() => build({ r: { kind, value } }));
    expect(diagnostic).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      rule: 'definition.resources',
      context: {
        resource: 'r',
        reason,
        path: [
          0,
          'value',
          ...(kind === 'gradient' ? ['backgroundImage'] : []),
          ...where,
        ],
      },
    });
    // The same structure inside a declaration set or a recipe has no name of
    // its own, so nothing but a reference is taken there.
    if (kind === 'filter' || kind === 'mask') {
      for (const run of [
        () => build({ s: { kind: 'declarations', value: { [kind]: value } } }),
        () => build(undefined, { recipes: { x: { base: { [kind]: value } } } }),
      ]) {
        expect(refused(run)).toBeDefined();
      }
    }
  });

  test('an image is one gradient: another kind, a missing name and a list are refused', () => {
    const using = (resources) => () =>
      build({
        ...resources,
        r: { kind: 'background', value: [{ image: ref('i') }] },
      });
    expect(
      refused(using({ i: { kind: 'filter', value: [{ sepia: 1 }] } })),
    ).toMatchObject({
      code: 'PMS_RESOURCE_KIND',
      context: { resource: 'r' },
    });
    expect(refused(using({}))).toMatchObject({
      code: 'PMS_MISSING_RESOURCE',
      context: { resource: 'r' },
    });
    expect(
      refused(using({ i: { kind: 'gradient', value: [fade, fade] } })),
    ).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      context: { reason: 'single-gradient' },
    });
    expect(
      refused(
        using({
          i: { kind: 'gradient', visibility: 'private', value: [fade] },
        }),
      ),
    ).toMatchObject({ code: 'PMS_PRIVATE_RESOURCE' });
  });

  test('a theme value is checked as the base value is', () => {
    const themes = {
      dark: { tokens: { spacing: { gap: { value: '-1px' } } } },
    };
    expect(
      refused(() =>
        build({ r: { kind: 'filter', value: [{ blur: gap }] } }, { themes }),
      ),
    ).toMatchObject({ code: 'PMS_INVALID_RESOURCE' });
  });

  test('the domain of a page property does not limit a part of a structure', () => {
    const value = [{ x: gap, y: 0, blur: gap, color: red }];
    const system = build(
      {
        r: { kind: 'shadow', value },
        f: { kind: 'filter', value: [{ dropShadow: value[0] }] },
      },
      {
        propertyDomains: {
          color: { values: ['transparent'] },
          marginLeft: { values: ['auto'] },
          paddingLeft: { values: ['0'] },
        },
      },
    );
    expect(written(system, { boxShadow: ref('r') })).toEqual([
      'box-shadow:$gap 0 $gap 0 $red',
    ]);
    expect(refused(() => system.create({ n: { color: red } }))).toMatchObject({
      code: 'PMS_FORBIDDEN_VALUE',
    });
  });
});

test('an override of `filter` governs `filter` and not `backdropFilter`', () => {
  const system = build(
    { r: { kind: 'filter', value: [{ blur: '1px' }] } },
    { propertyDomains: { filter: { values: ['none'] } } },
  );
  expect(written(system, { backdropFilter: ref('r'), filter: 'none' })).toEqual(
    ['backdrop-filter:blur(1px)', 'filter:none'],
  );
  expect(
    refused(() => system.create({ n: { filter: ref('r') } })),
  ).toMatchObject({ code: 'PMS_FORBIDDEN_VALUE' });
});

describe('refused in a page', () => {
  const system = build({
    hero: { kind: 'background', value: [{ image: fade }] },
    edge: { kind: 'mask', value: [{ image: fade }] },
    glass: { kind: 'filter', value: [{ blur: '1px' }] },
    shade: { kind: 'gradient', value: [fade] },
    secret: {
      kind: 'filter',
      visibility: 'private',
      value: [{ blur: '1px' }],
    },
  });
  test.each([
    ['background', [{ image: fade }], 'PMS_UNSUPPORTED_PROPERTY_FORM'],
    ['mask', [{ image: fade }], 'PMS_UNSUPPORTED_PROPERTY'],
    ['mask', 'none', 'PMS_UNSUPPORTED_PROPERTY'],
    ['filter', [{ blur: '1px' }], 'PMS_FORBIDDEN_VALUE'],
    ['backdropFilter', 'blur(1px)', 'PMS_UNSUPPORTED_PROPERTY'],
    ['maskImage', ref('shade'), 'PMS_RESOURCE_KIND'],
    ['filter', ref('hero'), 'PMS_RESOURCE_KIND'],
    ['mask', ref('hero'), 'PMS_RESOURCE_KIND'],
    ['background', ref('shade'), 'PMS_RESOURCE_KIND'],
    ['filter', ref('secret'), 'PMS_MISSING_RESOURCE'],
    // What holds a number is written by the definition only.
    [
      'backgroundImage',
      [{ ...fade, direction: '45deg' }],
      'PMS_INVALID_RESOURCE',
    ],
    ['backgroundImage', [{ ...fade, type: 'radial' }], 'PMS_INVALID_RESOURCE'],
    [
      'backgroundImage',
      [{ colors: [red, { color: ink, at: '1%' }] }],
      'PMS_INVALID_RESOURCE',
    ],
    ['backgroundImage', ['none'], 'PMS_INVALID_RESOURCE'],
    ['backgroundSize', 'cover', 'PMS_UNSUPPORTED_PROPERTY'],
    ['mixBlendMode', 'multiply', 'PMS_UNSUPPORTED_PROPERTY'],
  ])('%s: %j', (property, value, code) => {
    expect(
      refused(() => system.create({ n: { [property]: value } })),
    ).toMatchObject({ code });
  });

  test('a direct gradient of a page keeps its form', () => {
    expect(
      written(system, {
        backgroundImage: [{ direction: 'to left', ...fade }, fade],
      }),
    ).toEqual([
      'background-image:linear-gradient(to left,$red,$ink),linear-gradient($red,$ink)',
    ]);
  });
});

describe('order, resets and modes', () => {
  const resources = {
    hero: {
      kind: 'background',
      value: [{ image: fade, size: 'cover', blend: 'multiply', color: ink }],
    },
    none: { kind: 'background', value: ['none'] },
    edge: { kind: 'mask', value: [{ image: fade }] },
    glass: { kind: 'filter', value: [{ blur: '1px' }] },
    lift: { kind: 'shadow', value: [{ x: 0, y: gap, color: red }] },
    round: { kind: 'gradient', value: [{ ...fade, type: 'radial' }] },
  };
  const propertyDomains = {
    backgroundSize: { values: ['contain', '20px'] },
    backgroundPositionX: { values: ['right', '10%'] },
    backgroundBlendMode: { values: ['screen'] },
  };

  test('a longhand of the page wins over the resource, in either order', () => {
    const system = build(resources, { propertyDomains });
    const { compiled, injected } = system.create({
      hero: { background: ref('hero') },
      own: {
        backgroundColor: red,
        backgroundSize: 'contain',
        backgroundPositionX: 'right',
        backgroundBlendMode: 'screen',
        backgroundImage: ref('round'),
      },
    });
    const priority = (name) =>
      Object.keys(injected)
        .filter((key) => Object.values(compiled[name]).includes(key))
        .map((key) => injected[key].priority);
    const [group] = priority('hero');
    expect(priority('own')).toHaveLength(5);
    for (const value of priority('own')) expect(value).toBeGreaterThan(group);
    // Both stay on the element: nothing depends on the order of the styles.
    const classes = (...styles) =>
      system
        .props(...styles)
        .className.split(' ')
        .sort();
    expect(classes(compiled.hero, compiled.own)).toEqual(
      classes(compiled.own, compiled.hero),
    );
  });

  test('a later resource replaces an earlier one and the component record', () => {
    const system = build(resources);
    const { compiled } = system.create({
      hero: { background: ref('hero') },
      none: { background: ref('none') },
      record: { background: [{ backgroundColor: red }] },
    });
    const names = Object.keys(compiled);
    for (const first of names) {
      for (const second of names) {
        expect(system.props(compiled[first], compiled[second])).toEqual(
          system.props(compiled[second]),
        );
      }
    }
  });

  test.each(['hover', 'list', 'off', 'before', 'grid', 'wide'])(
    'the opposite value under `%s` declares everything again',
    (condition) => {
      const system = build(resources);
      const { injected } = system.create({
        n: { background: { default: ref('hero'), [condition]: ref('none') } },
      });
      const names = Object.values(injected).map(({ ltr }) =>
        [...ltr.matchAll(/[{;](background-[a-z-]+):/g)].map((m) => m[1]),
      );
      // A selector list has one rule for each of its selectors.
      expect(names.length).toBeGreaterThan(1);
      expect(names[0]).toHaveLength(9);
      for (const group of names) {
        expect(new Set(group)).toEqual(new Set(names[0]));
      }
    },
  );

  test.each(MODES)('%s', (styleResolution) => {
    const system = build(resources, {}, { styleResolution });
    for (const [property, name] of [
      ['filter', 'glass'],
      ['backdropFilter', 'glass'],
      ['textShadow', 'lift'],
      ['boxShadow', 'lift'],
      ['backgroundImage', 'round'],
    ]) {
      expect(written(system, { [property]: ref(name) })).toHaveLength(1);
    }
    for (const [property, name] of [
      ['background', 'hero'],
      ['background', 'none'],
      ['mask', 'edge'],
    ]) {
      const run = () => system.create({ n: { [property]: ref(name) } });
      if (styleResolution === 'property-specificity') {
        expect(run()).toBeDefined();
      } else {
        expect(refused(run)).toMatchObject({
          code: 'PMS_UNSUPPORTED_PROPERTY_FORM',
          rule: 'supported-properties.composite-mode',
          context: { property, styleResolution },
        });
      }
    }
  });
});

describe('rows', () => {
  const APPROVED = {
    backgroundPositionX: ['left', 'center', 'right', '10%', '-4px'],
    backgroundPositionY: ['top', 'center', 'bottom', '0'],
    backgroundSize: ['auto', 'cover', 'contain', '12px'],
    backgroundRepeat: ['no-repeat', 'space', 'round', 'repeat-x', 'repeat-y'],
    backgroundAttachment: ['scroll', 'fixed', 'local'],
    backgroundOrigin: ['border-box', 'padding-box', 'content-box'],
    backgroundBlendMode: ['multiply', 'luminosity'],
    mixBlendMode: ['difference', 'plus-lighter', 'normal'],
  };
  const propertyDomains = Object.fromEntries(
    Object.entries(APPROVED).map(([key, values]) => [key, { values }]),
  );
  const css = (key) => key.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);

  test.each(
    Object.entries(APPROVED).flatMap(([key, values]) =>
      values.flatMap((value) => MODES.map((mode) => [key, value, mode])),
    ),
  )('%s: %j in %s', (key, value, styleResolution) => {
    const system = build(undefined, { propertyDomains }, { styleResolution });
    expect(written(system, { [key]: value })).toEqual([`${css(key)}:${value}`]);
  });

  test.each([
    ['backgroundSize', '-1px'],
    ['backgroundSize', 12],
    ['backgroundSize', '1px 2px'],
    ['backgroundPositionX', 'top'],
    ['backgroundRepeat', 'repeat space'],
    ['backgroundBlendMode', 'plus-lighter'],
    ['mixBlendMode', 'plus-darker'],
    ['mixBlendMode', 'multiply, screen'],
  ])('a definition cannot approve %s: %j', (key, value) => {
    expect(
      refused(() =>
        build(undefined, { propertyDomains: { [key]: { values: [value] } } }),
      ),
    ).toMatchObject({ code: 'PMS_INVALID_PROPERTY_DOMAIN' });
  });
});

describe('composition', () => {
  test('conditions, recipes, slots and themes select the same rules as a page', () => {
    const resources = {
      hero: { kind: 'background', value: [{ image: fade }] },
      none: { kind: 'background', value: ['none'] },
      edge: { kind: 'mask', value: [{ image: fade }] },
      glass: { kind: 'filter', visibility: 'private', value: [{ blur: gap }] },
      open: { kind: 'filter', value: [{ blur: gap }] },
    };
    const system = build(resources, {
      recipes: {
        panel: {
          base: { background: ref('hero') },
          variants: {
            tone: {
              flat: { background: ref('none') },
              glass: { backdropFilter: ref('glass') },
            },
          },
        },
        card: {
          slots: ['media', 'body'],
          base: { media: { mask: ref('edge') }, body: {} },
          variants: { on: { yes: { body: { filter: ref('glass') } } } },
        },
      },
    });
    const published = Object.values(system.injected).map((rule) => rule.ltr);
    const { injected } = build(resources).create({
      a: { background: ref('hero') },
      b: { background: ref('none') },
      c: { backdropFilter: ref('open') },
      d: { mask: ref('edge') },
      e: { filter: ref('open') },
    });
    const rules = Object.values(injected).map((rule) => rule.ltr);
    expect(rules).toHaveLength(5);
    for (const rule of rules) expect(published).toContain(rule);
    // A theme changes the variables, never the rule.
    expect(rules.join('')).not.toMatch(/#f00|#900|8px/);
  });

  test('finite opacity choices work under conditions and in recipes', () => {
    const system = build(undefined, {
      propertyDomains: {
        opacity: { values: [0, 0.42, 1], tokens: ['opacities'] },
      },
      recipes: {
        button: {
          base: { opacity: 1 },
          variants: {
            busy: {
              yes: {
                opacity: { default: 0.42, hover: token('opacities.dim') },
              },
              no: { opacity: 1 },
            },
          },
          defaultVariants: { busy: 'no' },
        },
      },
    });
    expect(
      written(system, {
        opacity: { default: 0.42, wide: { hover: token('opacities.dim') } },
      }),
    ).toEqual(['opacity:.42', expect.stringContaining('opacity:$dim')]);
    const recipe = Object.values(system.injected).map((rule) => rule.ltr);
    expect(recipe.some((text) => /\{opacity:\.42\}/.test(text))).toBe(true);
    expect(recipe.some((text) => /:hover\{opacity:var/.test(text))).toBe(true);
    expect(refused(() => system.create({ n: { opacity: 0.5 } }))).toMatchObject(
      { code: 'PMS_FORBIDDEN_VALUE' },
    );
  });
});

describe('generated vocabulary', () => {
  const resources = {
    hero: { kind: 'background', value: [{ image: fade }] },
    edge: { kind: 'mask', value: [{ image: fade }] },
    glass: { kind: 'filter', value: [{ blur: '1px' }] },
    lift: { kind: 'shadow', value: [{ x: 0, y: gap, color: red }] },
    inner: {
      kind: 'shadow',
      value: [{ x: 0, y: gap, color: red, inset: true }],
    },
  };

  test('a definition that uses none of it has none of it', () => {
    const { snapshot } = build(undefined);
    const types = compiler.generateDesignSystemDeclarations(snapshot);
    expect(types).not.toMatch(
      /mask|backdrop|[bB]lend|backgroundSize|\$resource/,
    );
    expect(
      Object.keys(snapshot.tooling.manifest.properties.byProperty),
    ).not.toContain('mixBlendMode');
  });

  test('the manifest and the types name each resource with its properties', () => {
    const system = build(resources, {
      propertyDomains: { mixBlendMode: { values: ['multiply'] } },
    });
    expect(system.snapshot.tooling.manifest.resources).toEqual({
      hero: { kind: 'background', properties: ['background'] },
      edge: { kind: 'mask', properties: ['mask'] },
      glass: { kind: 'filter', properties: ['backdropFilter', 'filter'] },
      lift: { kind: 'shadow', properties: ['boxShadow', 'textShadow'] },
      inner: { kind: 'shadow', properties: ['boxShadow'] },
    });
    const scratch = fs.mkdtempSync(path.join(__dirname, 'effect-types-'));
    try {
      fs.writeFileSync(
        path.join(scratch, 'design.d.ts'),
        compiler.generateDesignSystemDeclarations(system.snapshot),
      );
      const page = path.join(scratch, 'page.ts');
      const bad = (style) => [
        '// @ts-expect-error not in the vocabulary',
        `create({ n: ${style} });`,
      ];
      fs.writeFileSync(
        page,
        [
          "import { create, token } from './design.js';",
          "create({ n: { background: ['$resource', 'hero'], mask: ['$resource', 'edge'], mixBlendMode: 'multiply' } });",
          "create({ n: { filter: ['$resource', 'glass'], backdropFilter: { hover: ['$resource', 'glass'] } } });",
          "create({ n: { background: [{ backgroundColor: token('colors.red') }], textShadow: ['$resource', 'lift'] } });",
          ...bad("{ mask: ['$resource', 'hero'] }"),
          ...bad("{ textShadow: ['$resource', 'inner'] }"),
          ...bad("{ filter: [{ blur: '1px' }] }"),
          ...bad("{ backdropFilter: 'none' }"),
          ...bad("{ mixBlendMode: 'screen' }"),
        ].join('\n'),
      );
      const definitionFile = path.join(scratch, 'definition.ts');
      fs.writeFileSync(
        definitionFile,
        [
          "import type { ResourceDefinition } from '@pandamstyle/compiler';",
          'declare const red: import("@pandamstyle/compiler/config").TokenRef<"colors.red">;',
          'export const good: ResourceDefinition[] = [',
          "  { kind: 'background', value: [{ image: { type: 'radial', center: { x: { right: '1px' } }, colors: [red, { color: red, at: '1%' }] }, size: { width: '1px' }, color: red }] },",
          "  { kind: 'mask', value: [{ image: ['$resource', 'a'], composite: 'exclude' }] },",
          "  { kind: 'filter', value: [{ blur: '1px' }, { dropShadow: { x: 0, y: 0, color: red } }] },",
          "  { kind: 'shadow', value: ['none'] },",
          '];',
          '// @ts-expect-error a mask has no blend mode',
          "export const a: ResourceDefinition = { kind: 'mask', value: [{ blend: 'multiply' }] };",
          '// @ts-expect-error brightness has no unit',
          "export const b: ResourceDefinition = { kind: 'filter', value: [{ brightness: '1px' }] };",
        ].join('\n'),
      );
      const result = spawnSync(
        process.execPath,
        [
          require.resolve('typescript/bin/tsc'),
          '--noEmit',
          '--strict',
          '--module',
          'nodenext',
          '--target',
          'es2022',
          page,
          definitionFile,
        ],
        { encoding: 'utf8' },
      );
      expect(result.stdout + result.stderr).toBe('');
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }, 60000);
});

describe('targets', () => {
  const LOW = {
    profiles: ['project:low'],
    define: {
      low: {
        query: 'chrome >= 100, firefox >= 103, safari >= 15.4, ios_saf >= 15.4',
      },
    },
  };
  function features(kind, value, property, query = null) {
    const system = build({ r: { kind, value } });
    const { injected } = system.create({ n: { [property]: ref('r') } });
    const { errors } = targets.evaluateTargets({
      resolution: targets.resolveTargets(query).record,
      sources: Object.values(injected).map(({ ltr, generatedResets }) => ({
        owner: { role: 'page', file: 'page.js' },
        css: ltr,
        generatedResets,
      })),
    });
    return [...new Set(errors.map((error) => error.context.feature))].sort();
  }
  const full = [
    {
      image: { ...fade, type: 'conic', from: '1deg', repeating: true },
      position: { x: { right: '1px' } },
      size: 'cover',
      repeat: { x: 'round' },
    },
    { image: { ...fade, type: 'radial', repeating: true } },
  ];

  test('the default profile runs layers, masks, filters and shadows', () => {
    expect(
      features(
        'background',
        full.map((layer) => ({
          ...layer,
          blend: 'hue',
          clip: 'content-box',
          origin: 'border-box',
          attachment: 'local',
        })),
        'background',
      ),
    ).toEqual([]);
    expect(
      features(
        'mask',
        full.map((layer) => ({ ...layer, composite: 'exclude' })),
        'mask',
      ),
    ).toEqual([]);
    const list = [{ blur: '1px' }, { saturate: 1.8 }, { hueRotate: '1deg' }];
    expect(features('filter', list, 'filter')).toEqual([]);
    expect(features('filter', list, 'backdropFilter')).toEqual([]);
    expect(
      features('shadow', [{ x: 0, y: 0, color: red }], 'textShadow'),
    ).toEqual([]);
  });

  test.each([
    [
      'background',
      { attachment: 'fixed' },
      ['value:background-attachment/fixed'],
    ],
    ['background', { clip: 'text' }, ['value:background-clip/text']],
    ['mask', { clip: 'no-clip' }, ['value:mask-clip/no-clip']],
    ['mask', { origin: 'padding-box' }, ['value:mask-origin/padding-box']],
  ])('the default profile refuses %s %j', (kind, part, expected) => {
    expect(features(kind, [{ image: fade, ...part }], kind)).toEqual(expected);
  });

  test('Safari below 18 runs the prefixed backdrop filter, and Chrome below 120 no mask', () => {
    const list = [{ blur: '1px' }];
    expect(features('filter', list, 'backdropFilter', LOW)).toEqual([]);
    expect(features('mask', [{ image: fade }], 'mask', LOW)).toContain(
      'property:mask-image',
    );
  });
});

describe('incremental builds', () => {
  test('edits of a token and of a nested resource match a fresh build', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-effects-'));
    const variant = (width, color) => ({
      ...definition,
      tokens: {
        ...tokens,
        colors: { ...tokens.colors, red: open(color) },
      },
      resources: {
        shade: { kind: 'gradient', value: [{ ...fade, direction: width }] },
        hero: { kind: 'background', value: [{ image: ref('shade') }] },
        glass: { kind: 'filter', value: [{ sepia: 1 }] },
      },
    });
    const project = (name) => {
      const dir = path.join(root, name);
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
      for (const [file, property, resource] of [
        ['hero.js', 'background', 'hero'],
        ['glass.js', 'backdropFilter', 'glass'],
      ]) {
        fs.writeFileSync(
          path.join(dir, 'src', file),
          `import { create } from '../generated/design.pandamstyle';\nexport const s = create({ n: { ${property}: ['$resource', '${resource}'] } });\n`,
        );
      }
      return dir;
    };
    const session = (dir, own) =>
      compiler.createProjectSession({
        rootDir: dir,
        definition: own,
        roots: [path.join(dir, 'src')],
        outDir: path.join(dir, 'generated'),
        designSystemFile: 'design.pandamstyle.js',
      });
    const output = (dir) =>
      ['styles.css', 'design.pandamstyle.js', 'design.pandamstyle.d.ts'].map(
        (file) => fs.readFileSync(path.join(dir, 'generated', file), 'utf8'),
      );
    const compile = async (current, revision) => {
      const validation = await current.validate(revision);
      expect(validation.diagnostics ?? []).toEqual([]);
      await current.compile(revision);
    };
    const fresh = async (name, own) => {
      const dir = project(name);
      const current = session(dir, own);
      try {
        await compile(current, (await current.initialize()).revision);
        return output(dir);
      } finally {
        await current.close();
      }
    };
    const dir = project('edited');
    const current = session(dir, variant('10deg', '#f00'));
    try {
      let { revision } = await current.initialize();
      await compile(current, revision);
      expect(output(dir)[0]).toContain(
        '-webkit-backdrop-filter:sepia(1);backdrop-filter:sepia(1)',
      );
      let step = 0;
      for (const own of [variant('20deg', '#f00'), variant('20deg', '#0f0')]) {
        ({ revision } = await current.applyChanges({
          baseRevision: revision,
          mode: 'verified-explicit',
          changed: [],
          added: [],
          removed: [],
          renamed: [],
          definition: own,
        }));
        await compile(current, revision);
        step += 1;
        expect(output(dir)).toEqual(await fresh(`fresh${step}`, own));
      }
      expect(output(dir)[0]).toContain('linear-gradient(20deg');
      expect(output(dir)[0]).not.toContain('linear-gradient(10deg');
    } finally {
      await current.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60000);
});
