/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Version 2 of the baseline policy (baseline/POLICY.v2.md): version 1 is
// untouched, version 2 keeps what the decision kept, and its latency cuts
// leave the two values of a pair exchangeable.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  POLICY,
  POLICY_FILES,
  controlProblems,
  corpusProblems,
  crossFittedCuts,
  matrixProblems,
  policyDigests,
} from '../baseline/gates.v2.mjs';
import {
  MARGIN_20,
  MIN_PAIRS_20,
  contextReduction,
  lossUpperBound,
  plan,
  render,
} from '../baseline/plan-20.mjs';
import { simulateDrift, simulateLatency } from '../baseline/simulate.v2.mjs';
import {
  BOUND,
  DRAWS,
  FAMILY_ALPHA,
  GATE_COUNT,
  MAX_DROPPED_REFERENCE_PER,
  METHOD,
  MIN_CLEAN_REFERENCE_PER_TASK,
} from '../baseline/stats.mjs';
import { MIN_BLOCKING_TASKS } from '../baseline/gates.mjs';
import { CORPUS_ROOT, loadCorpus } from '../src/corpus.mjs';
import { treeDigest } from '../src/fs-tree.mjs';

const BASELINE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../baseline',
);
const read = (f) => fs.readFileSync(path.join(BASELINE, f));
const json = (f) => JSON.parse(read(f));
const V1 = {
  'POLICY.md':
    'a0bf700b901f39085b7ae6feae56d8e163eab96e819d5ee5f44331cd0366e997',
  'gates.v1.json':
    '1b33386bf0262b1113f5c0ec904dd991d1dad3f8c6fe265a40409ead1f9faf59',
  'gates.mjs':
    'ee80d2e4dbdb42735e7d6a84df33837b5231c28115c00a5f2b6c5517712e5013',
  'stats.mjs':
    '376ffe2deceb020dbaa6a027b16da41de52b2d15b1308f832964ee7b0acadd88',
  'simulate.mjs':
    '5665367cda8cce6d67e3c460ff57f10b4dd716ac61c2da134864e75542a72f4b',
  'bin/gates.mjs':
    'fa2ab7d3c957660aefc3df9c23541ea4a879b2f75ac950c18b86603a507ba39e',
};
const RECORDS =
  'fcc03736885654eb795dda225d5f8d24d01a57239ae86cbedb517be80a20aeaa';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('E5 version 1 is what it was: policy, gates, tools and records, byte for byte', () => {
  // Digests at e9e3bcb, before version 2. A change here is a change of a
  // frozen version (POLICY.md section 7), never an update of this list.
  assert.deepEqual(
    Object.fromEntries(
      [
        'POLICY.md',
        'gates.v1.json',
        'gates.mjs',
        'stats.mjs',
        'simulate.mjs',
        'bin/gates.mjs',
      ].map((f) => [f, sha256(read(f))]),
    ),
    V1,
  );
  assert.equal(treeDigest(path.join(BASELINE, '2026-10-21')), RECORDS);
});

test('version 2 keeps the method, the matrix and the control of version 1', () => {
  const { binding } = json('gates.v1.json');
  const matrix = json('2026-10-21/matrix.json');
  assert.equal(POLICY.method, METHOD);
  assert.deepEqual(
    [POLICY.alpha, POLICY.gateCount, POLICY.draws, POLICY.minBlockingTasks],
    [FAMILY_ALPHA, GATE_COUNT, DRAWS, MIN_BLOCKING_TASKS],
  );
  assert.deepEqual(
    [POLICY.minCleanReferencePerTask, POLICY.maxDroppedReferencePer],
    [MIN_CLEAN_REFERENCE_PER_TASK, MAX_DROPPED_REFERENCE_PER],
  );
  for (const k of Object.keys(POLICY.matrix))
    assert.deepEqual(POLICY.matrix[k], matrix[k], k);
  assert.deepEqual(matrixProblems(matrix), []);
  assert.deepEqual(
    matrixProblems({ ...matrix, repetitions: 2, tasks: matrix.tasks.slice(1) }),
    ["tasks is not the policy's", "repetitions is not the policy's"],
  );
  assert.equal(POLICY.october.gatesSha256, sha256(read('gates.v1.json')));
  assert.deepEqual(
    controlProblems({
      manifestSha256: matrix.productBuild.manifestSha256,
      sourceCommit: binding.referenceProduct.sourceCommit,
      trustedTree: binding.referenceProduct,
    }),
    [],
  );
  assert.equal(
    controlProblems({
      manifestSha256: POLICY.control.manifestSha256,
      sourceCommit: POLICY.control.sourceCommit,
      trustedTree: { pandamstyleDigest: 'x' },
    }).length,
    1,
  );
  assert.deepEqual(Object.keys(policyDigests()), POLICY_FILES);
});

// POLICY.v2.md section 11: [October, now] for every entry of corpus.lock.json
// that corpus 1.4.6 changed. `corpus` and `heldoutManifest` are the digests of
// the two files that repeat the version.
const AMENDED = {
  corpusVersion: ['1.4.5', '1.4.6'],
  corpus: [
    '840ff53a549fc872b53bf58d2205c499b05433669f1a138808e114247da3450a',
    '11582b0d842771d6a1ec4cbed43d34c213fe50ddd218ad8cf4f37fc142caca6c',
  ],
  heldoutManifest: [
    '2911fb54e35e7beaa217d111f210cc1e136e9ee372d5fe1f05fb76d379dc4c43',
    'c61220fbbc731b9d2ee38d26f4f60ca0eade5f4688191e487a570dfa27aad0b7',
  ],
};
const AMENDED_FIXTURE = [
  '44c32a1bee7e4dcb4a6d7288c76705982cef16c7b9fe0b91107afa3492f37b90',
  'c90662e85918e8670b64966ca4e1a8294a8a404f54435f7c4a7a2edb6988ec77',
];

test('the corpus of version 2 is the one of October, but for the amended fixture', () => {
  const { corpus } = json('gates.v1.json').binding;
  const file = fs.readFileSync(path.join(CORPUS_ROOT, 'corpus.lock.json'));
  const lock = JSON.parse(file);
  assert.deepEqual(POLICY.corpus, {
    version: AMENDED.corpusVersion[1],
    lockSha256: sha256(file),
  });
  assert.equal(corpus.version, AMENDED.corpusVersion[0]);
  assert.deepEqual(corpusProblems(loadCorpus(CORPUS_ROOT)), []);
  // With these entries put back, the lock is the one of October to the byte:
  // no other entry differs.
  for (const [k, [october, now]] of Object.entries(AMENDED)) {
    assert.equal(lock[k], now, k);
    lock[k] = october;
  }
  assert.equal(lock.fixtures['next-webpack-console'], AMENDED_FIXTURE[1]);
  lock.fixtures['next-webpack-console'] = AMENDED_FIXTURE[0];
  assert.equal(sha256(`${JSON.stringify(lock, null, 2)}\n`), corpus.lockSha256);
});

test('no value of a pair takes part in its own latency cut', () => {
  const rep = (value) => ({ clean: true, value });
  const control = {
    a: [rep(1), rep(2), rep(4)],
    b: [rep(10), rep(11), rep(13)],
    c: [rep(5), { clean: false }, rep(7)],
  };
  const cuts = crossFittedCuts(control);
  // Task a, repetition 1: the middle of 2 and 4, plus the version 1 cuts of
  // b and c alone, whose normalized values are -1, 0, 2 and 0, 2.
  assert.deepEqual(cuts.a[0], { p50: 3, p95: 5 });
  const moved = structuredClone(control);
  moved.a[0].value = 100;
  assert.deepEqual(crossFittedCuts(moved).a[0], cuts.a[0]);
  assert.notDeepEqual(crossFittedCuts(moved).a[1], cuts.a[1]);
  // Nothing left to compute a cut from.
  assert.deepEqual(crossFittedCuts({ a: control.a }).a, [null, null, null]);
  assert.equal(crossFittedCuts({ ...control, a: [rep(1)] }).a[0], null);
});

test('an unchanged candidate: the cuts of the control itself block it, the cross-fitted ones do not', () => {
  const rows = simulateLatency({ sims: 150 }).filter((r) => r.slower === 1);
  for (const load of [0, 0.3]) {
    const at = (formula, quantile) =>
      rows.find(
        (r) =>
          r.formula === formula && r.quantile === quantile && r.load === load,
      );
    assert.ok(at('own', 'p50').blocks.rate > 0.2);
    for (const q of ['p50', 'p95']) {
      const { blocks, at5 } = at('version2', q);
      assert.ok(blocks.lower95 <= blocks.level, `${q} ${blocks.count}`);
      assert.ok(at5.lower95 <= at5.level, `${q} ${at5.count}`);
    }
  }
});

test('a change of the provider blocks an unchanged candidate against October, not against the control of its run', () => {
  const rows = simulateDrift({ sims: 80 }).filter(
    (r) => r.model === 'gpt-sol' && r.gate === 'context.input',
  );
  const [v1, v2] = ['version1', 'version2'].map((f) =>
    rows.find((r) => r.formula === f),
  );
  assert.ok(v1.blocks.rate > 0.5);
  assert.equal(v2.blocks.count, 0);
});

test('a reduction of the context is shown on clean, lower values only', () => {
  // The cases of ag-05.1-task-context.md section 5.4.
  const run = (change) => {
    const strata = Array.from({ length: 8 }, (_, t) => ({
      reference: [t, t + 0.01, t + 0.02],
      candidate: [t - 0.5, t - 0.49, t - 0.48],
    }));
    change?.(strata);
    return contextReduction({ strata, seed: 's' });
  };
  assert.equal(run().blocks, true);
  assert.equal(
    run((s) => {
      for (const x of s) x.candidate = [...x.reference];
    }).blocks,
    false,
  );
  // One missing candidate value, at the worst bound.
  assert.equal(run((s) => (s[0].candidate[0] = BOUND)).blocks, false);
});

test('the plan for #20: its document shows what its script prints, and its rule does not claim too much', () => {
  const p = plan();
  // Prettier pads the tables of a document.
  const plain = (text) => text.replace(/ +/g, ' ').replace(/-{3,}/g, '---');
  const doc = plain(read('PLAN-20.md').toString('utf8'));
  for (const line of render(p).split('\n'))
    if (line.startsWith('|')) assert.ok(doc.includes(plain(line)), line);
  const all = p.success.filter(
    (s) => s.scope === 'all three models' && s.margin === MARGIN_20,
  );
  // The rule may claim "under the margin" at most about one time in twenty
  // when the loss is the margin.
  for (const s of p.success) assert.ok(s.falseClaim < 0.075, JSON.stringify(s));
  assert.ok(all.find((s) => s.repetitions === 2).power > 0.9);
  assert.equal(
    p.pairsFor80Percent.find((x) => x.scope === 'all three models').margin10
      .planned,
    MIN_PAIRS_20,
  );
  assert.ok(lossUpperBound([0, 0, 1, 0, 0]) > 0.2);
});
