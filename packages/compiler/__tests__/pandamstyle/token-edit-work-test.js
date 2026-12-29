/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The work of a token edit (#509). It is counted, never timed: a recipe is
 * lowered again only when its style or an engine option changes, and a semantic
 * unit is hashed once. After every edit the outputs and the diagnostics are
 * those of a new session on the same definition.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadCompiler } = require('./session-helpers');
const { emptyMutation } = require('./agent-helpers');

const compiler = loadCompiler();
const T = compiler.token;

const definition = () => ({
  systemId: 'token-edit@1',
  tokens: {
    spacing: { sm: { value: '8px' }, md: { value: '16px' } },
    colors: {
      ink: { value: '#172033', visibility: 'private' },
      paper: { value: '#ffffff' },
      text: { ref: 'colors.ink' },
    },
    borderWidths: { line: { value: '2px' } },
  },
  themes: { dark: { tokens: { colors: { paper: { value: '#000000' } } } } },
  conditions: {
    wide: { atRule: '@media (min-width: 48rem)' },
    hover: ':hover',
  },
  resources: {
    quiet: {
      kind: 'declarations',
      value: { color: T('colors.text') },
    },
  },
  recipes: {
    button: {
      base: {
        color: T('colors.text'),
        backgroundColor: { default: T('colors.paper'), hover: T('colors.ink') },
        paddingTop: T('spacing.md'),
        border: [
          {
            borderWidth: T('borderWidths.line'),
            borderStyle: 'solid',
            borderColor: T('colors.text'),
          },
        ],
      },
      variants: {
        size: {
          sm: { paddingTop: T('spacing.sm') },
          md: { _wide: { paddingTop: T('spacing.md') } },
        },
      },
      compoundVariants: [{ size: 'sm', css: { display: 'block' } }],
    },
    card: {
      slots: ['root', 'label'],
      base: { root: { $use: ['$resource', 'quiet'] }, label: {} },
      variants: { density: { compact: { root: { display: 'grid' } } } },
    },
  },
});
const config = { engineOptions: {}, targets: null };

const directories = [];
afterAll(() => {
  for (const directory of directories)
    fs.rmSync(directory, { recursive: true, force: true });
});

function open(initial, options = config) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-token-edit-'));
  directories.push(rootDir);
  fs.mkdirSync(path.join(rootDir, 'src'));
  fs.writeFileSync(
    path.join(rootDir, 'src/page.js'),
    'export const page = 1;\n',
  );
  return compiler.createPublicProjectSession({
    rootDir,
    roots: [path.join(rootDir, 'src')],
    outDir: path.join(rootDir, 'out'),
    definition: initial,
    ...options,
  });
}

/** `run` with the compiler's counters and every text that it hashes. */
async function observe(run) {
  const counts = {};
  const hashed = [];
  const stop = compiler.installPerfCollector({
    addCount(name, n = 1) {
      counts[name] = (counts[name] ?? 0) + n;
    },
    addDuration() {},
    addParse() {},
    sampleMemory() {},
  });
  const prototype = Object.getPrototypeOf(crypto.createHash('sha256'));
  const update = jest.spyOn(prototype, 'update').mockImplementation(function (
    text,
    ...rest
  ) {
    hashed.push(String(text));
    return update.wrapped.call(this, text, ...rest);
  });
  update.wrapped = original;
  try {
    const result = await run();
    return { result, hashed, count: (name) => counts[name] ?? 0 };
  } finally {
    update.mockRestore();
    stop();
  }
}
const original = Object.getPrototypeOf(crypto.createHash('sha256')).update;

async function start(session) {
  const { revision } = await session.initialize();
  return session.validate(revision);
}

async function edit(session, revision, changes) {
  const applied = await session.applyChanges({
    ...emptyMutation(revision),
    ...changes,
  });
  return session.validate(applied.revision);
}

async function outcome(session, { revision, ok, diagnostics }) {
  if (!ok) return { ok, diagnostics };
  const { files } = await session.readGeneratedArtifacts(revision);
  return {
    ok,
    diagnostics,
    files: Object.fromEntries(files.map((file) => [file.kind, file.content])),
  };
}

async function freshOutcome(next, options) {
  const session = open(next, options);
  try {
    return await outcome(session, await start(session));
  } finally {
    await session.close();
  }
}

test('a token value edit lowers no recipe and hashes no semantic unit twice', async () => {
  // Without the resource, whose own body is lowered in every build.
  const withoutResource = () => {
    const { resources: _resources, ...others } = definition();
    others.recipes.card.base.root = {};
    return others;
  };
  const session = open(withoutResource());
  try {
    const first = await observe(() => start(session));
    expect(first.count('atom_contributions')).toBeGreaterThan(0);
    const next = withoutResource();
    next.tokens.spacing.md.value = '18px';
    const measured = await observe(() =>
      edit(session, first.result.revision, { definition: next }),
    );
    expect(measured.result.ok).toBe(true);
    // The policy still reads every recipe style.
    expect(measured.count('ds_recipe_style_compilations')).toBe(
      first.count('ds_recipe_style_compilations'),
    );
    expect(measured.count('atom_contributions')).toBe(0);

    const units = measured.hashed.filter((text) =>
      /^(?:"token-edit@1"$|\{"definitions":|"sha256:)/.test(text),
    );
    expect(units).toHaveLength(3);
    // The catalogue is a constant: only its pairs with the system are hashed.
    expect(
      measured.hashed.filter((text) => text.startsWith('{"parameters":')),
    ).toEqual([]);
    expect(
      measured.hashed.filter((text) => text.startsWith('{"pattern":')),
    ).toHaveLength(5);
  } finally {
    await session.close();
  }
});

// `[title, change, lowers, options, refusal]`. `lowers` says whether the change
// reaches a recipe style that the engine lowers, or one of its options; an edit
// that a recipe refuses has null. The last item is the code of the diagnostic
// that the edit gives.
const EDITS = [
  ['a token value', (d) => (d.tokens.spacing.md.value = '20px'), false],
  [
    'a theme value',
    (d) => (d.themes.dark.tokens.colors.paper.value = '#111111'),
    false,
  ],
  [
    'the reference of a token',
    (d) => (d.tokens.colors.text.ref = 'colors.paper'),
    false,
  ],
  [
    'a value that a recipe refuses',
    (d) => (d.tokens.spacing.md.value = '-4px'),
    null,
    config,
    'PMS_FORBIDDEN_VALUE',
  ],
  [
    'the visibility of a token',
    (d) => (d.tokens.colors.ink.visibility = 'public'),
    false,
  ],
  [
    'the visibility of a recipe',
    (d) => (d.recipes.button.visibility = 'private'),
    false,
  ],
  [
    'a private recipe with a refused value',
    (d) => {
      d.recipes.button.visibility = 'private';
      d.tokens.spacing.md.value = '-4px';
    },
    null,
    config,
    'PMS_FORBIDDEN_VALUE',
  ],
  [
    'widths of one property in two units',
    (d) => {
      d.conditions.tall = { atRule: '@media (min-width: 900px)' };
      d.recipes.button.base.paddingTop = {
        default: T('spacing.md'),
        wide: T('spacing.sm'),
        tall: T('spacing.md'),
      };
    },
    true,
    config,
    'PMS_MIXED_WIDTH_UNITS',
  ],
  [
    'a declaration of a recipe',
    (d) => (d.recipes.button.base.paddingTop = T('spacing.sm')),
    true,
  ],
  [
    'the order of two declarations',
    (d) => {
      const { color, ...others } = d.recipes.button.base;
      d.recipes.button.base = { ...others, color };
    },
    true,
  ],
  [
    'a part of a composite value',
    (d) => (d.recipes.button.base.border[0].borderStyle = 'none'),
    true,
  ],
  [
    'the name of a variant value',
    (d) => {
      const { sm, md } = d.recipes.button.variants.size;
      d.recipes.button.variants.size = { sm, lg: md };
    },
    true,
  ],
  [
    'a compound variant',
    (d) => (d.recipes.button.compoundVariants[0].css.display = 'flex'),
    true,
  ],
  [
    'the CSS of a condition',
    (d) => (d.conditions.hover = ':focus-visible'),
    true,
  ],
  [
    'the order of the conditions',
    ({ conditions, ...d }) => ({
      ...d,
      conditions: { hover: conditions.hover, wide: conditions.wide },
    }),
    false,
  ],
  [
    'the body of a resource that a recipe uses',
    (d) => (d.resources.quiet.value.color = T('colors.paper')),
    true,
  ],
  [
    'a property domain',
    (d) => (d.propertyDomains = { width: { values: ['auto', '100%'] } }),
    false,
  ],
  [
    'a property domain that refuses a recipe',
    (d) =>
      (d.propertyDomains = { backgroundColor: { values: ['transparent'] } }),
    null,
    config,
    'PMS_FORBIDDEN_VALUE',
  ],
  [
    'an engine option',
    () => {},
    true,
    { ...config, engineOptions: { classNamePrefix: 'q' } },
  ],
  [
    'the targets',
    () => {},
    false,
    { ...config, targets: { profiles: ['pandamstyle:default@1'] } },
  ],
];

test.each(
  EDITS.map(
    ([title, change, lowers = null, options = config, refusal = null]) => [
      title,
      change,
      lowers,
      options,
      refusal,
    ],
  ),
)(
  'the edit of %s, and back, gives what a new session gives',
  async (_title, change, lowers, options, refusal) => {
    const next = definition();
    const changed = change(next);
    const target = changed?.systemId === undefined ? next : changed;
    const session = open(definition());
    try {
      let checked = await start(session);
      // The last one changes only a theme value after the edit: what is reused
      // then brings the warnings and the refusals of a new session too.
      const later = {
        ...target,
        themes: {
          dark: { tokens: { colors: { paper: { value: '#222222' } } } },
        },
      };
      for (const [state, stateOptions, expected] of [
        [target, options, lowers],
        [definition(), config, lowers],
        [target, options, lowers],
        [later, options, lowers === null ? null : false],
      ]) {
        const { revision } = checked;
        const measured = await observe(() =>
          edit(session, revision, {
            definition: state,
            ...(options === config ? {} : { config: stateOptions }),
          }),
        );
        checked = measured.result;
        if (expected !== null)
          expect(measured.count('recipe_style_lowerings') > 0).toBe(expected);
        expect(await outcome(session, checked)).toEqual(
          await freshOutcome(state, stateOptions),
        );
      }
      const codes = new Set(checked.diagnostics.map(({ code }) => code));
      expect([...codes]).toEqual(refusal === null ? [] : [refusal]);
    } finally {
      await session.close();
    }
  },
);

test('only the styles of the last build are kept', async () => {
  const session = open(definition());
  const counts = [];
  try {
    let checked = await start(session);
    const without = definition();
    delete without.recipes.button;
    for (const state of [without, definition(), definition()]) {
      state.tokens.spacing.sm.value = `${counts.length + 1}px`;
      const { revision } = checked;
      const measured = await observe(() =>
        edit(session, revision, { definition: state }),
      );
      checked = measured.result;
      counts.push(measured.count('recipe_style_lowerings'));
    }
  } finally {
    await session.close();
  }
  // The removed recipe is lowered again when it returns: base, two sizes and
  // the compound variant.
  expect(counts).toEqual([0, 4, 0]);
});
