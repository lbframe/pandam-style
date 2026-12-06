/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  checkPlan,
  operationRows,
  proofRows,
  qualification,
  verifyPackedEvidence,
} from '../../tools/pms/agent-conformance.mjs';
import { LOTS, PLAN } from '../../tools/pms/agent-conformance-requirements.mjs';

const plan = readFileSync(new URL(`../../${PLAN}`, import.meta.url));
const suites = {
  'agent-audit-test.js': 10,
  'agent-freshness-test.js': 10,
  'agent-protocol-test.js': 10,
  'agent-registry-test.js': 10,
};

test('requires every frozen plan lot exactly once and rejects a changed plan', () => {
  assert.equal(checkPlan(plan).path, PLAN);
  for (const lots of [
    LOTS.slice(1),
    [...LOTS, LOTS[0]],
    [...LOTS, ['AG-14']],
  ]) {
    assert.throws(() => checkPlan(plan, lots), /unknown plan lot/);
  }
  assert.throws(
    () => checkPlan(Buffer.concat([plan, Buffer.from('\n')])),
    /reviewed plan changed/,
  );
});

test('represents implemented and planned contracts without awarding behavioral passes', () => {
  const contracts = [
    {
      name: 'check',
      status: 'implemented',
      effects: [{ kind: 'computes' }],
      errors: [],
    },
    {
      name: 'repair.apply',
      status: 'planned',
      effects: [{ kind: 'writes-sources' }],
      errors: [],
    },
  ];
  const names = ['check', 'repair.apply'];
  const reference = ({ operations = contracts.slice(0, 1) } = {}) =>
    JSON.stringify({ operations });
  const rows = operationRows(names, contracts, reference());
  assert.deepEqual(
    rows.map(({ id, status }) => [id, status]),
    [
      ['operation:check', 'proof-required'],
      ['operation:repair.apply', 'planned'],
    ],
  );
  assert.deepEqual(rows[1].contract.effects, contracts[1].effects);
  assert.throws(
    () => operationRows(names, contracts.slice(0, 1), reference()),
    /differs from the compiler registry/,
  );
  assert.throws(
    () => operationRows(['check', 'check'], contracts, reference()),
    /duplicate registry name/,
  );
  assert.throws(
    () => operationRows(names, contracts, reference({ operations: [] })),
    /distributed operation contracts/,
  );
  assert.throws(
    () => operationRows(names, contracts, reference({ operations: contracts })),
    /distributed operation contracts/,
  );
  for (const delta of [
    { effects: [] },
    { errors: [{ outcome: 'invalid-input' }] },
    { input: {} },
  ]) {
    const changed = reference({ operations: [{ ...contracts[0], ...delta }] });
    assert.throws(
      () => operationRows(names, contracts, changed),
      /distributed operation contracts/,
    );
  }
});

test('packed evidence is revalidated against both checkout identities, before merging rows', () => {
  const commit = 'a'.repeat(40);
  const tree = 'b'.repeat(40);
  const report = {
    documentKind: 'pandamstyle-packed-surface-slice-v1',
    status: 'passed',
    testedCommit: commit,
    testedTree: tree,
    workspaceDirty: false,
    closure: 'open',
    publication: 'blocked',
  };
  const verify = (identity) =>
    verifyPackedEvidence(JSON.stringify(report), identity, Buffer.from('{}'));
  assert.throws(
    () => verify({ commit: 'c'.repeat(40), tree }),
    /stale tested commit/,
  );
  assert.throws(
    () => verify({ commit, tree: 'c'.repeat(40) }),
    /stale tested tree/,
  );
  assert.throws(() => verify({ commit, tree }), /missing inventory identity/);
});

test('reports only bounded passes and keeps all outstanding qualification required', () => {
  const packedRows = [
    { id: 'HOST-vite-overlay', status: 'passed' },
    { id: 'HOST-vite-client-css', status: 'passed' },
    { id: 'AG-13-final-tarballs', status: 'external-evidence-unavailable' },
  ];
  const rows = proofRows(suites, packedRows, []);
  assert.deepEqual(rows, proofRows(suites, structuredClone(packedRows), []));
  assert.deepEqual(
    rows.filter(({ status }) => status === 'passed').map(({ id }) => id),
    [
      'AG-01-registry',
      'AG-01-protocol',
      'AG-01-consult-effects',
      'AG-01-audit-effects',
      'AG-01-revision',
      'AG-11.2-operation-reference',
      'HOST-vite-overlay',
      'HOST-vite-client-css',
    ],
  );
  assert.deepEqual(
    rows.flatMap(({ id, status, issue, requiredEvidence }) =>
      issue == null ? [] : [[id, status, issue, Boolean(requiredEvidence)]],
    ),
    [
      [
        'AG-10.1-integrated-recovery',
        'external-evidence-unavailable',
        29,
        true,
      ],
      [
        'AG-11.2-distributed-workflows',
        'external-evidence-unavailable',
        31,
        true,
      ],
      ['AG-13.3-packed-closure', 'external-evidence-unavailable', 33, true],
    ],
  );
  const result = qualification(rows);
  assert.equal(result.status, 'blocked');
  for (const id of [
    'AG-12-final-review',
    'AG-12-final-qualification',
    'AG-12-provider-evaluation',
    'AG-12-csp-runtime',
    'AG-13-final-tarballs',
    'AG-02-transport-parity',
    'workflow:discovery',
    'workflow:composition-usage',
    'workflow:composition-states',
    'workflow:composition-themes',
    'workflow:composition-slots',
    'workflow:composition-variants',
    'workflow:repair',
    'workflow:installation',
    'workflow:audit',
    'workflow:migration',
    'workflow:extension',
    'workflow:measurement',
    'workflow:recovery',
    'workflow:concurrent-work',
    'mode:standalone',
    'mode:ownerless',
    'mode:vite-development',
    'mode:vite-production',
    'mode:rsbuild-development',
    'mode:rsbuild-production',
    'mode:next-webpack-development',
    'mode:next-webpack-production',
    'mode:next-turbopack-semantic-dev',
    'mode:next-turbopack-strict',
  ]) {
    assert(result.blockers.includes(id), id);
  }
  assert.throws(
    () => proofRows({}, packedRows, []),
    /incomplete conformance suites/,
  );
  assert.throws(
    () => proofRows({ ...suites, 'agent-audit-test.js': 0 }, packedRows, []),
    /no passing tests/,
  );
  assert.throws(
    () => proofRows(suites, [...packedRows, packedRows[0]], []),
    /duplicate proof row/,
  );
  assert.throws(() => qualification([]), /empty proof matrix/);
});
