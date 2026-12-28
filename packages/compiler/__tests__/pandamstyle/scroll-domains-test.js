/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.3 (#56): the scrolling, overflow, table, column and container rows.
 * Each block covers a class: the opt-in rows, lengths and token keywords,
 * names, table display values, the order of shorthands, longhands and logical
 * axes in the three modes, conditions, integers, and target facts.
 *
 * The expected domains below are written here, from CSS, and never read from
 * the catalog under test.
 */

const fs = require('fs');
const { loadCompiler, openProject } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;

const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];

const open = (value) => ({ value, visibility: 'public' });
const TOKENS = {
  spacing: {
    a: open('4px'),
    negative: open('-4px'),
    percent: open('10%'),
    auto: open('auto'),
    normal: open('normal'),
    red: open('red'),
    pair: open('4px 8px'),
  },
  sizes: {
    measure: open('20ch'),
    auto: open('auto'),
    min: open('min-content'),
  },
};
const CONDITIONS = { hover: ':hover', wide: '@media (min-width: 40rem)' };

const kebab = (key) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

function build(propertyDomains, extra = {}) {
  return compiler.buildDesignSystem({
    systemId: 'ce043',
    tokens: TOKENS,
    conditions: CONDITIONS,
    ...(propertyDomains == null ? {} : { propertyDomains }),
    ...extra,
  });
}

function compile(ds, style, options) {
  return compiler.compileStyles({
    registry: ds.registry,
    varsByToken: ds.varsByToken,
    namespaces: { n: style },
    options,
  });
}

const rulesOf = (result) =>
  Object.values(result.injected)
    .map(({ ltr }) => ltr)
    .filter((rule) => !rule.startsWith(':root'));
const declarationsOf = (result) =>
  rulesOf(result).flatMap((rule) =>
    rule.slice(rule.lastIndexOf('{') + 1, rule.indexOf('}')).split(';'),
  );

/** The `[code, rule]` pairs of a refusal, or null when the input is accepted. */
function refusal(run) {
  try {
    run();
  } catch (error) {
    if (!Array.isArray(error.diagnostics)) throw error;
    return error.diagnostics.map((d) => [d.code, d.rule]);
  }
  return null;
}
const used = (ds, key, value, options) =>
  refusal(() => compile(ds, { [key]: value }, options));
const approval = (key, value) =>
  refusal(() => build({ [key]: { values: [value].flat() } }));

const FORBIDDEN = [['PMS_FORBIDDEN_VALUE', 'structural-domain']];
const TOKEN_REFUSED = [['PMS_FORBIDDEN_VALUE', 'category-strict']];
const NOT_ADMITTED = [
  ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.not-admitted'],
];
const MODE_REFUSED = [
  ['PMS_UNSUPPORTED_PROPERTY_FORM', 'supported-properties.composite-mode'],
];

const AXES = ['X', 'Y', 'Block', 'Inline'];
const OVERFLOW = ['visible', 'hidden', 'clip', 'scroll', 'auto'];
const OVERSCROLL = ['auto', 'contain', 'none'];
const SIDES = [
  '',
  'Top',
  'Right',
  'Bottom',
  'Left',
  'Block',
  'BlockStart',
  'BlockEnd',
  'Inline',
  'InlineStart',
  'InlineEnd',
];
const SCROLL_MARGINS = SIDES.map((side) => `scrollMargin${side}`);
const SCROLL_PADDINGS = SIDES.map((side) => `scrollPadding${side}`);
const SNAP_AXES = ['x', 'y', 'block', 'inline', 'both'];
const BREAKS = [
  'auto',
  'avoid',
  'avoid-page',
  'page',
  'left',
  'right',
  'recto',
  'verso',
  'avoid-column',
  'column',
];

// [property, every keyword it takes]
const KEYWORDS = [
  ...AXES.map((axis) => [`overflow${axis}`, OVERFLOW]),
  ['overflowClipMargin', ['content-box', 'padding-box', 'border-box']],
  ['overscrollBehavior', OVERSCROLL],
  ...AXES.map((axis) => [`overscrollBehavior${axis}`, OVERSCROLL]),
  [
    'scrollSnapType',
    [
      'none',
      ...SNAP_AXES,
      ...SNAP_AXES.flatMap((a) => [`${a} mandatory`, `${a} proximity`]),
    ],
  ],
  [
    'scrollSnapAlign',
    [
      'none',
      'start',
      'end',
      'center',
      'none start',
      'start center',
      'center end',
      'end none',
    ],
  ],
  ['scrollSnapStop', ['normal', 'always']],
  ['scrollbarGutter', ['auto', 'stable', 'stable both-edges']],
  ['scrollBehavior', ['auto', 'smooth']],
  ...SCROLL_PADDINGS.map((key) => [key, ['auto']]),
  ['tableLayout', ['auto', 'fixed']],
  ['captionSide', ['top', 'bottom']],
  ['emptyCells', ['show', 'hide']],
  ['columns', ['auto']],
  ['columnCount', ['auto']],
  ['columnWidth', ['auto']],
  ['columnFill', ['auto', 'balance']],
  ['columnSpan', ['none', 'all']],
  ['breakBefore', BREAKS],
  ['breakAfter', BREAKS],
  ['breakInside', ['auto', 'avoid', 'avoid-page', 'avoid-column']],
  ['containerType', ['normal', 'size', 'inline-size']],
];
// Keywords of one row or another, and of CSS that the compiler leaves out.
const CANDIDATES = [
  ...new Set([
    ...KEYWORDS.flatMap(([, values]) => values),
    'overlay',
    'chain',
    'pair',
    'x start',
    'start start',
    'both-edges',
    'balance-all',
    'region',
    'always',
    'scroll-state',
    'block-start',
  ]),
];

describe('the opt-in rows', () => {
  const rows = [
    ...KEYWORDS.map(([key, values]) => [key, values[0]]),
    ...SCROLL_MARGINS.map((key) => [key, '8px']),
    ['orphans', 2],
    ['widows', 2],
    ['containerName', 'card'],
  ];
  const plain = build();

  test.each(rows)('%s is no vocabulary until approved', (key, value) => {
    expect(used(plain, key, value)).toEqual(NOT_ADMITTED);
    expect(plain.snapshot.properties.descriptors[key].domain).toBe(null);
    expect(
      plain.snapshot.tooling.manifest.properties.byProperty,
    ).not.toHaveProperty(key);
    expect(plain.snapshot.tooling.repairDomains.properties).not.toHaveProperty(
      key,
    );
    expect(
      compiler.generateDesignSystemDeclarations(plain.snapshot),
    ).not.toContain(`readonly "${key}": ${JSON.stringify(value)}`);
    const recipes = { box: { visibility: 'public', base: { [key]: value } } };
    expect(
      refusal(() => build(undefined, { recipes })).map(([, rule]) => rule),
    ).toEqual(['definition.recipes.css.supported-properties.not-admitted']);
  });

  test.each(rows)('%s takes what is approved, only', (key, value) => {
    const ds = build({ [key]: { values: [value] } });
    expect(declarationsOf(compile(ds, { [key]: value }))).toEqual([
      `${kebab(key)}:${value}`,
    ]);
    expect(used(ds, key, 'sideways')).toEqual(FORBIDDEN);
    expect(
      ds.snapshot.tooling.manifest.properties.byProperty[key],
    ).toMatchObject({ values: [value], origin: 'approved' });
    expect(compiler.generateDesignSystemDeclarations(ds.snapshot)).toContain(
      `readonly "${key}": ${JSON.stringify(value)};`,
    );
    const recipe = {
      box: {
        visibility: 'public',
        slots: ['root'],
        base: { root: { [key]: { wide: value } } },
      },
    };
    expect(
      refusal(() => build({ [key]: { values: [value] } }, { recipes: recipe })),
    ).toBe(null);
  });

  test.each(KEYWORDS)('%s has its own keywords', (key, values) => {
    for (const keyword of CANDIDATES) {
      // A name row and a CSS-wide keyword are not at stake here.
      const taken = values.includes(keyword);
      const paired =
        key === 'scrollSnapAlign' &&
        /^(none|start|end|center) (none|start|end|center)$/.test(keyword) &&
        new Set(keyword.split(' ')).size === 2;
      expect({ keyword, taken: approval(key, keyword) == null }).toEqual({
        keyword,
        taken: taken || paired,
      });
    }
  });

  test('a value refused by the definition is refused by a style', () => {
    const ds = build({ overflowX: { values: ['auto'] } });
    expect(approval('overflowX', 'overlay')?.[0][0]).toBe(
      'PMS_INVALID_PROPERTY_DOMAIN',
    );
    expect(used(ds, 'overflowX', 'overlay')).toEqual(FORBIDDEN);
    expect(used(ds, 'overflowX', 'hidden')).toEqual(FORBIDDEN);
  });
});

describe('lengths and token keywords', () => {
  const rows = [
    ...SCROLL_MARGINS,
    ...SCROLL_PADDINGS,
    'overflowClipMargin',
    'columnWidth',
  ];
  const ds = build(
    Object.fromEntries(
      rows.map((key) => [
        key,
        {
          tokens: key === 'columnWidth' ? ['sizes', 'spacing'] : ['spacing'],
        },
      ]),
    ),
  );
  const accepts = (key, name) => used(ds, key, token(name)) == null;

  test.each(SCROLL_MARGINS)('%s is a signed length, never auto', (key) => {
    expect(approval(key, ['-8px', '0', '2em'])).toBe(null);
    expect(approval(key, '10%')?.[0][0]).toBe('PMS_INVALID_PROPERTY_DOMAIN');
    expect(approval(key, 'auto')?.[0][0]).toBe('PMS_INVALID_PROPERTY_DOMAIN');
    expect(accepts(key, 'spacing.a')).toBe(true);
    expect(accepts(key, 'spacing.negative')).toBe(true);
    for (const name of ['percent', 'auto', 'normal', 'red']) {
      expect(used(ds, key, token(`spacing.${name}`))).toEqual(TOKEN_REFUSED);
    }
    // Two values fit the forms that take two, only.
    expect(accepts(key, 'spacing.pair')).toBe(
      ['scrollMargin', 'scrollMarginBlock', 'scrollMarginInline'].includes(key),
    );
  });

  test.each(SCROLL_PADDINGS)('%s is never negative, and takes auto', (key) => {
    expect(approval(key, ['8px', '10%', 'auto'])).toBe(null);
    expect(approval(key, '-8px')).toEqual([
      ['PMS_INVALID_PROPERTY_DOMAIN', 'property-domains.out-of-bounds'],
    ]);
    for (const name of ['a', 'percent', 'auto']) {
      expect(accepts(key, `spacing.${name}`)).toBe(true);
    }
    for (const name of ['negative', 'normal', 'red']) {
      expect(used(ds, key, token(`spacing.${name}`))).toEqual(TOKEN_REFUSED);
    }
  });

  test('a clip margin and a column width', () => {
    for (const key of ['overflowClipMargin', 'columnWidth']) {
      expect(approval(key, '-1px')?.[0][0]).toBe('PMS_INVALID_PROPERTY_DOMAIN');
      expect(approval(key, '10%')?.[0][0]).toBe('PMS_INVALID_PROPERTY_DOMAIN');
      expect(accepts(key, 'spacing.a')).toBe(true);
      expect(accepts(key, 'spacing.negative')).toBe(false);
      expect(accepts(key, 'spacing.percent')).toBe(false);
    }
    expect(accepts('overflowClipMargin', 'spacing.auto')).toBe(false);
    expect(accepts('columnWidth', 'spacing.auto')).toBe(true);
    expect(accepts('columnWidth', 'sizes.auto')).toBe(true);
    expect(accepts('columnWidth', 'sizes.measure')).toBe(true);
    expect(accepts('columnWidth', 'sizes.min')).toBe(false);
  });
});

describe('a container name is one identifier the definition writes', () => {
  test.each(['card', 'sidebar-2', 'mainPanel', '_x', '-y'])('%s', (name) => {
    const ds = build({ containerName: { values: [name] } });
    expect(declarationsOf(compile(ds, { containerName: name }))).toEqual([
      `container-name:${name}`,
    ]);
    expect(used(ds, 'containerName', `${name}-other`)).toEqual(FORBIDDEN);
  });

  test.each([
    '--card',
    'two names',
    '2card',
    'default',
    'and',
    'or',
    'not',
    'card;color:red',
    'card}',
    'url(x)',
  ])('%s is refused', (name) => {
    expect(approval('containerName', name)?.[0][0]).toBe(
      'PMS_INVALID_PROPERTY_DOMAIN',
    );
  });

  test('a name is not a keyword elsewhere', () => {
    expect(approval('containerType', 'card')?.[0][0]).toBe(
      'PMS_INVALID_PROPERTY_DOMAIN',
    );
    expect(approval('animationName', 'card')?.[0][0]).toBe(
      'PMS_INVALID_PROPERTY_DOMAIN',
    );
  });
});

describe('table display values are approved, never by default', () => {
  const TABLE = [
    'table',
    'inline-table',
    'table-caption',
    'table-row',
    'table-cell',
    'table-column',
    'table-column-group',
    'table-row-group',
    'table-header-group',
    'table-footer-group',
  ];
  test.each(TABLE)('%s', (value) => {
    expect(used(build(), 'display', value)).toEqual(FORBIDDEN);
    const ds = build({
      display: { values: [value, 'flex', 'grid', 'inline-flex'] },
    });
    expect(declarationsOf(compile(ds, { display: value }))).toEqual([
      `display:${value}`,
    ]);
  });
});

describe('an integer is written without a unit', () => {
  test.each(['columns', 'columnCount', 'orphans', 'widows'])('%s', (key) => {
    const ds = build({ [key]: { values: [1, 3] } });
    expect(declarationsOf(compile(ds, { [key]: 3 }))).toEqual([
      `${kebab(key)}:3`,
    ]);
    for (const value of [0, 1.5, '3px']) {
      // `columns` also takes a length, the zero included.
      if (key === 'columns' && value !== 1.5) continue;
      expect(approval(key, value)?.[0][0]).toBe('PMS_INVALID_PROPERTY_DOMAIN');
    }
  });
});

const ALL = {
  overflow: { values: ['auto', 'hidden', 'visible'] },
  overflowX: { values: ['auto', 'clip'] },
  overflowBlock: { values: ['scroll'] },
  overflowInline: { values: ['clip'] },
  overscrollBehavior: { values: ['contain'] },
  overscrollBehaviorX: { values: ['none'] },
  overscrollBehaviorBlock: { values: ['none'] },
  columns: { values: [2] },
  columnCount: { values: [3] },
  ...Object.fromEntries(
    [...SCROLL_MARGINS, ...SCROLL_PADDINGS].map((key) => [
      key,
      { values: ['4px'] },
    ]),
  ),
};

/** The declarations left on the element by one style, then another. */
function applied(ds, first, second, styleResolution) {
  const result = compiler.compileStyles({
    registry: ds.registry,
    varsByToken: ds.varsByToken,
    namespaces: { first, second },
    options: { styleResolution },
  });
  const refs = ['first', 'second'].map((name) =>
    JSON.parse(JSON.stringify(toStyleRef(result.compiled[name], 'ce043'))),
  );
  const classes = new Set(props(...refs).className.split(' '));
  return Object.values(result.injected)
    .map(({ ltr }) => ltr)
    .filter((rule) => classes.has(rule.slice(1, rule.indexOf('{'))))
    .map((rule) => rule.slice(rule.indexOf('{') + 1, -1))
    .sort();
}

describe('order, resets and removals', () => {
  const ds = build(ALL);
  // [shorthand, value, longhand, value]
  const PAIRS = [
    ['overflow', 'hidden', 'overflowX', 'auto'],
    ['overscrollBehavior', 'contain', 'overscrollBehaviorX', 'none'],
    ['overscrollBehavior', 'contain', 'overscrollBehaviorBlock', 'none'],
    ['scrollMargin', '4px', 'scrollMarginTop', '4px'],
    ['scrollMargin', '4px', 'scrollMarginInlineStart', '4px'],
    ['scrollMarginBlock', '4px', 'scrollMarginTop', '4px'],
    ['scrollPadding', '4px', 'scrollPaddingLeft', '4px'],
    ['scrollPadding', '4px', 'scrollPaddingBlockStart', '4px'],
    ['scrollPaddingBlock', '4px', 'scrollPaddingBlockEnd', '4px'],
    ['scrollPaddingInline', '4px', 'scrollPaddingInlineStart', '4px'],
    ['columns', 2, 'columnCount', 3],
  ];

  test.each(PAIRS)('%s then %s', (short, shortValue, long, longValue) => {
    const s = `${kebab(short)}:${shortValue}`;
    const l = `${kebab(long)}:${longValue}`;
    const before = { [long]: longValue };
    const after = { [short]: shortValue };
    // A longhand applied later stays beside its shorthand, in every mode.
    // Legacy mode writes `overflow` as its two physical axes.
    for (const mode of MODES) {
      const expected =
        short === 'overflow' && mode === 'legacy-expand-shorthands'
          ? ['overflow-x:auto', 'overflow-y:hidden']
          : [l, s].sort();
      expect({ mode, got: applied(ds, after, before, mode) }).toEqual({
        mode,
        got: expected,
      });
    }
    // A shorthand applied later removes the longhand in application order.
    expect(applied(ds, before, after, 'application-order')).toEqual([s]);
    expect(applied(ds, before, after, 'property-specificity')).toEqual(
      [l, s].sort(),
    );
  });

  test('the longhand wins over its shorthand by priority', () => {
    for (const mode of ['property-specificity', 'application-order']) {
      const result = compile(
        ds,
        { overflow: 'hidden', overflowX: 'auto' },
        { styleResolution: mode },
      );
      const priority = Object.fromEntries(
        Object.values(result.injected).map((rule) => [
          rule.ltr.slice(rule.ltr.indexOf('{') + 1, -1),
          rule.priority,
        ]),
      );
      expect(priority['overflow-x:auto']).toBeGreaterThan(
        priority['overflow:hidden'],
      );
    }
  });

  test('a physical axis wins over a logical one, which keeps its name', () => {
    const result = compile(ds, {
      overflowX: 'auto',
      overflowInline: 'clip',
      overflowBlock: 'scroll',
    });
    const rules = Object.values(result.injected);
    const priority = (text) =>
      rules.find((rule) => rule.ltr.includes(`{${text}}`)).priority;
    expect(priority('overflow-x:auto')).toBeGreaterThan(
      priority('overflow-inline:clip'),
    );
    expect(declarationsOf(result).sort()).toEqual([
      'overflow-block:scroll',
      'overflow-inline:clip',
      'overflow-x:auto',
    ]);
  });

  test.each([
    ['overflowBlock', 'scroll'],
    ['overflowInline', 'clip'],
    ['scrollMarginBlockStart', '4px'],
    ['scrollMarginBlockEnd', '4px'],
  ])(
    '%s is refused where a historical mode would name a physical side',
    (key, value) => {
      expect(used(ds, key, value)).toBe(null);
      expect(declarationsOf(compile(ds, { [key]: value }))).toEqual([
        `${kebab(key)}:${value}`,
      ]);
      for (const styleResolution of MODES.slice(1)) {
        expect(used(ds, key, value, { styleResolution })).toEqual(MODE_REFUSED);
        expect(used(ds, key, { hover: value }, { styleResolution })).toEqual(
          MODE_REFUSED,
        );
        // Not approved: the usual refusal, for the usual reason.
        expect(used(build(), key, value, { styleResolution })).toEqual(
          NOT_ADMITTED,
        );
      }
    },
  );

  test.each(MODES)('a condition is undone by another, %s', (mode) => {
    const result = compile(
      ds,
      {
        overflow: { default: 'hidden', hover: 'visible', wide: 'auto' },
        overscrollBehaviorX: { hover: 'none' },
      },
      { styleResolution: mode },
    );
    const declared = declarationsOf(result).sort();
    const axes = ['x', 'y'].flatMap((axis) =>
      ['auto', 'hidden', 'visible'].map((v) => `overflow-${axis}:${v}`),
    );
    expect(declared).toEqual(
      [
        ...(mode === 'legacy-expand-shorthands'
          ? axes
          : ['overflow:auto', 'overflow:hidden', 'overflow:visible']),
        'overscroll-behavior-x:none',
      ].sort(),
    );
  });
});

// CE-06.1's ellipsis and clamp write `overflow`: an axis of the page wins.
describe('the text bundles and the overflow rows', () => {
  const ds = build({
    ...ALL,
    textOverflow: { values: ['ellipsis', 'clip'] },
    lineClamp: { values: [2, 'none'] },
  });

  test.each([
    ['textOverflow', 'ellipsis'],
    ['lineClamp', 2],
  ])('%s: %s and overflowX, in either order', (key, value) => {
    for (const [first, second] of [
      [{ [key]: value }, { overflowX: 'auto' }],
      [{ overflowX: 'auto' }, { [key]: value }],
    ]) {
      const left = applied(ds, first, second, 'property-specificity');
      expect(left.join(';')).toContain('overflow-x:auto');
      expect(left.join(';')).toContain('overflow:hidden');
    }
    const priority = Object.fromEntries(
      Object.values(
        compile(ds, { [key]: value, overflowX: 'auto' }).injected,
      ).map((rule) => [
        rule.ltr.slice(rule.ltr.indexOf('{') + 1, -1),
        rule.priority,
      ]),
    );
    const bundle = Object.keys(priority).find((text) =>
      text.includes('overflow:hidden'),
    );
    expect(priority['overflow-x:auto']).toBeGreaterThan(priority[bundle]);
  });
});

describe('target facts', () => {
  const { targets } = compiler;
  function findings(property, value, profile = null) {
    const { record } = targets.resolveTargets(
      profile == null
        ? null
        : { profiles: ['project:old'], define: { old: { query: profile } } },
    );
    return targets
      .evaluateTargets({
        resolution: record,
        sources: targets.pageTargetSources('page.js', [
          ['k', { ltr: `.k{${property}:${value}}`, rtl: null, priority: 3000 }],
        ]),
        conditions: [],
      })
      .errors.map((error) => [error.code, error.context.feature]);
  }

  test.each([
    ['overflow-x', 'clip'],
    ['overflow-y', 'auto'],
    ['scroll-snap-type', 'y mandatory'],
    ['scroll-snap-align', 'start'],
    ['scroll-snap-stop', 'always'],
    ['scrollbar-gutter', 'stable'],
    ['scroll-behavior', 'smooth'],
    ['scroll-margin-block-start', '4px'],
    ['scroll-padding-inline', '4px'],
    ['table-layout', 'fixed'],
    ['caption-side', 'bottom'],
    ['column-count', '3'],
    ['column-span', 'all'],
    ['break-inside', 'avoid'],
    ['container-type', 'inline-size'],
    ['container-name', 'card'],
    ['display', 'table-cell'],
  ])('%s: %s is proven on the default targets', (property, value) => {
    expect(findings(property, value)).toEqual([]);
  });

  test.each([
    ['overflow-block', 'auto'],
    ['overflow-inline', 'clip'],
    ['overflow-clip-margin', '4px'],
    ['overscroll-behavior-x', 'contain'],
    ['orphans', '2'],
    ['widows', '2'],
    ['break-before', 'avoid'],
  ])('%s: %s is not, and says so', (property, value) => {
    expect(findings(property, value).map(([code]) => code)).not.toEqual([]);
  });
});

test('the Project Service locates the refusal, then compiles the approval', () => {
  const project = openProject('valid');
  const definition = project.reloadDefinition();
  fs.writeFileSync(
    project.src('src', 'scroll.js'),
    [
      "import { create, props } from '../generated/design.pandamstyle';",
      'const s = create({',
      '  n: {',
      "    overflowY: 'auto',",
      '  },',
      '});',
      'export const page = props(s.n);',
    ].join('\n'),
  );
  let diagnostics = null;
  try {
    project.full();
  } catch (error) {
    diagnostics = error.diagnostics;
  }
  expect(diagnostics).toHaveLength(1);
  expect(diagnostics[0]).toMatchObject({
    code: 'PMS_UNSUPPORTED_PROPERTY',
    rule: 'supported-properties.not-admitted',
    location: { line: 4 },
  });
  project.full({
    definition: {
      ...definition,
      propertyDomains: { overflowY: { values: ['auto'] } },
    },
  });
  expect(fs.readFileSync(`${project.outDir}/styles.css`, 'utf8')).toContain(
    'overflow-y:auto',
  );
});
