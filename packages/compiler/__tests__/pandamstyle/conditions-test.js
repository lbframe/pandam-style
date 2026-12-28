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

function collect(injected, useLayers) {
  return compiler.processStylexRules(
    Object.entries(injected).map(([key, { priority, ...rule }]) => [
      key,
      rule,
      priority,
    ]),
    { useLayers },
  );
}

test('the strongest matching state wins for every subset, layer mode and author order', () => {
  const d = compiler.buildDesignSystem({
    ...definition,
    conditions: {
      ...definition.conditions,
      active: ':active',
      either: ':hover, :active',
    },
  });
  const rows = [];
  for (const useLayers of [true, false]) {
    for (const reverse of [true, false]) {
      const winners = [];
      for (const names of [['either'], ['hover', 'active']]) {
        const entries = names.map((name) => ['_' + name, { opacity: 0.5 }]);
        entries.push(['_focus', { opacity: 0.75 }]);
        const n = {
          opacity: 1,
          ...Object.fromEntries(reverse ? entries.reverse() : entries),
        };
        const { compiled, injected } = d.create({ n });
        if (names.length === 1) {
          expect(d.props(compiled.n).className.split(' ')).toHaveLength(3);
          expect(Object.keys(injected)).toHaveLength(4);
        }
        // Substitute equal-specificity attributes only after collection, so
        // all eight state combinations can be held stable in one document.
        winners.push([
          d.props(compiled.n).className,
          collect(injected, useLayers).replace(
            /:(hover|focus|active)/g,
            '[data-$1]',
          ),
        ]);
      }
      rows.push(...winners);
    }
  }
  const html = `<!doctype html><style></style><div></div><script>
    const el = document.querySelector('div');
    const results = ${JSON.stringify(rows)}.map(([cls, text]) => {
      el.className = cls;
      document.querySelector('style').textContent = text;
      return Array.from({length: 8}, (_, mask) => {
        ['hover', 'focus', 'active'].forEach((key, i) =>
          el.toggleAttribute('data-' + key, Boolean(mask & (1 << i))));
        return Number(getComputedStyle(el).opacity);
      });
    });
    document.title = JSON.stringify(results);
  </script>`;
  const child = spawnSync(
    process.env.PMS_CHROMIUM ?? 'chromium',
    [
      '--headless',
      '--disable-gpu',
      '--dump-dom',
      'data:text/html;charset=utf-8,' + encodeURIComponent(html),
    ],
    { encoding: 'utf8', timeout: 30000 },
  );
  if (child.status !== 0) throw new Error(child.stderr || String(child.error));
  expect(JSON.parse(child.stdout.match(/<title>(.*?)<\/title>/)[1])).toEqual(
    rows.map(() => [1, 0.5, 0.75, 0.75, 0.5, 0.5, 0.5, 0.5]),
  );
});

test('direction and specificity reach every branch and vendor sibling, outside the query', () => {
  const d = compiler.buildDesignSystem({
    ...definition,
    conditions: {
      ...definition.conditions,
      pair: '::before, ::after',
      thumb: '::thumb',
      probe: '@supports selector(::before)',
      before: '::before',
      attrs: '[data-text="a,b"], [data-ready]',
    },
  });
  for (const [name, count] of [
    ['pair', 2],
    ['thumb', 3],
    ['before', 1],
    ['attrs', 2],
  ]) {
    const { injected } = compiler.compileStyles({
      registry: d.registry,
      varsByToken: d.varsByToken,
      namespaces: {
        n: {
          display: 'block',
          _probe: { ['_' + name]: { marginInlineStart: token('spacing.gap') } },
        },
      },
      options: {
        styleResolution: 'legacy-expand-shorthands',
        enableLogicalStylesPolyfill: true,
      },
    });
    for (const useLayers of [true, false]) {
      const result = collect(injected, useLayers);
      expect(result.split('@supports selector(::before){')).toHaveLength(3);
      expect(result.split("html:not([dir='rtl']) ")).toHaveLength(count + 1);
      expect(result.split("html[dir='rtl'] ")).toHaveLength(count + 1);
      if (name !== 'attrs') {
        expect(result.split(':not(#\\#)::')).toHaveLength(
          useLayers ? 1 : 2 * count + 1,
        );
      }
    }
  }
});

test('target diagnostics name the authored selector list after splitting', () => {
  const d = compiler.buildDesignSystem({
    ...definition,
    conditions: { hover: ':hover', complex: ':hover, :has(a)' },
  });
  const { injected } = d.create({ n: { _complex: { opacity: 1 } } });
  const { targets } = compiler;
  const { record } = targets.resolveTargets({
    profiles: ['project:old'],
    define: { old: { query: 'firefox 115' } },
  });
  const { errors } = targets.evaluateTargets({
    resolution: record,
    sources: targets.pageTargetSources('page.js', Object.entries(injected)),
    conditions: Object.values(d.registry.conditions),
  });
  expect(errors.map((error) => error.context.conditions)).toEqual([
    ['complex'],
  ]);
});

test('every list branch is anchored and keeps its terminal pseudo-element', () => {
  const d = compiler.buildDesignSystem({
    ...definition,
    conditions: {
      ...definition.conditions,
      pair: '::before, ::after',
      state: ':hover::before, :focus::before',
      mixed: '[data-open], :where([data-active], :focus)::after',
      qualified: '[data-text="a,b"]::before',
      before: '::before',
      after: '::after',
      probe: '@supports selector(::before)',
      inner: ':is(:hover, :focus)::before',
      collision: ':focus, :hover:enabled',
      rev: ':focus, :hover',
      pop: ':popover-open',
      scroll: '::-webkit-scrollbar',
      step: '[data-step="2"]',
      ancestors: '[data-open] &',
    },
  });
  function render(names) {
    const n = names.reduceRight((value, name) => ({ ['_' + name]: value }), {
      opacity: 1,
    });
    const { compiled, injected } = d.create({ n });
    const cls = d.props(compiled.n).className;
    return compiler.renderCss(injected).replaceAll('.' + cls, '.x');
  }
  expect(render(['probe', 'before'])).toBe(
    '@supports selector(::before){.x.x::before{opacity:1}}',
  );
  expect(render(['pair'])).toBe('.x::before, .x::after{opacity:1}');
  expect(render(['state'])).toBe(
    '.x:hover::before{opacity:1}\n.x:focus::before{opacity:1}',
  );
  expect(render(['pair', 'list'])).toBe(render(['list', 'pair']));
  for (const branch of [
    ':hover::before',
    ':focus::before',
    ':hover::after',
    ':focus::after',
  ])
    expect(render(['pair', 'list'])).toContain('.x' + branch);
  expect(render(['wide', 'pair'])).toContain('.x.x::before, .x.x::after');
  expect(render(['state', 'ready'])).toMatch(
    /\.x:hover\[data-ready\]::before\{opacity:1\}\n\.x:focus\[data-ready\]::before/,
  );
  expect(render(['inner'])).toContain('.x:is(:hover, :focus)::before');
  expect(render(['qualified'])).toContain('.x[data-text="a,b"]::before');
  expect(render(['mixed'])).toContain(
    '.x.x:where([data-active], :focus)::after',
  );
  expect(render(['mixed'])).toContain('.x[data-open]{opacity:1}');
  expect(render(['ancestors'])).toContain('.x:is([data-open] *)');
  expect(render(['pop'])).toContain('.x:popover-open');
  expect(render(['scroll'])).toContain('.x::-webkit-scrollbar');
  expect(render(['step'])).toContain('.x[data-step="2"]');
  const [error] = diagnostics(() => render(['before', 'after']));
  expect(error.context.reason).toBe('pseudo-element');
  expect(error.message).toMatch(/separate rules/);
  const a = d.create({
    n: { _collision: { opacity: 1 } },
    m: { _rev: { _enabled: { opacity: 1 } } },
  });
  expect(d.props(a.compiled.n)).not.toEqual(d.props(a.compiled.m));
});

test.each([
  '[data-open] [data-part]',
  '[data-open] > [data-part]',
  ':hover + :focus',
  '[a]~[b]',
  ':hover [a]',
  '[data-step=2]',
  '::before[data-open]',
  ':not(::before)',
  ':is(:hover, ::after)',
  '::before::after',
])('refuses invalid or unanchored selector %s', (invalid) => {
  const [error] = diagnostics(() =>
    compiler.buildDesignSystem({ ...definition, conditions: { invalid } }),
  );
  expect(error).toMatchObject({
    code: 'PMS_UNKNOWN_CONDITION',
    context: { reason: 'selector' },
  });
  expect(error.message).toContain('styled element');
});

test('intersections sort by kind and CSS, include all members in identity and permit concurrent capabilities', () => {
  const build = (all) =>
    compiler.buildDesignSystem({
      ...definition,
      conditions: {
        ...definition.conditions,
        coarse: '@media (any-pointer: coarse)',
        fine: '@media (any-pointer: fine)',
        p3: '@media (color-gamut: p3)',
        srgb: '@media (color-gamut: srgb)',
        concurrent: { all: ['coarse', 'fine', 'p3', 'srgb'] },
        joined: { all },
      },
    });
  const names = ['ready', 'wide', 'hover', 'supportsGrid', 'focus', 'card'];
  const first = build(names);
  expect(
    first.registry.conditions.joined.tree.children.map((n) => [n.kind, n.css]),
  ).toEqual([
    ['container', definition.conditions.card],
    ['media', definition.conditions.wide],
    ['supports', definition.conditions.supportsGrid],
    ['selector', ':focus'],
    ['selector', ':hover'],
    ['selector', '[data-ready]'],
  ]);
  expect(first.registry.registryDigest).toBe(
    build(names.slice().reverse()).registry.registryDigest,
  );
  expect(first.registry.registryDigest).not.toBe(
    build(names.slice(1)).registry.registryDigest,
  );
});

test.each([true, false])(
  'the depth limit applies to cached and forward aliases (cached %s)',
  (cached) => {
    const chain = Array.from({ length: 9 }, (_, i) => [
      'c' + i,
      i === 0 ? ':hover' : { all: ['c' + (i - 1)] },
    ]);
    const build = (n) =>
      compiler.buildDesignSystem({
        ...definition,
        conditions: Object.fromEntries(
          cached ? chain.slice(0, n) : chain.slice(0, n).reverse(),
        ),
      });
    expect(build(8).registry.conditions.c7.definition).toBe(':hover');
    expect(diagnostics(() => build(9))).toContainEqual(
      expect.objectContaining({
        context: expect.objectContaining({ reason: 'depth' }),
      }),
    );
  },
);

test('both block and responsive forms admit eight leaves and refuse nine', () => {
  const names = Array.from({ length: 9 }, (_, i) => 'c' + i);
  const d = compiler.buildDesignSystem({
    ...definition,
    conditions: Object.fromEntries(
      names.map((name) => [name, '[data-' + name + ']']),
    ),
  });
  for (const block of [true, false]) {
    const build = (n, keys = names) => {
      const nested = keys
        .slice(0, n)
        .reduceRight(
          (v, k) => ({ [(block ? '_' : '') + k]: v }),
          block ? { opacity: 1 } : 1,
        );
      return d.create({ n: block ? nested : { opacity: nested } });
    };
    expect(build(8).compiled.n).toBeDefined();
    expect(diagnostics(() => build(9))[0].context.reason).toBe('depth');
    // A ninth leaf would also fail in joinConditions. An unknown name
    // distinguishes the traversal limit from that independent bound.
    const unknown = [...names.slice(0, 8), 'missing'];
    expect(diagnostics(() => build(9, unknown))[0].context.reason).toBe(
      'depth',
    );
  }
});

test('selectors and queries bound recursive groups at eight', () => {
  const build = (value) =>
    compiler.buildDesignSystem({ ...definition, conditions: { probe: value } });
  for (const wrap of [
    (n) => ':not('.repeat(n - 1) + ':hover' + ')'.repeat(n - 1),
    (n) => '@media ' + '('.repeat(n) + 'width: 20rem' + ')'.repeat(n),
  ]) {
    expect(build(wrap(8)).registry.conditions.probe).toBeDefined();
    expect(diagnostics(() => build(wrap(9)))[0].code).toBe(
      'PMS_UNKNOWN_CONDITION',
    );
  }
});
test('refuses oversized products, impossible pseudo-elements and contradictory capabilities before emission', () => {
  const list = (n) =>
    Array.from({ length: 8 }, (_, i) => '[data-' + n + i + ']').join(', ');
  const conds = {
    first: list(1),
    second: list(2),
    third: list(3),
    before: '::before',
    after: '::after',
    fine: '@media (any-pointer: fine)',
    none: '@media (any-pointer: none)',
  };
  const build = (all) =>
    compiler.buildDesignSystem({
      ...definition,
      conditions: { ...conds, joined: { all } },
    });
  expect(build(['first', 'second']).registry.conditions.joined.kind).toBe(
    'intersection',
  );
  for (const [names, reason] of [
    [['first', 'second', 'third'], 'selector-limit'],
    [['before', 'after'], 'pseudo-element'],
    [['fine', 'none'], 'contradiction'],
  ]) {
    const [error] = diagnostics(() => build(names));
    expect(error.context.reason).toBe(reason);
    if (reason === 'pseudo-element')
      expect(error.message).toMatch(/separate rules/);
  }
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
    /(\.x[\w]+):hover\{opacity:1\}\n\1:focus/,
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
  const invalidPattern = src.replace('hover: 2', '\n      ":hover": 2');
  fs.writeFileSync(h.src('src/cond.js'), invalidPattern);
  const [pattern] = diagnostics(() => h.full({ definition: renamed }));
  expect(pattern).toMatchObject({
    rule: 'patterns.raw-condition-key',
    location: { file: h.src('src/cond.js'), line: 4, column: 7 },
    context: { conditionPath: ['wide', ':hover'] },
  });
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
