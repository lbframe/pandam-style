#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { logRecord, takeStreams, writeLine } from './streams.js';

// stdout carries MCP messages only. The two writers taken here are the only
// ways to the caller's descriptors.
const writers = takeStreams(process.stdout, process.stderr);

const controller = new AbortController();
function stop(signal) {
  if (!controller.signal.aborted) {
    controller.abort();
    return;
  }
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  process.kill(process.pid, signal);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

const EVENTS = new Set([
  'sdk-load-failed',
  'launch-refused',
  'message-rejected',
  'internal-error',
  'stage-failed',
  'stdout-write-failed',
  'dispose-failed',
  'dispose-timeout',
]);
const MAX_RECORDS = 64;
let records = 0;
let flushed = Promise.resolve();
function log(event) {
  if (!EVENTS.has(event) || records > MAX_RECORDS) return;
  records += 1;
  flushed = writeLine(
    writers.stderr,
    logRecord(
      'pandamstyle-agent-mcp',
      records > MAX_RECORDS ? 'log-truncated' : event,
    ),
  );
}

async function main() {
  let serve;
  try {
    ({ serve } = await import('../src/mcp/server.js'));
  } catch {
    log('sdk-load-failed');
    return 26;
  }
  try {
    const served = await serve(process.argv.slice(2), {
      stdin: process.stdin,
      write: writers.stdout,
      stop: controller.signal,
      log,
    });
    if (served) return 0;
    log('launch-refused');
    return 20;
  } catch {
    log('internal-error');
    return 26;
  }
}

void main().then(async (status) => {
  await flushed;
  process.exit(status);
});
