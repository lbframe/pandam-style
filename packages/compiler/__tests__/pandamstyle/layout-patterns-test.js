/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.2 (#69): the patterns that a definition names, what it must approve
 * for them, and the verdicts of the compiler and of the generated types.
 * `pattern-geometry-test.js` compares what they render with plain CSS.
 */

'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');
const { emptyMutation, openAgentProject } = require('./agent-helpers');
const { loadCompiler, openProject } = require('./session-helpers');
const {
  PATTERNS,
  approvalsOf,
  definitionOf,
} = require('./pattern-fixture.cjs');

const c = loadCompiler();
const { token } = c;
const refusalsOf = (run) => {
  try {
    run();
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error.diagnostics;
  }
  return [];
};
const build = (definition, options) => c.buildDesignSystem(definition, options);
const lowered = (system, id, parameters = {}) =>
  system.create({
    x: c.createPatternIR(id, parameters, {
      registry: system.registry,
      refKind: 'author',
    }).declarations,
  });
const cssOf = ({ injected }) =>
  Object.values(injected)
    .map(({ ltr }) => ltr.replace(/\.x\w+/g, ''))
    .join(' ');

const s = token('spacing.s');

test('a definition without the list, or with an empty one, has the five', () => {
  const plain = build(definitionOf(null));
  const empty = build(definitionOf([]));
  expect(Object.keys(plain.manifest.patterns)).toEqual(c.PATTERN_IDS);
  // The same frozen object as in every other project.
  expect(plain.manifest.patterns).toBe(c.PATTERN_CATALOG);
  const outputs = [plain, empty].map((system) => [
    system.registry.registryDigest,
    c.generateDesignSystemModule({ designSystem: system }),
    c.generateDesignSystemDeclarations(system.snapshot),
  ]);
  expect(outputs[1]).toEqual(outputs[0]);
  // Computed at 8461ebb2, before the list, with the same definition. The
  // version and the digest of the property catalog are left out: another
  // property changes both, and nothing else here.
  const text = JSON.stringify(outputs[0]).replace(
    /(catalogVersion\W+)\d+(\W+digest\W+sha256:)[0-9a-f]{64}/g,
    (_, version, digest) => version + digest,
  );
  expect(createHash('sha256').update(text).digest('hex')).toBe(
    '7cc8f94bc21e8db89d1d51129d5747c4aaf4eed46d8852076e00493dc0320966',
  );
});

test('the list is a set: its order and nothing else is free', () => {
  const a = build(definitionOf());
  const b = build({ ...definitionOf(), patterns: [...PATTERNS].reverse() });
  expect(b.registry.registryDigest).toBe(a.registry.registryDigest);
  expect(Object.keys(a.manifest.patterns)).toEqual([
    ...c.PATTERN_IDS,
    ...PATTERNS,
  ]);
  const wrong = [
    [['hstack'], 'pattern-name', 'Use patterns.inline().'],
    [['wrap'], 'pattern-name', "flexWrap: 'wrap'"],
    [['stack'], 'pattern-name', 'The list takes linkOverlay'],
    [['constructor'], 'pattern-name', ''],
    [['__proto__'], 'pattern-name', ''],
    [[1], 'pattern-name', ''],
    [[['bleed']], 'pattern-name', ''],
    [new Array(1), 'pattern-name', ''],
    [['bleed', 'bleed'], 'pattern-duplicate', ''],
    [{ bleed: true }, 'pattern-list', ''],
    ['bleed', 'pattern-list', ''],
    [null, 'pattern-list', ''],
  ];
  for (const [patterns, reason, text] of wrong) {
    const [refusal, ...others] = refusalsOf(() =>
      build({ ...definitionOf([]), patterns }),
    );
    expect(others).toEqual([]);
    expect(refusal).toMatchObject({
      code: 'PMS_INVALID_DEFINITION',
      rule: 'definition.shape',
      context: { reason },
    });
    expect(refusal.message).toContain(text);
  }
});

/** The text of the messages is a repair: it is applied as it is written. */
function entriesOf(refusals, id) {
  const written = {};
  for (const { code, rule, message, context } of refusals) {
    expect([code, rule, context.patternId]).toEqual([
      'PMS_INVALID_PROPERTY_DOMAIN',
      'property-domains.pattern-conflict',
      id,
    ]);
    const entry =
      /Write (\w+: \{.*\}) in (propertyDomains)\.$/.exec(message) ??
      /Add (\w+: .*) to ([\w.]+)\.$/.exec(message);
    const own = JSON.parse(vm.runInNewContext(`JSON.stringify({${entry[1]}})`));
    const [place, category] = entry[2].split('.');
    written[place] ??= {};
    if (category == null) Object.assign(written[place], own);
    else written[place][category] = own;
  }
  return written;
}
const withEntries = (definition, written) => {
  const repaired = { ...definition };
  for (const [place, own] of Object.entries(written))
    repaired[place] = { ...definition[place], ...own };
  return repaired;
};

test.each(PATTERNS)(
  '%s without its approvals is refused with the entries to write',
  (id) => {
    const full = definitionOf([id]);
    expect(() => build(full)).not.toThrow();
    const bare = {
      systemId: full.systemId,
      patterns: [id],
      tokens: {
        spacing: full.tokens.spacing,
        sizes: full.tokens.sizes,
      },
      conditions: { cardWide: full.conditions.cardWide },
    };
    const refusals = refusalsOf(() => build(bare));
    if (id === 'visuallyHidden') {
      expect(refusals).toEqual([]);
      return;
    }
    const written = entriesOf(refusals, id);
    const sorted = (domains) =>
      Object.fromEntries(
        Object.entries(domains).map(([property, { values, tokens }]) => [
          property,
          [[...values].sort(), tokens],
        ]),
      );
    expect(sorted(written.propertyDomains)).toEqual(sorted(approvalsOf([id])));
    const repaired = withEntries(bare, written);
    expect(() => build(repaired)).not.toThrow();
  },
);

test.each([
  ['no token', {}],
  ['spacing tokens alone', { spacing: { s: { value: '7px' } } }],
])('with %s, the entries to write are complete', (_, tokens) => {
  for (const id of PATTERNS) {
    const bare = { systemId: 'bare', tokens, patterns: [id] };
    const written = entriesOf(
      refusalsOf(() => build(bare)),
      id,
    );
    if (id === 'linkOverlay')
      expect(Object.keys(written).sort()).toEqual([
        'conditions',
        'propertyDomains',
        'resources',
        'tokens',
      ]);
    expect(refusalsOf(() => build(withEntries(bare, written)))).toEqual([]);
  }
});

test('an entry of the author stays in the entry to write', () => {
  const [refusal, ...others] = refusalsOf(() =>
    build(
      definitionOf(['divider'], {
        propertyDomains: {
          alignSelf: { values: ['center'] },
        },
      }),
    ),
  );
  expect(others).toEqual([]);
  expect(refusal.message).toContain(
    "Write alignSelf: { values: ['center', 'stretch'] } in propertyDomains.",
  );
  // A name of the definition that has another meaning is no approval.
  for (const [place, own] of [
    ['conditions', { before: '::after' }],
    ['resources', { empty: { kind: 'content', value: ['x'] } }],
    [
      'resources',
      { empty: { kind: 'content', value: [''], visibility: 'private' } },
    ],
    ['tokens', { zIndices: { above: { value: 0 } } }],
  ]) {
    const definition = definitionOf(['linkOverlay']);
    const refusals = refusalsOf(() =>
      build({ ...definition, [place]: { ...definition[place], ...own } }),
    );
    expect(refusals.map(({ rule }) => rule)).toEqual([
      'property-domains.pattern-conflict',
    ]);
  }
});

const system = build(definitionOf());
const ACCEPTED = [
  [
    'linkOverlay',
    {},
    '::before{content:""} ::before{position:absolute} ::before{inset:0}',
  ],
  ['linkOverlay', { part: 'root' }, '{position:relative} {isolation:isolate}'],
  ['queryContainer', {}, '{container-type:inline-size}'],
  [
    'queryContainer',
    { name: 'card' },
    '{container-type:inline-size} {container-name:card}',
  ],
  ['bleed', {}, ''],
];
test.each(ACCEPTED)('%s %j', (id, parameters, css) => {
  expect(cssOf(lowered(system, id, parameters))).toBe(css);
});

test('a hidden element has all its declarations under the named condition', () => {
  const always = cssOf(lowered(system, 'visuallyHidden'));
  expect(always).toBe(
    '{position:absolute} {width:1px} {height:1px} {overflow:hidden} {clip-path:inset(50%)} {white-space:nowrap}',
  );
  expect(cssOf(lowered(system, 'visuallyHidden', { when: 'unfocused' }))).toBe(
    always.replaceAll('{', ':not(:focus-within){'),
  );
});

test('a bleed is the padding token with the other sign, in every theme', () => {
  const variable = system.varsByToken['spacing.s'];
  expect(
    cssOf(lowered(system, 'bleed', { inline: { base: s, wide: s }, block: s })),
  ).toBe(
    [
      `{margin-inline:calc(-1 * ${variable})}`,
      `@media (min-width: 48rem){{margin-inline:calc(-1 * ${variable})}}`,
      `{margin-block:calc(-1 * ${variable})}`,
    ].join(' '),
  );
  const two = build(
    definitionOf(['bleed'], {
      tokens: {
        spacing: {
          m: { value: '1px' },
          n: { value: '-1px' },
          two: { value: '4px 8px' },
        },
      },
    }),
  );
  for (const name of ['spacing.n', 'spacing.two', 'spacing.absent'])
    expect(
      refusalsOf(() => lowered(two, 'bleed', { inline: token(name) })),
    ).toHaveLength(1);
  // The form is a value of the patterns, not one of a page.
  const forged = refusalsOf(() =>
    c.compileStyles({
      registry: system.registry,
      varsByToken: system.varsByToken,
      namespaces: {
        x: { marginInline: ['$negative', c.mintTokenRef('spacing.s')] },
      },
      refKind: 'compiler',
    }),
  );
  expect(forged.map(({ code }) => code)).toEqual(['PMS_FORBIDDEN_VALUE']);
});

test('a later style replaces a declaration of a pattern, and null removes it', () => {
  const { props } = require('../../../core/src/index.js');
  const { toStyleRef } = require('../../src/artifacts/javascript/refs');
  const box = lowered(system, 'container', { size: token('sizes.page') });
  const own = system.create({
    x: { maxInlineSize: token('sizes.wide'), boxSizing: null },
  });
  const refOf = ({ compiled }) =>
    toStyleRef(compiled.x, system.registry.systemId);
  const classes = props(refOf(box), refOf(own)).className.split(' ');
  const rules = { ...box.injected, ...own.injected };
  const css = classes.map((name) => rules[name]?.ltr ?? name).join(' ');
  expect(css).not.toContain('box-sizing');
  expect(css).toContain(system.varsByToken['sizes.wide']);
  expect(css).not.toContain(system.varsByToken['sizes.page']);
});

test('a recipe takes every pattern through patternStyles', () => {
  const recipes = {
    card: {
      slots: PATTERNS,
      base: Object.fromEntries(
        PATTERNS.map((id) => [
          id,
          c.patternStyles(
            id,
            id === 'bleed'
              ? { inline: s }
              : id === 'visuallyHidden'
                ? { when: 'wide' }
                : {},
          ),
        ]),
      ),
      variants: {
        links: {
          on: {
            linkOverlay: c.patternStyles('linkOverlay', { part: 'above' }),
          },
        },
      },
    },
  };
  const inRecipe = build({ ...definitionOf(), recipes });
  const css = inRecipe.renderCss();
  for (const id of PATTERNS)
    for (const rule of Object.values(
      lowered(
        inRecipe,
        id,
        id === 'bleed'
          ? { inline: s }
          : id === 'visuallyHidden'
            ? { when: 'wide' }
            : {},
      ).injected,
    ))
      expect(css).toContain(rule.ltr);
  // The policy reads the names that `patternStyles` cannot know.
  for (const [id, parameters, code] of [
    ['visuallyHidden', { when: 'absent' }, 'PMS_UNKNOWN_CONDITION'],
    ['queryContainer', { name: 'absent' }, 'PMS_UNSUPPORTED_PROPERTY'],
  ]) {
    const [refusal] = refusalsOf(() =>
      build({
        ...definitionOf(),
        recipes: { x: { base: c.patternStyles(id, parameters) } },
      }),
    );
    expect([code, 'PMS_FORBIDDEN_VALUE']).toContain(refusal.code);
  }
});

// [the call, accepted, the code of the refusal]
const CALLS = [
  ['patterns.linkOverlay()', true],
  ["patterns.linkOverlay({ part: 'above' })", true],
  ["patterns.linkOverlay({ part: 'top' })", false],
  ["patterns.linkOverlay({ part: { base: 'root' } })", false],
  ["patterns.container({ size: token('sizes.page') })", true],
  [
    "patterns.container({ size: { base: token('sizes.page'), wide: token('sizes.wide') }, gutter: token('spacing.s') })",
    true,
  ],
  ["patterns.container({ size: 'none' })", false],
  ["patterns.container({ size: '300px' })", false],
  ["patterns.container({ size: token('spacing.s') })", false],
  ["patterns.container({ width: token('sizes.page') })", false],
  ["patterns.queryContainer({ name: 'card' })", true],
  ["patterns.queryContainer({ name: 'cards' })", false],
  ["patterns.queryContainer({ name: { wide: 'card' } })", false],
  [
    "patterns.divider({ orientation: { base: 'horizontal', wide: 'vertical' } })",
    true,
  ],
  [
    "patterns.divider({ thickness: token('borderWidths.thick'), color: token('colors.line') })",
    true,
  ],
  ["patterns.divider({ orientation: 'diagonal' })", false],
  ["patterns.divider({ thickness: '3px' })", false],
  ['patterns.divider({ thickness: 3 })', false],
  [
    "patterns.float({ placement: { base: 'top-end', wide: 'middle-center' }, offsetInline: token('spacing.n') })",
    true,
  ],
  ["patterns.float({ placement: 'center' })", false],
  ["patterns.float({ offsetBlock: { base: token('spacing.s') } })", false],
  // No place uses it: refused all the same.
  [
    "patterns.float({ placement: 'top-center', offsetInline: token('spacing.absent') })",
    false,
  ],
  ["patterns.bleed({ inline: { wide: token('spacing.s') } })", true],
  ["patterns.bleed({ inline: '-8px' })", false],
  ["patterns.bleed({ start: token('spacing.s') })", false],
  ["patterns.visuallyHidden({ when: 'unfocused' })", true],
  ["patterns.visuallyHidden({ when: 'focused' })", false],
  ["patterns.visuallyHidden({ when: 'base' })", false],
  ["patterns.visuallyHidden({ __proto__: { when: 'wide' } } as never)", false],
  ["patterns.visuallyHidden({ ['constructor']: 'wide' })", false],
  ["patterns.hstack({ gap: token('spacing.s') })", false],
  ['patterns.divider({ orientation: null })', false],
];
const IMPORTS =
  "import { patterns, token } from '../generated/design.pandamstyle';\n";
const lineOf = ([call], index) => `export const v${index} = ${call};\n`;

const PAGE = 'src/calls.ts';
/** A project whose only page holds these lines. */
function openPage(lines) {
  const fixture = openProject('valid');
  fs.rmSync(fixture.src('src'), { recursive: true });
  fs.mkdirSync(fixture.src('src'));
  fs.writeFileSync(fixture.src(PAGE), IMPORTS + lines.join(''));
  return fixture;
}
const linesOf = (diagnostics) =>
  [...new Set(diagnostics.map(({ location }) => location?.line ?? null))].sort(
    (a, b) => a - b,
  );

test('the types and the compiler agree on each call, and a refusal has its line', async () => {
  const fixture = openPage(CALLS.filter(([, ok]) => ok).map(lineOf));
  const definition = { ...definitionOf(), recipes: {} };
  const session = fixture.openPublicSession({ definition });
  try {
    const { revision } = await session.initialize();
    expect((await session.validate(revision)).diagnostics).toEqual([]);
    await session.compile(revision);
  } finally {
    await session.close();
  }
  fs.writeFileSync(fixture.src(PAGE), IMPORTS + CALLS.map(lineOf).join(''));
  const core = path.join(fixture.src('..'), 'node_modules/@pandamstyle/core');
  if (!fs.existsSync(core))
    fs.symlinkSync(path.resolve(__dirname, '../../../core'), core, 'dir');
  const refused = CALLS.flatMap(([, ok], index) => (ok ? [] : [index + 2]));
  const tsc = spawnSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      ...['--noEmit', '--strict', '--skipLibCheck', '--target', 'es2022'],
      ...['--module', 'nodenext', '--moduleResolution', 'nodenext'],
      fixture.src(PAGE),
    ],
    { encoding: 'utf8' },
  );
  const typed = new Set(
    [...tsc.stdout.matchAll(/calls\.ts\((\d+),/g)].map(([, at]) => Number(at)),
  );
  // What no type can say, or what `as never` hides.
  const untyped = CALLS.flatMap(([call], index) =>
    call.includes('never') ? [index + 2] : [],
  );
  expect([...typed]).toEqual(refused.filter((at) => !untyped.includes(at)));

  const all = fixture.openPublicSession({ definition });
  try {
    const { revision } = await all.initialize();
    const { ok, diagnostics } = await all.validate(revision);
    expect(ok).toBe(false);
    expect(linesOf(diagnostics)).toEqual(refused);
  } finally {
    await all.close();
  }
}, 60000);

/** Every generated file but those that name a revision. */
const filesOf = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .filter((name) => /\.(?:css|js|ts)$|^manifest\.json$/.test(name))
    .sort()
    .map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]);

test('a token in place of a default stays one plain value', async () => {
  const { registry } = build(definitionOf(['divider']));
  const thickness = token('borderWidths.thick');
  expect(
    c.createPatternIR('divider', { thickness }, { registry, refKind: 'author' })
      .declarations.borderWidth,
  ).toBe(thickness);
  // A session copies the definition, and refuses what is no plain data.
  const session = openPage([
    "export const line = patterns.divider({ thickness: token('borderWidths.thick') });\n",
  ]).openPublicSession({
    definition: {
      ...definitionOf(['divider']),
      recipes: { rule: { base: c.patternStyles('divider', { thickness }) } },
    },
  });
  try {
    const { revision } = await session.initialize();
    expect((await session.validate(revision)).diagnostics).toEqual([]);
  } finally {
    await session.close();
  }
});

/** A session that follows edits, and compares each one with a cold build. */
async function editing(fixture, first) {
  const session = fixture.openPublicSession({ definition: first });
  let { revision } = await session.initialize();
  await session.compile(revision);
  const publish = async (definition, lines) => {
    if (lines != null)
      fs.writeFileSync(fixture.src(PAGE), IMPORTS + lines.join(''));
    ({ revision } = await session.applyChanges({
      ...emptyMutation(revision),
      definition,
    }));
    const verdict = await session.validate(revision);
    if (verdict.ok) await session.compile(revision);
    return verdict;
  };
  const accept = async (definition, lines) => {
    expect((await publish(definition, lines)).diagnostics).toEqual([]);
    const clean = openPage([]);
    fs.copyFileSync(fixture.src(PAGE), clean.src(PAGE));
    const cold = clean.openPublicSession({ definition });
    try {
      const { revision: only } = await cold.initialize();
      await cold.validate(only);
      await cold.compile(only);
      expect(filesOf(fixture.outDir)).toEqual(filesOf(clean.outDir));
    } finally {
      await cold.close();
    }
  };
  return { accept, publish, session };
}

test('an edit of the list is a cold build, and a used pattern cannot leave it', async () => {
  const line =
    "export const line = patterns.divider({ orientation: 'vertical' });\n";
  const other =
    "export const row = patterns.inline({ gap: token('spacing.s') });\n";
  const fixture = openPage([other]);
  const of = (patterns, change = {}) => ({
    ...definitionOf(PATTERNS, change),
    patterns,
    recipes: {},
  });
  const { accept, publish, session } = await editing(fixture, of([]));
  try {
    const without = filesOf(fixture.outDir);
    await accept(of(['divider']));
    await accept(of(['divider']), [other, line]);
    expect(filesOf(fixture.outDir).join('')).toContain('border-inline-start');
    // The names of a parameter follow the definition.
    const query =
      "export const query = patterns.queryContainer({ name: 'card' });\n";
    await accept(of(['queryContainer', 'divider']), [query, other, line]);
    const renamed = of(['queryContainer', 'divider'], {
      propertyDomains: { containerName: { values: ['panel'] } },
    });
    renamed.conditions = {
      ...renamed.conditions,
      cardWide: '@container panel (min-inline-size: 250px)',
    };
    const kept = filesOf(fixture.outDir);
    const refusal = await publish(renamed);
    expect(refusal.ok).toBe(false);
    expect(linesOf(refusal.diagnostics)).toEqual([2]);
    expect(filesOf(fixture.outDir)).toEqual(kept);

    const removed = await publish(of([]), [other, line]);
    expect(removed.ok).toBe(false);
    expect(removed.diagnostics.map(({ code }) => code)).toEqual([
      'PMS_UNKNOWN_PATTERN',
    ]);
    expect(linesOf(removed.diagnostics)).toEqual([3]);
    expect(removed.diagnostics[0].message).toContain("patterns: ['divider']");
    expect(filesOf(fixture.outDir)).toEqual(kept);
    await accept(of([]), [other]);
    expect(filesOf(fixture.outDir)).toEqual(without);
  } finally {
    await session.close();
  }
}, 120000);

test('an edit of a pattern in a responsive recipe is a cold build', async () => {
  const thick = token('borderWidths.thick');
  const imported =
    "import { recipes } from '../generated/design.pandamstyle';\n";
  const lines = [
    imported,
    "export const rule = recipes.rule({ side: { base: 'on', wide: 'off' } });\n",
  ];
  const fixed = [
    imported,
    "export const rule = recipes.rule({ side: 'on' });\n",
  ];
  const own =
    "export const own = patterns.divider({ orientation: 'vertical' });\n";
  const of = (responsive, parameters, patterns = []) => ({
    ...definitionOf(PATTERNS),
    patterns,
    recipes: {
      rule: {
        ...(responsive == null ? {} : { responsive }),
        variants: {
          side: {
            on: c.patternStyles('divider', parameters),
            off: c.patternStyles('bleed', { inline: s }),
          },
        },
      },
    },
  });
  const fixture = openPage(fixed);
  const { accept, publish, session } = await editing(fixture, of(null, {}));
  try {
    const first = filesOf(fixture.outDir);
    const sheets = new Set([first.join()]);
    for (const [definition, page] of [
      [of(['wide'], {})],
      [of(['wide'], {}), lines],
      [of(['wide'], { thickness: thick })],
      [of(['wide'], { orientation: { narrow: 'vertical' } })],
      [of(['wide'], {}, ['divider']), [...lines, own]],
    ]) {
      await accept(definition, page);
      sheets.add(filesOf(fixture.outDir).join());
    }
    expect(sheets.size).toBe(6);
    // The page still selects by width, and still calls the pattern.
    const kept = filesOf(fixture.outDir);
    const refusal = await publish(of(null, {}));
    expect(linesOf(refusal.diagnostics)).toEqual([3, 4]);
    expect(filesOf(fixture.outDir)).toEqual(kept);
    await accept(of(null, {}), fixed);
    expect(filesOf(fixture.outDir)).toEqual(first);
  } finally {
    await session.close();
  }
}, 120000);

test('the reference names the properties that need an approval', () => {
  const page = fs.readFileSync(
    path.join(__dirname, '../../../../docs/reference/layout-patterns.md'),
    'utf8',
  );
  const system = build(definitionOf([]));
  const refused = {
    flexWrap: 'wrap',
    objectFit: 'cover',
    gridColumn: '1 / -1',
  };
  expect(page).toContain(
    `${Object.keys(refused)
      .map((name) => `\`${name}\``)
      .join(', ')
      .replace(/, (?=[^,]*$)/, ' and ')} exist once`,
  );
  for (const [property, value] of Object.entries({
    ...refused,
    justifySelf: 'stretch',
  })) {
    const [refusal] = refusalsOf(() =>
      system.create({ x: { [property]: value } }),
    );
    expect(refusal.context.property).toBe(property);
    expect(refusal.message).toContain(property);
  }
  expect(
    refusalsOf(() =>
      system.create({
        x: { flex: 1, flexShrink: 0, overflow: 'hidden', width: '100%' },
        y: { blockSize: 'auto', marginInline: 'auto' },
      }),
    ),
  ).toEqual([]);
});

test('an edit of the list or of a queried name changes the unit of that pattern', async () => {
  const fixture = openPage([
    "export const query = patterns.queryContainer({ name: 'card' });\n",
  ]);
  const definition = {
    ...definitionOf(PATTERNS),
    patterns: ['queryContainer'],
    recipes: {},
  };
  const session = fixture.openPublicSession({ definition });
  let { revision } = await session.initialize();
  expect((await session.validate(revision)).diagnostics).toEqual([]);
  await session.compile(revision);
  const changedBy = async (next) => {
    const counts = {};
    const stop = c.installPerfCollector({
      addCount(name, n = 1) {
        counts[name] = (counts[name] ?? 0) + n;
      },
      addDuration() {},
      addParse() {},
      sampleMemory() {},
    });
    try {
      ({ revision } = await session.applyChanges({
        ...emptyMutation(revision),
        definition: next,
      }));
      expect((await session.validate(revision)).diagnostics).toEqual([]);
      await session.compile(revision);
    } finally {
      stop();
    }
    return counts.semantic_units_changed ?? 0;
  };
  try {
    const listed = { ...definition, patterns: ['queryContainer', 'bleed'] };
    expect(await changedBy(listed)).toBe(1);
    // The unit of the property domains.
    const propertyDomains = {
      ...listed.propertyDomains,
      containerName: { values: ['card', 'side'] },
    };
    expect(await changedBy({ ...listed, propertyDomains })).toBe(1);
    // The unit of the conditions, and the pattern that takes the new name.
    const conditions = {
      ...listed.conditions,
      sideWide: '@container side (min-inline-size: 250px)',
    };
    expect(await changedBy({ ...listed, propertyDomains, conditions })).toBe(2);
  } finally {
    await session.close();
  }
});

test('a pattern that a project does not have says what to write', () => {
  const plain = build(definitionOf(null));
  const messageOf = (id) => refusalsOf(() => lowered(plain, id))[0].message;
  expect(messageOf('divider')).toContain(
    "The definition adds it with patterns: ['divider'].",
  );
  expect(messageOf('cq')).toContain('patterns.queryContainer()');
  for (const id of [
    'flex',
    'vstack',
    'hstack',
    'spacer',
    'square',
    'circle',
    'aspectRatio',
    'gridItem',
    'wrap',
  ])
    expect(messageOf(id)).toMatch(/^Unknown pattern\. (?:Use|Write) /);
  expect(messageOf('masonry')).toBe(
    'Unknown pattern. Inspect the declared patterns: stack, inline, center, grid, box.',
  );
});

test('the agent operations answer with the patterns of the project', async () => {
  const project = await openAgentProject();
  const queried = async (rev) => {
    const response = await project.dispatch(
      'query',
      { rev, filter: { kinds: ['pattern'] } },
      { view: 'detail' },
    );
    return response.result.page.records.map(({ entity }) => entity.pattern);
  };
  try {
    const five = [...c.PATTERN_IDS].sort();
    expect((await queried(await project.revision())).sort()).toEqual(five);
    const definition = project.definition();
    definition.patterns = ['float', 'visuallyHidden'];
    definition.propertyDomains = {
      ...definition.propertyDomains,
      ...approvalsOf(['float']),
      inlineSize: { values: ['auto', '0'] },
      blockSize: { values: ['auto', '0'] },
    };
    definition.meta = {
      ...definition.meta,
      patterns: { float: { usage: ['The count on a button.'] } },
    };
    await project.session.applyChanges({
      ...emptyMutation(await project.revision()),
      definition,
    });
    const rev = await project.revision();
    expect((await queried(rev)).sort()).toEqual(
      [...five, 'float', 'visuallyHidden'].sort(),
    );
    const describe = async (pattern) =>
      project.dispatch(
        'describe',
        { rev, entity: { kind: 'address', address: { pattern } } },
        { view: 'detail' },
      );
    const described = await describe('float');
    expect(described.outcome).toBe('success');
    const text = JSON.stringify(described.result);
    expect(text).toContain('top-end');
    expect(text).toContain('offsetInline');
    expect(text).toContain('The count on a button.');
    // A pattern that only another definition names is an unknown name.
    expect((await describe('divider')).outcome).not.toBe('success');
    const context = await project.dispatch(
      'context',
      {
        rev,
        task: {
          entities: [{ kind: 'address', address: { pattern: 'float' } }],
        },
        level: 'contract',
        budget: { bytes: 100000 },
      },
      { view: 'detail' },
    );
    expect(context.outcome).toBe('success');
    expect(JSON.stringify(context.result)).toContain('"pattern":"float"');
  } finally {
    await project.close();
  }
});

test('metadata is for the patterns of the project', () => {
  const meta = { patterns: { divider: { usage: ['Between two groups.'] } } };
  const system = build({ ...definitionOf(['divider']), meta });
  expect(JSON.stringify(system.registry.semantics)).toContain(
    'Between two groups.',
  );
  // As an unknown name, also in a project without the list.
  for (const patterns of [['bleed'], [], null])
    expect(
      refusalsOf(() => build({ ...definitionOf(patterns), meta })).map(
        ({ rule }) => rule,
      ),
    ).toEqual(['metadata.unknown-child']);
});

test.each([
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
])('the style mode %s', (mode) => {
  const system = build(definitionOf(), { styleResolution: mode });
  for (const [id, parameters] of ACCEPTED)
    expect(() => lowered(system, id, parameters)).not.toThrow();
});
