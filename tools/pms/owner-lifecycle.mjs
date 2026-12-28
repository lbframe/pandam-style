/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { createWorkspaceBinding } from '@pandamstyle/compiler/agent/client';

async function descriptors(pid) {
  const dir = `/proc/${pid}/fd`;
  const targets = await Promise.all(
    (await fs.readdir(dir)).map((fd) =>
      fs.readlink(path.join(dir, fd)).catch((error) => {
        // The procfs enumeration or an unrelated transient fd may have closed.
        if (error.code !== 'ENOENT') throw error;
        return null;
      }),
    ),
  );
  return targets.filter((target) => target !== null);
}

async function endpointListeners(endpoint) {
  return (await fs.readFile('/proc/net/unix', 'utf8'))
    .split('\n')
    .map((line) => line.trim().split(/\s+/, 8))
    .filter(
      (fields) =>
        fields[3] === '00010000' && fields[7]?.endsWith('/' + endpoint),
    )
    .map((fields) => `socket:[${fields[6]}]`);
}

async function connect(runtimeDir, endpoint) {
  // Use a short path even when TMPDIR makes the real path exceed sun_path.
  const dir = await fs.open(runtimeDir, 'r');
  try {
    const socket = net.createConnection(`/proc/self/fd/${dir.fd}/${endpoint}`);
    const closed = new Promise((resolve) => socket.once('close', resolve));
    try {
      await once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    } finally {
      socket.destroy();
      await closed;
    }
  } finally {
    await dir.close();
  }
}

export async function observeBridge(runtimeDir) {
  const entries = (await fs.readdir(runtimeDir)).sort();
  const descriptor = entries.find((entry) => entry.endsWith('.json'));
  assert.ok(descriptor, 'live bridge has a descriptor');
  const stem = descriptor.slice(0, -'.json'.length);
  const endpoint = stem + '.sock';
  assert.deepEqual(entries, [descriptor, stem + '.key', endpoint]);
  const live = await descriptors('self');
  assert.ok(live.includes(runtimeDir), 'host holds the runtime directory fd');
  const listeners = await endpointListeners(endpoint);
  assert.equal(listeners.length, 1, 'one listener for the advertised endpoint');
  const [listener] = listeners;
  assert.ok(live.includes(listener), 'the listener fd belongs to the host');
  await connect(runtimeDir, endpoint);
  return {
    async assertClosed({ entriesRemain = false } = {}) {
      assert.deepEqual(
        (await fs.readdir(runtimeDir)).sort(),
        entriesRemain ? entries : [],
      );
      await assert.rejects(connect(runtimeDir, endpoint), {
        code: entriesRemain ? 'ECONNREFUSED' : 'ENOENT',
      });
      assert.deepEqual(await endpointListeners(endpoint), []);
      const current = await descriptors('self');
      assert.ok(!current.includes(runtimeDir), 'runtime directory fd released');
      assert.ok(!current.includes(listener), 'endpoint listener fd released');
    },
  };
}

export function holdBridgeClose(runtimeDir, leaseCount) {
  let gate;
  let bridge;
  return {
    wrap(start, options) {
      const starting = start(options);
      return Object.assign(
        starting.then((result) => {
          bridge = result;
          if (!result.started) return result;
          return {
            ...result,
            async close() {
              if (!gate) return result.close();
              try {
                const probe = await observeBridge(runtimeDir);
                await result.close();
                gate.reached.resolve(probe);
              } catch (error) {
                gate.reached.reject(error);
                throw error;
              }
              await gate.release.promise;
            },
          };
        }),
        { withdraw: starting.withdraw },
      );
    },
    async verify(run) {
      gate = {
        reached: Promise.withResolvers(),
        release: Promise.withResolvers(),
      };
      let completed = false;
      const task = Promise.resolve()
        .then(run)
        .finally(() => {
          completed = true;
        });
      try {
        const probe = await Promise.race([
          gate.reached.promise,
          task.then(() => assert.fail('host completed before bridge-closed')),
        ]);
        await probe.assertClosed();
        assert.equal(await leaseCount(), 1, 'output leased at bridge-closed');
        assert.equal(
          completed,
          false,
          'host completion waits for bridge close',
        );
      } finally {
        gate.release.resolve();
        try {
          await task;
        } finally {
          gate = undefined;
          // Also withdraw after an assertion or a skipped adapter close.
          await bridge?.close?.();
        }
      }
      assert.equal(await leaseCount(), 0, 'output free after host completion');
    },
  };
}

export function holdBridgeStart(runtimeDir, leaseCount, entries) {
  const holding = Promise.withResolvers();
  const acknowledged = Promise.withResolvers();
  const release = Promise.withResolvers();
  const trace = [];
  let realBridge;
  let bridgeCloseFailure;

  async function waitFor(promise, message, ...competing) {
    const timer = new AbortController();
    const deadline = delay(5000, undefined, { signal: timer.signal }).then(() =>
      assert.fail(message),
    );
    try {
      await Promise.race([promise, deadline, ...competing]);
    } finally {
      timer.abort();
    }
  }

  async function assertHeld() {
    assert.equal(await leaseCount(), 1, 'output leased during the hold');
    assert.deepEqual(await entries(), [], 'bridge has not written any entry');
  }

  return {
    async wrap(start, options) {
      trace.push('bridge-start-entered');
      holding.resolve();
      await release.promise;
      realBridge = await start(options);
      if (!realBridge.started) return realBridge;
      const bridge = realBridge;
      let closing;

      async function verifyBridgeClose() {
        const probe = await observeBridge(runtimeDir);
        assert.equal(await leaseCount(), 1, 'output leased at live bridge');

        const socketClosed = Promise.withResolvers();
        const resume = Promise.withResolvers();
        const serverClose = net.Server.prototype.close;
        net.Server.prototype.close = function (...args) {
          const address = this.address();
          if (
            typeof address !== 'string' ||
            !address.endsWith('/' + bridge.name + '.sock')
          ) {
            return serverClose.apply(this, args);
          }
          const [callback] = args;
          // Let Node close the listener, then hold completion of the
          // real bridge close at its server.close callback.
          return serverClose.call(this, function (...values) {
            socketClosed.resolve();
            void resume.promise.then(() => callback.apply(this, values));
          });
        };
        const closingBridge = Promise.resolve().then(() => bridge.close());
        try {
          await waitFor(
            socketClosed.promise,
            'Bridge never reached socket close',
            closingBridge.then(() =>
              assert.fail('Bridge skipped socket close'),
            ),
          );
          assert.ok(
            (await descriptors('self')).includes(runtimeDir),
            'bridge still holds its runtime directory fd during close',
          );
          assert.equal(
            await leaseCount(),
            1,
            'output leased during bridge close',
          );
        } finally {
          resume.resolve();
          net.Server.prototype.close = serverClose;
          await closingBridge;
        }
        await probe.assertClosed();
        assert.equal(await leaseCount(), 1, 'output leased at bridge-closed');
        trace.push('bridge-closed');
      }

      return {
        ...bridge,
        close() {
          trace.push('bridge-close-called');
          return (closing ??= verifyBridgeClose().catch((error) => {
            bridgeCloseFailure = error;
            throw error;
          }));
        },
      };
    },
    assertBridgeClosed() {
      assert.ok(trace.includes('bridge-closed'), 'real bridge close completed');
    },
    async observeClose(close) {
      const result = close();
      trace.push('adapter-close-entered');
      acknowledged.resolve();
      try {
        await result;
        trace.push('adapter-close-resolved');
      } catch (error) {
        trace.push('adapter-close-rejected');
        throw error;
      }
    },
    async verify(close) {
      let closing;
      try {
        try {
          await waitFor(holding.promise, 'Bridge start never reached the hold');
          await assertHeld();
          assert.deepEqual(trace, ['bridge-start-entered']);
          closing = Promise.resolve()
            .then(close)
            .then(() => trace.push('host-close-resolved'));
          await waitFor(
            acknowledged.promise,
            'Adapter close hook did not enter during the bridge start hold',
            closing.then(() =>
              assert.fail('host close resolved before its hook'),
            ),
          );
          await assertHeld();
          assert.deepEqual(trace, [
            'bridge-start-entered',
            'adapter-close-entered',
          ]);
        } finally {
          release.resolve();
          await closing;
        }
        if (bridgeCloseFailure) throw bridgeCloseFailure;
        assert.deepEqual(trace, [
          'bridge-start-entered',
          'adapter-close-entered',
          'bridge-close-called',
          'bridge-closed',
          'adapter-close-resolved',
          'host-close-resolved',
        ]);
        assert.equal(await leaseCount(), 0, 'output free after host close');
        assert.deepEqual(await entries(), [], 'bridge entries removed');
      } finally {
        if (!trace.includes('bridge-closed')) await realBridge?.close?.();
      }
    },
  };
}

export async function withDevHost(t, script, args, observe) {
  const child = fork(script, args, {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    execArgv: [],
  });
  const closed = once(child, 'close');
  try {
    const [ready] = await Promise.race([
      once(child, 'message', { signal: t.signal }),
      closed.then((status) =>
        assert.fail(`dev host exited before readiness: ${status}`),
      ),
    ]);
    await observe(child.pid, ready);
  } finally {
    child.kill('SIGKILL');
    await closed;
  }
}

const REST_MS = 500;
const REST_DEADLINE_MS = 5000;

/**
 * The descriptors of a host at rest: the same list for REST_MS. A host that
 * says it is ready can still be reading files, and a baseline that holds one
 * of those descriptors is one too high as soon as the read ends.
 */
async function restingDescriptors(pid) {
  const deadline = Date.now() + REST_DEADLINE_MS;
  let since = Date.now();
  let current = (await descriptors(pid)).sort();
  while (Date.now() - since < REST_MS) {
    const previous = current;
    await delay(10);
    current = (await descriptors(pid)).sort();
    if (isDeepStrictEqual(current, previous)) continue;
    since = Date.now();
    assert.ok(
      since < deadline,
      `host descriptors never came to rest (before ${JSON.stringify(previous)}, after ${JSON.stringify(current)})`,
    );
  }
  return current;
}

export async function verifyClientDescriptors(pid, projectDir, runtimeDir) {
  const baseline = await restingDescriptors(pid);
  assert.ok(baseline.includes(runtimeDir), 'baseline includes the live bridge');
  let revision;
  for (let cycle = 1; cycle <= 2; cycle++) {
    const client = createWorkspaceBinding({ projectDir, runtimeDir });
    let accepted;
    try {
      const capability = client.mintCapability({ grants: ['consult'] });
      const request = (operation, input) =>
        client.dispatch(
          { protocolVersion: 1, operation, input },
          { capability },
        );
      for (const response of [
        await request('session.attach', { protocolVersions: [1] }),
        await request('session.status', {}),
      ]) {
        assert.equal(response.outcome, 'success', JSON.stringify(response));
        revision ??= response.identities.revision;
        assert.ok(revision);
        assert.deepEqual(response.identities.revision, revision);
      }
      const attached = await descriptors(pid);
      const lists = `(before ${JSON.stringify(baseline)}, attached ${JSON.stringify(attached)})`;
      assert.ok(
        attached.length > baseline.length,
        `cycle ${cycle}: live fd increase ${lists}`,
      );
      accepted = attached.filter(
        (target) => target.startsWith('socket:[') && !baseline.includes(target),
      );
      assert.equal(
        accepted.length,
        1,
        `cycle ${cycle}: new host-side socket ${lists}`,
      );
    } finally {
      await client.dispose();
    }
    // Auxiliary descriptors can close after the peer socket. Share one deadline.
    const deadline = Date.now() + 5000;
    let released = await descriptors(pid);
    while (
      (released.includes(accepted[0]) || released.length !== baseline.length) &&
      Date.now() < deadline
    ) {
      await delay(20);
      released = await descriptors(pid);
    }
    assert.ok(
      !released.includes(accepted[0]),
      `cycle ${cycle}: peer fd released (before ${JSON.stringify(baseline)}, after ${JSON.stringify(released)})`,
    );
    assert.equal(
      released.length,
      baseline.length,
      `cycle ${cycle}: host fd baseline (before ${JSON.stringify(baseline)}, after ${JSON.stringify(released)})`,
    );
    assert.ok(
      released.includes(runtimeDir),
      'bridge remains open between clients',
    );
  }
  return revision;
}

async function ownershipFixture({ directory, root, entry, runtime }, options) {
  const runtimeDir = path.join(runtime, 'pandamstyle');
  const outDir = path.join(root, '.pandamstyle');
  const lease = `@pandamstyle-output-${createHash('sha256').update(outDir).digest('hex')}`;
  const journal = path.join(directory, 'definition-evaluations');
  await fs.writeFile(journal, '');
  await fs.writeFile(
    path.join(root, 'marker.mjs'),
    `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(journal)}, process.pid + '\\n');
export const systemId = ${JSON.stringify(options.definition.systemId)};
`,
  );
  const definition = path.join(root, 'definition.mjs');
  await fs.writeFile(
    definition,
    `import { systemId } from './marker.mjs';
export default { ...${JSON.stringify(options.definition)}, systemId };
`,
  );
  return {
    directory,
    root,
    entry,
    runtime,
    runtimeDir,
    lease,
    journal,
    options: { ...options, definition },
  };
}

async function withOwnerProcess(t, fixture, framework, mode, run) {
  const child = fork(
    new URL('./owner-recovery-child.mjs', import.meta.url),
    [
      JSON.stringify({
        framework,
        mode,
        root: fixture.root,
        entry: fixture.entry,
        options: fixture.options,
        cacheDir: path.join(fixture.directory, 'owner-vite-cache'),
      }),
    ],
    {
      env: { ...process.env, XDG_RUNTIME_DIR: fixture.runtime },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      execArgv: [],
    },
  );
  const exited = new AbortController();
  const closed = once(child, 'close');
  child.once('exit', (code, signal) => {
    exited.abort(new Error(`owner process exited (${code ?? signal})`));
  });
  try {
    await run({
      pid: child.pid,
      async request(command, expected) {
        const signal = AbortSignal.any([
          t.signal,
          exited.signal,
          AbortSignal.timeout(8000),
        ]);
        const [response] = await Promise.all([
          once(child, 'message', { signal }).then(([message]) => message),
          new Promise((resolve, reject) => {
            child.send(command, (error) => (error ? reject(error) : resolve()));
          }),
        ]).catch((error) => {
          throw new Error(`${framework} ${mode}: ${command} did not settle`, {
            cause: error.cause ?? error,
          });
        });
        assert.deepEqual(response.unhandled, [], 'owner unhandled rejections');
        assert.deepEqual(
          response.pendingCloses,
          [],
          'owner pending close hooks',
        );
        if (expected === 'output-owned') {
          assert.ok(
            response.failure?.reasons.includes(expected),
            response.failure?.message,
          );
        } else if (expected === 'PMS_SESSION_CLOSED') {
          assert.equal(
            response.failure?.diagnosticCode,
            expected,
            'watchRun failure code',
          );
        } else {
          assert.equal(response.failure, undefined, response.failure?.message);
        }
        if (expected || command === 'close')
          assert.deepEqual(response.watchers, [], 'adapter watch handles');
        if (
          framework === 'rsbuild' &&
          mode === 'dev' &&
          command === 'start' &&
          !expected
        ) {
          for (const watched of [fixture.root, path.join(fixture.root, 'src')])
            assert.ok(
              response.watchers.includes(watched),
              `adapter watches ${watched}`,
            );
        }
        return response.result;
      },
    });
  } finally {
    child.kill('SIGKILL');
    await closed;
  }
}

async function socketFds(name) {
  return (await fs.readFile('/proc/net/unix', 'utf8'))
    .split('\n')
    .filter((line) => line.endsWith(name))
    .map((line) => `socket:[${line.trim().split(/\s+/, 8)[6]}]`);
}

async function bridgeSnapshot(fixture, pid) {
  const names = (await fs.readdir(fixture.runtimeDir)).sort();
  const descriptor = names.find((name) => name.endsWith('.json'));
  assert.ok(descriptor, 'live bridge has a descriptor');
  const stem = descriptor.slice(0, -'.json'.length);
  const key = stem + '.key';
  const endpoint = stem + '.sock';
  assert.deepEqual(names, [descriptor, key, endpoint]);
  const listeners = await endpointListeners(endpoint);
  const leases = await socketFds(fixture.lease);
  assert.equal(listeners.length, 1, 'one endpoint listener');
  assert.equal(leases.length, 1, 'one output lease');
  const owned = [fixture.runtimeDir, ...listeners, ...leases];
  const targets = await descriptors(pid);
  for (const resource of owned)
    assert.ok(targets.includes(resource), `owner fd ${resource}`);
  return {
    owned,
    endpoint,
    descriptor: await fs.readFile(path.join(fixture.runtimeDir, descriptor)),
    key: await fs.readFile(path.join(fixture.runtimeDir, key)),
  };
}

async function assertOutputFree(fixture, endpoint) {
  assert.deepEqual(await fs.readdir(fixture.runtimeDir), []);
  assert.deepEqual(await endpointListeners(endpoint), [], 'endpoint released');
  assert.deepEqual(await socketFds(fixture.lease), [], 'output lease released');
}

async function assertIncumbent(fixture, pid, incumbent) {
  const { key, ...snapshot } = await bridgeSnapshot(fixture, pid);
  const { key: originalKey, ...original } = incumbent;
  assert.ok(
    key.equals(originalKey),
    'incumbent key remains byte-for-byte identical',
  );
  assert.deepEqual(
    snapshot,
    original,
    'incumbent descriptor and sockets remain intact',
  );
}

async function checkOwner(fixture, revision) {
  assert.equal(
    revision?.projectId,
    fixture.options.projectId,
    'host revision identity',
  );
  assert.ok(revision.sessionId);
  assert.ok(Number.isInteger(revision.revisionId));
  const client = createWorkspaceBinding({
    projectDir: fixture.root,
    runtimeDir: fixture.runtimeDir,
  });
  try {
    const capability = client.mintCapability({ grants: ['consult'] });
    for (const [operation, input] of [
      ['session.attach', { protocolVersions: [1] }],
      ['session.status', {}],
      ['check', { rev: revision }],
    ]) {
      const response = await client.dispatch(
        { protocolVersion: 1, operation, input },
        { capability },
      );
      assert.equal(response.outcome, 'success', JSON.stringify(response));
      assert.deepEqual(response.identities.revision, revision);
    }
  } finally {
    await client.dispose();
  }
}

async function hostRevision(fixture, ready) {
  if (!ready.port) return ready.revision;
  const response = await fetch(
    `http://127.0.0.1:${ready.port}/__pandamstyle.css`,
  );
  assert.equal(response.status, 200);
  const value = response.headers.get('X-PandamStyle-Revision');
  await response.text();
  const split = value.lastIndexOf('-');
  return {
    projectId: fixture.options.projectId,
    sessionId: value.slice(0, split),
    revisionId: Number(value.slice(split + 1)),
  };
}

export async function verifyDefinitionEvaluation(
  t,
  input,
  options,
  framework,
  mode,
) {
  const fixture = await ownershipFixture(input, options);
  const evaluations = [];
  for (const attach of [false, true]) {
    await withOwnerProcess(t, fixture, framework, mode, async (host) => {
      const ready = await host.request('start');
      const revision = await hostRevision(fixture, ready);
      assert.ok(revision?.sessionId, 'host served or transformed a revision');
      const { endpoint } = await bridgeSnapshot(fixture, host.pid);
      evaluations.push(`${host.pid}\n`);
      const expected = evaluations.join('');
      assert.equal(
        await fs.readFile(fixture.journal, 'utf8'),
        expected,
        'marker at host readiness',
      );
      if (attach) await checkOwner(fixture, revision);
      await host.request('close');
      assert.equal(
        await fs.readFile(fixture.journal, 'utf8'),
        expected,
        'marker through host close',
      );
      await assertOutputFree(fixture, endpoint);
    });
  }
}

export async function verifyCommitRecovery(t, input, options, framework, mode) {
  const fixture = await ownershipFixture(input, options);
  await withOwnerProcess(t, fixture, framework, mode, async (owner) => {
    const ready = await owner.request('start');
    const revision = await hostRevision(fixture, ready);
    const incumbent = await bridgeSnapshot(fixture, owner.pid);
    await checkOwner(fixture, revision);
    await withOwnerProcess(t, fixture, framework, mode, async (contender) => {
      assert.notEqual(contender.pid, owner.pid);

      async function assertRejectedContender() {
        const targets = await descriptors(contender.pid);
        const endpointFds = await socketFds(`/${incumbent.endpoint}`);
        for (const resource of new Set([...incumbent.owned, ...endpointFds]))
          assert.ok(
            !targets.includes(resource),
            `contender retained ${resource}`,
          );
        await assertIncumbent(fixture, owner.pid, incumbent);
        // A fresh client exercises the original registration and listener.
        assert.deepEqual(await hostRevision(fixture, ready), revision);
        await checkOwner(fixture, revision);
      }

      await contender.request('start', 'output-owned');
      await assertRejectedContender();
      if (framework === 'rsbuild' && mode === 'dev') {
        await contender.request('invalidate', 'PMS_SESSION_CLOSED');
        await assertRejectedContender();
      }
      await contender.request('close');
      await assertIncumbent(fixture, owner.pid, incumbent);
      await checkOwner(fixture, revision);

      await owner.request('close');
      await assertOutputFree(fixture, incumbent.endpoint);
      const retry = await hostRevision(
        fixture,
        await contender.request('start'),
      );
      assert.notEqual(
        retry.sessionId,
        revision.sessionId,
        'retry creates a fresh session',
      );
      const { endpoint } = await bridgeSnapshot(fixture, contender.pid);
      await checkOwner(fixture, retry);
      await contender.request('close');
      await assertOutputFree(fixture, endpoint);
    });
  });
}
