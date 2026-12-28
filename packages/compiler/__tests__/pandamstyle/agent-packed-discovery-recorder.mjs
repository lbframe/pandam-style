/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { errorMonitor, once } from 'node:events';
import fs from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

const { PMS_DISCOVERY_TRACE: trace, PMS_DISCOVERY_CONTROL: control } =
  process.env;
const open = process.env.PMS_DISCOVERY_OPEN === '1';
const signals = new Set(['SIGINT', 'SIGTERM']);

export function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// Ready identities are JSON objects. Keep the trace to one digest while
// ignoring object key order, including within the nested identities.
export function digestIdentities(identities) {
  const json = JSON.stringify(identities, (_key, value) =>
    value != null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
  return createHash('sha256').update(json).digest('hex');
}

function record(...event) {
  fs.appendFileSync(trace, JSON.stringify({ pid: process.pid, event }) + '\n');
}

function wrap(target, method, before) {
  const original = target[method];
  target[method] = function (...args) {
    before.apply(this, args);
    return original.apply(this, args);
  };
}

function recordOpenChild(child, stdio) {
  record('stdio', stdio);
  child.once('spawn', () => record('child-start', child.pid));
  child.on('message', (message) => {
    const bytes =
      message?.kind === 'envelope' && typeof message.line === 'string'
        ? createHash('sha256').update(message.line).digest('hex')
        : null;
    record('child-message', message?.kind ?? null, bytes);
  });
  child.once('exit', (status, signal) =>
    record('child-exit', child.pid, status, signal),
  );
  child.once('close', (status, signal) =>
    record('child-close', child.pid, status, signal),
  );
}

function recordEffects() {
  wrap(
    childProcess.ChildProcess.prototype,
    'spawn',
    function ({ file, args, detached, stdio }) {
      record('spawn', file, args, detached);
      if (open) recordOpenChild(this, stdio);
    },
  );
  for (const method of ['spawnSync', 'execSync', 'execFileSync'])
    wrap(childProcess, method, (command, args) =>
      record(method, command, Array.isArray(args) ? args : []),
    );
  syncBuiltinESMExports();

  createHook({
    init(id, type) {
      if (type === 'WORKER' || type === 'PROCESSWRAP') record(type);
    },
  }).enable();
  wrap(net.Server.prototype, 'listen', function (input) {
    const address = input?.path ?? input;
    record('listen', address);
    if (open && typeof address === 'string' && address.startsWith('\0')) {
      this.once('listening', () => {
        record('lease-listening', address);
        this.once('close', () => record('lease-close', address));
      });
      this.once(errorMonitor, (error) =>
        record('lease-error', address, error.code),
      );
    }
  });
  wrap(net.Socket.prototype, 'connect', (input) => {
    const address = Array.isArray(input) ? input[0] : input;
    const target = address?.path ?? address;
    let resolved = null;
    if (typeof target === 'string') {
      try {
        // Resolve /proc/self/fd in the connecting process, while the
        // runtime directory is still pinned. Do not copy its path to the trace.
        resolved = digest(fs.realpathSync.native(target));
      } catch {
        // An unresolved or non-filesystem endpoint cannot match the fixture.
      }
    }
    record('connect', resolved);
  });
  process.on('newListener', (event) => {
    if (signals.has(event)) record('signal-listener', event);
  });
  wrap(process, 'emit', (event) => {
    if (signals.has(event)) record('signal', event);
  });
}

function frameReader(direction, onFrame) {
  let pending = Buffer.alloc(0);
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const end = 4 + pending.readUInt32BE();
      if (pending.length < end) break;
      const frame = JSON.parse(pending.subarray(4, end));
      pending = pending.subarray(end);
      onFrame?.(frame);
      if (frame.t === 'request')
        record(direction, frame.t, frame.seq, frame.request);
      else if (frame.t === 'response')
        record(direction, frame.t, frame.seq, digest(frame.envelope));
      else if (frame.t === 'ready')
        record(
          direction,
          frame.t,
          frame.identities.sessionId,
          frame.grants,
          digestIdentities(frame.identities),
        );
      else record(direction, frame.t);
    }
  };
}

const startupPeer = Promise.withResolvers();
export const startupPeerClosed = startupPeer.promise;

function recordOwnerWire() {
  let firstPeer = true;
  wrap(net.Server.prototype, 'emit', (event, socket) => {
    if (event !== 'connection') return;
    const startup = firstPeer;
    firstPeer = false;
    record('accept');
    let requestId;
    let sessionId;
    socket.on(
      'data',
      frameReader('received', (frame) => {
        if (frame.t === 'request') requestId = frame.request?.requestId;
      }),
    );
    wrap(
      socket,
      'write',
      frameReader('sent', (frame) => {
        if (frame.t === 'ready') sessionId = frame.identities.sessionId;
      }),
    );
    socket.once('close', () => {
      record('peer-closed');
      if (startup) startupPeer.resolve();
      if (process.connected && (requestId != null || sessionId != null))
        process.send({ peerClosed: true, requestId, sessionId });
    });
  });
}

// The packed bin and SDK run normally. Interpose the exported factory and
// forward calls to the original workspace from the same tarball.
export function spyWorkspace(create, args) {
  if (open) record('workspace', args);
  else record('workspace');
  const workspace = create(...args);
  let minted;
  async function dispatch(frame, ...options) {
    record('dispatch', frame);
    if (open) {
      const [dispatchOptions] = options;
      record(
        'dispatch-options',
        options.length,
        Object.keys(dispatchOptions ?? {}).sort(),
        minted != null && dispatchOptions?.capability === minted,
        dispatchOptions?.signal instanceof AbortSignal
          ? dispatchOptions.signal.aborted
          : null,
      );
    }
    const answer = await workspace.dispatch(frame, ...options);
    let identity = digest(answer);
    if (frame.requestId == null && answer.outcome === 'success') {
      if (frame.operation === 'session.attach')
        identity = {
          identities: digestIdentities(answer.identities),
          grants: answer.result.granted,
        };
      if (frame.operation === 'session.open')
        identity = {
          identities: digestIdentities(answer.identities),
          result: digestIdentities(answer.result),
        };
    }
    record('answer', frame.operation, answer.outcome, identity);
    return answer;
  }
  return {
    ...workspace,
    mintCapability(...args) {
      if (control === 'grant') {
        const [options] = args;
        args[0] = { ...options, grants: [...options.grants, 'load-config'] };
      }
      const [options] = args;
      const grants = Object.getOwnPropertyDescriptor(
        options ?? {},
        'grants',
      )?.value;
      // Record only the grant names from the effective call. Malformed
      // arguments stay distinguishable without serializing authority objects.
      record(
        'mint-capability',
        args.length === 1 &&
          Array.isArray(grants) &&
          Reflect.ownKeys(options).length === 1
          ? grants.map((grant) => (typeof grant === 'string' ? grant : null))
          : null,
      );
      return (minted = workspace.mintCapability(...args));
    },
    ...(open
      ? {
          async dispose() {
            record('dispose');
            await workspace.dispose();
            record('disposed');
          },
        }
      : {}),
    async dispatch(frame, ...options) {
      await planted;
      const answer = await dispatch(frame, ...options);
      if (control === 'dispatch' && frame.operation === 'session.attach')
        await dispatch(
          { ...frame, operation: 'protocol.operations', input: {} },
          ...options,
        );
      if (control === 'forward' && frame.operation !== 'session.attach')
        await dispatch(frame, ...options);
      return answer;
    },
  };
}

function recordClientDispatch() {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const target = nextResolve(specifier, context);
      if (specifier !== '@pandamstyle/compiler/agent/client') return target;
      const url = JSON.stringify(target.url);
      const wrapper = `
        import { spyWorkspace } from ${JSON.stringify(import.meta.url)};
        import { createWorkspaceBinding as create } from ${url};
        export * from ${url};
        export function createWorkspaceBinding(...args) {
          return spyWorkspace(create, args);
        }
      `;
      return {
        url: 'data:text/javascript,' + encodeURIComponent(wrapper),
        shortCircuit: true,
      };
    },
  });
}

async function plantEffect() {
  if (control === 'config')
    await import(pathToFileURL(process.env.PMS_DISCOVERY_CONFIG).href);
  if (control === 'requested-config')
    await import(pathToFileURL(process.env.PMS_DISCOVERY_REQUESTED).href);
  if (control === 'spawn') {
    const child = childProcess.spawn(process.execPath, ['-e', ''], {
      detached: true,
      env: { ...process.env, NODE_OPTIONS: '' },
      stdio: 'ignore',
    });
    assert.deepEqual(await once(child, 'exit'), [0, null]);
  }
  if (control === 'spawn-sync') {
    const child = childProcess.spawnSync(process.execPath, ['-e', ''], {
      env: { ...process.env, NODE_OPTIONS: '' },
    });
    assert.equal(child.status, 0);
  }
  if (control === 'worker') {
    const worker = new Worker('', { eval: true, execArgv: [], env: {} });
    assert.deepEqual(await once(worker, 'exit'), [0]);
  }
  if (control === 'lease') {
    const server = net.createServer();
    server.listen({
      path: '\0' + process.env.PMS_DISCOVERY_LEASE.slice(1),
      exclusive: true,
    });
    await once(server, 'listening');
    server.close();
    await once(server, 'close');
  }
  if (control === 'write') {
    const target = path.join(process.env.TMPDIR, 'transient-control');
    fs.writeFileSync(target, '', { flag: 'wx' });
    fs.unlinkSync(target);
  }
}

let planted;
if (trace != null) {
  record('preload', process.argv[1] ?? null);
  if (open) process.once('exit', (status) => record('process-exit', status));
  recordEffects();
  if (process.env.PMS_DISCOVERY_ROLE === 'owner') recordOwnerWire();
  else recordClientDispatch();
  planted = plantEffect();
}
