/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeSync } from 'node:fs';

const { PMS_NOISE_TRACE, PMS_NOISE_LEASE, PMS_NOISE_CASE } = process.env;

function record(event) {
  appendFileSync(PMS_NOISE_TRACE, JSON.stringify(event) + '\n');
}

function noisy(moment) {
  const marker = (name) => `pms-config-noise:${moment}:${name}:end`;
  for (const [name, write] of [
    ['console.log', (text) => console.log(text)],
    ['console.info', (text) => console.info(text)],
    ['console.debug', (text) => console.debug(text)],
    ['console.warn', (text) => console.warn(text)],
    ['console.error', (text) => console.error(text)],
    ['console.dir', (text) => console.dir(text)],
    ['console.dirxml', (text) => console.dirxml(text)],
    ['console.trace', (text) => console.trace(text)],
    ['console.assert', (text) => console.assert(false, text)],
    ['console.count', (text) => console.count(text)],
    [
      'console.group',
      (text) => {
        console.group(text);
        console.groupEnd();
      },
    ],
    [
      'console.groupCollapsed',
      (text) => {
        console.groupCollapsed(text);
        console.groupEnd();
      },
    ],
    ['console.table', (text) => console.table([{ text }])],
    [
      'console.timeLog',
      (text) => {
        console.time(text);
        console.timeLog(text);
      },
    ],
    [
      'console.timeEnd',
      (text) => {
        console.time(text);
        console.timeEnd(text);
      },
    ],
    ['stdout.write', (text) => process.stdout.write(text + '\n')],
    ['stderr.write', (text) => process.stderr.write(text + '\n')],
    ['fs.writeSync.1', (text) => writeSync(1, text + '\n')],
    ['fs.writeSync.2', (text) => writeSync(2, text + '\n')],
  ]) {
    write(marker(name));
    record({ moment, name });
  }
  if (moment !== 'exit') {
    process.emitWarning(marker('emitWarning'));
    record({ moment, name: 'emitWarning' });
  }

  const child = spawnSync(
    process.execPath,
    [
      '-e',
      `const { writeSync } = require('node:fs');
     writeSync(1, process.argv[1] + '\\n');
     writeSync(2, process.argv[2] + '\\n');`,
      marker('child.1'),
      marker('child.2'),
    ],
    { stdio: 'inherit', timeout: 1000, killSignal: 'SIGKILL' },
  );
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.equal(child.status, 0);
  record({ moment, name: 'child.1' });
  record({ moment, name: 'child.2' });
}

record({ pid: process.pid });
process.on('exit', () => {
  const lease = readFileSync('/proc/net/unix', 'utf8')
    .split('\n')
    .some((line) => line.endsWith(' ' + PMS_NOISE_LEASE));
  record({ leaseAtExit: lease });
  noisy('exit');
});

noisy('import');
const ticks = new Promise((resolve) => {
  let count = 0;
  const timer = setInterval(() => {
    noisy(`timer-${++count}`);
    if (count === 2) {
      clearInterval(timer);
      resolve();
    }
  }, 1);
});

export default async function config() {
  noisy('function');
  await ticks;
  if (PMS_NOISE_CASE === 'config-throws') {
    throw new Error('pms-config-noise:config-throws:end');
  }
  return {
    definition: '../_shared/design.pms.config.mjs',
    roots: ['src'],
    outDir: 'generated',
    engineOptions: { propertyValidationMode: 'warn' },
  };
}
