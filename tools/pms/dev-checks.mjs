/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * What the Vite and the Rsbuild tests share for `checks.run`: a program with
 * private text in its output, and what an agent may read about it.
 */
export const CHECK_GRANTS = ['consult', 'run-checks'];
export const PRIVATE_TEXT = 'PRIVATE_TOOL_TEXT';

/** `node tool.cjs report <verdict>` or `node tool.cjs wait`. */
export const checkTool = `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const [mode, verdict] = process.argv.slice(2);
console.log('${PRIVATE_TEXT}');
if (mode === 'wait') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
    { stdio: 'inherit' });
  fs.writeFileSync('processes.tmp', JSON.stringify([process.pid, child.pid]));
  fs.renameSync('processes.tmp', 'processes');
} else {
  fs.writeFileSync(process.env.PANDAMSTYLE_CHECK_REPORT, JSON.stringify({
    status: 'completed', verdict, limitations: ['${PRIVATE_TEXT}'], browser: null,
  }));
  process.exitCode = verdict === 'pass' ? 0 : 1;
}
`;

export const declaredChecks = [
  {
    id: 'pass',
    kind: 'dom',
    command: [process.execPath, 'tool.cjs', 'report', 'pass'],
    inputs: ['tool.cjs'],
  },
  {
    id: 'fail',
    kind: 'accessibility',
    command: [process.execPath, 'tool.cjs', 'report', 'fail'],
    inputs: ['tool.cjs'],
  },
  {
    id: 'wait',
    kind: 'behavior',
    command: [process.execPath, 'tool.cjs', 'wait'],
    inputs: [],
  },
];

export const revisionOf = async (dispatch) => {
  const attached = await dispatch('session.attach', { protocolVersions: [1] });
  assert.equal(attached.outcome, 'success', JSON.stringify(attached.failure));
  return attached.identities.revision;
};

/** A pass, a failure and the list, as an agent reads them. */
export async function readChecks(dispatch, evidence) {
  const rev = await revisionOf(dispatch);
  const listed = await dispatch('checks.list', {});
  assert.deepEqual(listed.result, {
    checks: declaredChecks.map(({ id, kind }) => ({ id, kind })),
  });
  const passed = await dispatch('checks.run', { rev, checkId: 'pass' });
  assert.equal(passed.outcome, 'success', JSON.stringify(passed));
  assert.equal(passed.result.verdict, 'pass');
  assert.deepEqual(passed.result.identities.revision, rev);
  const failed = await dispatch('checks.run', { rev, checkId: 'fail' });
  assert.equal(failed.outcome, 'constraint-violation');
  assert.equal(failed.result.verdict, 'fail');
  assert.equal(failed.result.exitCode, 1);
  for (const answer of [listed, passed, failed])
    assert.doesNotMatch(
      JSON.stringify(answer),
      new RegExp(`${PRIVATE_TEXT}|tool\\.cjs|base64`),
    );
  assert.deepEqual(
    evidence.map(({ checkId }) => checkId),
    ['pass', 'fail'],
  );
  assert.deepEqual(evidence[0].evidence.report.limitations, [PRIVATE_TEXT]);
}

/** The default grant and a build answer the same, whatever the ID is. */
export async function expectDenied(dispatch) {
  const rev = await revisionOf(dispatch);
  for (const [operation, input] of [
    ['checks.list', {}],
    ['checks.run', { rev, checkId: 'pass' }],
    ['checks.run', { rev, checkId: 'absent' }],
  ]) {
    const denied = await dispatch(operation, input);
    assert.equal(denied.outcome, 'denied-access', operation);
    assert.equal(denied.failure.reason, 'missing-grant', operation);
    assert.equal(denied.result, null);
  }
}

function alive(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'latin1');
    return !['Z', 'X'].includes(stat.slice(stat.lastIndexOf(')') + 2)[0]);
  } catch {
    return false;
  }
}

/**
 * Closes a server, or the connection of the agent, while a check runs. Nothing
 * of the check is left. Only the close of a server waits for that.
 */
export async function closeDuringCheck({ dispatch, close, file, waits }) {
  const rev = await revisionOf(dispatch);
  const running = dispatch('checks.run', { rev, checkId: 'wait' });
  const deadline = Date.now() + 10_000;
  while (!fs.existsSync(file)) {
    assert.ok(Date.now() < deadline, 'timed out waiting for the check');
    await delay(20);
  }
  const processes = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(processes.map(alive), [true, true]);
  await close();
  if (!waits)
    while (processes.some(alive)) {
      assert.ok(Date.now() < deadline, 'timed out waiting for the end');
      await delay(20);
    }
  assert.deepEqual(processes.map(alive), [false, false]);
  assert.notEqual((await running).outcome, 'success');
}
