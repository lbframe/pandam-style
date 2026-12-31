/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.0: takes two pages of the migrated application, built with the packed
// archives, and compares them with the originals. See docs/research/ce-15.0-migration.md.
//
//   node tests/core-evolution/migration/run.mjs \
//     --work <empty directory outside the repository> \
//     --playwright <directory whose node_modules hold playwright-core> \
//     [--archives <output of package-qualification.js --candidate-archives>] \
//     [--browser <Chromium executable>] [--record <file>]

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  evaluateAssertion,
  openState,
  rowStatus,
  serve,
} from '../check-references.mjs';
import {
  build,
  candidateArchives,
  here,
  install,
  must,
  pool,
  repo,
  variant,
  withdraw,
} from './build.mjs';
import {
  SHOT,
  boundaryVisible,
  compareCascade,
  compareElements,
  differentPixels,
  forcedColorsBoundary,
} from './compare.mjs';
import { REWRITES, TARGET_ONLY } from './accounting-rules.mjs';
import { recordInputs } from './inputs.mjs';
import {
  CASCADE_PROBES,
  PAGES,
  PROBES,
  WEB_EDITS,
  WEB_TARGET,
} from './pages.mjs';
import { compareSession } from './session.mjs';

const WIDTH = 4;
const corpus = JSON.parse(
  fs.readFileSync(path.join(here, '../corpus/corpus.v1.json'), 'utf8'),
);
const corpusFixture = (id) => corpus.fixtures.find((f) => f.id === id);

function options(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (
      !['work', 'playwright', 'archives', 'browser', 'record'].includes(name) ||
      argv[i + 1] == null
    )
      throw new Error(`unknown or empty option ${argv[i]}`);
    out[name] = path.resolve(argv[i + 1]);
  }
  if (out.work == null || out.playwright == null)
    throw new Error('--work and --playwright are required');
  if (`${out.work}${path.sep}`.startsWith(repo + path.sep))
    throw new Error('--work must be outside the repository');
  return out;
}

function loadPlaywright(directory) {
  const requireFrom = createRequire(path.join(directory, 'package.json'));
  for (const name of ['playwright-core', 'playwright'])
    try {
      return {
        chromium: requireFrom(name).chromium,
        version: `${name}@${requireFrom(`${name}/package.json`).version}`,
      };
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
  throw new Error(`no playwright-core in ${directory}`);
}

// ---------------------------------------------------------------------------

/**
 * ORC-VOCAB: the whole build has no diagnostic, and a build without any one
 * item of the accepted vocabulary is refused with a message that names it.
 */
async function vocabulary(app, work, fixture, whole, edits) {
  const { output } = await must(process.execPath, [
    path.join(here, 'diagnostics.mjs'),
    whole.root,
    whole.profile,
  ]);
  const { tokens, conditions, resources } = fixture.acceptedVocabulary;
  const items = [
    ...tokens.map((t) => ['tokens', t.category, t.name]),
    ...conditions.map((c) => ['conditions', c.name]),
    ...resources
      .filter((r) => r.kind !== 'platform-extension')
      .map((r) => ['resources', r.name]),
  ];
  const withdrawn = await pool(items, WIDTH, async (keys) => {
    const item = keys.join('.');
    const root = variant(
      app,
      path.join(work, 'withdrawn', fixture.id, item),
      edits,
    );
    withdraw(root, keys);
    const { code, messages } = await build(root);
    fs.rmSync(root, { recursive: true });
    return {
      item,
      refused: code !== 0,
      named: messages.some((m) => /^PMS_/.test(m) && m.includes(keys.at(-1))),
      message: messages[0] ?? null,
    };
  });
  return { diagnostics: JSON.parse(output), withdrawn };
}

/** The served files of one built page, under the names of its reference. */
function served(root, page, append = '') {
  const dist = path.join(root, 'dist');
  return {
    dir: dist,
    overrides: {
      'reference.html': fs.readFileSync(path.join(dist, `${page}.html`)),
      'pandamstyle/styles.css':
        fs.readFileSync(path.join(dist, 'pandamstyle/styles.css'), 'utf8') +
        append,
    },
  };
}

async function withPage(browser, fixture, { dir, overrides }, a, task) {
  const { server, origin } = await serve(dir, fixture.csp, overrides);
  try {
    const session = await openState(
      browser,
      origin,
      fixture,
      a,
      'reference.html',
    );
    try {
      return await task(session);
    } finally {
      await session.context.close();
    }
  } finally {
    server.close();
  }
}

const referenceOf = (fixture) => ({
  dir: path.join(repo, path.dirname(fixture.inputs[0].path)),
  overrides: {},
});

/** Judges one assertion of the corpus on a served build. */
async function judgeAssertion(browser, fixture, files, a) {
  return withPage(browser, fixture, files, a, async (session) => {
    if (!('forcedColorsVisible' in a.expect))
      return evaluateAssertion(session, a);
    const migrated = await forcedColorsBoundary(session.page, a.target);
    const reference = await withPage(
      browser,
      fixture,
      referenceOf(fixture),
      a,
      ({ page }) => forcedColorsBoundary(page, a.target),
    );
    return [
      {
        kind: 'forcedColorsVisible',
        ok: boundaryVisible(migrated) && boundaryVisible(reference),
        measured: { boundaryPixels: { reference, migrated } },
      },
    ];
  });
}

async function scrollTo(page, target) {
  await page.evaluate((id) => {
    document.querySelector(`[data-testid="${id}"]`).scrollTop = 400;
  }, target);
}

/** The declarations of a page that one probe changes, against the reference. */
async function probeCascade(browser, app, work, { id, page, edits }) {
  const root = variant(app, path.join(work, 'probes', id), edits);
  const { code, output } = await build(root);
  if (code !== 0) throw new Error(output);
  const spec = PAGES.find((p) => p.page === page);
  const fixture = corpusFixture(spec.fixture);
  const files = served(root, page);
  const reference = referenceOf(fixture);
  const at = { state: 'rest' };
  const css = files.overrides['pandamstyle/styles.css'];
  const { different } = await withPage(browser, fixture, reference, at, (a) =>
    withPage(browser, fixture, files, at, (b) =>
      compareCascade(
        a.page,
        fs.readFileSync(path.join(reference.dir, 'reference.css'), 'utf8'),
        b.page,
        css,
      ),
    ),
  );
  return { id, code, different };
}

const RENDERINGS = 8;

/** One state on both pages: pixels, boxes and computed styles. */
async function compareState(browser, fixture, files, cell) {
  const { viewport, state, target } = cell;
  const a = { viewport, state, target, oracle: 'ORC-STATE' };
  const once = () =>
    withPage(browser, fixture, referenceOf(fixture), a, (reference) =>
      withPage(browser, fixture, files, a, async (migrated) => {
        const shots = [];
        for (const { page } of [reference, migrated]) {
          if (state === 'scrolled') await scrollTo(page, target);
          shots.push(await page.screenshot(SHOT));
        }
        // The animations of both pages are read at the same instant.
        for (const { page } of [reference, migrated])
          await page.evaluate(() =>
            document.getAnimations().forEach((animation) => {
              animation.pause();
              animation.currentTime = 500;
            }),
          );
        return {
          shots,
          elements: await compareElements(reference.page, migrated.page),
        };
      }),
    );
  // The rasterizer is not deterministic: the reference page can differ from
  // itself by a few pixels of an outline. A difference that some rendering of
  // the reference does not have with some rendering of the migrated page is
  // noise; the count of the first pair is kept.
  const { shots, elements } = await once();
  const seen = shots.map((shot) => [shot]);
  let pixels = differentPixels(...shots);
  const first = pixels.different;
  while (pixels.different > 0 && seen[0].length < RENDERINGS) {
    const next = await once();
    next.shots.forEach((shot, i) => seen[i].push(shot));
    for (const reference of seen[0])
      for (const migrated of seen[1]) {
        const pair = differentPixels(reference, migrated);
        if (pair.different < pixels.different) pixels = pair;
      }
  }
  const renderings = seen[0].length;
  return {
    ...cell,
    pixels: pixels.different,
    ...(renderings > 1 ? { firstPixels: first, renderings } : {}),
    of: pixels.total,
    elements: elements.elements,
    structure: elements.structure,
    sameBoxAsReference: elements.boxes.length === 0,
    boxes: elements.boxes,
    computedUnchanged: elements.styles.length === 0,
    styles: elements.styles,
  };
}

async function checkPage(context) {
  const { browser, fixture, spec, app, variants, vocabularies, profile } =
    context;
  const { quiet, loaded } = context;
  const profileRef = profile === 'web' ? WEB_TARGET.to : WEB_TARGET.from;
  const files = served(app, spec.page);
  const words = vocabularies.get(fixture.id);
  const reference = referenceOf(fixture);
  const referenceCss = fs.readFileSync(
    path.join(reference.dir, 'reference.css'),
    'utf8',
  );
  const at = { state: 'rest' };
  const cascade = await withPage(browser, fixture, reference, at, (a) =>
    withPage(browser, fixture, files, at, (b) =>
      compareCascade(
        a.page,
        referenceCss,
        b.page,
        files.overrides['pandamstyle/styles.css'],
      ),
    ),
  );
  // A rewrite of the accounting leaves longhands that nothing can set.
  const isRewrite = (row) =>
    row.migrated == null &&
    REWRITES.some(
      (r) =>
        r.page === spec.page &&
        r.value === row.reference &&
        r.missing.includes(row.property),
    );
  // The corpus wants the web build to refuse what only Electron has. The
  // browser writes `-webkit-app-region` without its prefix.
  const isOtherTarget = (row) =>
    row.migrated == null &&
    [row.property, `-webkit-${row.property}`].some(
      (name) => (TARGET_ONLY[name] ?? profileRef) !== profileRef,
    );
  const rewritten = cascade.different.filter(isRewrite);
  const otherTarget = cascade.different.filter(isOtherTarget);
  const different = cascade.different.filter(
    (row) => !isRewrite(row) && !isOtherTarget(row),
  );

  const byId = new Map(fixture.assertions.map((a) => [a.id, a]));
  const evaluate = async (a) => {
    if (a.oracle === 'ORC-VOCAB') {
      if (profile !== spec.profiles[0]) return null;
      if (a.expect?.accepted)
        return [
          {
            kind: 'accepted',
            ok: words.diagnostics.length === 0,
            measured: { diagnostics: words.diagnostics },
          },
          {
            kind: 'withdrawnItemsNamed',
            ok: words.withdrawn.every((i) => i.refused && i.named),
            measured: words.withdrawn,
          },
        ];
      if (a.expect?.rejectedWithout) {
        const { code, messages } = variants.get('web-with-region').result;
        return [
          {
            kind: 'rejectedWithout',
            ok:
              code !== 0 &&
              messages.some((m) => m.includes('app-region')) &&
              variants.get('web').result.code === 0,
            measured: { code, messages },
          },
        ];
      }
      const item = words.withdrawn.find((i) =>
        i.item.endsWith(a.mutation.item),
      );
      // A negative row passes when the withdrawn item breaks the target.
      return [{ kind: 'accepted', ok: !item.refused, measured: item }];
    }
    if (a.oracle === 'ORC-CSS') {
      const boundary = a.id === 'FORMS-C2';
      const rows = boundary
        ? different.filter((d) => /^font-|^line-height/.test(d.property))
        : different;
      return [
        {
          kind: 'declarationsEquivalent',
          ok: rows.length === 0,
          measured: { different: rows },
        },
      ];
    }
    if (a.case !== 'negative')
      return judgeAssertion(browser, fixture, files, a);
    const target = byId.get(a.mustFail);
    if (a.mutation.kind === 'append-css')
      return judgeAssertion(
        browser,
        fixture,
        served(app, spec.page, `\n${a.mutation.css}\n`),
        target,
      );
    if (profile !== spec.profiles[0]) return null;
    const mutated = variants.get(a.id);
    if (mutated.result.code !== 0)
      throw new Error(`${a.id}: ${mutated.result.output}`);
    return judgeAssertion(
      browser,
      fixture,
      served(mutated.root, spec.page),
      target,
    );
  };
  // Before and after: a positive assertion is judged on the reference too.
  const before = async (a) =>
    a.case === 'negative' || ['ORC-VOCAB', 'ORC-CSS'].includes(a.oracle)
      ? null
      : rowStatus(
          a.case,
          await judgeAssertion(browser, fixture, referenceOf(fixture), a),
        );
  const judgeRow = async (a) => {
    const scoped = a.profiles?.length === 1 ? a.profiles[0] : null;
    if (scoped === 'desktop-renderer' && profile === 'web') return null;
    const results = await evaluate(a);
    if (results == null) return null;
    const reference = await before(a);
    return {
      id: a.id,
      oracle: a.oracle,
      case: a.case,
      ...(reference == null ? {} : { reference }),
      status: rowStatus(a.case, results),
      results,
    };
  };
  const rowsOf = async (width, wanted) =>
    pool(fixture.assertions.filter(wanted), width, judgeRow);
  const isKeyboard = (a) =>
    (a.expect ?? byId.get(a.mustFail)?.expect)?.focusOrder != null;
  // The judge compares two layouts of the page around a rotating spinner: on a
  // loaded machine the second one is late. These rows run alone.
  const keyboard = await quiet(() => rowsOf(1, isKeyboard));
  await loaded;
  const judged = [...keyboard, ...(await rowsOf(WIDTH, (a) => !isKeyboard(a)))];
  const rows = fixture.assertions
    .map((a) => judged.find((row) => row?.id === a.id))
    .filter(Boolean);

  const states = Object.entries(spec.states).flatMap(([state, targets]) =>
    targets.map((target) => ({ state, target })),
  );
  const cells = fixture.viewports.flatMap((v) =>
    states.map((s) => ({ viewport: v.id, ...s })),
  );
  const compared = await pool(cells, WIDTH, (cell) =>
    compareState(browser, fixture, files, cell),
  );
  // The same difference in many states is one row.
  const styleDifferences = new Map();
  for (const state of compared) {
    for (const row of state.styles) {
      const key = JSON.stringify(row);
      const held = styleDifferences.get(key) ?? { ...row, states: 0 };
      held.states += 1;
      styleDifferences.set(key, held);
    }
    state.styles = state.styles.length;
  }
  return {
    page: spec.page,
    profile,
    assertions: rows,
    cascade: {
      conditions: cascade.conditions,
      elements: cascade.elements,
      different,
      rewritten,
      otherTarget,
      extra: cascade.extra,
    },
    states: compared,
    styleDifferences: [...styleDifferences.values()],
  };
}

const count = (rows, status) => rows.filter((r) => r.status === status).length;

function summary({ page, profile, assertions, states, cascade }) {
  return {
    page,
    profile,
    assertions: {
      total: assertions.length,
      pass: count(assertions, 'pass'),
      fail: count(assertions, 'fail'),
      notEvaluated: count(assertions, 'not-evaluated'),
      failing: assertions.filter((r) => r.status !== 'pass').map((r) => r.id),
      referenceNotPassing: assertions
        .filter((r) => r.reference != null && r.reference !== 'pass')
        .map((r) => r.id),
    },
    states: states.length,
    differentPixels: states.reduce((n, s) => n + (s.pixels ?? NaN), 0),
    statesWithDifferentPixels: states.filter((s) => s.pixels !== 0).length,
    statesWithDifferentBoxes: states.filter((s) => !s.sameBoxAsReference)
      .length,
    statesWithDifferentStyles: states.filter((s) => !s.computedUnchanged)
      .length,
    declarationsDifferent: cascade.different.length,
    declarationsRewritten: cascade.rewritten.length,
    declarationsOfAnotherTarget: cascade.otherTarget.length,
  };
}

/** JSON with one line for each row, so that a diff stays readable. */
function format(value, depth = 0) {
  const text = JSON.stringify(value);
  if (
    depth === 4 ||
    value == null ||
    typeof value !== 'object' ||
    text.length < 80
  )
    return text;
  const pad = ' '.repeat(depth + 1);
  const rows = Array.isArray(value)
    ? value.map((item) => pad + format(item, depth + 1))
    : Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(
          ([key, item]) =>
            `${pad}${JSON.stringify(key)}: ${format(item, depth + 1)}`,
        );
  const [open, close] = Array.isArray(value) ? '[]' : '{}';
  return `${open}\n${rows.join(',\n')}\n${' '.repeat(depth)}${close}`;
}

async function main() {
  const given = options(process.argv.slice(2));
  fs.mkdirSync(given.work, { recursive: true });
  const work = fs.realpathSync(given.work);
  const app = path.join(work, 'app');
  if (fs.existsSync(app)) throw new Error(`${app} exists: use an empty --work`);
  const { chromium, version } = loadPlaywright(given.playwright);
  const archives = await candidateArchives(work, given.archives);
  const installed = await install(app, archives.directory);
  console.log('installed', JSON.stringify(installed));
  const first = await build(app);
  if (first.code !== 0) throw new Error(first.output);

  const plans = [
    ['web', [...WEB_EDITS, WEB_TARGET]],
    ['web-with-region', [WEB_TARGET]],
    ...PAGES.flatMap((p) =>
      Object.entries(p.sourceMutations).map(([id, edits]) => [
        id,
        p.profiles[0] === 'web' ? [...WEB_EDITS, WEB_TARGET, ...edits] : edits,
      ]),
    ),
  ];
  const variants = new Map(
    await pool(plans, WIDTH, async ([name, edits]) => {
      const root = variant(app, path.join(work, 'variants', name), edits);
      return [name, { root, result: await build(root) }];
    }),
  );
  const vocabularies = new Map();
  for (const spec of PAGES) {
    const fixture = corpusFixture(spec.fixture);
    const web = spec.profiles[0] === 'web';
    vocabularies.set(
      fixture.id,
      await vocabulary(
        app,
        work,
        fixture,
        web
          ? { root: variants.get('web').root, profile: WEB_TARGET.to }
          : { root: app, profile: WEB_TARGET.from },
        web ? [...WEB_EDITS, WEB_TARGET] : [],
      ),
    );
  }
  if (variants.get('web').result.code !== 0)
    throw new Error(variants.get('web').result.output);

  const probes = await pool(PROBES, WIDTH, async ({ id, edits, files }) => {
    const root = variant(app, path.join(work, 'probes', id), edits, files);
    const { code, messages } = await build(root);
    const report = path.join(root, '.pandamstyle/build-report.json');
    const failing =
      code === 0
        ? JSON.parse(fs.readFileSync(report, 'utf8')).targets.failing.map(
            ({ feature }) => feature,
          )
        : undefined;
    return { id, code, messages, ...(failing == null ? {} : { failing }) };
  });

  const browser = await chromium.launch({
    chromiumSandbox: true,
    executablePath: given.browser,
  });
  const engine = {
    browser: 'chromium',
    version: browser.version(),
    playwright: version,
  };
  const specs = PAGES.flatMap((spec) =>
    spec.profiles.map((profile) => ({ ...spec, profile })),
  );
  let pages;
  let session;
  // The keyboard rows of the pages run one after the other, then the rest.
  let line = Promise.resolve();
  let waiting = specs.length;
  let release;
  const loaded = new Promise((resolve) => (release = resolve));
  const quiet = (task) => {
    const mine = line.then(task);
    line = mine.catch(() => {});
    return mine.finally(() => {
      waiting -= 1;
      if (waiting === 0) release();
    });
  };
  try {
    session = loaded.then(() => compareSession(app, work));
    pages = await Promise.all(
      specs.map((spec) => {
        const { profile } = spec;
        return checkPage({
          browser,
          spec,
          fixture: corpusFixture(spec.fixture),
          app: profile === 'web' ? variants.get('web').root : app,
          variants,
          vocabularies,
          profile,
          quiet,
          loaded,
        });
      }),
    );
    session = await session;
    probes.push(
      ...(await pool(CASCADE_PROBES, WIDTH, (probe) =>
        probeCascade(browser, app, work, probe),
      )),
    );
  } finally {
    await browser.close();
  }
  // The archives are packed from this tree.
  const { output: packages } = await must(
    'git',
    ['rev-parse', 'HEAD:packages'],
    { cwd: repo },
  );
  const record = {
    schemaVersion: 1,
    kind: 'core-evolution-migration',
    task: 'CE-15.0',
    packagesTree: packages.trim(),
    engine,
    inputs: recordInputs(),
    archives: installed,
    summary: { pages: pages.map(summary), session: session.summary },
    probes,
    pages,
    session,
  };
  fs.writeFileSync(
    given.record ?? path.join(work, 'record.json'),
    `${format(record)}\n`,
  );
  console.log(JSON.stringify(record.summary, null, 1));
  const unexpected = pages.flatMap((p, i) =>
    p.assertions
      .filter(
        (row) => row.status !== 'pass' && !specs[i].knownGaps.includes(row.id),
      )
      .map((row) => `${p.page} ${p.profile} ${row.id}`),
  );
  if (session.summary.different > 0)
    unexpected.push('the incremental session differs from a clean build');
  if (unexpected.length > 0) {
    console.error(`not explained by a listed gap: ${unexpected.join(', ')}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.stack);
  process.exit(1);
});
