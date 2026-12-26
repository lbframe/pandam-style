/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Qualification runs (baseline/POLICY.v2.md) over the fake CLIs: the pairs,
// the stop and the resume, the verdict, and what it refuses.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import test from 'node:test';
import {
  FAKE_CLI,
  MODELS,
  SCRATCH,
  STUB_GRADING,
  claudeInit,
  claudeResult,
  claudeText,
  codexDone,
  codexFailed,
  codexMessage,
  codexStart,
  fixtureConfig,
  runFixture,
  tmpDir,
  writeScenario,
} from './helpers.mjs';
import { serialize } from '../../baseline/gates.mjs';
import {
  POLICY,
  armDir,
  checkQualification,
  frozenDigest,
} from '../../baseline/gates.v2.mjs';
import { fixtureArms } from '../../qualification/arms.mjs';
import {
  lockRunner,
  openJournal,
  readJournal,
} from '../../qualification/machine.mjs';
import { renderVerdict } from '../../qualification/report.mjs';
import {
  configErrors,
  orderPairs,
  runQualification,
} from '../../qualification/pairs.mjs';
import { comparabilityKey } from '../src/comparability.mjs';
import { readAgentTree } from '../src/workspace.mjs';
import { LocalFixtureExecutor } from '../src/executors/local.mjs';
import { canStillRun, historyState, runMatrix } from '../src/matrix.mjs';
import { REPO_ROOT, readJson, writeJson } from '../src/util.mjs';

const QUALIFY = path.join(
  REPO_ROOT,
  'benchmarks/agentic/qualification/bin/qualify.mjs',
);
const REPORT_TASKS = Object.freeze(
  POLICY.matrix.tasks.filter((t) => /^(audit|discovery|measurement)-/.test(t)),
);
const DISCOVERY = 'discovery-positive-card-vocabulary';
const AUDIT = 'audit-positive-legacy-css';
const sha = (c) => c.repeat(64);

const good = (task) =>
  fs.readFileSync(
    path.join(
      REPO_ROOT,
      `benchmarks/agentic/tasks/${task}/oracle-fixtures/good/response.md`,
    ),
    'utf8',
  );
const claudeOk = (text = 'done') => ({
  steps: [
    claudeInit(),
    { run: 'ls' },
    claudeText(text),
    claudeResult({ text }),
  ],
});
const codexOk = (text = 'done') => ({
  steps: [...codexStart(), { run: 'ls' }, codexMessage(text), codexDone()],
});
const claudeQuota = {
  steps: [
    claudeInit(),
    {
      emit: {
        type: 'rate_limit_event',
        rate_limit_info: { status: 'rejected', resetsAt: 4102444800 },
      },
    },
    claudeResult({ isError: true, terminalReason: null, text: 'limit' }),
  ],
};

function qualification(overrides = {}) {
  const { productBuild: _none, ...matrix } = fixtureConfig({
    purpose: 'qualification',
    tasks: [AUDIT, DISCOVERY],
    repetitions: 2,
    ...overrides.matrix,
  });
  matrix.schedule = {
    ...matrix.schedule,
    order: 'interleaved',
    ...overrides.schedule,
  };
  return {
    schema: 'pms-agentic-qualification/v2',
    scope: 'partial',
    seed: 'test',
    products: {
      control: {
        digest: sha('a'),
        manifestSha256: POLICY.control.manifestSha256,
        sourceCommit: POLICY.control.sourceCommit,
      },
      candidate: {
        digest: sha('b'),
        manifestSha256: sha('c'),
        sourceCommit: 'd'.repeat(40),
      },
    },
    machine: {
      minAvailableMemoryBytes: 0,
      minFreeDiskBytes: 0,
      pollSeconds: 1,
    },
    matrix,
    ...overrides.top,
  };
}

/** Runs a qualification in this process, its verdicts given by a stub. */
async function runPairs({
  config,
  root,
  runId = 'q',
  scenario,
  failing = () => false,
  executor = (_at, own) => own,
  ...rest
}) {
  root ??= tmpDir('qualification');
  const log = [];
  const prepared = fixtureArms({
    config,
    executorFor:
      (own) =>
      ({ model, taskId, repetition, attempt }) => {
        const arm =
          own.productBuild.digest === config.products.control.digest
            ? 'control'
            : 'candidate';
        const at = { arm, model: model.key, taskId, repetition, attempt };
        log.push(at);
        return executor(
          at,
          new LocalFixtureExecutor({
            fakeBinary: FAKE_CLI,
            scenario:
              scenario?.(at, root) ??
              writeScenario(
                root,
                `ok-${model.cli}`,
                model.cli === 'claude' ? claudeOk() : codexOk(),
              ),
          }),
        );
      },
    effectiveConfigFor: () => ({ matchesRequest: true, evidence: null }),
    grading: Object.fromEntries(
      ['control', 'candidate'].map((arm) => [
        arm,
        {
          ...STUB_GRADING(),
          evaluate: (args) =>
            STUB_GRADING({
              verdict: failing(arm, args.taskId) ? 'fail' : 'pass',
            }).evaluate(args),
        },
      ]),
    ),
  });
  const out = await runQualification({
    config,
    runsRoot: root,
    runId,
    stateDir: path.join(root, '.state'),
    ...prepared,
    ...rest,
  });
  return { ...out, root, log };
}

const cli = (args, options = {}) =>
  spawnSync(process.execPath, [QUALIFY, ...args], {
    encoding: 'utf8',
    ...options,
  });

test('E1 one command runs two arms in counterbalanced pairs, stops, resumes, reports and gives the verdict', async () => {
  const dir = tmpDir('qualify-cli');
  const fixtures = {};
  for (const t of [AUDIT, DISCOVERY]) {
    fixtures[`${t}/claude-haiku`] = [
      path.basename(writeScenario(dir, `${t}-claude`, claudeOk(good(t)))),
    ];
    fixtures[`${t}/gpt-sol`] = [
      path.basename(writeScenario(dir, `${t}-codex`, codexOk(good(t)))),
    ];
  }
  // Asked for before the runner refuses the installation task.
  fixtures['*'] = Object.values(fixtures)[0];
  const config = qualification({
    matrix: {
      tasks: [AUDIT, DISCOVERY, 'installation-positive-vite'],
      models: [MODELS.haiku, MODELS.sol],
      adapterEffectiveConfig: {
        codex: {
          promptInput: [
            {
              type: 'message',
              role: 'developer',
              content: [{ type: 'input_text', text: 'instructions' }],
            },
          ],
          strictConfigAccepted: true,
        },
      },
    },
    top: { armFixtures: { control: fixtures, candidate: fixtures } },
  });
  const file = path.join(dir, 'qualification.json');
  writeJson(file, config);
  // Inside the repository: the oracles resolve the workspace packages.
  const args = [
    'run',
    file,
    '--run-id',
    'e1',
    '--runs-root',
    path.join(dir, 'runs'),
    '--state-dir',
    path.join(dir, 'state'),
  ];
  const runDir = path.join(dir, 'runs/e1');
  // Only the records: working copies come and go beside them.
  const records = () =>
    ['control', 'candidate']
      .map((arm) => path.join(armDir(runDir, 'e1', arm), 'cells'))
      .filter((cells) => fs.existsSync(cells))
      .flatMap((cells) => fs.readdirSync(cells, { recursive: true }))
      .filter((f) => path.basename(f) === 'record.json').length;

  const first = spawn(process.execPath, [QUALIFY, ...args]);
  const exited = new Promise((r) => first.on('exit', r));
  while (records() === 0 && first.exitCode == null)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(cli(['stop', runDir]).status, 0);
  assert.equal(await exited, 75, 'a stopped run is not finished');
  const atStop = records();
  assert.equal(atStop % 2, 0, 'it stopped between two pairs');
  assert.ok(atStop >= 2 && atStop < 16, `${atStop} records`);
  const partial = cli(['check', runDir]);
  assert.equal(partial.status, 1);
  assert.match(partial.stderr, /pairs lack an arm: resume the run/);

  const second = cli(args);
  assert.equal(second.status, 2, second.stderr);
  const out = JSON.parse(second.stdout);
  assert.equal(out.finished, true);
  // Two tasks are too few for a blocking gate: never a pass.
  assert.equal(out.verdict, 'insufficient-reference');
  assert.equal(records(), 16);

  const verdict = readJson(path.join(runDir, 'verdict.json'));
  assert.equal(verdict.synthetic, true);
  assert.deepEqual(verdict.pairs.firstArm, { control: 4, candidate: 4 });
  for (const g of verdict.gates.filter((x) => x.gate === 'success.report')) {
    assert.equal(g.outcome, 'pass');
    assert.equal(g.estimates.control.clean, 4);
    assert.equal(g.estimates.candidate.fraction, 1);
    assert.equal(g.estimates.october.clean, 6, 'October, on the same tasks');
  }
  assert.match(
    fs.readFileSync(path.join(runDir, 'report.md'), 'utf8'),
    /^# Qualification e1: insufficient-reference/,
  );
  for (const arm of ['control', 'candidate']) {
    const report = readJson(
      path.join(armDir(runDir, 'e1', arm), 'report.json'),
    );
    assert.equal(report.unsupported.length, 2, 'the installation task');
    assert.equal(report.missing.length, 0);
  }
  assert.deepEqual(
    readJournal(path.join(runDir, 'journal.jsonl')).map((e) => e.type),
    ['start', 'end', 'resume', 'end'],
  );
  assert.equal(
    JSON.parse(cli(['status', runDir]).stdout).withARecord.control,
    8,
  );
});

let finished = null;
/** One finished run of the reading tasks; the tests change copies. */
function finishedRun() {
  finished ??= runPairs({
    config: qualification({ matrix: { tasks: REPORT_TASKS, repetitions: 3 } }),
  }).then((out) => {
    // The machine of the tests is not quiet: the same times for both arms.
    for (const arm of ['control', 'candidate'])
      for (const task of REPORT_TASKS)
        for (const rep of [1, 2, 3])
          edit(recordFile(out.runDir, arm, task, rep), (r) => {
            r.metrics.elapsed.agentPhaseMs.value = 1000 + 10 * rep;
          });
    return out;
  });
  return finished;
}
async function copyOfFinished() {
  const { runDir } = await finishedRun();
  const copy = path.join(tmpDir('copy'), 'q');
  fs.cpSync(runDir, copy, { recursive: true });
  return copy;
}
const recordFile = (runDir, arm, task = REPORT_TASKS[0], rep = 1) =>
  path.join(
    armDir(runDir, 'q', arm),
    'cells',
    task,
    'claude-haiku',
    `rep-${rep}`,
    'attempt-1/record.json',
  );
function edit(file, change) {
  const value = readJson(file);
  change(value);
  writeJson(file, value);
}

test('E1 an equal candidate passes every blocking gate; the frozen order was followed', async () => {
  const { runDir, log } = await finishedRun();
  const v = checkQualification(runDir);
  assert.equal(v.verdict, 'pass', serialize(v.gates));
  assert.equal(v.gates.filter((g) => g.blocking).length > 0, true);
  const frozen = readJson(path.join(runDir, 'frozen.json'));
  assert.equal(log.length, 2 * frozen.pairs.length);
  frozen.pairs.forEach((p, i) => {
    const [a, b] = [log[2 * i], log[2 * i + 1]];
    assert.equal(a.arm, p.first);
    assert.notEqual(b.arm, p.first);
    for (const x of [a, b])
      assert.deepEqual(
        [x.taskId, x.repetition],
        [p.taskId, p.repetition],
        'the arms of a pair are consecutive',
      );
  });
  const pairs = 3 * REPORT_TASKS.length;
  assert.equal(v.issue20.success.pairs, pairs);
  assert.equal(
    v.issue20.success.lossUnderMargin,
    false,
    `${pairs} equal pairs do not show that success did not fall`,
  );
});

test('E1 a candidate that fails is blocked, against the control of the same run', async () => {
  const { runDir } = await runPairs({
    config: qualification({ matrix: { tasks: REPORT_TASKS, repetitions: 3 } }),
    failing: (arm) => arm === 'candidate',
  });
  const v = checkQualification(runDir);
  assert.equal(v.verdict, 'block');
  const g = v.gates.find((x) => x.gate === 'success.report');
  assert.equal(g.outcome, 'block');
  assert.equal(g.estimates.control.fraction, 1);
  assert.equal(g.estimates.candidate.fraction, 0);
});

test('E2 the verdict refuses a run that is not what was frozen, and names the reason', async () => {
  const refused = async (change, reason) => {
    const dir = await copyOfFinished();
    change(dir);
    assert.throws(() => checkQualification(dir), reason);
  };
  const refreeze = (dir, change) =>
    edit(path.join(dir, 'frozen.json'), (f) => {
      change(f);
      f.digest = frozenDigest(f);
    });
  // Unchanged, the copy is accepted.
  assert.equal(checkQualification(await copyOfFinished()).verdict, 'pass');

  await refused(
    (d) =>
      fs.rmSync(path.dirname(recordFile(d, 'candidate')), { recursive: true }),
    new RegExp(
      `1 pairs lack an arm[^]*${REPORT_TASKS[0]}/claude-haiku rep 1: no candidate`,
    ),
  );
  await refused(
    (d) =>
      fs.rmSync(path.dirname(recordFile(d, 'control')), { recursive: true }),
    /1 pairs lack an arm[^]*no control/,
  );
  await refused(
    (d) => edit(path.join(d, 'frozen.json'), (f) => f.pairs.pop()),
    /frozen\.json changed after the start of the run/,
  );
  await refused(
    (d) => refreeze(d, (f) => (f.policy['POLICY.v2.md'] = sha('0'))),
    /the policy changed[^]*POLICY\.v2\.md changed after the start/,
  );
  await refused(
    (d) => refreeze(d, (f) => (f.products.control.manifestSha256 = sha('9'))),
    /the control is not Alpha 1: manifest 9999/,
  );
  await refused(
    (d) =>
      edit(recordFile(d, 'candidate'), (r) => {
        r.productBuild.digest = sha('9');
      }),
    /candidate .* product build 9999/,
  );
  await refused(
    (d) =>
      edit(path.join(armDir(d, 'q', 'candidate'), 'matrix.json'), (m) => {
        m.identity.configDigest = sha('9');
      }),
    /candidate: its configuration is not the frozen one/,
  );
  await refused(
    (d) =>
      refreeze(d, (f) => {
        for (const p of f.pairs)
          p.first = p.first === 'control' ? 'candidate' : 'control';
      }),
    /the frozen order was not followed/,
  );
});

test('E2 a difference between the arms other than the product stops the run and refuses the verdict', async () => {
  const config = qualification();
  let env = 0;
  const { runDir, halted, log } = await runPairs({
    config,
    scenario: () => null,
    clock: {
      now: () => new Date(),
      sleep: () => {
        env += 1;
      },
    },
  });
  assert.equal(halted.matrix, null);
  assert.equal(env, 0);
  assert.equal(log.length, 8);
  // The same run with another npm for the candidate.
  const root = tmpDir('unequal');
  const prepared = fixtureArms({
    config,
    executorFor: () => () =>
      new LocalFixtureExecutor({
        fakeBinary: FAKE_CLI,
        scenario: writeScenario(root, 'ok', claudeOk()),
      }),
    effectiveConfigFor: () => null,
    grading: { control: STUB_GRADING(), candidate: STUB_GRADING() },
  });
  prepared.arms.candidate.identity.dependencies = {
    packageManager: { name: 'npm', version: '0', sha256: null },
  };
  const out = await runQualification({
    config,
    runsRoot: root,
    runId: 'q',
    stateDir: path.join(root, '.state'),
    ...prepared,
  });
  assert.equal(
    out.halted.matrix,
    'the arms differ by more than the product: dependencies.packageManager',
  );
  assert.throws(
    () => checkQualification(out.runDir),
    /the arms differ by more than the product[^]*dependencies\.packageManager/,
  );
  assert.ok(fs.existsSync(runDir));
});

test('E2 a resume refuses a changed configuration, policy, product or order', async () => {
  const config = qualification({ matrix: { tasks: [AUDIT], repetitions: 1 } });
  const { root, runDir } = await runPairs({ config });
  const again = (c) => runPairs({ config: c, root });
  await assert.rejects(
    again({ ...config, seed: 'other' }),
    /resume refused:[^]*the configuration changed after the start/,
  );
  await assert.rejects(
    again({
      ...config,
      products: {
        ...config.products,
        candidate: { ...config.products.candidate, digest: sha('e') },
      },
    }),
    /the candidate product changed after the start/,
  );
  const file = path.join(runDir, 'frozen.json');
  const kept = fs.readFileSync(file);
  edit(file, (f) => {
    f.policy['gates.v2.mjs'] = sha('0');
    f.digest = frozenDigest(f);
  });
  await assert.rejects(again(config), /gates\.v2\.mjs changed after the start/);
  fs.writeFileSync(file, kept);
  const { log } = await again(config);
  assert.equal(log.length, 0, 'a finished run starts nothing');
});

test('E2 a configuration is refused, with its reasons, before anything runs', () => {
  const heldout = readJson(
    path.join(REPO_ROOT, 'benchmarks/agentic/heldout/MANIFEST.json'),
  ).tasks[0].id;
  const errors = (o) => configErrors(qualification(o)).join('\n');
  assert.equal(errors(), '');
  assert.match(
    errors({ matrix: { tasks: [AUDIT, heldout] } }),
    new RegExp(`held-out task ${heldout} is refused`),
  );
  const c = qualification();
  c.products.control.sourceCommit = 'd'.repeat(40);
  assert.match(
    configErrors(c).join(),
    /the control is not Alpha 1: commit dddd/,
  );
  assert.match(
    errors({ matrix: { productBuild: { digest: sha('a') } } }),
    /^$/,
    'the helper drops it',
  );
  assert.match(
    configErrors({
      ...qualification(),
      matrix: { ...qualification().matrix, productBuild: {} },
    }).join(),
    /matrix\.productBuild: only an arm has one/,
  );
  for (const w of ['8-20', '25:00-26:00', '08:00-08:00'])
    assert.match(
      errors({ schedule: { timeWindows: [w] } }),
      /timeWindows|pattern/,
    );

  // The limits of a provider-backed run on a shared machine.
  const provider = errors({
    matrix: { kind: 'provider-backed', authorization: 'orchestrator-go' },
    top: { scope: 'full' },
  });
  for (const reason of [
    /machine\.minAvailableMemoryBytes is under 8000000000/,
    /matrix\.container\.cpuShares is required/,
    /matrix\.container\.graderMemoryBytes is required/,
    /scope full: tasks is not the policy's/,
    /scope full: container\.memoryBytes is not the policy's/,
  ])
    assert.match(provider, reason);
  const flag = cli(['run', 'x.json', '--heldout-dir', '/nowhere']);
  assert.equal(flag.status, 1);
  assert.match(flag.stderr, /--heldout-dir is refused/);
});

test('the matrix runner does not run an arm alone, nor ignore the interleaved order', async () => {
  const c = qualification();
  await assert.rejects(
    runMatrix({
      config: {
        ...c.matrix,
        productBuild: { digest: sha('a'), manifestSha256: sha('a') },
      },
      runsRoot: SCRATCH,
    }),
    /runs its two arms in pairs/,
  );
  await assert.rejects(
    runMatrix({
      config: {
        ...fixtureConfig(),
        schedule: { ...fixtureConfig().schedule, order: 'interleaved' },
      },
      runsRoot: SCRATCH,
    }),
    /"interleaved" and purpose "qualification" go together/,
  );
});

test('the order: half of the pairs of each model start with each arm, a cell alternates, repetitions are spread', () => {
  const tasks = POLICY.matrix.tasks.slice(0, 44);
  const models = ['a', 'b', 'c'];
  const input = { tasks, models, repetitions: 3, seed: 's' };
  const pairs = orderPairs(input);
  assert.equal(pairs.length, 396);
  assert.deepEqual(
    orderPairs({ ...input, tasks: [...tasks].reverse() }),
    pairs,
  );
  assert.notDeepEqual(orderPairs({ ...input, seed: 't' }), pairs);
  for (const m of models)
    for (const r of [1, 2, 3])
      assert.equal(
        pairs.filter(
          (p) =>
            p.modelKey === m && p.repetition === r && p.first === 'control',
        ).length,
        22,
      );
  const cell = (t, m) =>
    pairs.filter((p) => p.taskId === t && p.modelKey === m).map((p) => p.first);
  const [x, y, z] = cell(tasks[0], 'a');
  assert.ok(x !== y && y !== z);
  pairs.forEach((p, i) => assert.equal(p.repetition, Math.floor(i / 132) + 1));
});

test('a quota refusal counts as not run: it is run again, uncontested, and never uses up the attempts', async () => {
  const config = qualification({
    matrix: {
      tasks: [AUDIT],
      models: [MODELS.haiku, MODELS.sol],
      repetitions: 1,
      maxAttempts: 1,
    },
  });
  let refusals = 0;
  const root = tmpDir('quota');
  const scenario = ({ arm, model }) =>
    arm === 'candidate' && model === 'claude-haiku' && refusals < 3
      ? ((refusals += 1), writeScenario(root, 'quota', claudeQuota))
      : null;
  for (let i = 1; i <= 3; i += 1) {
    const out = await runPairs({ config, root, scenario });
    assert.equal(refusals, i);
    assert.equal(
      out.rateLimited['claude'].resetsAt,
      '2100-01-01T00:00:00.000Z',
    );
    if (i === 1)
      assert.ok(
        out.log.some((x) => x.model === 'gpt-sol'),
        'the other provider goes on',
      );
    assert.throws(
      () => checkQualification(out.runDir),
      /1 pairs lack an arm[^]*claude-haiku rep 1: no (control and no )?candidate/,
    );
  }
  const { runDir, rateLimited } = await runPairs({ config, root, scenario });
  assert.deepEqual(rateLimited, {});
  const g = checkQualification(runDir).gates.find(
    (x) => x.modelKey === 'claude-haiku' && x.gate === 'success.report',
  );
  assert.deepEqual(g.unclean, { control: {}, candidate: {} });
  assert.equal(g.estimates.candidate.fraction, 1);
  assert.equal(
    fs.readdirSync(
      path.join(
        armDir(runDir, 'q', 'candidate'),
        'cells',
        AUDIT,
        'claude-haiku/rep-1',
      ),
    ).length,
    4,
    'every refused attempt is kept',
  );
});

test('another provider failure still counts: a retried candidate repetition is contested', async () => {
  const root = tmpDir('capacity');
  const { runDir } = await runPairs({
    config: qualification({
      matrix: { tasks: [AUDIT], models: [MODELS.sol], repetitions: 1 },
    }),
    root,
    scenario: ({ arm, attempt }) =>
      arm === 'candidate' && attempt === 1
        ? writeScenario(root, 'capacity', {
            steps: [
              ...codexStart(),
              codexFailed('Selected model is at capacity. Please try again.'),
            ],
          })
        : null,
  });
  const g = checkQualification(runDir).gates.find(
    (x) => x.gate === 'success.report',
  );
  assert.deepEqual(g.unclean.candidate, { contested: 1 });
});

test('an attempt waits for memory, disk and the time window, and each wait is recorded', async () => {
  const config = qualification({
    matrix: { tasks: [AUDIT], repetitions: 1 },
    schedule: { timeWindows: ['10:00-11:00'] },
    top: {
      machine: {
        minAvailableMemoryBytes: 100,
        minFreeDiskBytes: 100,
        pollSeconds: 60,
      },
    },
  });
  let now = new Date(2026, 0, 1, 9, 58).getTime();
  // Memory is short until 10:05; the disk is short for the second arm.
  let slept = 0;
  const out = await runPairs({
    config,
    clock: {
      now: () => new Date(now),
      sleep: async (ms) => {
        slept += 1;
        now += ms;
        if (slept === 7) now = new Date(2026, 0, 1, 23, 0).getTime();
      },
    },
    read: {
      memory: () => (now < new Date(2026, 0, 1, 10, 5).getTime() ? 99 : 100),
      disk: () => (slept === 7 ? 99 : 100),
    },
  });
  // 7 sleeps to 10:05, which the test turns into 23:00: outside the window.
  const waits = readJournal(path.join(out.runDir, 'journal.jsonl')).filter(
    (e) => e.type === 'wait',
  );
  assert.equal(out.log.length, 2);
  assert.deepEqual(
    new Set(waits[0].reasons),
    new Set(['time-window', 'memory', 'disk']),
  );
  assert.ok(waits[0].seconds >= 7 * 60);
  assert.equal(waits[0].taskId, AUDIT);
  assert.equal(waits[0].arm, out.log[0].arm);
});

test('a pair that started is finished after its window closed; the next one waits; a stop ends a wait', async () => {
  const config = qualification({
    matrix: { tasks: [AUDIT], repetitions: 2 },
    schedule: { timeWindows: ['10:00-11:00'] },
  });
  let now = new Date(2026, 0, 1, 10, 59).getTime();
  const stop = new AbortController();
  const out = await runPairs({
    config,
    signal: stop.signal,
    scenario: () => {
      now += 5 * 60 * 1000;
      return null;
    },
    clock: {
      now: () => new Date(now),
      sleep: async (ms) => {
        now += ms;
        stop.abort();
      },
    },
  });
  assert.equal(out.stopped, true);
  assert.equal(out.log.length, 2, 'the open pair was finished, no other began');
  assert.notEqual(out.log[0].arm, out.log[1].arm);
  const [wait] = readJournal(path.join(out.runDir, 'journal.jsonl')).filter(
    (e) => e.type === 'wait',
  );
  assert.deepEqual(wait.reasons, ['time-window']);
  assert.equal(wait.ended, 'stopped on request');
});

test('one runner at a time; the lock of a dead process is taken over', () => {
  const file = path.join(tmpDir('lock'), 'x.lock');
  const release = lockRunner(file);
  assert.throws(() => lockRunner(file), /another qualification is running/);
  release();
  const dead = spawnSync(process.execPath, ['-e', '0']).pid;
  fs.writeFileSync(file, String(dead));
  lockRunner(file)();
  assert.equal(fs.existsSync(file), false);
});

// ------------------------------------------- a run always has a way to end

/** The Docker of `arm` fails to start, on the first repetition of AUDIT. */
const noDocker = (arm) => (at, own) => {
  if (at.arm === arm && at.taskId === AUDIT && at.repetition === 1)
    own.start = () => {
      throw Object.assign(new Error('no daemon'), { code: 'container' });
    };
  return own;
};
const reportGate = (runDir) =>
  checkQualification(runDir).gates.find((x) => x.gate === 'success.report');

for (const arm of ['candidate', 'control'])
  test(`attempts used up without a record end the repetition: ${arm}`, async () => {
    const config = qualification();
    const root = tmpDir('no-docker');
    const again = () => runPairs({ config, root, executor: noDocker(arm) });
    for (let i = 1; i <= 3; i += 1) {
      const out = await again();
      assert.match(out.halted.matrix, /harness container: no daemon/);
      assert.ok(out.pending > 0);
      assert.throws(
        () => checkQualification(out.runDir),
        /pairs lack an arm: resume the run/,
      );
    }
    const { runDir, pending } = await again();
    assert.equal(pending, 0);
    const v = checkQualification(runDir);
    assert.deepEqual(v.withoutResult, [
      {
        arm,
        taskId: AUDIT,
        modelKey: 'claude-haiku',
        repetition: 1,
        attempts: 3,
        withoutRecord: 3,
        lastCode: null,
      },
    ]);
    const g = v.gates.find((x) => x.gate === 'success.report');
    const other = arm === 'candidate' ? 'control' : 'candidate';
    assert.deepEqual(g.unclean[arm], { missing: 1, contested: 1 });
    assert.deepEqual(g.unclean[other], {});
    // Never evidence for the candidate: its failure, or no reference.
    assert.equal(
      g.outcome,
      arm === 'candidate' ? 'pass' : 'insufficient-reference',
    );
    assert.equal(g.estimates.candidate.clean, arm === 'candidate' ? 3 : 4);
    if (arm === 'candidate') assert.equal(g.observed, 1, 'the worst value');
    assert.match(
      renderVerdict(v, []),
      new RegExp(`No result:\\*\\* ${arm}, ${AUDIT} / claude-haiku rep 1`),
    );
    assert.equal((await again()).log.length, 0, 'nothing is left to run');
  });

test('a quota refusal does not hide used up attempts, and never uses one up', async () => {
  const config = qualification({
    matrix: { tasks: [AUDIT], repetitions: 1, maxAttempts: 2 },
  });
  const root = tmpDir('quota-then-crash');
  let quota = true;
  const run = () =>
    runPairs({
      config,
      root,
      executor: (at, own) => (quota ? own : noDocker('candidate')(at, own)),
      scenario: ({ arm }) =>
        quota && arm === 'candidate'
          ? writeScenario(root, 'quota', claudeQuota)
          : null,
    });
  await run();
  quota = false;
  assert.ok((await run()).pending > 0);
  assert.ok((await run()).pending > 0, 'one of two attempts is left');
  const { runDir, pending } = await run();
  assert.equal(pending, 0);
  const [r] = checkQualification(runDir).withoutResult;
  assert.deepEqual(
    [r.attempts, r.withoutRecord, r.lastCode],
    [3, 2, 'rate-limit'],
  );
  assert.deepEqual(Object.keys(reportGate(runDir).unclean.candidate).sort(), [
    'contested',
    'invalid',
    'unknown-value',
  ]);
});

test('a repetition with a retry left is missing, not final', async () => {
  const root = tmpDir('retry-left');
  const { runDir } = await runPairs({
    config: qualification({
      matrix: { tasks: [AUDIT], models: [MODELS.sol], repetitions: 1 },
    }),
    root,
    scenario: ({ arm, attempt }) =>
      arm === 'candidate' && attempt === 1
        ? writeScenario(root, 'capacity', {
            steps: [
              ...codexStart(),
              codexFailed('Selected model is at capacity. Please try again.'),
            ],
          })
        : null,
  });
  // As if the machine had stopped before the retry.
  fs.rmSync(
    path.join(
      armDir(runDir, 'q', 'candidate'),
      'cells',
      AUDIT,
      'gpt-sol/rep-1/attempt-2',
    ),
    { recursive: true },
  );
  assert.throws(() => checkQualification(runDir), /no candidate/);
});

test('the order is read from the list of starts: a clock set back does not refuse a run', async () => {
  const dir = await copyOfFinished();
  const [p] = readJson(path.join(dir, 'frozen.json')).pairs;
  edit(recordFile(dir, p.first, p.taskId, p.repetition), (r) => {
    r.timestamps.prepare.startedAt = '2999-01-01T00:00:00.000Z';
  });
  assert.equal(checkQualification(dir).verdict, 'pass');
  fs.rmSync(path.join(dir, 'attempts.jsonl'));
  assert.throws(() => checkQualification(dir), /frozen order was not followed/);
});

test('arms that are not comparable end the run: a resume starts nothing', async () => {
  const config = qualification();
  const root = tmpDir('unequal-resume');
  const { runDir } = await runPairs({
    config,
    root,
    scenario: ({ repetition }) => {
      if (repetition === 2) throw new Error('the machine stops');
      return null;
    },
  }).catch(() => ({ runDir: path.join(root, 'q') }));
  // The first pair waits for an arm; the second is the one that differs.
  const [open, p] = readJson(path.join(runDir, 'frozen.json')).pairs;
  fs.rmSync(
    path.dirname(recordFile(runDir, 'candidate', open.taskId, open.repetition)),
    { recursive: true },
  );
  edit(recordFile(runDir, 'candidate', p.taskId, p.repetition), (r) => {
    r.comparability.projection.dependencies.nodeSha256 = 'other';
    r.comparability.key = comparabilityKey(r.comparability.projection);
  });
  const { log, unequal, pending } = await runPairs({ config, root });
  assert.equal(log.length, 0);
  assert.ok(pending > 0);
  assert.match(unequal, /dependencies\.nodeSha256/);
  assert.throws(
    () => checkQualification(runDir),
    /this run cannot be completed, start a new one/,
  );
});

test('a journal whose last line was cut goes on with whole lines', () => {
  const file = path.join(tmpDir('journal'), 'j.jsonl');
  openJournal(file)('one');
  fs.appendFileSync(file, '{"at":"2026');
  openJournal(file)('two');
  assert.deepEqual(
    readJournal(file).map((e) => e.type),
    ['one', 'two'],
  );
});

// ------------------------------------------------- what an agent leaves

const LEFTOVERS = {
  'a name that is not UTF-8': 'touch "$(printf "bad\\377")"',
  'a path too long to name':
    'n=$(printf "%0200d" 0); for i in $(seq 1 40); do mkdir $n && cd $n; done; touch end',
};
for (const [what, command] of Object.entries(LEFTOVERS))
  test(`one attempt that leaves ${what} ends with a record, and the run goes on`, async () => {
    const steps = claudeOk().steps;
    steps.splice(1, 0, { run: command });
    const root = tmpDir('leftover');
    const scenario = writeScenario(root, 'leftover', { steps });
    const { runDir, halted, pending } = await runPairs({
      config: qualification(),
      root,
      scenario: ({ arm, taskId, repetition }) =>
        arm === 'candidate' && taskId === AUDIT && repetition === 1
          ? scenario
          : null,
    });
    assert.deepEqual([halted.matrix, pending], [null, 0]);
    const record = readJson(recordFile(runDir, 'candidate', AUDIT));
    assert.deepEqual(
      [record.outcome.class, record.outcome.code, record.outcome.valid],
      ['harness', 'evidence-bound', false],
    );
    assert.equal(record.evidence.completeness, 'incomplete');
    const g = reportGate(runDir);
    assert.deepEqual(g.unclean.candidate, { invalid: 1, 'unknown-value': 1 });
    assert.equal(g.observed, 1, 'the worst value');
    assert.deepEqual(
      fs.readdirSync(armDir(runDir, 'q', 'candidate')).sort(),
      ['cells', 'matrix.json', 'outcomes.json'],
      'its working copies are removed',
    );
  });

test('version 1 still halts a matrix on such a workspace', async () => {
  const root = tmpDir('leftover-v1');
  const steps = claudeOk().steps;
  steps.splice(1, 0, { run: Object.values(LEFTOVERS)[0] });
  const out = await runFixture({
    config: fixtureConfig({ tasks: [AUDIT] }),
    scenarios: { '*': [writeScenario(root, 'leftover', { steps })] },
    grading: STUB_GRADING(),
  });
  assert.match(out.outcomes[0].reason, /matrix halted: harness ENOENT/);
});

test('what the agent leaves is recorded; a fault of the machine is thrown', () => {
  const read = (code) =>
    readAgentTree(
      () => {
        throw Object.assign(new Error('x'), { code });
      },
      (c) => c,
    );
  for (const code of ['ENOENT', 'EACCES', 'ENAMETOOLONG', 'too-many-entries'])
    assert.equal(read(code), code);
  for (const code of ['ENOSPC', 'EMFILE', 'EIO', undefined])
    assert.throws(() => read(code));
  assert.equal(
    readAgentTree(
      () => 'read',
      () => 'not',
    ),
    'read',
  );
});

// ------------------------------------------------- the frozen digests

test('E2 the verdict checks every digest of the checkout and of the frozen record', async () => {
  const refused = async (change, reason) => {
    const dir = await copyOfFinished();
    edit(path.join(dir, 'frozen.json'), (f) => {
      change(f);
      f.digest = frozenDigest(f);
    });
    assert.throws(() => checkQualification(dir), reason);
  };
  for (const [k, what] of [
    ['runnerTreeDigest', 'the runner'],
    ['harnessDepsLockSha256', 'the dependencies of the harness'],
    ['corpusLockSha256', 'the corpus'],
  ])
    await refused(
      (f) => (f.harness[k] = sha('0')),
      new RegExp(`${what} changed after the start of the run`),
    );
  await refused(
    (f) => (f.toolDigest = sha('0')),
    /the qualification tool changed after the start/,
  );
  await refused(
    (f) => (f.qualification.seed = 'other'),
    /its configuration does not have its digest/,
  );
  await refused(
    (f) => (f.armConfigDigests.candidate = sha('0')),
    /its candidate configuration does not have its digest/,
  );
  await refused(
    (f) => (f.products.candidate.manifestSha256 = sha('0')),
    /its candidate product is not the configured one \(manifestSha256\)/,
  );
  await refused((f) => (f.inputs.node = sha('0')), /rep 1: Node/);
  for (const k of ['harnessDepsLockSha256', 'corpusLockSha256']) {
    const dir = await copyOfFinished();
    edit(recordFile(dir, 'control'), (r) => (r.harness[k] = sha('0')));
    assert.throws(() => checkQualification(dir), new RegExp(`rep 1: ${k}`));
  }
  const dir = await copyOfFinished();
  edit(path.join(dir, 'frozen.json'), (f) => {
    f.inputs.closures = { 'vite-react-storefront': sha('1') };
    f.digest = frozenDigest(f);
  });
  edit(path.join(armDir(dir, 'q', 'control'), 'matrix.json'), (m) => {
    m.identity.inputs.closures[DISCOVERY] = { nonProductLockSha256: sha('2') };
  });
  assert.throws(
    () => checkQualification(dir),
    /control: the closure of vite-react-storefront is not the frozen one/,
  );
});

test('E2 the verdict refuses an edited tool and an edited corpus', async () => {
  const runDir = await copyOfFinished();
  // A second checkout: the same files, and the packages of this one.
  const top = tmpDir('checkout');
  const own = path.join(top, 'benchmarks/agentic');
  const skipped = /\/(node_modules|baseline\/\d{4}-\d\d-\d\d|runner\/smoke)$/;
  fs.cpSync(path.join(REPO_ROOT, 'benchmarks/agentic'), own, {
    recursive: true,
    filter: (from) => !skipped.test(from),
  });
  fs.copyFileSync(
    path.join(REPO_ROOT, 'yarn.lock'),
    path.join(top, 'yarn.lock'),
  );
  const check = () =>
    spawnSync(
      process.execPath,
      [path.join(own, 'qualification/bin/qualify.mjs'), 'check', runDir],
      { encoding: 'utf8' },
    );
  assert.equal(check().status, 0, check().stderr);
  for (const [file, reason] of [
    ['qualification/report.mjs', /the qualification tool changed/],
    ['qualification/machine.mjs', /the qualification tool changed/],
    [
      'corpus.json',
      /the corpus is not the one of corpus\.lock\.json \(corpus\)/,
    ],
    ['runner/src/report.mjs', /the runner changed/],
    ['baseline/stats.mjs', /stats\.mjs changed after the start/],
  ]) {
    const abs = path.join(own, file);
    const kept = fs.readFileSync(abs);
    fs.appendFileSync(abs, '\n');
    const r = check();
    assert.equal(r.status, 1, file);
    assert.match(r.stderr, reason);
    fs.writeFileSync(abs, kept);
  }
});

// --------------------------------------------------- short histories

const KINDS = ['lost', 'valid', 'retry', 'invalid', 'quota', 'cancelled'];
/** Attempts after which the runner starts no other. */
const ENDS = ['valid', 'invalid'];

/** Every sequence of 1 to 3 attempts, and the part of it that can happen. */
function histories() {
  let level = [[]];
  const all = [];
  for (let n = 1; n <= 3; n += 1) {
    level = level.flatMap((h) => KINDS.map((k) => [...h, k]));
    all.push(...level);
  }
  const happens = new Map();
  for (const h of all) {
    const end = h.findIndex((k) => ENDS.includes(k));
    const part = end < 0 ? h : h.slice(0, end + 1);
    happens.set(part.join(), part);
  }
  return { all, distinct: [...happens.values()] };
}

/** A record of the finished run, turned into another kind of attempt. */
function recordAs(template, kind, attempt) {
  const r = structuredClone(template);
  r.attempt = attempt;
  const now = new Date().toISOString();
  r.timestamps.prepare.startedAt = now;
  r.timestamps.agent.startedAt = now;
  r.timestamps.agent.endedAt = now;
  const fail = (cls, code, retry) => {
    Object.assign(r.outcome, {
      class: cls,
      code,
      termination: cls,
      valid: false,
      taskSuccess: null,
    });
    r.classificationDetail.retry = retry;
  };
  if (kind === 'retry') fail('infrastructure', 'capacity', true);
  if (kind === 'invalid') fail('unclassified', 'claude-unknown-error', false);
  if (kind === 'quota') fail('infrastructure', 'rate-limit', true);
  if (kind === 'cancelled') fail('harness', 'cancelled', false);
  return r;
}

test('short histories of either arm, first or second in its pair, end in a verdict and keep the order', async () => {
  const source = (await finishedRun()).runDir;
  const templates = Object.fromEntries(
    ['control', 'candidate'].map((a) => [
      a,
      readJson(recordFile(source, a, AUDIT)),
    ]),
  );
  const { all, distinct } = histories();
  assert.equal(all.length, 6 + 36 + 216);
  assert.equal(distinct.length, 126);
  // All of them take four minutes: PMS_ALL_HISTORIES=1. The next test holds
  // those of three attempts through the state functions.
  const driven = distinct.filter(
    (h) => h.length <= 2 || process.env.PMS_ALL_HISTORIES === '1',
  );
  // Two repetitions: each arm starts one of them, by the frozen rule.
  const config = qualification({ matrix: { tasks: [AUDIT], repetitions: 2 } });
  const [{ first }] = orderPairs({
    tasks: [AUDIT],
    models: ['claude-haiku'],
    repetitions: 2,
    seed: config.seed,
  });
  const root = tmpDir('histories');
  let runs = 0;
  const problems = [];
  const drive = async (faulty, position, history) => {
    const id = [faulty, position, ...history].join('-');
    const repetition = (faulty === first) === (position === 'first') ? 1 : 2;
    const left = [...history];
    const attemptOnce = async (o) => {
      const arm = o.matrixId.slice('q.'.length);
      const mine = arm === faulty && o.repetition === repetition;
      const kind = (mine ? left.shift() : null) ?? 'valid';
      fs.mkdirSync(o.paths.attemptDir, { recursive: true });
      if (kind === 'lost')
        throw Object.assign(new Error('lost'), { code: 'container' });
      const record = recordAs(templates[arm], kind, o.attempt);
      record.repetition = o.repetition;
      writeJson(path.join(o.paths.attemptDir, 'record.json'), record);
      return { record };
    };
    const prepared = fixtureArms({
      config,
      executorFor: () => () => null,
      effectiveConfigFor: () => null,
    });
    for (const a of ['control', 'candidate'])
      prepared.arms[a].attemptOnce = attemptOnce;
    const runsRoot = path.join(root, id);
    let out;
    // Each attempt of the history stops the run at most once.
    for (let i = 0; i <= history.length; i += 1) {
      out = await runQualification({
        config,
        runsRoot,
        runId: 'q',
        stateDir: path.join(root, '.state'),
        ...prepared,
      });
      runs += 1;
      if (out.pending === 0) break;
      const { runDir } = out;
      assert.throws(
        () => checkQualification(runDir),
        /pairs lack an arm: resume the run/,
        `${id}: what is left to run is asked for`,
      );
    }
    assert.equal(out.pending, 0, `${id} ends`);
    const v = checkQualification(out.runDir);
    const used = history.length - left.length;
    const happened = history.slice(0, used);
    const last = happened.at(-1);
    assert.equal(used, history.length, `${id}: the whole history happened`);
    const p = v.gates.find((g) => g.gate === 'success.report');
    const fault = happened.some((k) =>
      ['lost', 'retry', 'invalid'].includes(k),
    );
    const other = faulty === 'control' ? 'candidate' : 'control';
    assert.deepEqual(p.unclean[other], {}, id);
    assert.equal(Object.keys(p.unclean[faulty]).length > 0, fault, id);
    // The worst value for the candidate; no evidence from the control.
    assert.equal(
      p.outcome,
      fault && faulty === 'control' ? 'insufficient-reference' : 'pass',
      id,
    );
    if (p.outcome === 'pass')
      assert.equal(
        p.observed,
        fault ? 1 : 0,
        `${id}: the candidate's failures`,
      );
    const noResult =
      last === 'invalid' ||
      happened.filter((k) => ['lost', 'retry'].includes(k)).length === 3;
    assert.equal(v.withoutResult.length, noResult ? 1 : 0, id);
    // No attempt of the first arm starts after one of the second.
    const starts = readJournal(path.join(out.runDir, 'attempts.jsonl')).filter(
      (x) => x.repetition === repetition,
    );
    const secondArm = position === 'first' ? other : faulty;
    const from = starts.findIndex((x) => x.arm === secondArm);
    assert.ok(
      starts.slice(from).every((x) => x.arm === secondArm),
      `${id}: ${starts.map((x) => x.arm).join()}`,
    );
    fs.rmSync(runsRoot, { recursive: true });
  };
  for (const faulty of ['control', 'candidate'])
    for (const position of ['first', 'second'])
      for (const history of driven)
        await drive(faulty, position, history).catch((e) =>
          problems.push(e.message),
        );
  assert.deepEqual(problems.slice(0, 5), [], `${problems.length} problems`);
  assert.ok(runs > 4 * driven.length);
});

test('the state of all 258 histories says what the runner does after each attempt', () => {
  const template = {
    outcome: { valid: true, class: 'agent', code: 'completed' },
    classificationDetail: { retry: false },
    timestamps: { prepare: {}, agent: {} },
  };
  const { all } = histories();
  assert.equal(all.length, 258);
  for (const h of all) {
    const records = h
      .filter((k) => k !== 'lost')
      .map((k, i) => recordAs(template, k, i + 1));
    const state = historyState({
      dirs: h.map((_, i) => [`attempt-${i + 1}`, i + 1]),
      records,
      crashed: h.length - records.length,
      quotaIsNotRun: true,
    });
    const used = h.filter((k) => !['quota', 'cancelled'].includes(k)).length;
    assert.equal(state.used, used, h.join());
    assert.equal(
      canStillRun(state, 3),
      !h.some((k) => ENDS.includes(k)) && used < 3,
      h.join(),
    );
  }
});

test('a record that is not retried ends a repetition of a qualification, whatever was lost around it', () => {
  const template = {
    outcome: { valid: false, class: 'unclassified', code: 'x' },
    classificationDetail: { retry: false },
  };
  const state = (dirs, records, quotaIsNotRun) =>
    canStillRun(
      historyState({
        dirs: Array.from({ length: dirs }, (_, i) => [
          `attempt-${i + 1}`,
          i + 1,
        ]),
        records,
        crashed: dirs - records.length,
        quotaIsNotRun,
      }),
      3,
    );
  // Lost before it, or after it: the counts are the same, and so is the end.
  assert.equal(state(2, [template], true), false);
  assert.equal(state(1, [template], true), false);
  assert.equal(state(1, [], true), true);
  // Version 1 runs it again when an attempt was lost, as it did.
  assert.equal(state(2, [template], false), true);
  assert.equal(state(1, [template], false), false);
});

for (const arm of ['candidate', 'control'])
  test(`an attempt lost, then one that is not retried: the run ends (${arm}, fake CLIs)`, async () => {
    const config = qualification();
    const root = tmpDir('lost-then-final');
    const steps = claudeOk().steps;
    steps.splice(1, 0, { run: Object.values(LEFTOVERS)[0] });
    let lost = false;
    const run = () =>
      runPairs({
        config,
        root,
        executor: (at, own) => (lost ? own : noDocker(arm)(at, own)),
        scenario: (at) =>
          at.arm === arm && at.taskId === AUDIT
            ? writeScenario(root, 'leftover', { steps })
            : null,
      });
    assert.ok((await run()).pending > 0);
    lost = true;
    const { runDir, pending } = await run();
    assert.equal(pending, 0);
    const [r] = checkQualification(runDir).withoutResult.filter(
      (x) => x.repetition === 1,
    );
    assert.deepEqual(
      [r.arm, r.attempts, r.withoutRecord, r.lastCode],
      [arm, 2, 1, 'evidence-bound'],
    );
    assert.equal((await run()).log.length, 0);
  });
