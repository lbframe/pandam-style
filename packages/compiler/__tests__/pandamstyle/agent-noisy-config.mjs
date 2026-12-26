/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeSync } from 'node:fs';
import { Server } from 'node:net';

const { PMS_NOISE_TRACE, PMS_NOISE_LEASE, PMS_NOISE_CASE } = process.env;

function record(event) {
  appendFileSync(PMS_NOISE_TRACE, JSON.stringify(event) + '\n');
}

function leaseHeld() {
  return readFileSync('/proc/net/unix', 'utf8')
    .split('\n')
    .some((line) => line.endsWith(' ' + PMS_NOISE_LEASE));
}

// Observe the compiler's kernel socket from the listening callback, with a
// write on each raw descriptor while the lease is live.
const listen = Server.prototype.listen;
Server.prototype.listen = function (...args) {
  if (args[0]?.path === '\0' + PMS_NOISE_LEASE.slice(1)) {
    this.once('listening', () => {
      record({ leaseAtWrite: leaseHeld() });
      writeSync(1, 'pms-config-noise:lease:fs.writeSync.1:end\n');
      writeSync(2, 'pms-config-noise:lease:fs.writeSync.2:end\n');
    });
  }
  return Reflect.apply(listen, this, args);
};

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
    ['console.countReset', () => console.countReset(marker('console.count'))],
    ['console.group', (text) => console.group(text)],
    ['console.groupEnd', () => console.groupEnd()],
    ['console.groupCollapsed', (text) => console.groupCollapsed(text)],
    ['console.groupEnd', () => console.groupEnd()],
    ['console.table', (text) => console.table([{ text }])],
    ['console.time', () => console.time(marker('console.timeLog'))],
    ['console.timeLog', (text) => console.timeLog(text)],
    ['console.time', () => console.time(marker('console.timeEnd'))],
    ['console.timeEnd', (text) => console.timeEnd(text)],
    ['console.clear', () => console.clear()],
    ['console.context', (text) => console.context(text)],
    ['console.createTask', (text) => console.createTask(text).run(() => {})],
    ['console.profile', (text) => console.profile(text)],
    ['console.profileEnd', () => console.profileEnd(marker('console.profile'))],
    ['console.timeStamp', (text) => console.timeStamp(text)],
    ['stdout.write', (text) => process.stdout.write(text + '\n')],
    ['stderr.write', (text) => process.stderr.write(text + '\n')],
    ['fs.writeSync.1', (text) => writeSync(1, text + '\n')],
    ['fs.writeSync.2', (text) => writeSync(2, text + '\n')],
    ['emitWarning', (text) => process.emitWarning(text)],
  ]) {
    write(marker(name));
    record({ moment, name });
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
  Server.prototype.listen = listen;
  record({ leaseAtExit: leaseHeld() });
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
    engineOptions: { propertyValidationMode: 'silent' },
  };
}
