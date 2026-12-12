/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { appendFileSync } from 'node:fs';

function witness(line) {
  appendFileSync(process.env.PMS_OUTPUT_TRACE, line + '\n');
}

function attemptWrites(phase) {
  for (const [name, send] of [
    ['console.log', (text) => console.log(text)],
    ['stdout.write', (text) => process.stdout.write(text + '\n')],
    ['console.error', (text) => console.error(text)],
    ['stderr.write', (text) => process.stderr.write(text + '\n')],
  ]) {
    const text = `pms-output-probe:${phase}:${name}`;
    send(text);
    witness('attempt:' + text);
  }
}

// The bin installs its signal handlers after replacing both writers and
// before importing the CLI. This observes that point in the bin itself.
function onStartup(event) {
  if (event !== 'SIGINT') return;
  process.removeListener('newListener', onStartup);
  attemptWrites('startup');
}
process.on('newListener', onStartup);

// The bin saves this writer before installing its stream replacements.
// Mark completion of its actual stdout write on an independent channel.
const write = process.stdout.write;
let flushed = false;
process.stdout.write = function (chunk, ...args) {
  const callback = args.at(-1);
  if (
    typeof chunk === 'string' &&
    chunk.startsWith('{') &&
    typeof callback === 'function'
  ) {
    args[args.length - 1] = (error) => {
      callback(error);
      if (error == null) {
        flushed = true;
        witness('stdout-flushed');
        attemptWrites('post-flush');
      }
    };
  }
  return write.call(this, chunk, ...args);
};

const exit = process.exit.bind(process);
let exitRequested = false;
let exitCode;
const timer = setInterval(() => {
  if (exitRequested) {
    attemptWrites('shutdown-timer');
    clearInterval(timer);
    exit(exitCode);
  } else if (flushed) {
    attemptWrites('live-timer');
  }
}, 1);
timer.unref();
// The live timer can write during disposal. Mark the exit request before
// keeping the timer alive for one final tick, even on a synchronous refusal.
process.exit = (code) => {
  witness('exit-requested');
  exitCode = code;
  exitRequested = true;
  timer.ref();
};
process.on('exit', () => attemptWrites('exit'));
