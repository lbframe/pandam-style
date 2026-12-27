/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Project code runs in this process with its output descriptors disconnected
// from the caller. The parent owns signals and every published byte.
function discardWrite(_chunk, encoding, callback) {
  const done = typeof encoding === 'function' ? encoding : callback;
  if (typeof done === 'function') queueMicrotask(done);
  return true;
}
process.stdout.write = discardWrite;
process.stderr.write = discardWrite;

process.on('SIGINT', () => {});
process.on('SIGTERM', () => {});
// process.exit() waits for a pending native read from inherited stdin.
process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'));

const send = (message) =>
  new Promise((resolve, reject) => {
    process.send(message, (error) => {
      if (error == null) resolve();
      else reject(error);
    });
  });

async function signal() {
  const state = new Promise((resolve) => {
    process.once('message', (message) => {
      resolve(
        message?.kind === 'signal-state' && message.aborted
          ? AbortSignal.abort()
          : new AbortController().signal,
      );
    });
  });
  await send({ kind: 'signal' });
  return state;
}

process.once('message', async (message) => {
  if (message?.kind !== 'invocation') process.exit(1);
  // A host reads its configuration from the project directory.
  if (message.invocation.sessionInput.config == null)
    try {
      process.chdir(message.invocation.projectDir);
    } catch {
      // The SDK answers for a directory that is not there.
    }
  try {
    const { runInvocation } = await import('./run.js');
    await runInvocation(message.invocation, {
      signal,
      envelope: (line) => send({ kind: 'envelope', line }),
      log: (event) => send({ kind: 'log', event }),
    });
    process.exit(0);
  } catch {
    process.exit(1);
  }
});
