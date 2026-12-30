/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-07.3 (#62): the ordered values of a token. Which lists are taken, what they
 * emit, their target facts, and the work of an edit. The computed values of
 * these lists are in `cascade-test.js`, beside the same lists as plain CSS.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { loadCompiler, makeCounter, openProject } = require('./session-helpers');
const {
  definitionWith,
  emptyMutation,
  openAgentProject,
} = require('./agent-helpers');

const compiler = loadCompiler();
const { token } = compiler;
const open = (value) => ({ value, visibility: 'public' });
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];

const conditions = {
  dark: '@media (prefers-color-scheme: dark)',
  wide: '@media (min-width: 500px)',
  hover: ':hover',
};
const build = (tokens, extra = {}, ...rest) =>
  compiler.buildDesignSystem(
    { systemId: 'ce073', tokens, conditions, ...extra },
    ...rest,
  );
const failure = (...args) => {
  try {
    build(...args);
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error.diagnostics;
  }
  throw new Error('expected a refusal');
};

// ---------------------------------------------------------------- emission ---

test('each value after the first is under a query that declares this very value', () => {
  const built = build({
    colors: {
      accent: open([
        '#111111',
        'oklch(0.5 0.1 200)',
        'color(display-p3 1 0 0)',
      ]),
    },
  });
  const name = built.varsByToken['colors.accent'].slice(4, -1);
  const root = built.themeClasses.base;
  expect(compiler.renderCss(built.injected)).toBe(
    [
      `:root, .${root}{${name}:#111111;}`,
      `@supports (color: oklch(0.5 0.1 200)){:root, .${root}{${name}:oklch(0.5 0.1 200);}}`,
      `@supports (color: color(display-p3 1 0 0)){:root, .${root}{${name}:color(display-p3 1 0 0);}}`,
    ].join('\n'),
  );
  // No declaration of the variable can hide another one: each has its own rule.
  for (const { ltr } of Object.values(built.injected))
    expect(ltr.split(`${name}:`)).toHaveLength(2);
});

// The property of the query takes the category and the value.
test.each([
  ['colors', ['red', 'oklch(0.5 0.1 200)'], 'color'],
  ['spacing', ['4px', '1lh'], 'padding'],
  ['spacing', ['-4px', '-1lh'], 'margin'],
  ['sizes', ['100vh', '100dvh'], 'width'],
  ['sizes', ['100%', 'none'], 'max-width'],
  ['radii', ['4px', '1lh'], 'border-radius'],
  ['fontSizes', ['16px', '1.2lh'], 'font-size'],
  ['fontWeights', [400, 450], 'font-weight'],
  ['lineHeights', [1.5, '1.4lh'], 'line-height'],
  ['letterSpacings', ['1px', '0.1lh'], 'letter-spacing'],
  ['shadows', ['0 0 4px red', '0 0 4px oklch(0 0 0 / 0.5)'], 'box-shadow'],
  ['durations', ['100ms', 'calc(50ms * 3)'], 'transition-duration'],
  ['easings', ['ease', 'linear(0, 1)'], 'transition-timing-function'],
  ['opacities', [1, '50%'], 'opacity'],
  ['zIndices', [1, 2], 'z-index'],
  ['borderWidths', ['1px', '0.1lh'], 'border-width'],
  ['ratios', ['1', '16 / 9'], 'aspect-ratio'],
  ['transforms', ['none', 'scale(1.1)'], 'transform'],
  ['filters', ['none', 'blur(2px)'], 'filter'],
])('a list of %s %j is tested on %s', (category, list, property) => {
  const [second] = Object.values(
    build({ [category]: { a: open(list) } }).injected,
  )
    .map(({ ltr }) => ltr)
    .filter((text) => text.startsWith('@supports'));
  expect(second.startsWith(`@supports (${property}: ${list[1]}){`)).toBe(true);
});

test('a list keeps the place of its arm, of its alias and of its theme', () => {
  const list = ['#111111', 'oklch(0.5 0.1 200)'];
  const built = build(
    {
      colors: {
        a: open({ default: list, dark: '#222222' }),
        b: open({ default: '#333333', dark: token('colors.a') }),
      },
    },
    { themes: { t: { tokens: { colors: { b: { value: list } } } } } },
  );
  const arms = (value) =>
    value.branches.map(({ tree, value: text }) => [
      tree.children.map(({ css }) => css),
      text,
    ]);
  const query = '@supports (color: oklch(0.5 0.1 200))';
  expect(arms(built.registry.resolvedValues['colors.a'])).toEqual([
    [[], '#111111'],
    [[query], 'oklch(0.5 0.1 200)'],
    [[conditions.dark], '#222222'],
  ]);
  // Under `dark`, the first arm of `a` never shows; its own dark arm does.
  expect(arms(built.registry.resolvedValues['colors.b']).at(-1)).toEqual([
    [conditions.dark],
    '#222222',
  ]);
  expect(arms(built.registry.themes.t['colors.b'])).toEqual([
    [[], '#111111'],
    [[query], 'oklch(0.5 0.1 200)'],
  ]);
});

test('no host merges the values of a list, and the text of a style never holds one', () => {
  const built = build({
    colors: { a: open(['#111111', 'oklch(0.5 0.1 200)']) },
  });
  const { injected } = built.create({ s: { color: token('colors.a') } });
  expect(Object.values(injected).map(({ ltr }) => ltr)).toEqual([
    expect.stringMatching(/^\.[\w-]+\{color:var\(--[\w-]+\)\}$/),
  ]);
});

// ---------------------------------------------------------------- refusals ---

const T = token('colors.b');
const REFUSED = [
  ['no value', [], 'fallback-count', null],
  ['one value', ['#111'], 'fallback-count', null],
  [
    'nine values',
    Array.from({ length: 9 }, (_, i) => `#11${i}`),
    'fallback-count',
    null,
  ],
  ['a reference', ['#111', T], 'fallback-member', 1],
  ['a list in a list', ['#111', ['#222']], 'fallback-member', 1],
  ['a condition map', [{ default: '#111' }, '#222'], 'fallback-member', 0],
  ['null', ['#111', null], 'fallback-member', 1],
  [
    'a repeated value',
    ['rgb(1, 2, 3)', '#111', 'rgb(1,2,3)'],
    'fallback-duplicate',
    2,
  ],
  ['a CSS-wide keyword', ['#111', 'Inherit'], 'fallback-value', 1],
  ['revert-layer', ['revert-layer', '#111'], 'fallback-value', 0],
  ['two values in one', ['#111', '#222 #333'], 'fallback-value', 1],
  ['an important value', ['#111', '#222 !important'], 'important', 1],
  ['a breakout', ['#111', '#222;}*{color:red'], 'breakout', 1],
  [
    'a function that reads the page',
    ['#111', 'var(--x)'],
    'function-not-approved',
    1,
  ],
  ['a number that is not finite', ['#111', NaN], 'non-finite', 1],
];

test.each(REFUSED)('refuses %s in a list', (_name, list, reason, member) => {
  const at = member == null ? undefined : [member];
  const expected = {
    code: 'PMS_FORBIDDEN_VALUE',
    rule: reason.startsWith('fallback-')
      ? 'definition.tokens.fallback'
      : `value-safety.${reason}`,
  };
  const check = ([first], entity, conditionPath) => {
    expect(first).toMatchObject(expected);
    expect(first.context).toMatchObject({
      reason,
      token: { token: 'colors.a' },
      entity,
      conditionPath,
    });
    expect(first.context.componentPath).toEqual(at);
  };
  // The token, an arm of it, and a theme refuse the same list alike.
  const b = open('#999');
  const own = { token: 'colors.a' };
  check(failure({ colors: { a: open(list), b } }), own, []);
  check(
    failure({ colors: { a: open({ default: '#000', dark: list }), b } }),
    own,
    ['dark'],
  );
  check(
    failure(
      { colors: { a: open('#000'), b } },
      { themes: { t: { tokens: { colors: { a: { value: list } } } } } },
    ),
    { theme: 't' },
    [],
  );
});

test('a font stack is already an ordered list, and a spacing keyword has no property', () => {
  for (const [category, list, member] of [
    ['fontFamilies', ['Inter', 'serif'], 0],
    ['spacing', ['4px', 'banana'], 1],
    ['sizes', ['4px', '-4px'], 1],
  ])
    expect(failure({ [category]: { a: open(list) } })[0]).toMatchObject({
      rule: 'definition.tokens.fallback',
      context: { reason: 'fallback-value', componentPath: [member] },
    });
});

test('a private token is not named by the refusal of its list', () => {
  const [refusal] = failure({
    colors: {
      secretSentinel: { value: ['#111', '#22 #33'], visibility: 'private' },
    },
  });
  expect(JSON.stringify(refusal)).not.toContain('secretSentinel');
  expect(JSON.stringify(refusal)).not.toContain('#22');
});

test('a list is written in the definition only', () => {
  const built = build(
    { colors: { a: open('#111'), b: open('#222') } },
    { recipes: {} },
  );
  for (const [style, code] of [
    [{ color: [token('colors.a'), token('colors.b')] }, 'PMS_FORBIDDEN_VALUE'],
    [{ display: ['block', 'flex'] }, 'PMS_FORBIDDEN_VALUE'],
  ]) {
    let diagnostics = [];
    try {
      built.create({ s: style });
    } catch (error) {
      diagnostics = error.diagnostics;
    }
    expect(diagnostics.map((d) => d.code)).toEqual([code]);
    expect(
      failure(
        { colors: { a: open('#111'), b: open('#222') } },
        {
          recipes: { r: { base: style } },
        },
      )[0].code,
    ).toBe(code);
  }
});

test('every use checks each value of the list', () => {
  const built = build({ spacing: { a: open(['4px', '-4px']) } });
  expect(() =>
    built.create({ s: { marginTop: token('spacing.a') } }),
  ).not.toThrow();
  let refusal;
  try {
    built.create({ s: { paddingTop: token('spacing.a') } });
  } catch (error) {
    [refusal] = error.diagnostics;
  }
  expect(refusal).toMatchObject({
    code: 'PMS_FORBIDDEN_VALUE',
    context: { reason: 'token-value-out-of-domain', tokenId: 'spacing.a' },
  });
  expect(refusal.message).toContain('@supports (margin: -4px)');
});

test('types and manifest: every value in the theme types, no condition of its own', () => {
  const built = build({ colors: { a: open(['#111', 'oklch(0.5 0.1 200)']) } });
  expect(built.manifest.tokens).toEqual({ 'colors.a': { category: 'colors' } });
  expect(compiler.generateDesignSystemDeclarations(built.snapshot)).toContain(
    '"colors.a": "#111" | "oklch(0.5 0.1 200)";',
  );
});

// ------------------------------------------------------------ target facts ---

const targets = compiler.targets.resolveTargets({
  profiles: ['pandamstyle:default@1'],
}).record;
const factsOf = (value, category = 'sizes') => {
  const { snapshot } = build(
    { [category]: { a: open(value) } },
    {},
    {},
    { targets },
  );
  return new Map(
    snapshot.targetFacts.features.map((fact) => [fact.feature, fact]),
  );
};

test('what a query guards is an optional use, and the first value a required one', () => {
  const guarded = factsOf(['100vh', '100dvh']);
  const alone = factsOf('100dvh');
  const [unit] = [...alone.keys()].filter((key) => key.includes('dvh'));
  expect(alone.get(unit)).toMatchObject({ required: true, enhancement: null });
  expect(guarded.get(unit)).toMatchObject({
    required: false,
    enhancement: { kind: 'alternative-value' },
  });
  // The first member stays required, when it is the newer one too.
  expect(factsOf(['100dvh', '100vh']).get(unit).required).toBe(true);
  // Declared alone elsewhere, the same unit is required again, beside.
  const { snapshot } = build(
    { sizes: { a: open(['100vh', '100dvh']), b: open('50dvh') } },
    {},
    {},
    { targets },
  );
  expect(
    snapshot.targetFacts.features
      .filter(({ feature }) => feature === unit)
      .map(({ required }) => required)
      .sort(),
  ).toEqual([false, true]);
});

test('a function in a query is a value, never a function of the query', () => {
  const facts = factsOf(['#111', 'oklch(0.5 0.1 200)'], 'colors');
  expect([...facts.keys()].filter((key) => key.includes('supports/'))).toEqual(
    [],
  );
  expect([...facts.values()].every(({ recognized }) => recognized)).toBe(true);
});

// -------------------------------------------------------------- unchanged ---

test('a definition without a list counts no test of a list', () => {
  const counts = (value) => {
    const collector = makeCounter();
    const dispose = compiler.installPerfCollector(collector);
    try {
      for (const styleResolution of MODES)
        build({ colors: { a: open(value) } }, {}, { styleResolution });
    } finally {
      dispose();
    }
    return collector.counts;
  };
  expect(counts('#111').fallback_lists).toBeUndefined();
  expect(
    counts({ default: '#111', dark: '#222' }).fallback_lists,
  ).toBeUndefined();
  // Once for each definition.
  expect(counts(['#111', '#222']).fallback_lists).toBe(3);
});

// ------------------------------------------------------------------ an edit ---

test('an edit of a list reaches the files that use it, and a removed list leaves nothing', async () => {
  const input = (base, change = () => {}) => {
    Object.assign(base.tokens.spacing, {
      listed: open(['4px', '0.25lh']),
      alias: { ref: 'spacing.listed', visibility: 'public' },
      apart: open('6px'),
    });
    base.tokens.colors.line = open(['#101010', 'oklch(0.2 0 0)']);
    base.resources = {
      ...base.resources,
      soft: {
        kind: 'shadow',
        value: [
          { x: 0, y: token('spacing.apart'), color: token('colors.line') },
        ],
      },
    };
    change(base.tokens);
    return base;
  };
  const project = await openAgentProject('valid', {
    definition: definitionWith(openProject('valid'), input),
  });
  try {
    const file = (name, style) =>
      fs.writeFileSync(
        project.fixture.src(`src/${name}.js`),
        `import { create, token } from '../generated/design.pandamstyle';\nexport const s = create({ root: { ${style} } });`,
      );
    file('pads', "padding: token('spacing.listed')");
    file('alias', "padding: token('spacing.alias')");
    file('apart', "padding: token('spacing.apart')");
    file('soft', "boxShadow: ['$resource', 'soft']");
    const publish = async (change) => {
      const collector = makeCounter();
      const dispose = compiler.installPerfCollector(collector);
      try {
        await project.session.applyChanges({
          ...emptyMutation(await project.revision()),
          definition: input(project.definition(), change),
        });
        const verdict = await project.session.validate(
          await project.revision(),
        );
        if (verdict.ok) await project.session.compile(await project.revision());
        return { verdict, counts: collector.counts };
      } finally {
        dispose();
      }
    };
    const css = () =>
      fs.readFileSync(path.join(project.fixture.outDir, 'styles.css'), 'utf8');
    const fresh = async (change) => {
      const clean = openProject('valid');
      for (const name of ['pads', 'alias', 'apart', 'soft'])
        fs.copyFileSync(
          project.fixture.src(`src/${name}.js`),
          clean.src(`src/${name}.js`),
        );
      const session = clean.openPublicSession({
        definition: definitionWith(clean, (base) => input(base, change)),
      });
      try {
        const { revision } = await session.initialize();
        expect((await session.validate(revision)).ok).toBe(true);
        await session.compile(revision);
        return fs.readFileSync(path.join(clean.outDir, 'styles.css'), 'utf8');
      } finally {
        await session.close();
      }
    };

    expect((await publish()).verdict.ok).toBe(true);
    expect(css()).toContain('@supports (padding: 0.25lh)');

    // The page reads a variable, so a value edit compiles only the resource
    // that writes the token into its own text.
    const longer = (tokens) => tokens.spacing.listed.value.push('0.5lh');
    const edited = await publish(longer);
    expect(edited.verdict.ok).toBe(true);
    expect(edited.counts.files_recompiled ?? 0).toBe(0);
    expect(edited.counts.fallback_lists).toBe(2);
    expect(css()).toContain('@supports (padding: 0.5lh)');
    expect(css()).toBe(await fresh(longer));

    const recolored = (tokens) => (tokens.colors.line.value[1] = 'lab(9 0 0)');
    expect((await publish(recolored)).counts.files_recompiled).toBe(1);
    expect(css()).toBe(await fresh(recolored));

    // A member that a use refuses reaches the files of the token and its alias.
    const negative = await publish(
      (tokens) => (tokens.spacing.listed.value[1] = '-1px'),
    );
    expect(negative.verdict.ok).toBe(false);
    expect(
      [
        ...new Set(
          negative.verdict.diagnostics.map(({ location }) =>
            path.basename(location.file),
          ),
        ),
      ].sort(),
    ).toEqual(['alias.js', 'pads.js']);

    const removed = (tokens) => {
      tokens.spacing.listed.value = '4px';
      tokens.colors.line.value = '#101010';
    };
    const last = await publish(removed);
    expect(last.verdict.ok).toBe(true);
    expect(last.counts.fallback_lists).toBeUndefined();
    expect(css()).not.toMatch(/@supports|oklch|lab\(|lh/);
    expect(css()).toBe(await fresh(removed));
  } finally {
    await project.close();
  }
}, 60000);
