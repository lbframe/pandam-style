/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The record of the independent migrations (CE-14.3): one file for each run,
// the failed ones too. A run gets the next number of its case, and no file is
// written twice.
//
//   node tests/core-evolution/independent/record.mjs \
//     --verdict <file of judge.mjs --out> --folder <folder of the case> \
//     --transcript <transcript of the agent> [--runner <as for make.mjs>] \
//     [--cause documentation|product|agent] [--note <text>] \
//     [--records <directory>] \
//     [--before <verdict of an earlier judge> --corrected <what was wrong>]
//   node tests/core-evolution/independent/record.mjs --check [<directory>]

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../../../tools/pms/is-main.mjs';
import { CASES, here } from './cases.mjs';
import { problemsOf } from './judge.mjs';
import { selfCheckProblems } from './self-check.mjs';
import { NOT_KNOWN, readTranscript, withoutPaths } from './transcript.mjs';

const RECORDS = path.join(here, 'records');
const KIND = 'core-evolution-independent-run';
export const STATEMENT =
  'One run of one model on one page. It gives no rate, says nothing of agents in general, and is not the evaluation of AG-00 and AG-12.';
export const CAUSES = ['documentation', 'product', 'agent'];

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The verdict without the measurements of what passes. */
export function lean(verdict) {
  const { page } = verdict;
  if (page?.states == null) return verdict;
  const { documents: _documents, ...cascade } = page.cascade;
  return {
    ...verdict,
    page: {
      ...page,
      assertions: page.assertions.map((row) =>
        row.status === 'pass' ? { id: row.id, status: row.status } : row,
      ),
      cascade,
      statesJudged: page.states.length,
      states: page.states.filter(
        (s) => s.structure !== 'same' || s.boxes.length > 0 || s.pixels !== 0,
      ),
    },
  };
}

const PRIVATE = /\/(home|data\d*|Users|root)\/|[\w.+-]+@[\w-]+\.[a-z]{2,}/;

// A verdict of a judge that was corrected later stays beside the last one.
const verdictsOf = (run) => [
  run.verdict,
  ...(run.before == null ? [] : [run.before.verdict]),
];

/** What is wrong in one run, read alone. */
export function runProblems(run) {
  const out = [];
  if (run.kind !== KIND || CASES[run.case] == null) return ['not a run'];
  if (run.statement !== STATEMENT) out.push('not the statement of a run');
  for (const field of ['model', 'started', 'ended'])
    if (!run[field]) out.push(`no ${field}`);
  if (Object.keys(run.verdict.candidate?.archives ?? {}).length === 0)
    out.push('no digest of an archive');
  for (const verdict of verdictsOf(run))
    if (!same(problemsOf(verdict), verdict.problems))
      out.push('the problems are not those of the measurements');
  if (run.before != null && !run.before.corrected)
    out.push('an earlier verdict without what was wrong');
  const failed = run.verdict.problems.length > 0;
  if (run.result !== (failed ? 'fail' : 'pass'))
    out.push('the result is not the one of the problems');
  if (failed && (!CAUSES.includes(run.cause) || !run.note))
    out.push('a failed run without a cause and a note');
  if (!failed && run.cause != null) out.push('a cause without a failure');
  if (
    run.documentation !== NOT_KNOWN &&
    !Object.keys(Object(run.documentation)).some((name) => /[a-z]/.test(name))
  )
    out.push('no documentation, and not "not known"');
  if (run.outside.length + run.network.length > 0 && !run.note)
    out.push('steps outside of the folder that no note explains');
  const [found] = PRIVATE.exec(JSON.stringify(run)) ?? [];
  if (found != null) out.push(`private text: ${found}`);
  return out;
}

const runsOf = (directory) =>
  fs.existsSync(directory)
    ? fs.readdirSync(directory).filter((name) => name.endsWith('.v1.json'))
    : [];
const fileOf = (name, number) => `${name}-${number}.v1.json`;

export function recordsProblems(records) {
  const directory = path.join(records, 'runs');
  const files = runsOf(directory);
  const out = selfCheckProblems(read(path.join(records, 'self-check.v1.json')));
  for (const name of Object.keys(CASES)) {
    const own = files.filter((file) =>
      new RegExp(`^${name}-\\d+\\.v1\\.json$`).test(file),
    );
    // A failed run that somebody takes away leaves a hole.
    for (let i = 1; i <= own.length; i++)
      if (!own.includes(fileOf(name, i)))
        out.push(`${name}: run ${i} is missing`);
  }
  for (const file of files) {
    const run = read(path.join(directory, file));
    if (file !== fileOf(run.case, run.run)) out.push(`${file}: another name`);
    out.push(...runProblems(run).map((text) => `${file}: ${text}`));
  }
  return out;
}

function write(given) {
  const verdict = lean(read(given.verdict));
  const folder = path.resolve(given.folder);
  const { runner, cause, note } = given;
  const cleaned = (value) =>
    JSON.parse(withoutPaths(JSON.stringify(value), folder, runner));
  const directory = path.join(given.records ?? RECORDS, 'runs');
  const number =
    runsOf(directory).filter((file) =>
      new RegExp(`^${verdict.case}-\\d+\\.`).test(file),
    ).length + 1;
  const run = {
    schemaVersion: 1,
    kind: KIND,
    statement: STATEMENT,
    case: verdict.case,
    run: number,
    result: verdict.problems.length > 0 ? 'fail' : 'pass',
    ...(cause == null ? {} : { cause }),
    ...(note == null ? {} : { note }),
    ...readTranscript(fs.readFileSync(given.transcript, 'utf8'), {
      folder,
      runner,
    }),
    verdict: cleaned(verdict),
    ...(given.before == null
      ? {}
      : {
          before: {
            corrected: given.corrected,
            verdict: cleaned(lean(read(given.before))),
          },
        }),
  };
  const problems = runProblems(run);
  if (problems.length > 0) throw new Error(problems.join('\n'));
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, fileOf(run.case, number));
  fs.writeFileSync(file, `${JSON.stringify(run, null, 1)}\n`, { flag: 'wx' });
  console.log(file);
}

if (isMain(import.meta.url)) {
  const { values: given, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      check: { type: 'boolean' },
      ...Object.fromEntries(
        [
          'verdict',
          'folder',
          'transcript',
          'runner',
          'cause',
          'note',
          'records',
          'before',
          'corrected',
        ].map((name) => [name, { type: 'string' }]),
      ),
    },
  });
  if (given.check) {
    const records = path.resolve(positionals[0] ?? RECORDS);
    const problems = recordsProblems(records);
    for (const problem of problems) console.error(problem);
    console.log(
      `independent migrations: ${runsOf(path.join(records, 'runs')).length} runs, ${problems.length} problems`,
    );
    process.exitCode = problems.length > 0 ? 1 : 0;
  } else write(given);
}
