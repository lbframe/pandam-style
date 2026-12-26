/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  countByStatus,
  judgeRows,
  readGate,
} from './agent-conformance-proofs.mjs';
import stepGroups from './step-groups.js';
import testResults from './test-results.js';

const { TEST_RUNS, readTests } = testResults;
const GATE_STEP = 'package-qualification';
const { STEP_GROUPS } = stepGroups;
const GATE_GROUP = Object.keys(STEP_GROUPS).find((group) =>
  STEP_GROUPS[group].includes(GATE_STEP),
);
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/**
 * The verdict of the proof matrix, from the matrix of the `static` job and the
 * evidence that `join-groups.js` accepted for the same commit, run and attempt.
 * Evidence that it refused is not read, so its rows fail.
 */
export function verdict(matrix, summary, groupsDir) {
  assert.equal(matrix.documentKind, 'pandamstyle-agentic-proof-matrix');
  assert.equal(summary.documentKind, 'pandamstyle-joined-run-summary');
  const problems = [];
  for (const key of ['testedCommit', 'testedTree']) {
    if (!matrix[key] || matrix[key] !== summary[key])
      problems.push(
        'the matrix and the joined evidence are of different sources: ' +
          `${key} ${matrix[key]} and ${summary[key]}`,
      );
  }
  if (summary.workingTree !== 'clean')
    problems.push(`the evidence is of a tree that is ${summary.workingTree}`);
  // Two groups that disagree on their sources prove nothing together.
  for (const { code, message } of summary.joinFindings)
    if (code.startsWith('IDENTITY_')) problems.push(`${code}: ${message}`);

  const sameSources = problems.length === 0;
  const suites = new Map();
  for (const [run, group] of Object.entries(TEST_RUNS)) {
    const evidence = summary.groups[group]?.evidence;
    const tests =
      evidence == null ? null : readTests(join(groupsDir, evidence), run);
    if (tests == null)
      problems.push(
        `the job pandamstyle-${group} left no results of ${run} for this run`,
      );
    // The results of other sources prove nothing: every mapped row then fails.
    for (const [suite, path, status] of (sameSources && tests) || []) {
      if (!suites.has(suite)) suites.set(suite, []);
      suites.get(suite).push({ path, status });
    }
  }
  const steps = sameSources ? summary.steps : {};
  const packages = summary.groups[GATE_GROUP]?.evidence;
  const gateFile =
    packages && join(groupsDir, packages, GATE_STEP, 'removal-gate.json');
  const gate = readGate(
    sameSources && gateFile && existsSync(gateFile) ? readJson(gateFile) : null,
    {
      testedCommit: matrix.testedCommit,
      inventorySha256: matrix.packedSurface.inventory.sha256,
    },
  );
  const judged = judgeRows(matrix.rows, { suites, steps, gate });
  problems.push(...judged.problems);
  const { rows } = judged;
  const open = rows.filter(({ status }) => status !== 'passed');
  return {
    ...matrix,
    documentKind: 'pandamstyle-agentic-proof-verdict',
    runId: summary.runId,
    runAttempt: summary.runAttempt,
    qualification: {
      status:
        problems.length > 0 ? 'failed' : open.length > 0 ? 'blocked' : 'passed',
      publication: 'blocked',
      counts: countByStatus(rows),
      blockers: open.map(({ id }) => id),
    },
    problems,
    rows,
  };
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const [matrixDir, groupsDir, joinedDir, ...extra] = process.argv.slice(2);
  assert(
    joinedDir && extra.length === 0,
    'usage: agent-conformance-verdict.mjs <static evidence> <groups evidence> <joined evidence>',
  );
  const result = verdict(
    readJson(join(matrixDir, 'proof-matrix.json')),
    readJson(join(joinedDir, 'summary.json')),
    groupsDir,
  );
  writeFileSync(
    join(joinedDir, 'proof-verdict.json'),
    JSON.stringify(result, null, 2) + '\n',
  );
  const { status, counts } = result.qualification;
  for (const problem of result.problems) console.log(`  - ${problem}`);
  console.log(
    `proof verdict: ${status}, ` +
      Object.entries(counts)
        .map(([name, count]) => `${count} ${name}`)
        .join(', '),
  );
  if (result.problems.length > 0) process.exitCode = 1;
}
