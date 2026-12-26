/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXTERNAL_EVIDENCE,
  HOST_MODES,
  JOINED_CHECKS,
  LOCAL_CHECKS,
  LOTS,
  PLAN,
  PLAN_SHA256,
  WORKFLOWS,
} from './agent-conformance-requirements.mjs';
import {
  attachProofs,
  countByStatus,
  mappingProblems,
} from './agent-conformance-proofs.mjs';
import {
  checkPackedSurfaceReport,
  EXPECTED_PASSES,
  INVENTORY,
  PACKAGE_NAMES,
} from './packed-surface-conformance.mjs';
import {
  cleanCheckoutIdentity,
  isolatedEnvironment,
} from './checkout-identity.mjs';
import packaging from './package-qualification.js';
import packedSurface from './packed-surface.js';
import compilerTests from './run-compiler-tests.js';
import stepContracts from './step-contracts.js';
import testResults from './test-results.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const REQUIREMENTS = 'tools/pms/agent-conformance-requirements.mjs';
const REFERENCE = 'packages/agent/reference/operations.json';
const SUITE_DIR = 'packages/compiler/__tests__/pandamstyle';
const SUITES = [...new Set(LOCAL_CHECKS.map(({ suite }) => suite))].sort();
const REFERENCE_ROW = 'AG-11.2-operation-reference';
const PACKED_SURFACE = [
  'node',
  'tools/pms/package-qualification.js',
  '--packed-surface',
];
const REFERENCE_CHECK = [
  'node',
  'tools/agent/build-operation-reference.mjs',
  '--check',
];
const REFERENCE_TEST = [
  'node',
  '--test',
  '--test-reporter=tap',
  'tools/agent/operation-reference.test.mjs',
];
// Every test and subtest behind the reference row, in the order of the report: a
// parent comes after its subtests. A removed or added one needs an edit here.
const REFERENCE_TESTS = [
  'the reference matches the local registry detail for every implemented operation',
  'each workflow names implemented operations with their grants, effects and inputs',
  'rejects a missing operation',
  'rejects an extra operation',
  'rejects a schema limit',
  'rejects an error reason',
  'rejects a workflow step',
  'rejects a request limit',
  'rejects a compact view limit',
  'rejects a detail view limit',
  'regeneration is byte-stable and check rejects missing or altered references without writing',
];
const JEST = [
  'node',
  'node_modules/jest/bin/jest.js',
  '--ci',
  '--runInBand',
  '--json',
  '--runTestsByPath',
  ...SUITES.map((suite) => `${SUITE_DIR}/${suite}`),
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const read = (path) => readFileSync(join(REPO, path));

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

function assertSameTerms(kind, listed, planned) {
  assert.deepEqual(
    listed.toSorted(),
    planned.toSorted(),
    `missing, repeated or unknown plan ${kind}: edit ${REQUIREMENTS}`,
  );
}

/**
 * The requirements the plan itself enumerates: each bullet, and the exit
 * criteria of each lot. A bullet outside the known sections is an error, so
 * that no requirement is left out silently.
 */
export function planRequirements(planBytes) {
  const [, ...sections] = planBytes.toString('utf8').split(/^## /m);
  const requirements = [];
  const exitCriteria = {};
  for (const section of sections) {
    const title = section.slice(0, section.indexOf('\n'));
    const id =
      /^(AG-\d\d) — /.exec(title)?.[1] ??
      {
        'Objectif et définition de terminé': 'delivery',
        'Architecture et invariants': 'invariant',
      }[title];
    const bullets = [...section.matchAll(/^- (.*(?:\n {2}.*)*)/gm)];
    assert(
      id != null || bullets.length === 0,
      `plan section without a requirement prefix: ${title}`,
    );
    bullets.forEach(([, text], index) => {
      requirements.push({
        id: `requirement:${id}-${index + 1}`,
        lot: id.startsWith('AG-') ? id : 'AG-12',
        requiredEvidence: oneLine(text),
      });
    });
    if (!id?.startsWith('AG-')) continue;
    const exit = /^Critères de sortie : ((?:.+\n?)+)/m.exec(section);
    assert(exit, `plan lot without exit criteria: ${id}`);
    exitCriteria[id] = oneLine(exit[1]);
    // AG-07.1 has its own gate before AG-07.2.
    for (const [, next, text] of section.matchAll(
      /^Critères de passage à (AG-\d\d\.\d) : ((?:.+\n?)+)/gm,
    )) {
      requirements.push({
        id: `requirement:before-${next}`,
        lot: id,
        requiredEvidence: oneLine(text),
      });
    }
  }
  return { exitCriteria, requirements };
}

function planWorkflows(plan) {
  const lists = [
    /^Le corpus couvre ([^.]+)\./m,
    /Couvrir (usage, [^.]+) avec les mêmes schémas\./,
  ].map((list) => {
    const [, text] = plan.match(list) ?? [];
    assert(text, 'plan workflow list not found');
    return oneLine(text).split(/, | et /);
  });
  return [...new Set(lists.flat())];
}

function planHostModes(plan) {
  const [, table] =
    plan.match(/^\| Hôte et mode \|.*\n\| --- .*\n((?:\|.*\n)+)/m) ?? [];
  assert(table, 'plan host table not found');
  const cells = table
    .trim()
    .split('\n')
    .flatMap((row) => {
      const [host, modes] = row.split('|')[1].trim().split(', ');
      return modes.split(' et ').map((mode) => `${host}, ${mode}`);
    });
  // The workspace modes are named in prose, before the table.
  return [
    ...cells,
    ...(plan.match(/(?<=mode attaché et )mode autonome|Sans propriétaire/g) ??
      []),
  ];
}

export function checkPlan(
  planBytes,
  { lots = LOTS, workflows = WORKFLOWS, hostModes = HOST_MODES } = {},
) {
  assert.equal(
    sha256(planBytes),
    PLAN_SHA256,
    `reviewed plan changed: reconcile the rows, then repin ${REQUIREMENTS}`,
  );
  const plan = planBytes.toString('utf8');
  assertSameTerms(
    'lot',
    lots.map(([id]) => id),
    Object.keys(planRequirements(planBytes).exitCriteria),
  );
  for (const [kind, list, planned] of [
    ['workflow', workflows, planWorkflows(plan)],
    ['host mode', hostModes, planHostModes(plan)],
  ]) {
    assertSameTerms(
      kind,
      list.flatMap(([, ...terms]) => terms),
      planned,
    );
  }
  return { path: PLAN, sha256: PLAN_SHA256 };
}

export function operationRows(names, contracts, referenceBytes) {
  assert(names.length > 0, 'empty compiler operation registry');
  assert.equal(new Set(names).size, names.length, 'duplicate registry name');
  assert.deepEqual(
    contracts.map(({ name }) => name),
    names,
    'operation matrix differs from the compiler registry',
  );
  const reference = JSON.parse(referenceBytes);
  assert.deepEqual(
    reference.operations,
    contracts.filter(({ status }) => status === 'implemented'),
    `distributed operation contracts differ from the compiler registry: regenerate ${REFERENCE} with node tools/agent/build-operation-reference.mjs`,
  );
  return contracts.map(({ name, status, requires, effects, errors }) => ({
    id: `operation:${name}`,
    lot: 'AG-01',
    registryStatus: status,
    status: status === 'planned' ? 'planned' : 'proof-required',
    contract: { requires, effects, errors },
    requiredEvidence:
      'Operation success, refusal, declared effects and applicable transport/mode parity.',
  }));
}

/**
 * `archives` holds the digests of the packages packed again from this checkout,
 * so the report cannot name other archives. `files` is what the files beside the
 * report hold: the archives and the client that the producer observed.
 */
export function verifyPackedEvidence(
  reportBytes,
  identity,
  inventoryBytes,
  archives,
  files,
) {
  const report = JSON.parse(reportBytes);
  const { inventory, rows } = checkPackedSurfaceReport(report, {
    ...identity,
    inventoryBytes,
    files,
  });
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(report.packages).map(([name, { archiveSha256 }]) => [
        name,
        archiveSha256,
      ]),
    ),
    archives,
    'reported archives differ from the packages of this checkout',
  );
  return {
    inventory,
    reportSha256: sha256(reportBytes),
    rows: rows.map((row) => ({ ...row, lot: 'AG-13' })),
  };
}

export function proofRows(
  suites,
  referenceTests,
  packedRows,
  operations,
  planBytes,
) {
  assert.deepEqual(
    Object.keys(suites).sort(),
    SUITES,
    'incomplete conformance suites',
  );
  assert.deepEqual(
    referenceTests?.names,
    REFERENCE_TESTS,
    'the reference tests did not run',
  );
  const { exitCriteria, requirements } = planRequirements(planBytes);
  return [
    ...LOTS.map(([id, requiredEvidence]) => ({
      id,
      lot: id,
      status: 'proof-required',
      requiredEvidence,
      exitCriteria: exitCriteria[id],
    })),
    ...requirements.map((row) => ({ ...row, status: 'proof-required' })),
    ...LOCAL_CHECKS.map(({ id, scope, suite, describes }) => ({
      id,
      lot: 'AG-01',
      status: 'passed',
      scope,
      evidence: {
        suite: `${SUITE_DIR}/${suite}`,
        testsPassed: Object.fromEntries(
          describes.map((block) => {
            const count = suites[suite][block];
            assert(
              Number.isSafeInteger(count) && count > 0,
              `no passing tests: ${suite}, "${block}" (${id} in ${REQUIREMENTS})`,
            );
            return [block, count];
          }),
        ),
      },
    })),
    {
      id: REFERENCE_ROW,
      lot: 'AG-11',
      status: 'passed',
      scope:
        'Workspace reference regeneration and parity for implemented operations.',
      evidence: {
        reference: REFERENCE,
        commands: [REFERENCE_CHECK, REFERENCE_TEST],
        testsPassed: referenceTests.passed,
      },
    },
    ...WORKFLOWS.map(([workflow]) => ({
      id: `workflow:${workflow}`,
      lot: 'AG-11',
      status: 'proof-required',
      requiredEvidence:
        'End-to-end proof from distributed resources for this workflow.',
    })),
    ...HOST_MODES.map(([mode]) => ({
      id: `mode:${mode}`,
      lot: 'AG-02',
      status: 'proof-required',
      requiredEvidence:
        'Same-owner access, grants, concurrent build, closure, stale descriptor and reconnect, as applicable.',
    })),
    ...JOINED_CHECKS.map((row) => ({
      ...row,
      lot: row.id.slice(0, 5),
      status: 'proof-required',
    })),
    ...EXTERNAL_EVIDENCE.map((row) => ({
      ...row,
      lot: row.id.slice(0, 5),
      status: 'external-evidence-unavailable',
    })),
    ...packedRows,
    ...operations,
  ];
}

// The only rows a check of this command proves. Any other row is open.
const PROVABLE = new Set([
  ...LOCAL_CHECKS.map(({ id }) => id),
  REFERENCE_ROW,
  ...EXPECTED_PASSES,
]);

/**
 * The titles in the source of a suite that a recorded run executes, as
 * patterns: `%s`, `$name` and `${...}` stand for any text. A title that is
 * computed as a whole is left out. Null when no run records the suite.
 */
export function suiteTitles(suite, repo = REPO) {
  if (!existsSync(join(repo, suite))) return null;
  const recorded = [
    ...compilerTests.compilerSuites(repo),
    ...testResults.DX_SUITES,
    testResults.WEBPACK_OWNER_SUITE,
  ];
  if (!recorded.includes(suite)) return null;
  const require = createRequire(import.meta.url);
  const { parse } = require('@babel/parser');
  const { default: traverse } = require('@babel/traverse');
  const titles = new Set();
  traverse(
    parse(readFileSync(join(repo, suite), 'utf8'), {
      sourceType: 'unambiguous',
      plugins: ['jsx', 'flow'],
    }),
    {
      CallExpression({ node }) {
        const [title, ...others] = node.arguments;
        if (!others.some(({ type }) => /Function/.test(type))) {
          // `test(name, handler)` with a handler declared elsewhere.
          if (others.at(-1)?.type !== 'Identifier') return;
        }
        if (title?.type === 'StringLiteral') titles.add(title.value);
        else if (title?.type === 'TemplateLiteral')
          titles.add(title.quasis.map(({ value }) => value.cooked).join('%s'));
      },
    },
  );
  return [...titles]
    .map((title) => title.split(/%[a-zA-Z]|\$\w+(?:\.\w+)*/))
    .filter((parts) => parts.join('').trim() !== '')
    .map(
      (parts) => new RegExp(`^${parts.map(escapePattern).join('.*')}$`, 's'),
    );
}

/** The inventory entries that the removal gate reads in the packed archives. */
export const observedEntries = (inventoryBytes) =>
  JSON.parse(inventoryBytes)
    .entries.filter(({ check }) => check?.by === 'archive')
    .map(({ id }) => id);

const escapePattern = (text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');

/** Judges the finished rows against the plan and the registry they must cover. */
export function checkMatrix(rows, planBytes, contracts) {
  const ids = rows.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate proof row');
  const { exitCriteria, requirements } = planRequirements(planBytes);
  assert.deepEqual(
    ids.filter((id) => /^(?:AG-\d\d$|requirement:)/.test(id)).sort(),
    [...Object.keys(exitCriteria), ...requirements.map(({ id }) => id)].sort(),
    'matrix rows differ from the plan requirements',
  );
  assert.deepEqual(
    ids.filter((id) => id.startsWith('operation:')),
    contracts.map(({ name }) => `operation:${name}`),
    'matrix rows differ from the compiler registry',
  );
  for (const { name, status } of contracts) {
    const row = rows.find(({ id }) => id === `operation:${name}`);
    assert.equal(
      row.status === 'planned',
      status === 'planned',
      `the registry says ${name} is ${status}, the matrix says ${row.status}`,
    );
  }
  for (const { id, status, evidence, missing, unsupported } of rows) {
    if (status === 'passed') {
      assert(
        PROVABLE.has(id) && evidence,
        `passed without its own proof: ${id}`,
      );
      continue;
    }
    assert(
      [
        'planned',
        'awaiting-results',
        'proof-required',
        'unsupported',
        'external-evidence-unavailable',
      ].includes(status),
      `unknown row status: ${id}`,
    );
    assert(
      !PROVABLE.has(id) && evidence === undefined,
      `open row shown with a proof: ${id}`,
    );
    assert(
      status === 'awaiting-results' || missing || unsupported,
      `open row that does not say what is missing: ${id}`,
    );
  }
  return rows;
}

/** The state of the matrix. It never allows a publication. */
export function qualification(rows) {
  assert(rows.length > 0, 'empty proof matrix');
  const blockers = rows
    .filter(({ status }) => status !== 'passed')
    .map(({ id }) => id);
  return {
    status: blockers.length === 0 ? 'passed' : 'blocked',
    publication: 'blocked',
    proven: rows.length - blockers.length,
    open: blockers.length,
    blockers,
  };
}

export function exitCodeOf({ blockers }, requireComplete) {
  return requireComplete && blockers.length > 0 ? 1 : 0;
}

/** Runs the producer now, in a directory that holds no earlier report. */
export function freshReport(outputDir, produce) {
  mkdirSync(outputDir, { recursive: true });
  assert.deepEqual(
    readdirSync(outputDir),
    [],
    'the output directory must be empty: an earlier report is not evidence',
  );
  produce(outputDir);
  return readFileSync(join(outputDir, 'report.json'));
}

const checkoutIdentity = () =>
  cleanCheckoutIdentity(REPO, 'conformance requires a clean checkout');

/**
 * Runs one command of the matrix. The caller's Node options and Git variables
 * stay out of it: a filtered test is not reported, and another repository is
 * not this checkout.
 */
export function run([program, ...args], { capture = false } = {}) {
  return execFileSync(program === 'node' ? process.execPath : program, args, {
    cwd: REPO,
    env: { ...isolatedEnvironment(), PMS_UPDATE_AGENT_TYPES: '0' },
    stdio: ['ignore', capture ? 'pipe' : 2, 2],
    encoding: 'utf8',
  });
}

/** The number of passed tests of each top-level block, by suite. */
export function suiteBlocks(result) {
  assert.equal(result.success, true, 'conformance suites failed');
  assert.equal(
    result.numPendingTests + result.numTodoTests,
    0,
    'conformance tests skipped',
  );
  assert.deepEqual(
    result.testResults.map(({ name }) => relative(REPO, name)).sort(),
    SUITES.map((suite) => `${SUITE_DIR}/${suite}`),
    'missing, duplicate or unexpected conformance suite',
  );
  return Object.fromEntries(
    result.testResults.map(({ name, status, assertionResults }) => {
      assert.equal(status, 'passed', name);
      const blocks = {};
      for (const test of assertionResults) {
        assert.equal(test.status, 'passed', `${name}: ${test.fullName}`);
        // Jest gives `passed` to a `test.failing` whose body throws.
        assert(!test.failing, `expected to fail: ${name}: ${test.fullName}`);
        const [block = ''] = test.ancestorTitles;
        blocks[block] = (blocks[block] ?? 0) + 1;
      }
      return [relative(join(REPO, SUITE_DIR), name), blocks];
    }),
  );
}

/**
 * The reference tests that passed, from the TAP output of `node --test`. The
 * exit code alone is zero when every test is skipped or filtered out.
 */
export function referenceTestResult(tap) {
  const count = (name) => {
    const found = [...tap.matchAll(new RegExp(`^# ${name} (\\d+)$`, 'gm'))];
    assert.equal(found.length, 1, `reference tests report no "${name}" count`);
    return Number(found[0][1]);
  };
  for (const name of ['fail', 'cancelled', 'skipped', 'todo'])
    assert.equal(count(name), 0, `reference tests ${name}`);
  const passed = count('pass');
  assert.equal(passed, count('tests'), 'reference tests did not all pass');
  // Subtests are indented. One that a filter removes leaves no trace but its
  // absence, while its parent still passes.
  const names = [...tap.matchAll(/^ *(?:not )?ok \d+ - (.*)$/gm)].map(
    ([, name]) => name,
  );
  assert.deepEqual(
    names,
    REFERENCE_TESTS,
    'missing or unexpected reference test',
  );
  assert.equal(passed, names.length, 'reference tests counted twice');
  return { names, passed };
}

/** Runs both checks of the distributed reference now, and reads their result. */
export function checkReference(execute = run) {
  execute(REFERENCE_CHECK);
  return referenceTestResult(execute(REFERENCE_TEST, { capture: true }));
}

/** The archive digests of the packages, packed again from this checkout. */
function packArchives() {
  const scratch = mkdtempSync(join(tmpdir(), 'pms-matrix-'));
  try {
    return Object.fromEntries(
      PACKAGE_NAMES.map((name) => [
        name,
        packaging.packOne(name, join(scratch, name), 'matrix', [])
          .archiveSha256,
      ]),
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Refuses the result of work during which the commit, tree or files changed. */
export function onOneCheckout(identify, work) {
  const identity = identify();
  const result = work(identity);
  assert.deepEqual(identify(), identity, 'checkout changed during conformance');
  return result;
}

function checkConformance(outputDir, identity) {
  const planBytes = read(PLAN);
  const plan = checkPlan(planBytes);

  // The producer first builds the compiler from this checkout. Every check
  // below reads that build.
  const reportBytes = freshReport(outputDir, (directory) =>
    run([...PACKED_SURFACE, directory]),
  );
  const packed = verifyPackedEvidence(
    reportBytes,
    identity,
    read(INVENTORY),
    packArchives(),
    packedSurface.readPackedFiles(JSON.parse(reportBytes), outputDir),
  );
  const referenceTests = checkReference();
  const suites = suiteBlocks(JSON.parse(run(JEST, { capture: true })));
  const { REGISTRY, describeOperations } = createRequire(import.meta.url)(
    join(REPO, '.pms-test-support/compiler-inspection.cjs'),
  );
  const contracts = describeOperations(REGISTRY, 'detail');
  const reference = read(REFERENCE);
  const { rows: attached, problems } = attachProofs(
    proofRows(
      suites,
      referenceTests,
      packed.rows,
      operationRows(REGISTRY.names, contracts, reference),
      planBytes,
    ),
    contracts,
  );
  problems.push(
    ...mappingProblems(attached, {
      titlesOf: suiteTitles,
      steps: Object.keys(stepContracts.STEP_CONTRACTS),
      observed: observedEntries(read(INVENTORY)),
    }),
  );
  assert.deepEqual(problems, [], 'the mapping of the proofs is not complete');
  const rows = checkMatrix(attached, planBytes, contracts);
  return {
    schemaVersion: 1,
    documentKind: 'pandamstyle-agentic-proof-matrix',
    testedCommit: identity.commit,
    testedTree: identity.tree,
    node: process.version,
    plan,
    registry: {
      sha256: sha256(JSON.stringify(contracts)),
      reference: { path: REFERENCE, sha256: sha256(reference) },
    },
    packedSurface: {
      inventory: packed.inventory,
      reportSha256: packed.reportSha256,
    },
    commands: [
      [...PACKED_SURFACE, '<output-dir>'],
      REFERENCE_CHECK,
      REFERENCE_TEST,
      JEST,
    ],
    qualification: { ...qualification(rows), counts: countByStatus(rows) },
    rows,
  };
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const [path, flag, ...extra] = process.argv.slice(2);
  assert(
    path &&
      !path.startsWith('--') &&
      (flag === undefined || flag === '--require-complete') &&
      extra.length === 0,
    'usage: agent-conformance.mjs <empty-output-dir> [--require-complete]',
  );
  const outputDir = resolve(path);
  const result = onOneCheckout(checkoutIdentity, (identity) =>
    checkConformance(outputDir, identity),
  );
  writeFileSync(
    join(outputDir, 'proof-matrix.json'),
    JSON.stringify(result, null, 2) + '\n',
  );
  const { status, publication, proven, open } = result.qualification;
  process.stdout.write(
    `proof matrix: ${status}, ${proven} proven, ${open} open, publication ${publication}\n`,
  );
  process.exitCode = exitCodeOf(result.qualification, flag !== undefined);
}
