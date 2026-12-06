/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXTERNAL_EVIDENCE,
  HOST_MODES,
  LOCAL_CHECKS,
  LOTS,
  PLAN,
  PLAN_SHA256,
  WORKFLOWS,
} from './agent-conformance-requirements.mjs';
import {
  checkPackedSurfaceReport,
  INVENTORY,
} from './packed-surface-conformance.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const REFERENCE = 'packages/agent/reference/operations.json';
const SUITE_DIR = 'packages/compiler/__tests__/pandamstyle';
const SUITES = [...new Set(LOCAL_CHECKS.map(({ suite }) => suite))].sort();
const REFERENCE_CHECK = [
  'node',
  'tools/agent/build-operation-reference.mjs',
  '--check',
];
const REFERENCE_TEST = [
  'node',
  '--test',
  'tools/agent/operation-reference.test.mjs',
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

export function checkPlan(planBytes, lots = LOTS) {
  assert.equal(sha256(planBytes), PLAN_SHA256, 'reviewed plan changed');
  const ids = [...planBytes.toString('utf8').matchAll(/^## (AG-\d\d) — /gm)]
    .map(([, id]) => id)
    .sort();
  assert.deepEqual(
    lots.map(([id]) => id).sort(),
    ids,
    'missing, repeated or unknown plan lot',
  );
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
    'distributed operation contracts differ from the compiler registry',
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

export function verifyPackedEvidence(reportBytes, identity, inventoryBytes) {
  const { inventory, rows } = checkPackedSurfaceReport(
    JSON.parse(reportBytes),
    {
      ...identity,
      inventoryBytes,
    },
  );
  return {
    inventory,
    reportSha256: sha256(reportBytes),
    rows: rows.map((row) => ({ ...row, lot: 'AG-13' })),
  };
}

export function proofRows(suites, packedRows, operations) {
  assert.deepEqual(
    Object.keys(suites).sort(),
    SUITES,
    'incomplete conformance suites',
  );
  for (const [suite, count] of Object.entries(suites)) {
    assert(
      Number.isSafeInteger(count) && count > 0,
      `no passing tests: ${suite}`,
    );
  }
  const rows = [
    ...LOTS.map(([id, requiredEvidence]) => ({
      id,
      lot: id,
      status: 'proof-required',
      requiredEvidence,
    })),
    ...LOCAL_CHECKS.map(({ id, scope, suite }) => ({
      id,
      lot: 'AG-01',
      status: 'passed',
      scope,
      evidence: { suite: `${SUITE_DIR}/${suite}`, testsPassed: suites[suite] },
    })),
    {
      id: 'AG-11.2-operation-reference',
      lot: 'AG-11',
      status: 'passed',
      scope:
        'Workspace reference regeneration and parity for implemented operations.',
      evidence: {
        reference: REFERENCE,
        commands: [REFERENCE_CHECK, REFERENCE_TEST],
      },
    },
    ...WORKFLOWS.map((workflow) => ({
      id: `workflow:${workflow}`,
      lot: 'AG-11',
      status: 'proof-required',
      requiredEvidence:
        'End-to-end proof from distributed resources for this workflow.',
    })),
    ...HOST_MODES.map((mode) => ({
      id: `mode:${mode}`,
      lot: 'AG-02',
      status: 'proof-required',
      requiredEvidence:
        'Same-owner access, grants, concurrent build, closure, stale descriptor and reconnect, as applicable.',
    })),
    ...EXTERNAL_EVIDENCE.map((row) => ({
      ...row,
      lot: row.id.slice(0, 5),
      status: 'external-evidence-unavailable',
    })),
    ...packedRows,
    ...operations,
  ];
  assert.equal(
    new Set(rows.map(({ id }) => id)).size,
    rows.length,
    'duplicate proof row',
  );
  return rows;
}

export function qualification(rows) {
  assert(rows.length > 0, 'empty proof matrix');
  const blockers = rows
    .filter(({ status }) => status !== 'passed')
    .map(({ id }) => id);
  return { status: blockers.length === 0 ? 'passed' : 'blocked', blockers };
}

function checkoutIdentity() {
  const git = (...args) =>
    execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim();
  assert.equal(
    git('status', '--porcelain', '--untracked-files=all'),
    '',
    'conformance requires a clean checkout',
  );
  const [commit, tree] = git('rev-parse', 'HEAD', 'HEAD^{tree}').split('\n');
  return { commit, tree };
}

function run([program, ...args], { capture = false } = {}) {
  return execFileSync(program === 'node' ? process.execPath : program, args, {
    cwd: REPO,
    env: { ...process.env, PMS_UPDATE_AGENT_TYPES: '0' },
    stdio: ['ignore', capture ? 'pipe' : 2, 2],
    encoding: 'utf8',
  });
}

function runSuites() {
  const result = JSON.parse(run(JEST, { capture: true }));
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
      assert(
        assertionResults.every((test) => test.status === 'passed'),
        name,
      );
      return [relative(join(REPO, SUITE_DIR), name), assertionResults.length];
    }),
  );
}

function checkConformance(reportBytes) {
  const identity = checkoutIdentity();
  const plan = checkPlan(read(PLAN));
  const packed = verifyPackedEvidence(reportBytes, identity, read(INVENTORY));

  // Rebuild ignored artifacts from this checkout before any local evidence runs.
  const build = ['yarn', 'build'];
  run(build);
  run(REFERENCE_CHECK);
  run(REFERENCE_TEST);
  const suites = runSuites();
  const { REGISTRY, describeOperations } = createRequire(import.meta.url)(
    join(REPO, '.pms-test-support/compiler-inspection.cjs'),
  );
  const contracts = describeOperations(REGISTRY, 'detail');
  const reference = read(REFERENCE);
  const rows = proofRows(
    suites,
    packed.rows,
    operationRows(REGISTRY.names, contracts, reference),
  );
  assert.deepEqual(
    checkoutIdentity(),
    identity,
    'checkout changed during conformance',
  );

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
    commands: [build, REFERENCE_CHECK, REFERENCE_TEST, JEST],
    qualification: qualification(rows),
    rows,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [path, flag, ...extra] = process.argv.slice(2);
  assert(
    path &&
      !path.startsWith('--') &&
      (flag === undefined || flag === '--require-complete') &&
      extra.length === 0,
    'usage: agent-conformance.mjs <packed-report.json> [--require-complete]',
  );
  const result = checkConformance(readFileSync(path));
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (
    flag === '--require-complete' &&
    result.qualification.status !== 'passed'
  ) {
    process.exitCode = 1;
  }
}
