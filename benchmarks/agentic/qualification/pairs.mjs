/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// A qualification run (POLICY.v2.md): the candidate and the Alpha 1 control in
// pairs, interleaved, with the order inside the pairs counterbalanced. All
// that can be fixed before the first attempt is written in `frozen.json`; a
// resume and the verdict refuse anything else. Each arm is one matrix
// directory of the runner (`openMatrix`), so every rule of an attempt is the
// runner's own.
//
//   <runs root>/<run id>/frozen.json, journal.jsonl, verdict.json, report.md
//   <runs root>/<run id>/arms/<run id>.control/, <run id>.candidate/

import fs from 'node:fs';
import path from 'node:path';
import { findTask, loadCorpus } from '../src/corpus.mjs';
import { validate } from '../src/json-schema.mjs';
import {
  heldoutRefusal,
  enforcementPlan,
} from '../runner/src/capabilities.mjs';
import { diffProjections } from '../runner/src/comparability.mjs';
import {
  canStillRun,
  newHalts,
  openMatrix,
  validateMatrixConfig,
} from '../runner/src/matrix.mjs';
import { recoverStale } from '../runner/src/recovery.mjs';
import {
  CORPUS_ROOT,
  RUNNER_ROOT,
  digestJson,
  isInside,
  nowIso,
  readJson,
  writeFileAtomic,
} from '../runner/src/util.mjs';
import {
  ARMS,
  ATTEMPTS_FILE,
  FROZEN_SCHEMA,
  POLICY,
  armConfig,
  checkoutChanges,
  controlProblems,
  corpusProblems,
  frozenDigest,
  matrixProblems,
  policyDigests,
  readFrozen,
  toolDigest,
} from '../baseline/gates.v2.mjs';
import { taskSetsFrom } from '../baseline/gates.mjs';
import { GATES, gateSeed, seededRandom } from '../baseline/stats.mjs';
import { STOPPED, lockRunner, machineGate, openJournal } from './machine.mjs';

export const CONFIG_SCHEMA = 'pms-agentic-qualification/v2';
const HERE = path.join(CORPUS_ROOT, 'qualification');
export const STOP_FILE = 'STOP';
const HELD = 'the first arm of its pair can still run';

const refuse = (message, details = [], code = 'qualification') =>
  Object.assign(
    new Error(
      [message, ...details.map((d) => `  - ${d}`)].join(
        details.length ? '\n' : '',
      ),
    ),
    { code },
  );

export { armConfig };

/** Every reason not to run a configuration; empty when there is none. */
export function configErrors(config, { home } = {}) {
  const schema = (dir, name) => readJson(path.join(dir, 'schema', name));
  const errors = validate(
    schema(HERE, 'qualification.v2.schema.json'),
    config,
  ).map((e) => `schema: ${e}`);
  if (errors.length > 0) return errors;
  for (const k of ['productBuild', 'adapterFixtures'])
    if (k in config.matrix) errors.push(`matrix.${k}: only an arm has one`);
  if (config.matrix.purpose !== 'qualification')
    errors.push('matrix.purpose must be "qualification"');
  if (errors.length > 0) return errors;
  for (const arm of ARMS) {
    const own = armConfig(config, arm);
    for (const e of [
      ...validate(schema(RUNNER_ROOT, 'run-config.v1.schema.json'), own),
      ...validateMatrixConfig(own, { home }),
    ])
      if (!errors.includes(e)) errors.push(e);
  }
  const loaded = loadCorpus(CORPUS_ROOT);
  for (const t of config.matrix.tasks) {
    const entry = findTask(loaded, t);
    const held = heldoutRefusal({ taskId: t, task: entry?.task });
    if (held != null && !errors.includes(held)) errors.push(held);
    if (held == null && entry == null) errors.push(`unknown task ${t}`);
  }
  errors.push(...controlProblems(config.products.control));
  if (config.matrix.epoch !== POLICY.epoch)
    errors.push(
      `epoch ${config.matrix.epoch}: the policy judges ${POLICY.epoch}`,
    );
  errors.push(...corpusProblems(loaded));
  if (loaded.corpus.corpusVersion !== POLICY.corpus.version)
    errors.push(`corpus ${loaded.corpus.corpusVersion}: not the policy's`);
  if (config.matrix.kind === 'provider-backed') {
    if (config.armFixtures != null)
      errors.push('armFixtures only in adapter-fixture runs');
    if (config.machine.minAvailableMemoryBytes < POLICY.minAvailableMemoryBytes)
      errors.push(
        `machine.minAvailableMemoryBytes is under ${POLICY.minAvailableMemoryBytes}`,
      );
    // Without them a container can take all the CPU, or swap.
    for (const k of ['cpuShares', 'graderMemoryBytes'])
      if (config.matrix.container[k] == null)
        errors.push(`matrix.container.${k} is required`);
    if (config.scope === 'full')
      errors.push(
        ...matrixProblems(config.matrix).map((e) => `scope full: ${e}`),
      );
  }
  return errors;
}

function shuffled(items, seed) {
  const rand = seededRandom(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The pairs of a run, in order, with the arm that runs first (rule
 * `counterbalanced-cells/v1`, POLICY.v2.md section 5). Repetition by
 * repetition, over every task and model in a shuffled order, so that the
 * repetitions of a cell are spread over the run. Each model numbers its tasks
 * in a shuffled order; the control runs first when that number plus the
 * repetition is even. Half of the pairs of each model therefore start with
 * each arm (one more when their count is odd), and a cell alternates.
 */
export function orderPairs({ tasks, models, repetitions, seed }) {
  const rank = new Map();
  for (const m of models)
    shuffled([...tasks].sort(), `${seed}:first:${m}`).forEach((t, i) =>
      rank.set(`${t}\0${m}`, i),
    );
  const cells = [...tasks]
    .sort()
    .flatMap((taskId) =>
      [...models].sort().map((modelKey) => ({ taskId, modelKey })),
    );
  const out = [];
  for (let repetition = 1; repetition <= repetitions; repetition += 1)
    for (const c of shuffled(cells, `${seed}:order:${repetition}`))
      out.push({
        ...c,
        repetition,
        first:
          (rank.get(`${c.taskId}\0${c.modelKey}`) + repetition) % 2 === 0
            ? 'control'
            : 'candidate',
      });
  return out;
}

/** Everything that is fixed before the first attempt (POLICY.v2.md section 4). */
export function freeze({ config, runId, harness, products, inputs }) {
  const loaded = loadCorpus(CORPUS_ROOT);
  const { matrix } = config;
  const runnable = [];
  const unsupported = [];
  for (const t of [...matrix.tasks].sort()) {
    const { task } = findTask(loaded, t);
    const { refusals } = enforcementPlan(
      task,
      loaded.fixtures.get(task.workspace.fixture)?.meta,
    );
    if (refusals.length > 0) unsupported.push({ taskId: t, reasons: refusals });
    else runnable.push(t);
  }
  const models = matrix.models.map((m) => m.key);
  const frozen = {
    schema: FROZEN_SCHEMA,
    runId,
    startedAt: nowIso(),
    policy: policyDigests(),
    // The code that orders and runs the pairs; the runner's is in `harness`.
    toolDigest: toolDigest(),
    qualification: config,
    qualificationDigest: digestJson(config),
    scope: config.scope,
    config: matrix,
    armConfigDigests: Object.fromEntries(
      ARMS.map((a) => [a, digestJson(armConfig(config, a))]),
    ),
    machine: config.machine,
    harness: {
      runnerTreeDigest: harness.runnerTreeDigest,
      harnessDepsLockSha256: harness.harnessDepsLockSha256,
      corpusLockSha256: harness.corpusLockSha256,
      commit: harness.commit,
    },
    products,
    inputs,
    seeds: {
      order: config.seed,
      gates: Object.fromEntries(
        models.map((m) => [
          m,
          Object.fromEntries(
            Object.entries(GATES)
              .filter(
                ([, g]) => g.scale === 'log' && g.design === 'between-runs',
              )
              .map(([gate]) => [gate, gateSeed(m, gate)]),
          ),
        ]),
      ),
    },
    taskSets: taskSetsFrom(loaded, matrix.epoch, runnable),
    unsupported,
    orderRule: POLICY.order,
    pairs: orderPairs({
      tasks: runnable,
      models,
      repetitions: matrix.repetitions,
      seed: config.seed,
    }),
  };
  return { ...frozen, digest: frozenDigest(frozen) };
}

/** What a resume would change; empty when it continues the same run. */
export function resumeProblems(stored, now, loaded) {
  const out = checkoutChanges(stored, loaded);
  const same = (k, message) => {
    if (digestJson(stored[k] ?? null) !== digestJson(now[k] ?? null))
      out.push(`${message} changed after the start of the run`);
  };
  same('qualificationDigest', 'the configuration');
  for (const a of ARMS)
    if (digestJson(stored.products[a]) !== digestJson(now.products[a]))
      out.push(`the ${a} product changed after the start of the run`);
  same('inputs', 'the inputs shared by the arms');
  same('pairs', 'the order of the pairs');
  return out;
}

/** The last record of one repetition of one arm, or null. */
function lastRecord(session, p) {
  return session.state(p.taskId, p.model, p.repetition).records.at(-1) ?? null;
}

/**
 * Runs, or resumes, a qualification.
 *
 * @param {object} input
 * @param {object} input.config see schema/qualification.v2.schema.json
 * @param {string} input.runsRoot
 * @param {string} input.runId
 * @param {Record<string, object>} input.arms what each product passes to
 *   `openMatrix` (identity, grading, executorFor, installFor, ...)
 * @param {Record<string, object>} input.products what is bound of each arm
 * @param {object} input.inputs what both arms share, checked by the caller
 */
export async function runQualification({
  config,
  runsRoot,
  runId,
  stateDir,
  arms,
  products,
  inputs = {},
  sweepLabels = false,
  home,
  read,
  signal = null,
  clock = {
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  },
}) {
  const errors = configErrors(config, { home });
  if (errors.length > 0) throw refuse('the qualification is refused:', errors);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(runId))
    throw refuse(`run id "${runId}" is not [a-z0-9-]+`);
  const problems = controlProblems(products.control);
  if (problems.length > 0)
    throw refuse('the qualification is refused:', problems);
  const provider = config.matrix.kind === 'provider-backed';
  if (provider && isInside(path.resolve(CORPUS_ROOT, '../..'), runsRoot))
    throw refuse('provider-backed run roots must be outside the repository');
  const runDir = path.join(runsRoot, runId);
  const release = lockRunner(path.join(stateDir, 'qualification.lock'));
  try {
    fs.mkdirSync(runDir, { recursive: true });
    const frozenFile = path.join(runDir, 'frozen.json');
    const now = freeze({
      config,
      runId,
      harness: arms.control.identity.harness,
      products,
      inputs,
    });
    const resumed = fs.existsSync(frozenFile);
    const frozen = resumed ? readFrozen(runDir) : now;
    if (resumed) {
      const changes = resumeProblems(frozen, now, loadCorpus(CORPUS_ROOT));
      if (changes.length > 0) throw refuse('resume refused:', changes);
    } else writeFileAtomic(frozenFile, `${JSON.stringify(now, null, 2)}\n`);

    const journal = openJournal(path.join(runDir, 'journal.jsonl'), clock.now);
    const attempts = openJournal(path.join(runDir, ATTEMPTS_FILE), clock.now);
    const stopFile = path.join(runDir, STOP_FILE);
    fs.rmSync(stopFile, { force: true });
    const armsRoot = path.join(runDir, 'arms');
    let stopped = false;
    const stopRequested = () => signal?.aborted || fs.existsSync(stopFile);
    const recovered = recoverStale(armsRoot, {
      stateDir,
      sweepLabels,
      anyDepth: true,
    });
    journal(resumed ? 'resume' : 'start', { pid: process.pid, recovered });

    const gate = machineGate({
      machine: config.machine,
      root: runDir,
      timeWindows: config.matrix.schedule.timeWindows,
      stopRequested,
      journal,
      clock,
      read,
    });
    const halted = newHalts();
    // Set for the pair that runs: its first arm waits for a time window.
    let current = null;
    const sessions = Object.fromEntries(
      ARMS.map((arm) => [
        arm,
        openMatrix({
          ...arms[arm],
          config: armConfig(config, arm),
          runsRoot: armsRoot,
          matrixId: `${runId}.${arm}`,
          stateDir,
          home,
          clock,
          halted,
          recover: false,
          beforeAttempt: async ({ taskId, model, repetition, attempt }) => {
            if (stopped) return STOPPED;
            if (current.held) return HELD;
            const reason = await gate({
              window: !current.started,
              arm,
              taskId,
              modelKey: model.key,
              repetition,
              attempt,
            });
            if (reason != null) {
              stopped = true;
              return reason;
            }
            current.started = true;
            attempts('attempt', {
              arm,
              taskId,
              modelKey: model.key,
              repetition,
              attempt,
            });
            return null;
          },
        }),
      ]),
    );

    const pairOf = (p) => ({
      ...p,
      model: config.matrix.models.find((m) => m.key === p.modelKey),
    });
    const runsAgain = (arm, { taskId, model, repetition }) =>
      canStillRun(
        sessions[arm].state(taskId, model, repetition),
        config.matrix.maxAttempts,
      );
    // What the arms of a pair differ in beside the product, once both left a
    // record. Nothing can repair it: the run is refused, whatever still waits.
    let unequal = null;
    const compare = (p) => {
      const [a, b] = ARMS.map((arm) => lastRecord(sessions[arm], pairOf(p)));
      if (unequal != null || a == null || b == null) return;
      const differ = diffProjections(
        a.comparability.projection,
        b.comparability.projection,
      );
      if (differ.length === 0) return;
      unequal = `the arms differ by more than the product: ${differ.join(', ')}`;
      halted.matrix ??= unequal;
      journal('refused', { ...p, reason: unequal });
    };
    for (const p of frozen.pairs) compare(p);

    for (const { taskId } of frozen.unsupported)
      for (const model of config.matrix.models)
        for (const arm of ARMS) {
          current = { started: true };
          await sessions[arm].run(taskId, model, 1);
        }
    const startedMs = clock.now().getTime();
    const cap = config.matrix.schedule.wallClockCapSeconds;
    for (const p of frozen.pairs) {
      const pair = pairOf(p);
      const order = [p.first, ARMS.find((a) => a !== p.first)];
      // A clean point: no pair is open here.
      if (!stopped && stopRequested()) stopped = true;
      if (!stopped && cap != null && clock.now() - startedMs > cap * 1000)
        stopped = true;
      const before = ARMS.map((a) => lastRecord(sessions[a], pair));
      // A pair whose first arm is done is finished whatever the window says.
      current = { started: before.some((r) => r?.outcome.valid) };
      const run = (arm) =>
        sessions[arm].run(p.taskId, pair.model, p.repetition);
      await run(order[0]);
      // Whatever made the first arm return early, a resume would start it
      // again: the second one waits, or the frozen order is lost.
      current.held = runsAgain(order[0], pair);
      await run(order[1]);
      compare(p);
    }
    // The run is over when nothing can run any more, whatever halted it.
    const pending = frozen.pairs.filter((p) =>
      ARMS.some((a) => runsAgain(a, pairOf(p))),
    ).length;
    const results = Object.fromEntries(
      ARMS.map((a) => [a, sessions[a].finish()]),
    );
    const rateLimited = Object.assign(
      {},
      ...ARMS.map((a) => results[a].rateLimited),
    );
    journal('end', { stopped, halted: halted.matrix, rateLimited, pending });
    return {
      runDir,
      stopped,
      pending,
      unequal,
      halted: {
        matrix: halted.matrix,
        providers: Object.fromEntries(halted.providers),
      },
      rateLimited,
    };
  } finally {
    release();
  }
}
