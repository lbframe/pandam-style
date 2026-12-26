#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fallback from '../lib/transport-fallback.js';
import { logRecord, parseEnvelope, takeStreams, writeLine } from './streams.js';

const writers = takeStreams(process.stdout, process.stderr);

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

let writeResult;
let outputStatus = 26;
let statuses;
function envelope(line) {
  if (writeResult != null) return false;
  const value = parseEnvelope(line);
  if (value == null) return false;
  outputStatus =
    typeof value.outcome === 'string' &&
    Object.hasOwn(statuses ?? {}, value.outcome)
      ? statuses[value.outcome]
      : 29;
  writeResult = writeLine(writers.stdout, line);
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
    await writeLine(writers.stderr, logRecord('pandamstyle-agent', event));
  process.exit(outputStatus);
}

void main();
