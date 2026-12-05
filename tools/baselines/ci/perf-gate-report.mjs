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
// WARMUP, BUDGETS_REV, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT) and the job's
// results from $PERF_ROOT/results, writes report.md there, prints it, and
// exits 1 unless the request was measured completely and nothing fails.
//
// `ledgerSchema` derives what the results must be from the request, the
// committed plan of this checkout and the budgets at BUDGETS_REV, never from
// what the job happens to have produced. `validateLedger` checks every file
// against that schema:
//
//   - the ledger: one block per requested workload and mode, in the planned
//     order, plus the warm-up when requested, each once with exit 0;
//   - each raw.json: the committed plan, the expected epochs and workloads,
//     every planned sample once, interleaved in the order measure.mjs runs
//     them, each successful and holding every budgeted metric, with times
//     that increase from the start of the block to its end;
//   - each measured block's load: the sampler's trace (loadavg.tsv) covering
//     that interval, the block snapshots and the readings around each sample,
//     none above the limit;
//   - the derived files: summary.json and each requested side's gate report
//     must be what summarize.mjs and budgets.mjs compute from those raw files,
//     and a gate report holds every budget row of BUDGETS_REV exactly once.
//
// A requested gate side is red on a problem, a refusal, a failing cell or an
// unevaluated cell of a requested workload. An `inconclusive` cell is listed
// and stays green when its reason is statistical. The warm-up's load is shown
// and not judged.

import fs from 'node:fs';
import path from 'node:path';
import { judge, prepareGate } from '../budgets.mjs';
import { BENCH, fileSha256, readJson } from '../lib.mjs';
import { metricsFor, summarizeRun } from '../summarize.mjs';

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
// A computed value as it reads back from the file it was written to.
const asWritten = (value) => JSON.parse(JSON.stringify(value));
const list = (value) => (Array.isArray(value) ? value : []);
const isReading = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const some = (items, limit = 3) =>
  items.length <= limit
    ? items.join('; ')
    : `${items.slice(0, limit).join('; ')}; and ${items.length - limit} more`;
const cellKey = (s) =>
  `${s?.epoch} ${s?.workload} ${s?.kind} round ${s?.round}`;
const rowKey = (row) => `${row?.workload} ${row?.metric}`;

// Every expected key exactly once and no other key; with `ordered`, in the
// expected order too. The one cardinality rule of the schema: it applies to
// the blocks of the ledger, the epochs, workloads and samples of a raw file,
// the runs and the budget rows of a gate report.
function keyErrors(expected, actual, noun, { ordered = false } = {}) {
  const errors = [];
  const counts = new Map(expected.map((key) => [key, 0]));
  const unexpected = [];
  for (const key of actual)
    if (counts.has(key)) counts.set(key, counts.get(key) + 1);
    else unexpected.push(key);
  const missing = expected.filter((key) => counts.get(key) === 0);
  const repeated = expected.filter((key) => counts.get(key) > 1);
  if (missing.length > 0)
    errors.push(
      `${missing.length} of ${expected.length} expected ${noun} are missing (${some(missing)})`,
    );
  if (repeated.length > 0)
    errors.push(`${repeated.length} ${noun} are repeated (${some(repeated)})`);
  if (unexpected.length > 0)
    errors.push(
      `${unexpected.length} ${noun} are not expected (${some(unexpected)})`,
    );
  if (ordered && errors.length === 0 && !same(expected, actual))
    errors.push(`the ${noun} are not in the expected order`);
  return errors;
}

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
  for (const name of [
    'PERF_ROOT',
    'BUDGETS_REV',
    'GITHUB_RUN_ID',
    'GITHUB_RUN_ATTEMPT',
  ])
    if (!process.env[name]) errors.push(`${name} is not set`);
  return {
    errors,
    workloads,
    modes,
    warmup: process.env.WARMUP === 'true',
    run: `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`,
    budgetsRev: process.env.BUDGETS_REV,
  };
}

// The budgets, plan and manifest of BUDGETS_REV, as the gate reads them.
function readBudgets(rev) {
  try {
    const prepared = prepareGate({ rev });
    const problems = [...prepared.provenance.problems];
    if (prepared.budgets == null || prepared.expected == null)
      problems.push('budgets, manifest or workloads record unavailable');
    return { prepared, problems };
  } catch (error) {
    return { prepared: null, problems: [error.message] };
  }
}

// ------------------------------------------------------------------- schema

// What the results of this request must be: the blocks the Measure step runs
// (the warm-up first, then per workload every mode, rotated by workload), the
// sample cells and budget rows of each, and the gate report of each side.
function ledgerSchema(request, record, budgets) {
  const { workloads, modes, warmup, run } = request;
  const rows = list(budgets?.budgets);
  const block = (mode, planId, ids, epochs) => {
    const plan = { id: planId, ...record.plans[planId] };
    const cells = [];
    for (const epoch of epochs)
      for (const workload of ids)
        for (const [kind, count] of Object.entries(
          plan.repetitions?.[workload] ?? {},
        ))
          for (let round = 0; round < count; round++)
            cells.push(cellKey({ epoch, workload, kind, round }));
    return {
      mode,
      // The warm-up follows the installs: its load is shown, not judged.
      loadJudged: mode !== 'warmup',
      plan,
      workloads: ids,
      epochs,
      ledgerWorkloads: ids.join(','),
      label: `pg-${run}-${mode}-${ids.join('+')}`,
      cells,
      rows: rows.filter((row) => ids.includes(row.workload)),
    };
  };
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
  const sides = Object.entries(GATE_SIDES)
    .filter(([mode]) => modes.includes(mode))
    .map(([mode, side]) => ({
      side,
      labels: blocks
        .filter((b) => b.mode === MODES[mode].block)
        .map((b) => b.label),
    }));
  return { blocks, sides, rows, workloads };
}

// --------------------------------------------------------------- validation

// A valid value of one budgeted metric, as budgets.mjs requires it.
function validFor(row) {
  if (row.class === 'identity') return (v) => typeof v === 'string';
  if (row.limit?.mode === 'paired-ratio' || row.limit?.mode === 'absolute')
    return (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  return isReading;
}

function valueOf(metric, result) {
  try {
    const value = metric.get(result);
    return typeof value === 'number' && Number.isNaN(value) ? null : value;
  } catch {
    return null;
  }
}

// Checks the ledger and every file it names against the schema. Returns the
// errors, and per block and per gate side what the report shows.
function validateLedger(schema, context) {
  const errors = [];

  // The ledger: every expected block once, in order, as requested, exit 0.
  const ledger = [];
  const content = text('blocks.tsv');
  if (content == null) errors.push('blocks.tsv is missing');
  for (const line of (content ?? '').split('\n').filter(Boolean)) {
    const fields = line.split('\t');
    if (fields.length !== 4 || !/^\d+$/.test(fields[3]))
      errors.push(`unreadable ledger line: ${line}`);
    else {
      const [mode, workloads, label, exit] = fields;
      ledger.push({ mode, workloads, label, exit: Number(exit) });
    }
  }
  errors.push(
    ...keyErrors(
      schema.blocks.map((block) => block.label),
      ledger.map((row) => row.label),
      'blocks',
      { ordered: true },
    ).map((error) => `ledger: ${error}`),
  );

  const blocks = schema.blocks.map((block) => {
    const problems = [];
    const view = { block, samples: null, failed: null, sampled: 0, max: null };
    for (const row of ledger.filter((r) => r.label === block.label)) {
      if (row.mode !== block.mode || row.workloads !== block.ledgerWorkloads)
        problems.push(`ran as ${row.mode} of ${row.workloads}`);
      if (row.exit !== 0) problems.push(`exited ${row.exit}`);
    }
    const raw = json(`${block.label}/raw.json`);
    if (raw == null || typeof raw !== 'object') {
      errors.push(
        ...[...problems, 'raw.json is missing or unreadable'].map(
          (problem) => `block ${block.label}: ${problem}`,
        ),
      );
      return view;
    }

    // The run: the committed plan and record, the expected epochs in order,
    // the expected workloads.
    if (raw.schemaVersion !== 1 || raw.kind !== RAW_KIND)
      problems.push('raw.json is not a CE-00.3 raw result');
    if (raw.label !== block.label)
      problems.push(`raw.json is labelled ${raw.label}`);
    if (!same(raw.plan, block.plan))
      problems.push(
        `raw.json does not carry the committed ${block.plan.id} plan`,
      );
    if (raw.workloadsRecord?.sha256 !== context.recordSha256)
      problems.push('raw.json was measured with another workloads record');
    problems.push(
      ...keyErrors(
        block.epochs,
        list(raw.epochs).map((epoch) => epoch?.name),
        'epochs',
        { ordered: true },
      ),
      ...keyErrors(
        block.workloads,
        list(raw.workloads).map((workload) => workload?.id),
        'workloads',
      ),
    );

    // The samples: every planned cell once, at its own index, in groups of
    // one sample per epoch for the same workload, kind and round, the epoch
    // order reversed on odd rounds, rounds never decreasing.
    const samples = list(raw.samples);
    view.samples = samples.length;
    if (!Array.isArray(raw.samples)) problems.push('raw.json has no samples');
    const cellErrors = keyErrors(block.cells, samples.map(cellKey), 'samples');
    problems.push(...cellErrors);
    if (cellErrors.length === 0) {
      const width = block.epochs.length;
      let round = 0;
      let misplaced = null;
      for (let i = 0; i < samples.length && misplaced == null; i += width) {
        const group = samples.slice(i, i + width);
        const [first] = group;
        const order =
          first.round % 2 === 0 ? block.epochs : [...block.epochs].reverse();
        if (
          !Number.isInteger(first.round) ||
          first.round < round ||
          group.some(
            (s, j) =>
              s.index !== i + j ||
              s.round !== first.round ||
              s.workload !== first.workload ||
              s.kind !== first.kind ||
              s.epoch !== order[j],
          )
        )
          misplaced = i;
        round = first.round;
      }
      if (misplaced != null)
        problems.push(
          `the samples are not interleaved as planned, from sample ${misplaced} (${cellKey(samples[misplaced])})`,
        );
    }

    // The observations: every sample successful and of its kind; per epoch
    // and workload, a budgeted metric valid in every planned sample, any
    // other metric in all of them or in none.
    const failed = samples.filter((s) => s?.result?.ok !== true);
    view.failed = failed.length;
    if (failed.length > 0)
      problems.push(
        `${failed.length} samples failed (${some(failed.map(cellKey))})`,
      );
    const mistyped = samples.filter(
      (s) => s?.result?.ok === true && s.result.kind !== s.kind,
    );
    if (mistyped.length > 0)
      problems.push(
        `${mistyped.length} samples hold a result of another kind (${some(mistyped.map(cellKey))})`,
      );
    if (cellErrors.length === 0 && failed.length + mistyped.length === 0) {
      let metrics = null;
      try {
        metrics = metricsFor(samples);
      } catch {
        problems.push('the observations cannot be read');
      }
      const incomplete = [];
      for (const row of block.rows)
        if (metrics != null && !metrics.some((m) => m.id === row.metric))
          incomplete.push(`${rowKey(row)}: not measured`);
      for (const epoch of block.epochs)
        for (const workload of block.workloads)
          for (const metric of metrics ?? []) {
            const planned =
              block.plan.repetitions?.[workload]?.[metric.kind] ?? 0;
            if (planned === 0) continue;
            const row = block.rows.find(
              (r) => r.workload === workload && r.metric === metric.id,
            );
            const valid = row == null ? (v) => v != null : validFor(row);
            const found = samples.filter(
              (s) =>
                s.epoch === epoch &&
                s.workload === workload &&
                s.kind === metric.kind &&
                valid(valueOf(metric, s.result)),
            ).length;
            if (
              row == null ? found !== 0 && found !== planned : found !== planned
            )
              incomplete.push(
                `${epoch} ${workload} ${metric.id}: ${found} of ${planned}`,
              );
          }
      if (incomplete.length > 0)
        problems.push(
          `${incomplete.length} metrics are not observed in every planned sample (${some(incomplete)})`,
        );
    }

    // The times: start of the block, load snapshots before, every sample in
    // order, load snapshot after, end of the block, never going back.
    const times = [
      ['the start of the block', raw.startedAt],
      ...list(raw.load?.before).map((snapshot, i) => [
        `load snapshot ${i} before the block`,
        snapshot?.at,
      ]),
      ...samples.map((s, i) => [`sample ${i}`, s?.startedAt]),
      ['the load snapshot after the block', raw.load?.after?.at],
      ['the end of the block', raw.finishedAt],
    ].map(([name, value]) => ({
      name,
      at: typeof value === 'string' ? Date.parse(value) / 1000 : NaN,
    }));
    const start = times[0].at;
    const finish = times[times.length - 1].at;
    let timeError =
      times.find((time) => Number.isNaN(time.at)) != null
        ? `${times.find((time) => Number.isNaN(time.at)).name} has no time`
        : null;
    for (let i = 1; i < times.length && timeError == null; i++)
      if (times[i].at < times[i - 1].at)
        timeError = `${times[i].name} is before ${times[i - 1].name}`;
    if (timeError == null && !(start < finish))
      timeError = 'the block has no duration';
    if (timeError != null)
      problems.push(`times are out of order: ${timeError}`);

    // The summary is a function of raw.json: the file must be that summary.
    if (problems.length === 0) {
      try {
        view.summary = asWritten(summarizeRun(raw));
      } catch (error) {
        problems.push(`the summary cannot be computed: ${error.message}`);
      }
      if (
        view.summary != null &&
        !same(view.summary, json(`${block.label}/summary.json`))
      )
        problems.push('summary.json is not the summary of this raw.json');
    }

    // The load: the snapshots, the readings around each sample, and the
    // sampler's trace, which must cover the validated interval of the block.
    const load = [];
    const readings = [];
    const unread = [];
    const read = (value, source) => {
      if (isReading(value)) readings.push(value);
      else unread.push(source);
    };
    const before = list(raw.load?.before);
    if (before.length === 0) load.push('no load snapshot before the block');
    before.forEach((snapshot, i) =>
      read(snapshot?.loadavg?.[0], `load snapshot ${i} before the block`),
    );
    read(raw.load?.after?.loadavg?.[0], 'the load snapshot after the block');
    samples.forEach((s, i) => {
      read(s?.load?.loadavgBefore?.[0], `sample ${i} before`);
      read(s?.load?.loadavgAfter?.[0], `sample ${i} after`);
    });
    if (unread.length > 0)
      load.push(
        `${unread.length} 1-minute load readings are missing (${some(unread)})`,
      );
    const trace = text(`${block.label}/loadavg.tsv`);
    const sampled = [];
    let traceError = trace == null ? 'loadavg.tsv is missing' : null;
    for (const line of trace == null ? [] : trace.split('\n')) {
      // `<epoch seconds>\t<1-minute load>` per line, in time order.
      const match = /^(\d+)\t(\d+(?:\.\d+)?)$/.exec(line);
      if (match == null)
        traceError = `loadavg.tsv has an unreadable line: ${line}`;
      else if (sampled.length > 0 && Number(match[1]) < sampled.at(-1).at)
        traceError = 'loadavg.tsv is not in time order';
      if (traceError != null) break;
      sampled.push({ at: Number(match[1]), load: Number(match[2]) });
    }
    view.sampled = sampled.length;
    readings.push(...sampled.map((reading) => reading.load));
    if (traceError == null && timeError == null) {
      // The sampler starts before measure.mjs and stops after it.
      let gap = finish - sampled.at(-1).at;
      for (let i = 1; i < sampled.length; i++)
        gap = Math.max(gap, sampled[i].at - sampled[i - 1].at);
      if (sampled.length < 2)
        traceError = 'the sampled load has fewer than two readings';
      else if (sampled[0].at > start)
        traceError = 'the sampled load starts after the block';
      else if (gap > LOAD_MAX_GAP_SECONDS)
        traceError = `the sampled load leaves ${Math.round(gap)} s of the block unobserved`;
    }
    if (traceError != null) load.push(traceError);
    view.max = readings.length === 0 ? null : Math.max(...readings);
    if (view.max != null && view.max > LOAD_LIMIT)
      load.push(
        `the 1-minute load average reached ${num(view.max, 2)}, above ${LOAD_LIMIT}: rerun`,
      );
    if (block.loadJudged) problems.push(...load);

    view.complete = problems.length === 0;
    errors.push(...problems.map((p) => `block ${block.label}: ${p}`));
    return view;
  });

  // The gate reports: of each requested side, on exactly its blocks, with
  // every budget row of the revision once, and equal to what the gate
  // computes from those raw files.
  const sides = schema.sides.map(({ side, labels }) => {
    const problems = [];
    const report = json(`gate-${side}.json`);
    const view = { side, report: null, cells: [] };
    if (
      report == null ||
      typeof report !== 'object' ||
      report.kind !== GATE_KIND ||
      !Array.isArray(report.results) ||
      !Array.isArray(report.problems) ||
      !Array.isArray(report.refusals)
    ) {
      errors.push(`budgets of the ${side}: the gate produced no valid report`);
      return view;
    }
    view.report = report;
    if (report.candidate !== side || report.reference !== 'alpha1')
      problems.push(
        `the gate judged ${report.candidate} against ${report.reference}`,
      );
    problems.push(
      ...keyErrors(
        labels,
        list(report.load).map((run) => `${run?.label}`),
        'runs',
        { ordered: true },
      ),
      ...keyErrors(
        schema.rows.map(rowKey),
        report.results.map(rowKey),
        'budget rows',
      ),
    );
    if (report.problems.length > 0)
      problems.push(`the gate reports ${report.problems.length} problems`);
    if (report.refusals.length > 0)
      problems.push(`the gate refuses its input (${report.refusals.length})`);
    // Requested workloads are evaluated in full, other workloads not at all.
    const requested = (cell) => schema.workloads.includes(cell?.workload);
    const evaluated = ['pass', 'fail', 'inconclusive'];
    const skipped = report.results.filter(
      (cell) => requested(cell) && !evaluated.includes(cell?.status),
    );
    if (skipped.length > 0)
      problems.push(
        `${skipped.length} budget rows of the requested workloads were not evaluated (${some(skipped.map(rowKey))})`,
      );
    const foreign = report.results.filter(
      (cell) => !requested(cell) && cell?.status !== 'not-run',
    );
    if (foreign.length > 0)
      problems.push(
        `${foreign.length} budget rows of workloads that were not requested`,
      );
    view.cells = report.results.filter((cell) => cell?.status !== 'not-run');
    const failing = view.cells.filter((cell) => cell.status === 'fail');
    if (failing.length > 0)
      problems.push(`${failing.length} budget cells fail`);
    const unjudged = view.cells.filter(
      (cell) =>
        cell.status === 'inconclusive' && !STATISTICAL_REASONS.has(cell.reason),
    );
    if (unjudged.length > 0)
      problems.push(
        `${unjudged.length} cells are inconclusive for a reason that is not statistical (${some([...new Set(unjudged.map((cell) => cell.reason))])})`,
      );
    if (report.verdict === 'fail' && problems.length === 0)
      problems.push('the verdict of the gate is fail');
    let again = null;
    try {
      again = asWritten(
        judge(
          context.prepared,
          labels.map((label) => json(`${label}/raw.json`)),
          { candidate: side },
        ),
      );
    } catch {
      // No budgets to judge with: the request is already red.
    }
    if (!same(again, report))
      problems.push(
        `gate-${side}.json is not the gate's report on this side's raw files`,
      );
    errors.push(...problems.map((p) => `budgets of the ${side}: ${p}`));
    return view;
  });

  return { errors, blocks, sides };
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

  let checked = { blocks: [], sides: [] };
  if (request.errors.length === 0) {
    const budgets = readBudgets(request.budgetsRev);
    red.push(
      ...budgets.problems.map(
        (problem) => `budgets at ${request.budgetsRev}: ${problem}`,
      ),
    );
    const schema = ledgerSchema(request, record, budgets.prepared?.budgets);
    if (schema.blocks.every((block) => block.mode === 'warmup'))
      red.push('no measured block was requested');
    checked = validateLedger(schema, {
      recordSha256: fileSha256(recordFile),
      prepared: budgets.prepared,
    });
    red.push(...checked.errors);
  }

  out.push('### Blocks', '');
  out.push(
    '| Block | Workload | Samples | Planned | Failed | Load readings | Max 1-minute load | Complete |',
  );
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const view of checked.blocks) {
    const { block } = view;
    out.push(
      `| ${block.mode} | ${block.ledgerWorkloads} | ${view.samples ?? 'n/a'} | ${block.cells.length} | ${view.failed ?? 'n/a'} | ${view.sampled} | ${num(view.max, 2)} | ${view.complete ? 'yes' : 'no'} |`,
    );
  }

  for (const view of checked.blocks.filter((v) => v.block.mode === 'ab')) {
    const { block } = view;
    out.push(
      '',
      `### Candidate against baseline: ${block.ledgerWorkloads}`,
      '',
    );
    if (view.summary == null) {
      out.push('Not shown: the block is not valid.');
      continue;
    }
    const comparisons = list(view.summary.comparisons);
    const ratios = comparisons.filter((c) => c?.pairedRatio != null);
    if (ratios.length === 0)
      red.push(`block ${block.label}: no candidate/baseline ratio`);
    out.push(
      'Median of per-round ratios candidate/baseline and its 95% bootstrap interval, as `summary.json` holds them.',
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

  for (const { side, report, cells } of checked.sides) {
    out.push('', `### Budgets: ${side} against alpha1`, '');
    if (report == null) {
      out.push('The gate produced no valid report.');
      continue;
    }
    const count = (status) =>
      cells.filter((cell) => cell.status === status).length;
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
