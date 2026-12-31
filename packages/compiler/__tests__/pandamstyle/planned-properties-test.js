/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #582: the planned properties that the three browser engines ship. What a
 * definition can approve, what each value writes in the three modes, what is
 * refused and where, the order of shorthands, and the default targets. The
 * browser is in `planned-properties-render-test.js`.
 */

'use strict';

const { loadCompiler } = require('./session-helpers');
const planned = require('./planned-cases');

const compiler = loadCompiler();
const { token } = compiler;
const { APPROVED, CASES, OWN, kebab, ref } = planned;
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];
const label = ({ property, text }) => `${property}: ${text}`;
const TABLE = CASES.map((own) => [label(own), own]);

const build = (extra, options) =>
  compiler.buildDesignSystem(
    {
      systemId: 'planned',
      ...planned.DEFINITION,
      conditions: {
        hover: ':hover',
        before: '::before',
        wide: '@media (min-width: 40rem)',
      },
      ...extra,
    },
    options,
  );
const approve = (property, ...values) => ({
  propertyDomains: { [property]: { values } },
});
const every = (options) =>
  build({ resources: planned.resources, propertyDomains: APPROVED }, options);
const systems = new Map(
  MODES.map((mode) => [mode, every({ styleResolution: mode })]),
);
const system = systems.get(MODES[0]);

/** The text of a sheet, with the names of the public variables. */
function named(own, css) {
  let text = css.replace(/\.x[a-z0-9]+/g, '.x');
  for (const name of Object.keys(planned.VALUES)) {
    const path = planned.PATHS[name];
    text = text.replaceAll(own.varsByToken[path], `var(${name})`);
  }
  return text;
}
const rulesOf = (own, style) =>
  Object.values(own.create({ box: style }).injected).map(({ ltr, rtl }) => {
    expect(rtl).toBe(null);
    return named(own, ltr);
  });

function refusalOf(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics == null) throw error;
    expect(error.diagnostics).toHaveLength(1);
    return error.diagnostics[0];
  }
  throw new Error('Expected a refusal.');
}

// ------------------------------------------------- the values of the rows ---

/** What the mode that expands shorthands writes instead. */
const EXPANDED = {
  float: (text) => [`float:${logical(text)}`],
  clear: (text) => [`clear:${logical(text)}`],
  containIntrinsicSize: (text) => [
    `contain-intrinsic-width:${text}`,
    `contain-intrinsic-height:${text}`,
  ],
};
const logical = (text) =>
  text.replace(/^inline-(start|end)$/, 'var(--stylex-logical-$1)');
/** Names that the historical modes would replace by a physical one. */
const ONE_MODE = ['containIntrinsicBlockSize', 'containIntrinsicInlineSize'];

test.each(TABLE)('%s, in each mode, a recipe and conditions', (_, own) => {
  const { property, value, css, text } = own;
  for (const mode of MODES) {
    const style = { [property]: value };
    if (mode !== MODES[0] && ONE_MODE.includes(property)) {
      expect(
        refusalOf(() => systems.get(mode).create({ box: style })),
      ).toMatchObject({
        code: 'PMS_UNSUPPORTED_PROPERTY_FORM',
        rule: 'supported-properties.composite-mode',
      });
      continue;
    }
    const expected =
      mode === MODES[2] && Object.hasOwn(EXPANDED, property)
        ? EXPANDED[property](text)
        : [`${css}:${text}`];
    expect(rulesOf(systems.get(mode), style)).toEqual(
      expected.map((declared) => `.x{${declared}}`),
    );
  }
  expect(
    rulesOf(system, { [property]: { hover: value, wide: value } }).sort(),
  ).toEqual([
    `.x:hover{${css}:${text}}`,
    `@media (min-width: 40rem){.x.x{${css}:${text}}}`,
  ]);
  const recipe = build({
    resources: planned.resources,
    propertyDomains: APPROVED,
    recipes: {
      box: {
        slots: ['root', 'part'],
        base: { part: { [property]: value } },
        variants: { on: { yes: { root: { [property]: value } } } },
      },
    },
  });
  expect(named(recipe, recipe.renderCss())).toContain(`{${css}:${text}}`);
});

test('a row is vocabulary only where a definition approves it', () => {
  const plain = build();
  const { byProperty } = plain.snapshot.tooling.manifest.properties;
  for (const { property, value } of CASES) {
    expect(byProperty[property]).toBeUndefined();
    if (Array.isArray(value)) continue;
    expect(
      refusalOf(() => plain.create({ box: { [property]: value } })).code,
    ).toBe('PMS_UNSUPPORTED_PROPERTY');
  }
  // The names appear in the types of the system that approves them, only.
  const types = (own) =>
    compiler.generateDesignSystemDeclarations(own.snapshot);
  for (const property of OWN) {
    expect(types(system)).toContain(`"${property}"`);
    expect(types(plain)).not.toContain(`"${property}"`);
  }
});

const REFUSED = {
  layout: [
    ['float', 'footnote'],
    ['float', 'top'],
    ['clear', 'both-inline'],
    ['zoom', '-1'],
    ['zoom', -0.5],
    ['zoom', 'reset'],
    ['zoom', '2px'],
    ['boxDecorationBreak', 'split'],
    ['page', 'a b'],
    ['page', '1a'],
    ['page', '--a'],
    ['containIntrinsicSize', '10px 20px'],
    ['containIntrinsicSize', 'auto'],
    ['containIntrinsicSize', 'auto 10px 20px'],
    ['containIntrinsicWidth', '10%'],
    ['containIntrinsicWidth', 'auto 10%'],
    ['containIntrinsicHeight', '-1px'],
    ['containIntrinsicHeight', 'auto -1px'],
    ['containIntrinsicBlockSize', 'auto auto'],
    ['containIntrinsicInlineSize', '10px auto'],
    ['overflowAnchor', 'visible'],
    ['scrollbarWidth', '8px'],
    ['scrollbarColor', 'red blue'],
    ['scrollbarColor', '#fff'],
  ],
  text: [
    ['WebkitTextFillColor', 'red'],
    ['WebkitTextStrokeColor', '#fff'],
    ['WebkitTextStrokeWidth', '-1px'],
    ['WebkitTextStrokeWidth', '10%'],
    ['WebkitTextStroke', '2px red'],
    ['fontPalette', '--brand'],
    ['fontPalette', 'palette-mix(in lch, normal, dark)'],
    ['fontSizeAdjust', -1],
    ['fontSizeAdjust', '50%'],
    ['fontSizeAdjust', 'cap-height 0.5'],
    ['fontVariant', 'small-caps'],
    ['fontVariant', 'emoji'],
    ['hyphenateCharacter', '"-"'],
    ['hyphenateCharacter', '-'],
    ['hyphenateLimitChars', -1],
    ['hyphenateLimitChars', 2.5],
    ['hyphenateLimitChars', '5 -2'],
    ['hyphenateLimitChars', '5 2.5'],
    ['hyphenateLimitChars', '5 2 2 2'],
    ['hyphenateLimitChars', '5, 2'],
    ['hyphenateLimitChars', '5 none'],
    ['hyphenateLimitChars', '5px 2'],
    ['textAutospace', 'insert'],
    ['textAutospace', 'punctuation'],
    ['textAutospace', 'auto'],
    ['textAutospace', 'ideograph-alpha'],
    ['textBoxTrim', 'trim-both cap alphabetic'],
    ['textBoxEdge', 'cap'],
    ['textBoxEdge', 'alphabetic'],
    ['textBoxEdge', 'ideographic'],
    ['textBox', 'cap alphabetic'],
    ['textBox', 'cap alphabetic trim-both'],
    ['textBox', 'trim-both auto'],
    ['textBox', 'none'],
  ],
  svg: [
    ['cx', 10],
    ['x', 'auto'],
    ['r', '-1px'],
    ['rx', '-1%'],
    ['ry', 'none'],
    ['alignmentBaseline', 'text-top'],
    ['alignmentBaseline', 'text-before-edge'],
    ['baselineShift', 'baseline'],
    ['baselineShift', 'top'],
    ['colorInterpolation', 'srgb-linear'],
    ['colorInterpolationFilters', 'lab'],
    ['floodColor', 'red'],
    ['floodOpacity', 1.5],
    ['lightingColor', '#fff'],
    ['stopColor', 'rgb(1 2 3)'],
    ['stopOpacity', '-1%'],
    ['shapeRendering', 'pixelated'],
    ['textAnchor', 'center'],
    ['marker', 'url(#arrow)'],
    ['markerStart', 'arrow'],
    ['markerMid', 'url("https://example.test/a#b")'],
    ['markerEnd', 'context-stroke'],
  ],
  effects: [
    ['maskMode', 'alpha, luminance'],
    ['maskType', 'match-source'],
    ['imageOrientation', '90deg'],
    ['imageOrientation', 'flip'],
    ['printColorAdjust', 'auto'],
    ['transformBox', 'padding-box'],
    ['willChange', 'none'],
    ['willChange', 'all'],
    ['willChange', 'will-change'],
    ['willChange', 'willChange'],
    ['willChange', 'opacity, willChange'],
    ['willChange', 'opacity, opacity'],
    ['willChange', 'contents, contents'],
    ['willChange', 'opacity, auto'],
    ['willChange', 'some-name'],
    ['willChange', '--own'],
    ['willChange', 'opacity,'],
  ],
};
test.each(Object.values(REFUSED).flat())(
  '%s refuses the approval of %j',
  (property, value) => {
    expect(refusalOf(() => build(approve(property, value)))).toMatchObject({
      code: 'PMS_INVALID_PROPERTY_DOMAIN',
      context: { property },
    });
  },
);

test.each([
  ['containIntrinsicSize', 'AUTO  None', 'auto none'],
  ['containIntrinsicWidth', 'auto 10PX', 'auto 10px'],
  ['hyphenateLimitChars', '6', 6],
  ['hyphenateLimitChars', '6 auto', 6],
  ['hyphenateLimitChars', '6 3 3', '6 3'],
  ['hyphenateLimitChars', '6 AUTO  03', '6 auto 3'],
  ['hyphenateLimitChars', 'auto auto auto', 'auto'],
])('%s spells %j as %j', (property, value, canonical) => {
  const refusal = refusalOf(() => build(approve(property, value)));
  expect(refusal.rule).toBe('property-domains.non-canonical');
  expect(refusal.message).toContain(JSON.stringify(canonical));
});

test('no row takes text that would leave its value', () => {
  const hostile = [
    'none;color:red',
    'normal}*{color:red',
    'none/**/',
    'auto none;x',
    'none !important',
    'var(--x)',
    'attr(title)',
    'url(https://example.test/a)',
    'none\\9',
    '</style>',
    'auto\u0000',
    '__proto__',
    'constructor',
    '\ud800',
    '\u202enone',
    'x'.repeat(100_000).concat(' '),
  ];
  for (const property of OWN) {
    const { values, tokens } = APPROVED[property];
    const own = build({
      propertyDomains: {
        [property]: values == null ? { tokens } : { values: [values[0]] },
      },
    });
    for (const value of hostile) {
      // Two names that only JavaScript knows are names of a page.
      if (property === 'page' && /^[a-z_]+$/.test(value)) continue;
      expect(refusalOf(() => build(approve(property, value))).code).toBe(
        'PMS_INVALID_PROPERTY_DOMAIN',
      );
      expect(
        refusalOf(() => own.create({ box: { [property]: value } })).code,
      ).toMatch(/^PMS_(?:FORBIDDEN_VALUE|UNSAFE_VALUE)$/);
    }
  }
});

test('a value or a token category that is not approved is refused where it is', () => {
  const own = build(approve('scrollbarWidth', 'thin'));
  expect(
    refusalOf(() => own.create({ box: { scrollbarWidth: 'none' } })),
  ).toMatchObject({
    code: 'PMS_FORBIDDEN_VALUE',
    context: { property: 'scrollbarWidth' },
  });
  const sized = build({
    propertyDomains: { containIntrinsicWidth: { tokens: ['sizes'] } },
  });
  expect(
    refusalOf(() =>
      sized.create({ box: { containIntrinsicWidth: token('spacing.gap') } }),
    ).context.property,
  ).toBe('containIntrinsicWidth');
});

test('will-change names properties as a style does, and CSS as CSS does', () => {
  for (const [value, text] of [
    ['backgroundColor, opacity', 'background-color,opacity'],
    [
      'scroll-position, contents, transform',
      'scroll-position,contents,transform',
    ],
    ['WebkitTextStrokeWidth', '-webkit-text-stroke-width'],
    ['scroll-position, contents', 'scroll-position,contents'],
  ])
    for (const mode of MODES) {
      const own = build(approve('willChange', value), {
        styleResolution: mode,
      });
      expect(
        rulesOf(own, { willChange: value }).map((css) =>
          css.replace(/, /g, ','),
        ),
      ).toEqual([`.x{will-change:${text}}`]);
    }
  for (const [value, canonical] of [
    ['background-color', 'backgroundColor'],
    ['opacity,contents', 'contents, opacity'],
  ]) {
    const refusal = refusalOf(() => build(approve('willChange', value)));
    expect(refusal.rule).toBe('property-domains.non-canonical');
    expect(refusal.message).toContain(JSON.stringify(canonical));
  }
});

// ----------------------------------------------------------- the resources ---

const ink = token('colors.ink');
const REFUSED_RESOURCES = [
  ['scrollbarColors', [], 'scrollbar-colors'],
  ['scrollbarColors', [{ thumb: ink }], 'scrollbar-colors'],
  ['scrollbarColors', [ink, ink], 'scrollbar-colors'],
  [
    'scrollbarColors',
    [{ thumb: ink, track: ink, other: ink }],
    'scrollbar-colors',
  ],
  [
    'scrollbarColors',
    [
      { thumb: ink, track: ink },
      { thumb: ink, track: ink },
    ],
    'scrollbar-colors',
  ],
  ['scrollbarColors', [{ thumb: 'red', track: ink }], null, '0', 'thumb'],
  [
    'scrollbarColors',
    [{ thumb: ink, track: token('spacing.gap') }],
    null,
    '0',
    'track',
  ],
  ['hyphen', [], 'hyphen'],
  ['hyphen', ['-', '-'], 'hyphen'],
  ['hyphen', [1], 'text', '0'],
  ['hyphen', ['</style>'], 'text', '0'],
  ['hyphen', ['\u202e'], 'text', '0'],
  ['svgMarker', [], 'marker-id'],
  ['svgMarker', ['arrow'], 'marker-id'],
  ['svgMarker', [{ id: 'arrow' }, { id: 'dot' }], 'marker-id'],
  ['svgMarker', [{ id: 'arrow', url: 'x' }], 'marker-id'],
  ['svgMarker', [{ id: '#arrow' }], 'marker-id'],
  ['svgMarker', [{ id: 'a"),url(https://example.test' }], 'marker-id'],
  ['svgMarker', [{ id: 'a'.repeat(65) }], 'marker-id'],
  ['svgMarker', [{ id: 7 }], 'marker-id'],
];
test.each(REFUSED_RESOURCES)(
  '%s refuses %j: %s',
  (kind, value, reason, ...path) => {
    const refusal = refusalOf(() =>
      build({ resources: { own: { kind, value } } }),
    );
    expect(refusal.code).toMatch(/^PMS_(?:INVALID_RESOURCE|RESOURCE_KIND)$/);
    if (reason != null) expect(refusal.context.reason).toBe(reason);
    expect(refusal.context.path).toEqual([0, 'value', ...path]);
  },
);

test('a resource needs no approval, and stays inside its property', () => {
  const own = build({ resources: planned.resources });
  for (const [name, [property]] of Object.values(planned.RESOURCES).flatMap(
    Object.entries,
  )) {
    expect(rulesOf(own, { [property]: ref(name) })).toHaveLength(1);
    expect(
      refusalOf(() => own.create({ box: { listStyleImage: ref(name) } })).code,
    ).toMatch(/^PMS_/);
  }
});

const { fontVariantCaps, WebkitTextStrokeWidth, ...WITHOUT } = APPROVED;
test('a record takes the fields whose rows are approved', () => {
  const { RECORD_CASES } = planned;
  expect(rulesOf(system, { WebkitTextStroke: RECORD_CASES[2].value })).toEqual([
    '.x{-webkit-text-stroke-width:var(--line);-webkit-text-stroke-color:var(--mark)}',
  ]);
  expect(rulesOf(system, { fontVariant: RECORD_CASES[1].value })).toEqual([
    '.x{font-variant-caps:normal;' +
      ['numeric', 'ligatures', 'alternates', 'east-asian', 'position', 'emoji']
        .map((part) => `font-variant-${part}:initial`)
        .join(';') +
      '}',
  ]);
  // No engine but Chromium has the last name; the reset of the others stands.
  for (const { property, value } of RECORD_CASES)
    for (const mode of MODES.slice(1))
      expect(
        refusalOf(() =>
          systems.get(mode).create({ box: { [property]: value } }),
        ).rule,
      ).toBe('supported-properties.composite-mode');
  // Without a field, or without the one it needs, a row keeps its literals.
  const narrow = build({
    propertyDomains: { fontVariant: { values: ['none'] } },
  });
  expect(rulesOf(narrow, { fontVariant: 'none' })).toEqual([
    '.x{font-variant:none}',
  ]);
  const { byProperty } = narrow.snapshot.tooling.manifest.properties;
  expect(byProperty.fontVariant.composite).toBeUndefined();
  const partial = build({ propertyDomains: WITHOUT });
  for (const property of ['fontVariant', 'WebkitTextStroke'])
    for (const own of RECORD_CASES.filter((one) => one.property === property))
      expect(
        refusalOf(() => partial.create({ box: { [property]: own.value } }))
          .code,
      ).toMatch(/^PMS_/);
  expect(fontVariantCaps.values).toContain('small-caps');
  expect(WebkitTextStrokeWidth.tokens).toEqual(['borderWidths']);
  // Each part is checked as on its own row, at its own place.
  expect(
    refusalOf(() =>
      system.create({
        box: { WebkitTextStroke: [{ WebkitTextStrokeWidth: '9px' }] },
      }),
    ).context,
  ).toMatchObject({
    shorthand: 'WebkitTextStroke',
    componentPath: ['0', 'WebkitTextStrokeWidth'],
  });
  expect(
    refusalOf(() =>
      system.create({
        box: {
          WebkitTextStroke: [{ WebkitTextStrokeColor: token('colors.ink') }],
        },
      }),
    ).code,
  ).toBe('PMS_UNSUPPORTED_PROPERTY_FORM');
});

// --------------------------------------------------------------- the order ---

/** The classes of two styles, the last one winning, as CSS declarations. */
function joined(...styles) {
  const created = system.create(
    Object.fromEntries(styles.map((style, i) => [`s${i}`, style])),
  );
  return named(
    system,
    compiler.processStylexRules(
      Object.entries(created.injected).map(([key, { priority, ...rule }]) => [
        key,
        rule,
        priority,
      ]),
      { useLayers: true },
    ),
  )
    .match(/\{[a-z-]+:[^{}]+\}/g)
    .map((rule) => rule.slice(1, -1));
}

test.each([
  [
    { containIntrinsicWidth: '70px', containIntrinsicSize: '80px' },
    ['contain-intrinsic-size:80px', 'contain-intrinsic-width:70px'],
  ],
  [
    {
      containIntrinsicHeight: '30px',
      containIntrinsicBlockSize: '35px',
      containIntrinsicSize: 'none',
    },
    [
      'contain-intrinsic-size:none',
      'contain-intrinsic-block-size:35px',
      'contain-intrinsic-height:30px',
    ],
  ],
  [
    { fontVariantCaps: 'small-caps', fontVariant: 'none' },
    ['font-variant:none', 'font-variant-caps:small-caps'],
  ],
  [
    { markerMid: 'none', marker: ref('arrow'), markerEnd: ref('tip') },
    ['marker:url("#arrow")', 'marker-end:url("#arrow")', 'marker-mid:none'],
  ],
  [
    { textBoxEdge: 'text', textBoxTrim: 'none', textBox: 'normal' },
    ['text-box:normal', 'text-box-edge:text', 'text-box-trim:none'],
  ],
  [
    { WebkitTextStrokeWidth: '3px', WebkitTextStroke: 'medium' },
    ['-webkit-text-stroke:medium', '-webkit-text-stroke-width:3px'],
  ],
  [
    { alignmentBaseline: 'middle', baselineShift: 'sub', verticalAlign: 'top' },
    ['vertical-align:top', 'alignment-baseline:middle', 'baseline-shift:sub'],
  ],
])('%j is written from the widest name to the narrowest', (style, css) => {
  expect(joined(style)).toEqual(css);
  // By its priority, not by its name: equal ones sort by name.
  const [widest, ...narrower] = css.map((declaration) => {
    const [name] = declaration.split(':');
    const [rule] = Object.values(system.create({ box: style }).injected).filter(
      ({ ltr }) => ltr.includes(`{${name}:`),
    );
    return rule.priority;
  });
  expect(widest).toBeLessThan(Math.min(...narrower));
});

// ------------------------------------------------------------- the targets ---

const { record: resolution } = compiler.targets.resolveTargets(null);
test.each(TABLE)('the default targets and %s', (name, own) => {
  const { errors } = compiler.targets.evaluateTargets({
    resolution,
    sources: [
      {
        owner: { role: 'page', file: 'page.js' },
        css: `.x{${own.css}:${own.text}}`,
      },
    ],
  });
  const lacked = [
    ...new Set(errors.map(({ context }) => context.feature)),
  ].filter((feature) => !feature.startsWith('function:'));
  const isLacked = planned.LACKED.some((some) =>
    [name, own.property].includes(some),
  );
  expect({ [name]: lacked.length > 0, lacked }).toEqual({
    [name]: isLacked,
    lacked,
  });
  // The finding is about this property, and about nothing else.
  for (const feature of lacked)
    expect(feature).toMatch(
      new RegExp(`^(?:property|value):${own.css}(?:/|$)`),
    );
});

test('the caveat of `auto none` is on each name, and no other value has it', () => {
  const features = (text) =>
    compiler.targets.featuresOfCss(text).map(({ record }) => record.feature);
  for (const property of Object.keys(APPROVED).filter((key) =>
    key.startsWith('containIntrinsic'),
  )) {
    const has = (value) =>
      features(`.x{${kebab(property)}:${value}}`).includes(
        'property:contain-intrinsic-size/auto-none',
      );
    expect([has('auto none'), has('auto 10px'), has('none')]).toEqual([
      true,
      false,
      false,
    ]);
  }
});
