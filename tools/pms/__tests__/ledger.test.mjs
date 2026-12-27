/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  countsOf,
  faultOf,
  readLedger,
  readmeWith,
} from '../../guardrails/ledger.mjs';

const ledger = readLedger();

test('each entry has its evidence, and a guard that exists or a reason', async () => {
  const faults = [];
  for (const entry of ledger) {
    const fault = await faultOf(entry);
    if (fault != null) faults.push(fault);
  }
  assert.deepEqual(faults, []);
  assert.equal(new Set(ledger.map(({ id }) => id)).size, ledger.length);
});

test('the counts of the README are those of the ledger', () => {
  assert.equal(
    readFileSync(
      new URL('../../guardrails/README.md', import.meta.url),
      'utf8',
    ),
    readmeWith(countsOf(ledger)),
    'Run node tools/guardrails/ledger.mjs --write',
  );
});

test('an entry whose guard is gone is a fault', async () => {
  const entry = { id: 'B001', title: 'x', evidence: ['#1'] };
  for (const guard of [
    'lint: no-such-rule',
    'repository: no such rule',
    `test: tools/pms/__tests__/ledger.test.mjs | ${'z'.repeat(9)}`,
    'test: tools/none.js',
  ])
    assert.notEqual(await faultOf({ ...entry, guard }), null, guard);
  assert.notEqual(await faultOf({ ...entry, why: 'because' }), null);
  assert.notEqual(await faultOf(entry), null);
});
