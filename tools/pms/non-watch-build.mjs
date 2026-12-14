/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { types } from 'node:util';
import { observeBridge } from './owner-lifecycle.mjs';

export function holdNonWatchBuild({ runtimeDir, leaseCount, entries }) {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const trace = [];
  let realBridge;
  return {
    trace,
    async wrap(start, options) {
      trace.push('bridge-start-entered');
      entered.resolve();
      await release.promise;
      trace.push('bridge-start-forwarded');
      realBridge = await start(options);
      assert.equal(realBridge.started, true, 'real bridge started');
      return {
        ...realBridge,
        async close() {
          trace.push('bridge-close-called');
          const probe = await observeBridge(runtimeDir);
          await realBridge.close();
          await probe.assertClosed();
          trace.push('bridge-closed');
        },
      };
    },
    async verify(building, closeHook, instance) {
      function assertNoCloseHandle() {
        assert.notEqual(
          typeof building.close,
          'function',
          'early close handle on build promise',
        );
        assert.notEqual(
          typeof instance?.close,
          'function',
          'early close handle on host instance',
        );
      }
      const completed = Promise.resolve(building).then((result) => {
        trace.push('build-resolved');
        return result;
      });
      const timer = new AbortController();
      try {
        try {
          assert.ok(types.isPromise(building), 'build returns a Promise');
          assertNoCloseHandle();
          await Promise.race([
            entered.promise,
            completed.then(() => assert.fail('build resolved before the hold')),
            delay(5000, undefined, { signal: timer.signal }).then(() =>
              assert.fail('bridge start never reached the hold'),
            ),
          ]);
          assert.equal(await leaseCount(), 1, 'output leased during the hold');
          assert.deepEqual(
            await entries(),
            [],
            'runtime empty during the hold',
          );
          // A host can expose close after build() returns but before startup.
          assertNoCloseHandle();
          assert.deepEqual(trace, ['bridge-start-entered'], 'held build trace');
        } finally {
          timer.abort();
          release.resolve();
        }
        const result = await completed;
        assert.deepEqual(trace, [
          'bridge-start-entered',
          'bridge-start-forwarded',
          closeHook,
          'bridge-close-called',
          'bridge-closed',
          'build-resolved',
        ]);
        assert.equal(await leaseCount(), 0, 'output free after build');
        assert.deepEqual(await entries(), [], 'runtime empty after build');
        return result;
      } finally {
        await completed.catch(() => {});
        if (!trace.includes('bridge-closed')) await realBridge?.close?.();
      }
    },
  };
}
