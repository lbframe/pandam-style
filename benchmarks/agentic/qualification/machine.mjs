/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// What a qualification does to stay out of the way of a shared machine
// (POLICY.v2.md section 7): it waits before an attempt while memory or disk
// is short, starts pairs only in the operator's time windows, stops between
// two pairs on request, and writes each of these in the run's journal.

import fs from 'node:fs';
import path from 'node:path';
import { inWindow } from '../runner/src/matrix.mjs';

export const STOPPED = 'stopped on request';

/** Memory the kernel can give without swapping (`MemAvailable`), in bytes. */
export function availableMemoryBytes(file = '/proc/meminfo') {
  const m = /^MemAvailable:\s+(\d+) kB$/m.exec(fs.readFileSync(file, 'utf8'));
  if (m == null) throw new Error(`${file} has no MemAvailable`);
  return Number(m[1]) * 1024;
}

/** Bytes an unprivileged process can still write under `dir`. */
export function freeDiskBytes(dir) {
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
}

/** Append-only journal of a run: one JSON object per line. */
export function openJournal(file, now = () => new Date()) {
  // A machine that stopped while writing left half a line: end it.
  if (fs.existsSync(file) && !/(^|\n)$/.test(fs.readFileSync(file, 'utf8')))
    fs.appendFileSync(file, '\n');
  return (type, fields = {}) =>
    fs.appendFileSync(
      file,
      `${JSON.stringify({ at: now().toISOString(), type, ...fields })}\n`,
    );
}

export function readJournal(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        return line === '' ? [] : [JSON.parse(line)];
      } catch {
        // The last line of a run that lost its machine.
        return [];
      }
    });
}

/**
 * One runner per run root at a time: a second one would sweep the containers
 * and the working files of the first (POLICY.md section 9, finding 1).
 * Returns the release function; the lock of a dead process is taken over.
 */
export function lockRunner(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let i = 0; i < 2; i += 1)
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => fs.rmSync(file, { force: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(fs.readFileSync(file, 'utf8'));
      let alive = pid > 0;
      if (alive)
        try {
          process.kill(pid, 0);
        } catch (e) {
          alive = e.code === 'EPERM';
        }
      if (alive)
        throw Object.assign(
          new Error(
            `another qualification is running (pid ${pid}); if that process is something else, remove ${file}`,
          ),
          { code: 'locked' },
        );
      fs.rmSync(file, { force: true });
    }
  throw new Error(`${file} cannot be taken`);
}

/**
 * Waits until nothing holds the next attempt, and records the wait.
 *
 * @param {object} input
 * @param {object} input.machine `minAvailableMemoryBytes`,
 *   `minFreeDiskBytes`, `pollSeconds`
 * @param {string} input.root the run directory, whose file system is measured
 * @param {string[]} input.timeWindows
 * @param {() => boolean} input.stopRequested
 * @param {Function} input.journal see `openJournal`
 * @param {{now: Function, sleep: Function}} input.clock
 * @param {object} [input.read] `memory()` and `disk()`, for tests
 */
export function machineGate({
  machine,
  root,
  timeWindows,
  stopRequested,
  journal,
  clock,
  read = {
    memory: () => availableMemoryBytes(),
    disk: () => freeDiskBytes(root),
  },
}) {
  /** Why the attempt has to wait now; empty when it can start. */
  const holds = ({ window }) => {
    const out = [];
    if (window && !inWindow(clock.now(), timeWindows)) out.push('time-window');
    if (read.memory() < machine.minAvailableMemoryBytes) out.push('memory');
    if (read.disk() < machine.minFreeDiskBytes) out.push('disk');
    return out;
  };
  /**
   * Null when the attempt can start, `STOPPED` when a stop was requested
   * while it waited. `window`: also wait for a time window (first arm only: a
   * pair that started is finished).
   */
  return async ({ window, ...what }) => {
    let reasons = holds({ window });
    if (reasons.length === 0) return null;
    const from = clock.now();
    const seen = new Set(reasons);
    let stopped = false;
    while (reasons.length > 0) {
      if (stopRequested()) {
        stopped = true;
        break;
      }
      await clock.sleep(machine.pollSeconds * 1000);
      reasons = holds({ window });
      for (const r of reasons) seen.add(r);
    }
    journal('wait', {
      ...what,
      reasons: [...seen],
      from: from.toISOString(),
      seconds: Math.round((clock.now() - from) / 1000),
      ...(stopped ? { ended: STOPPED } : {}),
    });
    return stopped ? STOPPED : null;
  };
}
