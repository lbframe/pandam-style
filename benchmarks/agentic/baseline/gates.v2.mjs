/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The gates of POLICY.v2.md. The reference of every gate is the Alpha 1
// control that ran in the same qualification, interleaved with the
// candidate. The readings, the task sets, the reference accounting and the
// decisions are those of version 1 (`gates.mjs`, `stats.mjs`), which stay as
// they are; only the source of the reference values and of the latency cuts
// changes.
//
// `checkQualification(runDir)` reads a run directory of
// `qualification/bin/qualify.mjs` and either refuses it, naming why, or
// decides every gate. It makes no model call and writes nothing.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCorpus } from '../src/corpus.mjs';
import { diffProjections } from '../runner/src/comparability.mjs';
import { isQuotaRefusal } from '../runner/src/contested.mjs';
import {
  GATE_TASK_SET,
  GatesRefusal,
  MIN_BLOCKING_TASKS,
  readMatrix,
  referenceAccounting,
  repetitionValue,
  serialize,
  taskSetsFrom,
} from './gates.mjs';
import {
  MARGIN_20,
  MIN_PAIRS_20,
  contextReduction,
  lossUpperBound,
} from './plan-20.mjs';
import {
  GATES,
  OUTCOMES,
  decideGate,
  gateSeed,
  latencyCuts,
  orient,
  referenceEvidence,
} from './stats.mjs';

export const VERDICT_SCHEMA = 'pms-agentic-qualification-verdict/v2';
export const FROZEN_SCHEMA = 'pms-agentic-qualification-frozen/v2';
export const ARMS = ['control', 'candidate'];
/** The matrix directory of one arm of a run. */
export const armDir = (runDir, runId, arm) =>
  path.join(runDir, 'arms', `${runId}.${arm}`);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const digestOf = (value) => sha256(serialize(value));

export const POLICY = JSON.parse(
  fs.readFileSync(path.join(HERE, 'policy.v2.json'), 'utf8'),
);

/** Every file that decides: frozen at the start of a run, checked after. */
export const POLICY_FILES = [
  'POLICY.v2.md',
  'policy.v2.json',
  'gates.v2.mjs',
  'gates.mjs',
  'stats.mjs',
  'plan-20.mjs',
];
export function policyDigests() {
  return Object.fromEntries(
    POLICY_FILES.map((f) => [f, sha256(fs.readFileSync(path.join(HERE, f)))]),
  );
}

const pairId = (p) => `${p.taskId}/${p.modelKey} rep ${p.repetition}`;
const refuse = (message, details) => {
  throw new GatesRefusal(message, details);
};

/** Digest of a frozen record: everything in it but the digest itself. */
export const frozenDigest = ({ digest: _digest, ...frozen }) =>
  digestOf(frozen);

/** The frozen record of a run, or a refusal if it is not what was frozen. */
export function readFrozen(runDir) {
  const file = path.join(runDir, 'frozen.json');
  if (!fs.existsSync(file)) refuse(`not a qualification run: no ${file}`);
  const frozen = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (frozen.schema !== FROZEN_SCHEMA) refuse(`schema ${frozen.schema}`);
  if (frozenDigest(frozen) !== frozen.digest)
    refuse('frozen.json changed after the start of the run');
  return frozen;
}

/** The policy files that differ from the ones the run was started with. */
export function policyChanges(frozen) {
  const now = policyDigests();
  return [...new Set([...Object.keys(now), ...Object.keys(frozen.policy)])]
    .filter((f) => now[f] !== frozen.policy[f])
    .map((f) => `${f} changed after the start of the run`);
}

// ------------------------------------------------------------------ latency

const middle = (values) => {
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
};

/**
 * The latency cut of each pair, from the control alone and never from that
 * pair (POLICY.v2.md section 4, `cross-fitted-control/v1`). For the pair r of
 * task t: the median of the other clean control repetitions of t, plus the
 * version 1 cut (`latencyCuts`) of the clean control values of the other
 * tasks. Both values of the pair meet the same cut, and neither of them took
 * part in it: they stay exchangeable under "no change".
 *
 * @param {Record<string, object[]>} control task id -> its repetitions
 *   (`{ clean, value }`, value = log seconds)
 * @returns {Record<string, ({p50: number, p95: number}|null)[]>} null when the
 *   control leaves nothing to compute the cut from
 */
export function crossFittedCuts(control) {
  const out = {};
  for (const [task, reps] of Object.entries(control)) {
    const { [task]: _own, ...others } = control;
    const enough = Object.values(others).some((v) => v.some((x) => x.clean));
    const cuts = enough ? latencyCuts(others).cuts : null;
    out[task] = reps.map((_, i) => {
      const rest = reps.filter((x, j) => j !== i && x.clean);
      if (cuts == null || rest.length === 0) return null;
      const m = middle(rest.map((x) => x.value));
      return { p50: m + cuts.p50, p95: m + cuts.p95 };
    });
  }
  return out;
}

const minus = (rep, cut) =>
  rep.clean ? { clean: true, value: rep.value - cut } : rep;

// ------------------------------------------------------------------ binding

/** The records of an arm belong to the arm that was frozen. */
function armProblems(frozen, name, m) {
  const problems = [];
  const product = frozen.products[name];
  const { config } = frozen;
  if (m.matrix.matrixId !== `${frozen.runId}.${name}`)
    problems.push(`${name}: matrix ${m.matrix.matrixId}`);
  if (m.matrix.identity?.configDigest !== frozen.armConfigDigests[name])
    problems.push(`${name}: its configuration is not the frozen one`);
  for (const k of ['kind', 'epoch', 'repetitions', 'tasks', 'models'])
    if (digestOf(m.matrix[k] ?? null) !== digestOf(config[k] ?? null))
      problems.push(`${name}: matrix.json ${k} is not the frozen one`);
  for (const r of m.records) {
    const at = `${name} ${r.cell.taskId}/${r.cell.modelKey} rep ${r.repetition}`;
    if (r.productBuild.digest !== product.digest)
      problems.push(`${at}: product build ${r.productBuild.digest}`);
    if (r.productBuild.sourceCommit !== product.sourceCommit)
      problems.push(`${at}: source commit ${r.productBuild.sourceCommit}`);
    if (
      product.trustedTree != null &&
      (r.trustedTree.digest !== product.trustedTree.digest ||
        r.trustedTree.pandamstyleDigest !==
          product.trustedTree.pandamstyleDigest)
    )
      problems.push(`${at}: trusted grading tree`);
    if (r.harness.runnerTreeDigest !== frozen.harness.runnerTreeDigest)
      problems.push(`${at}: runner tree`);
  }
  return problems;
}

/** Why a product is not the control the policy names; empty when it is. */
export function controlProblems(product) {
  const out = [];
  const want = POLICY.control;
  if (product.manifestSha256 !== want.manifestSha256)
    out.push(
      `the control is not Alpha 1: manifest ${product.manifestSha256}, not ${want.manifestSha256}`,
    );
  if (product.sourceCommit !== want.sourceCommit)
    out.push(
      `the control is not Alpha 1: commit ${product.sourceCommit}, not ${want.sourceCommit}`,
    );
  if (
    product.trustedTree != null &&
    product.trustedTree.pandamstyleDigest !== want.pandamstyleDigest
  )
    out.push(
      `the control is not Alpha 1: installed packages ${product.trustedTree.pandamstyleDigest}, not ${want.pandamstyleDigest}`,
    );
  return out;
}

const startOf = (record) => record.timestamps?.prepare?.startedAt ?? null;
const agentStart = (record) => record.timestamps?.agent?.startedAt ?? null;
const agentEnd = (record) => record.timestamps?.agent?.endedAt ?? null;

/**
 * The pairs of a run: each needs a repetition of both arms that ran, with
 * equal comparability keys, in the frozen order.
 */
function checkPairs(frozen, arms) {
  const missing = [];
  const different = [];
  const order = [];
  const gaps = [];
  for (const p of frozen.pairs) {
    const reps = Object.fromEntries(
      ARMS.map((a) => [
        a,
        arms[a].cells
          .get(`${p.taskId}\0${p.modelKey}`)
          ?.reps.find((r) => r.repetition === p.repetition),
      ]),
    );
    // A quota refusal is not a run (POLICY.v2.md section 5).
    const absent = ARMS.filter(
      (a) => reps[a]?.final == null || isQuotaRefusal(reps[a].final),
    );
    if (absent.length > 0) {
      missing.push(`${pairId(p)}: no ${absent.join(' and no ')}`);
      continue;
    }
    const [first, second] = [p.first, ARMS.find((a) => a !== p.first)].map(
      (a) => reps[a].final,
    );
    const d = diffProjections(
      reps.control.final.comparability.projection,
      reps.candidate.final.comparability.projection,
    );
    if (d.length > 0) different.push(`${pairId(p)}: ${d.join(', ')}`);
    if (!(startOf(first) <= startOf(second)))
      order.push(`${pairId(p)}: ${p.first} did not run first`);
    gaps.push({
      ...p,
      seconds:
        (Date.parse(agentStart(second)) - Date.parse(agentEnd(first))) / 1000,
    });
  }
  if (different.length > 0)
    refuse('the arms differ by more than the product', different);
  if (missing.length > 0)
    refuse(
      `${missing.length} pairs lack an arm: resume the run`,
      missing.slice(0, 20),
    );
  if (order.length > 0) refuse('the frozen order was not followed', order);
  return gaps;
}

// ------------------------------------------------------------------ verdict

const forStats = (v) =>
  v.clean ? { clean: true, value: v.value } : { clean: false };

function countReasons(values) {
  const counts = {};
  for (const v of values)
    for (const r of v.reasons) counts[r] = (counts[r] ?? 0) + 1;
  return counts;
}

/** Point estimate of one side: reported, never deciding. */
function estimate(gate, values) {
  const v = values.filter((x) => x.clean).map((x) => x.value);
  if (v.length === 0) return { clean: 0 };
  const mean = v.reduce((a, x) => a + x, 0) / v.length;
  if (GATES[gate].scale === 'log')
    return { clean: v.length, geometricMean: Math.exp(mean) };
  return GATES[gate].scale === 'binary'
    ? { clean: v.length, fraction: 1 - mean }
    : { clean: v.length, mean };
}

/** The October values of the same tasks, when it ran them all. */
function octoberEstimate(october, modelKey, gate, tasks) {
  const values = october.models[modelKey]?.gates[gate]?.values;
  if (values == null || tasks.some((t) => values[t] == null)) return null;
  return estimate(
    gate,
    tasks.flatMap((t) => values[t].map((value) => ({ clean: true, value }))),
  );
}

function decide({ gate, modelKey, tasks, values }) {
  const spec = GATES[gate];
  const reps = (arm, t) => values[arm].get(t).map(forStats);
  const reference = referenceAccounting(
    tasks,
    tasks.map((t) => reps('control', t)),
  );
  const insufficient = (reason) => ({
    outcome: 'insufficient-reference',
    reason,
    pValue: null,
    reference,
  });
  if (reference.status !== 'sufficient')
    return insufficient(
      `the control lacks the minimum clean evidence${reference.insufficientTasks.length > 0 ? `: ${reference.insufficientTasks.join(', ')}` : ''}`,
    );
  let units = tasks.map((t) => ({
    reference: reps('control', t),
    candidate: reps('candidate', t),
  }));
  if (spec.design === 'paired') {
    const cuts = crossFittedCuts(
      Object.fromEntries(tasks.map((t) => [t, reps('control', t)])),
    );
    units = [];
    for (const t of tasks)
      for (const [i, k] of reps('control', t).entries()) {
        const cut = cuts[t][i]?.[spec.cut];
        if (cut == null && k.clean)
          return insufficient(
            'the control leaves no other repetition or task to compute a latency cut from',
          );
        units.push({
          reference: [minus(k, cut)],
          candidate: [minus(reps('candidate', t)[i], cut)],
        });
      }
  }
  // The cuts are inside the values: what is left is their sign.
  const d = decideGate({
    gate,
    model: modelKey,
    units,
    cuts: { p50: 0, p95: 0 },
  });
  return {
    outcome: d.outcome,
    pValue: d.pValue,
    method: d.method,
    observed: d.observed ?? null,
    alpha: d.alpha,
    reference,
  };
}

/**
 * What #20 asks, beside the gates (PLAN-20.md): was a reduction of the context
 * measured, by the rule of ag-05.1-task-context.md section 5.4, and is a loss
 * of success of the stated margin excluded? No gate reads it.
 */
function issue20(models, valuesOf) {
  const context = {};
  const losses = [];
  for (const [modelKey, sets] of Object.entries(models)) {
    const v = valuesOf(modelKey, 'context.input', sets.all);
    const { sufficient, usable } = referenceEvidence(
      sets.all.map((t) => ({ reference: v.control.get(t) })),
      'between-runs',
    );
    // Every candidate repetition is kept, an unclean one at the worst bound.
    const test = sufficient
      ? contextReduction({
          strata: usable.map((i) => ({
            reference: v.control
              .get(sets.all[i])
              .filter((x) => x.clean)
              .map((x) => orient(x, 'reference', 'log')),
            candidate: v.candidate
              .get(sets.all[i])
              .map((x) => orient(x, 'candidate', 'log')),
          })),
          seed: gateSeed(modelKey, 'context.input'),
        })
      : null;
    context[modelKey] = {
      reduction: test?.blocks ?? false,
      pValue: test?.pValue ?? null,
    };
    for (const family of ['application', 'diagnosis', 'report']) {
      const s = valuesOf(modelKey, `success.${family}`, sets[family]);
      for (const t of sets[family])
        s.control.get(t).forEach((k, i) => {
          if (!k.clean) return;
          const c = s.candidate.get(t)[i];
          losses.push((c.clean ? c.value : 1) - k.value);
        });
    }
  }
  const upper95 = losses.length > 1 ? lossUpperBound(losses) : null;
  return {
    contextReduction: context,
    success: {
      pairs: losses.length,
      meanLoss: losses.length
        ? losses.reduce((a, d) => a + d, 0) / losses.length
        : null,
      upper95,
      margin: MARGIN_20,
      minPairs: MIN_PAIRS_20,
      // A sample that could not have shown it claims nothing.
      lossUnderMargin: losses.length >= MIN_PAIRS_20 && upper95 < MARGIN_20,
    },
  };
}

/** Whether a configuration is the matrix the policy freezes. */
export function matrixProblems(config) {
  const out = [];
  const want = POLICY.matrix;
  for (const k of [
    'tasks',
    'models',
    'repetitions',
    'maxAttempts',
    'budgets',
    'network',
  ])
    if (digestOf(config[k] ?? null) !== digestOf(want[k]))
      out.push(`${k} is not the policy's`);
  for (const [k, v] of Object.entries(want.container))
    if (config.container?.[k] !== v)
      out.push(`container.${k} is not the policy's`);
  if (config.epoch !== POLICY.epoch) out.push(`epoch ${config.epoch}`);
  return out;
}

/** Decides every gate of a finished run, or refuses it (`GatesRefusal`). */
export function checkQualification(runDir) {
  const frozen = readFrozen(runDir);
  const changes = policyChanges(frozen);
  if (changes.length > 0) refuse('the policy changed', changes);
  const loaded = loadCorpus(path.resolve(HERE, '..'));
  const arms = Object.fromEntries(
    ARMS.map((a) => [a, readMatrix(armDir(runDir, frozen.runId, a))]),
  );
  const problems = [
    ...controlProblems(frozen.products.control),
    ...ARMS.flatMap((a) => armProblems(frozen, a, arms[a])),
  ];
  if (problems.length > 0)
    refuse('the run is not the one that was frozen', [...new Set(problems)]);
  const gaps = checkPairs(frozen, arms);

  const { config } = frozen;
  const R = config.repetitions;
  const october = JSON.parse(
    fs.readFileSync(path.join(HERE, POLICY.october.gates), 'utf8'),
  );
  const cache = new Map();
  const valuesOf = (modelKey, gate, tasks) => {
    const out = {};
    for (const a of ARMS) {
      out[a] = new Map();
      for (const t of tasks) {
        const k = `${a}\0${modelKey}\0${gate}\0${t}`;
        if (!cache.has(k))
          cache.set(
            k,
            arms[a].cells
              .get(`${t}\0${modelKey}`)
              .reps.slice(0, R)
              .map((rep) => repetitionValue(rep, gate)),
          );
        out[a].set(t, cache.get(k));
      }
    }
    return out;
  };
  const models = {};
  const gates = [];
  const reviewItems = [];
  for (const { key: modelKey } of config.models) {
    const runnable = [
      ...new Set(
        frozen.pairs
          .filter((p) => p.modelKey === modelKey)
          .map((p) => p.taskId),
      ),
    ].sort();
    const sets = taskSetsFrom(loaded, config.epoch, runnable);
    models[modelKey] = sets;
    for (const gate of Object.keys(GATES)) {
      const tasks = sets[GATE_TASK_SET[gate]];
      const values = valuesOf(modelKey, gate, tasks);
      const flat = (a) => [...values[a].values()].flat();
      gates.push({
        modelKey,
        gate,
        // POLICY.md section 5.5, unchanged.
        blocking: tasks.length >= MIN_BLOCKING_TASKS,
        tasks: tasks.length,
        ...(tasks.length === 0
          ? {
              outcome: 'insufficient-reference',
              reason: 'empty task set',
              pValue: null,
              reference: null,
            }
          : decide({ gate, modelKey, tasks, values })),
        estimates: {
          control: estimate(gate, flat('control')),
          candidate: estimate(gate, flat('candidate')),
          // Information only (POLICY.v2.md section 3).
          october: octoberEstimate(october, modelKey, gate, tasks),
        },
        unclean: {
          control: countReasons(flat('control')),
          candidate: countReasons(flat('candidate')),
        },
      });
      // POLICY.md section 4: a critical cell that falls to zero is reviewed.
      if (gate === 'success.critical')
        for (const t of tasks)
          if (
            values.control.get(t).every((v) => v.clean && v.value === 0) &&
            values.candidate.get(t).every((v) => !v.clean || v.value !== 0)
          )
            reviewItems.push({
              modelKey,
              taskId: t,
              item: `critical cell ${R}/${R} for the control, 0/${R} for the candidate (mandatory review, not blocking)`,
            });
    }
  }

  const blocking = gates.filter((g) => g.blocking);
  const worst = blocking.reduce(
    (w, g) =>
      OUTCOMES.indexOf(g.outcome) > OUTCOMES.indexOf(w) ? g.outcome : w,
    'pass',
  );
  const synthetic = config.kind !== 'provider-backed';
  const outside = synthetic ? [] : matrixProblems(config);
  let verdict = worst;
  let verdictReason =
    worst === 'pass'
      ? 'every blocking gate passes'
      : `${blocking.filter((g) => g.outcome !== 'pass').length} blocking gates do not pass`;
  if (blocking.length === 0) {
    verdict = 'insufficient-reference';
    verdictReason = 'no blocking gate';
  }
  // A smaller matrix is worth reading and never qualifies a candidate.
  if (outside.length > 0) {
    verdict = 'not-a-qualification';
    verdictReason = outside.join('; ');
  }
  return {
    schema: VERDICT_SCHEMA,
    synthetic,
    runId: frozen.runId,
    frozenDigest: frozen.digest,
    products: frozen.products,
    pairs: {
      planned: frozen.pairs.length,
      firstArm: Object.fromEntries(
        ARMS.map((a) => [a, frozen.pairs.filter((p) => p.first === a).length]),
      ),
      // Arms separated by a stop, a quota or a wait: listed, not excluded.
      apart: gaps
        .filter((g) => g.seconds > 15 * 60)
        .map((g) => ({ ...g, seconds: Math.round(g.seconds) })),
    },
    inputs: Object.fromEntries(ARMS.map((a) => [a, arms[a].inputs])),
    gates,
    reviewItems,
    issue20: issue20(models, valuesOf),
    verdict,
    verdictReason,
  };
}
