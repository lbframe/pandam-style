/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Report of the `perf-gate` workflow (.github/workflows/perf-gate.yml).
//
//   node tools/baselines/ci/perf-gate-report.mjs
//
// It reads the dispatch request from the environment (WORKLOADS, MODES,
// WARMUP, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT) and the job's results from
// $PERF_ROOT/results, writes report.md there, prints it, and exits 1 unless
// the request was measured completely and nothing fails.
//
// What must be present comes from the request and from the committed plan of
// this checkout, never from what the job happens to have produced:
//
//   - the blocks: one per requested workload and mode, in the planned order,
//     plus the warm-up when requested, each in the ledger once with exit 0;
//   - per block: raw.json of the committed plan with exactly the expected
//     workloads, epochs and sample cells, every sample successful;
//   - per measured block: 1-minute load readings covering the whole block
//     (loadavg.tsv, written by the workflow's sampler), the block snapshots
//     and the readings around each sample, none above the limit;
//   - per requested gate side: a report of `budgets.mjs gate` on exactly that
//     side's blocks, with no problem, no refusal, no failing cell, and every
//     cell of the requested workloads evaluated.
//
// An `inconclusive` cell is listed and stays green when its reason is
// statistical. The warm-up's load is shown and not judged.

import fs from 'node:fs';
import path from 'node:path';
import { BENCH, fileSha256, readJson } from '../lib.mjs';

const RAW_KIND = 'pandamstyle-ce003-raw-results';
const GATE_KIND = 'pandamstyle-ce003-gate';
const LOAD_LIMIT = 2;
// The sampler writes every two seconds. A longer silence, or readings that
// do not reach both ends of the block, leave part of the block unobserved.
const LOAD_MAX_GAP_SECONDS = 15;
// Dispatch mode -> ledger mode and interleaved epochs, in measure.mjs order.
const MODES = {
  ab: { block: 'ab', epochs: ['baseline', 'candidate'] },
  gate: { block: 'gate-candidate', epochs: ['alpha1', 'candidate'] },
  'gate-baseline': { block: 'gate-baseline', epochs: ['alpha1', 'baseline'] },
};
const GATE_SIDES = { gate: 'candidate', 'gate-baseline': 'baseline' };
// The `inconclusive` reasons of budgets.mjs that are a statistical outcome of
// complete measurements. Any other reason means the cell was not judged.
const STATISTICAL_REASONS = new Set([
  'fewer pairs than the minimum',
  'alpha1 control spread exceeds the noise ceiling',
  'interval straddles the limit',
]);

const root = path.join(process.env.PERF_ROOT ?? '', 'results');
const text = (file) => {
  try {
    return fs.readFileSync(path.join(root, file), 'utf8').trim();
  } catch {
    return null;
  }
};
const json = (file) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  } catch {
    return null;
  }
};
const num = (value, digits = 4) =>
  typeof value === 'number' && Number.isFinite(value)
    ? value.toFixed(digits)
    : 'n/a';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const list = (value) => (Array.isArray(value) ? value : []);
const some = (items, limit = 3) =>
  items.length <= limit
    ? items.join('; ')
    : `${items.slice(0, limit).join('; ')}; and ${items.length - limit} more`;

// ------------------------------------------------------------------ request

// The dispatch request, checked again here: the report must not depend on an
// earlier step having refused it.
function readRequest(record) {
  const errors = [];
  const split = (name) => (process.env[name] ?? '').split(',');
  const workloads = split('WORKLOADS');
  const modes = split('MODES');
  const planned = Object.keys(record.plans.final.repetitions);
  for (const [name, items, known] of [
    ['WORKLOADS', workloads, planned],
    ['MODES', modes, Object.keys(MODES)],
  ]) {
    if (new Set(items).size !== items.length)
      errors.push(`${name} repeats an item`);
    for (const item of items)
      if (!known.includes(item))
        errors.push(`${name}: ${item || '<empty>'} is not one of ${known}`);
  }
  if (!['true', 'false'].includes(process.env.WARMUP))
    errors.push('WARMUP must be true or false');
  for (const name of ['PERF_ROOT', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT'])
    if (!process.env[name]) errors.push(`${name} is not set`);
  return {
    errors,
    workloads,
    modes,
    warmup: process.env.WARMUP === 'true',
    run: `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`,
  };
}

// The blocks the Measure step must have run for this request, in its order:
// the warm-up first, then per workload every mode, rotated by workload.
function expectedBlocks({ workloads, modes, warmup, run }) {
  const block = (mode, plan, ids, epochs) => ({
    mode,
    plan,
    workloads: ids,
    epochs,
    ledgerWorkloads: ids.join(','),
    label: `pg-${run}-${mode}-${ids.join('+')}`,
  });
  const blocks = [];
  if (warmup) {
    const epochs = ['candidate'];
    if (modes.includes('ab') || modes.includes('gate-baseline'))
      epochs.unshift('baseline');
    if (modes.includes('gate') || modes.includes('gate-baseline'))
      epochs.unshift('alpha1');
    blocks.push(block('warmup', 'pilot', workloads, epochs));
  }
  workloads.forEach((workload, i) =>
    modes.forEach((_, j) => {
      const mode = MODES[modes[(i + j) % modes.length]];
      blocks.push(block(mode.block, 'final', [workload], mode.epochs));
    }),
  );
  return blocks;
}

// ------------------------------------------------------------------- ledger

function readLedger() {
  const errors = [];
  const content = text('blocks.tsv');
  if (content == null) return { errors: ['blocks.tsv is missing'], rows: [] };
  const rows = [];
  for (const line of content.split('\n').filter(Boolean)) {
    const fields = line.split('\t');
    if (fields.length !== 4 || !/^\d+$/.test(fields[3]))
      errors.push(`unreadable ledger line: ${line}`);
    else {
      const [mode, workloads, label, exit] = fields;
      rows.push({ mode, workloads, label, exit: Number(exit) });
    }
  }
  return { errors, rows };
}

// Each expected block is in the ledger once, as requested, and nothing else.
function reconcileLedger(expected, ledger) {
  const errors = [...ledger.errors];
  for (const block of expected) {
    const rows = ledger.rows.filter((row) => row.label === block.label);
    if (rows.length === 0) errors.push(`block ${block.label} did not run`);
    else if (rows.length > 1)
      errors.push(`block ${block.label} is in the ledger ${rows.length} times`);
    else if (
      rows[0].mode !== block.mode ||
      rows[0].workloads !== block.ledgerWorkloads
    )
      errors.push(
        `block ${block.label} ran as ${rows[0].mode} of ${rows[0].workloads}`,
      );
    else if (rows[0].exit !== 0)
      errors.push(`block ${block.label} exited ${rows[0].exit}`);
  }
  const labels = expected.map((block) => block.label);
  for (const row of ledger.rows)
    if (!labels.includes(row.label))
      errors.push(`block ${row.label} was not requested`);
  if (
    errors.length === 0 &&
    !same(
      ledger.rows.map((row) => row.label),
      labels,
    )
  )
    errors.push('the blocks did not run in the planned order');
  return errors;
}

// ---------------------------------------------------------------- raw files

// Reconciles one block's raw.json with the request and the committed plan.
function reconcileRaw(block, raw, record, recordSha256) {
  if (raw == null) return { errors: ['raw.json is missing or unreadable'] };
  const errors = [];
  if (raw.schemaVersion !== 1 || raw.kind !== RAW_KIND)
    errors.push('raw.json is not a CE-00.3 raw result');
  if (raw.label !== block.label)
    errors.push(`raw.json is labelled ${raw.label}`);
  const plan = { id: block.plan, ...record.plans[block.plan] };
  if (!same(raw.plan, plan))
    errors.push(`raw.json does not carry the committed ${block.plan} plan`);
  if (raw.workloadsRecord?.sha256 !== recordSha256)
    errors.push('raw.json was measured with another workloads record');
  if (Number.isNaN(Date.parse(raw.startedAt ?? '')))
    errors.push('raw.json has no start time');
  if (Number.isNaN(Date.parse(raw.finishedAt ?? '')))
    errors.push('the run did not finish');
  const epochs = list(raw.epochs).map((epoch) => epoch?.name);
  if (!same(epochs, block.epochs))
    errors.push(`epochs are ${epochs}, not ${block.epochs}`);
  const workloads = list(raw.workloads).map((workload) => workload?.id);
  if (!same([...workloads].sort(), [...block.workloads].sort()))
    errors.push(`workloads are ${workloads}, not ${block.workloads}`);

  // Sample cells: every planned (epoch, workload, kind, round) once, each
  // successful, and no other sample.
  const cells = new Map();
  for (const epoch of block.epochs)
    for (const workload of block.workloads)
      for (const [kind, count] of Object.entries(
        plan.repetitions?.[workload] ?? {},
      ))
        for (let round = 0; round < count; round++)
          cells.set(`${epoch} ${workload} ${kind} round ${round}`, []);
  const unplanned = [];
  const samples = list(raw.samples);
  if (!Array.isArray(raw.samples)) errors.push('raw.json has no sample list');
  for (const sample of samples) {
    const key = `${sample?.epoch} ${sample?.workload} ${sample?.kind} round ${sample?.round}`;
    if (cells.has(key)) cells.get(key).push(sample);
    else unplanned.push(key);
  }
  const keysWhere = (test) =>
    [...cells].filter(([, found]) => test(found)).map(([key]) => key);
  const missing = keysWhere((found) => found.length === 0);
  const repeated = keysWhere((found) => found.length > 1);
  const failed = keysWhere((found) =>
    found.some((sample) => sample?.result?.ok !== true),
  );
  if (cells.size === 0) errors.push('the plan gives this block no sample');
  if (missing.length > 0)
    errors.push(
      `${missing.length} of ${cells.size} planned samples are missing (${some(missing)})`,
    );
  if (repeated.length > 0)
    errors.push(`${repeated.length} samples are repeated (${some(repeated)})`);
  if (unplanned.length > 0)
    errors.push(
      `${unplanned.length} samples are not planned (${some(unplanned)})`,
    );
  if (failed.length > 0)
    errors.push(`${failed.length} samples failed (${some(failed)})`);
  return {
    errors,
    planned: cells.size,
    samples: samples.length,
    failed: failed.length,
  };
}

// --------------------------------------------------------------------- load

// Every 1-minute load reading of one block: the sampler's file, the block
// snapshots of measure.mjs and the readings around each sample.
function readLoad(block, raw) {
  const errors = [];
  const readings = [];
  const add = (value, source) => {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0)
      readings.push(value);
    else errors.push(`${source} has no 1-minute load reading`);
  };
  const before = list(raw?.load?.before);
  if (before.length === 0) errors.push('no load snapshot before the block');
  before.forEach((snapshot, i) =>
    add(snapshot?.loadavg?.[0], `load snapshot ${i} before the block`),
  );
  add(raw?.load?.after?.loadavg?.[0], 'the load snapshot after the block');
  const unread = [];
  for (const sample of list(raw?.samples))
    for (const side of ['loadavgBefore', 'loadavgAfter']) {
      const value = sample?.load?.[side]?.[0];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0)
        readings.push(value);
      else unread.push(`sample ${sample?.index} ${side}`);
    }
  if (unread.length > 0)
    errors.push(
      `${unread.length} sample load readings are missing (${some(unread)})`,
    );

  // The sampler: `<epoch seconds>\t<1-minute load>` per line.
  const content = text(`${block.label}/loadavg.tsv`);
  const sampled = [];
  if (content == null) errors.push('loadavg.tsv is missing');
  else
    for (const line of content.split('\n')) {
      const match = /^(\d+)\t(\d+(?:\.\d+)?)$/.exec(line);
      if (match == null) {
        errors.push(`loadavg.tsv has an unreadable line: ${line}`);
        break;
      }
      sampled.push({ at: Number(match[1]), load: Number(match[2]) });
    }
  readings.push(...sampled.map((reading) => reading.load));
  const start = Date.parse(raw?.startedAt ?? '') / 1000;
  const finish = Date.parse(raw?.finishedAt ?? '') / 1000;
  if (content != null && errors.length === 0) {
    if (Number.isNaN(start) || Number.isNaN(finish))
      errors.push('the sampled load cannot be placed: the block has no times');
    else {
      let gap = Math.max(
        sampled[0].at - start,
        finish - sampled[sampled.length - 1].at,
      );
      for (let i = 1; i < sampled.length; i++)
        gap = Math.max(gap, sampled[i].at - sampled[i - 1].at);
      if (gap > LOAD_MAX_GAP_SECONDS)
        errors.push(
          `the sampled load leaves ${Math.round(gap)} s of the block unobserved`,
        );
    }
  }
  return {
    errors,
    sampled: sampled.length,
    max: readings.length === 0 ? null : Math.max(...readings),
  };
}

// --------------------------------------------------------------------- gate

// Checks one side's gate report against the request. Returns the errors and
// the evaluated cells.
function reconcileGate(side, report, request, labels) {
  if (
    report == null ||
    typeof report !== 'object' ||
    report.kind !== GATE_KIND ||
    !Array.isArray(report.results) ||
    !Array.isArray(report.problems) ||
    !Array.isArray(report.refusals)
  )
    return { errors: ['the gate produced no valid report'], cells: [] };
  const errors = [];
  if (report.candidate !== side || report.reference !== 'alpha1')
    errors.push(
      `the gate judged ${report.candidate} against ${report.reference}`,
    );
  const judged = list(report.load).map((run) => run?.label);
  if (!same([...judged].sort(), [...labels].sort()))
    errors.push("the gate did not read exactly this side's blocks");
  if (report.problems.length > 0)
    errors.push(`the gate reports ${report.problems.length} problems`);
  if (report.refusals.length > 0)
    errors.push(`the gate refuses its input (${report.refusals.length})`);
  const cells = report.results.filter((cell) => cell?.status !== 'not-run');
  const count = (status) =>
    cells.filter((cell) => cell.status === status).length;
  if (count('fail') > 0) errors.push(`${count('fail')} budget cells fail`);
  if (report.verdict === 'fail' && errors.length === 0)
    errors.push('the verdict of the gate is fail');
  // Requested workloads are evaluated in full, other workloads not at all.
  for (const workload of request.workloads) {
    const all = report.results.filter((cell) => cell?.workload === workload);
    const skipped = all.filter((cell) => cell.status === 'not-run').length;
    if (all.length === 0) errors.push(`no budget cell for ${workload}`);
    else if (skipped > 0)
      errors.push(`${skipped} budget cells of ${workload} were not evaluated`);
  }
  const foreign = cells.filter(
    (cell) => !request.workloads.includes(cell.workload),
  );
  if (foreign.length > 0)
    errors.push(`${foreign.length} cells of workloads that were not requested`);
  const unknown = cells.filter(
    (cell) => !['pass', 'fail', 'inconclusive'].includes(cell.status),
  );
  if (unknown.length > 0)
    errors.push(`${unknown.length} cells have an unknown status`);
  const unjudged = cells.filter(
    (cell) =>
      cell.status === 'inconclusive' && !STATISTICAL_REASONS.has(cell.reason),
  );
  if (unjudged.length > 0)
    errors.push(
      `${unjudged.length} cells are inconclusive for a reason that is not statistical (${some([...new Set(unjudged.map((cell) => cell.reason))])})`,
    );
  return { errors, cells, count };
}

// ------------------------------------------------------------------- report

function main() {
  const recordFile = path.join(BENCH, 'workloads.v1.json');
  const record = readJson(recordFile);
  const request = readRequest(record);
  const red = request.errors.map((error) => `request: ${error}`);
  const out = ['## CE-00.3 perf gate', '', '```', text('refs.txt') ?? ''];
  const head = (file) => (text(file) ?? '').split('\n').slice(0, 3).join('\n');
  out.push('--- start', head('host-start.txt'));
  out.push('--- end', head('host-end.txt'), '```', '');

  const blocks = request.errors.length > 0 ? [] : expectedBlocks(request);
  if (request.errors.length === 0) {
    if (blocks.filter((block) => block.mode !== 'warmup').length === 0)
      red.push('no measured block was requested');
    red.push(...reconcileLedger(blocks, readLedger()));
  }

  out.push('### Blocks', '');
  out.push(
    '| Block | Workload | Samples | Planned | Failed | Load readings | Max 1-minute load | Complete |',
  );
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const block of blocks) {
    const raw = json(`${block.label}/raw.json`);
    const result = reconcileRaw(block, raw, record, fileSha256(recordFile));
    const load = readLoad(block, raw);
    const errors = [...result.errors];
    // The warm-up follows the installs: its load is shown, not judged. A
    // block without raw.json is already red: its load cannot be placed.
    if (block.mode !== 'warmup' && raw != null) {
      errors.push(...load.errors);
      if (load.max != null && load.max > LOAD_LIMIT)
        errors.push(
          `the 1-minute load average reached ${num(load.max, 2)}, above ${LOAD_LIMIT}: rerun`,
        );
    }
    red.push(...errors.map((error) => `block ${block.label}: ${error}`));
    out.push(
      `| ${block.mode} | ${block.ledgerWorkloads} | ${result.samples ?? 'n/a'} | ${result.planned ?? 'n/a'} | ${result.failed ?? 'n/a'} | ${load.sampled} | ${num(load.max, 2)} | ${errors.length === 0 ? 'yes' : 'no'} |`,
    );
  }

  for (const block of blocks.filter((b) => b.mode === 'ab')) {
    const comparisons = list(json(`${block.label}/summary.json`)?.comparisons);
    const ratios = comparisons.filter(
      (c) =>
        c?.pairedRatio != null &&
        c.reference === 'baseline' &&
        c.candidate === 'candidate',
    );
    if (ratios.length === 0)
      red.push(
        `block ${block.label}: summary.json has no candidate/baseline ratio`,
      );
    out.push(
      '',
      `### Candidate against baseline: ${block.ledgerWorkloads}`,
      '',
    );
    out.push(
      'Median of per-round ratios candidate/baseline and its 95% bootstrap interval, from `summary.json`.',
      '',
    );
    out.push('| Metric | Pairs | Ratio | Interval | Interleaved | Reading |');
    out.push('| --- | --- | --- | --- | --- | --- |');
    for (const c of ratios) {
      const r = c.pairedRatio;
      const reading =
        r.lower > 1
          ? 'candidate higher'
          : r.upper < 1
            ? 'candidate lower'
            : 'inside noise';
      out.push(
        `| ${c.metric} | ${r.n} | ${num(r.median)} | [${num(r.lower)}, ${num(r.upper)}] | ${c.interleaved} | ${reading} |`,
      );
    }
    const differing = comparisons.filter((c) => c?.identical === false);
    out.push(
      '',
      `Deterministic outputs that differ from the baseline: ${
        differing.length === 0
          ? 'none'
          : differing.map((c) => c.metric).join(', ')
      }.`,
    );
  }

  for (const [mode, side] of Object.entries(GATE_SIDES)) {
    if (request.errors.length > 0 || !request.modes.includes(mode)) continue;
    const report = json(`gate-${side}.json`);
    const labels = blocks
      .filter((block) => block.mode === MODES[mode].block)
      .map((block) => block.label);
    const { errors, cells, count } = reconcileGate(
      side,
      report,
      request,
      labels,
    );
    red.push(...errors.map((error) => `budgets of the ${side}: ${error}`));
    out.push('', `### Budgets: ${side} against alpha1`, '');
    if (count == null) {
      out.push('The gate produced no valid report.');
      continue;
    }
    out.push(
      `Budgets at \`${report.provenance?.commit}\` (${report.provenance?.mode}). Verdict of the tool: \`${report.verdict}\`. Measured cells: ${count('pass')} pass, ${count('fail')} fail, ${count('inconclusive')} inconclusive.`,
      '',
    );
    for (const p of report.problems) out.push(`- problem: ${p}`);
    for (const r of report.refusals) out.push(`- refusal: ${r}`);
    for (const e of list(report.reconciliation?.first).slice(0, 10))
      out.push(`- reconciliation: ${e}`);
    out.push('', '| Workload | Metric | Status | Observed | Limit | Reason |');
    out.push('| --- | --- | --- | --- | --- | --- |');
    for (const r of cells) {
      const limit =
        r.limit?.mode === 'paired-ratio'
          ? `ratio ${r.limit.maxRatio}, control spread ${r.limit.noiseCeiling}`
          : r.limit?.mode === 'absolute'
            ? String(r.limit.maxMedian ?? r.limit.maxMin)
            : '';
      const observed =
        r.pairedRatio != null
          ? `${num(r.pairedRatio.median)} [${num(r.pairedRatio.lower)}, ${num(r.pairedRatio.upper)}], control spread ${num(r.controlSpread)}`
          : r.value != null
            ? String(r.value)
            : '';
      out.push(
        `| ${r.workload} | ${r.metric} | ${r.status} | ${observed} | ${limit} | ${r.reason ?? ''} |`,
      );
    }
  }

  out.push('', '### Result', '');
  out.push(
    red.length === 0
      ? 'Every requested block is complete, no budget cell fails, the load stayed within the rule.'
      : red.map((line) => `- ${line}`).join('\n'),
  );
  const report = `${out.join('\n')}\n`;
  try {
    fs.writeFileSync(path.join(root, 'report.md'), report);
  } catch (error) {
    process.stderr.write(`cannot write report.md: ${error.message}\n`);
    process.exitCode = 1;
  }
  process.stdout.write(report);
  if (red.length > 0) process.exitCode = 1;
}

main();
