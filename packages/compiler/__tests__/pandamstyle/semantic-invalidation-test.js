/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { baseDefinition, compiler } = require('./metadata-helpers');
const { emptyMutation } = require('./agent-helpers');

function open(definition, create = compiler.createPublicProjectSession) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-invalidation-'));
  fs.mkdirSync(path.join(rootDir, 'src'));
  fs.writeFileSync(
    path.join(rootDir, 'src/page.js'),
    'export const page = 1;\n',
  );
  return create({
    rootDir,
    roots: [path.join(rootDir, 'src')],
    outDir: path.join(rootDir, 'out'),
    definition,
  });
}

async function observe(run) {
  const counts = {};
  const stop = compiler.installPerfCollector({
    addCount(name, n = 1) {
      counts[name] = (counts[name] ?? 0) + n;
    },
    addDuration() {},
    addParse() {},
    sampleMemory() {},
  });
  try {
    const result = await run();
    return { result, count: (name) => counts[name] ?? 0 };
  } finally {
    stop();
  }
}

async function initialize(session) {
  const { revision } = await session.initialize();
  return session.validate(revision);
}

const edit = async (session, rev, changes) => {
  const { revision } = await session.applyChanges({
    ...emptyMutation(rev),
    ...changes,
  });
  return session.validate(revision);
};

async function files(session, { revision, ok }) {
  expect(ok).toBe(true);
  const { files: members } = await session.readGeneratedArtifacts(revision);
  return Object.fromEntries(
    members.map(({ kind, content }) => [kind, content]),
  );
}

async function discovery(session) {
  const binding = await compiler.createAgentBinding({
    session,
    initialize: false,
  });
  const status = await binding.dispatch(
    { protocolVersion: 1, operation: 'session.status', input: {} },
    { capability: binding.mintCapability({ grants: ['consult'] }) },
  );
  return status.identities.discovery?.digest;
}

function work(measured) {
  return {
    builds: measured.count('design_system_builds'),
    refreshes: measured.count('design_system_semantic_refreshes'),
    tokens: measured.count('ds_token_compilations'),
    recipes: measured.count('ds_recipe_style_compilations'),
    styles: measured.count('style_compilations'),
    exampleStyles: measured.count('metadata_example_style_compilations'),
    examples: measured.count('metadata_example_validations'),
  };
}

test.each([0, 1, 3])(
  'AC2 BV-4: %i examples are counted separately from recompilation',
  async (examples) => {
    const initial = baseDefinition();
    const next = baseDefinition();
    next.tokens.colors.paper.meta = {
      description: 'Paper for a surface.',
      ...(examples === 0
        ? {}
        : {
            examples: Array.from({ length: examples }, () => ({
              property: 'color',
            })),
          }),
    };
    const session = open(initial);
    const fresh = open(next);
    try {
      const first = await initialize(session);
      const before = await files(session, first);
      const measured = await observe(() =>
        edit(session, first.revision, { definition: next }),
      );
      const after = await files(session, measured.result);
      expect(after).toEqual(await files(fresh, await initialize(fresh)));
      expect(after.css).toBe(before.css);
      expect(after['design-module']).toBe(before['design-module']);
      expect(after.declarations).not.toBe(before.declarations);
      // Kept downstream meaning and bytes have already been checked above.
      // Compiling and throwing away rules would still fail these assertions.
      expect(work(measured)).toEqual({
        builds: 0,
        refreshes: 1,
        tokens: 0,
        recipes: 0,
        styles: examples,
        exampleStyles: examples,
        examples,
      });
      expect(measured.count('files_recompiled')).toBe(0);
    } finally {
      await session.close();
      await fresh.close();
    }
  },
);

test('reuse successful condition trees only for an equivalent graph', async () => {
  const definition = baseDefinition();
  const session = open(definition);
  try {
    const initial = await observe(() => initialize(session));
    expect(initial.count('condition_parses')).toBe(2);
    let revision = initial.result.revision;
    const { wide, hover } = definition.conditions;
    const both = { all: ['wide', 'hover'] };
    for (const [conditions, parses] of [
      [{ wide, hover }, 0],
      [{ hover, wide }, 0],
      [{ wide, hover, both }, 2],
      [{ wide, hover: ':focus', both }, 2],
      [{ wide, hover }, 2],
      [{}, 0],
      [{ hover }, 1],
    ]) {
      const next = baseDefinition();
      next.tokens.spacing.md.value = '13px';
      next.conditions = conditions;
      const base = revision;
      const measured = await observe(() =>
        edit(session, base, { definition: next }),
      );
      revision = measured.result.revision;
      expect(measured.count('condition_parses')).toBe(parses);
      expect(measured.count('condition_key_probes')).toBe(0);
      const fresh = open(next);
      try {
        expect(await files(session, measured.result)).toEqual(
          await files(fresh, await initialize(fresh)),
        );
      } finally {
        await fresh.close();
      }
    }
    const invalid = baseDefinition();
    invalid.conditions = { hover: { selector: ':hover', all: undefined } };
    const bad = await edit(session, revision, { definition: invalid });
    const fresh = open(invalid);
    try {
      expect(bad.ok).toBe(false);
      expect(bad.diagnostics).toEqual((await initialize(fresh)).diagnostics);
    } finally {
      await fresh.close();
    }
  } finally {
    await session.close();
  }
});

test('artifact reads, candidate binding and publication serialize once per revision', async () => {
  const session = open(baseDefinition());
  let checked = await initialize(session);
  try {
    for (const value of ['16px', '17px']) {
      const definition = baseDefinition();
      definition.tokens.spacing.md.value = value;
      if (value !== '16px')
        checked = await edit(session, checked.revision, { definition });
      const revision = checked.revision;
      const measured = await observe(async () => {
        const first = await session.readGeneratedArtifacts(revision);
        const text = first.files.find(
          (file) => file.kind === 'manifest',
        ).content;
        expect(text).toBe(JSON.stringify(JSON.parse(text), null, 2) + '\n');
        await session.readGeneratedArtifacts(revision);
        await session.compile(revision);
      });
      expect(measured.count('manifest_serializations')).toBe(1);
      if (value === '17px')
        expect(measured.count('property_document_serializations')).toBe(0);
    }
  } finally {
    await session.close();
  }
});

test('property projections survive token edits and follow approval and category changes', async () => {
  const definition = baseDefinition();
  definition.propertyDomains = { width: { values: ['100%', 'auto'] } };
  const session = open(definition);
  try {
    const initial = await observe(() => initialize(session));
    expect(initial.count('composite_manifest_builds')).toBe(36);
    expect(initial.count('composite_type_builds')).toBe(36);
    expect(initial.count('property_literal_builds')).toBe(1);
    let revision = initial.result.revision;
    const changed = baseDefinition();
    changed.tokens.spacing.md.value = '18px';
    const approved = {
      ...changed,
      propertyDomains: definition.propertyDomains,
    };
    const category = {
      ...approved,
      tokens: { ...approved.tokens, sizes: { panel: { value: '13px' } } },
    };
    for (const [next, sameTable] of [
      [approved, true],
      [category, true],
      [approved, true],
      [changed, false],
      [approved, false],
    ]) {
      const base = revision;
      const measured = await observe(() =>
        edit(session, base, { definition: next }),
      );
      revision = measured.result.revision;
      if (sameTable) {
        for (const name of [
          'property_type_builds',
          'composite_type_builds',
          'composite_manifest_builds',
          'property_literal_builds',
        ])
          expect(measured.count(name)).toBe(0);
      }
      const fresh = open(next);
      try {
        expect(await files(session, measured.result)).toEqual(
          await files(fresh, await initialize(fresh)),
        );
      } finally {
        await fresh.close();
      }
    }
  } finally {
    await session.close();
  }
});

const matrix = [
  [
    'add empty public metadata',
    (d) => {
      d.tokens.colors.paper.meta = {};
    },
    true,
    true,
  ],
  [
    'add private metadata',
    (d) => {
      d.tokens.colors.ink.meta = {};
    },
    false,
    true,
  ],
  [
    'edit a public value',
    (d) => {
      d.tokens.colors.paper.value = '#eeeeee';
    },
    false,
    false,
  ],
  [
    'edit a private value',
    (d) => {
      d.tokens.colors.ink.value = '#272033';
    },
    false,
    false,
  ],
  [
    'retarget a consumer alias',
    (d) => {
      d.tokens.colors.text.primary.ref = 'colors.paper';
    },
    true,
    false,
  ],
  [
    'retarget a recipe style mark',
    (d) => {
      d.recipes.button.base.color = compiler.token('colors.paper');
    },
    false,
    false,
  ],
  [
    'publish a private token',
    (d) => {
      d.tokens.colors.ink.visibility = 'public';
    },
    true,
    false,
  ],
  [
    'publish a private recipe',
    (d) => {
      d.recipes.zzsecret.visibility = 'public';
    },
    true,
    false,
  ],
  [
    'add public vocabulary',
    (d) => {
      d.tokens.colors.extra = { value: '#efefef' };
    },
    true,
    false,
  ],
  [
    'add private vocabulary',
    (d) => {
      d.tokens.colors.extra = { value: '#efefef', visibility: 'private' };
    },
    false,
    false,
  ],
  [
    'add a variant named meta',
    (d) => {
      d.recipes.button.variants.tone.meta = {};
    },
    true,
    false,
  ],
  [
    'replace a recipe style',
    (d) => {
      d.recipes.button.base = { display: 'block' };
    },
    false,
    false,
  ],
  [
    'reorder token groups',
    (d) => {
      d.tokens = { colors: d.tokens.colors, spacing: d.tokens.spacing };
    },
    false,
    false,
  ],
  [
    'change a theme override value',
    (d) => {
      d.themes.dark.tokens.colors.paper.value = '#eeffee';
    },
    false,
    false,
    (d) => {
      d.themes.dark.tokens.colors = { paper: { value: '#eeeeee' } };
    },
  ],
  [
    'make a theme override equal to its base',
    (d) => {
      d.themes.dark.tokens.colors.paper.value = d.tokens.colors.paper.value;
    },
    true,
    false,
    (d) => {
      d.themes.dark.tokens.colors = { paper: { value: '#eeeeee' } };
    },
  ],
];

describe.each(['definition', 'config.definition'])(
  'projection invalidation via %s',
  (route) => {
    test.each(matrix)(
      '%s',
      async (_title, update, changesDiscovery, refresh, setup = () => {}) => {
        const initial = baseDefinition();
        const next = baseDefinition();
        setup(initial);
        setup(next);
        update(next);
        const session = open(initial);
        const fresh = open(next);
        try {
          const first = await initialize(session);
          const before = await discovery(session);
          const changes =
            route === 'definition'
              ? { definition: next }
              : { config: { definition: next } };
          const measured = await observe(() =>
            edit(session, first.revision, changes),
          );
          expect(await files(session, measured.result)).toEqual(
            await files(fresh, await initialize(fresh)),
          );
          const after = await discovery(session);
          expect(after).toBe(await discovery(fresh));
          expect(after !== before).toBe(changesDiscovery);
          expect(work(measured)).toMatchObject({
            builds: refresh ? 0 : 1,
            refreshes: refresh ? 1 : 0,
          });
        } finally {
          await session.close();
          await fresh.close();
        }
      },
    );
  },
);

test('#161: NaN to Infinity cannot keep the old snapshot', async () => {
  const nan = baseDefinition();
  nan.tokens.spacing.sm.value = NaN;
  const infinity = baseDefinition();
  infinity.tokens.spacing.sm.value = Infinity;
  expect(compiler.definitionFingerprints(nan).compilation).not.toBe(
    compiler.definitionFingerprints(infinity).compilation,
  );
  const session = open(baseDefinition());
  const fresh = open(infinity);
  try {
    const first = await initialize(session);
    expect(await discovery(session)).toBeDefined();
    const invalid = await edit(session, first.revision, { definition: nan });
    expect(invalid).toMatchObject({
      ok: false,
      diagnostics: [
        { code: 'PMS_FORBIDDEN_VALUE', rule: 'value-safety.non-finite' },
      ],
    });
    expect(await discovery(session)).toBeUndefined();
    const measured = await observe(() =>
      edit(session, invalid.revision, { definition: infinity }),
    );
    expect(measured.result.ok).toBe(false);
    expect(measured.result.diagnostics).toEqual(
      (await initialize(fresh)).diagnostics,
    );
    expect(await discovery(session)).toBeUndefined();
    expect(work(measured)).toMatchObject({ builds: 1, refreshes: 0 });
    const recovered = await edit(session, measured.result.revision, {
      definition: baseDefinition(),
    });
    expect(await files(session, recovered)).toBeDefined();
  } finally {
    await session.close();
    await fresh.close();
  }
});

test('a refresh keeps the exact compiled snapshot members while a failed refresh hides them', async () => {
  const session = open(baseDefinition(), compiler.createProjectSession);
  try {
    session.applyChanges();
    expect(session.validate().ok).toBe(true);
    const previous = session._currentDesignSystemSnapshot();
    const next = baseDefinition();
    next.tokens.colors.paper.meta = { description: 'Paper.' };
    session.applyChanges({ config: { definition: next } });
    expect(session.validate().ok).toBe(true);
    const current = session._currentDesignSystemSnapshot();
    expect(current).not.toBe(previous);
    expect(current.registry).not.toBe(previous.registry);
    for (const key of [
      'compiled',
      'vocabulary',
      'tooling',
      'properties',
      'targets',
      'targetFacts',
    ]) {
      expect(current[key]).toBe(previous[key]);
    }
    next.tokens.colors.paper.meta.examples = [{ property: 'width' }];
    session.applyChanges({ definition: next });
    expect(session.validate().ok).toBe(false);
    expect(session._currentDesignSystemSnapshot()).toBeNull();
    expect(session._designSystemIdentity().registryDigest).toBe(
      current.identity.registryDigest,
    );
  } finally {
    session.close();
  }
});

test('#161: a token mark replaced by its old digest encoding fails, then recovers', async () => {
  const session = open(baseDefinition());
  const next = baseDefinition();
  next.recipes.button.base.color = 'token-ref:colors.text.primary';
  const fresh = open(next);
  try {
    const first = await initialize(session);
    const digest = await discovery(session);
    const invalid = await edit(session, first.revision, { definition: next });
    expect(invalid.ok).toBe(false);
    expect(invalid.diagnostics).toEqual((await initialize(fresh)).diagnostics);
    expect(await discovery(session)).toBeUndefined();
    const retry = await observe(() =>
      edit(session, invalid.revision, { definition: baseDefinition() }),
    );
    expect(await files(session, retry.result)).toBeDefined();
    expect(await discovery(session)).toBe(digest);
    expect(work(retry)).toMatchObject({ builds: 1, refreshes: 0 });
  } finally {
    await session.close();
    await fresh.close();
  }
});

test('invalid metadata on the refresh path withdraws discovery and matches a full build', async () => {
  const next = baseDefinition();
  next.tokens.colors.paper.meta = { examples: [{ property: 'width' }] };
  const session = open(baseDefinition());
  const fresh = open(next);
  try {
    const first = await initialize(session);
    const measured = await observe(() =>
      edit(session, first.revision, { config: { definition: next } }),
    );
    expect(measured.result.ok).toBe(false);
    expect(measured.result.diagnostics).toEqual(
      (await initialize(fresh)).diagnostics,
    );
    expect(await discovery(session)).toBeUndefined();
    expect(work(measured)).toMatchObject({
      builds: 0,
      refreshes: 1,
      examples: 1,
      exampleStyles: 1,
    });
  } finally {
    await session.close();
    await fresh.close();
  }
});

test('ordered public metadata refreshes the declaration block; a private edit reuses it', async () => {
  const initial = baseDefinition();
  initial.tokens.colors.paper.meta = {
    description: 'Paper.',
    usage: ['Surfaces.'],
  };
  const next = baseDefinition();
  next.tokens.colors.paper.meta = {
    usage: ['Surfaces.'],
    description: 'Paper.',
  };
  const session = open(initial);
  const fresh = open(next);
  try {
    const first = await initialize(session);
    const before = await files(session, first);
    const firstDigest = await discovery(session);
    const reordered = await observe(() =>
      edit(session, first.revision, { definition: next }),
    );
    const after = await files(session, reordered.result);
    expect(after).toEqual(await files(fresh, await initialize(fresh)));
    const secondDigest = await discovery(session);
    expect(secondDigest).not.toBe(firstDigest);
    expect(after.declarations).not.toBe(before.declarations);
    expect(reordered.count('generated_types_regenerated')).toBe(0);
    expect(reordered.count('semantics_types_regenerated')).toBe(1);
    next.tokens.colors.ink.meta = { description: 'Private ink.' };
    const privateEdit = await observe(() =>
      edit(session, reordered.result.revision, { definition: next }),
    );
    expect(await discovery(session)).toBe(secondDigest);
    expect(await files(session, privateEdit.result)).toEqual(after);
    expect(privateEdit.count('semantics_types_reused')).toBe(1);
  } finally {
    await session.close();
    await fresh.close();
  }
});

test('shared objects permit exact version reuse but require a full build after a metadata edit', async () => {
  const initial = baseDefinition();
  initial.recipes.card.variants.density.loose =
    initial.recipes.button.variants.tone.neutral;
  const session = open(initial);
  try {
    const first = await initialize(session);
    const unchanged = await observe(() =>
      edit(session, first.revision, { definition: initial }),
    );
    expect(work(unchanged)).toMatchObject({ builds: 0, refreshes: 0 });
    initial.tokens.colors.paper.meta = { description: 'Paper.' };
    const next = await observe(() =>
      edit(session, unchanged.result.revision, { definition: initial }),
    );
    expect(next.result.ok).toBe(true);
    expect(work(next)).toMatchObject({ builds: 1, refreshes: 0 });
  } finally {
    await session.close();
  }
});

test.each([false, true])(
  'configuration fallback builds with metadata change = %s',
  async (metadata) => {
    const session = open(baseDefinition());
    const next = baseDefinition();
    if (metadata) next.tokens.colors.paper.meta = { description: 'Paper.' };
    try {
      const first = await initialize(session);
      const before = await files(session, first);
      const nextConfig = {
        useCSSLayers: true,
        ...(metadata ? { definition: next } : {}),
      };
      const changed = await observe(() =>
        edit(session, first.revision, { config: nextConfig }),
      );
      expect(work(changed)).toMatchObject({ builds: 1, refreshes: 0 });
      expect((await files(session, changed.result)).css).not.toBe(before.css);
    } finally {
      await session.close();
    }
  },
);
