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
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

export function assertStageLaunches(executable, project, client) {
  const preload = path.resolve('stage-launch-preload.mjs');
  const traceFile = path.resolve('stage-launch-trace.jsonl');
  const src = path.resolve('node_modules/@pandamstyle/agent/src');
  const stage = path.join(src, 'stage.js');
  const standalone = [
    'session.open',
    '--project',
    project,
    '--owner',
    'standalone',
    '--input',
    JSON.stringify({ config: 'pandamstyle.config.js', mode: 'standalone' }),
  ];
  fs.writeFileSync(
    preload,
    `
      import childProcess from 'node:child_process';
      import { appendFileSync } from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';

      const { spawn } = childProcess;
      function record(entry) {
        appendFileSync(process.env.PMS_STAGE_TRACE, JSON.stringify(entry) + '\\n');
      }
      record({ kind: 'ready', entry: process.argv[1] });
      childProcess.spawn = (command, args, options) => {
        record({ kind: 'attempt', command, args, stdio: options?.stdio });
        const child = spawn(process.env.PMS_STAGE_EXEC_FAILURE || command, args, options);
        if (child.pid != null) record({ kind: 'launched', pid: child.pid });
        return child;
      };
      syncBuiltinESMExports();
    `,
  );

  function verify(label, args, status, outcome, attempts, launched, failExec) {
    fs.rmSync(traceFile, { force: true });
    const result = spawnSync(executable, args, {
      env: {
        ...process.env,
        NODE_OPTIONS: '--import=' + pathToFileURL(preload).href,
        PMS_STAGE_TRACE: traceFile,
        PMS_STAGE_EXEC_FAILURE: failExec ? path.join(src, 'absent-node') : '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(
      result.status,
      status,
      `${label}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`,
    );
    assert.equal(JSON.parse(result.stdout).outcome, outcome, label);
    if (outcome === 'internal-error') {
      assert.equal(
        result.stdout,
        JSON.stringify(client.internalTransportError()) + '\n',
      );
      assert.equal(
        result.stderr,
        JSON.stringify({
          log: 'pandamstyle-agent',
          v: 1,
          event: 'stage-failed',
          errorClass: 'Error',
          code: null,
          frames: [],
          framesDropped: 0,
        }) + '\n',
      );
    } else assert.equal(result.stderr, '', label);

    const [ready, ...trace] = fs
      .readFileSync(traceFile, 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.deepEqual(ready, { kind: 'ready', entry: path.resolve(executable) });
    const calls = trace.filter(({ kind }) => kind === 'attempt');
    assert.equal(
      trace.filter(({ kind }) => kind === 'launched').length,
      launched,
      label + ': stage processes',
    );
    assert.equal(calls.length, attempts, label + ': spawn attempts');
    for (const call of calls)
      assert.deepEqual(call, {
        kind: 'attempt',
        command: process.execPath,
        args: [stage, ...args],
        stdio: ['inherit', 'ignore', 'ignore', 'ipc'],
      });
  }

  verify(
    'discovery',
    ['discover', '--project', project, '--input', '{"include":["owners"]}'],
    0,
    'success',
    0,
    0,
  );
  verify(
    'refusal',
    ['discover', '--owner', 'standalone'],
    20,
    'invalid-input',
    0,
    0,
  );
  verify('standalone', standalone, 0, 'success', 1, 1);
  const missingStage = () =>
    verify('missing stage', standalone, 26, 'internal-error', 1, 1);
  const failedLaunch = () =>
    verify('failed launch', standalone, 26, 'internal-error', 1, 0, true);
  failedLaunch();

  fs.renameSync(stage, stage + '.off');
  try {
    missingStage();
    const cli = path.join(src, 'cli.js');
    const original = fs.readFileSync(cli, 'utf8');
    // Keep the exact spawn expression and retry after a stage failure.
    const retry = original.replace(
      'await runStage(args, invocation, io);',
      `let failed = false;
      await runStage(args, invocation, { ...io, failStage: () => { failed = true; } });
      if (failed) await runStage(args, invocation, io);`,
    );
    assert.notEqual(retry, original, 'retry control must change the launcher');
    try {
      fs.writeFileSync(cli, retry);
      assert.throws(missingStage, {
        code: 'ERR_ASSERTION',
        actual: 2,
        expected: 1,
        message: /^missing stage: stage processes/,
      });
      assert.throws(failedLaunch, {
        code: 'ERR_ASSERTION',
        actual: 2,
        expected: 1,
        message: /^failed launch: spawn attempts/,
      });
    } finally {
      fs.writeFileSync(cli, original);
    }
  } finally {
    fs.renameSync(stage + '.off', stage);
  }
}
