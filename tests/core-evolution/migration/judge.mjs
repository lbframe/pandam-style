/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Judges one page in Chromium: each assertion of the corpus, the cascade, each
// state at each width, what it loads, and its hydration (CE-14.2).

import fs from 'node:fs';
import path from 'node:path';
import { evaluateAssertion, rowStatus } from '../check-references.mjs';
import { pageFor } from '../reference-judge.mjs';
import { ADDITIONS, REWRITES, TARGET_ONLY } from './accounting-rules.mjs';
import { pool, repo, sha256 } from './build.mjs';
import {
  SHOT,
  compareCascade,
  compareElements,
  differentPixels,
  elementsOf,
  forcedColorsBoundary,
} from './compare.mjs';
import { WEB_TARGET, cellsOf } from './pages.mjs';
import {
  HOME,
  ROUTE,
  applicationSite,
  hydrated,
  migratedSite,
  referenceSite,
  showRoute,
  withPage,
} from './sites.mjs';
import { result, unexplainedStyles } from './verdicts.mjs';

export const WIDTH = 4;
const RENDERINGS = 8;

/** The reference documents of a fixture, as `pageFor` takes them. */
export const documentsOf = (fixture) =>
  fixture.inputs
    .filter((i) => i.role === 'reference-page')
    .map((i) => ({
      name: path.basename(i.path),
      text: fs.readFileSync(path.join(repo, i.path), 'utf8'),
    }));

const isVocabulary = (a) => a.oracle === 'ORC-VOCAB';
const isCascade = (a) => a.oracle === 'ORC-CSS';

/**
 * Opens the sites of one page. `live` is the one that a user gets: the server
 * of the application for `ssr`, whose static documents are its answers without
 * a script; the static page itself for the others.
 */
export async function openSites(root, context, changes) {
  const reference = await referenceSite(context.fixture, changes?.reference);
  const still = await migratedSite(root, context, changes?.migrated);
  const live =
    context.documents == null ? still : await applicationSite(root, context);
  return {
    reference,
    still,
    live,
    /** `rest` is the HTML of the server alone. */
    of: (state) => ((state ?? 'rest') === 'rest' ? still : live),
    close: () => [reference, still, live].forEach((site) => site.close()),
  };
}

const boxOf = (page, target) =>
  page.evaluate((id) => {
    const r = document
      .querySelector(`[data-testid="${id}"]`)
      .getBoundingClientRect();
    return [r.left, r.top, r.width, r.height];
  }, target);
const valuesOf = (page, target, properties) =>
  page.evaluate(
    ({ id, names }) => {
      const style = getComputedStyle(
        document.querySelector(`[data-testid="${id}"]`),
      );
      return names.map((name) => `${name}: ${style.getPropertyValue(name)}`);
    },
    { id: target, names: properties },
  );

const COMPARED = {
  forcedColorsVisible: ({ page }, a) => forcedColorsBoundary(page, a.target),
  sameBoxAsReference: ({ page }, a) => boxOf(page, a.target),
  computedUnchanged: ({ page }, a) =>
    valuesOf(page, a.target, a.expect.computedUnchanged),
};

/** Judges one assertion of a browser oracle on one site of the build. */
export async function judgeAssertion(browser, sites, context, a) {
  const { fixture } = context;
  const document = pageFor(documentsOf(fixture), a).name;
  const site = sites.of(a.state);
  const on = (from, task) =>
    withPage(browser, from, fixture, a, document, task);
  const kind = Object.keys(a.expect).find((name) => COMPARED[name] != null);
  if (kind == null) return on(site, (session) => evaluateAssertion(session, a));
  const read = (from) => on(from, (session) => COMPARED[kind](session, a));
  const [reference, migrated] = [await read(sites.reference), await read(site)];
  if (kind === 'forcedColorsVisible')
    return [result(kind, { boundaryPixels: { reference, migrated } })];
  const served = site.hydrates ? { served: await read(sites.still) } : {};
  return [result(kind, { reference, migrated, ...served })];
}

/** The same assertion on the reference itself: before and after. */
export async function judgeReference(browser, sites, context, a) {
  const document = pageFor(documentsOf(context.fixture), a).name;
  const compared = Object.keys(a.expect).some((name) => COMPARED[name] != null);
  // The reference is what these compare with.
  if (compared && a.expect.forcedColorsVisible == null) return null;
  const results = await withPage(
    browser,
    sites.reference,
    context.fixture,
    a,
    document,
    async (session) => {
      if (!compared) return evaluateAssertion(session, a);
      const pixels = await forcedColorsBoundary(session.page, a.target);
      return [
        result('forcedColorsVisible', {
          boundaryPixels: { reference: pixels, migrated: pixels },
        }),
      ];
    },
  );
  return results;
}

// ---------------------------------------------------------------------------
// The cascade.

/** ORC-CSS on every document of the page. */
export async function judgeCascade(browser, root, sites, context) {
  const { fixture, page, profile } = context;
  const dist = path.join(root, 'dist/pandamstyle');
  const referenceDir = path.join(repo, path.dirname(fixture.inputs[0].path));
  const at = { state: 'rest' };
  const out = [];
  for (const { name } of documentsOf(fixture)) {
    const css = ['reference.css', ...(name === ROUTE ? ['route.css'] : [])]
      .map((file) => fs.readFileSync(path.join(referenceDir, file), 'utf8'))
      .join('\n');
    const open = (site, task) =>
      withPage(browser, site, fixture, at, name, task);
    out.push({
      document: name,
      ...(await open(sites.reference, (a) =>
        open(sites.still, (b) =>
          compareCascade(
            {
              page: a.page,
              css,
              assets: (url) => fs.readFileSync(path.join(referenceDir, url)),
            },
            {
              page: b.page,
              css: fs.readFileSync(path.join(dist, 'styles.css'), 'utf8'),
              assets: (url) => fs.readFileSync(path.join(dist, url)),
            },
          ),
        ),
      )),
    });
  }
  const ref = profile === 'web' ? WEB_TARGET.to : WEB_TARGET.from;
  const all = (field) =>
    out.flatMap((row) =>
      row[field].map((r) => ({ document: row.document, ...r })),
    );
  const isRewrite = (row) =>
    row.migrated == null &&
    REWRITES.some(
      (r) =>
        r.page === page &&
        r.value === row.reference &&
        r.missing.includes(row.property),
    );
  // The browser writes `-webkit-app-region` without its prefix.
  const isOtherTarget = (row) =>
    row.migrated == null &&
    [row.property, `-webkit-${row.property}`].some(
      (name) => (TARGET_ONLY[name] ?? ref) !== ref,
    );
  const isAddition = (row) =>
    ADDITIONS.some(
      (a) => a.page === page && a.values[row.property] === row.migrated,
    );
  const different = all('different');
  const extra = all('extra');
  return {
    documents: out.map(({ document, conditions, elements }) => ({
      document,
      conditions,
      elements,
    })),
    different: different.filter((r) => !isRewrite(r) && !isOtherTarget(r)),
    rewritten: different.filter(isRewrite),
    otherTarget: different.filter(isOtherTarget),
    extra: extra.filter((r) => !isAddition(r)),
    added: extra.filter(isAddition),
  };
}

/** The results of the ORC-CSS rows, from one reading of the cascade. */
export function cascadeResults(a, cascade, root, fixture) {
  if (a.id === 'FORMS-C2')
    return [
      result('declarationsEquivalent', {
        different: cascade.different.filter((d) =>
          /^font-|^line-height/.test(d.property),
        ),
      }),
    ];
  const results = [
    result('declarationsEquivalent', { different: cascade.different }),
    result('noExtraEffect', { extra: cascade.extra }),
  ];
  if (fixture.inputs.some((i) => i.path.endsWith('/route.css'))) {
    // The classes that only the second document has.
    const classes = (name) =>
      new Set(
        [
          ...fs
            .readFileSync(path.join(root, 'dist', name), 'utf8')
            .matchAll(/class="([^"]*)"/g),
        ].flatMap((m) => m[1].split(' ')),
      );
    const first = classes('ssr.html');
    const css = fs.readFileSync(
      path.join(root, 'dist/pandamstyle/styles.css'),
      'utf8',
    );
    const own = [...classes('ssr-route.html')].filter((c) => !first.has(c));
    results.push(
      result('routeRulesOnlyInRoute', {
        onFirstDocument: own.filter((c) => css.includes(`.${c}:`)),
      }),
    );
  }
  return results;
}

// ---------------------------------------------------------------------------
// The states.

/** What the state of a cell needs after the page is open, on both pages. */
async function enter({ page }, { state, target, show }, spec) {
  if (show === 'back') await showRoute(page, 'back');
  if (state === 'scrolled')
    await page.evaluate((id) => {
      const e = document.querySelector(`[data-testid="${id}"]`);
      e.scrollTop = 400;
      e.scrollLeft = 300;
    }, target);
  if (state !== 'keyboard-navigation') return;
  const at = () =>
    page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
  for (let i = 0; i < 40 && (await at()) !== target; i++)
    await page.keyboard.press('Tab');
  if ((await at()) !== target) throw new Error(`no focus on ${target}`);
  for (const key of spec.keys) await page.keyboard.press(key);
  // The keys scroll smoothly: the end is two equal positions, 100 ms apart.
  let last = null;
  for (let now = ''; now !== last; ) {
    last = now;
    await page.waitForTimeout(100);
    now = await page.evaluate((id) => {
      const e = document.querySelector(`[data-testid="${id}"]`);
      return `${e.scrollLeft} ${e.scrollTop}`;
    }, target);
  }
}

/** One state on both pages: boxes, computed styles, and pixels if asked. */
export async function compareCell(browser, sites, context, cell, pixels) {
  const { fixture } = context;
  const { viewport, state, target, show } = cell;
  const a = { viewport, state, target, oracle: 'ORC-STATE' };
  const shown = show === ROUTE ? ROUTE : HOME;
  // One page after the other: Firefox gives the pointer to one page only.
  const read = (site, document, one) =>
    withPage(browser, site, fixture, a, document, async (session) => {
      const { page } = session;
      await enter(session, one, context);
      const shot = pixels ? await page.screenshot(SHOT) : null;
      // The animations of both pages are read at the same instant.
      await page.evaluate(() =>
        document.getAnimations().forEach((animation) => {
          animation.pause();
          animation.currentTime = 500;
        }),
      );
      return { shot, elements: await elementsOf(page) };
    });
  const reference = await read(sites.reference, shown, {
    ...cell,
    show: shown,
  });
  const migrated = await read(
    sites.of(state),
    show === 'back' ? ROUTE : shown,
    cell,
  );
  return {
    shots: [reference.shot, migrated.shot],
    elements: await compareElements(reference.elements, migrated.elements),
  };
}

async function judgeCell(browser, sites, context, cell) {
  const once = () => compareCell(browser, sites, context, cell, true);
  // The rasterizer is not deterministic: the reference page can differ from
  // itself by a few pixels of an outline. A difference that some rendering of
  // the reference does not have with some rendering of the migrated page is
  // noise; the count of the first pair is kept.
  const { shots, elements } = await once();
  const seen = shots.map((shot) => [shot]);
  let pixels = differentPixels(...shots);
  const first = pixels.different;
  // Other boxes or styles are a real difference, which no rendering removes.
  const real =
    elements.structure !== 'same' ||
    elements.boxes.length > 0 ||
    unexplainedStyles(context, elements.styles).length > 0;
  const most = real ? 1 : RENDERINGS;
  while (pixels.different > 0 && seen[0].length < most) {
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
    ...elements,
  };
}

/** The same difference of styles in many states is one row. */
export function mergeStyles(states) {
  const styles = new Map();
  for (const state of states) {
    for (const row of state.styles) {
      const key = JSON.stringify(row);
      const held = styles.get(key) ?? { ...row, states: 0 };
      held.states += 1;
      styles.set(key, held);
    }
    state.styles = state.styles.length;
  }
  return { states, styleDifferences: [...styles.values()] };
}

/** Every cell of the page. */
export const judgeCells = async (browser, sites, context, cells) =>
  mergeStyles(
    await pool(cells, WIDTH, (cell) =>
      judgeCell(browser, sites, context, cell),
    ),
  );

// ---------------------------------------------------------------------------
// The loads.

const STYLE_DELAY = 300;

async function loadsOf(browser, site, fixture, document) {
  const [{ width, height }] = fixture.viewports;
  const context = await browser.newContext({ viewport: { width, height } });
  try {
    const page = await context.newPage();
    const answers = [];
    const kinds = { stylesheet: 1, image: 1, font: 1, script: 1 };
    const note = (request, status, bytes) => {
      const kind = request.resourceType();
      const { origin, pathname } = new URL(request.url());
      answers.push({
        address: pathname,
        kind: kinds[kind] ? kind : `other: ${kind}`,
        status,
        ...(origin === site.origin ? {} : { other: true }),
        ...(bytes == null ? {} : { sha256: sha256(bytes).slice(0, 32) }),
      });
    };
    const pending = [];
    page.on('requestfailed', (request) =>
      note(request, request.failure().errorText),
    );
    page.on('requestfinished', (request) => {
      if (request.resourceType() === 'document') return;
      pending.push(
        (async () => {
          const response = await request.response();
          note(request, response.status(), await response.body());
        })(),
      );
    });
    // A late stylesheet shows whether something is painted before it.
    await page.route('**/*.css', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, STYLE_DELAY));
      await route.continue();
    });
    await page.goto(`${site.origin}/${document}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    const paint = await page.evaluate(async () => {
      const first = () =>
        performance.getEntriesByName('first-contentful-paint');
      while (first().length === 0)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      const sheets = performance
        .getEntriesByType('resource')
        .filter((e) => new URL(e.name).pathname.endsWith('.css'));
      return {
        first: Math.round(first()[0].startTime),
        styled: Math.round(Math.max(...sheets.map((e) => e.responseEnd))),
        rules: [...document.styleSheets].reduce(
          (sum, sheet) => sum + sheet.cssRules.length,
          0,
        ),
      };
    });
    let steps;
    if (site.hydrates) {
      await hydrated(page);
      steps = [];
      await page.evaluate(() => {
        window.sheet = document.styleSheets[0];
      });
      for (const way of document === HOME ? ['settings', 'back'] : []) {
        await showRoute(page, way);
        steps.push({
          show: way,
          sameSheet: await page.evaluate(
            () =>
              document.styleSheets.length === 1 &&
              document.styleSheets[0] === window.sheet,
          ),
        });
      }
      await page.waitForLoadState('networkidle');
    }
    await Promise.all(pending);
    answers.sort((a, b) => (a.address < b.address ? -1 : 1));
    return { answers, paint, steps };
  } finally {
    await context.close();
  }
}

/** What each document loads, beside what its reference loads. */
export async function judgeLoads(browser, sites, { fixture }) {
  const rows = [];
  for (const { name } of documentsOf(fixture)) {
    const reference = await loadsOf(browser, sites.reference, fixture, name);
    const migrated = await loadsOf(browser, sites.live, fixture, name);
    rows.push({
      document: name,
      reference: reference.answers,
      migrated: migrated.answers,
      paint: migrated.paint,
      ...(migrated.steps == null ? {} : { steps: migrated.steps }),
    });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The hydration.

const classesOf = (page) =>
  page.evaluate(() =>
    [
      document.documentElement,
      document.body,
      ...document.body.querySelectorAll('*'),
    ].map((e) => ({
      element: e.getAttribute('data-testid') ?? e.localName,
      classes: e.className,
    })),
  );

/**
 * The document of the server, then the one that React has taken: the same
 * classes, and nothing in the console of a production build and of a
 * development build, which is the one that reports a mismatch.
 */
export async function judgeHydration(browser, roots, context, sites) {
  const { fixture } = context;
  const routes = [];
  const messages = [];
  const listen = (page, origin) => {
    const add = (text) => messages.push(text.split(origin).join('<origin>'));
    page.on('console', (m) => {
      if (!['warning', 'error'].includes(m.type())) return;
      const { url } = m.location();
      add(`${m.type()}: ${m.text()}`.slice(0, 300) + (url ? ` (${url})` : ''));
    });
    page.on('pageerror', (error) => add(`error: ${error.message}`));
  };
  const answer = await (await fetch(`${sites.live.origin}/`)).text();
  const still = await (await fetch(`${sites.still.origin}/${HOME}`)).text();
  const development = await applicationSite(roots.development, context, true);
  try {
    for (const [mode, site] of [
      ['production', sites.live],
      ['development', development],
    ])
      for (const { name } of documentsOf(fixture)) {
        const read = async (javaScriptEnabled) => {
          const own = await browser.newContext({ javaScriptEnabled });
          try {
            const page = await own.newPage();
            listen(page, site.origin);
            await page.goto(`${site.origin}/${name}`);
            if (javaScriptEnabled) {
              await hydrated(page);
              // An effect can change a class after the first frame.
              await page.waitForTimeout(100);
            }
            return await classesOf(page);
          } finally {
            await own.close();
          }
        };
        const before = await read(false);
        const after = await read(true);
        routes.push({
          mode,
          document: name,
          elements: before.length,
          different: before.flatMap(({ element, classes }, i) =>
            classes === after[i]?.classes
              ? []
              : [
                  {
                    element,
                    before: classes,
                    after: after[i]?.classes ?? null,
                  },
                ],
          ),
        });
      }
  } finally {
    development.close();
  }
  return {
    server: {
      sameAsStatic:
        answer.replace(
          /<script async="" src="[^"]*" type="module"><\/script>/,
          '',
        ) === still,
    },
    routes,
    console: messages,
  };
}

// ---------------------------------------------------------------------------

/** One row of the record: an assertion of the corpus with its verdict. */
export const assertionRow = (a, results, reference) => ({
  id: a.id,
  oracle: a.oracle,
  case: a.case,
  ...(reference == null ? {} : { reference: rowStatus(a.case, reference) }),
  status: rowStatus(a.case, results),
  results,
});

export { cellsOf, isCascade, isVocabulary };
