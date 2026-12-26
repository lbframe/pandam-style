/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

/** Every process of a check inherits this variable with a random value. */
export const RUN_VARIABLE = 'PANDAMSTYLE_CHECK_RUN';

const ENDING_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const SWEEP_PAUSE_MS = 10;
const OUTPUT_GRACE_MS = 1000;

function readProcess(pid) {
  try {
    // The name in parentheses can hold any character, so read from its end.
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'latin1');
    const [state, parent, group] = stat
      .slice(stat.lastIndexOf(')') + 2)
      .split(' ');
    return state === 'Z' || state === 'X'
      ? null
      : { pid, parent: Number(parent), group: Number(group) };
  } catch {
    return null;
  }
}

function hasMark(pid, mark) {
  try {
    return fs
      .readFileSync(`/proc/${pid}/environ`, 'latin1')
      .split('\0')
      .includes(`${RUN_VARIABLE}=${mark}`);
  } catch {
    return false;
  }
}

/** The live processes of one check: its group, its mark, their descendants. */
export function processesOf({ group, mark }) {
  let names;
  try {
    names = fs.readdirSync('/proc');
  } catch {
    return [];
  }
  const processes = names
    .filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid)
    .map((name) => readProcess(Number(name)))
    .filter((entry) => entry != null);
  const found = new Set(
    processes
      .filter((entry) => entry.group === group || hasMark(entry.pid, mark))
      .map((entry) => entry.pid),
  );
  for (let size = -1; size !== found.size; ) {
    size = found.size;
    for (const { pid, parent } of processes)
      if (found.has(parent)) found.add(pid);
  }
  return [...found];
}

function killAll(target) {
  const found = processesOf(target);
  for (const pid of found) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // It ended since.
    }
  }
  return found.length;
}

/** Resolves when no process of the check is left. */
async function endAll(target) {
  while (killAll(target) > 0) await delay(SWEEP_PAUSE_MS);
}

/**
 * Kills the check when this process ends without closing its server. The signal
 * then does what it does between two checks. The tools of a host can end the
 * process only when they find no other listener, so this one runs first and is
 * gone when they look. A signal that nobody else handles is sent again.
 */
function guardExit(target) {
  const onExit = () => killAll(target);
  const onSignal = (signal) => {
    leaveSignals();
    killAll(target);
    if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
  };
  function leaveSignals() {
    for (const signal of ENDING_SIGNALS) process.off(signal, onSignal);
  }
  process.on('exit', onExit);
  for (const signal of ENDING_SIGNALS)
    process.prependListener(signal, onSignal);
  return () => {
    leaveSignals();
    process.off('exit', onExit);
  };
}

/**
 * Starts one program without a shell, in its own process group, and resolves
 * once it and everything it started are gone. Never rejects.
 */
export async function runProgram({
  file,
  args,
  cwd,
  env,
  mark,
  signal,
  write,
}) {
  if (signal.aborted) return { started: false, exitCode: null };
  let child;
  try {
    child = spawn(file, args, {
      cwd,
      env: { ...env, [RUN_VARIABLE]: mark },
      detached: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return { started: false, exitCode: null };
  }
  const closed = new Promise((resolve) => child.once('close', resolve));
  const ended = new Promise((resolve) => {
    child.once('error', () => resolve({ started: false, exitCode: null }));
    child.once('exit', (exitCode) => resolve({ started: true, exitCode }));
  });
  if (child.pid === undefined) return ended;
  const target = { group: child.pid, mark };
  const release = guardExit(target);
  for (const channel of ['stdout', 'stderr']) {
    child[channel].on('data', (chunk) => write(channel, chunk));
    child[channel].on('error', () => {});
  }
  const onAbort = () => killAll(target);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const result = await ended;
    await endAll(target);
    // Nobody holds the pipes any more. What they still have is read first.
    await Promise.race([
      closed,
      delay(OUTPUT_GRACE_MS, undefined, { ref: false }),
    ]);
    return result;
  } finally {
    signal.removeEventListener('abort', onAbort);
    child.stdout.destroy();
    child.stderr.destroy();
    release();
  }
}
