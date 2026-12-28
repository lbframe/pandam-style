/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Reads the committed record without a browser or a build: its inputs are the
// files of this checkout, every verdict follows from its measurement, and its
// summary follows from its rows.
//
//   node tests/core-evolution/migration/check-record.mjs [<record>]

import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../../../tools/pms/is-main.mjs';
import {
  expectedSubjects,
  judge,
  requiredResults,
  rowStatus,
} from '../reference-judge.mjs';
import { here, repo } from './build.mjs';
import { recordInputs } from './inputs.mjs';
import { CASCADE_PROBES, PAGES, PROBES } from './pages.mjs';
import { STEPS } from './session.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function pageProblems(page, fixture, spec) {
  const problems = [];
  const name = `${page.page} (${page.profile})`;
  const html = fs.readFileSync(path.join(repo, fixture.inputs[0].path), 'utf8');
  const byId = new Map(fixture.assertions.map((a) => [a.id, a]));
  const ids = page.assertions.map((row) => row.id);
  // The second profile leaves out the rows that need another build.
  if (page.profile === spec.profiles[0] && !same(ids, [...byId.keys()]))
    problems.push(`${name}: not every assertion of the corpus, once`);
  for (const row of page.assertions) {
    const assertion = byId.get(row.id);
    const target =
      assertion.case === 'negative' ? byId.get(assertion.mustFail) : assertion;
    const wanted = new Map(requiredResults(target.expect));
    // The other kinds have no verdict in the judge: they need a build.
    for (const { kind, ok, measured } of row.results)
      if (
        wanted.has(kind) &&
        !['accepted', 'rejectedWithout', 'declarationsEquivalent'].includes(
          kind,
        ) &&
        kind !== 'forcedColorsVisible' &&
        judge(
          kind,
          wanted.get(kind),
          measured,
          expectedSubjects(kind, target, html),
        ) !== ok
      )
        problems.push(`${name} ${row.id}: ${kind} is not the verdict`);
    if (rowStatus(row.case, row.results) !== row.status)
      problems.push(`${name} ${row.id}: the status is not the one of its rows`);
    if (row.status !== 'pass' && !spec.knownGaps.includes(row.id))
      problems.push(`${name} ${row.id}: ${row.status}`);
    if (row.reference != null && row.reference !== 'pass')
      problems.push(`${name} ${row.id}: the reference does not pass`);
  }
  const cells = fixture.viewports.flatMap((v) =>
    Object.entries(spec.states).flatMap(([state, targets]) =>
      targets.map((target) => `${v.id} ${state} ${target}`),
    ),
  );
  if (
    !same(
      page.states.map((s) => `${s.viewport} ${s.state} ${s.target}`),
      cells,
    )
  )
    problems.push(`${name}: not every state at every width, once`);
  for (const s of page.states)
    if (s.pixels !== 0 || !s.sameBoxAsReference || s.structure !== 'same')
      problems.push(`${name} ${s.viewport} ${s.state} ${s.target}: different`);
  return problems;
}

export function recordProblems(record) {
  const problems = [];
  const inputs = recordInputs();
  for (const group of ['corpus', 'files'])
    for (const file of new Set([
      ...Object.keys(inputs[group]),
      ...Object.keys(record.inputs[group]),
    ]))
      if (inputs[group][file] !== record.inputs[group][file])
        problems.push(`${file} changed: run run.mjs again`);
  if (problems.length > 0) return problems;
  const corpus = JSON.parse(
    fs.readFileSync(path.join(here, '../corpus/corpus.v1.json'), 'utf8'),
  );
  const wanted = PAGES.flatMap((spec) =>
    spec.profiles.map((profile) => ({ spec, profile })),
  );
  if (
    !same(
      record.pages.map((p) => [p.page, p.profile]),
      wanted.map(({ spec, profile }) => [spec.page, profile]),
    )
  )
    return ['the record does not hold each page in each profile'];
  record.pages.forEach((page, i) => {
    const { spec } = wanted[i];
    const fixture = corpus.fixtures.find((f) => f.id === spec.fixture);
    problems.push(...pageProblems(page, fixture, spec));
    const count = (status) =>
      page.assertions.filter((row) => row.status === status).length;
    const { assertions } = record.summary.pages[i];
    if (
      assertions.total !== page.assertions.length ||
      assertions.pass !== count('pass') ||
      assertions.fail !== count('fail') ||
      assertions.notEvaluated !== count('not-evaluated')
    )
      problems.push(
        `${page.page} (${page.profile}): the summary is not its rows`,
      );
  });
  const { rows } = record.session;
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
      record.probes.map((p) => p.id),
      [...PROBES, ...CASCADE_PROBES].map((p) => p.id),
    )
  )
    problems.push('the record does not hold each probe, once');
  return problems;
}

if (isMain(import.meta.url)) {
  const file = process.argv[2] ?? path.join(here, 'record.v1.json');
  const problems = recordProblems(JSON.parse(fs.readFileSync(file, 'utf8')));
  for (const problem of problems) console.error(problem);
  console.log(`migration record: ${problems.length} problems`);
  process.exitCode = problems.length > 0 ? 1 : 0;
}
