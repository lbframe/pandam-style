#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fallback from '../lib/transport-fallback.js';

const stdout = process.stdout;
const stderr = process.stderr;
const writeStdout = stdout.write.bind(stdout);
const writeStderr = stderr.write.bind(stderr);
for (const stream of [stdout, stderr]) {
  stream.write = (_chunk, encoding, callback) => {
    const done = typeof encoding === 'function' ? encoding : callback;
    if (typeof done === 'function') queueMicrotask(done);
    return true;
  };
  stream.on('error', () => {});
}

const controller = new AbortController();
let stage;
function cancel(signal) {
  if (!controller.signal.aborted) {
    controller.abort();
    return;
  }
  stage?.kill('SIGKILL');
  process.removeListener('SIGINT', cancel);
  process.removeListener('SIGTERM', cancel);
  process.kill(process.pid, signal);
}
process.on('SIGINT', cancel);
process.on('SIGTERM', cancel);

const EVENTS = new Set([
  'sdk-load-failed',
  'internal-error',
  'stage-failed',
  'stdout-write-failed',
  'dispose-failed',
  'dispose-timeout',
  'log-truncated',
]);
const events = [];
let truncated = false;
function log(event) {
  if (!EVENTS.has(event)) return;
  if (events.length < 8) events.push(event);
  else truncated = true;
}

function write(send, line) {
  return new Promise((resolve) => {
    try {
      send(line + '\n', (error) => resolve(error == null));
    } catch {
      resolve(false);
    }
  });
}

let writeResult;
let outputStatus = 26;
let statuses;
function envelope(line) {
  if (writeResult != null || typeof line !== 'string' || /[\r\n]/.test(line))
    return false;
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return false;
  }
  if (value == null || typeof value !== 'object' || Array.isArray(value))
    return false;
  outputStatus =
    typeof value.outcome === 'string' &&
    Object.hasOwn(statuses ?? {}, value.outcome)
      ? statuses[value.outcome]
      : 29;
  writeResult = write(writeStdout, line);
  return true;
}

function fail(event) {
  log(event);
  if (envelope(fallback)) outputStatus = 26;
}

async function main() {
  let execute;
  try {
    ({ execute, EXIT_STATUS: statuses } = await import('../src/cli.js'));
  } catch {
    fail('sdk-load-failed');
  }
  if (execute != null) {
    try {
      await execute(process.argv.slice(2), {
        signal: () => controller.signal,
        onStage: (child) => {
          stage = child;
        },
        envelope,
        log,
        failStage: () => fail('stage-failed'),
      });
    } catch {
      fail('internal-error');
    }
  }
  if (writeResult == null) fail('internal-error');
  if (!(await writeResult)) {
    events.length = 0;
    truncated = false;
    log('stdout-write-failed');
    outputStatus = 28;
  }
  if (truncated) events[7] = 'log-truncated';
  for (const event of events)
    await write(
      writeStderr,
      JSON.stringify({
        log: 'pandamstyle-agent',
        v: 1,
        event,
        errorClass: 'Error',
        code: null,
        frames: [],
        framesDropped: 0,
      }),
    );
  process.exit(outputStatus);
}

void main();
