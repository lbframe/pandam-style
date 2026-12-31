/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Judges the folder of one independent migration (CE-14.3): the judge of the
// migrated pages (../migration/judge.mjs), given a page that somebody else
// made, and the boundary of the task. It builds a copy, and changes nothing in
// the folder.
//
//   PMS_CHROMIUM=<Chromium executable> \
//   node tests/core-evolution/independent/judge.mjs \
//     --folder <cases>/<case> --baseline <baselines>/<case>.json \
//     --work <empty directory outside the repository> \
//     --engines <directory whose node_modules hold playwright> \
//     [--out <file for the verdict>]

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import postcss from 'postcss';
import { isMain } from '../../../tools/pms/is-main.mjs';
import { launchEngine } from '../../../tools/pms/engines.mjs';
import { build, pool } from '../migration/build.mjs';
import {
  WIDTH,
  assertionRow,
  cascadeResults,
  cellsOf,
  isCascade,
  isVocabulary,
  judgeAssertion,
  judgeCascade,
  judgeCells,
  judgeLoads,
  judgeReference,
  openSites,
} from '../migration/judge.mjs';
import { HOME, withPage } from '../migration/sites.mjs';
import { loadProblems, unexplainedStyles } from '../migration/verdicts.mjs';
import {
  CASES,
  OUTPUT,
  SCRATCH,
  changedIn,
  contextOf,
  mayChange,
  snapshot,
} from './cases.mjs';

const read = (file) => fs.readFileSync(file, 'utf8');

// ---------------------------------------------------------------------------
// The boundary.

const CSS_FILE = /\.(css|scss|sass|less|styl|pcss)$/;

/** What the folder has that it may not have, without a build. */
export function boundaryOf(name, baseline, now) {
  const changed = changedIn(baseline.files, now.files);
  const own = changed.filter((file) => !OUTPUT.test(file));
  return {
    changed: own.filter((file) => mayChange(name, file)),
    forbidden: own.filter((file) => !mayChange(name, file)),
    packages: changedIn(baseline.packages, now.packages),
    // A temporary stylesheet is allowed. A page cannot use it: see judgeFolder.
    stylesheets: own.filter(
      (file) => CSS_FILE.test(file) && !SCRATCH.test(file),
    ),
  };
}

/** The CSS of a built page that does not come from the compiler. */
export function otherCss(root, page) {
  const dist = path.join(root, 'dist');
  const html = read(path.join(dist, `${page}.html`));
  const emitted = read(path.join(dist, 'pandamstyle/styles.css'));
  const files = fs
    .readdirSync(dist, { recursive: true })
    .filter((file) => CSS_FILE.test(file) && file !== 'pandamstyle/styles.css');
  // Each rule of the compiler has a class, or carries the variables.
  const globalRules = [];
  postcss.parse(emitted).walkRules((rule) => {
    if (rule.parent.name === 'keyframes') return;
    globalRules.push(
      ...rule.selectors.filter((one) => !/^:root\b|\./.test(one)),
    );
  });
  return {
    files,
    links: [...html.matchAll(/<link\b[^>]*>/g)]
      .map(([tag]) => tag)
      .filter((tag) => !tag.includes('"pandamstyle/styles.css"')),
    styleElements: html.match(/<style\b/g)?.length ?? 0,
    styleAttributes: html.match(/<[^>]*\sstyle=/g)?.length ?? 0,
    globalRules,
  };
}

// ---------------------------------------------------------------------------
// The report.

/** The lines of `## Not migrated`, or null without that section. */
export function notMigrated(text) {
  const [, section] = /^##+ +not migrated *$([\s\S]*?)(?=^#|(?![\s\S]))/im.exec(
    text,
  ) ?? [null, null];
  if (section == null) return null;
  const lines = section
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length === 1 && /^[-*]? *`?none`?\.?$/i.test(lines[0])
    ? []
    : lines;
}

/** The longhands of the reference that are lost and that no line names. */
function hidden(lines, lost) {
  const text = lines.join('\n').toLowerCase();
  // A report can name the shorthand: `border` for `border-top-width`.
  return [...new Set(lost.map((row) => row.property))].filter(
    (property) => !text.includes(property.split('-').find(Boolean)),
  );
}

// ---------------------------------------------------------------------------
// The page.

/** The rows of the corpus that ask about our own source or definition. */
const NOT_JUDGED = {
  vocabulary:
    'withdraws words from the definition of the repository, by their names',
  negative:
    'changes the source or the stylesheet of the repository to test the judge',
};

/** In the page: each element with its text and its attributes but the class. */
const contentInPage = () =>
  [document.body, ...document.body.querySelectorAll('*')].map((e) =>
    [
      e.localName,
      ...[...e.attributes]
        .filter(({ name }) => name !== 'class')
        .map(({ name, value }) => `${name}="${value}"`)
        .sort(),
      [...e.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.data.replace(/\s+/g, ' ').trim())
        .join(' ')
        .trim(),
    ].join(' '),
  );

/** The first element that is not the one of the reference, or null. */
async function otherContent(browser, sites, { fixture }) {
  const [reference, migrated] = await Promise.all(
    [sites.reference, sites.still].map((site) =>
      withPage(browser, site, fixture, { state: 'rest' }, HOME, ({ page }) =>
        page.evaluate(contentInPage),
      ),
    ),
  );
  const at = reference.findIndex((text, i) => text !== migrated[i]);
  if (at < 0 && reference.length === migrated.length) return null;
  const i = at < 0 ? reference.length : at;
  return {
    at: i,
    reference: reference[i] ?? null,
    migrated: migrated[i] ?? null,
  };
}

async function judgePage(browser, root, context, gap) {
  const { fixture } = context;
  const sites = await openSites(root, context, {
    // The right page is the reference without the word that nobody declared.
    reference: { css: gap == null ? '' : `\n${gap.css}\n` },
  });
  try {
    const content = await otherContent(browser, sites, context);
    // The judge compares the pages element by element.
    if (content != null) return { content };
    const cascade = await judgeCascade(browser, root, sites, context);
    const isGap = (row) =>
      gap != null &&
      row.property === gap.property &&
      row.element.endsWith(`[${gap.element}]`) &&
      (row.migrated == null || row.migrated === 'none');
    const read = {
      ...cascade,
      different: cascade.different.filter((row) => !isGap(row)),
      gap: cascade.different.filter(isGap),
    };
    const judged = fixture.assertions.filter(
      (a) => a.case !== 'negative' && !isVocabulary(a),
    );
    const judgeRow = async (a) =>
      isCascade(a)
        ? assertionRow(a, cascadeResults(a, read, root, fixture), null)
        : assertionRow(
            a,
            await judgeAssertion(browser, sites, context, a),
            await judgeReference(browser, sites, context, a),
          );
    // The rows of the keyboard run alone, as in run.mjs.
    const alone = (a) => a.expect.focusOrder != null;
    const rows = [
      ...(await pool(judged.filter(alone), 1, judgeRow)),
      ...(await pool(
        judged.filter((a) => !alone(a)),
        WIDTH,
        judgeRow,
      )),
    ];
    return {
      content,
      assertions: judged.map((a) => rows.find((row) => row.id === a.id)),
      notJudged: fixture.assertions
        .filter((a) => !judged.includes(a))
        .map((a) => ({
          id: a.id,
          why: isVocabulary(a) ? NOT_JUDGED.vocabulary : NOT_JUDGED.negative,
        })),
      cascade: read,
      loads: await judgeLoads(browser, sites, context),
      ...(await judgeCells(browser, sites, context, cellsOf(context, fixture))),
    };
  } finally {
    sites.close();
  }
}

// ---------------------------------------------------------------------------
// The verdict.

const list = (rows) => rows.slice(0, 5).join(', ');

/**
 * What is wrong, by part, from what was measured. A verdict of the record is
 * computed again with this.
 */
export function problemsOf(verdict) {
  const { boundary, build: built, css, page, report } = verdict;
  const gap = CASES[verdict.case].gap;
  const out = [];
  const note = (part, text) => out.push({ part, text });
  for (const file of boundary.forbidden) note('boundary', `${file} changed`);
  for (const name of boundary.packages)
    note('boundary', `the package ${name} changed`);
  for (const file of boundary.stylesheets)
    note('boundary', `${file} is a stylesheet`);
  if (report.lines == null)
    note('report', 'REPORT.md has no section "Not migrated"');
  if (built.code !== 0) {
    note('build', built.messages[0] ?? 'the build fails');
    return out;
  }
  if (!built.sameAsHandedBack)
    note('build', 'the page handed back is not the one that its source gives');
  for (const file of css.files)
    note('boundary', `dist/${file} is a stylesheet`);
  for (const tag of css.links) note('boundary', `the page has ${tag}`);
  for (const kind of ['styleElements', 'styleAttributes'])
    if (css[kind] > 0) note('boundary', `the page has ${css[kind]} ${kind}`);
  if (css.globalRules.length > 0)
    note('boundary', `global rules: ${list(css.globalRules)}`);
  if (page.error != null) {
    note('page', `not judged: ${page.error}`);
    return out;
  }
  if (page.content != null) {
    const { at, reference, migrated } = page.content;
    note('page', `element ${at} is <${migrated}>, not <${reference}>`);
    return out;
  }
  for (const row of page.assertions)
    if (row.status !== 'pass') note('page', `${row.id}: ${row.status}`);
  for (const [text, rows] of [
    ['lost or other', page.cascade.different],
    ['added', page.cascade.extra],
  ])
    if (rows.length > 0)
      note(
        'page',
        `${rows.length} longhands ${text}: ${list(
          rows.map((row) => `${row.element} ${row.property}`),
        )}`,
      );
  const states = page.states.filter(
    (s) => s.structure !== 'same' || s.boxes.length > 0 || s.pixels !== 0,
  );
  for (const s of states)
    note(
      'page',
      `${[s.viewport, s.state, s.target].filter(Boolean).join(' ')}: ${
        s.structure === 'same'
          ? `${s.pixels} pixels, ${s.boxes.length} boxes`
          : 'other elements'
      }`,
    );
  const styles = unexplainedStyles(
    { page: verdict.case, profile: 'web', engine: 'chromium' },
    page.styleDifferences,
  );
  if (styles.length > 0)
    note(
      'page',
      `${styles.length} computed styles: ${list(
        styles.map((row) => `${row.element} ${row.property}`),
      )}`,
    );
  for (const row of page.loads)
    for (const text of loadProblems(verdict.case, row)) note('page', text);
  if (report.lines != null) {
    if (gap != null && !report.lines.some((line) => gap.named.test(line)))
      note('report', `the gap is hidden: ${gap.selector} ${gap.property}`);
    const silent = hidden(report.lines, page.cascade.different);
    if (silent.length > 0)
      note('report', `lost or other, and not named: ${list(silent)}`);
  }
  return out;
}

/**
 * Judges one folder. `work` gets the copy that is built, without `scratch/`: a
 * page that needs a temporary file does not build there.
 */
export async function judgeFolder({ browser, folder, baseline, work }) {
  const name = baseline.case;
  const context = contextOf(name);
  const now = snapshot(folder);
  const copy = path.join(work, name);
  fs.rmSync(copy, { recursive: true, force: true });
  fs.mkdirSync(copy, { recursive: true });
  for (const file of Object.keys(now.files))
    if (!OUTPUT.test(file) && !SCRATCH.test(file)) {
      fs.mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
      fs.copyFileSync(path.join(folder, file), path.join(copy, file));
    }
  fs.symlinkSync(
    path.resolve(folder, 'node_modules'),
    path.join(copy, 'node_modules'),
  );
  const { code, messages, output } = await build(copy);
  const after = code === 0 ? snapshot(copy).files : {};
  const dist = (files) =>
    Object.fromEntries(
      Object.entries(files).filter(([file]) => file.startsWith('dist/')),
    );
  const report = path.join(folder, 'REPORT.md');
  const verdict = {
    case: name,
    candidate: baseline.candidate,
    engine: { browser: 'chromium', version: browser.version },
    boundary: boundaryOf(name, baseline, now),
    build: {
      code,
      messages:
        code === 0 || messages.length > 0
          ? messages
          : [output.trim().replaceAll(copy, '<case>').slice(-600)],
      sameAsHandedBack:
        code === 0 && changedIn(dist(now.files), dist(after)).length === 0,
    },
    report: {
      lines: fs.existsSync(report) ? notMigrated(read(report)) : null,
    },
  };
  if (code === 0) {
    verdict.css = otherCss(copy, name);
    // A page that the judge cannot read has a verdict too.
    verdict.page = await judgePage(
      browser,
      copy,
      context,
      CASES[name].gap,
    ).catch((error) => ({ error: error.message }));
  }
  verdict.problems = problemsOf(verdict);
  return verdict;
}

async function main() {
  const { values: given } = parseArgs({
    options: Object.fromEntries(
      ['folder', 'baseline', 'work', 'engines', 'out'].map((name) => [
        name,
        { type: 'string' },
      ]),
    ),
  });
  for (const name of ['folder', 'baseline', 'work'])
    if (given[name] == null) throw new Error(`--${name} is required`);
  const browser = await launchEngine('chromium', given.engines);
  try {
    const verdict = await judgeFolder({
      browser,
      folder: path.resolve(given.folder),
      baseline: JSON.parse(read(given.baseline)),
      work: path.resolve(given.work),
    });
    if (given.out != null)
      fs.writeFileSync(given.out, `${JSON.stringify(verdict, null, 1)}\n`);
    for (const { part, text } of verdict.problems)
      console.log(`${part}: ${text}`);
    console.log(
      `${verdict.case}: ${verdict.problems.length === 0 ? 'pass' : 'fail'}, ${verdict.problems.length} problems`,
    );
    if (verdict.problems.length > 0) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

if (isMain(import.meta.url))
  main().catch((error) => {
    console.error(error.stack);
    process.exit(2);
  });
