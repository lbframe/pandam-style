/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// What POLICY.v2.md changes for the false blocks and the power, by
// simulation: no model call, deterministic. Two changes matter.
//
// - The latency cuts come from the control of the same run. Three formulas
//   are compared: the cuts of an earlier baseline (version 1), the cuts of
//   the control itself (`own`, the obvious reading, not used) and the
//   cross-fitted ones of version 2.
// - The other gates compare with the control of the same run instead of
//   October: a change on the provider's side then meets both arms.
//
//   node benchmarks/agentic/baseline/simulate.v2.mjs [--sims 3000]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crossFittedCuts } from './gates.v2.mjs';
import { october } from './plan-20.mjs';
import { lowerBound, upperBound } from './simulate.mjs';
import {
  GATE_ALPHA,
  decideGate,
  latencyCuts,
  normalizeLatency,
  seededRandom,
} from './stats.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPETITIONS = 3;
const rep = (value) => ({ clean: true, value });
const normal = (rand) =>
  Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const GATE = { p50: 'latency.p50', p95: 'latency.p95' };

/** October's log seconds around the mean of their task, every model. */
function latencyResiduals() {
  const record = JSON.parse(
    fs.readFileSync(path.join(HERE, 'gates.v1.json'), 'utf8'),
  );
  return Object.values(record.models).flatMap((m) =>
    Object.values(m.gates['latency.p50'].values).flatMap((v) => {
      const mean = v.reduce((a, x) => a + x, 0) / v.length;
      return v.map((x) => (x - mean) * Math.sqrt(v.length / (v.length - 1)));
    }),
  );
}

/** One run of 44 tasks: blocks of each formula at each quantile. */
function latencyRun({ rand, residuals, slower, load }) {
  const draw = () => residuals[Math.floor(rand() * residuals.length)];
  const tasks = Array.from({ length: 44 }, (_, t) => `t${t}`);
  const each = (f) =>
    Object.fromEntries(
      tasks.map((t) => [t, Array.from({ length: REPETITIONS }, f)]),
    );
  // The load of the machine is shared by a pair, not by the baseline.
  const shared = each(() => load * normal(rand));
  const side = (shift) =>
    Object.fromEntries(
      tasks.map((t) => [t, shared[t].map((l) => rep(l + draw() + shift))]),
    );
  const control = side(0);
  const candidate = side(Math.log(slower));
  const baseline = each(() => rep(load * normal(rand) + draw()));
  const pairs = (norm) =>
    tasks.flatMap((t) =>
      control[t].map((k, i) => ({
        reference: [norm(k, t, i)],
        candidate: [norm(candidate[t][i], t, i)],
      })),
    );
  const fixed = (values, q) => {
    const { medians, cuts } = latencyCuts(values);
    return {
      units: pairs((x, t) => normalizeLatency(x, t, medians)),
      cuts,
      q,
    };
  };
  const cross = crossFittedCuts(control);
  const out = {};
  for (const q of ['p50', 'p95']) {
    const formulas = {
      version1: fixed(baseline, q),
      own: fixed(control, q),
      version2: {
        units: pairs((x, t, i) => rep(x.value - cross[t][i][q])),
        cuts: { p50: 0, p95: 0 },
      },
    };
    for (const [name, { units, cuts }] of Object.entries(formulas))
      out[`${name}.${q}`] = decideGate({
        gate: GATE[q],
        model: 'simulated',
        units,
        cuts,
      }).pValue;
  }
  return out;
}

const rate = (count, runs, level) => ({
  count,
  runs,
  rate: count / runs,
  lower95: lowerBound(count, runs),
  upper95: upperBound(count, runs),
  level,
});

export function simulateLatency({ sims = 3000 } = {}) {
  const residuals = latencyResiduals();
  const rows = [];
  for (const load of [0, 0.3])
    for (const slower of [1, 1.2, 1.4]) {
      const runs = slower === 1 ? sims : Math.ceil(sims / 5);
      const rand = seededRandom(`simulate-v2:latency:${load}:${slower}`);
      const counts = {};
      for (let i = 0; i < runs; i += 1)
        for (const [k, p] of Object.entries(
          latencyRun({ rand, residuals, slower, load }),
        )) {
          counts[k] ??= [0, 0];
          if (p <= GATE_ALPHA) counts[k][0] += 1;
          if (p <= 0.05) counts[k][1] += 1;
        }
      for (const [k, [blocks, nominal]] of Object.entries(counts)) {
        const [formula, quantile] = k.split('.');
        rows.push({
          formula,
          quantile,
          load,
          slower,
          blocks: rate(blocks, runs, GATE_ALPHA),
          at5: rate(nominal, runs, 0.05),
        });
      }
    }
  return rows;
}

/** An unchanged candidate after the provider changed its models. */
export function simulateDrift({ sims = 3000 } = {}) {
  const rows = [];
  for (const m of october())
    for (const d of [
      { gate: 'context.input', drift: 0.1 },
      { gate: 'success.application', drift: 0.15 },
    ]) {
      const tokens = d.gate === 'context.input';
      const runs = Math.ceil(sims / (tokens ? 8 : 2));
      const rand = seededRandom(`simulate-v2:drift:${m.model}:${d.gate}`);
      const p = m.families['success.application'];
      const mean = p.reduce((a, x) => a + x, 0) / p.length;
      const draw = (task, now) =>
        tokens
          ? m.residuals[Math.floor(rand() * m.residuals.length)] +
            (now ? Math.log(1 + d.drift) : 0)
          : rand() < p[task] * (now ? 1 - d.drift / mean : 1)
            ? 0
            : 1;
      const n = tokens ? m.tasks.length : p.length;
      const count = { version1: 0, version2: 0 };
      for (let i = 0; i < runs; i += 1) {
        const side = (now) =>
          Array.from({ length: n }, (_, t) =>
            Array.from({ length: REPETITIONS }, () => rep(draw(t, now))),
          );
        const candidate = side(true);
        for (const [name, reference] of [
          ['version1', side(false)],
          ['version2', side(true)],
        ])
          if (
            decideGate({
              gate: d.gate,
              model: `simulated-${i}`,
              units: candidate.map((c, t) => ({
                reference: reference[t],
                candidate: c,
              })),
              ...(tokens ? { draws: 1999 } : {}),
            }).blocks
          )
            count[name] += 1;
      }
      for (const [formula, c] of Object.entries(count))
        rows.push({
          formula,
          model: m.model,
          ...d,
          blocks: rate(c, runs, GATE_ALPHA),
        });
    }
  return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--sims');
  const options = at < 0 ? {} : { sims: Number(process.argv[at + 1]) };
  const cell = (r) =>
    `${r.count}/${r.runs} (${r.rate.toFixed(4)}; ${r.lower95.toFixed(4)} to ${r.upper95.toFixed(4)})`;
  const print = (head, rows) =>
    process.stdout.write(
      `${[head, head.map(() => '---'), ...rows]
        .map((r) => `| ${r.join(' | ')} |`)
        .join('\n')}\n\n`,
    );
  print(
    [
      'Cuts from',
      'Gate',
      'Load',
      'Candidate',
      'Blocks at 0.00185 (rate; 95% bounds)',
      'At 0.05',
    ],
    simulateLatency(options).map((r) => [
      r.formula,
      GATE[r.quantile],
      r.load,
      r.slower === 1 ? 'unchanged' : `x${r.slower}`,
      cell(r.blocks),
      r.at5.rate.toFixed(4),
    ]),
  );
  print(
    ['Reference', 'Model', 'Gate', 'Drift', 'Blocks of an unchanged candidate'],
    simulateDrift(options).map((r) => [
      r.formula,
      r.model,
      r.gate,
      r.gate === 'context.input'
        ? `tokens +${100 * r.drift}%`
        : `success -${100 * r.drift} points`,
      cell(r.blocks),
    ]),
  );
}
