/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-06.2 (#66): fonts, decorations, lists, counters, generated content and
 * writing modes. What a definition can approve, what each resource writes, what
 * is refused and where, and what stays private. The browser is in
 * `typography-render-test.js`, the edits in `typography-incremental-test.js`.
 */

'use strict';

const { loadCompiler } = require('./session-helpers');

const compiler = loadCompiler();
const { token } = compiler;
const open = (value) => ({ value, visibility: 'public' });
const ref = (name) => ['$resource', name];
const CDN = 'https://cdn.example.com';
const HIDDEN = 'hiddenTypographySentinel';
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];

const build = (extra, options) =>
  compiler.buildDesignSystem(
    {
      systemId: 'typography',
      tokens: {
        spacing: { sm: open('4px') },
        colors: { ink: open('#123456') },
      },
      conditions: { before: '::before', hover: ':hover' },
      resourceOrigins: [CDN],
      ...extra,
    },
    options,
  );
const approve = (property, ...values) => ({
  propertyDomains: { [property]: { values } },
});
const withOne = (kind, value, resources = {}) => ({
  resources: { ...resources, own: { kind, value } },
});
const rulesOf = (system, style) =>
  Object.values(system.create({ box: style }).injected).map(({ ltr }) =>
    ltr.replace(/\.x[a-z0-9]+/g, '.x').replace(/pms-c[ns]-[0-9a-f]{20}/g, 'N'),
  );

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

const ROWS = {
  fontVariantNumeric: ['normal', 'ordinal', 'tabular-nums slashed-zero'],
  fontFeatureSettings: ['normal'],
  textDecorationStyle: ['solid', 'wavy'],
  textDecorationThickness: ['auto', 'from-font', '2px', '10%'],
  textUnderlinePosition: ['auto', 'from-font', 'under', 'under left'],
  textTransform: ['none', 'uppercase', 'full-width'],
  textRendering: ['auto', 'optimizeLegibility'],
  lineBreak: ['strict', 'anywhere'],
  tabSize: [4, '20px'],
  wordSpacing: ['normal', '-1px'],
  fontStretch: ['condensed', '75%'],
  fontVariantCaps: ['small-caps'],
  fontVariantLigatures: ['none', 'no-common-ligatures contextual'],
  fontVariantEastAsian: ['jis78 full-width ruby'],
  fontVariantPosition: ['super'],
  fontVariantAlternates: ['historical-forms'],
  fontVariationSettings: ['normal'],
  fontKerning: ['none'],
  fontOpticalSizing: ['none'],
  fontSynthesisWeight: ['none'],
  fontSynthesisStyle: ['none'],
  fontSynthesisSmallCaps: ['none'],
  textAlignLast: ['justify'],
  textDecorationSkipInk: ['none'],
  textEmphasisStyle: ['none', 'dot', 'open sesame'],
  textEmphasisColor: ['currentColor', 'transparent'],
  textEmphasisPosition: ['over', 'under right'],
  listStyleType: ['none', 'disc', 'lower-roman', 'cjk-decimal'],
  listStylePosition: ['inside'],
  listStyleImage: ['none'],
  content: ['none', 'normal'],
  counterReset: ['none'],
  counterIncrement: ['none'],
  counterSet: ['none'],
  quotes: ['none', 'auto'],
  writingMode: ['vertical-rl', 'sideways-lr'],
  textOrientation: ['upright'],
  textCombineUpright: ['all'],
  direction: ['rtl'],
  unicodeBidi: ['isolate'],
  rubyPosition: ['under'],
  rubyAlign: ['space-around'],
};
// Rows that `main` has, with values that it refused.
const WIDER = {
  fontStyle: ['oblique'],
  textDecorationLine: ['underline overline', 'overline line-through'],
};
const cssName = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const CASES = Object.entries({ ...ROWS, ...WIDER }).flatMap(([key, values]) =>
  values.map((value) => [key, value]),
);

test.each(CASES)('%s takes an approved %j, in each place', (key, value) => {
  const declared = `${cssName(key)}:${value}`;
  for (const styleResolution of MODES) {
    const system = build(approve(key, value), { styleResolution });
    expect(
      rulesOf(system, { [key]: value })
        .join('')
        .toLowerCase(),
    ).toBe(`.x{${declared}}`.toLowerCase());
  }
  const css = build({
    ...approve(key, value),
    recipes: { box: { base: { [key]: value } } },
  }).renderCss();
  expect(css.toLowerCase()).toContain(declared.toLowerCase());
});

test('a row is vocabulary only where a definition approves it', () => {
  const plain = build();
  for (const key of Object.keys(ROWS)) {
    expect(
      plain.snapshot.tooling.manifest.properties.byProperty[key],
    ).toBeUndefined();
    expect(
      refusalOf(() => plain.create({ box: { [key]: ROWS[key][0] } })).code,
    ).toBe('PMS_UNSUPPORTED_PROPERTY');
  }
  for (const [key, values] of Object.entries(WIDER))
    for (const value of values)
      expect(
        refusalOf(() => plain.create({ box: { [key]: value } })).code,
      ).toBe('PMS_FORBIDDEN_VALUE');
});

test('a thickness takes spacing tokens and a mark takes color tokens', () => {
  const system = build({
    propertyDomains: {
      textDecorationThickness: { tokens: ['spacing'] },
      textEmphasisColor: { tokens: ['colors'] },
    },
  });
  expect(
    rulesOf(system, {
      textDecorationThickness: token('spacing.sm'),
      textEmphasisColor: token('colors.ink'),
    }).join(''),
  ).toMatch(
    /text-decoration-thickness:var\(--\w+\)\}.*text-emphasis-color:var\(--\w+\)\}/,
  );
});

test.each([
  [
    'fontVariantNumeric',
    'slashed-zero tabular-nums',
    'tabular-nums slashed-zero',
  ],
  ['fontVariantNumeric', 'Tabular-Nums', 'tabular-nums'],
  [
    'fontVariantLigatures',
    'contextual  common-ligatures',
    'common-ligatures contextual',
  ],
  ['fontVariantEastAsian', 'ruby jis04', 'jis04 ruby'],
  ['textUnderlinePosition', 'left under', 'under left'],
  ['textEmphasisStyle', 'dot filled', 'filled dot'],
  ['textEmphasisPosition', 'right over', 'over right'],
  ['textDecorationLine', 'overline underline', 'underline overline'],
])('%s spells %j as %j', (key, value, canonical) => {
  const refusal = refusalOf(() => build(approve(key, value)));
  expect(refusal.rule).toBe('property-domains.non-canonical');
  expect(refusal.message).toContain(JSON.stringify(canonical));
});

test.each([
  ['fontVariantNumeric', 'lining-nums oldstyle-nums'],
  ['fontVariantNumeric', 'ordinal ordinal'],
  ['fontVariantNumeric', 'normal ordinal'],
  ['fontVariantLigatures', 'none contextual'],
  ['fontVariantAlternates', 'stylistic(alt)'],
  ['fontVariantPosition', 'sub super'],
  ['fontStretch', '-1%'],
  ['fontFeatureSettings', '"ss01" 1'],
  ['fontVariationSettings', '"wght" 400'],
  ['fontStyle', 'oblique 10deg'],
  ['fontSynthesisStyle', 'oblique-only'],
  ['textDecorationLine', 'underline blink'],
  ['textDecorationLine', 'none underline'],
  ['textDecorationThickness', '-1px'],
  ['textEmphasisStyle', '"x"'],
  ['textEmphasisStyle', 'dot circle'],
  ['textEmphasisPosition', 'right'],
  ['tabSize', -1],
  ['wordSpacing', '10%'],
  ['listStyleType', '"- "'],
  ['listStyleType', 'symbols("*")'],
  ['content', '"x"'],
  ['content', 'open-quote'],
  ['counterReset', 'section'],
  ['counterReset', 'list-item 3'],
  ['counterIncrement', 'section 2'],
  ['quotes', '"a" "b"'],
  ['writingMode', 'tb-rl'],
  ['textCombineUpright', 'digits 2'],
  ['rubyPosition', 'inter-character'],
])('%s refuses the approval of %j', (key, value) => {
  expect(refusalOf(() => build(approve(key, value)))).toMatchObject({
    code: 'PMS_INVALID_PROPERTY_DOMAIN',
    context: { property: key },
  });
});

test('no row takes text that would leave its value', () => {
  const hostile = [
    'none;color:red',
    'normal}*{color:red',
    'none/**/',
    'none */ x',
    'none !important',
    'var(--x)',
    'attr(title)',
    'url(https://example.test/a)',
    'under\\9',
    '</style>',
    'under\u0000',
    'tabular-nums ordinal;x',
    '__proto__',
    'constructor',
    '\ud800',
    '\u202enone',
    'x'.repeat(100_000),
  ];
  for (const [key, values] of Object.entries({ ...ROWS, ...WIDER })) {
    const approved = build(approve(key, values[0]));
    for (const value of hostile) {
      expect(refusalOf(() => build(approve(key, value))).code).toBe(
        'PMS_INVALID_PROPERTY_DOMAIN',
      );
      expect(
        refusalOf(() => approved.create({ box: { [key]: value } })).code,
      ).toMatch(/^PMS_(?:FORBIDDEN_VALUE|UNSAFE_VALUE)$/);
    }
  }
});

// ----------------------------------------------------------- the resources ---

const image = (name, more) => ({
  kind: 'asset',
  value: { url: `${CDN}/${name}` },
  ...more,
});
const COUNTERS = {
  mark: image('mark.png'),
  section: { kind: 'counter', value: {} },
  figure: { kind: 'counter', value: { start: 4, step: -2 } },
  stars: {
    kind: 'counterStyle',
    value: { system: 'cyclic', symbols: ['*'], suffix: ' ' },
  },
};
const VALUES = [
  [
    'fontFeatures',
    [
      ['ss01', 1],
      ['cv05', 2],
    ],
    'fontFeatureSettings',
    '"ss01" 1,"cv05" 2',
  ],
  [
    'fontVariations',
    [
      ['GRAD', 88],
      ['slnt', -7.5],
    ],
    'fontVariationSettings',
    '"GRAD" 88,"slnt" -7.5',
  ],
  [
    'quotes',
    [
      ['\u00ab', '\u00bb'],
      ['\u201c', '\u201d'],
    ],
    'quotes',
    '"\u00ab" "\u00bb" "\u201c" "\u201d"',
  ],
  ['content', ['a', 'b c'], 'content', '"a" "b c"'],
  ['content', [''], 'content', '""'],
  [
    'content',
    [{ quote: 'open' }, { quote: 'no-close' }],
    'content',
    'open-quote no-close-quote',
  ],
  [
    'content',
    [{ attr: 'data-label' }, { attr: 'href' }],
    'content',
    'attr(data-label) attr(href)',
  ],
  ['content', ['\u2197', { alt: '' }], 'content', '"\u2197" / ""'],
  ['content', [{ image: ref('mark') }], 'content', `url("${CDN}/mark.png")`],
  [
    'content',
    ['a ', { image: ref('mark') }, { image: ref('mark') }, { alt: 'b' }],
    'content',
    `"a " url("${CDN}/mark.png") url("${CDN}/mark.png") / "b"`,
  ],
  [
    'content',
    [{ counter: ref('section') }, '. '],
    'content',
    'counter(N) ". "',
  ],
  [
    'content',
    [{ counter: ref('section'), style: 'lower-roman' }],
    'content',
    'counter(N,lower-roman)',
  ],
  [
    'content',
    [{ counters: ref('section'), separator: '.', style: ref('stars') }],
    'content',
    'counters(N,".",N)',
  ],
  ['counterGroup', [ref('section'), ref('figure')], 'counterReset', 'N 0 N 4'],
  [
    'counterGroup',
    [ref('section'), { counter: ref('figure'), value: 9 }],
    'counterIncrement',
    'N 1 N 9',
  ],
  ['counter', ref('figure'), 'counterSet', 'N 4'],
  ['counter', { step: 3 }, 'counterIncrement', 'N 3'],
];

test.each(VALUES)('a %s of %j', (kind, value, property, text) => {
  for (const styleResolution of MODES)
    for (const more of [{}, approve(property, 'none', 'normal')]) {
      // `none` or `normal`, whichever the property has.
      const domain = more.propertyDomains?.[property];
      if (domain != null)
        domain.values = [/^font/.test(property) ? 'normal' : 'none'];
      const system = build(
        { ...withOne(kind, value, COUNTERS), ...more },
        { styleResolution },
      );
      const own = rulesOf(system, { [property]: ref('own') });
      expect(own.at(-1)).toBe(`.x{${cssName(property)}:${text}}`);
      // A keyword undoes the resource under a condition.
      if (domain != null)
        expect(
          rulesOf(system, {
            [property]: { default: ref('own'), hover: domain.values[0] },
          }).at(-1),
        ).toBe(`.x:hover{${cssName(property)}:${domain.values[0]}}`);
    }
});

const nameOf = (system, name) =>
  /counter-reset:(pms-cn-[0-9a-f]{20}) /.exec(
    JSON.stringify(system.create({ a: { counterReset: ref(name) } }).injected),
  )[1];

test('a counter has one name in each property, and no other counter has it', () => {
  const system = build({ resources: COUNTERS });
  const name = nameOf(system, 'section');
  expect(nameOf(system, 'figure')).not.toBe(name);
  const other = compiler.buildDesignSystem({
    systemId: 'another',
    tokens: {},
    resourceOrigins: [CDN],
    resources: COUNTERS,
  });
  expect(nameOf(other, 'section')).not.toBe(name);
  const all = JSON.stringify(
    system.create({
      a: { counterIncrement: ref('section'), counterSet: ref('section') },
    }).injected,
  );
  expect(all.split(name)).toHaveLength(3);
  // An alias is the counter that it names.
  const alias = build({
    resources: {
      ...COUNTERS,
      same: { kind: 'counter', value: ref('section') },
    },
  });
  expect(nameOf(alias, 'same')).toBe(name);
});

test('an image of a list needs an approved row', () => {
  const use = { a: { listStyleImage: ref('mark') } };
  const closed = build({ resources: COUNTERS });
  expect(refusalOf(() => closed.create(use)).code).toMatch(/^PMS_/);
  expect(
    closed.snapshot.tooling.manifest.properties.byProperty.listStyleImage,
  ).toBeUndefined();
  const system = build({
    resources: COUNTERS,
    ...approve('listStyleImage', 'none'),
  });
  expect(rulesOf(system, use.a)).toEqual([
    `.x{list-style-image:url("${CDN}/mark.png")}`,
  ]);
  for (const wrong of ['section', 'stars', 'undeclared'])
    expect(
      refusalOf(() => system.create({ a: { listStyleImage: ref(wrong) } }))
        .code,
    ).toMatch(/^PMS_(?:RESOURCE_KIND|MISSING_RESOURCE)$/);
  expect(
    refusalOf(() =>
      system.create({ a: { listStyleImage: `url("${CDN}/mark.png")` } }),
    ).code,
  ).toMatch(/^PMS_/);
});

test('a counter style keeps its resource beside approved keywords', () => {
  const system = build({
    resources: COUNTERS,
    ...approve('listStyleType', 'disc'),
  });
  expect(rulesOf(system, { listStyleType: ref('stars') }).at(-1)).toBe(
    '.x{list-style-type:N}',
  );
  expect(rulesOf(system, { listStyleType: 'disc' })).toEqual([
    '.x{list-style-type:disc}',
  ]);
  expect(
    refusalOf(() => system.create({ a: { listStyleType: 'circle' } })).code,
  ).toBe('PMS_FORBIDDEN_VALUE');
});

const long = (count, entry) => Array.from({ length: count }, () => entry);
test.each([
  ['fontFeatures', [], 'tag-count', ''],
  ['fontFeatures', long(33, ['ss01', 1]), 'tag-count', ''],
  ['fontFeatures', ['ss01'], 'tag-pair', '[0]'],
  ['fontFeatures', [['ss01']], 'tag-pair', '[0]'],
  ['fontFeatures', [['ss1', 1]], 'tag', '[0][0]'],
  ['fontFeatures', [['ss01x', 1]], 'tag', '[0][0]'],
  ['fontFeatures', [['ss0\n', 1]], 'tag', '[0][0]'],
  ['fontFeatures', [['ss0\u00e9', 1]], 'tag', '[0][0]'],
  ['fontFeatures', [[1234, 1]], 'tag', '[0][0]'],
  [
    'fontFeatures',
    [
      ['ss01', 1],
      ['ss01', 2],
    ],
    'tag-duplicate',
    '[1][0]',
  ],
  ['fontFeatures', [['ss01', '1']], 'expected-number', '[0][1]'],
  ['fontFeatures', [['ss01', true]], 'expected-number', '[0][1]'],
  ['fontFeatures', [['ss01', 1.5]], null, '[0][1]'],
  ['fontFeatures', [['ss01', -1]], null, '[0][1]'],
  ['fontFeatures', [['ss01', 65536]], null, '[0][1]'],
  ['fontVariations', [['wght', NaN]], null, '[0][1]'],
  ['fontVariations', [['wght', Infinity]], null, '[0][1]'],
  ['fontVariations', [['wght', 1e9]], null, '[0][1]'],
  ['quotes', [], 'quote-count', ''],
  ['quotes', [['a']], 'quote-pair', '[0]'],
  ['quotes', [['a', 1]], 'text', '[0][1]'],
  ['counter', { start: 1.5 }, 'integer', 'start'],
  ['counter', { step: '1' }, 'integer', 'step'],
  ['counter', { start: 1e9 }, 'integer', 'start'],
  ['counter', { name: 'x' }, null, ''],
  ['counterGroup', [], 'counter-count', ''],
  ['counterGroup', ['section'], 'counter-entry', '[0]'],
  [
    'counterGroup',
    [ref('section'), ref('section')],
    'counter-duplicate',
    '[1]',
  ],
  ['counterGroup', [{ counter: ref('section') }], 'counter-entry', '[0]'],
  [
    'counterGroup',
    [{ counter: ref('section'), value: '1' }],
    'expected-number',
    '[0].value',
  ],
  [
    'counterGroup',
    [{ counter: ref('section'), value: 1e21 }],
    null,
    '[0].value',
  ],
  [
    'counterGroup',
    [{ counter: ref('section'), value: 0.5 }],
    null,
    '[0].value',
  ],
  ['content', [], 'content-count', ''],
  ['content', long(33, 'a'), 'content-count', ''],
  ['content', [1], 'content-part', '[0]'],
  ['content', [{}], 'content-part', '[0]'],
  ['content', [{ text: 'x' }], 'content-part', '[0]'],
  ['content', [{ alt: 'x' }], 'content-part', '[0]'],
  ['content', [{ alt: 'x' }, 'x'], 'content-part', '[0]'],
  ['content', ['x', { alt: 1 }], 'text', '[1].alt'],
  ['content', ['x', { url: 'a.png' }], 'content-part', '[1]'],
  ['content', [{ quote: 'left' }], 'keyword', '[0].quote'],
  ['content', [{ attr: 'value' }], 'attribute-name', '[0].attr'],
  ['content', [{ attr: 'data-x, 1px' }], 'attribute-name', '[0].attr'],
  ['content', [{ attr: 'data-X' }], 'attribute-name', '[0].attr'],
  ['content', [{ attr: 'onclick' }], 'attribute-name', '[0].attr'],
  ['content', [{ counter: 'section' }], 'counter-reference', '[0].counter'],
  ['content', [{ image: `${CDN}/a.png` }], 'asset-reference', '[0].image'],
  ['content', [{ image: { file: 'a.png' } }], 'asset-reference', '[0].image'],
  ['content', [{ image: ref('mark'), alt: 'x' }], 'content-part', '[0]'],
  [
    'content',
    [{ counter: ref('section'), style: 'x' }],
    'counter-style',
    '[0].style',
  ],
  [
    'content',
    [{ counter: ref('section'), separator: '.' }],
    'content-part',
    '[0]',
  ],
  ['content', [{ counters: ref('section') }], 'text', '[0].separator'],
])('the %s %j is refused: %s', (kind, value, reason, where) => {
  const refusal = refusalOf(() => build(withOne(kind, value, COUNTERS)));
  expect(refusal).toMatchObject({
    code: 'PMS_INVALID_RESOURCE',
    rule: 'definition.resources',
    context: { resource: 'own', ...(reason == null ? {} : { reason }) },
  });
  expect(refusal.message).toContain(where);
});

test.each([
  ['content', [{ counter: ref('missing') }], 'PMS_MISSING_RESOURCE'],
  ['content', [{ counter: ref('stars') }], 'PMS_RESOURCE_KIND'],
  ['content', [{ counter: ref('mark') }], 'PMS_RESOURCE_KIND'],
  ['content', [{ image: ref('missing') }], 'PMS_MISSING_RESOURCE'],
  ['content', [{ image: ref('stars') }], 'PMS_RESOURCE_KIND'],
  [
    'content',
    [{ counter: ref('section'), style: ref('figure') }],
    'PMS_RESOURCE_KIND',
  ],
  ['counterGroup', [ref('stars')], 'PMS_RESOURCE_KIND'],
  ['counterGroup', [ref('missing')], 'PMS_MISSING_RESOURCE'],
])('a %s of %j names no counter: %s', (kind, value, code) => {
  expect(refusalOf(() => build(withOne(kind, value, COUNTERS))).code).toBe(
    code,
  );
});

test('a page selects by name and writes no structure', () => {
  const system = build({
    resources: {
      ...COUNTERS,
      label: { kind: 'content', value: ['x'] },
      alternates: { kind: 'fontFeatures', value: [['ss01', 1]] },
    },
  });
  for (const [style, code] of [
    [{ content: ref('section') }, 'PMS_RESOURCE_KIND'],
    [{ counterReset: ref('label') }, 'PMS_RESOURCE_KIND'],
    [{ counterReset: ref('stars') }, 'PMS_RESOURCE_KIND'],
    [{ fontVariationSettings: ref('alternates') }, 'PMS_RESOURCE_KIND'],
    [{ counterReset: ref('undeclared') }, 'PMS_MISSING_RESOURCE'],
  ])
    expect(refusalOf(() => system.create({ a: style }))).toMatchObject({
      code,
      context: { property: Object.keys(style)[0] },
    });
  for (const style of [
    { content: '"x"' },
    { content: 'x' },
    { content: ['x'] },
    { content: [{ attr: 'title' }] },
    { counterReset: 'section' },
    { counterReset: 'section 1' },
    { counterIncrement: [ref('section')] },
    { quotes: [['a', 'b']] },
    { fontFeatureSettings: [['ss01', 1]] },
    { fontFeatureSettings: '"ss01" 1' },
  ])
    expect(refusalOf(() => system.create({ a: style })).code).toMatch(/^PMS_/);
});

// ------------------------------------------------------------ hostile text ---

const textIn = {
  content: (text) => withOne('content', [text]),
  alt: (text) => withOne('content', ['x', { alt: text }]),
  separator: (text) =>
    withOne(
      'content',
      [{ counters: ref('section'), separator: text }],
      COUNTERS,
    ),
  quotes: (text) => withOne('quotes', [[text, 'x']]),
};
const PROPERTY = { quotes: 'quotes' };

/** The text of every CSS string of a value, read as CSS reads it. */
function stringsOf(css) {
  const strings = [];
  for (let at = css.indexOf('"'); at !== -1; at = css.indexOf('"', at + 1)) {
    let text = '';
    for (at += 1; css[at] !== '"'; at += 1) {
      if (css[at] !== '\\') {
        text += css[at];
        continue;
      }
      const [hex] = /^[0-9a-f]{1,6}/i.exec(css.slice(at + 1)) ?? [];
      expect(hex).toBeDefined();
      text += String.fromCodePoint(parseInt(hex, 16));
      at += hex.length + (css[at + hex.length + 1] === ' ' ? 1 : 0);
    }
    strings.push(text);
  }
  return strings;
}

const KEPT = [
  '"',
  "'",
  '\\',
  'a\\',
  '\\22 ',
  '\n',
  '*/',
  '/*',
  '";color:red;"',
  '"}*{color:red}',
  'url(https://example.test/a)',
  'attr(title)',
  'var(--x)',
  '@import "x"',
  '<script>',
  '-->',
  '\u00a0\u200b\u200d\ufeff\u00ad',
  '\u200e\u200f\u061c',
  '\u2028\u2029',
  '\ue000\ufdd0',
  '\u115f\u3164\ufe0f',
  'a\u0301 \u{1f468}\u200d\u{1f469}',
  '__proto__',
  'constructor',
  '\u05d0\u05d1 \u0627\u0628 \u4e00',
  'a1 b2f 3',
  'x'.repeat(512),
];
test.each(Object.keys(textIn))('%s keeps every text as text', (field) => {
  const property = PROPERTY[field] ?? 'content';
  for (const text of KEPT) {
    const system = build(textIn[field](text));
    const css = Object.values(
      system.create({ a: { [property]: ref('own') } }).injected,
    ).at(-1).ltr;
    const value = css.slice(css.indexOf(':') + 1, css.lastIndexOf('}'));
    expect(stringsOf(value)).toContain(text);
    // Outside its strings there is nothing that the text wrote.
    expect(value.replace(/"[^"]*"/g, 'S')).toMatch(
      /^(?:S(?: S| \/ S)?|counters\(pms-cn-[0-9a-f]{20},S\))$/,
    );
    expect(value).not.toMatch(
      /[<>@;{}\n*'\u115f\u3164\ufe0f\u200b-\u200f\u2028\u2029]/,
    );
  }
});

const REFUSED_TEXT = {
  nul: 'a\u0000',
  escape: '\u001b[0m',
  tab: '\t',
  return: '\r',
  delete: '\u007f',
  'next line': '\u0085',
  'high surrogate': 'a\ud83d',
  'low surrogate': '\ude00a',
  'closing tag': '</style>',
  'closing tag, upper case': '</STYLE >',
  comment: '<!--',
  override: '\u202e',
  embedding: 'a\u202b',
  isolate: '\u2067',
  'too long': 'x'.repeat(513),
  number: 1,
  null: null,
};
test.each(Object.keys(textIn))(
  '%s refuses the text no string may hold',
  (f) => {
    for (const text of Object.values(REFUSED_TEXT))
      expect(refusalOf(() => build(textIn[f](text)))).toMatchObject({
        code: 'PMS_INVALID_RESOURCE',
        context: { resource: 'own' },
      });
  },
);

test('a tag of any printable character stays one string', () => {
  for (const tag of ['"\'\\*', '</a>', '; } ', '    '])
    if (tag === '</a>')
      // The one tag that a `<style>` element could not hold.
      expect(
        refusalOf(() => build(withOne('fontFeatures', [[tag, 1]]))).code,
      ).toBe('PMS_INVALID_RESOURCE');
    else {
      const [rule] = rulesOf(build(withOne('fontFeatures', [[tag, 1]])), {
        fontFeatureSettings: ref('own'),
      });
      expect(stringsOf(rule)).toEqual([tag]);
      expect(rule.replace(/"[^"]*"/g, 'S')).toBe(
        '.x{font-feature-settings:S 1}',
      );
    }
});

// ----------------------------------------------------------------- privacy ---

test('a private resource leaves no name in what is published', () => {
  const secret = (kind, value) => ({ kind, value, visibility: 'private' });
  const system = build({
    resources: {
      [HIDDEN]: secret('counter', { start: 3 }),
      [`${HIDDEN}Text`]: secret('content', [{ counter: ref(HIDDEN) }, 'shown']),
      [`${HIDDEN}Tags`]: secret('fontFeatures', [['ss01', 1]]),
      [`${HIDDEN}Quotes`]: secret('quotes', [['a', 'b']]),
      [`${HIDDEN}Group`]: secret('counterGroup', [ref(HIDDEN)]),
      open: { kind: 'counter', value: {} },
    },
    recipes: {
      box: {
        base: {
          counterReset: ref(HIDDEN),
          counterIncrement: ref(`${HIDDEN}Group`),
          quotes: ref(`${HIDDEN}Quotes`),
          fontFeatureSettings: ref(`${HIDDEN}Tags`),
          content: { before: ref(`${HIDDEN}Text`) },
        },
      },
    },
  });
  const published = [
    compiler.generateDesignSystemModule({ designSystem: system }),
    compiler.generateDesignSystemDeclarations(system.snapshot),
    JSON.stringify(system.snapshot.tooling.manifest),
    system.renderCss(),
  ].join('\n');
  expect(published).not.toContain(HIDDEN);
  expect(published).toContain('open');
  // The text itself is in the stylesheet: it is no secret.
  expect(system.renderCss()).toContain('"shown"');
  for (const name of [HIDDEN, `${HIDDEN}Text`, `${HIDDEN}Group`]) {
    const property = name.endsWith('Text') ? 'content' : 'counterReset';
    expect(
      refusalOf(() => system.create({ a: { [property]: ref(name) } })).code,
    ).toMatch(/^PMS_(?:MISSING|PRIVATE)_RESOURCE$/);
  }
  // A public resource cannot carry a private one out.
  const leak = refusalOf(() =>
    build({
      resources: {
        [HIDDEN]: secret('counter', {}),
        label: { kind: 'content', value: [{ counter: ref(HIDDEN) }] },
      },
    }),
  );
  expect(leak.code).toBe('PMS_PRIVATE_RESOURCE');
  expect(JSON.stringify(leak)).not.toContain(HIDDEN);
  // A fault in a private one is told without its name or its text.
  const fault = refusalOf(() =>
    build({
      resources: { [HIDDEN]: secret('content', [`${HIDDEN}\u0000`]) },
    }),
  );
  expect(fault.code).toBe('PMS_INVALID_RESOURCE');
  expect(JSON.stringify(fault)).not.toContain(HIDDEN);
});

test('the sheet has no digest of the name of a private counter', () => {
  const sheetOf = (name) =>
    build({
      resources: {
        [name]: { kind: 'counter', value: {}, visibility: 'private' },
      },
      recipes: { box: { base: { counterReset: ref(name) } } },
    }).renderCss();
  expect(sheetOf('payroll')).toContain('pms-cn-');
  expect(sheetOf('payroll')).toBe(sheetOf('severance'));
});

// ------------------------------------------------------- fonts and targets ---

const faces = (...own) => ({
  tokens: { fontFamilies: { body: open(['$resource', 'body']) } },
  resources: {
    body: {
      kind: 'fontFace',
      value: {
        family: 'Body',
        faces: own.map((more) => ({ src: [{ local: 'A' }], ...more })),
      },
    },
  },
});
test('a face declares the widths of its font', () => {
  const css = build(
    faces({ stretch: [75, 100] }, { stretch: 125 }),
  ).renderCss();
  expect(css).toContain('font-stretch:75% 100%;');
  expect(css).toContain('font-stretch:125%;');
  // Two faces of one weight and style need different widths.
  for (const own of [
    [{}, {}],
    [{}, { stretch: 100 }],
    [{ stretch: [50, 100] }, { stretch: [100, 200] }],
  ])
    expect(refusalOf(() => build(faces(...own))).code).toBe(
      'PMS_INVALID_RESOURCE',
    );
  for (const [stretch, reason] of [
    ['75%', 'integer'],
    [0, 'integer'],
    [[100, 75], 'stretch-range'],
    [[75], 'stretch-range'],
  ])
    expect(refusalOf(() => build(faces({ stretch })))).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      context: { reason },
    });
});

const { record: resolution } = compiler.targets.resolveTargets(null);
const outcome = (css) =>
  compiler.targets
    .evaluateTargets({
      resolution,
      sources: [{ owner: { role: 'page', file: 'page.js' }, css }],
    })
    .errors.map(({ context }) => context.feature);
// Every other approved value of this file passes the default targets.
const LACKED = {
  'writingMode sideways-lr': 'value:writing-mode/sideways-lr',
  'textTransform full-width': 'value:text-transform/full-width',
  'fontVariantPosition super': 'value:font-variant-position/super',
};
test.each(CASES)('the default targets and %s: %j', (key, value) => {
  const css = Object.values(
    build(approve(key, value)).create({ a: { [key]: value } }).injected,
  )
    .map(({ ltr }) => ltr)
    .join('');
  const lacked = LACKED[`${key} ${value}`];
  expect(outcome(css)).toEqual(
    key === 'rubyAlign'
      ? ['property:ruby-align', `value:ruby-align/${value}`]
      : lacked == null
        ? []
        : [lacked],
  );
});

test('the default targets lack an alternative text, unless it is an enhancement', () => {
  const enhancements = [
    { feature: 'property:content/alt-text', fallback: { kind: 'degrade' } },
  ];
  const system = build({
    ...withOne('content', ['x', { alt: '' }], {
      plain: { kind: 'content', value: ['x'] },
    }),
    conditions: {
      before: '::before',
      alt: '@supports (content: "x" / "y")',
    },
    enhancements,
  });
  const css = Object.values(
    system.create({
      a: { content: { before: { default: ref('plain'), alt: ref('own') } } },
    }).injected,
  )
    .map(({ ltr }) => ltr)
    .join('');
  expect(css).toMatch(
    /::before\{content:"x"\}@supports \(content: ?"x" ?\/ ?"y"\)\{.*::before\{content:"x" \/ ""\}\}$/,
  );
  expect(outcome(css)).toEqual(['property:content/alt-text']);
  const { errors, warnings } = compiler.targets.evaluateTargets({
    resolution,
    sources: [{ owner: { role: 'page', file: 'page.js' }, css }],
    enhancements,
  });
  expect(errors).toEqual([]);
  expect(warnings.map(({ code }) => code)).toEqual([
    'PMS_TARGET_ENHANCEMENT_DEGRADED',
  ]);
});
