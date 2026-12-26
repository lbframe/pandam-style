/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseInvocation } from './invocation.js';
import { DISPOSAL_MS, runInvocation } from './run.js';

export const EXIT_STATUS = Object.freeze({
  success: 0,
  'invalid-input': 20,
  'constraint-violation': 21,
  'unsupported-capability': 22,
  'denied-access': 23,
  'stale-revision': 24,
  cancelled: 25,
  'internal-error': 26,
  'owner-required': 27,
  'limit-exceeded': 30,
});

/**
 * Run one invocation in the second process, where project code may load. A
 * caller whose stdin carries other messages passes `io.stdin: false`.
 */
export function runStage(args, invocation, io) {
  const stage = spawn(
    process.execPath,
    [fileURLToPath(new URL('./stage.js', import.meta.url)), ...args],
    {
      stdio: [
        io.stdin === false ? 'ignore' : 'inherit',
        'ignore',
        'ignore',
        'ipc',
      ],
    },
  );
  io.onStage(stage);
  return new Promise((resolve) => {
    let timer;
    let signalRequests = 0;
    const maxSignalRequests = invocation.check == null ? 1 : 2;
    let answered = false;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      io.onStage(null);
      if (!answered) io.failStage();
      resolve();
    };
    const send = (message) =>
      stage.send(message, (error) => {
        if (error != null) stage.kill('SIGKILL');
      });
    stage.on('message', (message) => {
      if (settled) return;
      if (
        message?.kind === 'signal' &&
        !answered &&
        signalRequests < maxSignalRequests
      ) {
        signalRequests += 1;
        send({ kind: 'signal-state', aborted: io.signal().aborted });
      } else if (message?.kind === 'envelope' && !answered) {
        answered = io.envelope(message.line);
        if (answered)
          timer = setTimeout(() => {
            io.log('dispose-timeout');
            stage.kill('SIGKILL');
          }, DISPOSAL_MS);
      } else if (message?.kind === 'log') {
        // The child's log vocabulary is smaller than the supervisor's.
        if (
          ['dispose-failed', 'dispose-timeout', 'internal-error'].includes(
            message.event,
          )
        )
          io.log(message.event);
      }
    });
    stage.once('close', finish);
    stage.once('disconnect', () => {
      if (!answered) stage.kill('SIGKILL');
    });
    stage.once('error', () => {
      if (stage.pid == null) finish();
      else stage.kill('SIGKILL');
    });
    send({ kind: 'invocation', invocation });
  });
}

export async function execute(args, io) {
  const invocation = parseInvocation(args);
  if (invocation.failure != null)
    io.envelope(JSON.stringify(invocation.failure));
  else if (invocation.standalone) {
    try {
      await runStage(args, invocation, io);
    } catch {
      io.failStage();
    }
  } else await runInvocation(invocation, io);
}
