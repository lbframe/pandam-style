/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  AGENT_PROTOCOL,
  AGENT_PROTOCOL_VERSION,
  createWorkspaceBinding,
  OPERATION_BINDINGS,
  PLANNED_OPERATIONS,
} from '@pandamstyle/compiler/agent/client';
import {
  REFERENCE,
  syncOperationReference,
} from './build-operation-reference.mjs';
import { DIVERGENCES } from './operation-divergences.mjs';
import { verifyWorkflows, WORKFLOWS } from './workflows.mjs';

test('the reference matches the local registry detail for every implemented operation', async () => {
  const bytes = await readFile(REFERENCE);
  const reference = JSON.parse(bytes);
  const expectedNames = Object.keys(OPERATION_BINDINGS).filter(
    (name) => !PLANNED_OPERATIONS.includes(name),
  );
  assert.equal(reference.protocol, AGENT_PROTOCOL);
  assert.equal(reference.protocolVersion, AGENT_PROTOCOL_VERSION);
  assert.deepEqual(
    reference.operations.map(({ name }) => name),
    expectedNames,
  );

  const binding = createWorkspaceBinding({ projectDir: tmpdir() });
  try {
    for (const operation of reference.operations) {
      const response = await binding.dispatch({
        operation: 'protocol.operations',
        protocolVersion: AGENT_PROTOCOL_VERSION,
        view: 'detail',
        input: { names: [operation.name] },
      });
      assert.equal(response.outcome, 'success', operation.name);
      assert.equal(response.result.page.records.length, 1, operation.name);
      const [{ availability: _availability, ...record }] =
        response.result.page.records;
      assert.deepEqual(operation, record, operation.name);
      const { stringLengthUnit, ...limits } = response.result.limits;
      assert.equal(reference.stringLengthUnit, stringLengthUnit);
      assert.deepEqual(reference.limits, limits);
    }
  } finally {
    await binding.dispose();
  }
});

test('each workflow names implemented operations with their grants, effects and inputs', async () => {
  const { operations, workflows } = JSON.parse(await readFile(REFERENCE));
  assert.deepEqual(workflows, WORKFLOWS);
  assert.deepEqual(
    workflows.map(({ name }) => name),
    [
      'installation',
      'audit',
      'migration',
      'measurement',
      'composition',
      'repair',
      'extension',
      'recovery',
    ],
  );
  for (const { name, guide, inputs, sequence } of workflows) {
    await readFile(new URL(`../../${guide}`, import.meta.url));
    const known = sequence.flatMap(({ operation }) =>
      Object.keys(
        operations.find((entry) => entry.name === operation).input.properties,
      ),
    );
    for (const input of inputs) assert(known.includes(input), name);
  }
  const altered = (change) => {
    const copy = structuredClone(WORKFLOWS);
    change(copy[2].sequence, copy[2]);
    return () => verifyWorkflows(copy, operations);
  };
  assert.throws(
    altered(([, , plan]) => (plan.operation = 'migration.guess')),
    /migration\.guess is not implemented/,
  );
  assert.throws(
    altered((sequence) => (sequence[3].grants = ['consult'])),
    /migration\.apply has other grants/,
  );
  assert.throws(
    altered((sequence) => sequence[3].effects.pop()),
    /migration\.apply has other effects/,
  );
  assert.throws(
    altered((_sequence, workflow) => (workflow.writes = [])),
    /its writes and its effects differ/,
  );
});

test('regeneration is byte-stable and check rejects missing or altered references without writing', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'pms-operation-reference-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const destination = join(directory, 'operations.json');
  const check = () => syncOperationReference(destination, { check: true });

  await assert.rejects(check, /out of sync/);
  await assert.rejects(readFile(destination), { code: 'ENOENT' });
  await syncOperationReference(destination, { check: false });
  const first = await readFile(destination);
  await syncOperationReference(destination, { check: false });
  // A structural difference of two files this large takes gigabytes to print.
  assert(first.equals(await readFile(destination)), 'regeneration differs');
  assert(first.equals(await readFile(REFERENCE)), 'the reference is stale');
  await check();

  for (const key of ['input', 'output']) {
    const altered = JSON.parse(first);
    altered.operations[0][key].additionalProperties = true;
    const bytes = JSON.stringify(altered, null, 2) + '\n';
    await writeFile(destination, bytes);
    await assert.rejects(check, /out of sync/);
    assert.equal(await readFile(destination, 'utf8'), bytes);
  }

  for (const [name, diverge] of Object.entries(DIVERGENCES)) {
    await t.test(`rejects ${name}`, async () => {
      const altered = JSON.parse(first);
      diverge(altered);
      await writeFile(destination, JSON.stringify(altered, null, 2) + '\n');
      await assert.rejects(check, /out of sync/);
    });
  }
});
