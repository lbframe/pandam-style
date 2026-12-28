/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('node:child_process');
const { fingerprint, loadCompiler, openProject } = require('./session-helpers');
const { props } = require('../../../core/src/props.js');

const compiler = loadCompiler();
const { token } = compiler;
const definition = {
  systemId: 'ce071-conditions',
  tokens: {
    sizes: { panel: { value: '62ch' } },
    spacing: { gap: { value: '4px' } },
  },
  conditions: {
    both: { all: ['wideAlias', 'hover'] },
    wideAlias: { all: ['wide'] },
    hover: ':hover',
    wide: '@media (min-width: 40rem)',
    narrow: '@media (max-width: 20rem)',
    range: '@media (30rem < width < 70rem)',
    beyond: '@media (min-width: 90rem)',
    focus: ':focus',
    list: ':hover, :focus',
    ready: '[data-ready]',
    enabled: ':enabled',
    disabled: ':disabled',
    ltr: ':dir(ltr)',
    rtl: '[dir=rtl] &',
    print: '@media print',
    screen: '@media screen',
    supportsGrid: '@supports (display: grid)',
    card: '@container card (min-width: 20rem)',
  },
};
const design = compiler.buildDesignSystem(definition);

function diagnostics(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics != null) return error.diagnostics;
    throw error;
  }
  throw new Error('Expected a condition refusal');
}

function css(style) {
  return compiler.renderCss(design.create({ n: style }).injected);
}

test('existing singleton names preserve their class, CSS and priority', () => {
  const legacy = compiler.buildDesignSystem({
    systemId: 'pms-conditions-probe',
    conditions: { hover: ':hover', wide: '@media (min-width: 20rem)' },
  });
  const { injected } = legacy.create({
    a: { _hover: { opacity: 1 } },
    b: { _wide: { opacity: 1 } },
  });
  expect(injected).toMatchObject({
    x1o7uuvo: { ltr: '.x1o7uuvo:hover{opacity:1}', priority: 3130 },
    x19699ce: {
      ltr: '@media (min-width: 20rem){.x19699ce.x19699ce{opacity:1}}',
      priority: 3200,
    },
  });
});

test('equivalent paths replace the same property slot when references compose', () => {
  const { compiled } = design.create({
    first: { _both: { opacity: 0.6 } },
    second: { _hover: { _wide: { opacity: 1 } } },
  });
  const ref = ({ $$css: _marker, ...entries }) => ({
    kind: 'pandamstyle-style-ref',
    abiVersion: 1,
    systemId: definition.systemId,
    entries: Object.entries(entries),
  });
  expect(props(ref(compiled.first), ref(compiled.second))).toEqual(
    props(ref(compiled.second)),
  );
  expect(props(ref(compiled.second), ref(compiled.first))).toEqual(
    props(ref(compiled.first)),
  );
});

test.each([
  [':hover', 'hover'],
  ['[dir=rtl] &', 'rtl'],
  ['@media (min-width: 40rem)', 'wideAlias'],
  ['@container card (min-width: 20rem)', 'card'],
  ['@supports (display: grid)', 'supportsGrid'],
  [':hover, :focus', 'list'],
  ['[data-nonexistent]', null],
])('the page, recipe and pattern refuse the raw key %s', (raw, known) => {
  const [direct] = diagnostics(() => css({ [raw]: { opacity: 1 } }));
  expect(direct).toMatchObject({
    code: 'PMS_UNKNOWN_CONDITION',
    rule: 'conditions.raw-key',
    context: { conditionPath: [raw] },
  });
  if (known == null) expect(direct.message).toContain('extend.request');
  else expect(direct.message).toContain(`_${known}`);

  const [recipe] = diagnostics(() =>
    compiler.buildDesignSystem({
      ...definition,
      recipes: { card: { base: { _wide: { [raw]: { opacity: 1 } } } } },
    }),
  );
  expect(recipe.rule).toBe('definition.recipes.css.conditions.raw-key');
  const [pattern] = diagnostics(() =>
    compiler.createPatternIR(
      'grid',
      { columns: { wide: { [raw]: 2 } } },
      { registry: design.registry },
    ),
  );
  expect(pattern).toMatchObject({
    code: 'PMS_UNKNOWN_CONDITION',
    rule: 'patterns.raw-condition-key',
    context: { conditionPath: ['wide', raw] },
  });
});

test('untrusted token objects are refused as values and unknown conditions as names', () => {
  const forged = {
    kind: 'pandamstyle-token-ref',
    abiVersion: 1,
    systemId: definition.systemId,
    path: 'spacing.gap',
    category: 'spacing',
  };
  for (const gap of [forged, { base: forged }, { wide: { hover: forged } }]) {
    expect(diagnostics(() => css({ gap }))).toEqual([
      expect.objectContaining({ code: 'PMS_FORBIDDEN_VALUE' }),
    ]);
  }
  expect(
    diagnostics(() => css({ gap: { base: { absent: token('spacing.gap') } } })),
  ).toEqual([
    expect.objectContaining({
      code: 'PMS_UNKNOWN_CONDITION',
      rule: 'conditions.named-only',
      context: expect.objectContaining({ condition: 'absent' }),
    }),
  ]);
});

test('named intersections preserve class identity across block, map and alias forms', () => {
  const value = token('sizes.panel');
  const nested = css({ _wide: { _hover: { maxInlineSize: value } } });
  expect(css({ _hover: { _wide: { maxInlineSize: value } } })).toBe(nested);
  expect(css({ maxInlineSize: { hover: { wideAlias: value } } })).toBe(nested);
  expect(css({ _both: { maxInlineSize: value } })).toBe(nested);
  expect(css({ _range: { opacity: 1 } })).toContain(
    '@media (30rem < width < 70rem)',
  );
  expect(nested).toContain('@media (min-width: 40rem)');
  expect(nested).toContain(':hover');
  expect(nested).toContain(
    `max-inline-size:${design.varsByToken['sizes.panel']}`,
  );

  const combined = css({
    _supportsGrid: {
      _card: { _ready: { marginInline: [token('spacing.gap')] } },
    },
  });
  for (const text of [
    '@supports (display: grid)',
    '@container card (min-width: 20rem)',
    '[data-ready]',
    'margin-inline-start:',
    'margin-inline-end:',
  ])
    expect(combined).toContain(text);
  expect(css({ _list: { opacity: 1 } })).toMatch(
    /\.x[\w]+:is\(:hover, :focus\)/,
  );
  expect(css({ _rtl: { opacity: 1 } })).toMatch(
    /\.x[\w]+:is\(\[dir=rtl\] \*\)/,
  );
  expect(
    design.manifest.conditions.find(({ name }) => name === 'both'),
  ).toMatchObject({
    kind: 'intersection',
    tree: {
      kind: 'all',
      children: [
        { kind: 'media', css: '@media (min-width: 40rem)' },
        { kind: 'selector', css: ':hover' },
      ],
    },
  });
  const reordered = compiler.buildDesignSystem({
    ...definition,
    conditions: {
      ...definition.conditions,
      both: { all: ['hover', 'wideAlias'] },
    },
  });
  expect(reordered.registry.registryDigest).toBe(
    design.registry.registryDigest,
  );
});

test.each([
  [{ _wide: { _wideAlias: { opacity: 1 } } }, 'duplicate'],
  [{ _wide: { _narrow: { opacity: 1 } } }, 'contradiction'],
  [{ _range: { _beyond: { opacity: 1 } } }, 'contradiction'],
  [{ opacity: { enabled: { disabled: 1 } } }, 'contradiction'],
  [{ opacity: { print: { screen: 1 } } }, 'contradiction'],
  [{ opacity: { base: 0, default: 1 } }, 'duplicate'],
  [{ opacity: { wide: { missing: 1 } } }, 'unknown'],
])(
  'a nested consumer path has a bounded verdict for %j',
  (declarations, reason) => {
    const [result] = diagnostics(() => css(declarations));
    expect(result.code).toBe('PMS_UNKNOWN_CONDITION');
    if (reason === 'unknown') expect(result.rule).toBe('conditions.named-only');
    else expect(result.context.reason).toBe(reason);
  },
);

test.each([
  [{ invalid: ':is(:hover,, :focus)' }, 'selector'],
  [{ invalid: ':not-a-browser-state' }, 'selector'],
  [{ invalid: '@media (bogus: yes)' }, 'query'],
  [{ invalid: '@media (width: 20bogus)' }, 'query'],
  [{ invalid: '@media (400px < width > 800px)' }, 'token-kind'],
  [{ invalid: '@media (400px > width = 800px)' }, 'query'],
  [{ invalid: '@layer misplaced' }, 'at-rule'],
  [{ invalid: { all: ['missing'] } }, 'name'],
  [{ invalid: { all: ['invalid'] } }, 'cycle'],
  [{ invalid: { all: ['wide', 'wideAlias'] } }, 'duplicate'],
  [{ invalid: { all: ['wide', 'narrow'] } }, 'contradiction'],
  [
    Object.fromEntries(
      Array.from({ length: 10 }, (_, n) => [
        `alias${n}`,
        { all: [n === 0 ? 'hover' : `alias${n - 1}`] },
      ]),
    ),
    'depth',
  ],
])(
  'a malformed or unbounded definition fails with %j',
  (definitions, reason) => {
    expect(
      diagnostics(() =>
        compiler.buildDesignSystem({
          ...definition,
          conditions: { ...definition.conditions, ...definitions },
        }),
      ),
    ).toContainEqual(
      expect.objectContaining({
        code: 'PMS_UNKNOWN_CONDITION',
        context: expect.objectContaining({ reason }),
      }),
    );
  },
);

test('source locations, extracted classes and diagnostics agree with a fresh project', () => {
  const h = openProject('valid');
  const existing = h.reloadDefinition();
  const ds = {
    ...existing,
    conditions: definition.conditions,
    tokens: { ...existing.tokens, sizes: definition.tokens.sizes },
  };
  const src = [
    "import { create, patterns, token } from '../generated/design.pandamstyle';",
    "export const s = create({ root: { _wide: { _hover: { maxInlineSize: token('sizes.panel') } } } });",
    'export const p = patterns.grid({ columns: { wide: { hover: 2 } } });',
    '',
  ].join('\n');
  fs.writeFileSync(h.src('src/cond.js'), src);
  h.full({ definition: ds });
  const renamed = {
    ...ds,
    conditions: { ...ds.conditions, wide: '@media (min-width: 50rem)' },
  };
  h.session.applyChanges({ definition: renamed, mutation: undefined });
  expect(h.session.validate().ok).toBe(true);
  h.session.compile();
  const fresh = openProject('valid');
  fs.writeFileSync(fresh.src('src/cond.js'), src);
  fresh.full({ definition: renamed });
  expect(fingerprint(h.outDir)).toEqual(fingerprint(fresh.outDir));
  const raw = src.replace('_hover:', '\n  ":hover":');
  fs.writeFileSync(h.src('src/cond.js'), raw);
  h.session.applyChanges({ definition: renamed, mutation: undefined });
  const blocked = h.session
    .validate()
    .diagnostics.find(({ rule }) => rule === 'conditions.raw-key');
  expect(blocked.location).toMatchObject({
    file: h.src('src/cond.js'),
    line: 3,
    column: 3,
  });
  expect(blocked.context.conditionPath).toEqual(['wide', ':hover']);
  fs.writeFileSync(fresh.src('src/cond.js'), raw);
  const fullRefusal = diagnostics(() => fresh.full({ definition: renamed }));
  expect(fullRefusal).toContainEqual(
    expect.objectContaining({
      code: blocked.code,
      rule: blocked.rule,
      location: expect.objectContaining({ line: 3, column: 3 }),
      context: expect.objectContaining({ conditionPath: ['wide', ':hover'] }),
    }),
  );
});

test('generated declarations admit recursive names and reject the other forms', () => {
  const h = openProject('valid');
  const existing = h.reloadDefinition();
  h.full({ definition: { ...existing, conditions: definition.conditions } });
  fs.symlinkSync(
    path.resolve(__dirname, '../../../core'),
    path.join(path.dirname(h.project), 'node_modules', '@pandamstyle', 'core'),
    'dir',
  );
  const file = h.src('conditions.ts');
  fs.writeFileSync(
    file,
    [
      "import { create, patterns } from './generated/design.pandamstyle';",
      'create({ n: { _wide: { _hover: { opacity: 0.8 } }, opacity: { hover: { wide: 0.9 } } } });',
      'patterns.grid({ columns: { wide: { hover: 2 } } });',
      '// @ts-expect-error a raw top-level key is not a condition',
      'create({ n: { opacity: 0.8, ":hover": { opacity: 1 } } });',
      '// @ts-expect-error a raw nested key is not a condition',
      'create({ n: { _wide: { opacity: { ":hover": 1 } } } });',
      '// @ts-expect-error an undeclared name is not a condition',
      'create({ n: { _missing: { opacity: 1 } } });',
      '',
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
      file,
    ],
    { encoding: 'utf8' },
  );
  expect({
    status: tsc.status,
    stdout: tsc.stdout,
    stderr: tsc.stderr,
  }).toEqual({ status: 0, stdout: '', stderr: '' });
});
