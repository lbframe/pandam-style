/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { connect, createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(import.meta.url);
export const captureTimeout = 5000;

export function processStat(pid) {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  const [state, parent, group, session] = stat
    .slice(stat.lastIndexOf(')') + 2)
    .split(' ');
  return {
    state,
    parent: Number(parent),
    group: Number(group),
    session: Number(session),
  };
}

function assertGroup(leader) {
  const { group, session } = processStat('self');
  assert.equal(group, leader, 'capture group');
  assert.equal(session, leader, 'capture session');
}

async function watch(socketPath, leader) {
  assertGroup(leader);
  process.on('SIGHUP', () => {});
  const control = connect(socketPath);
  await once(control, 'connect');
  const stop = () => {
    // The watcher is still a member of the verified group. The kernel selects
    // that group at signal delivery, including when its leader has exited.
    assertGroup(leader);
    process.kill(0, 'SIGKILL');
  };
  control.once('end', stop);
  control.once('error', stop);
  process.send('ready', (error) => {
    if (error) stop();
    else process.disconnect();
  });
}

async function startWatcher(socketPath, leader) {
  assertGroup(leader);
  const watcher = spawn(
    process.execPath,
    [helper, 'watch', socketPath, String(leader)],
    { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
  );
  let ready = false;
  watcher.once('message', (message) => {
    ready = message === 'ready';
  });
  await once(watcher, 'disconnect');
  assert(ready, 'capture watcher must connect before starting the command');
  watcher.unref();
}

async function launch(socketPath, collectorGroup, role, command, args) {
  assertGroup(process.pid);
  assert.notEqual(process.pid, collectorGroup, 'collector group isolation');
  // script waits for children. Reparent the watcher before exec while leaving
  // it in this group, so script can finish while the watcher awaits EOF.
  const starter = spawn(
    process.execPath,
    [helper, 'start', socketPath, String(process.pid)],
    { stdio: 'ignore' },
  );
  const [status] = await once(starter, 'exit');
  assert.equal(status, 0, 'capture watcher must be ready');

  if (role === 'pipe' || role === 'inner-pty') {
    if (process.env.PMS_CAPTURE_NODE_OPTIONS !== undefined)
      process.env.NODE_OPTIONS = process.env.PMS_CAPTURE_NODE_OPTIONS;
    delete process.env.PMS_CAPTURE_NODE_OPTIONS;
    delete process.env.PMS_CAPTURE_OUTER_TTY;
  }
  // Keep the session leader's PID and the command's status and descriptors.
  process.execve(
    '/bin/sh',
    ['/bin/sh', '-c', 'exec "$@"', 'capture', command, ...args],
    process.env,
  );
}

function quote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function collect(args, options, onSpawn) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, options);
    const stdout = [];
    const stderr = [];
    const deadline = setTimeout(() => {
      reject(new Error(`capture exceeded ${captureTimeout} ms`));
      child.stdout.destroy();
      child.stderr.destroy();
    }, captureTimeout);
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.once('error', (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    child.once('close', (status, signal) => {
      clearTimeout(deadline);
      resolve({
        status,
        signal,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
      });
    });
    onSpawn?.(child.pid);
  });
}

async function closeCapture(server, connections, directory) {
  try {
    if (server.listening) {
      const closed = once(server, 'close');
      server.close();
      for (const socket of connections) socket.end();
      const drain = setTimeout(() => {
        for (const socket of connections) socket.destroy();
      }, 500);
      try {
        await closed;
      } finally {
        clearTimeout(drain);
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

export async function capture(
  command,
  args,
  { tty = false, overrides = {}, onSpawn } = {},
) {
  const env = { ...process.env };
  for (const key of ['TERM', 'FORCE_COLOR', 'NO_COLOR', 'NODE_OPTIONS'])
    delete env[key];
  Object.assign(env, overrides);
  env.PMS_CAPTURE_NODE_OPTIONS = env.NODE_OPTIONS;
  delete env.NODE_OPTIONS;
  const options = { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true };

  // The collector alone owns the sending ends. Each watcher connects after
  // spawn, and its temporary readiness IPC closes before the payload starts.
  const directory = fs.mkdtempSync('agent-capture-');
  const socketPath = path.join(directory, 'control');
  const connections = new Set();
  const server = createServer((socket) => {
    connections.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => connections.delete(socket));
  });
  let failure;
  try {
    server.listen(socketPath);
    await once(server, 'listening');
    const launcher = [
      helper,
      'launch',
      socketPath,
      String(processStat('self').group),
    ];
    if (!tty)
      return await collect(
        [...launcher, 'pipe', command, ...args],
        options,
        onSpawn,
      );

    // The outer PTY supplies fd 2. Open that slave in the inner command
    // and send the inner PTY's master output to a private file.
    // script's own stderr stays on a third channel reserved for harness errors.
    const payload = [
      process.execPath,
      ...launcher,
      'inner-pty',
      command,
      ...args,
    ];
    env.SHELL = '/bin/sh';
    const innerCommand = `stty raw -echo && exec ${payload.map(quote).join(' ')} 2>"$PMS_CAPTURE_OUTER_TTY"`;
    const outer = [
      process.execPath,
      ...launcher,
      'outer-pty',
      'script',
      '-qefc',
      innerCommand,
      '/dev/null',
    ];
    const stdoutPath = path.join(directory, 'stdout');
    const outerCommand = `stty raw -echo && PMS_CAPTURE_OUTER_TTY=$(tty) && export PMS_CAPTURE_OUTER_TTY && exec ${outer.map(quote).join(' ')} </dev/null >${quote(stdoutPath)}`;
    const result = await collect(
      [...launcher, 'script', 'script', '-qefc', outerCommand, '/dev/null'],
      options,
      onSpawn,
    );
    assert.deepEqual(result.stderr, Buffer.alloc(0), 'script diagnostics');
    return {
      ...result,
      stdout: fs.readFileSync(stdoutPath),
      stderr: result.stdout,
    };
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await closeCapture(server, connections, directory).catch((error) => {
      if (!failure) throw error;
      if (failure instanceof Error) failure.cause ??= error;
    });
  }
}

async function main() {
  const [action, socketPath, group, role, command, ...args] =
    process.argv.slice(2);
  if (action === 'watch') await watch(socketPath, Number(group));
  else if (action === 'start') await startWatcher(socketPath, Number(group));
  else {
    assert.equal(action, 'launch');
    await launch(socketPath, Number(group), role, command, args);
  }
}

if (process.argv[1] === helper) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
