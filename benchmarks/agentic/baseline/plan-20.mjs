/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// How many pairs the criterion of #20 needs: "context cost falls under the
// AG-00 comparison without a task-success regression". The explanation and
// the plan are in PLAN-20.md; this script gives its numbers. It reads only
// the published gate record of October 2026 (`gates.v1.json`, derived from
// the records of `2026-10-21/`), makes no model call and is deterministic.
//
//   node benchmarks/agentic/baseline/plan-20.mjs [--sims 1000] [--json]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATES, GATE_ALPHA, permutationTest, seededRandom } from './stats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** One-sided 5% normal quantile, for the bound on the loss of success. */
export const Z95 = 1.6448536269514722;
/** Effects the tables state. */
const FALLS = [0.05, 0.1, 0.15, 0.2];
const DROPS = [0.1, 0.2, 0.3];
/** 396 attempts between 12:58:25Z and 17:45:18Z (POLICY.md section 12). */
export const SECONDS_PER_ATTEMPT = 17213 / 396;

const mean = (v) => v.reduce((a, x) => a + x, 0) / v.length;

/** Per model: each task's October successes and log token residuals. */
export function october(
  record = JSON.parse(
    fs.readFileSync(path.join(HERE, 'gates.v1.json'), 'utf8'),
  ),
) {
  return Object.entries(record.models).map(([model, m]) => {
    const failures = {};
    for (const g of [
      'success.application',
      'success.diagnosis',
      'success.report',
    ])
      Object.assign(failures, m.gates[g].values);
    const tokens = m.gates['context.input'].values;
    const residuals = Object.values(tokens).flatMap((v) => {
      const c = mean(v);
      // Unbiased spread: three values around their own mean.
      return v.map((x) => (x - c) * Math.sqrt(v.length / (v.length - 1)));
    });
    return {
      model,
      tasks: Object.keys(tokens).sort(),
      // Success probability of each task, (k + 1/2) / (n + 1): three
      // repetitions never prove that a task always succeeds or never does.
      success: Object.keys(tokens)
        .sort()
        .map((t) => {
          const ok = failures[t].filter((v) => v === 0).length;
          return (ok + 0.5) / (failures[t].length + 1);
        }),
      // The same per family, for the power of the success gates.
      families: Object.fromEntries(
        ['success.application', 'success.diagnosis', 'success.report'].map(
          (g) => [
            g,
            Object.values(m.gates[g].values).map(
              (v) => (v.filter((x) => x === 0).length + 0.5) / (v.length + 1),
            ),
          ],
        ),
      ),
      // Without the 1/2: unbiased variance of one paired difference.
      pairVariance: mean(
        Object.values(failures).map((v) => {
          const q = mean(v);
          return (2 * q * (1 - q) * v.length) / (v.length - 1);
        }),
      ),
      residuals,
      observedSuccess: mean(
        Object.values(failures)
          .flat()
          .map((v) => 1 - v),
      ),
      logSd: Math.sqrt(mean(residuals.map((x) => x * x))),
    };
  });
}

/**
 * "Measured reduction" of docs/architecture/ag-05.1-task-context.md section
 * 5.4: the test of the gate `context.input` read on the opposite tail, on
 * the strata the gate prepares, at the level of the gate.
 */
export function contextReduction({ strata, seed, draws }) {
  const negated = (v) => v.map((x) => -x);
  return permutationTest({
    strata: strata.map((s) => ({
      reference: negated(s.reference),
      candidate: negated(s.candidate),
    })),
    design: GATES['context.input'].design,
    integer: false,
    alpha: GATE_ALPHA,
    draws,
    seed,
  });
}

/** The loss of success that a claim about #20 has to exclude (PLAN-20.md). */
export const MARGIN_20 = 0.1;
/** Fewer pairs than this could not have shown it (80% power, PLAN-20.md). */
export const MIN_PAIRS_20 = 170;

/** One-sided 95% upper bound of the mean paired loss of success. */
export function lossUpperBound(losses) {
  const m = mean(losses);
  const sd = Math.sqrt(
    losses.reduce((a, d) => a + (d - m) ** 2, 0) / (losses.length - 1),
  );
  return m + (Z95 * sd) / Math.sqrt(losses.length);
}

/**
 * The claim "success did not fall by `margin` or more": the one-sided 95%
 * upper bound of the mean paired loss is below the margin.
 */
export const showsNoRegression = (losses, margin) =>
  lossUpperBound(losses) < margin;

/** Paired losses (+1: the control succeeds and the candidate fails). */
function drawLosses(models, repetitions, drop, rand) {
  const out = [];
  for (const m of models) {
    const scale = 1 - drop / mean(m.success);
    for (const p of m.success)
      for (let r = 0; r < repetitions; r += 1)
        out.push((rand() < p ? 1 : 0) - (rand() < p * scale ? 1 : 0));
  }
  return out;
}

/** Closed form: pairs for 80% power of `showsNoRegression`, nothing changed. */
export function pairsForMargin(models, margin, power80 = 0.8416212335729143) {
  const p = models.flatMap((m) => m.success);
  const pairs = (variance) =>
    Math.ceil(((Z95 + power80) ** 2 * variance) / margin ** 2);
  return {
    planned: pairs(mean(p.map((x) => 2 * x * (1 - x)))),
    // With October's own variance, for the sensitivity of the answer.
    observedVariance: pairs(mean(models.map((m) => m.pairVariance))),
  };
}

const share = (sims, f) => {
  let k = 0;
  for (let i = 0; i < sims; i += 1) if (f(i)) k += 1;
  return k / sims;
};

export function plan({ sims = 1000, record } = {}) {
  const models = october(record);
  const REPETITIONS = [1, 2, 3, 4];
  const context = [];
  for (const m of models)
    for (const repetitions of REPETITIONS)
      for (const fall of FALLS) {
        const rand = seededRandom(`plan-20:context:${m.model}:${repetitions}`);
        const draw = () => m.residuals[Math.floor(rand() * m.residuals.length)];
        const n = Math.max(100, Math.round(sims / 5));
        context.push({
          model: m.model,
          repetitions,
          pairs: m.tasks.length * repetitions,
          fall,
          power: share(n, (i) => {
            const side = (shift) =>
              Array.from({ length: repetitions }, () => draw() + shift);
            return contextReduction({
              strata: m.tasks.map(() => ({
                reference: side(0),
                candidate: side(Math.log(1 - fall)),
              })),
              seed: `plan-20:${i}`,
              // 9999 in a decision; enough here for a level of 0.00185.
              draws: 1999,
            }).blocks;
          }),
        });
      }
  const success = [];
  for (const [scope, set] of [
    ...models.map((m) => [m.model, [m]]),
    ['all three models', models],
  ])
    for (const repetitions of REPETITIONS)
      for (const margin of [0.05, 0.1]) {
        const rand = seededRandom(`plan-20:success:${scope}:${repetitions}`);
        const claim = (drop) =>
          share(sims * 4, () =>
            showsNoRegression(drawLosses(set, repetitions, drop, rand), margin),
          );
        success.push({
          scope,
          repetitions,
          pairs: set.reduce((a, m) => a + m.tasks.length * repetitions, 0),
          margin,
          // Nothing changed: how often the claim can be made.
          power: claim(0),
          // Success fell by exactly the margin: how often it is made anyway.
          falseClaim: claim(margin),
        });
      }
  // The gates of the policy: how often a loss of `drop` blocks.
  const gates = [];
  for (const m of models)
    for (const [gate, p] of Object.entries(m.families))
      for (const repetitions of [2, 3, 4])
        for (const drop of DROPS) {
          const rand = seededRandom(`plan-20:${gate}:${m.model}`);
          const scale = Math.max(0, 1 - drop / mean(p));
          const side = (q) =>
            Array.from({ length: repetitions }, () => (rand() < q ? 0 : 1));
          gates.push({
            model: m.model,
            gate,
            repetitions,
            pairs: p.length * repetitions,
            drop,
            power: share(
              Math.round(sims / 4),
              () =>
                permutationTest({
                  strata: p.map((q) => ({
                    reference: side(q),
                    candidate: side(q * scale),
                  })),
                  design: 'between-runs',
                  integer: true,
                  alpha: GATE_ALPHA,
                }).blocks,
            ),
          });
        }
  const cells = models.reduce((a, m) => a + m.tasks.length, 0);
  return {
    source: 'gates.v1.json (records of 2026-10-21)',
    sims,
    models: models.map(({ model, tasks, observedSuccess, logSd }) => ({
      model,
      tasks: tasks.length,
      observedSuccess,
      logTokenSd: logSd,
    })),
    context,
    success,
    gates,
    pairsFor80Percent: [
      ...models.map((m) => [m.model, [m]]),
      ['all three models', models],
    ].map(([scope, set]) => ({
      scope,
      margin5: pairsForMargin(set, 0.05),
      margin10: pairsForMargin(set, 0.1),
    })),
    cost: REPETITIONS.map((repetitions) => ({
      repetitions,
      pairs: cells * repetitions,
      attempts: 2 * cells * repetitions,
      hours: (2 * cells * repetitions * SECONDS_PER_ATTEMPT) / 3600,
    })),
  };
}

const pct = (x) => `${(100 * x).toFixed(1)}%`;

export function render(p) {
  const out = [];
  const table = (head, rows) => {
    out.push(
      `| ${head.join(' | ')} |`,
      `|${head.map(() => ' --- |').join('')}`,
    );
    for (const r of rows) out.push(`| ${r.join(' | ')} |`);
    out.push('');
  };
  table(
    ['Model', 'Tasks', 'October success', 'Spread of log tokens in a task'],
    p.models.map((m) => [
      m.model,
      m.tasks,
      pct(m.observedSuccess),
      m.logTokenSd.toFixed(3),
    ]),
  );
  table(
    [
      'Model',
      'Repetitions',
      'Pairs',
      ...FALLS.map((f) => `Tokens -${100 * f}%`),
    ],
    p.context
      .filter((c) => c.fall === 0.05)
      .map((c) => [
        c.model,
        c.repetitions,
        c.pairs,
        ...p.context
          .filter((x) => x.model === c.model && x.repetitions === c.repetitions)
          .map((x) => pct(x.power)),
      ]),
  );
  table(
    [
      'Success over',
      'Repetitions',
      'Pairs',
      'Shows a loss under 5 points',
      '(false claim)',
      'Under 10 points',
      '(false claim)',
    ],
    p.success
      .filter((s) => s.margin === 0.05)
      .map((s) => [
        s.scope,
        s.repetitions,
        s.pairs,
        ...p.success
          .filter((x) => x.scope === s.scope && x.repetitions === s.repetitions)
          .flatMap((x) => [pct(x.power), pct(x.falseClaim)]),
      ]),
  );
  table(
    [
      'Gate',
      'Model',
      'Repetitions',
      'Pairs',
      ...DROPS.map((d) => `Blocks at -${100 * d} points`),
    ],
    p.gates
      .filter((g) => g.drop === DROPS[0])
      .map((g) => [
        g.gate,
        g.model,
        g.repetitions,
        g.pairs,
        ...p.gates
          .filter(
            (x) =>
              x.gate === g.gate &&
              x.model === g.model &&
              x.repetitions === g.repetitions,
          )
          .map((x) => pct(x.power)),
      ]),
  );
  table(
    ['Success over', 'Pairs for 5 points', 'Pairs for 10 points'],
    p.pairsFor80Percent.map((x) => [
      x.scope,
      ...[x.margin5, x.margin10].map(
        (v) => `${v.planned} (${v.observedVariance})`,
      ),
    ]),
  );
  table(
    ['Repetitions', 'Pairs', 'Attempts', 'Hours at the October rate'],
    p.cost.map((c) => [c.repetitions, c.pairs, c.attempts, c.hours.toFixed(1)]),
  );
  return out.join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--sims');
  const p = plan(at < 0 ? {} : { sims: Number(process.argv[at + 1]) });
  process.stdout.write(
    process.argv.includes('--json')
      ? `${JSON.stringify(p, null, 2)}\n`
      : render(p),
  );
}
