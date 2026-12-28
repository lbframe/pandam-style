/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadCompiler, openProject } = require('./session-helpers');

const compiler = loadCompiler();
const token = compiler.token;
const tokens = {
  sizes: {
    dot: { value: '6px' },
    icon: { value: '12px' },
    largeIcon: { value: '18px' },
    qr: { value: '220px' },
    measure: { value: '46ch' },
    longMeasure: { value: '62ch' },
    panel: { value: '420px' },
    responsive: {
      value: 'clamp(12rem, min(80dvw, 100cqi), calc(420px + 1em))',
    },
    alias: { ref: 'sizes.qr' },
    private: { value: '8px', visibility: 'private' },
  },
  opacities: { muted: { value: '60%' } },
  zIndices: { modal: { value: 10 } },
  borderWidths: { strong: { value: '2px' } },
  ratios: { video: { value: '16 / 9' } },
  transforms: { rise: { value: 'translateY(2px) scale(0.9)' } },
  filters: { soften: { value: 'blur(2px) grayscale(0.2)' } },
  colors: {
    canvas: { value: 'Canvas' },
    current: { value: 'currentColor' },
    clear: { value: 'transparent' },
  },
};
const definition = {
  systemId: 'ce031-scalar',
  tokens,
  conditions: { hover: ':hover' },
};
const system = compiler.buildDesignSystem(definition);

function styles(namespaces, ds = system) {
  return compiler.compileStyles({
    registry: ds.registry,
    varsByToken: ds.varsByToken,
    namespaces,
  });
}

function refusals(run) {
  try {
    run();
  } catch (error) {
    if (Array.isArray(error.diagnostics)) return error.diagnostics;
    throw error;
  }
  throw new Error('Expected a policy refusal');
}

test('default opacity retains structural literal repairs alongside typed tokens', () => {
  const [outsideGrid, nested] = refusals(() =>
    styles({ root: { opacity: 0.33 }, state: { _hover: { opacity: 0.61 } } }),
  );
  for (const diagnostic of [outsideGrid, nested]) {
    expect(diagnostic).toMatchObject({
      code: 'PMS_FORBIDDEN_VALUE',
      rule: 'structural-domain',
      context: {
        reason: 'not-in-domain',
        admitted: expect.arrayContaining([0, 0.35, 0.6, 1]),
      },
    });
  }
  const custom = compiler.buildDesignSystem({
    ...definition,
    propertyDomains: { opacity: { values: [0, 1], tokens: ['opacities'] } },
  });
  expect(
    refusals(() => styles({ root: { opacity: 0.33 } }, custom))[0],
  ).toMatchObject({ rule: 'property-domain', context: { admitted: [0, 1] } });
  expect(
    Object.values(
      styles({ root: { opacity: token('opacities.muted') } }).injected,
    )[0].ltr,
  ).toContain(system.varsByToken['opacities.muted']);
});

test.each([
  ['width', 'dot'],
  ['height', 'icon'],
  ['minWidth', 'largeIcon'],
  ['minHeight', 'qr'],
  ['maxWidth', 'measure'],
  ['maxHeight', 'longMeasure'],
  ['inlineSize', 'panel'],
  ['blockSize', 'dot'],
  ['minInlineSize', 'icon'],
  ['minBlockSize', 'largeIcon'],
  ['maxInlineSize', 'qr'],
  ['maxBlockSize', 'measure'],
  ['flexBasis', 'panel'],
])('%s uses sizes.%s in direct and named states', (property, id) => {
  const { injected } = styles({
    n: {
      [property]: { base: token(`sizes.${id}`), hover: token('sizes.alias') },
    },
  });
  const name = property.replace(
    /[A-Z]/g,
    (letter) => `-${letter.toLowerCase()}`,
  );
  const css = compiler.renderCss(injected);
  expect(css).toContain(`{${name}:${system.varsByToken[`sizes.${id}`]}}`);
  expect(css).toContain(`:hover{${name}:${system.varsByToken['sizes.alias']}}`);
  expect(
    system.snapshot.tooling.manifest.properties.byProperty[property].tokens,
  ).toContain('sizes');
});

test.each([
  ['opacity', 'opacities.muted'],
  ['zIndex', 'zIndices.modal'],
  ['borderWidth', 'borderWidths.strong'],
  ['borderBlockEndWidth', 'borderWidths.strong'],
  ['outlineWidth', 'borderWidths.strong'],
  ['aspectRatio', 'ratios.video'],
  ['transform', 'transforms.rise'],
  ['filter', 'filters.soften'],
])('%s emits the approved typed reference in a state', (property, id) => {
  const { injected } = styles({ n: { _hover: { [property]: token(id) } } });
  const name = property.replace(
    /[A-Z]/g,
    (letter) => `-${letter.toLowerCase()}`,
  );
  expect(compiler.renderCss(injected)).toContain(
    `:hover{${name}:${system.varsByToken[id]}}`,
  );
});

test.each([
  ['sizes', 'width', 'calc(1s + 1px)', 'unit-not-applicable'],
  ['sizes', 'width', 'calc(3px+ 2px)', 'grammar'],
  ['sizes', 'width', 'calc(1px - 2px)', 'out-of-bounds'],
  ['sizes', 'width', 'calc(10px / 0)', 'grammar'],
  ['sizes', 'width', 'min(10px, clamp(10px, 30vw))', 'grammar'],
  ['sizes', 'width', 'repeat(2, 1fr)', 'grammar'],
  ['sizes', 'width', '3', 'number-not-length'],
  ['opacities', 'opacity', '130%', 'out-of-bounds'],
  ['opacities', 'opacity', '0.5px', 'unit-not-applicable'],
  ['zIndices', 'zIndex', '1.5', 'non-integer'],
  ['zIndices', 'zIndex', '1.0', 'non-integer'],
  ['zIndices', 'zIndex', '1e1', 'non-integer'],
  ['borderWidths', 'borderTopWidth', '3%', 'unit-not-applicable'],
  ['ratios', 'aspectRatio', '16 / 0', 'out-of-bounds'],
  ['transforms', 'transform', 'translate(1s)', 'unit-not-applicable'],
  ['filters', 'filter', 'blur(-1px)', 'out-of-bounds'],
])(
  '%s rejects %s = %s under its resolved theme',
  (category, property, value, cause) => {
    const id = Object.keys(tokens[category])[0];
    const ds = compiler.buildDesignSystem({
      ...definition,
      themes: { dark: { tokens: { [category]: { [id]: { value } } } } },
    });
    const errors = refusals(() =>
      styles({ n: { _hover: { [property]: token(`${category}.${id}`) } } }, ds),
    );
    expect(errors).toEqual([
      expect.objectContaining({
        code: 'PMS_FORBIDDEN_VALUE',
        rule: 'category-strict',
        context: expect.objectContaining({
          theme: 'dark',
          cause,
          conditionPath: ['hover'],
        }),
      }),
    ]);
  },
);

test('typed grammar facts are category-scoped, references stay private, and composites use the longhand verdict', () => {
  const ds = compiler.buildDesignSystem({
    ...definition,
    tokens: {
      ...tokens,
      borderWidths: {
        ...tokens.borderWidths,
        invalid: { value: 'calc(2px + 1px)' },
      },
      sizes: { ...tokens.sizes, same: { value: 'calc(2px + 1px)' } },
    },
  });
  const errors = refusals(() =>
    styles(
      {
        n: {
          width: token('sizes.private'),
          opacity: token('sizes.icon'),
          height: token('sizes.same'),
          border: [{ borderWidth: token('borderWidths.invalid') }],
        },
      },
      ds,
    ),
  );
  expect(errors.map(({ code }) => code)).toEqual([
    'PMS_UNKNOWN_TOKEN',
    'PMS_INVALID_TOKEN_CATEGORY',
    ...Array(4).fill('PMS_FORBIDDEN_VALUE'),
  ]);
  expect(errors.slice(2, 6).map(({ context }) => context.property)).toEqual([
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
  ]);
  const { injected } = styles({
    n: {
      flex: [1, 1, token('sizes.qr')],
      border: [{ borderWidth: token('borderWidths.strong') }],
    },
  });
  expect(compiler.renderCss(injected)).toContain(
    `flex-basis:${system.varsByToken['sizes.qr']}`,
  );
  expect(compiler.renderCss(injected)).toContain(
    `border-top-width:${system.varsByToken['borderWidths.strong']}`,
  );
});

test('authored recipes, generated unions and target facts share the typed definition', () => {
  const project = openProject('valid');
  const existing = project.reloadDefinition();
  const merged = {
    ...existing,
    tokens: {
      ...existing.tokens,
      ...tokens,
      colors: { ...existing.tokens.colors, ...tokens.colors },
    },
    recipes: {
      ...existing.recipes,
      typed: {
        visibility: 'public',
        base: {
          width: token('sizes.qr'),
          maxInlineSize: token('sizes.responsive'),
          opacity: token('opacities.muted'),
          zIndex: token('zIndices.modal'),
          color: token('colors.canvas'),
        },
      },
    },
  };
  fs.writeFileSync(
    project.src('src', 'scalar-tokens.js'),
    [
      "import { create, token, props, recipes } from '../generated/design.pandamstyle';",
      "const s = create({ n: { width: token('sizes.dot'), _hover: { width: token('sizes.panel') } } });",
      'export const page = props(recipes.typed(), s.n);',
    ].join('\n'),
  );
  project.full({ definition: merged });
  const manifest = JSON.parse(
    fs.readFileSync(path.join(project.outDir, 'manifest.json'), 'utf8'),
  );
  expect(manifest.targetRequirements.features).toEqual(
    expect.arrayContaining([
      'property:max-inline-size',
      'property:z-index',
      'property:opacity',
      'unit:dvw',
      'unit:cqi',
    ]),
  );
  const scope = path.join(
    path.dirname(project.project),
    'node_modules',
    '@pandamstyle',
  );
  fs.symlinkSync(
    path.resolve(__dirname, '../../../core'),
    path.join(scope, 'core'),
    'dir',
  );
  const fixture = project.src('scalar-tokens.ts');
  fs.writeFileSync(
    fixture,
    [
      "import { type PmsStyleRule, token } from './generated/design.pandamstyle';",
      "const valid: PmsStyleRule = { width: token('sizes.qr'), minBlockSize: token('sizes.longMeasure'), opacity: token('opacities.muted') };",
      '// @ts-expect-error a raw, unapproved percentage',
      "const raw: PmsStyleRule = { maxBlockSize: '65%' };",
      '// @ts-expect-error category cannot cross bindings',
      "const wrong: PmsStyleRule = { width: token('opacities.muted') };",
      '// @ts-expect-error consumer token is private',
      "const hidden = token('sizes.private');",
    ].join('\n'),
  );
  const tsc = spawnSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'nodenext',
      fixture,
    ],
    { encoding: 'utf8' },
  );
  expect({
    status: tsc.status,
    stdout: tsc.stdout,
    stderr: tsc.stderr,
  }).toEqual({ status: 0, stdout: '', stderr: '' });
});

test('invalid typed references use the recipe and pattern policy diagnostics', () => {
  const invalid = {
    ...tokens,
    sizes: { ...tokens.sizes, bad: { value: 'calc(1px + 1s)' } },
  };
  const recipe = refusals(() =>
    compiler.buildDesignSystem({
      ...definition,
      tokens: invalid,
      recipes: { card: { base: { width: token('sizes.bad') } } },
    }),
  );
  expect(recipe[0]).toMatchObject({
    code: 'PMS_FORBIDDEN_VALUE',
    rule: 'definition.recipes.css.category-strict',
  });

  const p = openProject('valid');
  const existing = p.reloadDefinition();
  fs.writeFileSync(
    p.src('src', 'scalar-pattern.js'),
    [
      "import { patterns, token } from '../generated/design.pandamstyle';",
      "export const s = patterns.stack({ gap: token('sizes.dot') });",
    ].join('\n'),
  );
  const pattern = refusals(() =>
    p.full({
      definition: {
        ...existing,
        tokens: { ...existing.tokens, sizes: tokens.sizes },
      },
    }),
  );
  expect(pattern[0]).toMatchObject({ code: 'PMS_INVALID_TOKEN_CATEGORY' });
});

test('typed aliases keep variable identities and get a new use verdict after resolution changes', () => {
  const ds = compiler.buildDesignSystem({
    ...definition,
    tokens: {
      ...tokens,
      sizes: { ...tokens.sizes, qr: { value: 'calc(220ms + 3px)' } },
    },
  });
  expect(ds.varsByToken['sizes.qr']).toBe(system.varsByToken['sizes.qr']);
  expect(ds.varsByToken['sizes.alias']).toBe(system.varsByToken['sizes.alias']);
  expect(
    refusals(() => styles({ n: { width: token('sizes.alias') } }, ds))[0],
  ).toMatchObject({
    code: 'PMS_FORBIDDEN_VALUE',
    context: { cause: 'unit-not-applicable', tokenId: 'sizes.alias' },
  });
});

test('size keywords are still accepted only where they fit the property', () => {
  const ds = compiler.buildDesignSystem({
    ...definition,
    tokens: {
      ...tokens,
      sizes: {
        length: { value: 'min-content' },
        unlimited: { value: 'none' },
        automatic: { value: 'auto' },
      },
    },
  });
  const valid = styles(
    {
      n: {
        width: token('sizes.length'),
        maxWidth: token('sizes.unlimited'),
        flexBasis: token('sizes.automatic'),
      },
    },
    ds,
  );
  expect(Object.keys(valid.injected)).toHaveLength(3);
  const errors = refusals(() =>
    styles(
      {
        n: {
          width: token('sizes.unlimited'),
          maxWidth: token('sizes.automatic'),
        },
      },
      ds,
    ),
  );
  expect(errors.map(({ context }) => context.cause)).toEqual([
    'grammar',
    'grammar',
  ]);
});
