/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ledger of past breakages. See README.md in this folder.
 *
 *   node tools/guardrails/ledger.mjs            prints the counts
 *   node tools/guardrails/ledger.mjs --write    writes them in README.md
 *   node tools/guardrails/ledger.mjs --prove    runs each proof that needs no build
 *   node tools/guardrails/ledger.mjs --prove-builds
 *       runs the others: each one builds the compiler in a temporary worktree
 *
 * A proof runs the guard on the faulty state, where it has to report the fault,
 * and on the corrected state, where it has to be silent. `at` is the commit of
 * the correction: the faulty state is its first parent. `put` and `mutate` put
 * the fault back into the files of today.
 */

import { ESLint } from 'eslint';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkTypes } from '../pms/check-types.mjs';
import { isMain } from '../pms/is-main.mjs';
import rules from './repository-rules.js';

const { REPO, RULES, commitTree, workTree } = rules;
const HERE = join(REPO, 'tools/guardrails');
const RULE_PATHS = [join(REPO, 'tools/eslint/rules')];
const START = '<!-- counts: node tools/guardrails/ledger.mjs --write -->';
const END = '<!-- end of counts -->';

/** Why nothing catches a breakage. */
export const REASONS = {
  behaviour:
    'The code did what its author meant, and that was wrong. Only a test of this one behaviour sees it.',
  checker:
    'A check or a test gave a false verdict. Only a counter-example written for that check shows it.',
  design: 'Found in a design note, before there was any code.',
  environment:
    'The cause is a machine, a registry, a platform or a version of a runtime.',
  frozen:
    'The code is in benchmarks/agentic, whose evaluation rules are frozen.',
  open: 'The fault is still on main and needs a decision or a change of the product. A check would be red until then.',
  prose: 'A sentence says something false, and no program can judge it.',
  resource:
    'Memory or time. tools/baselines measures them on request: one run takes longer than all of the CI.',
  timing:
    'A test or a host that depends on when things happen. A rule against each fixed delay would need about 50 exceptions today.',
};

export const readLedger = () =>
  readFileSync(join(HERE, 'ledger.jsonl'), 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));

export function countsOf(ledger) {
  const total = ledger.length;
  const rate = (entries) =>
    `${entries.length} of ${total} (${((100 * entries.length) / total).toFixed(1)} %)`;
  const caught = ledger.filter(({ guard }) => guard);
  const free = ledger.filter(({ guard }) => !guard);
  const by = (entries, key) =>
    [...Map.groupBy(entries, (entry) => entry[key])]
      .map(([name, { length }]) => [name, length])
      .sort(([a, m], [b, n]) => n - m || a.localeCompare(b));
  const table = (head, rows) =>
    [head, head.map(() => '---'), ...rows]
      .map((cells) => `| ${cells.join(' | ')} |`)
      .join('\n');
  return [
    `- Caught, **shown** by a proof: **${rate(caught.filter(({ proof }) => proof))}**`,
    `- Caught, shown or reasoned: **${rate(caught)}**`,
    `- Not caught by a guardrail: ${rate(free)}. For ${free.filter(({ tested }) => tested).length} of them, the commit of the correction changed a test that is still in the tree. That test sees the same fault again, but not its class, so it is not in a rate.`,
    '',
    table(
      ['Found', 'Breakages', 'Caught'],
      by(ledger, 'found').map(([name, n]) => [
        name,
        n,
        caught.filter(({ found }) => found === name).length,
      ]),
    ),
    '',
    table(
      ['Guardrail', 'Entries', 'Shown'],
      [...Map.groupBy(caught, ({ guard }) => guard.split(' | ')[0])]
        .map(([guard, entries]) => [
          `\`${guard}\``,
          entries.length,
          entries.filter(({ proof }) => proof).length,
        ])
        .sort(([a, m], [b, n]) => n - m || a.localeCompare(b)),
    ),
    '',
    table(
      ['Nothing catches it', 'Entries', 'Reason'],
      by(free, 'why').map(([why, n]) => [why, n, REASONS[why]]),
    ),
  ].join('\n');
}

/** What is wrong with an entry, or null. */
export async function faultOf(entry) {
  const { evidence, guard, id, proof, title, why } = entry;
  if (!/^B\d{3}$/.test(id) || !title || !(evidence?.length > 0))
    return `${id}: an entry needs an id, a title and its evidence`;
  if ((guard == null) === (why == null))
    return `${id}: an entry has either a guard or a reason`;
  if (why != null)
    return Object.hasOwn(REASONS, why) ? null : `${id}: no reason ${why}`;
  const [, kind, name] = guard.match(/^(\w+): (.*)$/) ?? [];
  if (kind === 'lint') {
    const file = proof?.file ?? 'packages/vite/src/index.js';
    const { rules: enabled } = await eslintOf().calculateConfigForFile(
      join(REPO, file),
    );
    const [level] = [enabled[name] ?? 'off'].flat();
    return ['off', 0].includes(level) ? `${id}: no lint rule ${name}` : null;
  }
  if (kind === 'types') return null;
  if (kind === 'repository')
    return Object.hasOwn(RULES, name) ? null : `${id}: no rule ${name}`;
  if (kind !== 'test') return `${id}: no guard of the sort ${kind}`;
  const [file, test] = name.split(' | ');
  if (!existsSync(join(REPO, file))) return `${id}: ${file} is gone`;
  return test == null || readFileSync(join(REPO, file), 'utf8').includes(test)
    ? null
    : `${id}: ${file} has no test named ${test}`;
}

let shared = null;
const eslintOf = () =>
  (shared ??= new ESLint({ cwd: REPO, rulePaths: RULE_PATHS }));

function edited(text, { append = '', cut, from, to }) {
  if (cut != null) return text.replaceAll(cut, '');
  if (from == null) return text + append;
  if (!text.includes(from)) throw new Error(`the file has no ${from}`);
  return text.replace(from, to);
}

/** The findings of the guard on the faulty and on the corrected state. */
async function statesOf({ guard, proof }) {
  const [, kind, name] = guard.match(/^(\w+): (.*)$/);
  const { at, file, put, says = '' } = proof;
  const work = workTree();
  const trees = at
    ? [commitTree(`${at}^1`), commitTree(at)]
    : [
        {
          files: work.files,
          read: (path) =>
            path === put.file ? edited(work.read(path), put) : work.read(path),
        },
        work,
      ];
  const said = (texts) => texts.filter((text) => text.includes(says));
  if (kind === 'repository')
    return trees.map((tree) => said(RULES[name].find(tree)));
  const path = file ?? put.file;
  const results = [];
  for (const tree of trees) {
    const text = tree.read(path);
    if (kind === 'types') {
      const overlay = new Map([[path, text]]);
      results.push(
        said(
          checkTypes({ files: [path], overlay })
            .filter(({ rule }) => rule === name)
            .map(({ message }) => message),
        ),
      );
    } else {
      const [report] = await eslintOf().lintText(text, {
        filePath: join(REPO, path),
      });
      results.push(
        said(
          report.messages
            .filter(({ ruleId }) => ruleId === name)
            .map(({ message }) => message),
        ),
      );
    }
  }
  return results;
}

async function prove(ledger) {
  let failed = 0;
  for (const entry of ledger) {
    let result;
    try {
      const [faulty, corrected] = await statesOf(entry);
      result =
        faulty.length > corrected.length ||
        faulty.some((finding) => !corrected.includes(finding))
          ? `ok    ${faulty.length} -> ${corrected.length}`
          : `WRONG ${faulty.length} -> ${corrected.length}`;
    } catch (error) {
      result = `ERROR ${error.message.split('\n')[0]}`;
    }
    if (!result.startsWith('ok')) failed++;
    console.log(`${entry.id} ${result}  ${entry.guard}`);
  }
  return failed;
}

/** Puts each fault back into a copy of the sources, builds, and runs the test. */
function proveBuilds(ledger) {
  const copy = mkdtempSync(join(tmpdir(), 'pms-guardrails-'));
  const git = (...args) =>
    execFileSync('git', args, { cwd: REPO, stdio: 'ignore' });
  let failed = 0;
  git('worktree', 'add', '--detach', '--force', copy, 'HEAD');
  try {
    // The dependencies are shared; the packages are those of the copy.
    for (const modules of [
      'node_modules',
      ...readdirSync(join(REPO, 'packages')).map(
        (name) => `packages/${name}/node_modules`,
      ),
    ])
      if (existsSync(join(REPO, modules)))
        symlinkSync(join(REPO, modules), join(copy, modules));
    for (const [mutation, entries] of Map.groupBy(ledger, ({ proof }) =>
      JSON.stringify(proof.mutate),
    )) {
      const edits = JSON.parse(mutation);
      const before = edits.map(({ file }) =>
        readFileSync(join(copy, file), 'utf8'),
      );
      edits.forEach((edit, index) =>
        writeFileSync(join(copy, edit.file), edited(before[index], edit)),
      );
      const build = spawnSync('yarn', ['-s', 'build'], { cwd: copy });
      for (const { guard, id } of entries) {
        const [file, title] = guard.slice('test: '.length).split(' | ');
        const run = spawnSync(
          process.execPath,
          [
            join(REPO, 'node_modules/jest/bin/jest.js'),
            '--ci',
            file,
            ...(title == null || title.includes('%')
              ? []
              : ['-t', title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')]),
          ],
          { cwd: copy, encoding: 'utf8' },
        );
        const red = /^Tests: .*?(\d+) failed/m.exec(run.stderr)?.[1];
        const ok = build.status === 0 && red != null;
        if (!ok) failed++;
        console.log(
          `${id} ${ok ? `ok    ${red} failed` : 'WRONG no failed test'}  ${guard}`,
        );
      }
      edits.forEach(({ file }, index) =>
        writeFileSync(join(copy, file), before[index]),
      );
    }
  } finally {
    git('worktree', 'remove', '--force', copy);
    rmSync(copy, { force: true, recursive: true });
  }
  return failed;
}

export function readmeWith(counts) {
  const text = readFileSync(join(HERE, 'README.md'), 'utf8');
  const start = text.indexOf(START) + START.length;
  return `${text.slice(0, start)}\n\n${counts}\n\n${text.slice(text.indexOf(END))}`;
}

async function main([command]) {
  const ledger = readLedger();
  const shown = ledger.filter(({ proof }) => proof);
  let failed = 0;
  if (command === '--prove')
    failed = await prove(shown.filter(({ proof }) => !proof.mutate));
  else if (command === '--prove-builds')
    failed = proveBuilds(shown.filter(({ proof }) => proof.mutate));
  else if (command === '--write')
    writeFileSync(join(HERE, 'README.md'), readmeWith(countsOf(ledger)));
  else console.log(countsOf(ledger));
  return failed === 0 ? 0 : 1;
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).then((status) => {
    process.exitCode = status;
  });
}
