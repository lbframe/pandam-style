/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  observedEntries,
  planRequirements,
  suiteTitles,
} from '../../tools/pms/agent-conformance.mjs';
import { OPERATIONS } from '../../tools/pms/agent-conformance-operations.mjs';
import {
  attachProofs,
  judgeRows,
  mappingProblems,
  operationProofs,
} from '../../tools/pms/agent-conformance-proofs.mjs';
import {
  EXTERNAL_EVIDENCE,
  HOST_MODES,
  JOINED_CHECKS,
  LOTS,
  PLAN,
  PROOFS,
  WORKFLOWS,
} from '../../tools/pms/agent-conformance-requirements.mjs';

const require = createRequire(import.meta.url);
const { STEP_CONTRACTS } = require('../../tools/pms/step-contracts.js');
const { STEP_GROUPS } = require('../../tools/pms/step-groups.js');
const { TEST_RUNS, resultsFile } = require('../../tools/pms/test-results.js');

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const steps = Object.keys(STEP_CONTRACTS);
const inventory = readFileSync(
  join(REPO, 'docs/architecture/ag-13.1-surface-inventory.v1.json'),
);
const observed = observedEntries(inventory);
const { operations } = JSON.parse(
  readFileSync(join(REPO, 'packages/agent/reference/operations.json'), 'utf8'),
);
const planned = { name: 'later', status: 'planned', effects: [], errors: [] };
const contracts = [...operations, planned];

/** The open rows of the matrix, as `proofRows` makes them. */
const openRows = (registry = contracts) => [
  ...LOTS.map(([id]) => ({ id, status: 'proof-required' })),
  ...planRequirements(readFileSync(join(REPO, PLAN))).requirements.map(
    ({ id }) => ({ id, status: 'proof-required' }),
  ),
  ...WORKFLOWS.map(([name]) => ({
    id: `workflow:${name}`,
    status: 'proof-required',
  })),
  ...HOST_MODES.map(([name]) => ({
    id: `mode:${name}`,
    status: 'proof-required',
  })),
  ...JOINED_CHECKS.map((row) => ({ ...row, status: 'proof-required' })),
  ...EXTERNAL_EVIDENCE.map((row) => ({
    ...row,
    status: 'external-evidence-unavailable',
  })),
  { id: 'AG-13-final-tarballs', status: 'external-evidence-unavailable' },
  ...registry.map(({ name, status }) => ({
    id: `operation:${name}`,
    status: status === 'planned' ? 'planned' : 'proof-required',
  })),
];
const rows = attachProofs(openRows(), contracts).rows;
const row = (id) => rows.find((entry) => entry.id === id);

const titles = new Map();
const titlesOf = (suite) => {
  if (!titles.has(suite)) titles.set(suite, suiteTitles(suite));
  return titles.get(suite);
};

test('each open row has a proof, an unsupported reason or a stated gap', () => {
  const { problems } = attachProofs(openRows(), contracts);
  assert.deepEqual(problems, []);
  for (const { id, status, proofs = [], missing, unsupported } of rows) {
    assert(missing || unsupported || proofs.length > 0, id);
    if (status === 'awaiting-results') assert.equal(missing, undefined, id);
    else assert(missing || unsupported, id);
  }
  // A row that loses its entry, and an entry that has no row.
  const { 'mode:ownerless': _removed, ...table } = PROOFS;
  assert.deepEqual(attachProofs(openRows(), contracts, table).problems, [
    'mode:ownerless: open, and nothing says what is missing',
  ]);
  assert.deepEqual(
    attachProofs(openRows(), contracts, {
      ...PROOFS,
      'mode:other': { missing: 'x' },
    }).problems,
    ['mode:other: mapped, but it is no open row of the matrix'],
  );
  // An unsupported cell is recorded as such, and never with a proof.
  const unsupported = { unsupported: 'The host has no such mode.' };
  const cell = (entry) => {
    const { rows: found, problems: faults } = attachProofs(
      openRows(),
      contracts,
      { ...PROOFS, 'mode:ownerless': entry },
    );
    return [found.find(({ id }) => id === 'mode:ownerless').status, faults];
  };
  assert.deepEqual(cell(unsupported), ['unsupported', []]);
  assert.deepEqual(
    cell({ ...unsupported, proofs: PROOFS['mode:ownerless'].proofs }),
    ['unsupported', ['mode:ownerless: unsupported, with a proof or a gap']],
  );
});

test('each proof names a suite, a title or a step that exists', () => {
  assert.deepEqual(mappingProblems(rows, { titlesOf, steps, observed }), []);
  const edit = ': edit tools/pms/agent-conformance-requirements.mjs';
  const ownerless = [row('mode:ownerless')];
  const [{ suite, path }] = ownerless[0].proofs;
  // The suite is deleted, or no recorded run has it.
  assert.deepEqual(
    mappingProblems(ownerless, {
      titlesOf: (name) => (name === suite ? null : titlesOf(name)),
      steps,
    }),
    [`mode:ownerless: no recorded run has the suite ${suite}${edit}`],
  );
  assert.equal(suiteTitles('packages/compiler/README.md'), null);
  assert.equal(
    suiteTitles(suite, mkdtempSync(join(tmpdir(), 'pms-empty-'))),
    null,
  );
  // The block is renamed.
  const renamed = titlesOf(suite).filter((title) => !title.test(path[1]));
  assert.deepEqual(
    mappingProblems(ownerless, {
      titlesOf: (name) => (name === suite ? renamed : titlesOf(name)),
      steps,
    }),
    [`mode:ownerless: ${suite} has no title "${path[1]}"${edit}`],
  );
  // The proofs of an operation are in another file.
  const repair = row('operation:repair.propose');
  const [{ suite: own, path: ownPath }] = repair.proofs;
  assert(
    mappingProblems([repair], {
      titlesOf: (name) => (name === own ? [] : titlesOf(name)),
      steps,
    }).includes(
      `operation:repair.propose: ${own} has no title "${ownPath[0]}": edit tools/pms/agent-conformance-operations.mjs`,
    ),
  );
  assert.deepEqual(
    mappingProblems([row('requirement:AG-02-2')], {
      titlesOf,
      steps: steps.filter((name) => name !== 'next-qualification'),
    }),
    [`requirement:AG-02-2: there is no step next-qualification${edit}`],
  );
  // An entry that names a test is not one that the gate observes.
  const [{ id: named }] = JSON.parse(inventory).entries.filter(
    ({ check }) => check.by === 'test',
  );
  assert.deepEqual(
    mappingProblems([{ id: 'x', proofs: [{ gate: [named, 'absent'] }] }], {
      titlesOf,
      steps,
      observed,
    }),
    [named, 'absent'].map(
      (entry) => `x: the removal gate observes no entry ${entry}${edit}`,
    ),
  );
  assert.deepEqual(
    mappingProblems([{ id: 'x', proofs: [{ suite, path: [] }] }], {
      titlesOf,
      steps,
    }),
    [`x: name the tests of ${suite}${edit}`],
  );
});

test('the registry decides what an operation has to prove', () => {
  for (const contract of operations)
    assert.deepEqual(operationProofs(contract).problems, [], contract.name);
  const check = operations.find(({ name }) => name === 'check');
  const changed = (change) => {
    const copy = structuredClone(check);
    change(copy);
    return operationProofs(copy).problems;
  };
  const added = { ...structuredClone(check), name: 'added' };
  assert.match(
    attachProofs(openRows([...contracts, added]), [...contracts, added])
      .problems[0],
    /^operation:added is implemented and has no entry in tools\/pms\//,
  );
  for (const [change, message] of [
    [
      ({ errors }) =>
        errors.push({ outcome: 'cancelled', code: 'PMS_X', reasons: ['new'] }),
      /^operation:check declares the refusal cancelled PMS_X new: name a test/,
    ],
    [
      ({ errors }) => errors[0].reasons.push('new'),
      /^operation:check declares the refusal invalid-input PMS_INVALID_REQUEST new: name a test/,
    ],
    [
      ({ effects }) => effects.push({ kind: 'writes-sources' }),
      /^operation:check declares the effect writes-sources: name a test/,
    ],
    [
      ({ effects }) => effects.pop(),
      /^operation:check does not declare the effect session-state records-validation-verdict/,
    ],
    [
      ({ errors }) => errors.pop(),
      /^operation:check does not declare the refusal internal-error/,
    ],
  ]) {
    const problems = changed(change);
    assert.equal(problems.length, 1, String(message));
    assert.match(problems[0], message);
  }
  // A gap that a proof closed has to leave the list.
  const { refusals, ...entry } = OPERATIONS.check;
  const [[of, reasons]] = Object.entries(refusals[0].checks);
  const why = 'Nothing raises it.';
  const twice = operationProofs(check, {
    check: { ...entry, refusals, gaps: { [of]: reasons }, why },
  }).problems;
  assert.equal(twice.length, reasons.split(' ').length);
  assert.match(twice[0], /it has a proof and is recorded as a gap$/);
  // An operation with a gap says which and why, and stays open.
  const open = row('operation:repair.apply');
  assert.equal(open.status, 'proof-required');
  assert.match(open.missing, /revokes-publication-tickets\. A ticket needs/);
  const { why: _why, ...silent } = OPERATIONS['repair.apply'];
  const repair = operations.find(({ name }) => name === 'repair.apply');
  assert.deepEqual(
    operationProofs(repair, { 'repair.apply': silent }).problems,
    [
      'operation:repair.apply has a gap: say in `why` what stops a test, in tools/pms/agent-conformance-operations.mjs',
    ],
  );
});

test('each operation has a transport proof or a recorded transport gap', () => {
  const required =
    ': name the tests of its transport parity, or record the gap, in tools/pms/agent-conformance-operations.mjs';
  for (const contract of operations) {
    const { name } = contract;
    const { transport, transportGap, ...entry } = OPERATIONS[name];
    const { missing = '' } = row(`operation:${name}`);
    // A row never waits for a result only when nothing compares its transports.
    if (transport == null) assert(missing.endsWith(transportGap), name);
    for (const wrong of [
      entry,
      { ...entry, transport: [] },
      { ...entry, transport: OPERATIONS.check.transport, transportGap: 'x' },
    ])
      assert(
        operationProofs(contract, { [name]: wrong }).problems.includes(
          `operation:${name}${required}`,
        ),
        name,
      );
  }
});

/** The results of a complete, passed run: each mapped test, once. */
function evidence(directory) {
  const identity = { testedCommit: 'a'.repeat(40), testedTree: 'b'.repeat(40) };
  const tests = Object.fromEntries(
    Object.keys(TEST_RUNS).map((run) => [run, []]),
  );
  const seen = new Set();
  for (const { proofs = [] } of rows)
    for (const { suite, path } of proofs) {
      const key = JSON.stringify([suite, path]);
      if (!suite || seen.has(key)) continue;
      seen.add(key);
      const run = suite.includes('webpack-owner')
        ? 'webpack-owner'
        : suite.endsWith('.mjs')
          ? 'dx-runtime'
          : 'pandamstyle';
      tests[run].push([suite, [...path, 'a test'], 'passed']);
    }
  const digest = 'd'.repeat(64);
  const gate = {
    documentKind: 'pandamstyle-removal-gate-v1',
    testedCommit: identity.testedCommit,
    inventory: { sha256: digest },
    gate: 'closed',
    failures: [],
    rows: observed.map((id) => ({ id, result: 'passed' })),
  };
  const matrix = {
    documentKind: 'pandamstyle-agentic-proof-matrix',
    ...identity,
    packedSurface: { inventory: { sha256: digest } },
    rows,
  };
  const summary = {
    documentKind: 'pandamstyle-joined-run-summary',
    ...identity,
    workingTree: 'clean',
    runId: '1',
    runAttempt: '1',
    joinFindings: [],
    steps: Object.fromEntries(
      steps.map((name) => [name, { verification: { verdict: 'verified' } }]),
    ),
    groups: Object.fromEntries(
      Object.keys(STEP_GROUPS).map((name) => [name, { evidence: name }]),
    ),
  };
  const write = (file, value) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value));
  };
  return {
    matrix,
    summary,
    tests,
    gate,
    run() {
      rmSync(directory, { recursive: true, force: true });
      const at = (name) => join(directory, name);
      write(at('matrix/proof-matrix.json'), matrix);
      write(at('joined/summary.json'), summary);
      if (gate.documentKind)
        write(
          at('groups/packages/package-qualification/removal-gate.json'),
          gate,
        );
      for (const [run, group] of Object.entries(TEST_RUNS))
        if (tests[run] != null)
          write(resultsFile(at(`groups/${group}`), run), {
            documentKind: 'pandamstyle-test-results',
            run,
            tests: tests[run],
          });
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [
          join(REPO, 'tools/pms/agent-conformance-verdict.mjs'),
          ...['matrix', 'groups', 'joined'].map(at),
        ],
        { encoding: 'utf8' },
      );
      assert.equal(stderr, '');
      return {
        status,
        stdout,
        result: JSON.parse(
          readFileSync(at('joined/proof-verdict.json'), 'utf8'),
        ),
      };
    },
  };
}

test('the verdict comes from the results of the same commit, and names the row of each fault', () => {
  const directory = mkdtempSync(join(tmpdir(), 'pms-verdict-'));
  const statusOf = (result, id) =>
    result.rows.find((entry) => entry.id === id).status;
  try {
    const { status, stdout, result } = evidence(directory).run();
    assert.equal(status, 0, stdout);
    assert.deepEqual(result.problems, []);
    for (const { id, status: before, missing } of rows)
      assert.equal(
        statusOf(result, id),
        before === 'awaiting-results' ? 'passed' : before,
        id,
      ) ?? assert(before === 'awaiting-results' || missing, id);
    assert.equal(result.qualification.status, 'blocked');
    assert.equal(result.qualification.publication, 'blocked');

    const mapped = 'mode:rsbuild-production';
    const { suite, path } = row(mapped).proofs[0];
    const own = (tests) =>
      tests['dx-runtime'].find(
        ([name, titles]) => name === suite && titles[0] === path[0],
      );
    const compiler = 'mode:standalone';
    for (const [label, change, problem, failed] of [
      [
        'a mapped suite did not run',
        ({ tests }) => {
          tests['dx-runtime'] = tests['dx-runtime'].filter(
            ([name]) => name !== suite,
          );
        },
        `${mapped}: no result of ${suite} > ${path[0]}`,
        mapped,
      ],
      [
        'a mapped block has another name',
        ({ tests }) => {
          own(tests)[1] = ['another name'];
        },
        `${mapped}: no result of ${suite} > ${path[0]}`,
        mapped,
      ],
      ...['pending', 'skipped', 'todo', 'failed', 'expected-failure'].map(
        (state) => [
          `a mapped test is ${state}`,
          ({ tests }) => {
            tests['dx-runtime'].push([suite, [...path, 'another'], state]);
          },
          `${mapped}: ${state}: ${suite} > ${path[0]} > another`,
          mapped,
        ],
      ),
      [
        'a job left no evidence',
        ({ summary }) => delete summary.groups.compiler,
        'the job pandamstyle-compiler left no results of pandamstyle for this run',
        compiler,
      ],
      [
        'a job recorded no test',
        ({ tests }) => delete tests.pandamstyle,
        'the job pandamstyle-compiler left no results of pandamstyle for this run',
        compiler,
      ],
      ...['testedCommit', 'testedTree'].map((key) => [
        `the evidence has another ${key}`,
        ({ summary }) => (summary[key] = 'c'.repeat(40)),
        'the matrix and the joined evidence are of different sources: ' +
          `${key} ${(key === 'testedCommit' ? 'a' : 'b').repeat(40)} and ${'c'.repeat(40)}`,
        compiler,
      ]),
      [
        'the groups disagree on their commit',
        ({ summary }) =>
          summary.joinFindings.push({
            code: 'IDENTITY_DISAGREES',
            message: 'testedCommit',
          }),
        'IDENTITY_DISAGREES: testedCommit',
        compiler,
      ],
      [
        'the evidence is of a modified tree',
        ({ summary }) => (summary.workingTree = 'dirty'),
        'the evidence is of a tree that is dirty',
        compiler,
      ],
      [
        'a mapped step is not verified',
        ({ summary }) =>
          (summary.steps['next-qualification'].verification.verdict = 'failed'),
        'requirement:AG-02-2: step next-qualification is failed',
        'requirement:AG-02-2',
      ],
      ...[
        ['is absent', (gate) => delete gate.documentKind, 'absent'],
        [
          'is of another commit',
          (gate) => (gate.testedCommit = 'c'.repeat(40)),
          `of another commit, ${'c'.repeat(40)}`,
        ],
        [
          'is of another inventory',
          (gate) => (gate.inventory.sha256 = 'c'.repeat(64)),
          'of another surface inventory',
        ],
        [
          'is open',
          (gate) => Object.assign(gate, { gate: 'open', failures: ['a: b'] }),
          'open: a: b',
        ],
        [
          'says closed and lists a failure',
          (gate) => gate.failures.push('a: b'),
          'open: a: b',
        ],
      ].flatMap(([label, change, problem]) =>
        // The step of the gate is verified in each case.
        ['requirement:AG-13-1', 'AG-13'].map((id) => [
          `the removal gate ${label}`,
          ({ gate }) => change(gate),
          `${id}: the removal gate is ${problem}`,
          id,
        ]),
      ),
      [
        'the gate only names a test for a mapped entry',
        ({ gate }) => {
          gate.rows.find(({ id }) => id === 'HOST-vite-overlay').result =
            'named-test';
        },
        'requirement:AG-13-1: the removal gate says named-test of HOST-vite-overlay',
        'requirement:AG-13-1',
      ],
      [
        'a mapped step is absent',
        ({ summary }) => delete summary.steps['next-qualification'],
        'requirement:AG-02-2: step next-qualification is absent',
        'requirement:AG-02-2',
      ],
    ]) {
      const changed = evidence(directory);
      change(changed);
      const refused = changed.run();
      assert.equal(refused.status, 1, label);
      assert(refused.result.problems.includes(problem), label);
      assert(refused.stdout.includes(problem), label);
      assert.equal(refused.result.qualification.status, 'failed', label);
      assert.equal(statusOf(refused.result, failed), 'failed', label);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('no row passes without a result, and a proof that failed is not hidden by a gap', () => {
  const none = { suites: new Map(), steps: {} };
  assert.deepEqual(judgeRows([{ id: 'a', status: 'passed' }], none).problems, [
    'a: passed without a result',
  ]);
  assert.deepEqual(
    judgeRows([{ id: 'a', status: 'awaiting-results', proofs: [] }], none)
      .problems,
    ['a: awaits a result without a proof'],
  );
  const partial = {
    id: 'a',
    status: 'proof-required',
    missing: 'the rest',
    proofs: [{ suite: 's', path: ['t'] }],
  };
  assert.equal(judgeRows([partial], none).rows[0].status, 'failed');
  const suites = new Map([['s', [{ path: ['t'], status: 'passed' }]]]);
  const [judged] = judgeRows([partial], { suites, steps: {} }).rows;
  assert.equal(judged.status, 'proof-required');
  assert.deepEqual(judged.partialEvidence, [
    { suite: 's', path: ['t'], testsPassed: 1 },
  ]);
});

test('the provider requirement names the suites that run guarded, and no other', () => {
  const read = (file) => readFileSync(join(REPO, file), 'utf8');
  const guarded = ['run-compiler-tests.js', 'verify-dx-runtime.mjs'];
  const runners = readdirSync(join(REPO, 'tools/pms')).filter(
    (file) =>
      /\.(?:c|m)?js$/.test(file) &&
      file !== 'provider-guard.js' &&
      read(`tools/pms/${file}`).includes('PROVIDER_GUARD'),
  );
  assert.deepEqual(runners.sort(), guarded);
  const paragraph = read('tools/README.md')
    .split('\n\n')
    .filter((text) => text.includes('(pms/provider-guard.js)'));
  assert.equal(paragraph.length, 1);
  const { requiredEvidence } = JOINED_CHECKS.find(
    ({ id }) => id === 'AG-12-provider-free',
  );
  for (const text of [requiredEvidence, ...paragraph]) {
    const [named, others] = text.replace(/\s+/g, ' ').split('The tooling, ');
    for (const file of guarded) assert(named.includes(file), file);
    assert.doesNotMatch(named, /deterministic|webpack|oracle/);
    assert.match(others, /^semantic oracle and webpack owner suites do not/);
  }
});
