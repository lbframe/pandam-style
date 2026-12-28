/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.2 (#52): grid tracks, areas, flow and placement. Rendering is compared
 * with plain CSS in `grid-geometry-test.js`, and the styles that use none of
 * this with `main` in `grid-differential-test.js`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadCompiler, openProject } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const ref = (name) => ['$resource', name];
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];
const fluid = { min: 0, max: '1fr' };

const definition = {
  systemId: 'ce042',
  tokens: {
    spacing: {
      a: { value: '4px' },
      pair: { value: '4px 8px' },
      minus: { value: '-4px' },
      hidden: { value: '9px', visibility: 'private' },
    },
    sizes: {
      card: { value: '12rem' },
      auto: { value: 'auto' },
      themed: { value: '1rem' },
    },
    colors: { c: { value: '#123456' } },
  },
  themes: {
    wide: { tokens: { sizes: { card: { value: '20rem' } } } },
    broken: { tokens: { sizes: { themed: { value: 'auto' } } } },
  },
  conditions: { wide: '@media (min-width: 40rem)', hover: ':hover' },
  resources: {
    shell: { kind: 'tracks', value: ['232px', fluid] },
    shellAlias: { kind: 'tracks', value: ref('shell') },
    thirds: { kind: 'tracks', value: [{ repeat: 3, tracks: [fluid] }] },
    cards: {
      kind: 'tracks',
      value: [
        {
          repeat: 'auto-fill',
          tracks: [{ min: token('sizes.card'), max: '1fr' }],
        },
      ],
    },
    named: {
      kind: 'tracks',
      value: [
        { names: ['full-start'] },
        '1fr',
        { names: ['full-end', 'only-start', 'mark'] },
      ],
    },
    sub: { kind: 'tracks', value: [{ subgrid: [['in'], ['out']] }] },
    none: { kind: 'tracks', value: ['none'] },
    rows: { kind: 'autoTracks', value: ['auto', '40px'] },
    page: {
      kind: 'areas',
      value: [
        ['nav', 'main'],
        ['nav', 'foot'],
      ],
    },
    secret: {
      kind: 'tracks',
      visibility: 'private',
      value: [{ names: ['hiddenLine'] }, token('spacing.hidden')],
    },
  },
  propertyDomains: {
    gridAutoFlow: { values: ['row', 'column', 'dense', 'row dense'] },
    gridColumn: { values: ['1 / -1', 'span 2', 'main', 'auto'] },
    gridRow: { values: ['span 2', 'auto'] },
    gridArea: { values: ['main', 'nav', 'auto'] },
    gridRowStart: { values: [2, -1, 'span 2 mark'] },
    gridColumnStart: { values: ['only', 'auto'] },
  },
};
const system = compiler.buildDesignSystem(definition);

function refusals(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics != null) return error.diagnostics;
    throw error;
  }
  return [];
}
const withResource = (kind, value, rest = {}) => ({
  ...definition,
  ...rest,
  resources: { ...definition.resources, probe: { kind, value } },
});
const css = (style, ds = system) =>
  Object.values(ds.create({ n: style }).injected)
    .map(({ ltr }) => ltr.replace(/\.x[a-z0-9]+/g, '&'))
    .sort();

// ---------------------------------------------------------------------------

describe('resources', () => {
  const varOf = (id) => system.varsByToken[id];

  test.each([
    ['shell', '232px minmax(0,1fr)'],
    ['shellAlias', '232px minmax(0,1fr)'],
    ['thirds', 'repeat(3,minmax(0,1fr))'],
    ['cards', `repeat(auto-fill,minmax(${varOf('sizes.card')},1fr))`],
    ['named', '[full-start] 1fr [full-end only-start mark]'],
    ['sub', 'subgrid [in] [out]'],
    ['none', 'none'],
  ])('tracks %s', (name, text) => {
    expect(css({ gridTemplateColumns: ref(name) })).toEqual([
      `&{grid-template-columns:${text}}`,
    ]);
    expect(css({ gridTemplateRows: ref(name) })).toEqual([
      `&{grid-template-rows:${text}}`,
    ]);
  });

  test('areas and automatic tracks', () => {
    expect(css({ gridTemplateAreas: ref('page') })).toEqual([
      '&{grid-template-areas:"nav main" "nav foot"}',
    ]);
    expect(css({ gridAutoRows: ref('rows') })).toEqual([
      '&{grid-auto-rows:auto 40px}',
    ]);
    expect(css({ gridAutoColumns: ref('rows') })).toEqual([
      '&{grid-auto-columns:auto 40px}',
    ]);
  });

  test.each([
    [['1fr', 'auto', 'min-content', 'max-content', '20%', '1.5fr', '0fr']],
    [[{ fitContent: token('spacing.a') }]],
    [[{ min: 'min-content', max: 'auto' }]],
    // A fixed bound on either side makes a track fixed.
    [
      [
        { repeat: 'auto-fit', tracks: [{ min: 'auto', max: '80px' }] },
        { min: '10px', max: 'max-content' },
        { repeat: 2, tracks: ['5px'] },
      ],
    ],
    [[{ repeat: 2, tracks: [{ names: ['x'] }, '1fr', { names: ['y'] }] }]],
    [[{ subgrid: [] }]],
  ])('accepts the tracks %j', (value) => {
    expect(
      refusals(() => compiler.buildDesignSystem(withResource('tracks', value))),
    ).toEqual([]);
  });

  const auto = (...tracks) => ({ repeat: 'auto-fit', tracks });
  test.each([
    // [kind, value, path in the value, reason]
    ['tracks', [], [], 'track-count'],
    ['tracks', [{ names: ['a'] }], [], 'track-count'],
    ['tracks', ['1px 2px'], ['0'], 'track-size'],
    ['tracks', ['232px minmax(0, 1fr)'], ['0'], 'track-size'],
    ['tracks', ['1px', '-1px'], ['1'], 'out-of-bounds'],
    ['tracks', ['1.0px'], ['0'], 'non-canonical'],
    ['tracks', [12], ['0'], 'number-not-length'],
    ['tracks', ['12deg'], ['0'], 'unit-not-applicable'],
    ['tracks', ['calc(1px + 1fr)'], ['0'], 'track-size'],
    ['tracks', [{ min: 0 }], ['0'], 'track-form'],
    ['tracks', [{ min: 0, max: 0, extra: 1 }], ['0'], 'track-form'],
    ['tracks', [{ min: '1fr', max: '2fr' }], ['0', 'min'], 'flexible-minimum'],
    ['tracks', [{ fitContent: '1fr' }], ['0', 'fitContent'], 'track-size'],
    ['tracks', [{ fitContent: 'auto' }], ['0', 'fitContent'], 'track-size'],
    [
      'tracks',
      [{ repeat: 0, tracks: ['1px'] }],
      ['0', 'repeat'],
      'repeat-count',
    ],
    [
      'tracks',
      [{ repeat: 1.5, tracks: ['1px'] }],
      ['0', 'repeat'],
      'repeat-count',
    ],
    ['tracks', [{ repeat: 2, tracks: [] }], ['0', 'tracks'], 'track-count'],
    [
      'tracks',
      [{ repeat: 2, tracks: [{ repeat: 2, tracks: ['1px'] }] }],
      ['0', 'tracks', '0'],
      'track-form',
    ],
    ['tracks', [auto('1fr')], ['0', 'tracks', '0'], 'auto-repeat-fixed-size'],
    ['tracks', [auto('auto')], ['0', 'tracks', '0'], 'auto-repeat-fixed-size'],
    [
      'tracks',
      [auto({ fitContent: '9px' })],
      ['0', 'tracks', '0'],
      'auto-repeat-fixed-size',
    ],
    [
      'tracks',
      [auto({ min: 'auto', max: '1fr' })],
      ['0', 'tracks', '0'],
      'auto-repeat-fixed-size',
    ],
    ['tracks', ['1fr', auto('9px')], ['0'], 'auto-repeat-fixed-size'],
    [
      'tracks',
      [auto('9px'), auto('9px')],
      ['1', 'repeat'],
      'second-auto-repeat',
    ],
    [
      'tracks',
      [{ names: ['a'] }, { names: ['b'] }, '1px'],
      ['1'],
      'adjacent-line-names',
    ],
    ['tracks', [{ names: ['span'] }, '1px'], ['0', 'names', '0'], 'name'],
    ['tracks', [{ names: ['a b'] }, '1px'], ['0', 'names', '0'], 'name'],
    ['tracks', [{ names: 'a' }, '1px'], ['0', 'names'], 'line-names'],
    ['tracks', ['none', '1px'], ['0'], 'track-size'],
    ['tracks', [{ subgrid: [] }, '1px'], ['0'], 'track-form'],
    ['tracks', [{ subgrid: [['auto']] }], ['0', 'subgrid', '0', '0'], 'name'],
    ['tracks', [token('spacing.minus')], ['0'], 'track-size'],
    ['tracks', [token('spacing.pair')], ['0'], 'track-size'],
    ['tracks', [token('sizes.auto')], ['0'], 'track-size'],
    // The base value is a length; one theme makes it a keyword.
    ['tracks', [token('sizes.themed')], ['0'], 'track-size'],
    ['tracks', [token('colors.c')], ['0'], 'size-token-required'],
    ['autoTracks', [{ repeat: 2, tracks: ['1px'] }], ['0'], 'track-form'],
    ['autoTracks', [{ names: ['a'] }, '1px'], ['0'], 'track-form'],
    ['autoTracks', [{ subgrid: [] }], ['0'], 'track-form'],
    ['autoTracks', ['none'], ['0'], 'track-size'],
    ['areas', [], [], 'area-count'],
    ['areas', [[]], ['0'], 'area-count'],
    ['areas', ['a b'], ['0'], 'area-count'],
    ['areas', [['a', 'b'], ['a']], ['1'], 'area-row-length'],
    [
      'areas',
      [
        ['a', 'b'],
        ['b', 'a'],
      ],
      ['1', '1'],
      'area-rectangle',
    ],
    [
      'areas',
      [
        ['a', 'a'],
        ['a', 'b'],
      ],
      ['1', '0'],
      'area-rectangle',
    ],
    ['areas', [['a', '.', 'a']], ['0', '2'], 'area-rectangle'],
    ['areas', [['a'], ['.'], ['a']], ['2', '0'], 'area-rectangle'],
    ['areas', [['auto']], ['0', '0'], 'name'],
    ['areas', [['a"']], ['0', '0'], 'name'],
  ])('refuses the %s %j at %j: %s', (kind, value, at, reason) => {
    const found = refusals(() =>
      compiler.buildDesignSystem(withResource(kind, value)),
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      rule: 'definition.resources',
      context: {
        resource: 'probe',
        path: [Object.keys(definition.resources).length, 'value', ...at],
        reason,
      },
    });
  });

  test('a kind fits only its properties', () => {
    for (const [property, name] of [
      ['gridTemplateColumns', 'page'],
      ['gridTemplateColumns', 'rows'],
      ['gridTemplateAreas', 'shell'],
      ['gridAutoRows', 'shell'],
      ['boxShadow', 'shell'],
    ]) {
      expect(
        refusals(() => system.create({ n: { [property]: ref(name) } })),
      ).toEqual([expect.objectContaining({ code: 'PMS_RESOURCE_KIND' })]);
    }
  });

  test('a page selects a structure and never writes one', () => {
    for (const [property, value, code] of [
      ['gridTemplateColumns', '232px minmax(0, 1fr)', 'PMS_FORBIDDEN_VALUE'],
      ['gridTemplateColumns', ['232px', fluid], 'PMS_FORBIDDEN_VALUE'],
      ['gridTemplateRows', ['232px'], 'PMS_UNSUPPORTED_PROPERTY'],
      ['gridTemplateRows', '232px', 'PMS_UNSUPPORTED_PROPERTY'],
      ['gridTemplateAreas', '"a b"', 'PMS_UNSUPPORTED_PROPERTY'],
      ['gridTemplateAreas', [['a']], 'PMS_UNSUPPORTED_PROPERTY'],
      ['gridAutoRows', '1fr', 'PMS_UNSUPPORTED_PROPERTY'],
      ['gridTemplateColumns', ref('secret'), 'PMS_MISSING_RESOURCE'],
      ['gridTemplateColumns', ref('absent'), 'PMS_MISSING_RESOURCE'],
      ['grid', 'none', 'PMS_UNSUPPORTED_PROPERTY'],
      ['gridTemplate', 'none', 'PMS_UNSUPPORTED_PROPERTY'],
    ]) {
      expect({
        property,
        value,
        codes: refusals(() => system.create({ n: { [property]: value } })).map(
          (d) => d.code,
        ),
      }).toEqual({ property, value, codes: [code] });
    }
  });

  test('a private name or token never reaches a consumer', () => {
    const texts = [
      compiler.generateDesignSystemModule({ designSystem: system }),
      compiler.generateDesignSystemDeclarations(system.snapshot),
      JSON.stringify(
        refusals(() =>
          system.create({ n: { gridTemplateColumns: ref('secret') } }),
        ),
      ).replaceAll('"secret"', ''),
    ];
    for (const text of texts) {
      expect(text).not.toMatch(/hiddenLine|spacing\.hidden|"secret"/);
    }
    // A public list cannot use the private token.
    expect(
      refusals(() =>
        compiler.buildDesignSystem(
          withResource('tracks', [token('spacing.hidden')]),
        ),
      ),
    ).toEqual([expect.objectContaining({ code: 'PMS_PRIVATE_RESOURCE' })]);
  });

  test('a declaration set groups a layout, under a condition too', () => {
    const ds = compiler.buildDesignSystem(
      withResource(
        'declarations',
        {
          display: 'grid',
          gridTemplateColumns: { base: ref('none'), wide: ref('shell') },
          gridTemplateAreas: { wide: [['side', 'body']] },
        },
        {
          // `body` is defined inline, by the set.
          propertyDomains: { gridArea: { values: ['body'] } },
        },
      ),
    );
    expect(css({ $use: ref('probe') }, ds)).toEqual([
      '&{display:grid}',
      '&{grid-template-columns:none}',
      '@media (min-width: 40rem){&&{grid-template-areas:"side body"}}',
      '@media (min-width: 40rem){&&{grid-template-columns:232px minmax(0,1fr)}}',
    ]);
    // The same holds for the layers of CE-03.2.
    const lifted = compiler.buildDesignSystem({
      ...definition,
      resources: {
        lifted: {
          kind: 'declarations',
          value: {
            boxShadow: [
              { x: 0, y: token('spacing.a'), color: token('colors.c') },
            ],
          },
        },
      },
      propertyDomains: {},
    });
    expect(css({ $use: ref('lifted') }, lifted)).toHaveLength(1);
  });

  test('recipes and slots select the same class as a page', () => {
    const style = { gridTemplateColumns: ref('shell'), gridArea: 'main' };
    const ds = compiler.buildDesignSystem({
      ...definition,
      recipes: {
        frame: { slots: ['root'], base: { root: style } },
        own: { base: { gridTemplateColumns: ref('secret') } },
      },
    });
    const page = ds.props(ds.create({ n: style }).compiled.n).className;
    expect(ds.props(ds.recipes.frame({}).root).className).toBe(page);
    expect(ds.props(ds.recipes.own({})).className).toMatch(/^x/);
  });

  test('an override of a property excludes the resources on that property', () => {
    const ds = compiler.buildDesignSystem({
      ...definition,
      propertyDomains: {
        gridTemplateColumns: {
          values: [1, 2, 3, 4, 5, 6].map((n) => `repeat(${n}, minmax(0, 1fr))`),
        },
      },
    });
    expect(css({ gridTemplateRows: ref('shell') }, ds)).toHaveLength(1);
    expect(
      refusals(() => ds.create({ n: { gridTemplateColumns: ref('shell') } })),
    ).toEqual([expect.objectContaining({ code: 'PMS_FORBIDDEN_VALUE' })]);
  });
});

// ---------------------------------------------------------------------------

describe('placement and flow', () => {
  const approve = (property, value) =>
    compiler.buildDesignSystem({
      ...definition,
      propertyDomains: { [property]: { values: [value] } },
    });

  test.each([
    ['gridAutoFlow', 'column dense', 'column dense'],
    ['gridRowStart', 1, '1'],
    ['gridRowEnd', -1, '-1'],
    ['gridColumnStart', 'span 2', 'span 2'],
    ['gridColumnStart', '2 mark', '2 mark'],
    ['gridColumnStart', 'span 2 mark', 'span 2 mark'],
    ['gridColumnStart', 'span mark', 'span mark'],
    ['gridColumnStart', 'only', 'only'],
    ['gridColumnStart', 'main-end', 'main-end'],
    ['gridColumn', 3, '3'],
    ['gridColumn', '1 / -1', '1 / -1'],
    ['gridColumn', 'full', 'full'],
    ['gridColumn', 'in / out', 'in / out'],
    ['gridColumn', 'only / 3', 'only / 3'],
    ['gridArea', 'main', 'main'],
    ['gridArea', '1 / 2 / 3 / 4', '1 / 2 / 3 / 4'],
    ['gridArea', 'nav-start / main / foot-end', 'nav-start / main / foot-end'],
    ['gridArea', 'inherit', 'inherit'],
    // The line of a private resource is a name of the definition.
    ['gridColumn', 'hiddenLine', 'hiddenLine'],
  ])('%s takes %j', (property, value, text) => {
    const name = property.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
    expect(css({ [property]: value }, approve(property, value))).toEqual([
      `&{${name}:${text}}`,
    ]);
    // Not approved: the same refusal as any opt-in property.
    expect(
      refusals(() =>
        compiler
          .buildDesignSystem({ ...definition, propertyDomains: {} })
          .create({ n: { [property]: value } }),
      ).map((d) => d.rule),
    ).toEqual(['supported-properties.not-admitted']);
  });

  test.each([
    ['gridRowStart', 0, 'out-of-bounds'],
    ['gridRowStart', 1001, 'out-of-bounds'],
    ['gridColumn', 'span 0', 'out-of-bounds'],
    ['gridColumn', 'span -2', 'out-of-bounds'],
    ['gridColumn', '1 / 0', 'out-of-bounds'],
    ['gridRowStart', 1.5, 'non-integer'],
    ['gridColumn', 'span 1.5', 'non-integer'],
    ['gridRowStart', '1', 'non-canonical'],
    ['gridColumn', '1/-1', 'non-canonical'],
    ['gridColumn', '2 span', 'non-canonical'],
    ['gridColumn', 'mark 2', 'non-canonical'],
    ['gridColumn', 'SPAN 2', 'non-canonical'],
    ['gridColumn', 'span', 'grammar-mismatch'],
    ['gridColumn', '', 'grammar-mismatch'],
    ['gridColumn', '1 /', 'grammar-mismatch'],
    ['gridColumn', 'full main', 'grammar-mismatch'],
    ['gridColumn', '2 span mark', 'grammar-mismatch'],
    ['gridColumn', '1px', 'grammar-mismatch'],
    ['gridColumn', '1 / 2 / 3', 'grammar-mismatch'],
    ['gridColumnStart', '1 / 2', 'grammar-mismatch'],
    ['gridArea', '1 / 2 / 3 / 4 / 5', 'grammar-mismatch'],
    ['gridArea', 'calc(1)', 'grammar-mismatch'],
    ['gridArea', 'main; color: red', 'unsafe-text'],
    ['gridAutoFlow', 'dense row', 'grammar-unsupported'],
    ['gridAutoFlow', 'masonry', 'grammar-unsupported'],
    // Names: `main` has the lines `main-start` and `main-end`, and no `main`.
    ['gridArea', 'page', 'unresolved-name', 'page'],
    ['gridArea', 'nav / missing', 'unresolved-name', 'missing'],
    ['gridColumn', 'span main', 'unresolved-name', 'main'],
    ['gridColumn', '2 main', 'unresolved-name', 'main'],
    // `only-start` gives a start line and no end line.
    ['gridColumnEnd', 'only', 'unresolved-name', 'only'],
    ['gridColumn', 'only', 'unresolved-name', 'only'],
  ])('%s refuses %j: %s', (property, value, rule, ...rest) => {
    // Jest passes its callback where a row has no name.
    const name = typeof rest[0] === 'function' ? null : rest[0];
    const found = refusals(() => approve(property, value));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      code: 'PMS_INVALID_PROPERTY_DOMAIN',
      rule: `property-domains.${rule}`,
      context: {
        property,
        member: 'values',
        value,
        ...(name == null ? {} : { name }),
      },
    });
  });

  test.each([
    ['gridColumn', '1/-1', 'non-canonical', '1 / -1'],
    ['gridColumn', '2 span', 'non-canonical', 'span 2'],
    ['gridRowStart', '2', 'non-canonical', 2],
    ['gridColumn', 'span 3', 'not-in-domain'],
    ['gridRowStart', 0, 'not-in-domain'],
    ['gridRowStart', ['2'], 'not-in-domain'],
    ['gridColumn', 'inherit', 'css-wide-keyword'],
  ])('a page writing %s %j gets %s', (property, value, reason, ...rest) => {
    const canonical = typeof rest[0] === 'function' ? undefined : rest[0];
    const [found, ...more] = refusals(() =>
      system.create({ n: { [property]: value } }),
    );
    expect(more).toEqual([]);
    expect(found).toMatchObject({
      code: 'PMS_FORBIDDEN_VALUE',
      rule: 'structural-domain',
      context: { property, reason },
    });
    expect(found.context.canonical).toBe(canonical);
  });

  test('a name needs a resource even when the definition has none', () => {
    expect(
      refusals(() =>
        compiler.buildDesignSystem({
          systemId: 'bare',
          tokens: {},
          propertyDomains: { gridArea: { values: ['main', 'auto'] } },
        }),
      ).map((d) => d.rule),
    ).toEqual(['property-domains.unresolved-name']);
  });
});

// ---------------------------------------------------------------------------

describe.each(MODES)('%s', (styleResolution) => {
  const ds = compiler.buildDesignSystem(definition, { styleResolution });
  const refs = (style) => {
    const { compiled } = ds.create({ n: style });
    return JSON.parse(JSON.stringify(toStyleRef(compiled.n, 'ce042')));
  };
  /** The declarations left on the element, without the condition's text. */
  const left = (...styles) => {
    const { className = '' } = props(...styles.map(refs));
    const rules = Object.assign(
      {},
      ...styles.map((style) => ds.create({ n: style }).injected),
    );
    return className
      .split(' ')
      .filter(Boolean)
      .map((name) => /\{([^{}]*)\}/.exec(rules[name].ltr)[1])
      .sort();
  };
  const legacy = styleResolution === 'legacy-expand-shorthands';
  const main = legacy
    ? ['column-end', 'column-start', 'row-end', 'row-start'].map(
        (line) => `grid-${line}:main`,
      )
    : ['grid-area:main'];

  test.each([null, 'wide', 'hover'])(
    'a later value replaces the whole placement (condition %s)',
    (condition) => {
      const at = (style) =>
        condition == null ? style : { [`_${condition}`]: style };
      const line = at({ gridRowStart: 2 });
      const area = at({ gridArea: 'main' });
      const undone = at({ gridArea: 'auto' });
      expect(left(area, undone)).toEqual(
        main.map((text) => text.replace('main', 'auto')),
      );
      expect(left(undone, area)).toEqual(main);
      // The default mode keeps both: the priority of the line decides.
      expect(left(line, area)).toEqual(
        styleResolution === 'property-specificity'
          ? [...main, 'grid-row-start:2']
          : main,
      );
      expect(left(area, line)).toEqual(
        [
          ...main.filter((text) => !text.startsWith('grid-row-start')),
          'grid-row-start:2',
        ].sort(),
      );
    },
  );

  test('resources lower alike, and `none` undoes them under a condition', () => {
    const style = {
      gridTemplateColumns: { base: ref('shell'), wide: ref('none') },
      gridTemplateAreas: ref('page'),
      gridAutoRows: ref('rows'),
      gridAutoFlow: 'row dense',
    };
    expect(ds.create({ n: style })).toEqual(system.create({ n: style }));
    expect(
      left(
        { _wide: { gridTemplateColumns: ref('shell') } },
        {
          _wide: { gridTemplateColumns: ref('none') },
        },
      ),
    ).toEqual(['grid-template-columns:none']);
  });
});

// ---------------------------------------------------------------------------

describe('generated vocabulary', () => {
  test('a definition without grid vocabulary publishes none of it', () => {
    const plain = compiler.buildDesignSystem({
      ...definition,
      resources: undefined,
      propertyDomains: undefined,
    });
    const text =
      compiler.generateDesignSystemModule({ designSystem: plain }) +
      compiler.generateDesignSystemDeclarations(plain.snapshot);
    expect(text).not.toMatch(
      /gridAuto|gridTemplate(?!Columns)|grid(?:Row|Column)(?!Gap)|gridArea|tracks/i,
    );
    expect(text).toContain('gridTemplateColumns');
  });

  test('the manifest names the kinds and their properties, not the values', () => {
    expect(system.manifest.resources.shell).toEqual({
      kind: 'tracks',
      properties: ['gridTemplateRows', 'gridTemplateColumns'],
    });
    expect(system.manifest.resources.page).toEqual({
      kind: 'areas',
      properties: ['gridTemplateAreas'],
    });
    expect(system.manifest.properties.byProperty.gridColumn.values).toEqual([
      '1 / -1',
      'span 2',
      'main',
      'auto',
    ]);
    expect(JSON.stringify(system.manifest)).not.toContain('232px');
  });

  test('the types admit references and approved placements only', () => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-grid-types-'));
    try {
      fs.symlinkSync(
        path.resolve(__dirname, '../../../../node_modules'),
        path.join(fixture, 'node_modules'),
        'dir',
      );
      fs.writeFileSync(
        path.join(fixture, 'design.d.ts'),
        compiler.generateDesignSystemDeclarations(system.snapshot),
      );
      const refused = (style) =>
        `// @ts-expect-error\ncreate({ n: { ${style} } });`;
      const source = path.join(fixture, 'page.ts');
      fs.writeFileSync(
        source,
        [
          "import { create } from './design';",
          "import type { ResourceDefinition } from '@pandamstyle/compiler';",
          "import { token } from '@pandamstyle/compiler/config';",
          // What an author writes in the definition has a type too.
          "export const written: ResourceDefinition[] = [{ kind: 'tracks', value: ['232px', { min: 0, max: '1fr' }] }, { kind: 'tracks', value: [{ names: ['a'] }, { repeat: 'auto-fill', tracks: [{ min: token('sizes.card'), max: '1fr' }] }, { fitContent: '20%' }] }, { kind: 'tracks', value: [{ subgrid: [['a'], []] }] }, { kind: 'tracks', value: ['none'] }, { kind: 'autoTracks', value: ['auto'] }, { kind: 'areas', value: [['nav', '.'], ['nav', 'main']] }];",
          '// @ts-expect-error a free string is no track list',
          "export const free: ResourceDefinition = { kind: 'tracks', value: '232px 1fr' };",
          '// @ts-expect-error CSS takes no repeat in an automatic track',
          "export const nested: ResourceDefinition = { kind: 'autoTracks', value: [{ repeat: 2, tracks: ['1px'] }] };",
          "create({ n: { gridTemplateColumns: ['$resource', 'shell'], gridTemplateRows: ['$resource', 'cards'], gridTemplateAreas: ['$resource', 'page'], gridAutoRows: ['$resource', 'rows'] } });",
          "create({ n: { gridTemplateColumns: { base: ['$resource', 'none'], wide: ['$resource', 'shell'] } } });",
          "create({ n: { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gridColumn: '1 / -1', gridRowStart: 2, gridAutoFlow: 'dense' } });",
          refused("gridTemplateColumns: ['$resource', 'page']"),
          refused("gridAutoRows: ['$resource', 'shell']"),
          refused("gridTemplateColumns: ['$resource', 'secret']"),
          refused("gridTemplateColumns: ['232px']"),
          refused("gridTemplateColumns: '232px minmax(0, 1fr)'"),
          refused("gridColumn: 'span 3'"),
          refused('gridRowStart: 3'),
          refused("gridRowEnd: 'auto'"),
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
          source,
        ],
        { encoding: 'utf8' },
      );
      expect({ status: result.status, output: result.stdout }).toEqual({
        status: 0,
        output: '',
      });
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------

describe('targets', () => {
  const { targets } = compiler;
  const errors = (query, style) => {
    const { record } = targets.resolveTargets(
      query == null
        ? null
        : { profiles: ['project:old'], define: { old: { query } } },
    );
    const { injected } = system.create({ n: style });
    return targets
      .evaluateTargets({
        resolution: record,
        sources: targets.pageTargetSources('page.js', Object.entries(injected)),
        conditions: [],
      })
      .errors.map((error) => [error.code, error.context.feature]);
  };

  test('every form is proven on the default targets', () => {
    const publicOf = (kind) =>
      Object.keys(system.manifest.resources).filter(
        (name) => system.manifest.resources[name].kind === kind,
      );
    for (const [property, names] of [
      ['gridTemplateColumns', publicOf('tracks')],
      ['gridTemplateRows', publicOf('tracks')],
      ['gridAutoRows', publicOf('autoTracks')],
      ['gridAutoColumns', publicOf('autoTracks')],
      ['gridTemplateAreas', publicOf('areas')],
    ]) {
      for (const name of names) {
        expect([
          property,
          name,
          errors(null, { [property]: ref(name) }),
        ]).toEqual([property, name, []]);
      }
    }
    for (const [property, { values }] of Object.entries(
      definition.propertyDomains,
    )) {
      for (const value of values) {
        expect([property, value, errors(null, { [property]: value })]).toEqual([
          property,
          value,
          [],
        ]);
      }
    }
  });

  test.each(['gridTemplateColumns', 'gridTemplateRows'])(
    '%s: subgrid is refused where a target lacks it',
    (property) => {
      const name = property.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
      const missing = [
        ['PMS_TARGET_CAPABILITY_INCOMPATIBLE', `value:${name}/subgrid`],
      ];
      expect(errors('chrome 116', { [property]: ref('sub') })).toEqual(missing);
      expect(errors('safari 15.4', { [property]: ref('sub') })).toEqual(
        missing,
      );
      expect(errors('chrome 117', { [property]: ref('sub') })).toEqual([]);
      expect(errors('chrome 116', { [property]: ref('cards') })).toEqual([]);
    },
  );
});

// ---------------------------------------------------------------------------

describe('Project Service', () => {
  const page = (style) =>
    [
      "import { create, props } from '../generated/design.pandamstyle';",
      'const s = create({ n: {',
      `  ${style},`,
      '} });',
      'export const page = props(s.n);',
    ].join('\n');

  test('a refusal in a page is located at the value', () => {
    const project = openProject('valid');
    const filename = project.src('src', 'grid.js');
    fs.writeFileSync(
      filename,
      page("gridTemplateColumns: ['$resource', 'absent']"),
    );
    const found = refusals(() =>
      project.full({
        definition: {
          ...project.reloadDefinition(),
          resources: { shell: definition.resources.shell },
        },
      }),
    );
    expect(
      found.map((d) => [d.code, d.location.line, d.location.column]),
    ).toEqual([['PMS_MISSING_RESOURCE', 3, 38]]);
  });

  test('an edit of a track, its token or its theme matches a fresh build', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-grid-session-'));
    const own = (card, side) => ({
      ...definition,
      tokens: { ...definition.tokens, sizes: { card: { value: card } } },
      themes: { wide: definition.themes.wide },
      resources: {
        ...definition.resources,
        shell: { kind: 'tracks', value: [side, fluid] },
      },
    });
    const open = (name, own) => {
      const dir = path.join(root, name);
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
      fs.writeFileSync(
        path.join(dir, 'src', 'page.js'),
        page(
          "gridTemplateColumns: ['$resource', 'shellAlias'], gridTemplateRows: ['$resource', 'cards'], gridArea: 'main'",
        ),
      );
      const session = compiler.createProjectSession({
        rootDir: dir,
        definition: own,
        roots: [path.join(dir, 'src')],
        outDir: path.join(dir, 'generated'),
        designSystemFile: 'design.pandamstyle.js',
      });
      return { dir, session };
    };
    const output = (dir) =>
      ['styles.css', 'design.pandamstyle.js', 'design.pandamstyle.d.ts'].map(
        (file) => fs.readFileSync(path.join(dir, 'generated', file), 'utf8'),
      );
    async function build(session, revision) {
      const validation = await session.validate(revision);
      expect(validation.diagnostics ?? []).toEqual([]);
      await session.compile(revision);
    }
    async function fresh(name, own) {
      const { dir, session } = open(name, own);
      try {
        await build(session, (await session.initialize()).revision);
        return output(dir);
      } finally {
        await session.close();
      }
    }
    const { dir, session } = open('edited', own('10rem', '232px'));
    try {
      let { revision } = await session.initialize();
      await build(session, revision);
      for (const [name, next, text] of [
        ['track', own('10rem', '200px'), '200px minmax(0,1fr)'],
        ['token', own('11rem', '200px'), '11rem'],
      ]) {
        ({ revision } = await session.applyChanges({
          baseRevision: revision,
          mode: 'verified-explicit',
          changed: [],
          added: [],
          removed: [],
          renamed: [],
          definition: next,
        }));
        await build(session, revision);
        expect(output(dir)).toEqual(await fresh(name, next));
        expect(output(dir)[0]).toContain(text);
      }
      expect(output(dir)[0]).not.toContain('232px');
    } finally {
      await session.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60000);
});
