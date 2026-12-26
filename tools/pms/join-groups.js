/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - one verdict for a verification split into groups.
 *
 * Every group of `step-groups.js` runs part of `verify-pms.sh` in its own CI
 * job, and each of those runs is incomplete by itself. This module joins their
 * evidence into one step table and gives it to `run-summary.js`, which judges
 * it as it judges a single run. What is added here is only what a single run
 * cannot get wrong: whether the parts belong together. It also runs the steps
 * that need the evidence of several groups (`JOINED_STEPS`).
 *
 * Usage:
 *   NEEDS='<toJSON(needs)>' GITHUB_RUN_ID=<id> GITHUB_RUN_ATTEMPT=<n> \
 *     node tools/pms/join-groups.js <evidence directory> <output directory>
 *
 * The evidence directory holds one directory per uploaded group. The joined
 * summary is written to <output directory>/summary.json. The exit code is 0
 * only when the run is complete.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { isDeepStrictEqual } = require('util');

const { readStepTable, summarizeRun } = require('./run-summary');
const { STEP_CONTRACTS } = require('./step-contracts');
const {
  JOINED_STEPS,
  OTHER_JOBS,
  SETUP_STEPS,
  STEP_GROUPS,
  jobFor,
  stepsFor,
} = require('./step-groups');

/** What every group must report identically, from its env.json. */
const IDENTITY = {
  testedCommit: (env) => env.testedCommit,
  testedTree: (env) => env.testedTree,
  lockfileSha256: (env) => env.lockfileSha256,
  toolchain: (env) => env.toolchain,
};

/**
 * Findings that leave the run unproven. Every other finding fails it: the
 * evidence contradicts itself, or a group's job did not succeed.
 */
const INCOMPLETE_CODES = new Set([
  'EVIDENCE_MISSING',
  'EVIDENCE_UNREADABLE',
  'IDENTITY_UNKNOWN',
  'JOB_RESULT_MISSING',
]);

/** "unknown" is what verify-pms.sh records for a value it could not read. */
function isKnown(value) {
  if (value !== null && typeof value === 'object') {
    const values = Object.values(value);
    return values.length > 0 && values.every(isKnown);
  }
  return typeof value === 'string' && value !== '' && value !== 'unknown';
}

/** The verdict of each group's job, from the workflow's `needs` context. */
function checkJobs(needs, report) {
  const jobs = Object.keys(STEP_GROUPS).map(jobFor);
  for (const job of jobs) {
    const result = needs[job]?.result;
    if (result === undefined) {
      report('JOB_RESULT_MISSING', `${job}: no job result was reported`);
    } else if (result !== 'success') {
      report('JOB_NOT_SUCCESSFUL', `${job}: the job ended in "${result}"`);
    }
  }
  for (const job of Object.keys(needs)) {
    if (!jobs.includes(job) && !OTHER_JOBS.includes(job)) {
      report('JOB_UNDECLARED', `${job}: this job runs no declared group`);
    }
  }
}

/** The evidence of each group that belongs to this run, by group. */
function readEvidence({ evidenceDir, runId, runAttempt }, report) {
  const groups = new Map();
  const names = fs.existsSync(evidenceDir)
    ? fs.readdirSync(evidenceDir).sort()
    : [];
  for (const name of names) {
    const dir = path.join(evidenceDir, name);
    let record, env, rows;
    try {
      const read = (file) =>
        JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      record = read('group.json');
      env = read('env.json');
      rows = readStepTable(dir);
    } catch (error) {
      report('EVIDENCE_UNREADABLE', `${name}: ${error.message}`);
      continue;
    }
    const { group } = record;
    if (!Object.hasOwn(STEP_GROUPS, group)) {
      report('EVIDENCE_UNDECLARED', `${name}: "${group}" is not a group`);
    } else if (record.runId !== runId || record.runAttempt !== runAttempt) {
      report(
        'EVIDENCE_FROM_ANOTHER_RUN',
        `${name}: produced by run ${record.runId} attempt ` +
          `${record.runAttempt}, not by run ${runId} attempt ${runAttempt}`,
      );
    } else if (groups.has(group)) {
      report(
        'EVIDENCE_DUPLICATED',
        `${name}: ${path.basename(groups.get(group).dir)} already holds the ` +
          `evidence of group ${group}`,
      );
    } else {
      groups.set(group, { dir, env, rows });
    }
  }
  for (const group of Object.keys(STEP_GROUPS)) {
    if (!groups.has(group)) {
      report('EVIDENCE_MISSING', `${group}: no evidence of this group`);
    }
  }
  return groups;
}

function checkIdentity(groups, report) {
  for (const [key, read] of Object.entries(IDENTITY)) {
    const values = [...groups].map(([group, { env }]) => [group, read(env)]);
    for (const [group, value] of values) {
      if (!isKnown(value)) {
        report('IDENTITY_UNKNOWN', `${group}: ${key} is unknown`);
      }
    }
    if (values.some(([, value]) => !isDeepStrictEqual(value, values[0][1]))) {
      report(
        'IDENTITY_DISAGREES',
        `the groups report different values of ${key}: ` +
          values
            .map(([g, value]) => `${g} ${JSON.stringify(value)}`)
            .join(', '),
      );
    }
  }
}

/** Every step runs once, in the group that owes it. */
function checkExecutions(groups, report) {
  const seen = new Map();
  for (const [group, { rows }] of groups) {
    const recorded = new Set();
    for (const [step, status] of rows) {
      if (recorded.has(step)) {
        report('STEP_DUPLICATED', `${step}: recorded twice in group ${group}`);
      }
      recorded.add(step);
      if (status === 'skipped') continue;
      if (!stepsFor(group).includes(step)) {
        report('STEP_NOT_IN_GROUP', `${step}: group ${group} does not owe it`);
      }
      if (SETUP_STEPS.includes(step)) continue;
      if (seen.has(step) && seen.get(step) !== group) {
        report(
          'STEP_DUPLICATED',
          `${step}: executed in groups ${seen.get(step)} and ${group}`,
        );
      }
      seen.set(step, group);
    }
  }
}

/**
 * Runs a joined step on the evidence of its parts and returns its row. Without
 * every part verified there is nothing to join: the step did not run.
 */
function runJoinedStep(step, { groups, summaries, outDir, runId, runAttempt }) {
  const { script, parts } = JOINED_STEPS[step];
  const dirs = [];
  for (const part of parts) {
    const group = Object.keys(STEP_GROUPS).find((name) =>
      STEP_GROUPS[name].includes(part),
    );
    const verdict = summaries.get(group)?.steps[part].verification.verdict;
    if (verdict !== 'verified') {
      return [step, 'skipped', '-', `its part ${part} is not verified`];
    }
    dirs.push(path.join(groups.get(group).dir, part));
  }
  fs.mkdirSync(outDir, { recursive: true });
  const { status, error, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(__dirname, script), path.join(outDir, step), ...dirs],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        // The identity verify-pms.sh gives every part of this run.
        PMS_NEXT_QUALIFICATION_RUN: `ci-${runId}-${runAttempt}`,
      },
    },
  );
  fs.writeFileSync(
    path.join(outDir, `${step}.log`),
    `${stdout ?? ''}${stderr ?? ''}${error ? `${error.stack}\n` : ''}`,
  );
  // The job shows what the script says of a lane that decides no verdict.
  for (const line of (stdout ?? '').split('\n'))
    if (line.startsWith('::warning ')) console.log(line);
  // No exit code (a signal, a launch error) is a failure, not a pass.
  const code = status ?? 1;
  return [step, code === 0 ? 'passed' : 'failed', String(code), ''];
}

/**
 * One row per required step, and the directory that holds its evidence. A
 * setup step runs in every group: its row is the worst one, so a single group
 * that did not verify it keeps the whole run from being verified.
 */
function joinRows(groups, summaries, joined) {
  const rank = { verified: 0, unverified: 1, incomplete: 1, failed: 2 };
  const rows = [];
  const dirs = new Map();
  for (const step of Object.keys(STEP_CONTRACTS)) {
    if (joined.has(step)) {
      rows.push(joined.get(step));
      continue;
    }
    let worst = null;
    for (const [group, { dir, rows: recorded }] of groups) {
      if (!stepsFor(group).includes(step)) continue;
      const { verdict } = summaries.get(group).steps[step].verification;
      if (worst === null || rank[verdict] > rank[worst.verdict]) {
        const row = recorded.findLast(([name]) => name === step) ?? [
          step,
          'skipped',
          '-',
          `not recorded by group ${group}`,
        ];
        worst = { verdict, dir, row };
      }
    }
    rows.push(worst?.row ?? [step, 'skipped', '-', 'no evidence of its group']);
    dirs.set(step, worst?.dir);
  }
  return { rows, dirs };
}

/** The joined summary. It is complete only if nothing at all is missing. */
function joinGroups({ evidenceDir, outDir, needs, runId, runAttempt }) {
  const joinFindings = [];
  const report = (code, message) => joinFindings.push({ code, message });

  checkJobs(needs, report);
  const groups = readEvidence({ evidenceDir, runId, runAttempt }, report);
  checkIdentity(groups, report);
  checkExecutions(groups, report);

  const identityOf = (env) => ({
    commit: env?.testedCommit ?? null,
    tree: env?.testedTree ?? null,
    baseRef: env?.pandamstyleBatchBaseRef ?? null,
    base: env?.pandamstyleBatchBase ?? null,
    toolchain: env?.toolchain ?? null,
  });
  const summaries = new Map(
    [...groups].map(([group, { dir, env, rows }]) => [
      group,
      summarizeRun({
        ...identityOf(env),
        dirty: env.workingTree,
        out: dir,
        rows,
      }),
    ]),
  );
  const joined = new Map(
    Object.keys(JOINED_STEPS).map((step) => [
      step,
      runJoinedStep(step, { groups, summaries, outDir, runId, runAttempt }),
    ]),
  );
  const { rows, dirs } = joinRows(groups, summaries, joined);
  const evidence = [...groups.values()];
  const run = summarizeRun({
    ...identityOf(evidence[0]?.env),
    dirty: [...new Set(evidence.map(({ env }) => env.workingTree))].join(', '),
    out: outDir,
    rows,
    dirFor: (step) => dirs.get(step) ?? outDir,
  });

  const complete = run.complete && joinFindings.length === 0;
  const failed =
    run.verification.verdict === 'failed' ||
    run.failedSteps.length > 0 ||
    joinFindings.some(({ code }) => !INCOMPLETE_CODES.has(code));
  return {
    ...run,
    documentKind: 'pandamstyle-joined-run-summary',
    runId,
    runAttempt,
    // The verdict of the whole run. `verification` below judges the steps only.
    verdict: complete ? 'verified' : failed ? 'failed' : 'incomplete',
    complete,
    joinFindings,
    jobs: needs,
    groups: Object.fromEntries(
      [...groups].map(([group, { dir }]) => [
        group,
        { evidence: path.basename(dir), steps: stepsFor(group) },
      ]),
    ),
  };
}

function main([evidenceDir, outDir], env = process.env) {
  const { NEEDS, GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: runAttempt } = env;
  if (!evidenceDir || !outDir || !NEEDS || !runId || !runAttempt) {
    throw new Error(
      'usage: NEEDS=<json> GITHUB_RUN_ID=<id> GITHUB_RUN_ATTEMPT=<n> ' +
        'join-groups.js <evidence directory> <output directory>',
    );
  }
  const summary = joinGroups({
    evidenceDir,
    outDir,
    needs: JSON.parse(NEEDS),
    runId,
    runAttempt,
  });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'summary.json'),
    JSON.stringify(summary, null, 2) + '\n',
  );
  const { verification: totals } = summary;
  for (const [step, { status, verification }] of Object.entries(
    summary.steps,
  )) {
    console.log(`step ${step}: ${status}, ${verification.verdict}`);
  }
  console.log(
    `tests: ${totals.testsPassed} passed, ${totals.testsFailed} failed, ` +
      `${totals.testsSkipped} skipped`,
  );
  for (const { step, code, message } of [
    ...summary.joinFindings,
    ...summary.stepIntegrityFindings,
  ]) {
    console.log(`  - ${step ? `[${step}] ` : ''}${code}: ${message}`);
  }
  console.log(
    summary.complete
      ? 'VERIFICATION OK'
      : `VERIFICATION ${summary.verdict.toUpperCase()}: this run is NOT a ` +
          'complete verification.',
  );
  if (!summary.complete) process.exitCode = 1;
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { joinGroups };
