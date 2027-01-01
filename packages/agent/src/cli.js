/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEnvelope } from '../bin/streams.js';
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
    // Given once the process has closed: a caller that goes on at the answer can
    // then start a server, which needs the output lease of this process.
    let answer = null;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      io.onStage(null);
      if (answer === null || !io.envelope(answer)) io.failStage();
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
        answer === null &&
        signalRequests < maxSignalRequests
      ) {
        signalRequests += 1;
        send({ kind: 'signal-state', aborted: io.signal().aborted });
      } else if (message?.kind === 'envelope' && answer === null) {
        if (parseEnvelope(message.line) === null) return;
        answer = message.line;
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
      if (answer === null) stage.kill('SIGKILL');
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
