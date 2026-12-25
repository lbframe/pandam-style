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
};
/** The engine options under which a logical property gets a second rule. */
const RIGHT_TO_LEFT = {
  enableLogicalStylesPolyfill: true,
  styleResolution: 'legacy-expand-shorthands',
};
const MODES = ['full-discovery', 'verified-explicit'];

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

/** Applies one random step's edits. Returns the options of `apply()`. */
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
  model.ok =
    broken.size === 0 &&
    !model.definitionBroken &&
    (rig.exists(RELAY) || !rig.exists('src/relayed.js'));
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
      const model = { broken: new Set(), useCSSLayers: false, ok: true };
      const seen = { commits: 0, skipped: 0, refused: 0 };
      const config = { engineOptions: rightToLeft ? RIGHT_TO_LEFT : {} };
      const files = { ...FILES, [RELAY]: RELAY_TEXT };
      await withRig({ mode, config, files }, async (rig) => {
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
          } else {
            seen.skipped += 1;
            await ENDINGS[random.pick(Object.keys(ENDINGS).slice(1, 5))](rig);
          }
        }
      });
      // The premise: the sequence did exercise every kind of ending.
      for (const count of Object.values(seen))
        expect(count).toBeGreaterThanOrEqual(8);
    },
  );
});
