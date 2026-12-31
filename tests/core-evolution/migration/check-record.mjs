/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Reads the committed records without a browser or a build: their inputs are the
// files of this checkout, every verdict follows from its measurement, and each
// page has every assertion, state, width and engine of the corpus.
//
//   node tests/core-evolution/migration/check-record.mjs [<directory>]

import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../../../tools/pms/is-main.mjs';
import { requiredResults, rowStatus } from '../reference-judge.mjs';
import { here, repo } from './build.mjs';
import { RECORDED } from './engines.mjs';
import { ENGINE_FAULT, FAULTS, faultProblems } from './faults.mjs';
import { digestOf, recordInputs } from './inputs.mjs';
import { CASCADE_PROBES, PAGES, PROBES, cellsOf } from './pages.mjs';
import { STEPS } from './session.mjs';
import {
  hydrationProblems,
  loadProblems,
  unexplainedStyles,
  verdictOf,
} from './verdicts.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const cellName = ({ viewport, state, target, show }) =>
  [viewport, state, target, show].filter(Boolean).join(' ');

export const corpus = JSON.parse(
  fs.readFileSync(path.join(here, '../corpus/corpus.v1.json'), 'utf8'),
);
export const fixtureOf = (spec) =>
  corpus.fixtures.find((f) => f.id === spec.fixture);

/** The assertions that a profile of a page answers for. */
export const assertionsOf = (spec, profile) =>
  fixtureOf(spec).assertions.filter(
    (a) =>
      // The rows of the vocabulary and of a changed source have one build.
      profile === spec.profiles[0] ||
      (a.oracle !== 'ORC-VOCAB' &&
        spec.sourceMutations[a.id] == null &&
        !same(a.profiles, [spec.profiles[0]])),
  );

const KINDS = {
  'ORC-VOCAB': (a) =>
    a.expect == null
      ? ['acceptedWithout']
      : a.expect.accepted
        ? ['accepted', 'withdrawnItemsNamed']
        : ['rejectedWithout'],
};

/** What is wrong in one page of the record, in one profile. */
export function pageProblems(spec, page) {
  const problems = [];
  const fixture = fixtureOf(spec);
  const name = `${page.page} (${page.profile})`;
  const html = fixture.inputs
    .filter((i) => i.role === 'reference-page')
    .map((i) => fs.readFileSync(path.join(repo, i.path), 'utf8'));
  const byId = new Map(fixture.assertions.map((a) => [a.id, a]));
  if (
    !same(
      page.assertions.map((row) => row.id),
      assertionsOf(spec, page.profile).map((a) => a.id),
    )
  )
    return [`${name}: not every assertion of the corpus, once`];
  for (const row of page.assertions) {
    const a = byId.get(row.id);
    const target =
      a.case === 'negative' && a.oracle !== 'ORC-VOCAB'
        ? byId.get(a.mustFail)
        : a;
    const text =
      html.find((one) => one.includes(`data-testid="${target.target}"`)) ??
      html[0];
    const kinds = row.results.map((r) => r.kind);
    for (const kind of KINDS[a.oracle]?.(a) ??
      requiredResults(target.expect).map(([one]) => one))
      if (!kinds.includes(kind))
        problems.push(`${name} ${row.id}: ${kind} has no result`);
    for (const { kind, ok, measured } of row.results)
      if (verdictOf(kind, target, measured, text) !== ok)
        problems.push(`${name} ${row.id}: ${kind} is not the verdict`);
    if (rowStatus(row.case, row.results) !== row.status)
      problems.push(`${name} ${row.id}: the status is not the one of its rows`);
    const gap = spec.knownGaps[row.id];
    if (row.status !== 'pass' && gap == null)
      problems.push(`${name} ${row.id}: ${row.status}`);
    if (row.status === 'pass' && gap != null)
      problems.push(`${name} ${row.id}: passes, and is a known gap`);
    if (row.reference != null && row.reference !== 'pass')
      problems.push(`${name} ${row.id}: the reference does not pass`);
  }
  problems.push(...stateProblems(name, spec, page));
  for (const s of page.states)
    if (s.pixels !== 0)
      problems.push(`${name} ${cellName(s)}: ${s.pixels} different pixels`);
  const documents = fixture.inputs
    .filter((i) => i.role === 'reference-page')
    .map((i) => path.basename(i.path));
  if (
    !same(
      page.loads.map((row) => row.document),
      documents,
    )
  )
    problems.push(`${name}: not the loads of each document`);
  for (const row of page.loads)
    for (const text of loadProblems(page.page, row))
      problems.push(`${name} ${row.document}: ${text}`);
  if (spec.documents != null) {
    if (page.hydration?.routes.length !== documents.length * 2)
      return [...problems, `${name}: no hydration of each document`];
    for (const text of hydrationProblems(page.hydration))
      problems.push(`${name}: ${text}`);
  }
  return problems;
}

function stateProblems(name, spec, page, engine = 'chromium') {
  const problems = [];
  if (
    !same(
      page.states.map(cellName),
      cellsOf(spec, fixtureOf(spec)).map(cellName),
    )
  )
    problems.push(`${name}: not every state at every width, once`);
  for (const s of page.states) {
    if (s.structure !== 'same')
      problems.push(`${name} ${cellName(s)}: other elements`);
    for (const { element, reference, migrated } of s.boxes)
      problems.push(
        `${name} ${cellName(s)}: the box of ${element} is ${migrated}, not ${reference}`,
      );
  }
  const where = { page: page.page, profile: page.profile, engine };
  for (const row of unexplainedStyles(where, page.styleDifferences))
    problems.push(
      `${name}: ${row.property} of ${row.element} is ${row.migrated}, not ${row.reference}`,
    );
  return problems;
}

/** The pages that one engine runs, with the profile of each. */
export const engineSpecs = (engine) =>
  PAGES.flatMap((spec) => {
    if (engine !== 'electron') return [{ ...spec, profile: 'web' }];
    return spec.alsoElectron || spec.profiles.includes('desktop-renderer')
      ? [{ ...spec, profile: 'desktop-renderer' }]
      : [];
  });

/** What is wrong in the pages of one engine. */
export function engineProblems(one, specs = engineSpecs(one.engine)) {
  const problems = [];
  if (
    !same(
      one.pages.map((p) => p.page),
      specs.map((s) => s.page),
    )
  )
    return [`${one.engine}: not every page`];
  one.pages.forEach((page, i) => {
    const spec = specs[i];
    const name = `${one.engine} ${page.page}`;
    const wanted = fixtureOf(spec).assertions.filter(
      (a) =>
        a.case !== 'negative' && !['ORC-VOCAB', 'ORC-CSS'].includes(a.oracle),
    );
    if (
      !same(
        page.assertions.map((row) => row.id),
        wanted.map((a) => a.id),
      )
    )
      problems.push(`${name}: not every assertion of the browser, once`);
    for (const { id, status, results } of page.assertions)
      if (!['pass', 'as-reference'].includes(status))
        problems.push(
          `${name} ${id}: ${status} ${JSON.stringify(results).slice(0, 300)}`,
        );
    problems.push(...stateProblems(name, spec, page, one.engine));
  });
  if (specs.some((s) => s.page === ENGINE_FAULT.page)) {
    // The icon has moved, with the drawing in it, and nothing else.
    const seen = one.fault?.boxes.map((box) => box.element) ?? ['no result'];
    const wanted = one.engine === 'firefox' ? ENGINE_FAULT.moves : [];
    if (!same(seen, wanted))
      problems.push(`${one.engine}: "${ENGINE_FAULT.id}" moves ${seen}`);
  }
  return problems;
}

export function compilerProblems({ session, probes }) {
  const problems = [];
  const { rows } = session;
  if (
    !same(
      rows.slice(1).map((r) => r.edit),
      STEPS.map((s) => s.name),
    )
  )
    problems.push('the session does not hold each edit, once');
  for (const row of rows)
    if (row.different.length > 0)
      problems.push(`session, ${row.edit}: ${row.different.join(', ')}`);
  if (
    !same(
      probes.map((p) => p.id),
      [...PROBES, ...CASCADE_PROBES].map((p) => p.id),
    )
  )
    problems.push('the record does not hold each probe, once');
  return problems;
}

export function faultsProblems({ faults, other }) {
  if (!same(other, { id: ENGINE_FAULT.id, boxes: [] }))
    return ['the fault of one engine is in Chromium too'];
  if (
    !same(
      faults.map((f) => f.id),
      FAULTS.map((f) => f.id),
    )
  )
    return ['the record does not hold each fault, once'];
  return faults.flatMap(faultProblems);
}

/** The records that a complete run writes. */
export const RECORDS = [
  ...PAGES.map((spec) => spec.page),
  'compiler',
  'faults',
  ...RECORDED.map((name) => `engine-${name}`),
];

export function recordsProblems(directory) {
  const read = (name) => {
    const file = path.join(directory, `${name}.v1.json`);
    return fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : null;
  };
  const inputs = recordInputs();
  const digest = digestOf(inputs);
  const held = read('inputs') ?? {};
  const changed = [...new Set([...Object.keys(inputs), ...Object.keys(held)])]
    .filter((file) => inputs[file] !== held[file])
    .map((file) => `${file} changed: run run.mjs again`);
  if (changed.length > 0) return changed;
  return RECORDS.flatMap((name) => {
    const record = read(name);
    if (record == null) return [`${name}: no record`];
    if (record.inputs !== digest)
      return [`${name}: made from other files: run it again`];
    if (name === 'compiler') return compilerProblems(record);
    if (name === 'faults') return faultsProblems(record);
    if (name.startsWith('engine-'))
      return record.engine.engine === name.slice('engine-'.length)
        ? engineProblems(record.engine)
        : [`${name}: another engine`];
    const spec = PAGES.find((one) => one.page === name);
    return same(
      record.profiles.map((one) => one.profile),
      spec.profiles,
    )
      ? record.profiles.flatMap((one) => pageProblems(spec, one))
      : [`${name}: not every profile`];
  });
}

if (isMain(import.meta.url)) {
  const problems = recordsProblems(
    process.argv[2] ?? path.join(here, 'records'),
  );
  for (const problem of problems) console.error(problem);
  console.log(`migration records: ${problems.length} problems`);
  process.exitCode = problems.length > 0 ? 1 : 0;
}
