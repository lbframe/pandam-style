/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A REVISION THAT WAS NEVER PUBLISHED STILL HAPPENED (issue #321).
 *
 * The claim under test, for any sequence of validated, prepared, aborted,
 * superseded, refused and committed revisions:
 *
 *     published(session) == published(a cold build of the same inputs)
 *
 * for the stylesheet, every other artifact, the recorded digests, the receipt
 * and the CSS source map. A revision that commits after others were skipped
 * only knows what IT recompiled. State that is brought forward at publication
 * has to be compared with the whole revision, or the skipped work is lost and
 * the receipt attests a stylesheet that is missing rules.
 */

'use strict';

jest.autoMockOff();

const { moduleOf, openRig } = require('./skipped-revision-support');

const PAGE = 'src/page.js';
const OTHER = 'src/other.js';
const FILES = {
  [PAGE]: moduleOf("gap: token('spacing.sm')"),
  [OTHER]: moduleOf("textAlign: 'start'"),
};
/** What a page adds in a skipped revision. No other source contributes it. */
const ADDED = 'opacity: 0.37';
const SHARED_IMPORT = "import '../lib/shared';\n";
const REJECTED = "padding: '13px'";

/** Every way a revision can end without being published. */
const ENDINGS = {
  'superseded before validation': async () => {},
  validated: (rig) => rig.validate(),
  prepared: (rig) => rig.prepare(),
  aborted: async (rig) =>
    expect(await rig.abort(await rig.prepare())).toBe(true),
  'refused by the publisher before staging': (rig) => rig.failCommit(),
  'refused by the publisher while staging': (rig) =>
    rig.failCommit('mid-stage'),
  'refused by the publisher after staging': (rig) =>
    rig.failCommit('before-commit'),
};
/** Without the one that needs an artifact to write: a step may change none. */
const RANDOM_ENDINGS = Object.keys(ENDINGS).filter(
  (name) => !/before validation|while staging/.test(name),
);
/** The engine options under which a logical property gets a second rule. */
const RIGHT_TO_LEFT = {
  enableLogicalStylesPolyfill: true,
  styleResolution: 'legacy-expand-shorthands',
};
const MODES = ['full-discovery', 'verified-explicit'];
const EVERY_MODE = [...MODES, 'watcher'];
/** The modes that read only what a host tells. */
const MODES_WITH_EVENTS = ['verified-explicit', 'watcher'];

async function withRig(options, body) {
  const rig = await openRig({ files: FILES, ...options });
  try {
    await rig.commit();
    await body(rig);
  } finally {
    await rig.close();
  }
}

/** Commits the current revision and requires the cold build's evidence. */
async function commitEqualsCold(rig) {
  const published = await rig.commit();
  expect(published).toEqual(await rig.cold());
  expect(published.receiptMatchesDisk).toBe(true);
  return published;
}

describe.each(MODES)('a skipped revision, with %s transactions', (mode) => {
  test.each(Object.keys(ENDINGS))(
    'a style changed, added and removed in a revision that was %s',
    async (ending) => {
      await withRig({ mode }, async (rig) => {
        const skip = async () => {
          await rig.apply();
          await ENDINGS[ending](rig);
          await rig.apply();
          return (await commitEqualsCold(rig)).css;
        };

        rig.write(PAGE, moduleOf(ADDED));
        let css = await skip();
        expect(css).toContain('opacity:.37');
        expect(css).not.toContain('gap:');

        rig.write('src/added.js', moduleOf("gap: token('spacing.lg')"));
        css = await skip();
        expect(css).toContain('gap:');

        rig.remove(PAGE);
        css = await skip();
        expect(css).not.toContain('opacity:.37');
      });
    },
  );

  test('several skipped revisions, each with its own change', async () => {
    await withRig({ mode }, async (rig) => {
      const endings = Object.values(ENDINGS);
      for (const [i, end] of endings.entries()) {
        rig.write(`src/skipped-${i}.js`, moduleOf(`opacity: 0.5${i + 1}`));
        await rig.apply();
        await end(rig);
      }
      await rig.apply();
      const { css } = await commitEqualsCold(rig);
      for (const i of endings.keys())
        expect(css).toContain(`opacity:.5${i + 1}`);
    });
  });

  test('a change that a later skipped revision takes back', async () => {
    await withRig({ mode }, async (rig) => {
      rig.write(PAGE, moduleOf(ADDED));
      await rig.apply();
      await rig.prepare();
      rig.write(PAGE, FILES[PAGE]);
      await rig.apply();
      await rig.validate();
      await rig.apply();
      expect((await commitEqualsCold(rig)).css).not.toContain('opacity:.37');
    });
  });

  test('a skipped revision refused for one file keeps the change of another', async () => {
    await withRig({ mode }, async (rig) => {
      rig.write(PAGE, moduleOf(ADDED));
      rig.write(OTHER, moduleOf(REJECTED));
      await rig.apply();
      expect((await rig.validate()).ok).toBe(false);
      rig.write(OTHER, FILES[OTHER]);
      await rig.apply();
      expect((await commitEqualsCold(rig)).css).toContain('opacity:.37');
    });
  });

  test('an edit that arrives with a definition that does not build', async () => {
    await withRig({ mode }, async (rig) => {
      const broken = rig.newDefinition();
      broken.tokens.spacing.sm = { ref: 'missing.token', visibility: 'public' };
      rig.write(PAGE, moduleOf(ADDED));
      await rig.apply({ nextDefinition: broken });
      expect((await rig.validate()).ok).toBe(false);
      await rig.apply({ nextDefinition: rig.newDefinition() });
      expect((await commitEqualsCold(rig)).css).toContain('opacity:.37');
    });
  });
});

describe('inputs that are not one file', () => {
  test('design-system rules changed, added and removed in skipped revisions', async () => {
    await withRig({}, async (rig) => {
      const next = rig.newDefinition();
      next.tokens.spacing.sm.value = '11px';
      next.themes.dark.tokens.colors.text.primary = { ref: 'colors.gray.50' };
      next.recipes.badge = { base: { opacity: 0.61 }, variants: {} };
      await rig.apply({ nextDefinition: next });
      await rig.prepare();
      await rig.apply();
      const { css } = await commitEqualsCold(rig);
      expect(css).toContain('11px');
      expect(css).toContain('opacity:.61');

      await rig.apply({ nextDefinition: rig.newDefinition() });
      await rig.validate();
      rig.write(PAGE, moduleOf(ADDED));
      await rig.apply();
      const back = await commitEqualsCold(rig);
      expect(back.css).not.toContain('opacity:.61');
      expect(back.css).not.toContain('11px');
    });
  });

  test('the layer variant switched in a skipped revision', async () => {
    await withRig({}, async (rig) => {
      for (const useCSSLayers of [true, false]) {
        await rig.apply({ nextConfig: { useCSSLayers } });
        await rig.validate();
        await rig.apply();
        const { css } = await commitEqualsCold(rig);
        expect(css.includes('@layer')).toBe(useCSSLayers);
      }
    });
  });

  test('right-to-left rules changed in a skipped revision', async () => {
    await withRig({ config: { engineOptions: RIGHT_TO_LEFT } }, async (rig) => {
      expect(rig.published('styles.css')).not.toContain('margin-right');
      rig.write(PAGE, moduleOf("marginInlineStart: token('spacing.sm')"));
      await rig.apply();
      await rig.prepare();
      await rig.apply();
      expect((await commitEqualsCold(rig)).css).toMatch(
        /html\[dir='rtl'\] [^{]*\{margin-right:/,
      );
    });
  });
});

describe.each(EVERY_MODE)(
  'a module that several files import, with %s transactions',
  (mode) => {
    const SHARED = 'lib/shared.js';
    const STYLES = moduleOf('opacity: 0.61');
    const page = (n) => SHARED_IMPORT + moduleOf(`opacity: 0.3${n}`);
    const files = {
      'src/a.js': page(1),
      'src/b.js': page(2),
      'src/c.js': moduleOf('opacity: 0.33'),
      [SHARED]: STYLES,
    };
    const okAfter = async (rig, options) => {
      await rig.apply(options);
      return (await rig.validate()).ok;
    };

    test('removed after a skipped revision, then restored', async () => {
      await withRig({ mode, files }, async (rig) => {
        rig.write('src/c.js', moduleOf('opacity: 0.34'));
        await rig.apply();
        rig.remove(SHARED);
        expect(await okAfter(rig)).toBe(false);
        rig.write(SHARED, STYLES);
        expect(await okAfter(rig)).toBe(true);
        expect((await commitEqualsCold(rig)).css).toContain('opacity:.61');
      });
    });

    test('restored after the engine options changed while it was missing', async () => {
      await withRig({ mode, files }, async (rig) => {
        rig.remove(SHARED);
        expect(await okAfter(rig)).toBe(false);
        const nextConfig = { engineOptions: RIGHT_TO_LEFT };
        expect(await okAfter(rig, { nextConfig })).toBe(false);
        rig.write(SHARED, STYLES);
        expect(await okAfter(rig)).toBe(true);
        await commitEqualsCold(rig);
      });
    });

    test('renamed to another file that answers the same request', async () => {
      await withRig({ mode, files }, async (rig) => {
        for (const [from, to] of [
          [SHARED, 'lib/shared.ts'],
          ['lib/shared.ts', 'lib/shared.tsx'],
          ['lib/shared.tsx', SHARED],
        ]) {
          rig.rename(from, to);
          expect([to, await okAfter(rig)]).toEqual([to, true]);
          await commitEqualsCold(rig);
        }
      });
    });

    // Whichever file asked first, the others still ask after it has left.
    test.each(['src/a.js', 'src/b.js'])(
      'renamed after its importer %s was removed',
      async (gone) => {
        const three = { ...files, 'src/c.js': page(3) };
        await withRig({ mode, files: three }, async (rig) => {
          rig.remove(gone);
          expect(await okAfter(rig)).toBe(true);
          rig.rename(SHARED, 'lib/shared.ts');
          expect(await okAfter(rig)).toBe(true);
          await commitEqualsCold(rig);
        });
      },
    );

    test('its own import moved while nothing imported it', async () => {
      const chain = {
        ...files,
        'src/b.js': files['src/c.js'],
        [SHARED]: `import './leaf';\n${STYLES}`,
        'lib/leaf.js': moduleOf('opacity: 0.71'),
      };
      await withRig({ mode, files: chain }, async (rig) => {
        rig.remove('src/a.js');
        expect(await okAfter(rig)).toBe(true);
        rig.rename('lib/leaf.js', 'lib/leaf.ts');
        expect(await okAfter(rig)).toBe(true);
        rig.write('src/b.js', page(2));
        expect(await okAfter(rig)).toBe(true);
        expect((await commitEqualsCold(rig)).css).toContain('opacity:.71');
      });
    });
  },
);

/**
 * #570. A watcher tells of a file late, and a file that left and came back as an
 * edit or as a removal. When every event was told, a session has what a cold
 * build of the same files has.
 */
describe.each(MODES_WITH_EVENTS)(
  'a file that is back before its event is told, with %s transactions',
  (mode) => {
    const files = (shared) => {
      const from = shared.startsWith('src/') ? './shared' : '../lib/shared';
      return {
        'src/a.js': `import '${from}';\n${moduleOf('opacity: 0.31')}`,
        'src/b.js': `import '${from}';\n${moduleOf('opacity: 0.32')}`,
        'src/c.js': moduleOf('opacity: 0.33'),
        [shared]: moduleOf('opacity: 0.61'),
      };
    };
    const tell = async (rig, events) => {
      const transaction = { changed: [], added: [], removed: [], renamed: [] };
      for (const [file, kind] of events) transaction[kind].push(file);
      await rig.apply({ transaction });
      return (await rig.validate()).ok;
    };

    describe.each(['src/shared.js', 'lib/shared.js'])('%s', (shared) => {
      test.each([
        ['an edit, then an edit', 'changed', null, 'changed'],
        ['a removal, then an edit', 'removed', null, 'changed'],
        ['a removal, then its importer', 'removed', 'src/b.js', 'changed'],
        ['nothing, then a removal', null, null, 'removed'],
        ['a removal, twice', 'removed', null, 'removed'],
      ])('told as %s', async (_, gone, importer, back) => {
        await withRig({ mode, files: files(shared) }, async (rig) => {
          rig.remove(shared);
          if (gone) expect(await tell(rig, [[shared, gone]])).toBe(false);
          rig.write(shared, moduleOf('opacity: 0.71'));
          if (importer) await tell(rig, [[importer, 'changed']]);
          expect(await tell(rig, [[shared, back]])).toBe(true);
          expect((await commitEqualsCold(rig)).css).toContain('opacity:.71');
        });
      });
    });

    test('random edits, told late and as other events', async () => {
      const LEAF = 'lib/leaf.js';
      const seen = { accepted: 0, refused: 0 };
      for (let seed = 1; seed <= 25; seed += 1) {
        const { chance, pick } = randomOf(seed * 570);
        const shared = pick(['src/shared.js', 'lib/shared.js']);
        const initial = { ...files(shared), [LEAF]: moduleOf('opacity: 0.9') };
        const leaf = shared.startsWith('src/') ? '../lib/leaf' : './leaf';
        const textOf = (file) =>
          (file === shared && chance(0.5) ? `import '${leaf}';\n` : '') +
          (/[ab]\.js$/.test(file) ? initial[file].split('\n', 1) + '\n' : '') +
          moduleOf(`opacity: 0.${pick([41, 42, 43, 51, 52, 53])}`);
        await withRig({ mode, files: initial }, async (rig) => {
          const queue = [];
          for (let step = 0; step < 15; step += 1) {
            const file = pick([shared, shared, LEAF, 'src/a.js', 'src/b.js']);
            const exists = rig.exists(file);
            if (exists && chance(0.55)) {
              rig.remove(file);
              queue.push([file, 'removed']);
            } else {
              rig.write(file, chance(0.4) ? initial[file] : textOf(file));
              // A watcher can join a removal and a new file to an edit.
              const joined = queue.at(-1)?.[0] === file && chance(0.5);
              if (joined) queue.pop();
              queue.push([file, exists || joined ? 'changed' : 'added']);
            }
            if (!chance(0.4)) continue;
            const told = queue.splice(0, pick([1, 2, queue.length]));
            await tell(rig, new Map(told));
          }
          const ok = await tell(rig, new Map(queue));
          seen[ok ? 'accepted' : 'refused'] += 1;
          if (ok) await commitEqualsCold(rig);
          else await expect(rig.cold()).rejects.toThrow(/Unresolved local/);
        });
      }
      for (const count of Object.values(seen))
        expect(count).toBeGreaterThanOrEqual(3);
    });
  },
);

describe('the report describes the publication, whatever came before it', () => {
  const EDITED = { rulesAdded: 1, rulesRemoved: 1 };

  /** Commits, and requires the report of a session nothing interrupted. */
  async function commitCosts(rig, expected) {
    await commitEqualsCold(rig);
    expect(rig.cssCost()).toEqual(await rig.uninterruptedCssCost());
    expect(rig.cssCost()).toMatchObject(expected);
  }

  test.each(['mid-stage', 'before-commit'])(
    'a commit refused at %s and retried, for the same revision and for the next',
    async (point) => {
      await withRig({}, async (rig) => {
        await rig.uninterruptedCssCost();
        rig.write(PAGE, moduleOf(ADDED));
        await rig.apply();
        await rig.failCommit(point);
        await rig.failCommit(point);
        await commitCosts(rig, { incremental: true, ...EDITED });

        // A file that leaves, one that enters and a design-system rule.
        rig.remove(OTHER);
        rig.write('src/added.js', moduleOf("gap: token('spacing.lg')"));
        const nextDefinition = rig.newDefinition();
        nextDefinition.recipes.badge = {
          base: { opacity: 0.61 },
          variants: {},
        };
        await rig.apply({ nextDefinition });
        await rig.failCommit(point);
        await rig.apply();
        await commitCosts(rig, { incremental: true });
        expect(rig.cssCost().rulesAdded).toBeGreaterThanOrEqual(2);

        await rig.apply();
        await commitCosts(rig, { rulesAdded: 0, rulesRemoved: 0 });
      });
    },
  );

  test('a refused commit that a later revision takes back', async () => {
    await withRig({}, async (rig) => {
      await rig.uninterruptedCssCost();
      rig.write(PAGE, moduleOf(ADDED));
      await rig.apply();
      await rig.failCommit('before-commit');
      rig.write(PAGE, FILES[PAGE]);
      await rig.apply();
      await commitCosts(rig, { rulesAdded: 0, rulesRemoved: 0 });
    });
  });

  test.each([
    ['engine options', { engineOptions: RIGHT_TO_LEFT }],
    ['layer variant', { useCSSLayers: true }],
  ])(
    'a rebuild for the %s, skipped or refused before',
    async (_, nextConfig) => {
      for (const end of [(rig) => rig.validate(), (rig) => rig.failCommit()]) {
        await withRig({}, async (rig) => {
          await rig.uninterruptedCssCost();
          await rig.apply({ nextConfig });
          await end(rig);
          await rig.apply();
          await commitCosts(rig, {
            incremental: false,
            fallbackReason: 'compiler-configuration',
          });
          // Asked for once, so it is paid for once.
          await rig.apply();
          await commitCosts(rig, { incremental: true, rulesAdded: 0 });
        });
      }
    },
  );
});

describe('the cost stays the cost of what changed', () => {
  const costOf = (rig) =>
    JSON.parse(rig.published('build-report.json')).incremental;

  test('catching up is an incremental update, and an idle commit does nothing', async () => {
    await withRig({ mode: 'verified-explicit' }, async (rig) => {
      rig.write(PAGE, moduleOf(ADDED));
      await rig.apply();
      await rig.validate();
      await rig.apply();
      await commitEqualsCold(rig);
      expect(costOf(rig).css).toMatchObject({
        incremental: true,
        fallbackReason: null,
        rulesAdded: 1,
        rulesRemoved: 1,
      });
      // The skipped revision compiled the page. This one only published it.
      expect(costOf(rig).filesRecompiled).toBe(0);

      await rig.apply();
      await commitEqualsCold(rig);
      expect(costOf(rig).css).toMatchObject({
        incremental: true,
        rulesAdded: 0,
        rulesRemoved: 0,
        refcountChanged: 0,
      });
    });
  });

  test('only a revision that was never absorbed costs a full discovery', async () => {
    await withRig({ mode: 'verified-explicit' }, async (rig) => {
      const { discoveries } = rig;
      rig.write(PAGE, moduleOf(ADDED));
      await rig.apply();
      await rig.validate();
      expect(await discoveries(() => rig.apply())).toBe(0);
      // The revision above is superseded here without having been validated.
      expect(await discoveries(() => rig.apply())).toBe(1);
      await commitEqualsCold(rig);
      expect(await discoveries(() => rig.apply())).toBe(0);
    });
  });

  test.each(['verified-explicit', 'watcher'])(
    'the full discovery of %s transactions names the inputs it caught up with',
    async (mode) => {
      await withRig({ mode }, async (rig) => {
        const reasonsOf = (options) =>
          rig.fallbackReasons(async () => {
            await rig.apply(options);
            await rig.validate();
          });
        expect(await reasonsOf()).toEqual([]);
        await rig.apply();
        expect(await reasonsOf()).toEqual(['superseded-inputs']);
        expect(await reasonsOf()).toEqual([]);
        // A caller that asked for the discovery is still the reason for it.
        await rig.apply();
        expect(
          await reasonsOf({ transaction: { forceFullDiscovery: true } }),
        ).toEqual(['caller-requested']);
      });
    },
  );
});

// ---------------------------------------------------------------------------
// random sequences
// ---------------------------------------------------------------------------

/** mulberry32: the sequence is a function of the seed and of nothing else. */
function randomOf(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

const DECLARATIONS = [
  "display: 'flex'",
  "display: 'grid'",
  "gap: token('spacing.sm')",
  "gap: token('spacing.lg')",
  'opacity: 0.1',
  'opacity: 0.2',
  "marginInlineStart: token('spacing.sm')",
  "paddingInlineEnd: token('spacing.md')",
  "color: { base: token('colors.text.primary'), hover: token('colors.action.primary') }",
  "padding: { base: token('spacing.md'), wide: token('spacing.lg') }",
];
const RELAY = 'lib/system.js';
const RELAY_TEXT = "export * from '../generated/design.pandamstyle';\n";
/** The files that answer `../lib/shared` here. All resolve the same imports. */
const SHARED_FILES = ['lib/shared.js', 'lib/shared.ts', 'lib/shared.tsx'];
/**
 * Two files keep importing the shared module and nothing else edits them, so a
 * step that moves it has several importers that the declared set does not name.
 */
const SHARED_IMPORTERS = ['src/d.js', 'src/e.js'];
const SHARED_PROJECT = {
  'src/d.js': SHARED_IMPORT + moduleOf('opacity: 0.41'),
  'src/e.js': SHARED_IMPORT + moduleOf('opacity: 0.42'),
  [SHARED_FILES[0]]: moduleOf('opacity: 0.43'),
};

/** Removes, restores or renames the shared module, or changes who asks. */
function moveShared(rig, { chance, pick }, seen) {
  const current = SHARED_FILES.find(rig.exists);
  if (current == null) {
    if (!chance(0.6)) return;
    rig.write(pick(SHARED_FILES), SHARED_PROJECT[SHARED_FILES[0]]);
    seen.restored += 1;
  } else if (chance(0.12)) {
    rig.remove(current);
    seen.removed += 1;
  } else if (chance(0.15)) {
    rig.rename(current, pick(SHARED_FILES.filter((f) => f !== current)));
    seen.renamed += 1;
  }
  for (const file of SHARED_IMPORTERS) {
    if (!chance(0.08)) continue;
    if (rig.exists(file)) rig.remove(file);
    else rig.write(file, SHARED_PROJECT[file]);
  }
}

/**
 * Applies one random step's edits. Returns the options of `apply()`.
 *
 * Left out, because they differ from a cold build without any skipped revision
 * (issue #332): a root enabled again with an old file list, a change of roots
 * together with a removal, the source digest of a file that came back, and a
 * new file that exists only as an overlay.
 */
function mutate(rig, random, model, step) {
  const { chance, pick } = random;
  const { broken } = model;
  const styles = () =>
    moduleOf(...DECLARATIONS.filter(() => chance(0.2)), 'opacity: 0.9');
  const write = (file, text, bad = false) => {
    rig.write(file, text);
    if (bad) broken.add(file);
    else broken.delete(file);
  };
  if (chance(0.5)) {
    for (const file of [...broken]) write(file, styles());
    if (!rig.exists(RELAY)) rig.write(RELAY, RELAY_TEXT);
  }
  for (const file of ['src/a.js', 'src/b.js', 'src/c.js']) {
    if (!chance(0.35)) continue;
    if (rig.exists(file) && chance(0.2)) {
      rig.remove(file);
      broken.delete(file);
    } else if (chance(0.12)) write(file, moduleOf(REJECTED), true);
    else if (chance(0.06)) write(file, "import './nowhere.js';\n", true);
    else if (chance(0.06)) write(file, 'const (\n', true);
    else write(file, styles());
  }
  if (chance(0.15))
    rig.write(
      'src/relayed.js',
      styles().replace('../generated/design.pandamstyle', '../lib/system'),
    );
  if (chance(0.08) && rig.exists(RELAY)) rig.remove(RELAY);
  else if (chance(0.1)) rig.write(RELAY, `${RELAY_TEXT}// ${step}\n`);

  const options = {};
  if (model.definitionBroken || chance(0.25)) {
    const next = rig.newDefinition();
    next.tokens.spacing.sm.value = pick(['8px', '9px', '10px']);
    next.recipes.button.base.display = pick(['inline-flex', 'flex', 'grid']);
    if (chance(0.4))
      next.recipes.extra = {
        base: { opacity: pick([0.1, 0.3]) },
        variants: {},
      };
    model.definitionBroken = chance(0.15);
    if (model.definitionBroken)
      next.tokens.spacing.sm = { ref: 'missing.token', visibility: 'public' };
    options.nextDefinition = next;
  }
  if (chance(0.08)) {
    model.useCSSLayers = !model.useCSSLayers;
    options.nextConfig = { useCSSLayers: model.useCSSLayers };
  }
  if (chance(0.08)) {
    model.rightToLeft = !model.rightToLeft;
    options.nextConfig = {
      ...options.nextConfig,
      engineOptions: model.rightToLeft ? RIGHT_TO_LEFT : {},
    };
  }
  moveShared(rig, random, model.shared);
  model.ok =
    broken.size === 0 &&
    !model.definitionBroken &&
    (rig.exists(RELAY) || !rig.exists('src/relayed.js')) &&
    (SHARED_FILES.some(rig.exists) || !SHARED_IMPORTERS.some(rig.exists));
  return options;
}

describe('random revision sequences', () => {
  test.each([
    { seed: 321, mode: 'full-discovery', rightToLeft: false },
    { seed: 322, mode: 'verified-explicit', rightToLeft: true },
    { seed: 323, mode: 'watcher', rightToLeft: false },
  ])(
    'seed $seed, $mode: every commit equals a cold build',
    async ({ seed, mode, rightToLeft }) => {
      const random = randomOf(seed);
      const model = {
        broken: new Set(),
        useCSSLayers: false,
        rightToLeft,
        shared: { removed: 0, restored: 0, renamed: 0 },
        ok: true,
      };
      const seen = { commits: 0, skipped: 0, refused: 0 };
      const config = { engineOptions: rightToLeft ? RIGHT_TO_LEFT : {} };
      const files = { ...FILES, ...SHARED_PROJECT, [RELAY]: RELAY_TEXT };
      await withRig({ mode, config, files }, async (rig) => {
        await rig.uninterruptedCssCost();
        for (let step = 0; step < 60; step += 1) {
          await rig.apply(mutate(rig, random, model, step));
          if (random.chance(0.15)) {
            seen.skipped += 1;
            continue;
          }
          const validation = await rig.validate();
          expect([step, validation.ok]).toEqual([step, model.ok]);
          if (!model.ok) {
            seen.refused += 1;
          } else if (random.chance(0.45)) {
            seen.commits += 1;
            expect([step, await rig.commit()]).toEqual([
              step,
              await rig.cold(),
            ]);
            expect([step, rig.cssCost()]).toEqual([
              step,
              await rig.uninterruptedCssCost(),
            ]);
          } else {
            seen.skipped += 1;
            await ENDINGS[random.pick(RANDOM_ENDINGS)](rig);
          }
        }
      });
      // The premise: the sequence did exercise every kind of ending.
      for (const count of Object.values(seen))
        expect(count).toBeGreaterThanOrEqual(8);
      for (const count of Object.values(model.shared))
        expect(count).toBeGreaterThanOrEqual(3);
    },
  );
});
