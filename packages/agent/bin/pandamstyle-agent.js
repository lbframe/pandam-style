#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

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

// Canonical bytes of the SDK's internalTransportError(), pinned by the
// package test so an import failure can still return a compiler envelope.
const fallback =
  '{"protocol":"pandamstyle-agent","protocolVersion":1,"outcome":"internal-error","identities":{},"result":null,"diagnostics":[{"schemaVersion":1,"code":"PMS_INTERNAL","severity":"error","phase":"agent","rule":"agent.internal-error","message":"Internal compiler error.","source":{"file":null,"line":null,"column":null,"endLine":null,"endColumn":null,"label":null},"location":{"file":null,"line":null,"column":null,"endLine":null,"endColumn":null,"label":null},"role":null,"context":{"reason":"unclassified","errorClass":"Error"},"expected":{"category":null,"visibility":null,"static":null,"domain":null},"candidates":[],"candidatesTotal":0,"candidatesTruncated":false,"candidatesQuery":{"method":"candidateTokens","category":null,"offset":0,"limit":32,"revision":null},"repair":{"kind":"unknown","applicable":false,"target":null,"expected":{"category":null,"visibility":null,"static":null,"domain":null},"reason":"no safe structured repair is available"},"autofix":null,"affectedRegion":{"file":null,"namespace":null,"property":null,"conditionPath":[]},"coverage":{"analysed":false,"origin":null,"failed":false},"revision":null}],"diagnosticsTotal":1,"diagnosticsTruncated":false,"failure":{"stage":"execution","reason":"unclassified","precondition":null,"capability":null,"retry":"never"},"references":[],"view":"compact","page":null,"withheld":[],"limits":{"maxResponseBytes":262144,"responseBytes":1435,"floor":76756,"frameMax":68564}}';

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
