/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.1 (#51): the layout domains. Each block covers a class: the opt-in
 * rows, the per-property alignment keywords, the size rows, signed offsets,
 * the keywords a `spacing` token may hold, the block sides, the order of
 * `place*` against its longhands and the target facts.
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
    auto: open('auto'),
    upper: open('AUTO'),
    normal: open('normal'),
    red: open('red'),
    solid: open('1px solid'),
    pair: open('4px auto'),
    inherit: open('inherit'),
    hash: open('#fff'),
    paint: open('rgb(0, 0, 0)'),
    list: open('4px, 8px'),
    least: open('min(1px, 2px)'),
    two: open('calc(1px) calc(2px)'),
    sum: open('calc(1px + 1px)'),
  },
  sizes: { measure: open('62ch') },
};
const CONDITIONS = { hover: ':hover', wide: '@media (min-width: 40rem)' };

const kebab = (key) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

function build(propertyDomains, extra = {}) {
  return compiler.buildDesignSystem({
    systemId: 'ce041',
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

/** The declarations of the emitted rules, without the token definitions. */
const declarationsOf = (result) =>
  Object.values(result.injected)
    .map(({ ltr }) => ltr)
    .filter((rule) => !rule.startsWith(':root'))
    .flatMap((rule) =>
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

const used = (ds, key, value) => refusal(() => compile(ds, { [key]: value }));
// An override keeps what the patterns emit, or the definition is refused.
const EMITTED_BY_PATTERNS = {
  alignItems: ['stretch', 'flex-start', 'flex-end', 'center', 'baseline'],
  justifyContent: [
    'flex-start',
    'flex-end',
    'center',
    'space-between',
    'space-around',
  ],
};
const domainOf = (key, values) => [
  ...new Set([...[values].flat(), ...(EMITTED_BY_PATTERNS[key] ?? [])]),
];
const approval = (key, values) =>
  refusal(() => build({ [key]: { values: domainOf(key, values) } }));

const FORBIDDEN = [['PMS_FORBIDDEN_VALUE', 'structural-domain']];
const TOKEN_REFUSED = [['PMS_FORBIDDEN_VALUE', 'category-strict']];
const NOT_ADMITTED = [
  ['PMS_UNSUPPORTED_PROPERTY', 'supported-properties.not-admitted'],
];

// ---------------------------------------------------------------------------

describe('the opt-in rows', () => {
  // [property, a value it takes, a value it refuses]
  const ROWS = [
    ['visibility', 'hidden', 'flex'],
    ['contentVisibility', 'auto', 'collapse'],
    ['contain', 'paint', 'isolate'],
    ['isolation', 'isolate', 'none'],
    ['flexWrap', 'wrap', 'balance'],
    ['order', -1, 1],
    ['alignContent', 'space-between', 'left'],
    ['justifyItems', 'left', 'space-between'],
    ['justifySelf', 'auto', 'space-between'],
    ['placeItems', 'stretch', 'left'],
    ['placeContent', 'space-evenly', 'baseline'],
    ['placeSelf', 'self-end', 'left'],
  ];
  const plain = build();

  test.each(ROWS)('%s is no vocabulary until approved', (key, value) => {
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
    ).not.toContain(`"${key}"`);
    const recipes = {
      box: { visibility: 'public', base: { [key]: value } },
    };
    expect(
      refusal(() => build(undefined, { recipes })).map(([, rule]) => rule),
    ).toEqual(['definition.recipes.css.supported-properties.not-admitted']);
  });

  test.each(ROWS)('%s takes what is approved, only', (key, value, other) => {
    const ds = build({ [key]: { values: [value] } });
    expect(declarationsOf(compile(ds, { [key]: value }))).toEqual([
      `${kebab(key)}:${value}`,
    ]);
    expect(used(ds, key, other)).toEqual(FORBIDDEN);
    expect(used(ds, key, token('spacing.a'))).toEqual(FORBIDDEN);
    expect(
      ds.snapshot.tooling.manifest.properties.byProperty[key],
    ).toMatchObject({ values: [value], origin: 'approved' });
    expect(compiler.generateDesignSystemDeclarations(ds.snapshot)).toContain(
      `readonly "${key}": ${JSON.stringify(value)};`,
    );
    expect(
      refusal(() =>
        build(
          { [key]: { values: [value] } },
          {
            recipes: {
              box: {
                visibility: 'public',
                slots: ['root'],
                base: { root: { [key]: { wide: value } } },
              },
            },
          },
        ),
      ),
    ).toBe(null);
  });

  test('order takes approved integers', () => {
    expect(approval('order', [-2, 0, 3])).toBe(null);
    for (const value of [1.5, '1px', 'first', 1e7]) {
      expect(approval('order', value)?.[0][0]).toBe(
        'PMS_INVALID_PROPERTY_DOMAIN',
      );
    }
  });
});

// ---------------------------------------------------------------------------

describe('alignment keywords belong to their property', () => {
  const SELF = ['center', 'start', 'end', 'flex-start', 'flex-end'];
  const OWN = [...SELF, 'self-start', 'self-end'];
  const BASELINE = ['baseline', 'first baseline', 'last baseline'];
  const SPREAD = ['space-between', 'space-around', 'space-evenly'];
  const SIDES = ['left', 'right'];
  const DOMAINS = {
    alignItems: ['normal', 'stretch', ...BASELINE, ...OWN],
    alignSelf: ['auto', 'normal', 'stretch', ...BASELINE, ...OWN],
    alignContent: ['normal', 'stretch', ...BASELINE, ...SELF, ...SPREAD],
    justifyContent: ['normal', 'stretch', ...SELF, ...SIDES, ...SPREAD],
    justifyItems: ['normal', 'stretch', 'baseline', ...OWN, ...SIDES],
    justifySelf: ['auto', 'normal', 'stretch', 'baseline', ...OWN, ...SIDES],
    placeItems: ['normal', 'stretch', 'baseline', ...OWN],
    placeContent: ['normal', 'stretch', ...SELF, ...SPREAD],
    placeSelf: ['auto', 'normal', 'stretch', 'baseline', ...OWN],
  };
  const KEYWORDS = [
    ...new Set([
      ...Object.values(DOMAINS).flat(),
      'safe center',
      'anchor-center',
      'legacy',
    ]),
  ];

  test.each(Object.entries(DOMAINS))('%s', (key, domain) => {
    const ds = build({ [key]: { values: domain } });
    for (const keyword of KEYWORDS) {
      const taken = domain.includes(keyword);
      expect({ keyword, taken: approval(key, keyword) == null }).toEqual({
        keyword,
        taken,
      });
      expect({ keyword, used: used(ds, key, keyword) }).toEqual({
        keyword,
        used: taken ? null : FORBIDDEN,
      });
    }
  });
});

// ---------------------------------------------------------------------------

const SIZE_ROWS = [
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'inlineSize',
  'blockSize',
  'minInlineSize',
  'minBlockSize',
  'maxInlineSize',
  'maxBlockSize',
  'flexBasis',
];

describe('every size row shares one domain', () => {
  const initialOf = (key) => (key.startsWith('max') ? 'none' : 'auto');

  test.each(SIZE_ROWS)('%s', (key) => {
    const initial = initialOf(key);
    const values = [
      initial,
      '0',
      '18px',
      '50%',
      'min-content',
      'max-content',
      'fit-content',
      'stretch',
    ];
    const ds = build({ [key]: { values, tokens: ['sizes', 'spacing'] } });
    for (const value of values) {
      expect(declarationsOf(compile(ds, { [key]: value }))).toEqual([
        `${kebab(key)}:${value}`,
      ]);
    }
    for (const value of ['-1px', '-10%']) {
      expect(approval(key, value)).toEqual([
        ['PMS_INVALID_PROPERTY_DOMAIN', 'property-domains.out-of-bounds'],
      ]);
    }
    expect(approval(key, 8)).toEqual([
      ['PMS_INVALID_PROPERTY_DOMAIN', 'property-domains.unit-not-applicable'],
    ]);
    expect(used(ds, key, token('sizes.measure'))).toBe(null);
    expect(used(ds, key, token('spacing.a'))).toBe(null);
    for (const name of ['negative', 'red', 'solid', 'normal', 'inherit']) {
      expect({
        name,
        refused: used(ds, key, token(`spacing.${name}`)),
      }).toEqual({ name, refused: TOKEN_REFUSED });
    }
    // `auto` is the initial value of a width, never of a maximum.
    expect(used(ds, key, token('spacing.auto'))).toEqual(
      initial === 'auto' ? null : TOKEN_REFUSED,
    );
  });

  test('a token never holds `stretch` or `content`', () => {
    const tokens = {
      sizes: { stretch: open('stretch'), content: open('content') },
    };
    const ds = compiler.buildDesignSystem({
      systemId: 'ce041-literal',
      tokens,
      propertyDomains: {
        width: { tokens: ['sizes'] },
        flexBasis: { tokens: ['sizes'] },
      },
    });
    for (const key of ['width', 'flexBasis']) {
      for (const name of ['stretch', 'content']) {
        expect(used(ds, key, token(`sizes.${name}`))).toEqual(TOKEN_REFUSED);
      }
    }
  });
});

// ---------------------------------------------------------------------------

const sides = (base) =>
  [
    'Top',
    'Right',
    'Bottom',
    'Left',
    'BlockStart',
    'BlockEnd',
    'InlineStart',
    'InlineEnd',
  ].map((side) => base + side);
const MARGINS = ['margin', 'marginBlock', 'marginInline', ...sides('margin')];
const PADDINGS = [
  'padding',
  'paddingBlock',
  'paddingInline',
  ...sides('padding'),
];
const INSETS = [
  'inset',
  'top',
  'right',
  'bottom',
  'left',
  'insetBlockStart',
  'insetBlockEnd',
  'insetInlineStart',
  'insetInlineEnd',
];

describe('signed offsets and auto, physical and logical', () => {
  test.each([...MARGINS, ...INSETS])('%s is signed and takes auto', (key) => {
    const values = ['-8px', '10%', 'auto', '0'];
    const ds = build({ [key]: { values, tokens: ['spacing'] } });
    for (const value of values) {
      expect(used(ds, key, value)).toBe(null);
    }
    expect(used(ds, key, token('spacing.negative'))).toBe(null);
    expect(used(ds, key, -8)).toEqual(FORBIDDEN.map(expect.anything));
  });

  test.each(PADDINGS)('%s is never negative and never auto', (key) => {
    const ds = build({ [key]: { values: ['8px'], tokens: ['spacing'] } });
    expect(used(ds, key, '8px')).toBe(null);
    expect(approval(key, '-8px')).toEqual([
      ['PMS_INVALID_PROPERTY_DOMAIN', 'property-domains.out-of-bounds'],
    ]);
    expect(approval(key, 'auto')?.[0][0]).toBe('PMS_INVALID_PROPERTY_DOMAIN');
    expect(used(ds, key, token('spacing.negative'))).toEqual(TOKEN_REFUSED);
  });
});

// ---------------------------------------------------------------------------

describe('a `spacing` token keyword is usable only where the row takes it', () => {
  const GAPS = ['gap', 'rowGap', 'columnGap'];
  const ALL = [
    ...MARGINS,
    ...PADDINGS,
    ...INSETS,
    ...GAPS,
    'textUnderlineOffset',
  ];
  const TWO = ['margin', 'marginBlock', 'marginInline', 'inset'];
  const signed = [...MARGINS, ...INSETS, 'textUnderlineOffset'];
  // These two take no token by default.
  const ds = build({
    marginInline: { values: ['auto'], tokens: ['spacing'] },
    inset: { values: ['0'], tokens: ['spacing'] },
  });

  test.each(ALL)('%s', (key) => {
    const expected = {
      a: true,
      sum: true,
      auto: signed.includes(key),
      upper: signed.includes(key),
      normal: GAPS.includes(key),
      pair: TWO.includes(key),
      red: false,
      solid: false,
      inherit: false,
      hash: false,
      paint: false,
      list: false,
      least: true,
      two:
        TWO.includes(key) ||
        ['padding', 'paddingBlock', 'paddingInline', 'gap'].includes(key),
    };
    const taken = {};
    for (const name of Object.keys(expected)) {
      const refused = used(ds, key, token(`spacing.${name}`));
      if (refused != null) expect(refused).toEqual(TOKEN_REFUSED);
      taken[name] = refused == null;
    }
    expect(taken).toEqual(expected);
    const ids = compiler.repairDomainOf(ds.snapshot, {
      kind: 'token',
      category: 'spacing',
      property: key,
    });
    for (const [name, ok] of Object.entries(expected)) {
      expect({ name, offered: ids.includes(`spacing.${name}`) }).toEqual({
        name,
        offered: ok,
      });
    }
  });

  test('themes, tuples, recipes and conditions get the same verdict', () => {
    const themed = build(undefined, {
      themes: { wide: { tokens: { spacing: { a: { value: 'auto' } } } } },
    });
    expect(used(themed, 'marginTop', token('spacing.a'))).toBe(null);
    expect(used(themed, 'paddingTop', token('spacing.a'))).toEqual(
      TOKEN_REFUSED,
    );
    const pair = [token('spacing.a'), token('spacing.auto')];
    expect(used(ds, 'margin', pair)).toBe(null);
    // Both inline sides of the tuple take the `auto` token.
    expect(used(ds, 'padding', pair)).toEqual([
      ...TOKEN_REFUSED,
      ...TOKEN_REFUSED,
    ]);
    expect(
      used(ds, 'paddingTop', {
        base: token('spacing.a'),
        wide: token('spacing.auto'),
      }),
    ).toEqual(TOKEN_REFUSED);
    expect(
      refusal(() =>
        build(undefined, {
          recipes: {
            box: {
              visibility: 'public',
              base: { paddingTop: token('spacing.auto') },
            },
          },
        }),
      )?.[0][0],
    ).toBe('PMS_FORBIDDEN_VALUE');
  });

  test('an identifier edit changes the use verdicts of the token', () => {
    const keyOf = (value) => {
      const next = compiler.buildDesignSystem({
        systemId: 'ce041-verdict',
        tokens: { spacing: { x: open(value) } },
      });
      return compiler.tokenUseVerdicts(
        next.registry,
        'spacing.x',
        next.snapshot.properties,
      );
    };
    const keys = ['4px', 'auto', 'normal', 'red'].map(keyOf);
    expect(new Set(keys).size).toBe(4);
  });
});

// ---------------------------------------------------------------------------

describe('block and inline sides stay logical', () => {
  const rows = ['margin', 'padding', 'inset'].flatMap((base) =>
    ['BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd'].map(
      (side) => base + side,
    ),
  );
  const ds = build();

  test.each(rows)('%s emits its own property by default', (key) => {
    const result = compile(ds, { [key]: token('spacing.a') });
    expect(declarationsOf(result).map((d) => d.split(':')[0])).toEqual([
      kebab(key),
    ]);
  });

  test.each(MODES.slice(1))('%s keeps its historical block ends', (mode) => {
    for (const base of ['margin', 'padding']) {
      const result = compile(
        ds,
        { [`${base}BlockEnd`]: token('spacing.a') },
        { styleResolution: mode },
      );
      expect(declarationsOf(result).map((d) => d.split(':')[0])).toEqual([
        `${base}-bottom`,
      ]);
    }
  });
});

// ---------------------------------------------------------------------------

describe('a `place*` shorthand against its longhands', () => {
  const PAIRS = [
    ['placeItems', 'alignItems'],
    ['placeItems', 'justifyItems'],
    ['placeContent', 'alignContent'],
    ['placeContent', 'justifyContent'],
    ['placeSelf', 'alignSelf'],
    ['placeSelf', 'justifySelf'],
  ];
  const ds = build(
    Object.fromEntries(
      PAIRS.flat().map((key) => [
        key,
        { values: domainOf(key, ['center', 'start', 'end']) },
      ]),
    ),
  );

  test.each(
    PAIRS.flatMap(([whole, part]) => MODES.map((mode) => [whole, part, mode])),
  )('%s and %s in %s', (whole, part, mode) => {
    const atom = (key, value, condition) => {
      const { compiled } = compile(
        ds,
        { [key]: condition == null ? value : { [condition]: value } },
        { styleResolution: mode },
      );
      const ref = JSON.parse(JSON.stringify(toStyleRef(compiled.n, 'ce041')));
      return { ref, className: props(ref).className };
    };
    for (const condition of [null, 'hover', 'wide']) {
      const shorthand = atom(whole, 'start', condition);
      const longhand = atom(part, 'end', condition);
      const after = props(shorthand.ref, longhand.ref).className.split(' ');
      const before = props(longhand.ref, shorthand.ref).className.split(' ');
      // The later longhand always joins the shorthand.
      expect(after.sort()).toEqual(
        [shorthand.className, longhand.className].sort(),
      );
      // A later shorthand removes the longhand only in application order.
      expect(before.sort()).toEqual(
        mode === 'application-order'
          ? [shorthand.className]
          : [shorthand.className, longhand.className].sort(),
      );
    }
  });
});

// ---------------------------------------------------------------------------

describe('target facts of the layout vocabulary', () => {
  const { targets } = compiler;
  function findings(profile, property, value) {
    const { record } = targets.resolveTargets(
      profile == null
        ? null
        : {
            profiles: ['project:old'],
            define: { old: { query: profile } },
          },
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
    ['visibility', 'hidden'],
    ['contain', 'paint'],
    ['isolation', 'isolate'],
    ['flex-wrap', 'wrap'],
    ['order', '2'],
    ['align-content', 'space-between'],
    ['justify-items', 'left'],
    ['justify-self', 'auto'],
    ['place-items', 'stretch'],
    ['place-content', 'space-evenly'],
    ['place-self', 'center'],
    ['align-items', 'last baseline'],
  ])('%s: %s is proven on the default targets', (property, value) => {
    expect(findings(null, property, value)).toEqual([]);
  });

  test.each([
    [null, 'width', 'stretch', 'value:width/stretch'],
    [null, 'content-visibility', 'auto', 'property:content-visibility'],
    [
      'chrome 100',
      'align-items',
      'last baseline',
      'property:align-items/last-baseline',
    ],
    ['safari 15.4', 'align-content', 'start', 'value:align-content/start'],
    ['safari 15.4', 'place-content', 'start', 'value:place-content/start'],
    [
      'safari 15.4',
      'place-items',
      'self-start',
      'value:place-items/self-start',
    ],
    ['safari 15.4', 'place-self', 'self-end', 'value:place-self/self-end'],
  ])('%j refuses %s: %s', (profile, property, value, feature) => {
    expect(findings(profile, property, value)).toContainEqual([
      'PMS_TARGET_CAPABILITY_INCOMPATIBLE',
      feature,
    ]);
  });
});

// ---------------------------------------------------------------------------

test('the Project Service locates the refusal, then compiles the approval', () => {
  const project = openProject('valid');
  const definition = project.reloadDefinition();
  const page = project.src('src', 'layout.js');
  fs.writeFileSync(
    page,
    [
      "import { create, props } from '../generated/design.pandamstyle';",
      'const s = create({',
      '  n: {',
      "    flexWrap: 'wrap',",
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
      propertyDomains: { flexWrap: { values: ['wrap'] } },
    },
  });
  expect(fs.readFileSync(`${project.outDir}/styles.css`, 'utf8')).toContain(
    'flex-wrap:wrap',
  );
});
