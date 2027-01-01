/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-09.1 (#65): global rules, the reset, fonts and counter styles. The computed
 * values of a browser are in `global-rules-cascade-test.js`.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { openAgentProject } = require('./agent-helpers');
const {
  differential,
  loadCompiler,
  openProject,
} = require('./session-helpers');

const compiler = loadCompiler();
const { token } = compiler;
const ref = (name) => ['$resource', name];
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];

const global = (elements, style, more = {}) => ({
  kind: 'global',
  value: { elements, style },
  ...more,
});
const inter = {
  kind: 'fontFace',
  value: {
    family: 'Inter',
    faces: [
      { src: [{ local: 'Inter' }], weight: [100, 900], display: 'swap' },
      { src: [{ local: 'Inter Italic' }], style: 'italic' },
    ],
  },
};
const steps = {
  kind: 'counterStyle',
  value: { system: 'cyclic', symbols: ['→'], suffix: ' ' },
};
const base = {
  systemId: 'ce091',
  tokens: {
    colors: {
      ink: { value: '#111' },
      link: { value: '#00f' },
      hiddenColor: { value: '#f00', visibility: 'private' },
    },
    spacing: { md: { value: '8px' } },
    fontFamilies: { body: { value: 'serif' } },
  },
  conditions: {
    hover: ':hover',
    before: '::before',
    print: '@media print',
    many: ':focus-visible, [data-focus]',
  },
};
const withFont = (value = [ref('inter'), 'system-ui', 'sans-serif']) => ({
  ...base.tokens,
  fontFamilies: { body: { value } },
});
const build = (more = {}, options = {}) =>
  compiler.buildDesignSystem({ ...base, ...more }, options);
const refusalsOf = (work) => {
  try {
    work();
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error.diagnostics;
  }
  return [];
};
const rulesOf = (built, start) =>
  Object.values(built.injected)
    .map(({ ltr }) => ltr)
    .filter((text) => text.includes(start));
const sheet = (injected, useLayers) =>
  compiler.processStylexRules(
    Object.entries(injected).map(([key, { priority, ...rule }]) => [
      key,
      rule,
      priority,
    ]),
    { useLayers },
  );

// ---------------------------------------------------------------- output ---

test('a global rule has the declarations of a style, on elements and without specificity', () => {
  const resources = {
    page: global(['root', 'body'], { color: token('colors.ink') }),
    links: global(['a'], {
      margin: token('spacing.md'),
      marginTop: token('spacing.md'),
      color: { base: token('colors.link'), many: token('colors.hiddenColor') },
      _print: { _before: { color: token('colors.ink') } },
    }),
  };
  const [first, ...others] = MODES.map((styleResolution) =>
    build({ resources }, { styleResolution }),
  );
  const css = rulesOf(first, ':where(').map((text) =>
    text.replace(/--x\w+/g, '--v'),
  );
  expect(css).toEqual([
    ':where(:root, body){color:var(--v)}',
    ':where(a){margin:var(--v)}',
    ':where(a){margin-top:var(--v)}',
    ':where(a){color:var(--v)}',
    ':where(a):where(:focus-visible){color:var(--v)}',
    ':where(a):where([data-focus]){color:var(--v)}',
    '@media print{:where(a)::before{color:var(--v)}}',
  ]);
  // An element has no list of classes, so the three modes agree.
  for (const other of others)
    expect(rulesOf(other, ':where(')).toEqual(rulesOf(first, ':where('));
});

test('every global rule is below the first class and above the token variables', () => {
  const style = {
    margin: token('spacing.md'),
    marginTop: token('spacing.md'),
    _before: { marginTop: token('spacing.md') },
  };
  const built = build({
    reset: 'base',
    resources: { page: global(['p'], style) },
  });
  const { injected } = built.create({ s: style });
  const priorities = (wanted) =>
    Object.entries(built.injected)
      .filter(([key]) => key.startsWith(wanted))
      .map(([, { priority }]) => priority);
  const [reset, rules] = [priorities('reset'), priorities('rules')];
  const variables = Object.values(built.injected)
    .filter(({ ltr }) => ltr.startsWith(':root'))
    .map(({ priority }) => priority);
  expect(Math.max(...variables)).toBeLessThan(Math.min(...reset));
  expect(Math.max(...reset)).toBeLessThan(Math.min(...rules));
  expect(Math.max(...rules)).toBeLessThan(1000);
  for (const { priority } of Object.values(injected))
    expect(priority).toBeGreaterThanOrEqual(1000);
  const all = { ...built.injected, ...injected };
  const layers = sheet(all, true).split('@layer priority');
  expect(layers.filter((text) => text.includes(':where('))).toHaveLength(1);
  // Lowered layers add their specificity to classes only.
  for (const line of sheet(all, false).split('\n'))
    if (line.includes(':where(')) expect(line).not.toContain('#\\#');
});

test('the reset is a small set that the stylesheet shows, and nothing without the option', () => {
  const plain = build();
  const reset = build({ reset: 'base' });
  const added = Object.entries(reset.injected).filter(
    ([key]) => !Object.hasOwn(plain.injected, key),
  );
  const TEXT =
    'body, h1, h2, h3, h4, h5, h6, p, blockquote, figure, pre, dl, dd, ul, ol, menu';
  const CONTROLS = 'button, input, select, textarea';
  expect(added.map(([, { ltr }]) => ltr).sort()).toEqual(
    [
      ':where(*){box-sizing:border-box}',
      ':where(*)::before{box-sizing:border-box}',
      ':where(*)::after{box-sizing:border-box}',
      `:where(${TEXT}):where(:not([popover])){margin:0}`,
      ':where(img, svg, video, canvas):where(:not([hidden]):not([popover])){display:block}',
      ':where(img, svg, video, canvas){max-width:100%}',
      ':where(img, video):where(:not([popover])){height:auto}',
      ...[
        'font-family',
        'font-size',
        'font-weight',
        'font-style',
        'line-height',
        'letter-spacing',
      ].map((name) => `:where(${CONTROLS}){${name}:inherit}`),
    ].sort(),
  );
  // What the project approves neither changes the reset nor grows with it.
  expect(reset.manifest.properties).toEqual(plain.manifest.properties);
  const strict = build({
    reset: 'base',
    propertyDomains: { margin: { tokens: ['spacing'] } },
  });
  expect(rulesOf(strict, '{margin:0}')).toHaveLength(1);
  for (const value of [true, null, 'none', '*{color:red}', ['base']])
    expect(
      refusalsOf(() => build({ reset: value })).map(({ code, context }) => [
        code,
        context.field,
        context.reason,
      ]),
    ).toEqual([['PMS_INVALID_DEFINITION', ['reset'], 'reset-name']]);
});

test('a value for each direction keeps no specificity and reaches the root', () => {
  const built = build(
    {
      propertyDomains: { cursor: { values: ['e-resize'] } },
      resources: { page: global(['root', 'img'], { cursor: 'e-resize' }) },
    },
    { enableLegacyValueFlipping: true },
  );
  const [rule] = Object.values(built.injected).filter(({ ltr }) =>
    ltr.includes('cursor'),
  );
  expect(rule.rtl).toBeNull();
  expect(rule.ltr).toBe(
    ":where(:root, img):where(html:not([dir='rtl']), html:not([dir='rtl']) *){cursor:e-resize}" +
      ":where(:root, img):where(html[dir='rtl'], html[dir='rtl'] *){cursor:w-resize}",
  );
});

// ----------------------------------------------------------------- fonts ---

test('the faces of a font are published when a token names it, in the base or in a theme', () => {
  const resources = { inter, alias: { kind: 'fontFace', value: ref('inter') } };
  expect(rulesOf(build({ resources }), '@font-face')).toEqual([]);
  const faces = [
    '@font-face{font-family:"Inter";src:local("Inter");font-weight:100 900;font-display:swap;}',
    '@font-face{font-family:"Inter";src:local("Inter Italic");font-style:italic;}',
  ];
  const cases = [
    { tokens: withFont() },
    { tokens: withFont([ref('alias'), 'serif']) },
    { tokens: withFont({ base: 'serif', print: [ref('inter')] }) },
    { themes: { brand: { tokens: withFont([ref('inter')]) } } },
  ];
  for (const more of cases) {
    const built = build({ resources, ...more });
    expect(rulesOf(built, '@font-face')).toEqual(faces);
    expect(built.renderCss()).toContain('"Inter"');
  }
  const [variables] = rulesOf(
    build({ resources, tokens: withFont() }),
    ':root',
  );
  expect(variables).toContain(':"Inter", system-ui, sans-serif;');
});

test('a list of families is refused with the place of the wrong member', () => {
  const resources = {
    inter,
    steps,
    secretFont: { ...inter, visibility: 'private' },
  };
  const cases = [
    [[ref('nope'), 'serif'], 'font-resource', [0]],
    [['serif', ref('steps')], 'font-resource', [1]],
    [[ref('inter'), 4], 'font-member', [1]],
    [[ref('inter'), { local: 'x' }], 'font-member', [1]],
    [[ref('inter'), 'x; } body { color: red'], 'breakout', undefined],
    [[ref('inter'), 'url(//x.y/z)'], 'url-token', undefined],
  ];
  for (const [value, reason, path] of cases) {
    const [first] = refusalsOf(() =>
      build({ resources, tokens: withFont(value) }),
    );
    expect([reason, first?.code, first?.context.reason]).toEqual([
      reason,
      'PMS_FORBIDDEN_VALUE',
      reason,
    ]);
    expect(first.context.componentPath).toEqual(path);
  }
  // A list without a font keeps its refusal: one value is a list already.
  expect(
    refusalsOf(() => build({ tokens: withFont(['Inter', 'serif']) }))[0].context
      .reason,
  ).toBe('fallback-value');
});

test('equal counter styles share one name, which a page and a global rule can use', () => {
  const built = build({
    resources: {
      steps,
      same: steps,
      alias: { kind: 'counterStyle', value: ref('steps') },
      lists: global(['ul'], { listStyleType: ref('alias') }),
    },
  });
  const [rule, ...others] = rulesOf(built, '@counter-style');
  expect(others).toEqual([]);
  const name = /^@counter-style (pms-cs-[0-9a-f]{20})\{/.exec(rule)[1];
  expect(rule).toBe(
    `@counter-style ${name}{system:cyclic;symbols:"→";suffix:" ";}`,
  );
  const { injected } = built.create({
    a: { listStyleType: ref('steps') },
    b: { listStyleType: ref('same') },
  });
  expect(
    Object.values(injected).map(({ ltr }) => ltr.replace(/^\.\w+/, '')),
  ).toEqual([`{list-style-type:${name}}`]);
  expect(rulesOf(built, ':where(ul)')).toEqual([
    `:where(ul){list-style-type:${name}}`,
  ]);
  const additive = build({
    resources: {
      roman: {
        kind: 'counterStyle',
        value: {
          system: 'additive',
          additiveSymbols: [
            [5, 'V'],
            [1, 'I'],
          ],
          range: [[1, 8]],
          pad: [2, '0'],
          negative: '-',
          fallback: 'decimal',
        },
      },
    },
  });
  expect(rulesOf(additive, '@counter-style')[0]).toContain(
    '{system:additive;additive-symbols:5 "V",1 "I";negative:"-";range:1 8;pad:2 "0";fallback:decimal;}',
  );
});

test('a global rule that names an animation publishes its frames, and a counter style only itself', () => {
  const resources = {
    fade: {
      kind: 'keyframes',
      value: { from: { opacity: 0 }, to: { opacity: 1 } },
    },
    again: { kind: 'keyframes', value: ref('fade') },
    steps,
    lists: global(['ul'], { listStyleType: ref('steps') }),
  };
  expect(rulesOf(build({ resources }), '@keyframes')).toEqual([]);
  for (const name of ['fade', 'again']) {
    const built = build({
      resources: {
        ...resources,
        dialogs: global(['dialog'], { animationName: ref(name) }),
      },
    });
    const [frames, ...others] = rulesOf(built, '@keyframes');
    expect(others).toEqual([]);
    const [, used] = /^@keyframes (pms-kf-[0-9a-f]{20})\{/.exec(frames);
    expect(rulesOf(built, `animation-name:${used}`)).toHaveLength(1);
    expect(rulesOf(built, '@counter-style')).toHaveLength(1);
    expect(sheet(built.injected, true)).toContain(frames);
  }
});

test('a global rule takes a transform and an animation record, and undoes both', () => {
  const built = build({
    conditions: {
      ...base.conditions,
      reducedMotion: '@media (prefers-reduced-motion: reduce)',
    },
    resources: {
      fade: {
        kind: 'keyframes',
        value: { from: { opacity: 0 }, to: { opacity: 1 } },
      },
      grow: { kind: 'transform', value: [{ scale: [1.5] }] },
      dialogs: global(['dialog'], {
        animationName: { base: ref('fade'), reducedMotion: 'none' },
        transform: { base: ref('grow'), reducedMotion: 'none' },
      }),
    },
  });
  const rules = rulesOf(built, ':where(dialog)');
  expect(rulesOf(built, '@keyframes')).toHaveLength(1);
  for (const text of [
    /animation-name:pms-kf-/,
    /transform:scale\(1\.5\)/,
    /prefers-reduced-motion.*animation-name:none/s,
    /prefers-reduced-motion.*transform:none/s,
  ])
    expect(rules.filter((rule) => text.test(rule))).toHaveLength(1);
});

test('the declared targets see the at-rules, the selectors and no invented unit', () => {
  const resolution = compiler.targets.resolveTargets({
    profiles: ['pandamstyle:default@1'],
  }).record;
  const latin = {
    kind: 'fontFace',
    value: {
      family: 'Latin',
      faces: [{ src: [{ local: 'Latin' }], unicodeRange: ['U+0-FF', 'U+4??'] }],
    },
  };
  const { injected } = build({
    reset: 'base',
    tokens: withFont([ref('latin'), 'serif']),
    resources: {
      latin,
      steps,
      lists: global(['ul'], { listStyleType: ref('steps') }),
    },
  });
  const { errors, warnings, facts } = compiler.targets.evaluateTargets({
    resolution,
    sources: [
      {
        owner: { role: 'design-system', file: null, line: null, column: null },
        css: sheet(injected, false),
      },
    ],
    enhancements: [],
  });
  // `symbols` is partial in Chrome and Firefox, for want of images. A committed
  // review accepts it, because the test below shows that none is emitted.
  expect([...errors, ...warnings]).toEqual([]);
  const features = facts.features.map(({ feature }) => feature);
  expect(features).toEqual(
    expect.arrayContaining([
      'at-rule:font-face',
      'at-rule:counter-style',
      'descriptor:counter-style/symbols',
      'descriptor:font-face/unicode-range',
      'selector::where',
    ]),
  );
  expect(features.filter((name) => name.startsWith('unit:'))).toEqual([
    'unit:px',
  ]);
});

test('no field of a counter style can emit an image', () => {
  const resources = {
    fade: {
      kind: 'gradient',
      value: [
        {
          direction: 'to left',
          colors: [token('colors.ink'), token('colors.link')],
        },
      ],
    },
  };
  // Each place that takes a symbol, with `V` in it.
  const places = {
    symbols: (V) => ({ system: 'cyclic', symbols: [V] }),
    additiveSymbols: (V) => ({ system: 'additive', additiveSymbols: [[1, V]] }),
    prefix: (V) => ({ system: 'cyclic', symbols: ['a'], prefix: V }),
    suffix: (V) => ({ system: 'cyclic', symbols: ['a'], suffix: V }),
    negative: (V) => ({ system: 'cyclic', symbols: ['a'], negative: V }),
    pad: (V) => ({ system: 'cyclic', symbols: ['a'], pad: [2, V] }),
  };
  const images = [
    'url(a.png)',
    'URL(a.png)',
    'url("a.png")',
    'src("a")',
    'image(red)',
    'image-set("a" 1x)',
    'element(#a)',
    'paint(a)',
    'cross-fade(red, blue)',
    'linear-gradient(red, blue)',
    ref('fade'),
    [ref('fade')],
    { url: 'a.png' },
    { image: ref('fade') },
    token('colors.ink'),
  ];
  const cssOf = (value) =>
    rulesOf(
      build({
        resources: { ...resources, x: { kind: 'counterStyle', value } },
      }),
      '@counter-style',
    )[0];
  // The definition itself is valid: only the image is refused.
  expect(refusalsOf(() => build({ resources }))).toEqual([]);
  for (const [place, write] of Object.entries(places)) {
    for (const image of images)
      expect([
        place,
        image,
        refusalsOf(() => cssOf(write(image))).map(({ context }) => [
          context.resource,
          context.reason,
        ]),
      ]).toEqual([place, image, [['x', 'symbol']]]);
    // A word that names an image stays a string.
    for (const text of ['url', 'a.png', '(url)', '#a']) {
      const css = cssOf(write(text));
      expect(css).toContain(JSON.stringify(text));
      expect(css.replace(/"[^"]*"/g, '')).not.toMatch(/[()#]|url|png/i);
    }
  }
  // The whole value cannot name an image either.
  expect(refusalsOf(() => cssOf(ref('fade')))).not.toEqual([]);
});

// -------------------------------------------------------------- refusals ---

const HOSTILE = [
  '}body{color:red',
  '*/ x /*',
  '\\69nherit',
  'url(https://x.y/z)',
  '@import "x"',
  '"',
  "'",
  '</style>',
  'a\nb',
  '__proto__',
];
const own = (key, value) =>
  Object.defineProperty({}, key, { value, enumerable: true });

test('hostile text is refused in each field, and none of it reaches a stylesheet', () => {
  const face = (more) => ({
    kind: 'fontFace',
    value: { family: 'F', faces: [{ src: [{ local: 'F' }], ...more }] },
  });
  const counter = (more) => ({
    kind: 'counterStyle',
    value: { system: 'cyclic', symbols: ['a'], ...more },
  });
  const fields = {
    element: (text) => global([text], {}),
    property: (text) => global(['p'], own(text, 'red')),
    value: (text) => global(['p'], { color: text }),
    field: (text) => ({ kind: 'global', value: own(text, 1) }),
    family: (text) => ({
      kind: 'fontFace',
      value: { ...inter.value, family: text },
    }),
    faceField: (text) => ({
      kind: 'fontFace',
      value: { family: 'F', faces: [own(text, 1)] },
    }),
    local: (text) => face({ src: [{ local: text }] }),
    source: (text) => face({ src: [own(text, 'x')] }),
    sourceText: (text) => face({ src: [text] }),
    weight: (text) => face({ weight: text }),
    style: (text) => face({ style: text }),
    display: (text) => face({ display: text }),
    unicodeRange: (text) => face({ unicodeRange: [text] }),
    system: (text) => counter({ system: text }),
    symbols: (text) => counter({ symbols: [text] }),
    prefix: (text) => counter({ prefix: text }),
    suffix: (text) => counter({ suffix: text }),
    negative: (text) => counter({ negative: text }),
    pad: (text) => counter({ pad: [2, text] }),
    range: (text) => counter({ range: [[text, 2]] }),
    fallback: (text) => counter({ fallback: text }),
    counterField: (text) => counter(own(text, 1)),
  };
  let refused = 0;
  for (const [field, declare] of Object.entries(fields))
    for (const text of HOSTILE) {
      const errors = refusalsOf(() =>
        build({ resources: { x: declare(text) } }),
      );
      expect([field, text, errors.length > 0]).toEqual([field, text, true]);
      expect([field, text, errors[0].context.resource]).toEqual([
        field,
        text,
        'x',
      ]);
      refused++;
    }
  expect(refused).toBe(220);
});

test('a refusal has the resource, the path and a closed reason', () => {
  const at = (resource, more) => {
    const [{ code, message, context }] = refusalsOf(() =>
      build({ resources: { x: resource, ...more } }),
    );
    expect(code).toBe('PMS_INVALID_RESOURCE');
    return { message, path: context.path, reason: context.reason };
  };
  const font = (value) => ({ kind: 'fontFace', value });
  const src = [{ local: 'F' }];
  const cases = [
    [global(['.card'], {}), ['elements', '0'], 'element'],
    [global(['h1', 'html'], {}), ['elements', '1'], 'element'],
    [global(['*'], {}), ['elements', '0'], 'element'],
    [global(['p > a'], {}), ['elements', '0'], 'element'],
    [global(['p', 'p'], {}), ['elements', '1'], 'element-duplicate'],
    [global([], {}), ['elements'], 'element-list'],
    [global('p', {}), ['elements'], 'element-list'],
    [global(['p'], 'color:red'), ['style'], 'expected-record'],
    [{ ...steps, value: [steps.value] }, [], 'expected-record'],
    [font({ family: 'serif', faces: [{ src }] }), ['family'], 'font-name'],
    [
      font({ family: 'F', faces: [{ src: [{ url: '/f.woff2' }] }] }),
      ['faces', '0', 'src', '0', 'url'],
      'url-scheme',
    ],
    [
      font({ family: 'F', faces: [{ src: [{ name: 'F' }] }] }),
      ['faces', '0', 'src', '0'],
      'font-source',
    ],
    [
      font({
        family: 'F',
        faces: [
          { src, weight: [100, 500] },
          { src, weight: 400 },
        ],
      }),
      ['faces', '1'],
      'face-duplicate',
    ],
    [
      { kind: 'counterStyle', value: { system: 'numeric', symbols: ['0'] } },
      [],
      'counter-symbols',
    ],
  ];
  for (const [resource, path, reason] of cases)
    expect(at(resource)).toMatchObject({
      reason,
      path: [0, 'value', ...path],
    });
  // The files and the addresses are in `resource-files-test.js`.
  // Disjoint characters are no conflict.
  const halves = font({
    family: 'F',
    faces: [
      { src, unicodeRange: ['U+0-FF'] },
      { src, unicodeRange: ['U+1??', 'U+20AC'] },
    ],
  });
  expect(refusalsOf(() => build({ resources: { x: halves } }))).toEqual([]);
  expect(
    at(inter, { y: { ...inter, value: { ...inter.value, family: 'INTER' } } }),
  ).toMatchObject({ reason: 'family-duplicate' });
});

test('a list with a hole is refused at the hole', () => {
  // `[, value]`: a hole is no member, and `forEach` and `map` pass over it.
  const holed = (value) => Object.assign([], { 1: value });
  const face = (more) => ({
    kind: 'fontFace',
    value: { family: 'F', faces: [{ src: [{ local: 'F' }], ...more }] },
  });
  const counter = (more) => ({
    kind: 'counterStyle',
    value: { system: 'cyclic', symbols: ['a'], ...more },
  });
  const additive = (additiveSymbols) => ({
    kind: 'counterStyle',
    value: { system: 'additive', additiveSymbols },
  });
  const [source] = inter.value.faces[0].src;
  const cases = [
    [global(holed('p'), {}), 'elements.0'],
    [{ ...inter, value: { family: 'F', faces: holed({}) } }, 'faces.0'],
    [face({ src: holed(source) }), 'faces.0.src.0'],
    [face({ weight: holed(500) }), 'faces.0.weight.0'],
    [face({ unicodeRange: holed('U+20') }), 'faces.0.unicodeRange.0'],
    [counter({ symbols: holed('a') }), 'symbols.0'],
    [counter({ range: holed([1, 2]) }), 'range.0'],
    [counter({ range: [holed(2)] }), 'range.0.0'],
    [counter({ range: [holed('infinite')] }), 'range.0.0'],
    [counter({ pad: holed('0') }), 'pad.0'],
    [additive(holed([1, 'a'])), 'additiveSymbols.0'],
    [additive([holed('a')]), 'additiveSymbols.0.0'],
  ];
  for (const [resource, place] of cases) {
    const [first] = refusalsOf(() => build({ resources: { x: resource } }));
    expect([place, first?.code, first?.context.path?.join('.')]).toEqual([
      place,
      'PMS_INVALID_RESOURCE',
      `0.value.${place}`,
    ]);
  }
  const tokens = withFont(holed(ref('inter')));
  const [first] = refusalsOf(() => build({ resources: { inter }, tokens }));
  expect([first?.code, first?.context.componentPath]).toEqual([
    'PMS_FORBIDDEN_VALUE',
    [0],
  ]);
});

test('one element has one value for a property under a condition, whatever the order', () => {
  const ink = token('colors.ink');
  const pair = (first, second) =>
    refusalsOf(() =>
      build({
        resources: { first: global(...first), second: global(...second) },
      }),
    );
  const [conflict] = pair(
    [['h1', 'h2'], { color: { base: ink, hover: ink } }],
    [['h2'], { _hover: { color: ink } }],
  );
  expect(conflict.context).toMatchObject({
    resource: 'second',
    reason: 'global-conflict',
    property: 'color',
    refused: { value: '"h2"' },
  });
  expect(conflict.message).toContain('from "first"');
  for (const second of [
    [['h3'], { color: ink }],
    [['h2'], { color: { hover: ink } }],
    [['h2'], { marginTop: token('spacing.md') }],
  ])
    expect(
      pair([['h1', 'h2'], { color: ink, margin: token('spacing.md') }], second),
    ).toEqual([]);
  // The order of the definition changes no byte.
  const rules = {
    a: global(['h1'], { color: ink }),
    b: global(['h2'], { color: ink, margin: token('spacing.md') }),
    c: global(['h1'], { color: { hover: ink } }),
  };
  const reversed = Object.fromEntries(Object.entries(rules).reverse());
  for (const layers of [true, false])
    expect(sheet(build({ resources: reversed }).injected, layers)).toBe(
      sheet(build({ resources: rules }).injected, layers),
    );
});

// #533: two spellings of one condition, as names or one inside the other.
const ONE_CONDITION = [
  [':hover:focus', ':focus:hover'],
  [':hover:focus', [':focus', ':hover']],
  [':hover', ':is(:hover)'],
  [':hover', ':where( :hover )'],
  [':hover:focus', ':is(:focus):hover'],
  [':hover, :focus', ':focus, :hover'],
  [':hover, :focus', ':is(:focus, :hover)'],
  [':not(:hover, :focus)', ':not(:is(:focus, :hover))'],
  [':has(> :hover:focus)', ':has( > :focus:hover )'],
  [':hover::before', ['::before', ':hover']],
  ['[data-a="x"]', '[data-a=x]'],
  ["[data-a='x']:hover", ':HOVER[data-a = "x"]'],
  ['@media (min-width: 600px)', '@media (width >= 600px)'],
  ['@media (min-width: 600px)', '@media (600.0px <= width)'],
  ['@media (min-width: 600px)', '@media all and (min-width:600PX)'],
  [
    '@media (300px <= width <= 700px)',
    ['@media (max-width: 700px)', '@media (min-width: 300px)'],
  ],
  ['@media print, (min-width: 1px)', '@media (width >= 1px), print'],
  ['@media screen and (hover: hover)', '@media only screen and (hover: hover)'],
  ['@container card (min-width: 1px)', '@container card (width >= 1px)'],
];
// The last ones ask the same, and property-values.md names them.
const TWO_CONDITIONS = [
  [':hover', ':focus'],
  [':hover', ':hover:focus'],
  [':hover', ':hover, :focus'],
  [':hover', ':not(:hover)'],
  [':hover', ':hover::before'],
  ['::after', '::before'],
  [':has(:hover)', ':has(> :hover)'],
  [':has(:hover:focus)', ':has(:hover :focus)'],
  [':is([data-a] > :hover)', ':is(:hover > [data-a])'],
  ['[data-a="x"]', '[data-a="X"]'],
  ['[data-a="x"]', '[data-a="x" i]'],
  ['[data-a="x"]', '[data-a^="x"]'],
  ['@media (min-width: 600px)', '@media (width > 600px)'],
  ['@media (min-width: 600px)', '@media (max-width: 600px)'],
  ['@media (min-width: 600px)', '@media (min-height: 600px)'],
  ['@media (min-width: 600px)', '@container (min-width: 600px)'],
  ['@media screen', '@media print'],
  ['@media (min-width: 1px), print', '@media print'],
  ['@container card (min-width: 1px)', '@container (min-width: 1px)'],
  [
    '@container (min-width: 1px) and (max-width: 9px)',
    ['@container (min-width: 1px)', '@container (max-width: 9px)'],
  ],
  ['@media (min-width: 16px)', '@media (min-width: 1rem)'],
  ['@media (min-width: 1px)', '@media not (width < 1px)'],
  [':hover', ':not(:not(:hover))'],
  [':first-child', ':nth-child(1)'],
  [':nth-child(odd)', ':nth-child(2n+1)'],
  ['@supports (gap: 1px)', '@supports (gap: 1px) and (color: red)'],
];
const conflictsOf = ([one, two], elements = ['p']) => {
  const conditions = {};
  const under = (written, name) =>
    [written].flat().reduceRight(
      (style, css, i) => {
        conditions[`${name}${i}`] = css;
        return { [`_${name}${i}`]: style };
      },
      { color: token('colors.ink') },
    );
  const resources = {
    first: global(['p'], under(one, 'a')),
    second: global(elements, under(two, 'b')),
  };
  return refusalsOf(() => build({ conditions, resources })).map(
    ({ context }) => [context.reason, context.resource, context.property],
  );
};
test.each(ONE_CONDITION)('%s and %s are one condition', (one, two) => {
  const conflict = [['global-conflict', 'second', 'color']];
  expect(conflictsOf([one, two])).toEqual(conflict);
  expect(conflictsOf([two, one])).toEqual(conflict);
  expect(conflictsOf([one, two], ['h1'])).toEqual([]);
});
test.each(TWO_CONDITIONS)('%s and %s are compared as two', (one, two) => {
  expect(conflictsOf([one, two])).toEqual([]);
  expect(conflictsOf([one, one])).toHaveLength(1);
});
test('one global rule with two spellings of a condition keeps the order of a style', () => {
  const conditions = { a: ':hover', b: ':is(:hover)' };
  const both = { a: token('colors.ink'), b: token('colors.link') };
  expect(
    refusalsOf(() =>
      build({ conditions, resources: { r: global(['p'], { color: both }) } }),
    ),
  ).toEqual([]);
});

test('the conditions decide between two global rules, never the names of the elements', () => {
  const [ink, link] = [token('colors.ink'), token('colors.link')];
  const conditions = {
    busy: '[aria-busy="true"]',
    off: '[aria-disabled="true"]',
    hover: ':hover',
    near: '@media (300px <= width <= 700px)',
    wide: '@media (min-width: 30rem)',
  };
  // The later rule wins: the heavier condition, or the later text.
  for (const [lighter, heavier] of [
    ['busy', 'off'],
    ['wide', 'near'],
  ])
    for (const [first, second] of [
      [
        ['a', 'p'],
        ['h1', 'p'],
      ],
      [
        ['h1', 'p'],
        ['a', 'p'],
      ],
    ]) {
      const { injected } = build({
        conditions,
        resources: {
          light: global(first, { color: { [lighter]: { hover: ink } } }),
          heavy: global(second, { color: { [heavier]: { hover: link } } }),
        },
      });
      const css = sheet(injected, false);
      const at = (elements) => css.indexOf(`:where(${elements.join(', ')})`);
      expect([lighter, first, at(first) < at(second)]).toEqual([
        lighter,
        first,
        true,
      ]);
    }
});

test('a page and a recipe have no way to write a global rule', () => {
  const resources = {
    page: global(['p'], { color: token('colors.ink') }),
    inter,
  };
  const built = build({ resources, tokens: withFont() });
  const seen = (style) => [
    refusalsOf(() => built.create({ s: style })).map(({ rule }) => rule),
    refusalsOf(() =>
      build({
        resources,
        tokens: withFont(),
        recipes: { r: { base: style, variants: {}, defaultVariants: {} } },
      }),
    ).map(({ rule }) => rule.replace('definition.recipes.css.', '')),
  ];
  for (const [style, rule] of [
    [{ ':root': { color: token('colors.ink') } }, 'conditions.raw-key'],
    [{ '& h1': { color: token('colors.ink') } }, 'conditions.raw-key'],
    [{ 'h1, h2': { color: token('colors.ink') } }, 'conditions.raw-key'],
    [{ '@font-face': { src: 'x' } }, 'conditions.raw-key'],
    [{ '@counter-style x': { system: 'cyclic' } }, 'conditions.raw-key'],
    [{ $use: ref('page') }, 'registry.resources'],
    [{ fontFamily: ref('inter') }, 'registry.resources'],
  ])
    expect([style, seen(style)]).toEqual([style, [[rule], [rule]]]);
});

// --------------------------------------------------------------- privacy ---

test('only a selectable public resource is vocabulary, and a page cannot tell the others from nothing', () => {
  const resources = {
    pageSentinel: global(['p'], { color: token('colors.hiddenColor') }),
    fontSentinel: inter,
    counterSentinel: { ...steps, visibility: 'private' },
    steps,
  };
  const built = build({ resources, tokens: withFont([ref('fontSentinel')]) });
  expect(built.manifest.resources).toEqual({
    steps: { kind: 'counterStyle', properties: ['listStyleType'] },
  });
  expect(JSON.stringify(built.manifest)).not.toMatch(/Sentinel|hiddenColor/);
  expect(built.renderCss()).not.toMatch(/Sentinel|hiddenColor/);
  const answer = (name) => {
    const [{ code, message, context }] = refusalsOf(() =>
      built.create({ s: { listStyleType: ref(name) } }),
    );
    return JSON.stringify([code, message, context]).replaceAll(name, 'NAME');
  };
  for (const name of Object.keys(resources).slice(0, 3))
    expect(answer(name)).toBe(answer('undeclared'));
  // A private rule keeps what it holds out of its own refusal.
  const [refusal] = refusalsOf(() =>
    build({
      resources: {
        secretRule: global(['secretElement'], {}, { visibility: 'private' }),
      },
    }),
  );
  expect(JSON.stringify(refusal)).not.toMatch(/secretRule|secretElement/);
});

test('no generated file and no answer to an agent names what only the definition uses', async () => {
  const valid = openProject('valid').reloadDefinition();
  const project = await openAgentProject('valid', {
    definition: {
      ...valid,
      reset: 'base',
      tokens: {
        ...valid.tokens,
        fontFamilies: {
          ...valid.tokens.fontFamilies,
          probe: { value: [ref('fontSentinel'), 'serif'] },
        },
      },
      resources: {
        pageSentinel: global(['h1'], { display: 'block' }),
        fontSentinel: inter,
        counterSentinel: { ...steps, visibility: 'private' },
        steps,
      },
    },
  });
  try {
    const rev = await project.revision();
    const answers = [
      await project.dispatch('query', { rev, text: 'sentinel' }),
      await project.dispatch('query', { rev, text: 'steps' }),
      await project.dispatch('context', {
        rev,
        task: { objective: { text: 'sentinel font' } },
        budget: { bytes: 16384 },
      }),
    ];
    for (const answer of answers) {
      expect(answer.outcome).toBe('success');
      expect(JSON.stringify(answer)).not.toMatch(
        /(?:page|font|counter)Sentinel/,
      );
    }
    expect((await project.session.validate(rev)).ok).toBe(true);
    await project.session.compile(rev);
    const { outDir } = project.fixture;
    const files = fs
      .readdirSync(outDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name));
    const texts = files.map((file) => fs.readFileSync(file, 'utf8'));
    expect(texts.some((text) => text.includes(':where(h1)'))).toBe(true);
    expect(texts.some((text) => text.includes('steps'))).toBe(true);
    for (const text of texts) expect(text).not.toMatch(/Sentinel/);
  } finally {
    await project.close();
  }
}, 60000);

test('a definition without the feature has the same rules, and asks for nothing', () => {
  const bare = build();
  expect(bare.registry.reset).toBeUndefined();
  expect(bare.registry.resourceGraph).toBeUndefined();
  expect(rulesOf(bare, ':where(')).toEqual([]);
  expect(bare.manifest.resources).toBeUndefined();
});

// ----------------------------------------------------------- incremental ---

test('an edit, a refused edit and a removal leave nothing stale, and equal a fresh build', () => {
  const project = openProject('valid');
  const text = fs.readFileSync(project.sharedDefinitionPath, 'utf8');
  const css = () => fs.readFileSync(`${project.outDir}/styles.css`, 'utf8');
  // The session, then the same bytes from scratch.
  const revise = (fields, family = "'sans-serif'") => {
    fs.writeFileSync(
      project.sharedDefinitionPath,
      `${text.replace('export default {', 'const definition = {')}
const { fontFamilies } = definition.tokens;
const probe = { value: ${family} };
export default {
  ...definition,
  tokens: { ...definition.tokens, fontFamilies: { ...fontFamilies, probe } },
  ...${fields},
};
`,
    );
    const { findings, validation } = differential(project, fields, {
      definition: project.reloadDefinition(),
    });
    expect(findings).toEqual([]);
    return validation.ok;
  };
  const fields = (display) =>
    `{ reset: 'base', resources: { page: { kind: 'global', value: { elements: ['h1'], style: { display: '${display}', fontFamily: token('fontFamilies.probe') } } }, probe: ${JSON.stringify(inter)}, steps: ${JSON.stringify(steps)} } }`;
  const font = "[['$resource', 'probe'], 'serif']";
  expect(revise('{}')).toBe(true);
  const before = css();
  expect(revise(fields('block'), font)).toBe(true);
  for (const part of [
    ':where(h1){display:block}',
    ':where(*){box-sizing:border-box}',
    '@counter-style pms-cs-',
    '@font-face{font-family:"Inter"',
    '"Inter", serif',
  ])
    expect(css()).toContain(part);
  expect(revise(fields('grid'), font)).toBe(true);
  expect(css()).toContain(':where(h1){display:grid}');
  expect(css()).not.toContain(':where(h1){display:block}');
  // A refused edit publishes nothing.
  const good = css();
  expect(revise(fields('url(x)'), font)).toBe(false);
  expect(css()).toBe(good);
  // The font goes with the token that names it.
  expect(revise(fields('grid'))).toBe(true);
  expect(css()).not.toContain('Inter');
  expect(css()).toContain(':where(h1){display:grid}');
  expect(revise('{}')).toBe(true);
  expect(css()).toBe(before);
}, 180000);
