/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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

export async function verifyClientDescriptors(pid, projectDir, runtimeDir) {
  const baseline = await descriptors(pid);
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
      assert.ok(
        attached.length > baseline.length,
        `cycle ${cycle}: live fd increase`,
      );
      accepted = attached.filter(
        (target) => target.startsWith('socket:[') && !baseline.includes(target),
      );
      assert.equal(accepted.length, 1, `cycle ${cycle}: new host-side socket`);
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
      `cycle ${cycle}: peer fd released`,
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
