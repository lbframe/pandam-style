/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.4 (#53): replaced elements, shapes and SVG paint. Each block covers a
 * class: the opt-in rows, `object-position`, the units, the shape and dash
 * resources, their refusals, their use through `props`, recipes, slots, themes
 * and conditions, and the generated types.
 *
 * The expected values below are written here, from CSS, and never read from
 * the catalog under test.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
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
const ref = (name) => ['$resource', name];
const TOKENS = {
  spacing: {
    a: open('8px'),
    negative: open('-4px'),
    auto: open('auto'),
    pair: open('4px 8px'),
  },
  sizes: { m: open('10rem') },
  opacities: { half: open('0.5') },
  colors: { c: open('#123456'), d: open('#abcdef') },
};
const a = token('spacing.a');
const CONDITIONS = { hover: ':hover', wide: '@media (min-width: 40rem)' };
const RESOURCES = {
  notch: {
    kind: 'clipShape',
    value: [
      {
        polygon: [
          [0, '0'],
          ['100%', 0],
          ['50%', a],
        ],
        fillRule: 'evenodd',
      },
    ],
  },
  frame: {
    kind: 'clipShape',
    value: [{ inset: [a, '-2px'], round: ['4px', '10%'], box: 'padding-box' }],
  },
  dot: {
    kind: 'clipShape',
    value: [{ circle: 'closest-side', at: ['50%', '-10px'] }],
  },
  oval: {
    kind: 'clipShape',
    value: [{ ellipse: ['40%', 'farthest-side'], box: 'fill-box' }],
  },
  box: { kind: 'clipShape', value: [{ box: 'view-box' }] },
  unclipped: { kind: 'clipShape', value: ['none'] },
  wrap: {
    kind: 'floatShape',
    value: [{ circle: '50%', box: 'margin-box' }],
  },
  dashes: { kind: 'dashArray', value: [4, '2px', '10%', a, 0.5] },
  solid: { kind: 'dashArray', value: ['none'] },
};
const CLIPS = {
  notch: 'polygon(evenodd,0 0,100% 0,50% var(--A))',
  frame: 'inset(var(--A) -2px round 4px 10%) padding-box',
  dot: 'circle(closest-side at 50% -10px)',
  oval: 'ellipse(40% farthest-side) fill-box',
  box: 'view-box',
  unclipped: 'none',
};

const APPROVED = {
  objectFit: { values: ['cover', 'contain', 'scale-down'] },
  objectPosition: { values: ['center', 'top left', '25% 75%', 'right 8px'] },
  strokeWidth: { values: [0, 2, 0.5, '2px', '10%'], tokens: ['spacing'] },
  strokeDasharray: { values: ['none', 4] },
  strokeDashoffset: { values: [-3, '-3px'], tokens: ['spacing'] },
  strokeMiterlimit: { values: [1, 4] },
  fillOpacity: { values: [0, 0.5, 1, '50%'], tokens: ['opacities'] },
  fill: { values: ['none', 'currentColor'], tokens: ['colors'] },
  clipPath: { values: ['none'] },
  paintOrder: { values: ['stroke fill'] },
};

function build(propertyDomains = APPROVED, extra = {}) {
  return compiler.buildDesignSystem({
    systemId: 'ce054',
    tokens: TOKENS,
    conditions: CONDITIONS,
    resources: RESOURCES,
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

/** The declarations of the emitted rules, `var()` names replaced by `--A`. */
const declarationsOf = (result) =>
  Object.values(result.injected)
    .map(({ ltr }) => ltr)
    .filter((rule) => !rule.startsWith(':root'))
    .flatMap((rule) =>
      rule
        .slice(rule.lastIndexOf('{') + 1, rule.indexOf('}'))
        .replace(/var\(--[\w-]+\)/g, 'var(--A)')
        .split(';'),
    );

/** The first diagnostic of a refusal, or null when the input is accepted. */
function refusal(run) {
  try {
    run();
  } catch (error) {
    if (!Array.isArray(error.diagnostics)) throw error;
    return error.diagnostics[0];
  }
  return null;
}
const codeOf = (run) => {
  const found = refusal(run);
  return found == null ? null : [found.code, found.rule];
};

const FORBIDDEN = ['PMS_FORBIDDEN_VALUE', 'structural-domain'];
const NOT_ADMITTED = [
  'PMS_UNSUPPORTED_PROPERTY',
  'supported-properties.not-admitted',
];

// ---------------------------------------------------------------------------

describe('the opt-in rows', () => {
  // [property, a value it takes, a value it refuses]
  const ROWS = [
    ['objectFit', 'cover', 'fill'],
    ['objectPosition', 'top left', 'left top'],
    ['imageRendering', 'pixelated', 'auto'],
    ['clipRule', 'evenodd', 'nonzero'],
    ['fillRule', 'nonzero', 'evenodd'],
    ['shapeOutside', 'none', 'auto'],
    ['shapeMargin', '8px', '9px'],
    ['shapeImageThreshold', 0.5, 0.4],
    ['fillOpacity', 0.3, 0.4],
    ['strokeOpacity', '30%', 0.3],
    ['strokeWidth', 3, '3px'],
    ['strokeDasharray', '3px', 3],
    ['strokeDashoffset', -2, '-2px'],
    ['strokeLinecap', 'round', 'butt'],
    ['strokeLinejoin', 'bevel', 'miter'],
    ['strokeMiterlimit', 2, 3],
    ['vectorEffect', 'non-scaling-stroke', 'none'],
    ['dominantBaseline', 'middle', 'central'],
    ['paintOrder', 'markers stroke', 'stroke markers'],
  ];
  const plain = build(null, { resources: undefined });
  const kebab = (key) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

  test.each(ROWS)('%s is no vocabulary until approved', (key, value) => {
    expect(codeOf(() => compile(plain, { [key]: value }))).toEqual(
      NOT_ADMITTED,
    );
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
  });

  test.each(ROWS)('%s takes what is approved, only', (key, value, other) => {
    const ds = build({ [key]: { values: [value] } }, { resources: undefined });
    expect(declarationsOf(compile(ds, { [key]: value }))).toEqual([
      `${kebab(key)}:${String(value).replace(/^(-?)0\./, '$1.')}`,
    ]);
    expect(codeOf(() => compile(ds, { [key]: other }))).toEqual(FORBIDDEN);
    expect(
      ds.snapshot.tooling.manifest.properties.byProperty[key],
    ).toMatchObject({ values: [value], origin: 'approved' });
  });

  test.each([
    ['objectFit', 'stretch'],
    ['imageRendering', 'optimizeSpeed'],
    ['dominantBaseline', 'no-change'],
    ['clipRule', 'winding'],
    ['shapeMargin', '-1px'],
    ['shapeImageThreshold', 1.5],
    ['fillOpacity', -0.1],
    ['fillOpacity', 1.01],
    ['strokeOpacity', '101%'],
    ['strokeWidth', -1],
    ['strokeWidth', '-1px'],
    ['strokeDasharray', -4],
    ['strokeDasharray', '4 2'],
    ['strokeMiterlimit', 0.5],
    ['strokeMiterlimit', '4px'],
    ['strokeLinejoin', 'arcs'],
    ['strokeLinecap', 'none'],
    ['vectorEffect', 'fixed-position'],
    ['paintOrder', 'fill fill'],
    ['shapeOutside', 'circle()'],
    ['clipPath', 'url(#a)'],
    ['clipPath', 'path("M0 0")'],
    ['fill', 'url(#a)'],
    ['fill', 'context-fill'],
    ['stroke', 'url(#a) red'],
  ])('%s cannot approve %s', (property, value) => {
    expect(
      refusal(() => build({ [property]: { values: [value] } }))?.code,
    ).toBe('PMS_INVALID_PROPERTY_DOMAIN');
  });

  test('`fill` and `stroke` take `none` only where approved', () => {
    const ds = build();
    expect(declarationsOf(compile(ds, { fill: 'none' }))).toEqual([
      'fill:none',
    ]);
    expect(codeOf(() => compile(ds, { stroke: 'none' }))).toEqual([
      'PMS_FORBIDDEN_VALUE',
      'category-strict',
    ]);
    expect(codeOf(() => compile(plain, { fill: 'none' }))).toEqual([
      'PMS_FORBIDDEN_VALUE',
      'category-strict',
    ]);
  });

  test('a diagnostic about an unknown property lists no opt-in row', () => {
    const { context } = refusal(() => build({ nope: { values: ['a'] } }));
    expect(context.admitted).toContain('clipPath');
    for (const [key] of ROWS) expect(context.admitted).not.toContain(key);
  });

  test('`spacing` tokens are checked for the row', () => {
    const ds = build();
    expect(declarationsOf(compile(ds, { strokeWidth: a }))).toEqual([
      'stroke-width:var(--A)',
    ]);
    expect(
      codeOf(() =>
        compile(ds, { strokeWidth: token('spacing.negative') }),
      )?.[0],
    ).toBe('PMS_FORBIDDEN_VALUE');
    expect(
      declarationsOf(
        compile(ds, { strokeDashoffset: token('spacing.negative') }),
      ),
    ).toEqual(['stroke-dashoffset:var(--A)']);
  });
});

// ---------------------------------------------------------------------------

describe('object-position', () => {
  const approve = (value) =>
    refusal(() => build({ objectPosition: { values: [value] } }));
  const X = ['left', 'right'];
  const Y = ['top', 'bottom'];
  const WORDS = [...X, ...Y, 'center', '25%', '8px'];
  // CSS Values 4 <position>, one and two values.
  const valid = (x, y) => {
    const keyword = (w) => X.includes(w) || Y.includes(w) || w === 'center';
    if (keyword(x) && keyword(y)) {
      return !(
        (X.includes(x) && X.includes(y)) ||
        (Y.includes(x) && Y.includes(y))
      );
    }
    return !Y.includes(x) && !X.includes(y);
  };

  test.each(WORDS)('one value: %s', (word) => {
    expect(approve(word)).toBe(null);
  });

  test.each(WORDS.flatMap((x) => WORDS.map((y) => [x, y])))('%s %s', (x, y) => {
    expect(approve(`${x} ${y}`) == null).toBe(valid(x, y));
  });

  test.each([
    ['left 8px top', 'grammar-unsupported'],
    ['left  top', 'non-canonical'],
    ['Center', 'non-canonical'],
    ['25.0% top', 'non-canonical'],
    ['25', 'grammar-mismatch'],
    ['x-start', 'grammar-mismatch'],
  ])('%s is %s', (value, rule) => {
    expect(approve(value)?.rule).toBe(`property-domains.${rule}`);
  });
});

// ---------------------------------------------------------------------------

describe('a number stays an SVG user unit', () => {
  test.each(MODES)('%s', (styleResolution) => {
    const ds = build();
    expect(
      declarationsOf(
        compile(
          ds,
          { strokeWidth: 2, strokeDasharray: 4, strokeDashoffset: -3 },
          { styleResolution },
        ),
      ).sort(),
    ).toEqual(['stroke-dasharray:4', 'stroke-dashoffset:-3', 'stroke-width:2']);
    expect(
      declarationsOf(
        compile(ds, { strokeDasharray: ref('dashes') }, { styleResolution }),
      ),
    ).toEqual(['stroke-dasharray:4 2px 10% var(--A) .5']);
  });
});

// ---------------------------------------------------------------------------

describe('shapes and dash lists', () => {
  test.each(Object.entries(CLIPS))('clipPath takes %s', (name, css) => {
    for (const styleResolution of MODES) {
      expect(
        declarationsOf(
          compile(build(), { clipPath: ref(name) }, { styleResolution }),
        ),
      ).toEqual([`clip-path:${css}`]);
    }
  });

  test('the other kinds emit their property', () => {
    expect(
      declarationsOf(
        compile(build(), {
          shapeOutside: ref('wrap'),
          strokeDasharray: ref('solid'),
        }),
      ).sort(),
    ).toEqual([
      'shape-outside:circle(50%) margin-box',
      'stroke-dasharray:none',
    ]);
  });

  test('a resource is a source also where no keyword is approved', () => {
    const ds = build(null);
    expect(
      declarationsOf(compile(ds, { strokeDasharray: ref('solid') })),
    ).toEqual(['stroke-dasharray:none']);
    expect(codeOf(() => compile(ds, { strokeDasharray: 4 }))).toEqual(
      NOT_ADMITTED,
    );
  });

  test.each([
    ['clipPath', ref('dashes'), 'PMS_RESOURCE_KIND'],
    ['clipPath', ref('wrap'), 'PMS_RESOURCE_KIND'],
    ['shapeOutside', ref('dot'), 'PMS_RESOURCE_KIND'],
    ['strokeWidth', ref('dashes'), 'PMS_RESOURCE_KIND'],
    ['clipPath', ref('nothing'), 'PMS_MISSING_RESOURCE'],
  ])('%s refuses %j', (property, value, code) => {
    expect(refusal(() => compile(build(), { [property]: value }))?.code).toBe(
      code,
    );
  });

  test('a page writes no shape and no list', () => {
    for (const style of [
      { clipPath: [{ circle: '1px' }] },
      { clipPath: ['none'] },
      { shapeOutside: [{ circle: '1px' }] },
      { strokeDasharray: [4, 2] },
      { strokeDasharray: '4 2' },
      { clipPath: 'circle(1px)' },
    ]) {
      expect(refusal(() => compile(build(), style))).not.toBe(null);
    }
  });

  const triangle = (points) => ['clipShape', [{ polygon: points }]];
  test.each([
    ['dashArray', [-1], 'out-of-bounds', ['0']],
    ['dashArray', [4, '-1px'], 'out-of-bounds', ['1']],
    ['dashArray', [], 'dash-count', []],
    ['dashArray', Array(65).fill(1), 'dash-count', []],
    ['dashArray', ['4 2'], 'size-form', ['0']],
    ['dashArray', ['4PX'], 'non-canonical', ['0']],
    ['dashArray', [token('spacing.negative')], 'token-size', ['0']],
    ['dashArray', [token('spacing.pair')], 'token-size', ['0']],
    ['dashArray', [token('colors.c')], 'spacing-token-required', ['0']],
    ['dashArray', [token('sizes.m')], 'spacing-token-required', ['0']],
    [
      ...triangle([[0, 0], ['1px'], ['2px', '3px']]),
      'coordinate-pair',
      ['0', 'polygon', '1'],
    ],
    [
      ...triangle([
        [0, 0],
        [0, 0, 0],
        [0, 0],
      ]),
      'coordinate-pair',
      ['0', 'polygon', '1'],
    ],
    [
      ...triangle([
        [0, 0],
        ['1px', '1px'],
      ]),
      'point-count',
      ['0', 'polygon'],
    ],
    [
      'clipShape',
      [
        {
          polygon: [
            [0, 0],
            [0, 0],
            [0, 0],
          ],
          fillRule: 'x',
        },
      ],
      'fill-rule',
      ['0', 'fillRule'],
    ],
    ['clipShape', [{ circle: '-1px' }], 'out-of-bounds', ['0', 'circle']],
    ['clipShape', [{ circle: 1 }], 'number-not-length', ['0', 'circle']],
    ['clipShape', [{ ellipse: ['1px'] }], 'radius-count', ['0', 'ellipse']],
    [
      'clipShape',
      [{ ellipse: ['1px', '-1%'] }],
      'out-of-bounds',
      ['0', 'ellipse', '1'],
    ],
    [
      'clipShape',
      [{ circle: '1px', at: ['1px'] }],
      'position-pair',
      ['0', 'at'],
    ],
    ['clipShape', [{ inset: [] }], 'inset-count', ['0', 'inset']],
    ['clipShape', [{ inset: [0, 0, 0, 0, 0] }], 'inset-count', ['0', 'inset']],
    [
      'clipShape',
      [{ inset: [0], round: ['-1px'] }],
      'out-of-bounds',
      ['0', 'round', '0'],
    ],
    ['clipShape', [{ box: 'text' }], 'shape-box', ['0', 'box']],
    ['floatShape', [{ box: 'fill-box' }], 'shape-box', ['0', 'box']],
    ['clipShape', [{ path: 'M0 0' }], 'shape-form', ['0']],
    ['clipShape', [{}], 'shape-form', ['0']],
    ['clipShape', ['url(#a)'], 'shape-form', ['0']],
    ['clipShape', [{ circle: '1px', inset: [0] }], 'shape-form', ['0']],
    ['clipShape', [{ circle: '1px', round: ['1px'] }], 'shape-form', ['0']],
    ['clipShape', ['none', 'none'], 'shape-count', []],
  ])('a %s of %j is %s', (kind, value, reason, at) => {
    const found = refusal(() =>
      build(null, { resources: { r: { kind, value } } }),
    );
    expect(found).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      context: { reason, path: [0, 'value', ...at] },
    });
  });

  test('a token is checked in every theme', () => {
    const themes = (value) => ({
      dense: { tokens: { spacing: { a: { value } } } },
    });
    expect(refusal(() => build(null, { themes: themes('2px') }))).toBe(null);
    expect(
      refusal(() => build(null, { themes: themes('-2px') })),
    ).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      context: { reason: 'token-size' },
    });
  });

  test('a public resource cannot read a private token', () => {
    const tokens = {
      ...TOKENS,
      spacing: {
        ...TOKENS.spacing,
        a: { value: '8px', visibility: 'private' },
      },
    };
    expect(refusal(() => build(null, { tokens }))?.code).toBe(
      'PMS_PRIVATE_RESOURCE',
    );
  });

  test('a shape in a declaration set is checked and used', () => {
    const inline = [{ circle: '50%' }];
    const ds = build(APPROVED, {
      resources: {
        ...RESOURCES,
        round: {
          kind: 'declarations',
          value: { clipPath: inline, strokeDasharray: ref('dashes') },
        },
      },
    });
    expect(declarationsOf(compile(ds, { $use: ref('round') }))).toContain(
      'clip-path:circle(50%)',
    );
    expect(
      refusal(() =>
        build(APPROVED, {
          resources: {
            round: {
              kind: 'declarations',
              value: { strokeDasharray: [-1] },
            },
          },
        }),
      ),
    ).toMatchObject({ code: 'PMS_INVALID_RESOURCE' });
  });
});

// ---------------------------------------------------------------------------

describe('composition', () => {
  const ds = build();
  const classes = (style, styleResolution) => {
    const result = compile(ds, style, { styleResolution });
    return toStyleRef(result.compiled.n, 'ce054');
  };

  test.each(MODES)('a later reference wins in %s', (styleResolution) => {
    const notch = classes({ clipPath: ref('notch') }, styleResolution);
    const off = classes({ clipPath: 'none' }, styleResolution);
    expect(props(notch, off)).toEqual(props(off));
    expect(props(off, notch)).toEqual(props(notch));
    // A longhand: a later plain value replaces the base, a condition stays.
    const dashed = classes(
      { strokeDasharray: { base: 4, hover: 'none' } },
      styleResolution,
    );
    const solid = classes({ strokeDasharray: 'none' }, styleResolution);
    const merged = props(dashed, solid).className.split(' ');
    expect(merged).toHaveLength(2);
    expect(merged).toContain(props(solid).className);
    expect(merged).not.toContain(
      props(classes({ strokeDasharray: 4 }, styleResolution)).className,
    );
  });

  test('a resource under a condition, undone by the opposite value', () => {
    for (const styleResolution of MODES) {
      expect(
        declarationsOf(
          compile(
            ds,
            { clipPath: { base: ref('dot'), wide: 'none' } },
            { styleResolution },
          ),
        ).sort(),
      ).toEqual([
        'clip-path:circle(closest-side at 50% -10px)',
        'clip-path:none',
      ]);
    }
  });

  test('right-to-left changes no declaration: every value is physical', () => {
    const result = compile(ds, {
      objectPosition: 'right 8px',
      clipPath: ref('frame'),
      strokeDashoffset: -3,
    });
    for (const { rtl } of Object.values(result.injected)) {
      expect(rtl ?? null).toBe(null);
    }
  });

  test('a recipe and a slot recipe take the same values', () => {
    const recipes = (value) => ({
      shape: {
        visibility: 'public',
        base: { clipPath: ref(value), objectFit: 'cover' },
        variants: {
          line: { dashed: { strokeDasharray: ref('dashes') } },
        },
      },
      card: {
        visibility: 'public',
        slots: ['root'],
        base: { root: { strokeWidth: { base: 2, hover: a } } },
      },
    });
    expect(refusal(() => build(APPROVED, { recipes: recipes('dot') }))).toBe(
      null,
    );
    expect(
      refusal(() => build(APPROVED, { recipes: recipes('wrap') }))?.code,
    ).toBe('PMS_RESOURCE_KIND');
  });
});

// ---------------------------------------------------------------------------

test('the generated types offer the resources and refuse a written shape', () => {
  const root = path.resolve(__dirname, '../../../..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce054-types-'));
  try {
    fs.writeFileSync(
      path.join(dir, 'design.d.ts'),
      compiler.generateDesignSystemDeclarations(build().snapshot),
    );
    fs.writeFileSync(
      path.join(dir, 'page.ts'),
      [
        "import { create } from './design';",
        "export const ok = create({ n: { clipPath: ['$resource', 'dot'],",
        "  shapeOutside: ['$resource', 'wrap'], strokeWidth: 2,",
        "  strokeDasharray: ['$resource', 'dashes'], fill: 'none' } });",
        '// @ts-expect-error a kind of another property',
        "export const kind = create({ n: { clipPath: ['$resource', 'wrap'] } });",
        '// @ts-expect-error a written list',
        'export const list = create({ n: { strokeDasharray: [4, 2] } });',
        '// @ts-expect-error a value no one approved',
        "export const word = create({ n: { objectFit: 'none' } });",
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          module: 'esnext',
          moduleResolution: 'bundler',
          baseUrl: root,
          paths: {
            '@pandamstyle/core': ['packages/core/types/index.d.ts'],
            '@pandamstyle/compiler/config': [
              'packages/compiler/types/config.d.ts',
            ],
          },
        },
        files: ['page.ts'],
      }),
    );
    execFileSync(
      process.execPath,
      [require.resolve('typescript/bin/tsc'), '-p', dir],
      { encoding: 'utf8' },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------

test('a page refusal is located', () => {
  const project = openProject('valid');
  const page = project.src('src', 'media.js');
  fs.writeFileSync(
    page,
    [
      "import { create, props } from '../generated/design.pandamstyle';",
      'const s = create({',
      '  n: {',
      "    objectFit: 'cover',",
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
});

// ---------------------------------------------------------------------------

test('a token edit reaches the shape that reads it, as a fresh build does', async () => {
  const fixture = openProject('valid');
  const base = fixture.reloadDefinition();
  const withGap = (value) => ({
    ...base,
    tokens: {
      ...base.tokens,
      spacing: { ...base.tokens.spacing, gap054: { value } },
    },
    resources: {
      dashes054: { kind: 'dashArray', value: [token('spacing.gap054'), 2] },
    },
  });
  const page = [
    "import { create } from '../generated/design.pandamstyle';",
    "export const s = create({ n: { strokeDasharray: ['$resource', 'dashes054'] } });",
  ].join('\n');
  const build = async (project, definition, then) => {
    fs.writeFileSync(project.src('src', 'media.js'), page);
    const session = project.openPublicSession({ definition });
    const css = async (revision) => {
      expect((await session.validate(revision)).ok).toBe(true);
      await session.compile(revision);
      return fs.readFileSync(path.join(project.outDir, 'styles.css'), 'utf8');
    };
    try {
      const first = await session.initialize();
      const before = await css(first.revision);
      return then == null ? before : await then(session, first, before, css);
    } finally {
      await session.close();
    }
  };
  const change = (revision, definition) => ({
    baseRevision: revision,
    mode: 'verified-explicit',
    changed: [],
    added: [],
    removed: [],
    renamed: [],
    definition,
  });
  await build(fixture, withGap('6px'), async (session, first, before, css) => {
    const edited = await session.applyChanges(
      change(first.revision, withGap('11px')),
    );
    const after = await css(edited.revision);
    expect(after).not.toEqual(before);
    expect(after).toContain('11px');
    expect(after).toEqual(await build(openProject('valid'), withGap('11px')));
    // A value the dash list cannot take is refused on the edit too.
    let codes;
    try {
      const bad = await session.applyChanges(
        change(edited.revision, withGap('-1px')),
      );
      codes = (await session.validate(bad.revision)).diagnostics;
    } catch (error) {
      codes = error.diagnostics;
    }
    expect(codes.map(({ code }) => code)).toContain('PMS_INVALID_RESOURCE');
  });
});
