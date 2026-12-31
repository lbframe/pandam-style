/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { loadCompiler, openProject } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const definition = {
  systemId: 'ce023',
  tokens: {
    spacing: {
      a: { value: '4px', visibility: 'public' },
      b: { value: '8px', visibility: 'public' },
    },
    colors: {
      accent: { value: '#123456', visibility: 'public' },
      private: { value: '#000', visibility: 'private' },
    },
    radii: { standard: { value: '4px', visibility: 'public' } },
  },
  conditions: { hover: ':hover', wide: '@media (min-width: 700px)' },
  propertyDomains: {
    fontSize: { values: ['small'] },
    fontFamily: { values: ['serif'] },
  },
};
const system = compiler.buildDesignSystem(definition);
const token = compiler.token;
const a = token('spacing.a');
const b = token('spacing.b');

function compile(styles, options, design = system) {
  return compiler.compileStyles({
    registry: design.registry,
    varsByToken: design.varsByToken,
    namespaces: styles,
    options,
  });
}

function declarations(style) {
  const { injected } = compile({ n: style });
  return Object.values(injected).flatMap(({ ltr }) =>
    ltr.slice(ltr.indexOf('{') + 1, -1).split(';'),
  );
}

const ref = (compiled) =>
  JSON.parse(JSON.stringify(toStyleRef(compiled, 'ce023')));

function diagnostics(run) {
  try {
    run();
  } catch (error) {
    if (Array.isArray(error.diagnostics)) return error.diagnostics;
    throw error;
  }
  throw new Error('Expected the compiler to refuse this input.');
}

test.each([
  ['flex', 'none', ['flex-grow:0', 'flex-shrink:0', 'flex-basis:auto']],
  ['flex', [1, 1, '0%'], ['flex-grow:1', 'flex-shrink:1', 'flex-basis:0%']],
  [
    'margin',
    [a, b, a],
    [
      'margin-top:VAR_A',
      'margin-right:VAR_B',
      'margin-bottom:VAR_A',
      'margin-left:VAR_B',
    ],
  ],
  [
    'paddingBlock',
    [b, a],
    ['padding-block-start:VAR_B', 'padding-block-end:VAR_A'],
  ],
  ['insetInline', [a], ['inset-inline-start:VAR_A', 'inset-inline-end:VAR_A']],
  ['gap', [a, b], ['row-gap:VAR_A', 'column-gap:VAR_B']],
])('%s normalizes %j in canonical component order', (key, value, expected) => {
  expect(declarations({ [key]: value })).toEqual(
    expected.map((part) =>
      part
        .replace('VAR_A', system.varsByToken['spacing.a'])
        .replace('VAR_B', system.varsByToken['spacing.b']),
    ),
  );
});

test.each([
  [
    'border',
    [{ borderStyle: 'solid' }],
    [
      'border-image-source:initial',
      'border-left-style:solid',
      'border-top-color:initial',
    ],
    ['border-top-left-radius:initial'],
  ],
  [
    'borderInlineStart',
    [{ borderStyle: 'solid' }],
    ['border-inline-start-width:initial', 'border-inline-start-style:solid'],
    ['border-image-source:initial', 'border-left-style:solid'],
  ],
  [
    'background',
    [{ backgroundColor: token('colors.accent') }],
    [
      'background-image:initial',
      'background-position-y:initial',
      'background-size:initial',
    ],
    ['background-blend-mode:initial'],
  ],
  [
    'font',
    [{ fontSize: 'small', fontFamily: 'serif' }],
    [
      'font-family:serif',
      'font-size:small',
      'font-kerning:initial',
      'font-variation-settings:initial',
    ],
    ['font-palette:initial'],
  ],
  [
    'animation',
    'none',
    [
      'animation-name:initial',
      'animation-duration:initial',
      'animation-range-start:initial',
      'animation-timeline:initial',
    ],
    ['transition-property:initial'],
  ],
  [
    'transition',
    'none',
    [
      'transition-property:none',
      'transition-duration:initial',
      'transition-behavior:initial',
    ],
    ['animation-name:initial'],
  ],
])('%s resets its constituents', (key, value, positive, negative) => {
  const emitted = declarations({ [key]: value });
  expect(emitted).toEqual(expect.arrayContaining(positive));
  for (const part of negative) expect(emitted).not.toContain(part);
  expect(new Set(emitted).size).toBe(emitted.length);
});

test('native and normalized references replace by shorthand slot, with explicit longhands at their existing priorities', () => {
  const { compiled, injected } = compile({
    group: { flex: [1, 1, '0%'] },
    native: { flex: 2 },
    leaf: { flexGrow: 3 },
  });
  const [group, native, leaf] = ['group', 'native', 'leaf'].map((key) =>
    ref(compiled[key]),
  );
  expect(group.entries[0][0]).toBe(native.entries[0][0]);
  expect(props(group, native)).toEqual(props(native));
  expect(props(native, group)).toEqual(props(group));
  expect(props(group, leaf).className.split(' ')).toHaveLength(2);
  expect(props(leaf, group).className.split(' ')).toHaveLength(2);
  expect(injected[group.entries[0][1]].priority).toBe(2000);
  expect(injected[native.entries[0][1]].priority).toBe(2000);
  expect(injected[leaf.entries[0][1]].priority).toBe(3000);
});

test('native logical and physical sides keep distinct conflict slots in either order', () => {
  const { compiled, injected } = compile({
    native: { insetBlockStart: a, paddingBlockStart: a, marginBlockStart: a },
    physical: { top: b, paddingTop: b, marginTop: b },
  });
  const css = compiler.renderCss(injected);
  for (const [logical, physical] of [
    ['inset-block-start', 'top'],
    ['padding-block-start', 'padding-top'],
    ['margin-block-start', 'margin-top'],
  ]) {
    expect(css.indexOf(`{${logical}:`)).toBeGreaterThan(-1);
    expect(css.indexOf(`{${physical}:`)).toBeGreaterThan(
      css.indexOf(`{${logical}:`),
    );
  }
  for (const order of [
    Object.values(compiled),
    Object.values(compiled).reverse(),
  ]) {
    expect(props(...order.map(ref)).className.split(' ')).toHaveLength(6);
  }
});

test('block border bundles and explicit side properties keep their specificity order', () => {
  const { injected } = compile({
    n: {
      borderBlockColor: token('colors.accent'),
      borderBlockStartColor: token('colors.accent'),
      borderTopColor: token('colors.accent'),
    },
  });
  expect(Object.values(injected).map(({ priority }) => priority)).toEqual([
    3000, 3001, 4000,
  ]);
});

test('native application-order keeps both shorthand removals and original priorities', () => {
  const { compiled, injected } = compile(
    {
      left: { marginLeft: a },
      both: { margin: b, marginTop: a },
      block: { marginBlock: b },
      top: { marginTop: a },
    },
    { styleResolution: 'application-order' },
  );
  expect(system.props(compiled.left, compiled.both)).toEqual(
    system.props(compiled.both),
  );
  const top = system.props(compiled.top).className;
  expect(
    system.props(compiled.both, compiled.block).className.split(' '),
  ).not.toContain(top);
  expect(
    system
      .props(compiled.both)
      .className.split(' ')
      .map((name) => injected[name].priority),
  ).toEqual([1000, 4000]);
});

test('native legacy margin still shares its inline start slot', () => {
  const { compiled } = compile(
    {
      all: { margin: a },
      side: { marginInlineStart: b },
      both: { margin: a, marginInlineStart: b },
    },
    { styleResolution: 'legacy-expand-shorthands' },
  );
  const selected = system.props(compiled.all, compiled.side);
  expect(selected).toEqual(system.props(compiled.both));
  expect(selected.className.split(' ')).toContain(
    system.props(compiled.side).className,
  );
  expect(selected.className.split(' ')).toHaveLength(4);
});

describe.each(['application-order', 'legacy-expand-shorthands'])(
  '%s refuses composites before lowering',
  (styleResolution) => {
    const options = { styleResolution };
    const refusal = {
      code: 'PMS_UNSUPPORTED_PROPERTY_FORM',
      rule: 'supported-properties.composite-mode',
      context: expect.objectContaining({ styleResolution }),
    };
    test.each([
      ['margin', [a]],
      ['paddingInline', [b]],
      ['insetBlock', [a]],
      ['borderWidth', ['1px']],
      ['borderRadius', ['0']],
      ['border', [{}]],
      ['gap', [a, b]],
      ['flex', [1, 1, '0%']],
      ['flex', 'none'],
      ['background', [{}]],
      ['font', [{ fontSize: 'small', fontFamily: 'serif' }]],
      ['animation', [{}]],
      ['animation', 'none'],
      ['transition', [{}]],
      ['transition', 'none'],
    ])('%s gives one actionable diagnostic', (property, value) => {
      const errors = diagnostics(() =>
        compile({ n: { [property]: value } }, options),
      );
      expect(errors).toEqual([expect.objectContaining(refusal)]);
      expect(errors[0].message).toContain(styleResolution);
      expect(errors[0].message).toContain('property-specificity');
      expect(errors[0].message).toContain('longhands');
    });
    test('the three block starts follow the writing mode', () => {
      const { injected } = compile(
        {
          n: { insetBlockStart: a, paddingBlockStart: a, marginBlockStart: a },
        },
        options,
      );
      const css = compiler.renderCss(injected);
      for (const property of ['inset', 'padding', 'margin'])
        expect(css).toContain(property + '-block-start:');
    });
    test('native token shorthands and numeric flex remain available', () => {
      const { compiled } = compile(
        { n: { flex: 1, margin: a, padding: b, gap: a } },
        options,
      );
      expect(system.props(compiled.n).className).toBeTruthy();
    });
    test('system declarations use the same check', () => {
      expect(
        diagnostics(() =>
          compiler.compileStyles({
            registry: system.registry,
            varsByToken: system.varsByToken,
            role: 'system',
            namespaces: { n: { _hover: { margin: [a] } } },
            options,
          }),
        ),
      ).toEqual([expect.objectContaining(refusal)]);
    });
    test.each([
      ['base', { base: { margin: [a] } }],
      [
        'variants',
        { variants: { tone: { loud: { _hover: { margin: [a] } } } } },
      ],
      [
        'compoundVariants',
        {
          variants: { tone: { loud: {} } },
          compoundVariants: [{ tone: 'loud', css: { margin: [a] } }],
        },
      ],
    ])('refuses recipe %s at the definition site', (field, recipe) => {
      const errors = diagnostics(() =>
        compiler.buildDesignSystem(
          { ...definition, recipes: { demo: recipe } },
          options,
        ),
      );
      expect(errors).toEqual([
        expect.objectContaining({
          ...refusal,
          rule: 'definition.recipes.css.' + refusal.rule,
          context: expect.objectContaining({
            property: 'margin',
            field: field === 'compoundVariants' ? 'css' : field,
            styleResolution,
          }),
        }),
      ]);
      expect(errors[0].message).toContain(styleResolution);
      expect(errors[0].message).toContain('property-specificity');
      if (field === 'compoundVariants')
        expect(errors[0].context.compoundIndex).toBe(0);
    });
    test('locates declarations, states, responsive values and pattern parameters', () => {
      const project = openProject('valid');
      const filename = project.src('src', 'mode.js');
      const lines = [
        "import { create, patterns } from '../generated/design.pandamstyle';",
        'export const s = create({ n: {',
        "  flex: [1,1,'0%'],",
        '  _hover: { background: [{}] },',
        "  gap: { hover: ['0'] },",
        '} });',
        "export const p = patterns.stack({ gap: ['0'] });",
        "export const q = patterns.box({ padding: { hover: { wide: ['0'] } } });",
      ];
      fs.writeFileSync(filename, lines.join('\n'));
      const errors = diagnostics(() =>
        project.full({ engineOptions: options }),
      ).filter((d) => d.location?.file === filename);
      expect(errors).toHaveLength(5);
      for (const [index, line] of [3, 4, 5, 7, 8].entries()) {
        expect(errors[index]).toMatchObject({
          ...refusal,
          location: { line, column: lines[line - 1].indexOf('[') + 1 },
        });
      }
    });
  },
);

test.each(compiler.targets.BUILTIN_PROFILE_REFS)(
  '%s treats generated resets as nonrequired and still checks authored declarations',
  (profile) => {
    const { targets } = compiler;
    const { record: resolution } = targets.resolveTargets({
      profiles: [profile],
    });
    const additional = Object.fromEntries(
      [
        ...[
          'Top',
          'Right',
          'Bottom',
          'Left',
          'Block',
          'Inline',
          'BlockStart',
          'BlockEnd',
          'InlineStart',
          'InlineEnd',
        ].map((side) => [`border${side}`, [{ borderStyle: 'solid' }]]),
        ...['borderWidth', 'borderBlockWidth', 'borderInlineWidth'].map(
          (key) => [key, ['1px']],
        ),
        ...['borderStyle', 'borderBlockStyle', 'borderInlineStyle'].map(
          (key) => [key, ['solid']],
        ),
        ...['borderColor', 'borderBlockColor', 'borderInlineColor'].map(
          (key) => [key, [token('colors.accent')]],
        ),
        ...['margin', 'padding', 'inset'].flatMap((key) =>
          ['', 'Block', 'Inline'].map((axis) => [key + axis, [a]]),
        ),
        ['gap', [a]],
        ['borderRadius', [token('radii.standard')]],
      ].map(([key, value]) => [key, { [key]: value }]),
    );
    const { injected } = compile({
      n: {
        border: [{ borderStyle: 'solid' }],
        font: [{ fontSize: 'small', fontFamily: 'serif' }],
        animation: 'none',
        transition: 'none',
        background: [{ backgroundColor: token('colors.accent') }],
        flex: 'none',
      },
      ...additional,
    });
    const sources = Object.values(injected).map(({ ltr, generatedResets }) => ({
      owner: { role: 'page', file: 'page.js' },
      css: ltr,
      generatedResets,
    }));
    const result = targets.evaluateTargets({ resolution, sources });
    expect(result.errors).toEqual([]);
    for (const feature of [
      'property:border-image-source',
      'property:font-language-override',
      'property:animation-timeline',
      'property:transition-behavior',
      'property:background-image',
    ]) {
      expect(result.facts.features).toContainEqual(
        expect.objectContaining({
          feature,
          required: false,
          generatedReset: true,
        }),
      );
    }
    const explicit = targets.evaluateTargets({
      resolution,
      sources: [
        ...sources,
        {
          owner: { role: 'page', file: 'explicit.js' },
          css: '.x{transition-behavior:initial}',
        },
      ],
    });
    expect(explicit.facts.features).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          feature: 'property:transition-behavior',
          required: true,
        }),
        expect.objectContaining({
          feature: 'property:transition-behavior',
          required: false,
          generatedReset: true,
        }),
      ]),
    );
  },
);

test('recipe diagnostics retain canonical spelling hints and constituent paths', () => {
  const errors = diagnostics(() =>
    compiler.buildDesignSystem({
      ...definition,
      recipes: {
        demo: { base: { paddingHorizontal: a, flex: [99, 1, '0%'] } },
      },
    }),
  );
  expect(errors.map(({ context }) => context)).toEqual([
    expect.objectContaining({ replacement: 'paddingInline' }),
    expect.objectContaining({
      property: 'flexGrow',
      shorthand: 'flex',
      componentPath: ['0'],
    }),
  ]);
});

// Differential fixture from 5ebb390d. Hash the entire output in source order,
// including null entries, priorities, class paths and both orders of props().
// The longhands that CE-04.1 (#51) made native in the default mode. The pinned
// digests of that mode leave them out, so they hold for `main` before and after.
// The two digests of `application-order` were taken again for #595: a shorthand
// of `margin`, `padding` or a border part also removes its logical longhands. No
// rule changed (`border-order-test.js` has the pairs).
const BLOCK_ENDS = /^(margin|padding|inset)BlockEnd$/;

test.each([
  [
    'property-specificity',
    '0b7bf57d4fb52551ee5a43f304c9d7f226d8076aa7090c87322d64958ac45600',
  ],
  [
    'application-order',
    '5ed6bddda50123e1e4e517a7eb02e8aeb8a196c3d078eebde0e570e8241d364e',
  ],
  [
    'legacy-expand-shorthands',
    'e1a2dcb9dd7673b0d0b73729619b32c9d2184ac9870b9ddcbdc656f2c45211bb',
  ],
])(
  '%s keeps native pairs and sampled triples byte-identical',
  (styleResolution, expected) => {
    const families = [
      'margin marginBlock marginInline marginTop marginRight marginBottom marginLeft marginBlockEnd marginInlineStart marginInlineEnd',
      'padding paddingBlock paddingInline paddingTop paddingRight paddingBottom paddingLeft paddingBlockEnd paddingInlineStart paddingInlineEnd',
      'inset top right bottom left insetBlockEnd insetInlineStart insetInlineEnd',
      'borderRadius borderTopLeftRadius borderTopRightRadius borderBottomRightRadius borderBottomLeftRadius borderStartStartRadius borderStartEndRadius borderEndEndRadius borderEndStartRadius borderWidth borderColor borderBlockColor borderInlineColor borderTopColor borderRightColor borderBottomColor borderLeftColor borderStyle',
      'gap rowGap columnGap',
      'flex flexGrow flexShrink',
      'backgroundColor backgroundClip',
      'fontSize',
      'animationDuration transitionDuration',
    ];
    const options = compiler.normalizeEngineOptions({ styleResolution });
    const digest = createHash('sha256');
    let cases = 0;
    function compare(keys) {
      for (let split = 0; split < keys.length; split++) {
        const parts =
          split === 0 ? [keys] : [keys.slice(0, split), keys.slice(split)];
        if (parts.some((part) => new Set(part).size !== part.length)) continue;
        let index = 0;
        const ns = Object.fromEntries(
          parts.map((part, n) => [
            n,
            Object.fromEntries(part.map((k) => [k, ++index + 'px'])),
          ]),
        );
        const [compiled, rules, paths] = compiler.lowerAtomicStyles(
          ns,
          options,
        );
        const classes =
          props(...Object.values(compiled).map(ref)).className || '';
        digest.update(JSON.stringify([compiled, rules, paths, classes]));
        cases++;
      }
    }
    const native = styleResolution === 'property-specificity';
    for (const family of families) {
      const keys = family
        .split(' ')
        .filter((key) => !(native && BLOCK_ENDS.test(key)));
      const stride = Math.max(1, Math.floor(keys.length / 5));
      keys.forEach((left, i) =>
        keys.forEach((right, j) => {
          compare([left, right]);
          if ((i * 3 + j) % stride === 0)
            compare([left, right, keys[(i * 7 + j * 3 + 2) % keys.length]]);
        }),
      );
      if (keys[0] === 'margin') {
        compare(['marginLeft', 'margin', 'marginTop']);
        compare(['margin', 'marginTop', 'marginBlock']);
      }
    }
    expect(cases).toBe(native ? 1942 : 1905);
    expect(digest.digest('hex')).toBe(expected);
  },
);

// Native output from #154, excluding the three corrected logical starts.
test.each([
  [{}, '0064d26a607862bdd452d61db3d64cd9a715c938c1b303b7a209297598efa010'],
  [
    { styleResolution: 'application-order' },
    '361fd9d535fc612428fc986c50313b3436530091bcf98541a0996341559ec851',
  ],
  [
    { styleResolution: 'legacy-expand-shorthands' },
    'dc29914ba7f2ed94d15552379632c36f60b9ef7538874026a5288f3364e65af5',
  ],
  [
    {
      styleResolution: 'legacy-expand-shorthands',
      enableLogicalStylesPolyfill: true,
    },
    'd451995831a8a9fbf225a380846207561144d9e93da5a3f5dc6c207be44e1c57',
  ],
])(
  'class, conflict slot, CSS and priority for 204 default values in %j',
  (options, expected) => {
    const values = {
      colors: '#123456',
      spacing: '4px',
      radii: '4px',
      fontFamilies: 'serif',
      fontSizes: '16px',
      fontWeights: '400',
      lineHeights: '1.5',
      letterSpacings: '1px',
      shadows: '0 1px 2px #123456',
      durations: '1s',
      easings: 'ease',
      sizes: '24px',
    };
    const baseline = compiler.buildDesignSystem({
      systemId: 'native-parity',
      tokens: Object.fromEntries(
        Object.entries(values).map(([category, value]) => [
          category,
          { sample: { value, visibility: 'public' } },
        ]),
      ),
    });
    const included = new Set(
      require('../../../../docs/research/core-evolution-registry.v1.json')
        .entries.filter((entry) => entry.alpha1.kind !== 'unsupported')
        .map((entry) => entry.name),
    );
    const corrected = new Set([
      'paddingBlockStart',
      'marginBlockStart',
      'insetBlockStart',
    ]);
    const output = [];
    for (const key of compiler.descriptorKeys()) {
      const row = compiler.descriptorOf(key);
      if (!included.has(row.css) || corrected.has(key) || row.default == null)
        continue;
      if (options.styleResolution == null && BLOCK_ENDS.test(key)) continue;
      for (const value of [
        ...row.default.values,
        ...row.default.tokens
          .filter(
            (category) =>
              category !== 'sizes' && Object.hasOwn(values, category),
          )
          .map((category) => token(`${category}.sample`)),
      ]) {
        if (key === 'transitionProperty' && value === 'none') continue;
        const { compiled, injected } = compile(
          { n: { [key]: value } },
          options,
          baseline,
        );
        output.push([key, compiled.n, injected]);
      }
    }
    expect(output).toHaveLength(options.styleResolution == null ? 201 : 204);
    expect(
      createHash('sha256').update(JSON.stringify(output)).digest('hex'),
    ).toBe(expected);
  },
);

test.each([
  ['flex', '1 1 0%'],
  ['flex', '1 1 0'],
  ['flex', [1, 1, '1 1 0%']],
  ['flex', [1, 1, '0%', 1]],
  ['margin', '4px auto'],
  ['border', '1px solid red'],
])(
  '%s refuses %j: a composite is a record, never a text',
  (property, value) => {
    const errors = diagnostics(() => compile({ n: { [property]: value } }));
    expect(errors.length).toBeGreaterThan(0);
    for (const { code } of errors)
      expect(code).toMatch(/^PMS_(FORBIDDEN_VALUE|UNSUPPORTED_PROPERTY_FORM)$/);
  },
);

test.each([
  ['gridGap', 'gap'],
  ['marginStart', 'marginInlineStart'],
  ['paddingHorizontal', 'paddingInline'],
  ['borderVerticalStyle', 'borderBlockStyle'],
])(
  'the spelling %s is refused with its canonical replacement',
  (alias, replacement) => {
    expect(diagnostics(() => compile({ n: { [alias]: a } }))).toEqual([
      expect.objectContaining({
        rule: 'supported-properties.alias',
        context: expect.objectContaining({ replacement }),
      }),
    ]);
    const entry =
      system.snapshot.tooling.manifest.properties.byProperty[replacement];
    expect(entry.aliases).toContain(alias);
  },
);

test('nested invalid values carry each authored leaf location before any merge', () => {
  const project = openProject('valid');
  const filename = project.src('src', 'composites.js');
  const source = [
    "import { create, token } from '../generated/design.pandamstyle';",
    'export const styles = create({',
    '  n: {',
    '    flex: { hover: [',
    '      999,',
    '      998,',
    "      'raw',",
    '    ] },',
    '    _hover: { flex: 1, background: [{',
    "      backgroundColor: token('colors.white'),",
    '      backgroundClip: 71,',
    '      wrong: 42,',
    '    }] },',
    '  },',
    '});',
  ].join('\n');
  fs.writeFileSync(filename, source);
  const errors = diagnostics(() => project.full()).filter(
    (entry) => entry.location.file === filename,
  );
  expect(
    errors.map(({ location, context }) => [
      location.line,
      context.property,
      context.componentPath,
    ]),
  ).toEqual([
    [5, 'flexGrow', ['0']],
    [6, 'flexShrink', ['1']],
    [7, 'flexBasis', ['2']],
    [12, 'background', ['0', 'wrong']],
    [10, 'backgroundColor', ['0', 'backgroundColor']],
    [11, 'backgroundClip', ['0', 'backgroundClip']],
  ]);
  expect(errors.map(({ location }) => location.column)).toEqual([
    7, 7, 7, 14, 24, 23,
  ]);
});

test('a narrowed side domain applies inside a bundle and a forged value cannot come from a token', () => {
  const narrowed = compiler.buildDesignSystem({
    ...definition,
    propertyDomains: {
      flexGrow: { values: [2] },
      borderTopColor: { values: ['transparent'] },
    },
  });
  const errors = diagnostics(() =>
    compile(
      {
        n: {
          flex: [1, 1, '0%'],
          border: [{ borderColor: token('colors.accent') }],
          background: [{ backgroundColor: { path: 'colors.accent' } }],
        },
      },
      {},
      narrowed,
    ),
  );
  expect(
    errors.map(({ context }) => [context.shorthand, context.property]),
  ).toEqual([
    ['flex', 'flexGrow'],
    ['border', 'borderTopColor'],
    ['background', 'backgroundColor'],
  ]);
  expect(
    narrowed.snapshot.tooling.manifest.properties.byProperty.flex.composite,
  ).not.toHaveProperty('preset');
});

test('a conditional normalized rule survives media ordering and is visible in the canonical manifest', () => {
  const { injected } = compile(
    { n: { flex: { wide: [1, 1, '0%'] } } },
    { enableMediaQueryOrder: true },
  );
  expect(compiler.renderCss(injected)).toMatch(
    /@media[^{}]+\{[^{}]+\{flex-grow:1;flex-shrink:1;flex-basis:0%\}\}/,
  );
  expect(
    system.snapshot.tooling.manifest.properties.byProperty.flex.composite,
  ).toEqual(system.snapshot.properties.descriptors.flex.composite);
});

test('generated declarations and target requirements describe the emitted tuple', () => {
  const project = openProject('valid');
  fs.writeFileSync(
    project.src('src', 'ce023.js'),
    [
      "import { create, token } from '../generated/design.pandamstyle';",
      "export const s = create({ n: { flex: [1, 1, '0%'], paddingBlock: [token('spacing.xs')] } });",
    ].join('\n'),
  );
  const projectDefinition = project.reloadDefinition();
  project.full({
    definition: {
      ...projectDefinition,
      recipes: {
        ...projectDefinition.recipes,
        compositeExample: {
          visibility: 'public',
          base: {
            flex: [1, 1, '0%'],
            paddingBlock: [token('spacing.xs')],
          },
        },
      },
    },
  });
  const manifest = JSON.parse(
    fs.readFileSync(path.join(project.outDir, 'manifest.json'), 'utf8'),
  );
  expect(manifest.targetRequirements.features).toEqual(
    expect.arrayContaining([
      'property:flex-basis',
      'property:padding-block-start',
      'property:padding-block-end',
    ]),
  );
  const typed = project.src('ce023-types.ts');
  fs.writeFileSync(
    typed,
    [
      "import { type PmsStyleRule, token } from './generated/design.pandamstyle';",
      "const valid: PmsStyleRule = { flex: [1, 1, '0%'], paddingBlock: [token('spacing.xs')] };",
      '// @ts-expect-error CSS text is outside the domain',
      "const free: PmsStyleRule = { flex: '1 1 0%' };",
      '// @ts-expect-error missing basis',
      'const incomplete: PmsStyleRule = { flex: [1, 1] };',
      '// @ts-expect-error the tuple uses the longhand domain',
      "const bad: PmsStyleRule = { flex: [99, 1, '0%'] };",
      '// @ts-expect-error use the canonical property',
      "const alias: PmsStyleRule = { paddingHorizontal: token('spacing.xs') };",
    ].join('\n'),
  );
  const result = spawnSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'nodenext',
      typed,
    ],
    { encoding: 'utf8' },
  );
  expect({
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  }).toEqual({ status: 0, stdout: '', stderr: '' });
});
