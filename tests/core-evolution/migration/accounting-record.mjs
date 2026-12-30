/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
// The committed accounting of the ten pages: its inputs and its totals, and
// the check that needs neither a build nor a browser.
//
//   node tests/core-evolution/migration/accounting-record.mjs [<record>]

import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../../../tools/pms/is-main.mjs';
import {
  ACCOUNTED,
  ADDITIONS,
  DOCUMENTS,
  MUTATIONS,
  REWRITES,
  TARGET_ONLY,
} from './accounting-rules.mjs';
import { APP_FILES, here, repo, sha256 } from './build.mjs';

export const ACCOUNTING_RECORD = 'accounting.v1.json';
const CORPUS = path.join(here, '../corpus');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const RESULTS = ['direct', 'token', 'rewrite'];
const CODE = [
  'accounting-cascade.mjs',
  'accounting-record.mjs',
  'accounting-rules.mjs',
  'accounting-source.mjs',
  'accounting.mjs',
  'build.mjs',
  'compare.mjs',
  'pages.mjs',
];

function filesOf(name) {
  const file = path.join(here, name);
  if (!fs.statSync(file).isDirectory()) return [file];
  return fs
    .readdirSync(file, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** The pages, the definition, the reference and the accounting itself. */
export function accountingInputs() {
  const { fixtures } = json(path.join(CORPUS, 'corpus.v1.json'));
  const files = [
    ...[...APP_FILES, ...CODE].flatMap(filesOf),
    path.join(CORPUS, 'accounting.v1.json'),
    ...ACCOUNTED.flatMap(({ fixture }) =>
      fixtures
        .find((f) => f.id === fixture)
        .inputs.map((i) => path.join(repo, i.path)),
    ),
  ];
  return Object.fromEntries(
    files
      .map((file) => [
        path.relative(repo, file).split(path.sep).join('/'),
        sha256(fs.readFileSync(file)),
      ])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

export function summarize(pages) {
  const count = (rows) => ({
    declarations: rows.length,
    ...Object.fromEntries(
      [...new Set([...RESULTS, ...rows.map((r) => r.result)])].map((result) => [
        result,
        rows.filter((r) => r.result === result).length,
      ]),
    ),
  });
  return {
    all: count(pages.flatMap((p) => p.rows)),
    byFixture: Object.fromEntries(pages.map((p) => [p.fixture, count(p.rows)])),
  };
}

/** Neither form paints, moves or takes the pointer, and the control does. */
export const emptyClipProved = ({ original, rewrite, control }) =>
  same(original, { paintedPixels: 0, samePlace: true, takesPointer: false }) &&
  same(rewrite, original) &&
  control.paintedPixels > 0 &&
  control.takesPointer;

const camel = (property) =>
  property.replace(/^-/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/** Every reason for which a record is not the accounting of this checkout. */
export function accountingProblems(record) {
  const inputs = accountingInputs();
  const stale = [
    ...new Set([...Object.keys(inputs), ...Object.keys(record.inputs)]),
  ].filter((file) => inputs[file] !== record.inputs[file]);
  if (stale.length > 0)
    return stale.map((file) => `${file} changed: run accounting.mjs again`);
  const problems = [];
  if (
    !same(
      record.pages.map((p) => p.fixture),
      ACCOUNTED.map((p) => p.fixture),
    )
  )
    return ['the record does not hold each reference page, once'];
  const { stylesheets, totals } = json(path.join(CORPUS, 'accounting.v1.json'));
  const lines = new Map();
  const lineOf = (at) => {
    const [file, line] = at.split(':');
    if (!lines.has(file))
      lines.set(
        file,
        fs.readFileSync(path.join(here, file), 'utf8').split('\n'),
      );
    return lines.get(file)[line - 1];
  };
  for (const page of record.pages) {
    const originals = stylesheets
      .filter((s) => s.fixtureId === page.fixture)
      .flatMap((s) => s.declarations);
    if (
      !same(
        page.rows.map((r) => r.id),
        originals.map((d) => d.id),
      )
    ) {
      problems.push(`${page.fixture}: not every declaration, once`);
      continue;
    }
    page.rows.forEach((row, i) => {
      const { property, value } = originals[i];
      const wrong = (why) => problems.push(`${row.id} (${property}): ${why}`);
      if (!RESULTS.includes(row.result)) wrong(row.result);
      const rewrite = REWRITES.find(
        (r) =>
          page.documents.some((d) => d.page === r.page) &&
          r.property === property &&
          r.value === value,
      );
      if ((row.result === 'rewrite' ? row.rule : undefined) !== rewrite?.id)
        wrong('the rewrite is not the one of the rules');
      if (row.only !== TARGET_ONLY[property]) wrong('its target is not named');
      if (row.at.length === 0 || row.css.length === 0)
        wrong('no source line and no emitted CSS');
      const tokens = row.css.some((css) => css.includes('var(--'));
      if (row.result !== 'rewrite' && (row.result === 'token') !== tokens)
        wrong(`${row.result} is not what the CSS shows`);
      for (const at of row.at)
        if (!(lineOf(at) ?? '').trim()) wrong(`${at} holds nothing`);
      const family = property.split('-')[0];
      if (
        !row.css.some((css) => css.includes(`${family}`)) &&
        !row.at.some((at) => lineOf(at).includes(camel(property)))
      )
        wrong('neither the line nor the CSS names the property');
    });
  }
  if (!same(record.totals, summarize(record.pages)))
    problems.push('the totals are not the ones of the rows');
  if (record.totals.all.declarations !== totals.all)
    problems.push(
      `${record.totals.all.declarations} of ${totals.all} declarations`,
    );
  if (
    !same(
      record.mutations.map((m) => [m.id, m.refused]),
      MUTATIONS.map((m) => [m.id, m.refused != null]),
    ) ||
    record.mutations.some(
      (m, i) => !m.found?.includes(MUTATIONS[i].refused ?? MUTATIONS[i].finds),
    )
  )
    problems.push('the record does not show each mutation caught');
  if (!emptyClipProved(record.proofs.emptyClip))
    problems.push('the rewrite of an empty clip is not proved');
  const names = record.pages.flatMap((p) => p.documents.map((d) => d.page));
  if (!same(names.sort(), Object.keys(DOCUMENTS).sort()))
    problems.push('the record does not hold each document, once');
  for (const { page } of [...REWRITES, ...ADDITIONS])
    if (!names.includes(page)) problems.push(`no page ${page}`);
  return problems;
}

if (isMain(import.meta.url)) {
  const file = process.argv[2] ?? path.join(here, ACCOUNTING_RECORD);
  const problems = accountingProblems(json(file));
  for (const problem of problems) console.error(problem);
  console.log(`page accounting: ${problems.length} problems`);
  process.exitCode = problems.length > 0 ? 1 : 0;
}
