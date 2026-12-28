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
const { props, defineRecipeSelector } = require('../../../core/src/index.js');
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
  const alternate = compile(
    { group: { flex: 'none' }, leaf: { flexGrow: 3 } },
    { styleResolution: 'application-order' },
  );
  expect(
    props(ref(alternate.compiled.leaf), ref(alternate.compiled.group)),
  ).toEqual(props(ref(alternate.compiled.group)));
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

test('application-order clears wholly covered shorthands and keeps partial overlaps', () => {
  const { compiled } = compile(
    {
      all: { border: [{ borderStyle: 'solid' }] },
      sides: { borderTop: [{ borderStyle: 'solid' }] },
      color: { borderColor: [token('colors.accent')] },
      radius: { borderRadius: '0' },
    },
    { styleResolution: 'application-order' },
    compiler.buildDesignSystem({
      ...definition,
      propertyDomains: {
        ...definition.propertyDomains,
        borderRadius: { values: ['0'] },
      },
    }),
  );
  const [all, sides, color, radius] = ['all', 'sides', 'color', 'radius'].map(
    (key) => ref(compiled[key]),
  );
  expect(props(sides, color, all)).toEqual(props(all));
  expect(props(sides, color).className.split(' ')).toHaveLength(2);
  expect(props(radius, all).className.split(' ')).toHaveLength(2);
});

test.each(['application-order', 'legacy-expand-shorthands'])(
  '%s preserves source order for overlapping declarations and replaces the same shorthand across references',
  (styleResolution) => {
    const options = { styleResolution };
    const { compiled, injected } = compile(
      {
        forward: { marginInlineStart: a, margin: [b] },
        reverse: { margin: [b], marginInlineStart: a },
        native: { margin: a },
        composite: { margin: [b] },
      },
      options,
    );
    const selected = (...keys) =>
      system
        .props(...keys.map((key) => compiled[key]))
        .className.split(' ')
        .map((name) => injected[name]);
    expect(selected('forward')).toHaveLength(1);
    const reverse = selected('reverse');
    expect(reverse[0].priority).toBeLessThan(reverse[1].priority);
    expect(selected('native', 'composite')).toEqual(selected('composite'));
    if (styleResolution === 'application-order') {
      expect(selected('composite', 'native')).toEqual(selected('native'));
    } else {
      // The legacy native ref has already replaced two physical edges
      // with inline edges, which cannot replay a vertical margin.
      expect(() => selected('composite', 'native')).toThrow(/one style block/);
    }
  },
);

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
  '%s composite conflicts',
  (styleResolution) => {
    const options = { styleResolution };
    test.each([
      ['marginInlineStart', a, 'margin', [b]],
      ['paddingInlineEnd', a, 'padding', [b]],
      ['insetBlockStart', a, 'inset', [b]],
      ['borderBlockStartWidth', 'thick', 'borderWidth', ['1px']],
      [
        'borderEndStartRadius',
        token('radii.standard'),
        'borderRadius',
        [token('radii.standard')],
      ],
      ['rowGap', a, 'gap', [b]],
      ['flexGrow', 3, 'flex', 'none'],
      ['backgroundColor', token('colors.accent'), 'background', [{}]],
      [
        'fontStyle',
        'italic',
        'font',
        [{ fontSize: 'small', fontFamily: 'serif' }],
      ],
      ['animationIterationCount', 'infinite', 'animation', 'none'],
      ['transitionProperty', 'all', 'transition', 'none'],
    ])('%s before and after %s', (side, first, whole, second) => {
      const leaf = { [side]: first },
        group = { [whole]: second };
      const { compiled, injected } = compile(
        {
          leaf,
          group,
          forward: { ...leaf, ...group },
          reverse: { ...group, ...leaf },
        },
        options,
      );
      const css = (...keys) => {
        const classes = system
          .props(null, ...keys.map((k) => compiled[k]))
          .className.split(' ');
        return classes
          .map((k) => injected[k])
          .sort((l, r) => l.priority - r.priority)
          .map((rule) => rule.ltr.slice(rule.ltr.indexOf('{')));
      };
      expect(css('leaf', 'group')).toEqual(css('group'));
      expect(css('forward')).toEqual(css('group'));
      expect(css('group', 'leaf').at(-1)).toEqual(css('leaf')[0]);
      expect(css('reverse').at(-1)).toEqual(css('leaf')[0]);
    });

    test('partial overlap follows reference order even when rule insertion is reversed', () => {
      const { compiled, injected } = compile(
        {
          side: { borderInlineStart: [{ borderStyle: 'solid' }] },
          color: { opacity: 1, borderColor: [token('colors.accent')] },
          physical: { borderLeftStyle: 'none' },
        },
        options,
      );
      for (const other of ['color', 'physical']) {
        for (const keys of [
          ['side', other],
          [other, 'side'],
        ]) {
          const ordered = system
            .props(...keys.map((k) => compiled[k]))
            .className.split(' ')
            .map((name) => injected[name])
            .filter(({ ltr }) => ltr.includes('border-'));
          expect(ordered).toHaveLength(2);
          expect(ordered[0].priority).toBeLessThan(ordered[1].priority);
        }
      }
    });
    test('serialized recipe choices preserve conditions, loss guards and both classes', () => {
      const { compiled, injected } = compile(
        {
          base: { _hover: { marginInline: [a] } },
          variant: { _hover: { marginLeft: b } },
          lossy: { _hover: { marginBlockEnd: a } },
          independent: { marginBlockEnd: a },
        },
        options,
      );
      const selector = defineRecipeSelector({
        abiVersion: 1,
        systemId: 'ce023',
        recipeId: 'demo',
        axisOrder: ['tone'],
        variantMap: { tone: ['variant', 'lossy'] },
        defaultVariants: {},
        base: ref(compiled.base),
        branches: {
          tone: { variant: ref(compiled.variant), lossy: ref(compiled.lossy) },
        },
      });
      const selected = selector({ tone: 'variant' });
      const rules = props(selected)
        .className.split(' ')
        .map((key) => injected[key]);
      expect(rules).toHaveLength(2);
      expect(rules.every((rule) => rule.ltr.includes(':hover'))).toBe(true);
      expect(rules[0].priority).toBeLessThan(rules[1].priority);
      expect(() => props(selector({ tone: 'lossy' }))).toThrow(
        /one style block/,
      );
      expect(
        props(ref(compiled.independent), selected).className.split(' '),
      ).toHaveLength(3);
      const broken = ref(compiled.base);
      broken.entries.pop();
      expect(() => props(broken)).toThrow(/PMS_UNVERIFIED_PROPS_SOURCE/);
      expect(() => props({ ...selected, orderLosses: [null] })).toThrow(
        /PMS_UNVERIFIED_PROPS_SOURCE/,
      );
    });
    test('a lossy native reference has an actionable refusal only when mixed', () => {
      const { compiled } = compile(
        {
          lossy: { marginBlockEnd: a },
          block: { marginBlock: [b] },
          group: { marginInline: [b] },
          together: { marginBlockEnd: a, marginInline: [b] },
        },
        options,
      );
      expect(system.props(compiled.lossy)).toHaveProperty('className');
      expect(system.props(compiled.together)).toHaveProperty('className');
      expect(() => system.props(compiled.lossy, compiled.block)).toThrow(
        /one style block/,
      );
      expect(() => system.props(compiled.lossy, compiled.group)).toThrow(
        /one style block/,
      );
    });
    test('a later axis cannot hide a prior loss of an unrelated physical side', () => {
      const { compiled } = compile(
        {
          native: { marginLeft: a, marginInlineEnd: b },
          axis: { marginInline: [a] },
          whole: { margin: [b] },
        },
        options,
      );
      expect(() => system.props(compiled.native, compiled.axis)).toThrow(
        /one style block/,
      );
      expect(system.props(compiled.native, compiled.whole)).toEqual(
        system.props(compiled.whole),
      );
    });
    test('null remains a validation error before any removals', () => {
      const errors = diagnostics(() =>
        compile({ n: { marginInlineStart: null, margin: [b] } }, options),
      );
      expect(errors[0]).toMatchObject({
        code: 'PMS_FORBIDDEN_VALUE',
        context: { property: 'marginInlineStart' },
      });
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

// Native output from #154, excluding the three corrected logical starts.
test.each([
  [{}, 'e6eef5c71b8338bb94af71dd7ec1bd17d7c8e0da25926c707563c105c5ace687'],
  [
    { styleResolution: 'application-order' },
    'a7b7a2773e462a14be233a2c948c2e7e48117edb8dda2a01bcb1e80db019f1d1',
  ],
  [
    { styleResolution: 'legacy-expand-shorthands' },
    'fa021c3b4a13de87644d88a66a180526ed14e9b25a6106f4a0ff6d8e62b183fe',
  ],
  [
    {
      styleResolution: 'legacy-expand-shorthands',
      enableLogicalStylesPolyfill: true,
    },
    '67741b63675b5ad27e8422f750634cf168cacfe35814538f1f16d3823ff74afe',
  ],
])(
  'class, conflict slot, CSS and priority for 206 default values in %j',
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
    expect(output).toHaveLength(206);
    expect(
      createHash('sha256').update(JSON.stringify(output)).digest('hex'),
    ).toBe(expected);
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
