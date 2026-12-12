/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';

export async function assertBoundedStdin(
  executable,
  project,
  input,
  expected,
  client,
) {
  const { MAX_REQUEST_BYTES: bound, invalidTransportRequest } = client;
  const overflow =
    JSON.stringify(
      invalidTransportRequest('request-too-large', ['argv', 'input']),
    ) + '\n';
  const line = JSON.stringify(expected) + '\n';
  const args = ['discover', '--project', project, '--input'];
  const file = 'bounded-stdin.bin';
  const atLimit = Buffer.from(JSON.stringify(input).padEnd(bound, ' '));
  const excess = Buffer.from('sentinel and remaining bytes');
  for (const [command, contents, taken, status, stdout] of [
    [[...args, JSON.stringify(input)], atLimit, 0, 0, line],
    [[...args, '-'], atLimit, bound, 0, line],
    [[...args, '-'], Buffer.concat([atLimit, excess]), bound + 1, 20, overflow],
  ]) {
    fs.writeFileSync(file, contents);
    const fd = fs.openSync(file, 'r');
    try {
      const {
        status: actualStatus,
        stdout: output,
        stderr,
        error,
      } = spawnSync(executable, command, {
        stdio: [fd, 'pipe', 'pipe'],
        timeout: 5000,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
      });
      assert.ifError(error);
      assert.deepEqual([actualStatus, output, stderr], [status, stdout, '']);
      const tail = Buffer.alloc(contents.length);
      const remaining = fs.readSync(fd, tail, 0, tail.length, null);
      assert.deepEqual(tail.subarray(0, remaining), contents.subarray(taken));
    } finally {
      fs.closeSync(fd);
    }
  }

  // Keep the write end open. Only the stage can read the extra byte, and a
  // refusal must arrive without EOF or a config load (the named file is absent).
  const stage = spawn(
    executable,
    [
      'check',
      '--project',
      project,
      '--owner',
      'standalone',
      '--session-input',
      '{"config":"absent-stdin-config.cjs","mode":"standalone"}',
      '--input',
      '-',
    ],
    { timeout: 5000, killSignal: 'SIGKILL' },
  );
  const chunks = { stdout: [], stderr: [] };
  const closed = once(stage, 'close');
  for (const name of Object.keys(chunks))
    stage[name].on('data', (chunk) => chunks[name].push(chunk));
  stage.stdin.on('error', () => {});
  try {
    stage.stdin.write(Buffer.concat([atLimit, excess.subarray(0, 1)]));
    assert.deepEqual(await closed, [20, null]);
    assert.deepEqual(Buffer.concat(chunks.stdout), Buffer.from(overflow));
    assert.deepEqual(Buffer.concat(chunks.stderr), Buffer.alloc(0));
  } finally {
    stage.kill('SIGKILL');
    stage.stdin.destroy();
  }
}
