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

let scratch;

beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-join-groups-'));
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
    [path.join(ROOT, 'tools/pms/join-groups.js'), evidence(''), out],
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
  test('every step is in exactly one group; the setup steps are in none', () => {
    const grouped = Object.values(STEP_GROUPS).flat();
    expect([...grouped, ...SETUP_STEPS].sort()).toEqual(
      Object.keys(STEP_CONTRACTS).sort(),
    );
    expect(SETUP_STEPS).toEqual(['install', 'build']);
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
    expect(cli('steps', 'next').stdout).toBe(
      'install,build,next-qualification\n',
    );
    for (const args of [['steps', 'other'], ['steps'], []]) {
      const refused = cli(...args);
      expect(refused.status).not.toBe(0);
      expect(refused.stdout).toBe('');
    }
  });

  test('evidence is not recorded without a run identity', () => {
    expect(() => recordGroup('next', scratch, {})).toThrow(/GITHUB_RUN_ID/);
    expect(fs.readdirSync(scratch)).toEqual([]);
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
    expect(summary.verification.testsPassed).toBe(20);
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

  test('a missing artifact: failed', () => {
    fs.rmSync(
      path.join(
        evidence('next'),
        STEP_CONTRACTS['next-qualification'].artifact,
      ),
    );
    expectRejected(join(), 'failed', ['ARTIFACT_MISSING']);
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
    setStep('next', 'install', 'skipped', '-', 'PMS_SKIP_INSTALL=1');
    setStep('packages', 'install', 'failed', '1', '');
    expectRejected(join(), 'failed', ['EXIT_CODE_NONZERO']);
  });

  test('a step executed in two groups: failed', () => {
    setStep('next', 'pandamstyle', 'passed', '0', '');
    expectRejected(join(), 'failed', ['STEP_DUPLICATED', 'STEP_NOT_IN_GROUP']);
  });

  test('a step executed only in a group that does not owe it: failed', () => {
    setStep('next', 'pandamstyle', 'passed', '0', '');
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
    writeGroup('next', 'next-again');
    expectRejected(join(), 'failed', ['EVIDENCE_DUPLICATED']);
  });

  test('evidence of an undeclared group: failed', () => {
    writeGroup('next', 'other');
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
    delete needs[jobFor('next')];
    expectRejected(join(needs), 'incomplete', ['JOB_RESULT_MISSING']);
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
        path.join(ROOT, 'tools/pms/join-groups.js'),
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
    const needs = /\n {4}needs: \[(.*)\]\n/.exec(final)[1].split(', ');
    expect(needs.sort()).toEqual([...groupJobs].sort());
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
      'node tools/pms/verify-dx-runtime.mjs',
    ]) {
      const owners = GROUPS.filter((group) =>
        jobs.get(jobFor(group)).includes(`\n      - run: ${check}\n`),
      );
      expect([check, owners.length]).toEqual([check, 1]);
      expect(workflow.split(`run: ${check}\n`)).toHaveLength(2);
    }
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
});
