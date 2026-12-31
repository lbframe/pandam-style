/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
// CE-14.1: accounts for every declaration of the ten reference pages in the
// migrated application. See docs/research/ce-14.1-migration.md.
//
//   node tests/core-evolution/migration/accounting.mjs \
//     --work <empty directory outside the repository> \
//     --playwright <directory whose node_modules hold playwright-core> \
//     --archives <output of package-qualification.js --candidate-archives> \
//     [--browser <Chromium executable>] [--shots <directory>] [--record <file>]
//
// A declaration is migrated when the migrated page gives, with the same value,
// each longhand that the declaration wins: on every element, in every state and
// under every set of media conditions of the two stylesheets.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  extractDeclarations,
  redactValue,
} from '../../../tools/coverage/declarations.mjs';
import { serve } from '../check-references.mjs';
import {
  expandInPage,
  matchInPage,
  readStylesheet,
  selectorsFor,
  walkCascades,
} from './accounting-cascade.mjs';
import { SHOT, differentPixels } from './compare.mjs';
import {
  ACCOUNTING_RECORD,
  accountingInputs,
  emptyClipProved,
  summarize,
} from './accounting-record.mjs';
import {
  ACCOUNTED,
  ADDITIONS,
  DOCUMENTS,
  MUTATIONS,
  REWRITES,
  TARGET_ONLY,
} from './accounting-rules.mjs';
import { sourceIndex } from './accounting-source.mjs';
import {
  build,
  candidateArchives,
  here,
  install,
  pool,
  repo,
  variant,
} from './build.mjs';
import { WEB_EDITS, WEB_TARGET } from './pages.mjs';

const VIEWPORT = { width: 1280, height: 900 };
const read = (...file) => fs.readFileSync(path.join(...file), 'utf8');
const json = (...file) => JSON.parse(read(...file));

function options(argv) {
  const names = [
    'work',
    'playwright',
    'archives',
    'browser',
    'shots',
    'record',
  ];
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i].replace(/^--/, '');
    if (!names.includes(name) || argv[i + 1] == null)
      throw new Error(`unknown or empty option ${argv[i]}`);
    out[name] = path.resolve(argv[i + 1]);
  }
  for (const name of ['work', 'playwright', 'archives'])
    if (out[name] == null) throw new Error(`--${name} is required`);
  if (`${out.work}${path.sep}`.startsWith(repo + path.sep))
    throw new Error('--work must be outside the repository');
  return out;
}

const { fixtures } = json(here, '../corpus/corpus.v1.json');
const { stylesheets } = json(here, '../corpus/accounting.v1.json');

/** One reference document or migrated page, read in the browser. */
async function openPage(browser, csp, directory, file, css, base, shot) {
  const { server, origin } = await serve(directory, csp, {});
  const page = await browser.newPage({ viewport: VIEWPORT });
  try {
    await page.goto(`${origin}/${file}`);
    if (shot != null) await page.screenshot({ path: shot });
    const sheet = readStylesheet(css, (url) =>
      fs.readFileSync(path.join(base, url)),
    );
    const matched = await page.evaluate(matchInPage, selectorsFor(sheet.rules));
    const area = await page.evaluate(
      () => document.body.innerText.trim().length,
    );
    return { page, sheet, matched, text: area };
  } finally {
    server.close();
  }
}

// A generated name is a hash: `.x` stands for the class of the declaration and
// `var(--x)` for a token, with its value beside it.
const nameless = (text) =>
  text
    .replaceAll(':not(#\\#)', '')
    .replace(/(\.[\w-]+)\1+/g, '$1')
    .replace(
      /\.(x|pms-)[0-9a-z]+/g,
      (_, start) => `.${start[0] === 'x' ? 'x' : 'pms'}`,
    )
    .replace(/var\(--x[0-9a-z]+\)/g, 'var(--x)')
    .replace(/pms-kf-[0-9a-f]+/g, 'pms-kf');
const written = (property, raw, resolve) =>
  `${property}: ${nameless(raw)}${raw.includes('var(--') ? ` /* ${resolve(raw)} */` : ''}`;
const shown = ({ media, selector }, { property, raw }, resolve) =>
  `${media.map((m) => `@media ${m} `).join('')}${nameless(selector)} { ${written(property, raw, resolve)} }`;

/** The rows of one document: `declaration index -> what the page gives`. */
async function accountPage({
  browser,
  fixture,
  name,
  root,
  sources,
  definition,
  shots,
}) {
  const {
    modules,
    html = 'reference.html',
    css = ['reference.css'],
  } = DOCUMENTS[name];
  const directory = path.join(repo, path.dirname(fixture.inputs[0].path));
  const dist = path.join(root, 'dist');
  const shot = (kind) =>
    shots == null ? null : path.join(shots, `${name}.${kind}.png`);
  const reference = await openPage(
    browser,
    fixture.csp,
    directory,
    html,
    css.map((file) => read(directory, file)).join('\n'),
    directory,
    shot('reference'),
  );
  const migrated = await openPage(
    browser,
    fixture.csp,
    dist,
    `${name}.html`,
    read(dist, 'pandamstyle/styles.css'),
    path.join(dist, 'pandamstyle'),
    shot('migrated'),
  );
  const index = sourceIndex({
    sources,
    root,
    definition,
    pages: modules.map((module) => `src/${module}.jsx`),
  });
  const rows = new Map();
  const row = (declaration) => {
    if (!rows.has(declaration.index))
      rows.set(declaration.index, {
        wins: false,
        at: new Set(),
        css: new Set(),
        token: false,
        different: new Map(),
      });
    return rows.get(declaration.index);
  };
  const extra = new Map();
  const carry = (entry, element, { rule, declaration }, resolve) => {
    const { classes } = migrated.matched.elements[element];
    const [className] = [...rule.selector.matchAll(/\.([\w-]+)/g)]
      .map((m) => m[1])
      .filter((c) => classes.includes(c))
      .slice(-1);
    const text = [...rule.media, rule.selector].join(' ');
    const found = index.find(className, classes, declaration.property, text);
    if (found == null)
      throw new Error(
        `${name}: no source line of ${shown(rule, declaration, resolve)}`,
      );
    entry.at.add(found.at);
    entry.css.add(shown(rule, declaration, resolve));
    if (declaration.raw.includes('var(--')) entry.token = true;
    return found;
  };
  const keyframes = (want, got, resource, resolve) => {
    const [from, to] = [
      reference.sheet.frames.get(want),
      migrated.sheet.frames.get(got),
    ];
    for (const declaration of from ?? []) {
      const { key } = declaration.frame;
      const other = to.find(
        (d) => d.frame.key === key && d.property === declaration.property,
      );
      const entry = row(declaration);
      entry.wins = true;
      entry.at.add(index.frame(resource, declaration.property, key));
      entry.css.add(
        `@keyframes pms-kf { ${key} { ${written(other.property, other.raw, resolve)} } }`,
      );
      if (other.raw.includes('var(--')) entry.token = true;
    }
  };
  const seen = { cells: 0, conditions: new Set() };
  const { cascades } = await walkCascades({
    reference: { sheet: reference.sheet, page: reference.matched },
    migrated: { sheet: migrated.sheet, page: migrated.matched },
    expandAll: (pairs) => reference.page.evaluate(expandInPage, pairs),
    visit({ element, name: where, under, want, got, resolve }) {
      seen.cells += 1;
      under.forEach((condition) => seen.conditions.add(condition));
      for (const [longhand, won] of want) {
        const entry = row(won.declaration);
        entry.wins = true;
        const other = got.get(longhand);
        if (other?.value === won.value) {
          const key = `${element} ${other.rule.index} ${other.declaration.index}`;
          entry.seen ??= new Set();
          if (entry.seen.has(key)) continue;
          entry.seen.add(key);
          const found = carry(entry, element, other, resolve);
          if (
            longhand === 'animation-name' &&
            found.resource != null &&
            won.resolved !== 'none'
          )
            keyframes(won.resolved, other.resolved, found.resource, resolve);
          continue;
        }
        const difference = {
          longhand,
          at: where,
          under,
          reference: won.value,
          migrated: other?.value ?? null,
        };
        const held = entry.different.get(longhand);
        if (held == null || held.under.length > under.length)
          entry.different.set(longhand, difference);
      }
      for (const [longhand, { value }] of got)
        if (!want.has(longhand)) {
          const key = `${longhand}: ${value}`;
          const held = extra.get(key) ?? { longhand, value, at: new Set() };
          held.at.add(where);
          extra.set(key, held);
        }
    },
  });
  // A declaration that never wins must still be written, on the same element.
  const { reference: a, migrated: b } = cascades;
  for (const declaration of reference.sheet.declarations) {
    const entry = row(declaration);
    if (entry.wins || declaration.frame != null) continue;
    const own = JSON.stringify(
      a.longhands(declaration.property, declaration.value),
    );
    a.page.states.forEach((state, s) => {
      for (const element of a.page.elements.keys()) {
        const rule = a
          .rulesOf(state, element)
          .map((id) => a.rules[id])
          .find((r) => r.declarations.includes(declaration));
        if (rule == null) continue;
        entry.matches = true;
        for (const id of b.rulesOf(b.page.states[s], element))
          for (const other of b.rules[id].declarations)
            if (
              !other.property.startsWith('--') &&
              JSON.stringify(
                b.longhands(
                  other.property,
                  b.resolve(other.value, b.variables(element, new Set())),
                ),
              ) === own
            )
              carry(
                entry,
                element,
                { rule: b.rules[id], declaration: other },
                (value) => b.resolve(value, b.variables(element, new Set())),
              );
      }
    });
  }
  await reference.page.close();
  await migrated.page.close();
  return {
    declarations: reference.sheet.declarations,
    rows,
    extra: [...extra.values()],
    text: migrated.text,
    cells: seen.cells,
    conditions: [...seen.conditions].sort(),
    elements: reference.matched.elements.length,
  };
}

/** One row of the record: what became of one original declaration. */
function outcome(place, declaration, entries, page, used) {
  const all = (field) =>
    [...new Set(entries.flatMap((e) => [...e[field]]))].sort();
  const different = entries.flatMap((e) => [...e.different.values()]);
  const base = {
    ...place,
    result: null,
    at: all('at'),
    css: all('css'),
  };
  const only = TARGET_ONLY[declaration.property];
  if (only != null) base.only = only;
  const rewrite = REWRITES.find(
    (r) =>
      r.page === page &&
      r.property === declaration.property &&
      r.value === declaration.value,
  );
  if (rewrite != null) {
    const names = [...new Set(different.map((d) => d.longhand))].sort();
    if (JSON.stringify(names) === JSON.stringify(rewrite.missing)) {
      used.add(rewrite.id);
      return { ...base, result: 'rewrite', rule: rewrite.id };
    }
  }
  if (different.length > 0) return { ...base, result: 'different', different };
  if (base.at.length === 0) return { ...base, result: 'missing' };
  if (!entries.some((e) => e.wins)) base.neverWins = true;
  return { ...base, result: entries.some((e) => e.token) ? 'token' : 'direct' };
}

// `clip: rect(0, 0, 0, 0)` of the two private inputs is rewritten as
// `clip-path: inset(50%)` (tools/coverage). Both must look like a box that is
// not there, keep its place and take no pointer; without them it is there.
async function proveEmptyClip(browser) {
  const page = await browser.newPage({ viewport: { width: 200, height: 120 } });
  const render = async (style) => {
    await page.setContent(
      `<div id="box" style="position:absolute;left:20px;top:20px;width:60px;height:40px;border:5px solid red;background:blue;color:lime;${style}">text that overflows the box<b style="position:absolute;left:70px">out</b></div>`,
    );
    return {
      shot: await page.screenshot(SHOT),
      ...(await page.evaluate(() => {
        const box = document.getElementById('box');
        const { left, top, width, height } = box.getBoundingClientRect();
        const hit = [
          [22, 22],
          [50, 40],
          [55, 45],
          [92, 35],
        ].some(([x, y]) => box.contains(document.elementFromPoint(x, y)));
        return { place: [left, top, width, height], hit };
      })),
    };
  };
  const none = await render('visibility:hidden');
  const out = {};
  for (const [name, style] of [
    ['original', 'clip:rect(0,0,0,0)'],
    ['rewrite', 'clip-path:inset(50%)'],
    ['control', ''],
  ]) {
    const { shot, place, hit } = await render(style);
    out[name] = {
      paintedPixels: differentPixels(shot, none.shot).different,
      samePlace: JSON.stringify(place) === JSON.stringify(none.place),
      takesPointer: hit,
    };
  }
  await page.close();
  return out;
}

async function account(context, only) {
  const { browser, roots, sources, shots } = context;
  const definition = (
    await import(
      pathToFileURL(path.join(roots.electron, 'design.pandamstyle.config.js'))
        .href
    )
  ).default;
  const used = new Set();
  const problems = [];
  const pages = [];
  for (const { fixture: id, build: target, pages: names } of ACCOUNTED) {
    if (only != null && !names.includes(only)) continue;
    const fixture = fixtures.find((f) => f.id === id);
    const results = [];
    for (const name of names)
      results.push(
        await accountPage({
          browser,
          fixture,
          name,
          root: roots[target],
          sources,
          definition,
          shots,
        }),
      );
    names.forEach((name, i) => {
      for (const { longhand, value, at } of results[i].extra) {
        const rule = ADDITIONS.find(
          (a) => a.page === name && a.values[longhand] === value,
        );
        if (rule == null)
          problems.push(
            `${name}: ${longhand}: ${value} is new on ${[...at].join(', ')}`,
          );
        else used.add(rule.id);
      }
      if (results[i].text === 0) problems.push(`${name}: the page is empty`);
    });
    const rows = [];
    for (const sheet of stylesheets.filter((s) => s.fixtureId === id)) {
      const file = path.basename(sheet.path);
      const lines = extractDeclarations(read(repo, sheet.path));
      sheet.declarations.forEach((original, n) => {
        const found = names.flatMap((name, i) => {
          const { css = ['reference.css'] } = DOCUMENTS[name];
          const before = css.indexOf(file);
          if (before < 0) return [];
          const skip = stylesheets
            .filter(
              (s) =>
                s.fixtureId === id &&
                css.slice(0, before).includes(path.basename(s.path)),
            )
            .reduce((sum, s) => sum + s.declarations.length, 0);
          const declaration = results[i].declarations[skip + n];
          return [
            { declaration, entry: results[i].rows.get(declaration.index) },
          ];
        });
        const { declaration } = found[0];
        // The published values have a digest for each text and address.
        const { property, value, position } = lines[n];
        if (
          property !== original.property ||
          redactValue(value).value !== original.value ||
          property !== declaration.property
        )
          throw new Error(`${original.id} is not in ${sheet.path}`);
        const row = outcome(
          { id: original.id, line: position.line },
          declaration,
          found.map((f) => f.entry),
          names[0],
          used,
        );
        rows.push(row);
        if (['different', 'missing'].includes(row.result))
          problems.push(
            `${original.id}: ${declaration.selector} { ${declaration.property}: ${declaration.raw} } is ${row.result} ${JSON.stringify(row.different ?? '')}`,
          );
      });
    }
    pages.push({
      fixture: id,
      profile: target === 'electron' ? WEB_TARGET.from : WEB_TARGET.to,
      documents: names.map((name, i) => ({
        page: name,
        sources: DOCUMENTS[name].modules.map((module) => `src/${module}.jsx`),
        elements: results[i].elements,
        comparisons: results[i].cells,
        conditions: results[i].conditions,
      })),
      rows,
    });
  }
  return { pages, problems, used };
}

/** JSON with one line for each declaration. */
function format(record) {
  const lines = (list, pad) =>
    `[\n${list.map((item) => `${pad} ${JSON.stringify(item)}`).join(',\n')}\n${pad}]`;
  const pages = record.pages.map(
    ({ rows, ...page }) =>
      `  ${JSON.stringify(page).slice(0, -1)},"rows":${lines(rows, '  ')}}`,
  );
  const { pages: _pages, ...head } = record;
  return `${JSON.stringify(head, null, 1).slice(0, -2)},\n "pages": [\n${pages.join(',\n')}\n ]\n}\n`;
}

async function main() {
  const given = options(process.argv.slice(2));
  fs.mkdirSync(given.work, { recursive: true });
  const work = fs.realpathSync(given.work);
  const app = path.join(work, 'app');
  if (fs.existsSync(app)) throw new Error(`${app} exists: use an empty --work`);
  if (given.shots != null) fs.mkdirSync(given.shots, { recursive: true });
  const { chromium } = createRequire(
    path.join(given.playwright, 'package.json'),
  )('playwright-core');
  const { directory } = await candidateArchives(work, given.archives);
  const archives = await install(app, directory);
  const web = [...WEB_EDITS, WEB_TARGET];
  const built = async (name, edits) => {
    const root = variant(app, path.join(work, name), edits);
    return { root, ...(await build(root)) };
  };
  const [electron, plain, ...mutated] = await pool(
    [
      ['electron', []],
      ['web', web],
      ...MUTATIONS.map((m, i) => [`mutation-${i}`, [...web, m.edit]]),
    ],
    3,
    ([name, edits]) => built(name, edits),
  );
  for (const { code, output } of [electron, plain])
    if (code !== 0) throw new Error(output);
  const browser = await chromium.launch({
    chromiumSandbox: true,
    executablePath: given.browser,
  });
  try {
    const engine = { browser: 'chromium', version: browser.version() };
    const context = {
      browser,
      roots: { electron: electron.root, web: plain.root },
      sources: here,
      shots: given.shots,
    };
    const { pages, problems, used } = await account(context, null);
    for (const { id } of [...REWRITES, ...ADDITIONS])
      if (!used.has(id))
        problems.push(`the entry ${id} is not needed any more`);
    const mutations = [];
    for (const [i, { id, page, finds, refused }] of MUTATIONS.entries()) {
      const { root, code, messages } = mutated[i];
      const found =
        code !== 0
          ? messages
          : (
              await account(
                {
                  browser,
                  roots: { electron: electron.root, web: root },
                  sources: root,
                },
                page,
              )
            ).problems;
      const wanted = refused ?? finds;
      const caught = found.filter((text) => text.includes(wanted));
      if ((code !== 0) !== (refused != null) || caught.length === 0)
        problems.push(
          `the mutation "${id}" is not caught: ${found.join('; ')}`,
        );
      mutations.push({
        id,
        page,
        refused: code !== 0,
        found: caught[0] ?? null,
      });
    }
    const emptyClip = await proveEmptyClip(browser);
    if (!emptyClipProved(emptyClip))
      problems.push(
        `the empty clip is not its rewrite: ${JSON.stringify(emptyClip)}`,
      );
    const record = {
      schemaVersion: 1,
      kind: 'core-evolution-page-accounting',
      task: 'CE-14.1',
      engine,
      inputs: accountingInputs(),
      archives,
      totals: summarize(pages),
      proofs: { emptyClip },
      mutations,
      pages,
    };
    for (const problem of problems) console.error(problem);
    console.log(JSON.stringify(record.totals, null, 1));
    fs.writeFileSync(
      given.record ?? path.join(work, ACCOUNTING_RECORD),
      format(record),
    );
    process.exitCode = problems.length > 0 ? 1 : 0;
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.stack);
  process.exit(1);
});
