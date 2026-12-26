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
import { readJournal, lockRunner } from '../../qualification/machine.mjs';
import {
  configErrors,
  orderPairs,
  runQualification,
} from '../../qualification/pairs.mjs';
import { LocalFixtureExecutor } from '../src/executors/local.mjs';
import { runMatrix } from '../src/matrix.mjs';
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
        return new LocalFixtureExecutor({
          fakeBinary: FAKE_CLI,
          scenario:
            scenario?.(at, root) ??
            writeScenario(
              root,
              `ok-${model.cli}`,
              model.cli === 'claude' ? claudeOk() : codexOk(),
            ),
        });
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
