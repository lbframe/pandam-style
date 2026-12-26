/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { STEP_CONTRACTS } = require('../step-contracts');
const {
  JOINED_STEPS,
  OTHER_JOBS,
  SETUP_STEPS,
  STEP_GROUPS,
  jobFor,
  recordGroup,
  stepsFor,
} = require('../step-groups');

const ROOT = path.resolve(__dirname, '../../..');
const GROUPS = Object.keys(STEP_GROUPS);
const RUN = { GITHUB_RUN_ID: '1001', GITHUB_RUN_ATTEMPT: '2' };
const COUNTS = 'Test Suites: 1 passed, 1 total\nTests: 5 passed, 5 total\n';
const PARTS = JOINED_STEPS['next-qualification'].parts;

let scratch;

// The real join-groups.js, without node_modules as in the final CI job. Only
// the script of the joined step is a stand-in: it accepts parts whose report is
// not marked, and records how it was called. next-qualification-join-test.js
// tests the real one.
beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-join-groups-'));
  const tools = path.join(scratch, 'tools/pms');
  fs.mkdirSync(tools, { recursive: true });
  for (const name of [
    'join-groups.js',
    'step-groups.js',
    'step-contracts.js',
    'run-summary.js',
    'test-counts.js',
  ]) {
    fs.copyFileSync(path.join(ROOT, 'tools/pms', name), path.join(tools, name));
  }
  fs.writeFileSync(
    path.join(tools, 'join-next-qualification.mjs'),
    `import fs from 'node:fs';
const [output, ...parts] = process.argv.slice(2);
const reports = parts.map((dir) => fs.readFileSync(dir + '/report.json', 'utf8'));
fs.mkdirSync(output, { recursive: true });
if (!reports.some((text) => text.includes('no-report')))
  fs.writeFileSync(output + '/report.json', JSON.stringify({
    parts, run: process.env.PMS_NEXT_QUALIFICATION_RUN }));
if (reports.some((text) => text.includes('warned')))
  console.log('{}\\n::warning title=lane::T05\\nother');
if (reports.some((text) => text.includes('killed'))) process.kill(process.pid, 'SIGKILL');
if (reports.some((text) => text.includes('rejected'))) process.exit(1);
`,
  );
});

afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

const evidence = (name) => path.join(scratch, 'groups', name);

/** The run directory a green group uploads. */
function writeGroup(group, name = group) {
  const dir = evidence(name);
  fs.mkdirSync(dir, { recursive: true });
  const rows = Object.keys(STEP_CONTRACTS).map((step) =>
    stepsFor(group).includes(step)
      ? [step, 'passed', '0', '']
      : [step, 'skipped', '-', 'not selected by PMS_ONLY_STEPS'],
  );
  writeRows(name, rows);
  for (const step of stepsFor(group)) {
    const { kind, artifact } = STEP_CONTRACTS[step];
    fs.writeFileSync(
      path.join(dir, `${step}.log`),
      kind === 'test' ? COUNTS : 'done\n',
    );
    if (artifact) {
      fs.mkdirSync(path.dirname(path.join(dir, artifact)), { recursive: true });
      fs.writeFileSync(path.join(dir, artifact), '{}\n');
    }
  }
  fs.writeFileSync(
    path.join(dir, 'env.json'),
    JSON.stringify({
      testedCommit: 'a'.repeat(40),
      testedTree: 'b'.repeat(40),
      workingTree: 'clean',
      pandamstyleBatchBaseRef: 'HEAD',
      pandamstyleBatchBase: 'a'.repeat(40),
      toolchain: { node: 'v22.22.0', yarn: '1.22.22', npm: '10.9.4' },
      lockfileSha256: 'c'.repeat(64),
    }),
  );
  recordGroup(group, dir, RUN);
}

function writeRows(name, rows) {
  fs.writeFileSync(
    path.join(evidence(name), 'steps.tsv'),
    rows.map((row) => row.join('\t') + '\n').join(''),
  );
}

function editRows(name, edit) {
  const file = path.join(evidence(name), 'steps.tsv');
  const rows = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  writeRows(name, edit(rows.map((row) => row.split('\t'))));
}

/** Replaces the row of one step. */
function setStep(name, step, ...rest) {
  editRows(name, (rows) =>
    rows.map((row) => (row[0] === step ? [step, ...rest] : row)),
  );
}

function editJson(name, file, edit) {
  const target = path.join(evidence(name), file);
  const value = JSON.parse(fs.readFileSync(target, 'utf8'));
  edit(value);
  fs.writeFileSync(target, JSON.stringify(value));
}

const allNeeds = () =>
  Object.fromEntries(
    GROUPS.map((group) => [jobFor(group), { result: 'success', outputs: {} }]),
  );

/** Runs the CLI as the final CI job does. */
function join(needs = allNeeds()) {
  const out = path.join(scratch, 'joined');
  const result = spawnSync(
    process.execPath,
    [path.join(scratch, 'tools/pms/join-groups.js'), evidence(''), out],
    {
      encoding: 'utf8',
      env: { ...process.env, ...RUN, NEEDS: JSON.stringify(needs) },
    },
  );
  const file = path.join(out, 'summary.json');
  const summary = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : null;
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    summary,
    codes: [
      ...(summary?.joinFindings ?? []),
      ...(summary?.stepIntegrityFindings ?? []),
    ].map(({ code }) => code),
  };
}

function expectRejected(result, verdict, codes) {
  expect({ ...result, summary: undefined }).toMatchObject({ status: 1 });
  expect(result.summary.complete).toBe(false);
  expect(result.summary.verdict).toBe(verdict);
  expect([...new Set(result.codes)].sort()).toEqual([...codes].sort());
  expect(result.stdout).toContain(`VERIFICATION ${verdict.toUpperCase()}`);
  expect(result.stdout).not.toContain('VERIFICATION OK');
}

describe('the groups cover the step contracts', () => {
  test('every step is in exactly one group; the setup and joined steps are in none', () => {
    const grouped = Object.values(STEP_GROUPS).flat();
    expect(
      [...grouped, ...SETUP_STEPS, ...Object.keys(JOINED_STEPS)].sort(),
    ).toEqual(Object.keys(STEP_CONTRACTS).sort());
    expect(SETUP_STEPS).toEqual(['install', 'build']);
  });

  test('every part of a joined step is a step of its own group, with a report', () => {
    expect(Object.keys(JOINED_STEPS)).toEqual(['next-qualification']);
    expect([...PARTS, 'next-qualification'].sort()).toEqual(
      Object.keys(STEP_CONTRACTS)
        .filter((step) => step.startsWith('next-'))
        .sort(),
    );
    const owners = PARTS.map((part) =>
      GROUPS.find((group) => STEP_GROUPS[group].includes(part)),
    );
    expect(new Set(owners).size).toBe(PARTS.length);
    for (const part of PARTS) {
      expect(STEP_CONTRACTS[part]).toEqual({
        kind: 'artifact-check',
        artifact: `${part}/report.json`,
      });
    }
  });

  test('the steps that share the pilot work directory share a group', () => {
    const owner = (step) => GROUPS.find((g) => STEP_GROUPS[g].includes(step));
    expect(owner('artifacts')).toBe(owner('pilot'));
    expect(owner('donor-closure')).toBe(owner('pilot'));
  });

  test('the CLI prints the PMS_ONLY_STEPS value and refuses an unknown group', () => {
    const cli = (...args) =>
      spawnSync(
        process.execPath,
        [path.join(ROOT, 'tools/pms/step-groups.js'), ...args],
        { encoding: 'utf8' },
      );
    expect(cli('steps', 'next-webpack').stdout).toBe(
      'install,build,next-webpack\n',
    );
    for (const args of [['steps', 'other'], ['steps'], []]) {
      const refused = cli(...args);
      expect(refused.status).not.toBe(0);
      expect(refused.stdout).toBe('');
    }
  });

  test('evidence is not recorded without a run identity', () => {
    const other = path.join(scratch, 'other');
    fs.mkdirSync(other);
    expect(() => recordGroup('next-webpack', other, {})).toThrow(
      /GITHUB_RUN_ID/,
    );
    expect(fs.readdirSync(other)).toEqual([]);
  });
});

describe('the joined verdict', () => {
  beforeEach(() => {
    for (const group of GROUPS) writeGroup(group);
  });

  test('all groups green: verified, with the counts of every group', () => {
    const { status, stdout, summary, codes } = join();
    expect(codes).toEqual([]);
    expect(status).toBe(0);
    expect(stdout).toContain('VERIFICATION OK');
    expect(summary.complete).toBe(true);
    expect(summary.verdict).toBe('verified');
    expect(Object.keys(summary.steps)).toEqual(Object.keys(STEP_CONTRACTS));
    for (const step of Object.values(summary.steps)) {
      expect(step.verification.verdict).toBe('verified');
    }
    expect(summary.verification.testsPassed).toBe(25);
    expect(summary.testedCommit).toBe('a'.repeat(40));
    expect(summary).toMatchObject({ runId: '1001', runAttempt: '2' });
  });

  test.each(GROUPS)('no evidence of group %s: incomplete', (group) => {
    fs.rmSync(evidence(group), { recursive: true });
    const result = join();
    expectRejected(result, 'incomplete', ['EVIDENCE_MISSING', 'STEP_SKIPPED']);
    expect(result.summary.skippedSteps).toEqual(
      expect.arrayContaining(STEP_GROUPS[group]),
    );
  });

  test('no evidence at all: incomplete', () => {
    fs.rmSync(evidence(''), { recursive: true });
    expectRejected(join(), 'incomplete', ['EVIDENCE_MISSING', 'STEP_SKIPPED']);
  });

  test.each(['group.json', 'env.json', 'steps.tsv'])(
    'a group without %s has no evidence: incomplete',
    (file) => {
      fs.rmSync(path.join(evidence('compiler'), file));
      expectRejected(join(), 'incomplete', [
        'EVIDENCE_UNREADABLE',
        'EVIDENCE_MISSING',
        'STEP_SKIPPED',
      ]);
    },
  );

  test('a failed step: failed', () => {
    setStep('packages', 'pilot', 'failed', '3', '');
    const result = join();
    expectRejected(result, 'failed', ['EXIT_CODE_NONZERO']);
    expect(result.summary.failedSteps).toEqual(['pilot']);
  });

  test('a skipped step: incomplete', () => {
    setStep('packages', 'pilot', 'skipped', '-', 'PMS_SKIP_PILOT=1');
    expectRejected(join(), 'incomplete', ['STEP_SKIPPED']);
  });

  test('a step absent from its group: incomplete', () => {
    editRows('packages', (rows) => rows.filter(([step]) => step !== 'pilot'));
    expectRejected(join(), 'incomplete', ['STEP_SKIPPED']);
  });

  test.each(['without a log', 'without counts'])(
    'a test step %s: failed',
    (how) => {
      const log = path.join(evidence('compiler'), 'pandamstyle.log');
      if (how === 'without a log') fs.rmSync(log);
      else fs.writeFileSync(log, 'no count output\n');
      expectRejected(join(), 'failed', ['COUNTS_MISSING']);
    },
  );

  const groupOf = (step) =>
    GROUPS.find((group) => STEP_GROUPS[group].includes(step));

  test('the joined step reads every part, and knows the run they belong to', () => {
    const { summary } = join();
    expect(summary.steps['next-qualification']).toMatchObject({
      status: 'passed',
      exitCode: 0,
    });
    const report = JSON.parse(
      fs.readFileSync(
        path.join(scratch, 'joined/next-qualification/report.json'),
        'utf8',
      ),
    );
    expect(report).toEqual({
      parts: PARTS.map((part) => path.join(evidence(groupOf(part)), part)),
      run: 'ci-1001-2',
    });
  });

  test.each(PARTS)('part %s without its report: failed', (part) => {
    fs.rmSync(
      path.join(evidence(groupOf(part)), STEP_CONTRACTS[part].artifact),
    );
    const result = join();
    // The parts are not joined, whatever the other ones say.
    expectRejected(result, 'failed', ['ARTIFACT_MISSING', 'STEP_SKIPPED']);
    expect(result.summary.skippedSteps).toEqual(['next-qualification']);
  });

  test.each(PARTS)('part %s failed: failed, and not joined', (part) => {
    setStep(groupOf(part), part, 'failed', '1', '');
    const result = join();
    expectRejected(result, 'failed', ['EXIT_CODE_NONZERO', 'STEP_SKIPPED']);
    expect(result.summary.failedSteps).toEqual([part]);
    expect(result.summary.skippedSteps).toEqual(['next-qualification']);
  });

  test.each(PARTS)('part %s skipped: incomplete, and not joined', (part) => {
    setStep(groupOf(part), part, 'skipped', '-', '');
    const result = join();
    expectRejected(result, 'incomplete', ['STEP_SKIPPED']);
    expect(result.summary.skippedSteps.sort()).toEqual(
      ['next-qualification', part].sort(),
    );
  });

  test('the job shows the warnings of the joined step, and nothing else of it', () => {
    fs.writeFileSync(
      path.join(evidence(groupOf(PARTS[1])), PARTS[1], 'report.json'),
      JSON.stringify('warned'),
    );
    const { status, stdout } = join();
    expect(status).toBe(0);
    expect(stdout).toMatch(/^::warning title=lane::T05$/m);
    expect(stdout).not.toMatch(/other/);
  });

  test.each([
    ['rejects the parts', 'rejected', 'EXIT_CODE_NONZERO'],
    ['is killed', 'killed', 'EXIT_CODE_NONZERO'],
    ['writes no report', 'no-report', 'ARTIFACT_MISSING'],
  ])(
    'every part is verified but the joined step %s: failed',
    (_, how, code) => {
      fs.writeFileSync(
        path.join(evidence(groupOf(PARTS[1])), PARTS[1], 'report.json'),
        JSON.stringify(how),
      );
      expectRejected(join(), 'failed', [code]);
    },
  );

  test('a group cannot run the joined step itself', () => {
    setStep('packages', 'next-qualification', 'passed', '0', '');
    expectRejected(join(), 'failed', ['STEP_NOT_IN_GROUP']);
  });

  test.each([
    ['testedCommit', (env) => (env.testedCommit = 'd'.repeat(40))],
    ['testedTree', (env) => (env.testedTree = 'd'.repeat(40))],
    ['lockfileSha256', (env) => (env.lockfileSha256 = 'd'.repeat(64))],
    ['toolchain', (env) => (env.toolchain.node = 'v22.12.0')],
  ])('groups with different values of %s: failed', (key, edit) => {
    editJson('packages', 'env.json', edit);
    const result = join();
    expectRejected(result, 'failed', ['IDENTITY_DISAGREES']);
    expect(result.summary.joinFindings[0].message).toContain(key);
  });

  test.each([
    ['testedCommit', (env) => (env.testedCommit = 'unknown')],
    ['testedTree', (env) => delete env.testedTree],
    ['lockfileSha256', (env) => (env.lockfileSha256 = '')],
    ['toolchain', (env) => (env.toolchain.npm = 'unknown')],
  ])('%s unknown in every group is not an agreement', (key, edit) => {
    for (const group of GROUPS) editJson(group, 'env.json', edit);
    expectRejected(join(), 'incomplete', ['IDENTITY_UNKNOWN']);
  });

  test.each(
    GROUPS.flatMap((group) => SETUP_STEPS.map((step) => [step, group])),
  )('%s failed in group %s only: failed', (step, group) => {
    setStep(group, step, 'failed', '1', '');
    const result = join();
    expectRejected(result, 'failed', ['EXIT_CODE_NONZERO']);
    expect(result.summary.failedSteps).toEqual([step]);
  });

  test('install skipped in one group only: incomplete', () => {
    setStep('packages', 'install', 'skipped', '-', 'PMS_SKIP_INSTALL=1');
    expectRejected(join(), 'incomplete', ['STEP_SKIPPED']);
  });

  test('install failed in one group and skipped in another: failed', () => {
    setStep('next-node22', 'install', 'skipped', '-', 'PMS_SKIP_INSTALL=1');
    setStep('packages', 'install', 'failed', '1', '');
    expectRejected(join(), 'failed', ['EXIT_CODE_NONZERO']);
  });

  test('a step executed in two groups: failed', () => {
    setStep('next-node22', 'pandamstyle', 'passed', '0', '');
    expectRejected(join(), 'failed', ['STEP_DUPLICATED', 'STEP_NOT_IN_GROUP']);
  });

  test('a step executed only in a group that does not owe it: failed', () => {
    setStep('next-node22', 'pandamstyle', 'passed', '0', '');
    setStep('compiler', 'pandamstyle', 'skipped', '-', '');
    expectRejected(join(), 'failed', ['STEP_NOT_IN_GROUP', 'STEP_SKIPPED']);
  });

  test('a step recorded twice in one group: failed', () => {
    editRows('compiler', (rows) => [
      ...rows,
      rows.find(([step]) => step === 'pandamstyle'),
    ]);
    expectRejected(join(), 'failed', ['STEP_DUPLICATED']);
  });

  test('two uploads of one group: failed', () => {
    writeGroup('next-node22', 'next-again');
    expectRejected(join(), 'failed', ['EVIDENCE_DUPLICATED']);
  });

  test('evidence of an undeclared group: failed', () => {
    writeGroup('next-node22', 'other');
    editJson('other', 'group.json', (record) => (record.group = 'other'));
    expectRejected(join(), 'failed', ['EVIDENCE_UNDECLARED']);
  });

  test.each([
    ['attempt', (record) => (record.runAttempt = '1')],
    ['run', (record) => (record.runId = '1000')],
  ])('evidence from another %s: failed, and not used', (_, edit) => {
    editJson('compiler', 'group.json', edit);
    const result = join();
    expectRejected(result, 'failed', [
      'EVIDENCE_FROM_ANOTHER_RUN',
      'EVIDENCE_MISSING',
      'STEP_SKIPPED',
    ]);
    expect(result.summary.steps.pandamstyle.status).toBe('skipped');
  });

  test.each(
    GROUPS.flatMap((group) =>
      ['failure', 'cancelled', 'skipped'].map((result) => [group, result]),
    ),
  )('job of group %s ended in %s: failed', (group, result) => {
    const needs = allNeeds();
    needs[jobFor(group)].result = result;
    expectRejected(join(needs), 'failed', ['JOB_NOT_SUCCESSFUL']);
  });

  test('a job result that is not reported: incomplete', () => {
    const needs = allNeeds();
    delete needs[jobFor('next-node24')];
    expectRejected(join(needs), 'incomplete', ['JOB_RESULT_MISSING']);
  });

  test('the result of a job that runs no group does not change the verdict', () => {
    for (const result of ['success', 'failure']) {
      const needs = allNeeds();
      for (const job of OTHER_JOBS) needs[job] = { result };
      expect(join(needs).summary.verdict).toBe('verified');
    }
  });

  test('a job that runs no declared group: failed', () => {
    expectRejected(
      join({ ...allNeeds(), 'pandamstyle-other': { result: 'success' } }),
      'failed',
      ['JOB_UNDECLARED'],
    );
  });

  test('without the job results there is no verdict', () => {
    const result = spawnSync(
      process.execPath,
      [
        path.join(scratch, 'tools/pms/join-groups.js'),
        evidence(''),
        path.join(scratch, 'joined'),
      ],
      { encoding: 'utf8', env: { ...process.env, ...RUN, NEEDS: '' } },
    );
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain('VERIFICATION OK');
    expect(fs.existsSync(path.join(scratch, 'joined'))).toBe(false);
  });
});

describe('the workflow runs the declared groups', () => {
  const workflow = fs.readFileSync(
    path.join(ROOT, '.github/workflows/tests.yml'),
    'utf8',
  );
  const jobs = new Map(
    workflow
      .slice(workflow.indexOf('\njobs:\n'))
      .split(/\n(?= {2}[\w-]+:\n)/)
      .slice(1)
      .map((text) => [text.slice(2, text.indexOf(':')), text]),
  );
  const guard =
    "github.event_name != 'pull_request' ||\n" +
    '      (!github.event.pull_request.draft &&\n' +
    '      github.event.pull_request.head.repo.full_name == github.repository)';
  const final = jobs.get('pandamstyle');

  test('there is one job per group, and the final job needs them all', () => {
    const groupJobs = GROUPS.map(jobFor);
    expect(
      [...jobs.keys()].filter((id) => id.startsWith('pandamstyle-')).sort(),
    ).toEqual([...groupJobs].sort());
    const needs = /\n {4}needs:\n((?: {6}- [\w-]+\n)+)/.exec(final)[1];
    expect(
      needs
        .trim()
        .split(/\n? *- /)
        .filter(Boolean)
        .sort(),
    ).toEqual([...groupJobs, ...OTHER_JOBS].sort());
    expect(OTHER_JOBS.every((job) => jobs.has(job))).toBe(true);
  });

  test.each(GROUPS)('the job of group %s runs and uploads it', (group) => {
    const job = jobs.get(jobFor(group));
    expect(job).toContain(
      `          steps="$(node tools/pms/step-groups.js steps ${group})"\n` +
        '          PMS_ONLY_STEPS="$steps" ./verify-pms.sh\n' +
        '        shell: bash tools/pms/ci-browser/run.sh bash -e {0}\n',
    );
    expect(job).toContain(
      '      - if: ${{ !cancelled() }}\n' +
        `        run: node tools/pms/step-groups.js record ${group} evidence/native\n`,
    );
    expect(job).toContain(
      `name: verify-pms-evidence-${group}-attempt-\${{ github.run_attempt }}\n`,
    );
    expect(job).toContain('run: tools/pms/ci-browser/build-image.sh');
    expect(job).toMatch(/\n {4}timeout-minutes: \d+\n/);
    expect(job).toContain(`    if: >-\n      ${guard}\n`);
    expect(job).not.toContain('continue-on-error');
  });

  test('the checks after the verifier run once, in a group job', () => {
    for (const check of [
      'node tools/targets/build-compat-data.mjs --check',
      'node tools/targets/measure-floor.mjs --check',
      'node tools/targets/build-builtin-resolutions.mjs --check',
      'node tools/policy/build-recognized.mjs --check',
      'node tools/pms/verify-dx-runtime.mjs evidence/native',
    ]) {
      const owners = GROUPS.filter((group) =>
        jobs.get(jobFor(group)).includes(`\n      - run: ${check}\n`),
      );
      expect([check, owners.length]).toEqual([check, 1]);
      expect(workflow.split(`run: ${check}\n`)).toHaveLength(2);
    }
  });

  test('the static job runs the packed Vite check and the proof matrix once and can fail on it', () => {
    const job = jobs.get('static');
    const [, step] = job.split(
      '      - name: agent conformance (packed Vite)\n',
    );
    expect(step.slice(0, step.indexOf('\n      - '))).toBe(
      [
        '        if: ${{ !cancelled() }}',
        '        id: packed-vite',
        '        run: |',
        '          # The audit fixture creates a pathname Unix socket below TMPDIR.',
        '          scratch=$(mktemp -d /var/tmp/pm.XXXXXXXX)',
        '          trap \'rm -rf -- "$scratch"\' EXIT',
        '          export TMPDIR="$scratch"',
        '          node --test tests/agentic/*.test.mjs',
        '          proof_dir=$(mktemp -d "$RUNNER_TEMP/pms-packed-vite.XXXXXXXX")',
        '          # Runs the packed surface qualification itself, in this directory.',
        '          node tools/pms/agent-conformance.mjs "$proof_dir"',
        '          # These fixtures pack files that the qualification above has built.',
        '          node --test tools/pms/__tests__/candidate-archives.test.mjs tools/pms/__tests__/removal-gate.test.mjs',
        '          node tools/pms/packed-surface-conformance.mjs "$proof_dir/report.json" > "$proof_dir/conformance.json"',
        '          echo "proof-dir=$proof_dir" >> "$GITHUB_OUTPUT"',
      ].join('\n'),
    );
    // The matrix command runs the packed surface qualification itself.
    expect(workflow.split('agent-conformance.mjs')).toHaveLength(2);
    expect(workflow).not.toContain('--packed-surface');
    expect(job).toContain(`    if: >-\n      ${guard}\n`);
    expect(job).not.toContain('continue-on-error');
  });

  test('the packed Vite evidence stays out of the artifacts the final job joins', () => {
    const [, upload] = jobs
      .get('static')
      .split("steps.packed-vite.outcome == 'success' }}\n");
    expect(upload.slice(0, upload.indexOf('\n      #'))).toBe(
      [
        '        with:',
        '          name: agent-conformance-packed-vite-attempt-${{ github.run_attempt }}',
        '          path: ${{ steps.packed-vite.outputs.proof-dir }}',
        '          if-no-files-found: error',
        '          retention-days: 7',
      ].join('\n'),
    );
    // The uploads only: the final job names the matrix again to download it.
    const names = [
      ...workflow.matchAll(
        /upload-artifact@v7\n(?: {8}.+\n)*? {10}name: (.+)/g,
      ),
    ].map(([, name]) => name);
    const [prefix, suffix] = /pattern: (.+)/.exec(final)[1].split('*');
    const joined = names.filter(
      (name) => name.startsWith(prefix) && name.endsWith(suffix),
    );
    expect(joined).toHaveLength(GROUPS.length);
    expect(joined.join()).not.toContain('packed-vite');
    expect(new Set(names).size).toBe(names.length);
  });

  test('the final job always judges, except where the groups never run', () => {
    expect(final).toContain(
      `    if: >-\n      always() &&\n      (${guard})\n`,
    );
    expect(final).toMatch(/\n {4}timeout-minutes: \d+\n/);
    expect(final).toContain('          NEEDS: ${{ toJSON(needs) }}\n');
    expect(final).toContain(
      'run: node tools/pms/join-groups.js "$RUNNER_TEMP/groups" evidence/joined\n',
    );
    expect(final).toContain(
      'pattern: verify-pms-evidence-*-attempt-${{ github.run_attempt }}\n',
    );
    expect(final).not.toContain('continue-on-error');
  });

  test('the final job takes the verdict of the matrix of the same attempt', () => {
    expect(final).toContain(
      [
        '      - if: ${{ !cancelled() }}',
        '        uses: actions/download-artifact@v8',
        '        with:',
        '          name: agent-conformance-packed-vite-attempt-${{ github.run_attempt }}',
        '          path: ${{ runner.temp }}/matrix',
        '      - name: agent proof matrix',
        '        if: ${{ !cancelled() }}',
        '        run: node tools/pms/agent-conformance-verdict.mjs "$RUNNER_TEMP/matrix" "$RUNNER_TEMP/groups" evidence/joined',
        '',
      ].join('\n'),
    );
    // It reads what the join accepted, so it comes after it, and once.
    expect(final.indexOf('join-groups.js')).toBeLessThan(
      final.indexOf('agent-conformance-verdict.mjs'),
    );
    expect(workflow.split('agent-conformance-verdict.mjs')).toHaveLength(2);
    // The commands of these jobs get no secret, so none can spend money.
    expect(workflow).not.toMatch(/secrets\.|_API_KEY|_TOKEN/);
  });
});
