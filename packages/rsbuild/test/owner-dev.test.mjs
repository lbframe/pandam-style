/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fork } from 'node:child_process';
import nodeFs from 'node:fs';
import fs from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import {
  setImmediate as nextTurn,
  setTimeout as delay,
} from 'node:timers/promises';
import test from 'node:test';
import {
  holdBridgeClose,
  observeBridge,
  verifyClientDescriptors,
  verifyCommitRecovery,
  verifyDefinitionEvaluation,
  withDevHost,
} from '../../../tools/pms/owner-lifecycle.mjs';
import {
  ownerWatchTrace,
  verifyMaterializedAudit,
  verifyRuntimeRegistration,
} from '../../../tools/pms/owner-runtime-watch.mjs';
import {
  definition,
  files,
  host,
  leaseCount,
  makeFixture,
  outcome,
  source,
  waitFor,
  workspace,
  wrapAgentEntry,
} from './owner-fixture.mjs';

const linux = { skip: process.platform !== 'linux', timeout: 24000 };
const settled = (run) => run.events.filter(({ kind }) => kind === 'settled');

async function start(t, fixture, options) {
  const run = await host(fixture, 'development', options);
  fixture.cleanups.push(run.restoreSignals);
  const { server } = await run.instance.startDevServer();
  fixture.cleanups.push(() => server.close());
  return { run, server };
}

test(
  'a rejected pre-compile dev start and preview acquire neither lease nor bridge',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const client = workspace(t, fixture);
    let starts = 0;
    wrapAgentEntry(t, (startBridge, options) => {
      starts++;
      return startBridge(options);
    });
    const rejected = await host(fixture, 'development', {
      setup(api) {
        api.onAfterCreateCompiler(() => {
          throw new Error('injected rejection before watchRun');
        });
      },
    });
    try {
      await assert.rejects(
        rejected.instance.startDevServer(),
        /injected rejection before watchRun/,
      );
      assert.equal(await leaseCount(fixture), 0);
      outcome(await client.attach(), 'owner-required', 'owner-absent');
    } finally {
      rejected.restoreSignals();
    }
    const preview = await host(fixture, 'production');
    try {
      const result = await preview.instance.preview({ checkDistDir: false });
      try {
        assert.equal(await leaseCount(fixture), 0);
        assert.equal(starts, 0);
        outcome(await client.attach(), 'owner-required', 'owner-absent');
      } finally {
        await result.server.close();
      }
    } finally {
      preview.restoreSignals();
    }
  },
);

test(
  'T4.15 watchRun uses a definition edit made while the owner is pending',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const definitionFile = path.join(fixture.root, 'design.mjs');
    const contents = (systemId) =>
      `export default ${JSON.stringify({ ...definition, systemId })};`;
    nodeFs.writeFileSync(definitionFile, contents('pending@1'));
    const { run } = await start(t, fixture, {
      options: { definition: definitionFile },
      setup(api) {
        api.onAfterCreateCompiler(() =>
          nodeFs.writeFileSync(definitionFile, contents('committed@1')),
        );
      },
    });
    await waitFor(
      () => settled(run).length,
      'the first compilation with the new definition',
    );
    const manifest = JSON.parse(
      await fs.readFile(
        path.join(fixture.root, '.pandamstyle/manifest.json'),
        'utf8',
      ),
    );
    assert.equal(manifest.systemId, 'committed@1');
    outcome(await workspace(t, fixture).attach(), 'success');
  },
);

test(
  'T3.3: Rsbuild dev attaches to the host revision, serializes checks with edits, and reconnects after close',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const client = workspace(t, fixture);
    outcome(await client.attach(), 'owner-required', 'owner-absent');
    const { run, server } = await start(t, fixture, {
      options: { agent: { grants: ['consult', 'materialize-audit'] } },
    });
    const first = await waitFor(
      () => settled(run).at(-1),
      'the initial compile',
    );
    const attached = outcome(await client.attach(), 'success');
    assert.deepEqual(attached.identities.revision, first.revision);
    assert.equal(await leaseCount(fixture), 1);
    assert.equal((await files(fixture.runtimeDir)).length, 3);

    const audit = outcome(
      await client.dispatch('audit.materialize', {
        rev: first.revision,
        expectedGenerationId: first.generation,
      }),
      'success',
    );
    assert.ok(audit.result);
    await delay(350);
    assert.equal(
      settled(run).length,
      1,
      'audit materialization invalidated the compiler',
    );

    // At once: the host, in this process, never reads half of a page.
    nodeFs.writeFileSync(fixture.sourceFile, source('grid'));
    const checks = Array.from({ length: 20 }, () =>
      client.dispatch('check', { rev: first.revision }),
    );
    const next = await waitFor(
      () =>
        settled(run).find(
          ({ revision }) => revision.revisionId > first.revision.revisionId,
        ),
      'a host revision from the edit',
    );
    for (const result of await Promise.all(checks)) {
      assert.ok(
        ['success', 'stale-revision'].includes(result.outcome),
        JSON.stringify(result),
      );
      if (result.outcome === 'success')
        assert.deepEqual(result.identities.revision, first.revision);
    }
    outcome(
      await client.dispatch('check', { rev: first.revision }),
      'stale-revision',
    );
    assert.deepEqual(
      outcome(await client.dispatch('check', { rev: next.revision }), 'success')
        .identities.revision,
      next.revision,
    );
    assert.deepEqual(run.signals, []);

    await server.close();
    run.restoreSignals();
    assert.deepEqual(await files(fixture.runtimeDir), []);
    assert.equal(await leaseCount(fixture), 0);
    outcome(
      await client.dispatch('session.status'),
      'owner-required',
      'owner-closed',
    );
    outcome(await client.attach(), 'owner-required', 'owner-absent');
    outcome(
      await workspace(t, fixture).attach(),
      'owner-required',
      'owner-absent',
    );

    const restarted = await start(t, fixture);
    const current = await waitFor(
      () => settled(restarted.run).at(-1),
      'the new host compile',
    );
    const reconnected = outcome(await client.attach(), 'success');
    assert.equal(
      reconnected.result.previousSessionId,
      first.revision.sessionId,
    );
    assert.notEqual(current.revision.sessionId, first.revision.sessionId);
    assert.deepEqual(reconnected.identities.revision, current.revision);
    outcome(
      await client.dispatch('check', { rev: next.revision }),
      'stale-revision',
      'session-changed',
    );
    assert.equal(await leaseCount(fixture), 1);
  },
);

test(
  'T3.3: Rsbuild dev owner is unreachable after SIGKILL',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const client = workspace(t, fixture);
    outcome(await client.attach(), 'owner-required', 'owner-absent');
    assert.deepEqual(await files(fixture.runtimeDir), []);
    assert.equal(await leaseCount(fixture), 0);

    const child = fork(
      new URL('./owner-dev-child.mjs', import.meta.url),
      [fixture.root],
      { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] },
    );
    const exited = once(child, 'exit');
    fixture.cleanups.push(async () => {
      child.kill('SIGKILL');
      await exited;
    });
    const [revision] = await Promise.race([
      once(child, 'message', { signal: t.signal }),
      exited.then((status) =>
        assert.fail(`Rsbuild exited before dev readiness: ${status}`),
      ),
    ]);
    assert.deepEqual(
      outcome(await client.attach(), 'success').identities.revision,
      revision,
    );
    assert.deepEqual(
      outcome(await client.dispatch('check', { rev: revision }), 'success')
        .identities.revision,
      revision,
    );
    const names = await files(fixture.runtimeDir);
    assert.equal(names.length, 3);
    assert.equal(await leaseCount(fixture), 1);

    assert.equal(child.kill('SIGKILL'), true);
    assert.deepEqual(await exited, [null, 'SIGKILL']);

    outcome(
      await client.dispatch('session.status'),
      'owner-required',
      'owner-closed',
    );
    outcome(
      await workspace(t, fixture).attach(),
      'owner-required',
      'owner-unreachable',
    );
    assert.deepEqual(await files(fixture.runtimeDir), names);
    assert.equal(await leaseCount(fixture), 0);
  },
);

test(
  'T4.13(a) the start of a second server ends with the error of the lease',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const owner = await start(t, fixture);
    await waitFor(() => settled(owner.run).length, 'the first owner');
    owner.run.restoreSignals();
    const names = await files(fixture.runtimeDir);
    let listening;
    const competing = await host(fixture, 'development', {
      setup(api) {
        api.onBeforeStartDevServer(({ server }) => {
          listening = server.httpServer;
        });
      },
    });
    fixture.cleanups.push(competing.restoreSignals);
    await assert.rejects(
      competing.instance.startDevServer(),
      (error) => error.diagnostics?.[0].context.reason === 'output-owned',
    );
    assert.equal(listening.listening, false);
    assert.equal(competing.failures.length, 1);
    assert.equal(settled(competing).length, 0);
    assert.deepEqual(await files(fixture.runtimeDir), names);
    assert.equal(await leaseCount(fixture), 1);
    outcome(await workspace(t, fixture).attach(), 'success');
  },
);

test(
  'a server that does not compile starts without a session',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const run = await host(fixture, 'development');
    fixture.cleanups.push(run.restoreSignals);
    const server = await run.instance.createDevServer({ runCompile: false });
    fixture.cleanups.push(() => server.close());
    await server.listen();
    assert.equal(await leaseCount(fixture), 0);
  },
);

test(
  'the start of a server that closes before its first compilation ends',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    let server;
    const waiting = Promise.withResolvers();
    const held = Promise.withResolvers();
    const run = await host(fixture, 'development', {
      setup(api) {
        api.onBeforeStartDevServer((context) => {
          ({ server } = context);
        });
        api.onAfterCreateCompiler(({ compiler }) =>
          compiler.hooks.watchRun.tapPromise(
            { name: 'holds-first', stage: -Infinity },
            () => {
              waiting.resolve();
              return held.promise;
            },
          ),
        );
      },
    });
    fixture.cleanups.push(run.restoreSignals);
    const starting = run.instance.startDevServer();
    starting.catch(() => {});
    await waiting.promise;
    await waitFor(() => server?.httpServer.listening, 'the open server');
    const closing = server.close();
    // Rsbuild stops its compiler during this time. Released at once, the first
    // compilation would still run, and end the start by itself.
    await delay(1000);
    held.resolve();
    await assert.rejects(
      starting,
      (error) => error.diagnostics?.[0].code === 'PMS_SESSION_CLOSED',
    );
    await closing;
    assert.equal(await leaseCount(fixture), 0);
  },
);

test(
  'the start of a server ends when another plugin stops the first compilation',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const { run } = await start(t, fixture, {
      setup(api) {
        api.onAfterCreateCompiler(({ compiler }) =>
          compiler.hooks.watchRun.tapPromise(
            { name: 'stops-first', stage: -Infinity },
            () => Promise.reject(new Error('injected first')),
          ),
        );
      },
    });
    assert.match(run.failures[0].message, /injected first/);
    assert.equal(await leaseCount(fixture), 0);
  },
);

test(
  'T4.13(a) explicitly drives the same Rspack after a failed watchRun',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const client = workspace(t, fixture);
    const owner = await start(t, fixture);
    await waitFor(() => settled(owner.run).length, 'the first owner');
    owner.run.restoreSignals();
    const names = await files(fixture.runtimeDir);
    const keyPath = path.join(
      fixture.runtimeDir,
      names.find((name) => name.endsWith('.key')),
    );
    const key = await fs.readFile(keyPath);
    // Rsbuild keeps a watch build after the error; it ends a server.
    const competing = { run: await host(fixture, 'development') };
    fixture.cleanups.push(competing.run.restoreSignals);
    const building = await competing.run.instance.build({ watch: true });
    fixture.cleanups.push(() => building.close());
    const error = await waitFor(
      () => competing.run.failures[0],
      'the competing watchRun failure',
    );
    assert.equal(error.diagnostics?.[0].context.reason, 'output-owned');
    assert.deepEqual(await files(fixture.runtimeDir), names);
    assert.deepEqual(await fs.readFile(keyPath), key);
    assert.equal(await leaseCount(fixture), 1);
    outcome(await client.attach(), 'success');

    const compiler = competing.run.compiler;
    assert.ok(compiler.watching);
    const failureCount = competing.run.failures.length;
    compiler.watching.invalidate();
    const second = await waitFor(
      () => competing.run.failures[failureCount],
      'a second watchRun on the same compiler',
    );
    assert.equal(competing.run.compiler, compiler);
    assert.equal(
      second.diagnostics?.[0]?.code,
      'PMS_SESSION_CLOSED',
      'watchRun failure code',
    );
    assert.equal(settled(competing.run).length, 0);
    await building.close();
    competing.run.restoreSignals();
    await owner.server.close();
    assert.equal(await leaseCount(fixture), 0);
    assert.deepEqual(await files(fixture.runtimeDir), []);
    const retry = await start(t, fixture);
    await waitFor(
      () => settled(retry.run).length,
      'a new instance after rollback',
    );
    outcome(await client.attach(), 'success');
  },
);

test(
  'T1.3 Rsbuild dev evaluates the imported marker once',
  linux,
  async (t) => {
    const f = await makeFixture(t);
    await verifyDefinitionEvaluation(
      t,
      { ...f, directory: f.dir, entry: f.sourceFile },
      { projectId: 'rsbuild-owner-fixture', definition },
      'rsbuild',
      'dev',
    );
  },
);

test(
  'T4.13(a) Rsbuild dev rolls back a competing process and retries',
  linux,
  async (t) => {
    const f = await makeFixture(t);
    await verifyCommitRecovery(
      t,
      { ...f, directory: f.dir, entry: f.sourceFile },
      { projectId: 'rsbuild-owner-fixture', definition },
      'rsbuild',
      'dev',
    );
  },
);

test(
  'T4.13(b) a failed watcher acquisition closes the earlier handle and releases the lease',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const definitionFile = path.join(fixture.root, 'design.mjs');
    nodeFs.writeFileSync(
      definitionFile,
      `export default ${JSON.stringify(definition)};`,
    );
    const original = nodeFs.watch;
    const watched = [];
    nodeFs.watch = function (file, ...args) {
      if (file === fixture.root)
        throw new Error('injected second watch failure');
      const watcher = original.call(this, file, ...args);
      if (file === path.dirname(fixture.sourceFile)) {
        const handle = { closed: false };
        const close = watcher.close;
        watcher.close = (...args) => {
          handle.closed = true;
          return close.apply(watcher, args);
        };
        watched.push(handle);
      }
      return watcher;
    };
    t.after(() => {
      nodeFs.watch = original;
    });
    await assert.rejects(
      start(t, fixture, { options: { definition: definitionFile } }),
      /injected second watch failure/,
    );
    assert.deepEqual(watched, [{ closed: true }]);
    assert.equal(await leaseCount(fixture), 0);
    assert.deepEqual(await files(fixture.runtimeDir), []);
  },
);

test(
  'T4.4 Rsbuild dev holds the lease after bridge close',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const held = holdBridgeClose(fixture.runtimeDir, () => leaseCount(fixture));
    wrapAgentEntry(t, held.wrap);
    const { run, server } = await start(t, fixture);
    const first = await waitFor(
      () => settled(run).at(-1),
      'the initial compile',
    );
    assert.deepEqual(
      outcome(await workspace(t, fixture).attach(), 'success').identities
        .revision,
      first.revision,
    );
    await held.verify(() => server.close());
    assert.deepEqual(run.warnings, []);
    outcome(
      await workspace(t, fixture).attach(),
      'owner-required',
      'owner-absent',
    );
  },
);

test(
  'T4.12 Rsbuild dev returns to its pre-client fd count',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    await withDevHost(
      t,
      new URL('./owner-dev-child.mjs', import.meta.url),
      [fixture.root],
      async (pid, revision) => {
        assert.deepEqual(
          await verifyClientDescriptors(pid, fixture.root, fixture.runtimeDir),
          revision,
        );
        assert.equal(await leaseCount(fixture), 1);
      },
    );
  },
);

test(
  'T4.5(b) Rsbuild dev releases resources when mode 0500 retains bridge entries',
  { ...linux, skip: linux.skip || process.getuid?.() === 0 },
  async (t) => {
    const fixture = await makeFixture(t);
    const { run, server } = await start(t, fixture);
    const first = await waitFor(
      () => settled(run).at(-1),
      'the initial compile',
    );
    assert.deepEqual(
      outcome(await workspace(t, fixture).attach(), 'success').identities
        .revision,
      first.revision,
    );
    assert.equal(await leaseCount(fixture), 1);
    const probe = await observeBridge(fixture.runtimeDir);
    await fs.chmod(fixture.runtimeDir, 0o500);
    try {
      await server.close();
      await probe.assertClosed({ entriesRemain: true });
      assert.equal(await leaseCount(fixture), 0);
      outcome(
        await workspace(t, fixture).attach(),
        'owner-required',
        'runtime-dir-unusable',
      );
    } finally {
      await fs.chmod(fixture.runtimeDir, 0o700);
      run.restoreSignals();
    }
    assert.deepEqual(run.warnings.map(JSON.parse), [
      {
        pandamstyle: 'agent-bridge',
        closed: false,
        reason: 'bridge-close-fault',
      },
    ]);
    outcome(
      await workspace(t, fixture).attach(),
      'owner-required',
      'owner-unreachable',
    );
    await probe.assertClosed({ entriesRemain: true });

    const replacement = await start(t, fixture);
    const current = await waitFor(
      () => settled(replacement.run).at(-1),
      'the replacement compile',
    );
    assert.notEqual(current.revision.sessionId, first.revision.sessionId);
    assert.deepEqual(
      outcome(await workspace(t, fixture).attach(), 'success').identities
        .revision,
      current.revision,
    );
    await observeBridge(fixture.runtimeDir);
    await replacement.server.close();
    assert.deepEqual(await files(fixture.runtimeDir), []);
    assert.equal(await leaseCount(fixture), 0);
  },
);

test(
  'T4.14 close waits for the bridge start in flight and then withdraws it',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const entered = Promise.withResolvers();
    const allowStart = Promise.withResolvers();
    const trace = [];
    wrapAgentEntry(t, async (startBridge, options) => {
      entered.resolve();
      await allowStart.promise;
      const bridge = await startBridge(options);
      assert.equal(bridge.started, true);
      return {
        ...bridge,
        async close() {
          await bridge.close();
          trace.push('bridge-closed');
          assert.equal(await leaseCount(fixture), 1);
          assert.deepEqual(await files(fixture.runtimeDir), []);
        },
      };
    });
    const closeEntered = Promise.withResolvers();
    const { run, server } = await start(t, fixture, {
      onCloseEntered() {
        trace.push('close-entered');
        closeEntered.resolve();
      },
    });
    fixture.cleanups.push(allowStart.resolve);
    await entered.promise;
    let closed = false;
    const closing = server.close().then(() => {
      closed = true;
    });
    try {
      await closeEntered.promise;
      assert.equal(closed, false);
      assert.equal(await leaseCount(fixture), 1);
      assert.deepEqual(await files(fixture.runtimeDir), []);
    } finally {
      allowStart.resolve();
    }
    await closing;
    assert.deepEqual(trace, ['close-entered', 'bridge-closed']);
    assert.deepEqual(run.warnings, []);
    assert.match(run.failures[0]?.message ?? '', /PMS_SESSION_CLOSED/);
    assert.equal(await leaseCount(fixture), 0);
  },
);

async function placementState(paths) {
  return Promise.all(
    paths.map(async (file) => {
      const stat = await fs.lstat(file, { bigint: true });
      const { dev, ino, mode, size, mtimeNs, ctimeNs } = stat;
      const entries = stat.isDirectory()
        ? (await fs.readdir(file)).sort()
        : null;
      return { file, dev, ino, mode, size, mtimeNs, ctimeNs, entries };
    }),
  );
}

const reloadEvents = new Set(['add', 'change', 'unlink']);

function verifyRsbuildWatchTrace(roots) {
  return async (t) => {
    const fixture = await makeFixture(t, {
      watchProjectRoot: roots?.[0] === '.',
    });
    const auditDir =
      roots && path.join(fixture.root, '..pandamstyle.pms-audit');
    const grants = roots ? ['consult', 'materialize-audit'] : ['consult'];
    const diagnostic =
      roots?.[0] === '.' && process.env.PMS_T61_RSBUILD_AUDIT_ROOT === '1';
    // Keep the reload witness outside Rspack's project-root dependency.
    const publicDir = path.join(fixture.dir, 'public');
    const witness = path.join(publicDir, 'witness.txt');
    const stagedWitness = path.join(fixture.dir, 'witness.txt');
    await fs.mkdir(publicDir);
    const core = import.meta.resolve('@rsbuild/core');
    const {
      chokidar_namespaceObject: { default: chokidar },
    } = await import(new URL('./chokidar.js', core));
    const watch = chokidar.watch;
    const watchNative = nodeFs.watch;
    const adapterSource = new URL('../src/index.js', import.meta.url).href;
    const filePaths = (paths = []) =>
      paths.map((file) => path.resolve(fixture.root, file)).sort();
    let baseline;
    for (const disabled of [true, false]) {
      const client = workspace(t, fixture, fixture.runtimeDir, grants);
      const trace = ownerWatchTrace(fixture.runtime, auditDir);
      const gate = Promise.withResolvers();
      const watchers = [];
      const nativeWatchers = new Map();
      const events = [];
      const settlements = () => settled({ events });
      let publicWatcher;
      let server;
      const run = await host(fixture, 'development', {
        options: {
          ...(roots && { roots }),
          agent: disabled ? false : roots ? { grants } : undefined,
          onEvent(event) {
            events.push(event);
            // Keep path fields distinct and visible to the runtime-path check.
            trace.record(
              'plugin',
              event.kind,
              event.file && path.resolve(fixture.root, event.file),
              'invalidatedModules',
              ...filePaths(event.invalidatedModules),
              'removed',
              ...filePaths(event.removed),
            );
          },
        },
        config: {
          server: {
            host: '127.0.0.1',
            port: 0,
            publicDir: { name: publicDir, watch: true },
          },
          dev: { client: { path: '/_pms_hmr' } },
        },
        setup(api) {
          api.onBeforeStartDevServer((context) => {
            ({ server } = context);
          });
          api.onAfterCreateCompiler(({ compiler }) => {
            compiler.hooks.invalid.tap('owner-watcher-trace', (file) =>
              trace.record('invalid', file),
            );
            compiler.hooks.watchRun.tapPromise(
              { name: 'observe-before-owner-commit', stage: -Infinity },
              () => gate.promise,
            );
            compiler.hooks.watchRun.tap('owner-watcher-trace', () =>
              trace.record(
                'watchRun',
                ...[
                  ...(compiler.modifiedFiles ?? []),
                  ...(compiler.removedFiles ?? []),
                ].sort(),
              ),
            );
          });
          api.onAfterDevCompile(({ stats }) =>
            trace.record('compile', stats.hasErrors()),
          );
          api.onRestart(({ action, event, filePath }) =>
            trace.record('restart', action, event, filePath),
          );
        },
      });
      let starting;
      let socket;
      const messages = [];
      const intercept = t.mock.method(chokidar, 'watch', (paths, options) => {
        const watcher = watch(paths, options);
        watchers.push(watcher);
        const cwd = options?.cwd ?? process.cwd();
        const watched = [paths].flat().map((entry) => path.resolve(cwd, entry));
        trace.record('chokidar', ...watched.sort());
        if (watched.includes(publicDir)) {
          watcher.once('ready', () => {
            publicWatcher = watcher;
          });
        }
        watcher.on('all', (kind, file) =>
          trace.record(kind, path.resolve(cwd, file)),
        );
        return watcher;
      });
      nodeFs.watch = function (file, ...args) {
        // Chokidar and Rsbuild can also allocate native watches.
        const caller = new Error().stack.split('\n')[2];
        const watcher = watchNative.call(this, file, ...args);
        if (caller?.includes(adapterSource + ':')) {
          trace.record('nativeWatch', path.resolve(fixture.root, file));
          nativeWatchers.set(watcher, file);
          watcher.once('close', () => nativeWatchers.delete(watcher));
        }
        return watcher;
      };
      try {
        // The start ends with the session, behind the gate.
        starting = run.instance.startDevServer();
        starting.catch(() => {});
        await waitFor(() => server?.httpServer.listening, 'the open server');
        await waitFor(() => publicWatcher, 'the public watcher ready event');
        assert.ok(Object.hasOwn(publicWatcher.getWatched(), publicDir));
        const port = server.httpServer.address().port;
        const { webSocketToken } = Object.values(server.environments)[0]
          .context;
        socket = new WebSocket(
          `ws://127.0.0.1:${port}/_pms_hmr?token=${webSocketToken}`,
        );
        socket.addEventListener('message', ({ data }) => {
          const { type } = JSON.parse(data);
          messages.push(type);
          trace.record('hmr', type);
        });
        await once(socket, 'open', { signal: t.signal });
        assert.deepEqual(
          await files(fixture.runtimeDir),
          [],
          'before watchRun commits',
        );
        gate.resolve();
        await starting;
        const first = await waitFor(
          () => settlements()[0],
          'the initial compile',
        );
        assert.ok(
          [...nativeWatchers.values()].includes(
            path.dirname(fixture.sourceFile),
          ),
          'observed the adapter native source watcher',
        );
        await waitFor(
          () => messages.includes('ok'),
          'the initial compile on HMR',
        );
        const checkHost = async (phase, observed) => {
          assert.deepEqual(run.warnings, []);
          assert.deepEqual(run.failures, []);
          const current = settlements();
          const variant = `agent=${disabled ? 'false' : grants.at(-1)}`;
          if (diagnostic) {
            const revisions = current.map(({ revision, generation }) => [
              revision.revisionId,
              generation,
            ]);
            const compileCount = observed.filter((entry) =>
              entry.startsWith('["compile",'),
            ).length;
            t.diagnostic(
              `${variant}, ${phase}: ${compileCount} compilations, revision/generation ${JSON.stringify(revisions)}`,
            );
          }
          assert.deepEqual(
            current,
            [first],
            `${variant}, ${phase}: host settlements changed`,
          );
          assert.deepEqual(
            messages.filter((type) => ['errors', 'full-reload'].includes(type)),
            [],
            `${variant}, ${phase}: unexpected HMR error or reload`,
          );
          assert.equal(await leaseCount(fixture), 1);
          const attached = await client.attach();
          if (disabled) outcome(attached, 'owner-required', 'owner-absent');
          else
            assert.deepEqual(
              outcome(attached, 'success').identities.revision,
              first.revision,
              `${variant}, ${phase}: attached revision changed`,
            );
        };
        const phases = await verifyRuntimeRegistration({
          ...fixture,
          entries: () => files(fixture.runtimeDir),
          host: 'rsbuild',
          revision: first.revision,
          disabled,
          trace,
          checkHost,
          materializeAudit:
            roots &&
            (async () => {
              await assert.rejects(fs.lstat(auditDir), { code: 'ENOENT' });
              if (disabled) return;
              const { revision, generation } = first;
              const audit = await client.dispatch('audit.materialize', {
                rev: revision,
                expectedGenerationId: generation,
              });
              await verifyMaterializedAudit({
                auditDir,
                audit,
                revision,
                generationId: generation,
                coveredRoots: roots.map((root) =>
                  path.resolve(fixture.root, root),
                ),
              });
              if (diagnostic)
                t.diagnostic(
                  `audit verified on disk for revision ${revision.revisionId}, generation ${generation}`,
                );
            }),
        });
        assert.equal(
          phases.commit.filter((event) => event.startsWith('["compile",'))
            .length,
          1,
          'expected exactly one initial compilation',
        );
        assert.ok(phases.commit.includes(JSON.stringify(['compile', false])));
        if (disabled) baseline = phases;
        else
          assert.deepEqual(
            phases,
            baseline,
            'host traces differ from agent opt-out',
          );

        const reloadCount = () =>
          messages.filter((type) => type === 'full-reload').length;
        const beforeWitness = reloadCount();
        // Stage outside both watched roots on the same filesystem so Chokidar
        // sees a single add of the complete file.
        nodeFs.writeFileSync(stagedWitness, 'watcher witness', { flag: 'wx' });
        await fs.rename(stagedWitness, witness);
        const event = JSON.stringify(['add', witness]);
        await waitFor(
          () =>
            trace.snapshot('public witness').includes(event) &&
            reloadCount() > beforeWitness,
          'the public witness event and HMR reload',
        );
        // Keep recording delayed duplicate reloads before the source edit.
        await delay(200);
        assert.deepEqual(
          trace.snapshot('public witness'),
          [
            ...phases.commit,
            event,
            JSON.stringify(['hmr', 'full-reload']),
          ].sort(),
          'public witness trace differs from the expected event and HMR reload',
        );
        const beforeEdit = settlements().length;
        // At once: the host, in this process, never reads half of a page.
        nodeFs.writeFileSync(fixture.sourceFile, source('grid'));
        const next = await waitFor(
          () => settlements()[beforeEdit],
          'a compile from the source witness',
        );
        assert.equal(next.revision.sessionId, first.revision.sessionId);
        assert.ok(next.revision.revisionId > first.revision.revisionId);
        assert.ok(
          trace
            .snapshot('source witness')
            .includes(JSON.stringify(['invalid', fixture.sourceFile])),
        );
        if (!disabled)
          assert.deepEqual(
            outcome(await client.attach(), 'success').identities.revision,
            next.revision,
            'attached revision differs from the source witness compilation',
          );
      } finally {
        gate.resolve();
        try {
          socket?.close();
          if (server) {
            await server.close();
            // FSWatcher delivers its close event on the next tick.
            await nextTurn();
            assert.deepEqual(
              [...nativeWatchers.values()],
              [],
              `adapter native watchers still open after server.close (agent: ${disabled ? 'false' : 'consult'})`,
            );
            assert.ok(watchers.every(({ closed }) => closed));
          }
        } finally {
          nodeFs.watch = watchNative;
          intercept.mock.restore();
          run.restoreSignals();
          for (const watcher of nativeWatchers.keys()) watcher.close();
          await Promise.all(
            watchers
              .filter(({ closed }) => !closed)
              .map((watcher) => watcher.close()),
          );
          if (socket)
            await waitFor(
              () => socket.readyState === WebSocket.CLOSED,
              'the HMR socket to close',
            );
        }
      }
      assert.deepEqual(await files(fixture.runtimeDir), []);
      assert.equal(await leaseCount(fixture), 0);
      outcome(
        await workspace(t, fixture).attach(),
        'owner-required',
        'owner-absent',
      );
      await fs.rm(witness, { force: true });
      nodeFs.writeFileSync(fixture.sourceFile, source());
      const past = new Date('2000-01-01T00:00:00Z');
      await fs.utimes(fixture.sourceFile, past, past);
    }
  };
}

test(
  'T6.1 Rsbuild dev bridge entries leave the watcher trace unchanged',
  linux,
  verifyRsbuildWatchTrace(),
);

for (const roots of [['src'], ['.']]) {
  test(
    `T6.1 Rsbuild dev audit materialization leaves the watcher trace unchanged (roots=${roots})`,
    linux,
    verifyRsbuildWatchTrace(roots),
  );
}

test(
  'Rsbuild project-root watchers exclude only the compiler publication paths',
  linux,
  async (t) => {
    const fixture = await makeFixture(t, { watchProjectRoot: true });
    const outDir = 'generated-[pms]';
    const output = path.join(fixture.root, outDir);
    const prefix = path.join(fixture.root, `.${outDir}`);
    const directories = [
      output,
      `${prefix}.pms-audit`,
      `${prefix}.pms-staging`,
      `${prefix}.pms-backup`,
    ];
    const states = [
      `${prefix}.pms-state.json`,
      `${prefix}.pms-state.pending.json`,
    ];
    const temporaries = states.map((file) => `${file}.tmp`);
    const generated = [...directories, ...states, ...temporaries];
    const neighbor = `${directories[1]}-neighbor`;
    const callerIgnored = path.join(fixture.root, 'caller-ignored.txt');
    const entry = source().replace('../.pandamstyle/', `../${outDir}/`);
    nodeFs.writeFileSync(fixture.sourceFile, entry);
    const past = new Date('2000-01-01T00:00:00Z');
    await fs.utimes(fixture.sourceFile, past, past);
    for (const directory of directories) {
      await fs.mkdir(path.join(directory, 'leaf'), { recursive: true });
      await fs.utimes(directory, past, past);
    }

    const opens = [];
    const generatedHandles = () =>
      opens.filter((file) =>
        directories.some(
          (directory) =>
            file === directory || file.startsWith(directory + path.sep),
        ),
      );
    const notifications = new Set();
    const traversals = [];
    const watch = nodeFs.watch;
    const readdir = nodeFs.readdirSync;
    const adapterSource = new URL('../src/index.js', import.meta.url).href;
    const calledByAdapter = () =>
      new Error().stack.split('\n')[3]?.includes(adapterSource + ':');
    nodeFs.readdirSync = function (base, ...args) {
      if (calledByAdapter()) traversals.push(base);
      return readdir.call(this, base, ...args);
    };
    nodeFs.watch = function (base, ...args) {
      if (!calledByAdapter()) return watch.call(this, base, ...args);
      opens.push(base);
      const callback = args.at(-1);
      args[args.length - 1] = function (event, name) {
        if (name) notifications.add(path.join(base, String(name)));
        return callback.call(this, event, name);
      };
      return watch.call(this, base, ...args);
    };
    let server;
    const compilations = [];
    try {
      const run = await host(fixture, 'development', {
        options: { roots: ['.'], agent: false, outDir },
        setup(api) {
          api.modifyRspackConfig({
            order: 'pre',
            handler(config) {
              config.watchOptions ??= {};
              config.watchOptions.ignored = ['**/caller-ignored.txt'];
            },
          });
          api.onAfterDevCompile(({ stats }) =>
            compilations.push(stats.hasErrors()),
          );
        },
      });
      fixture.cleanups.push(run.restoreSignals);
      ({ server } = await run.instance.startDevServer());
      const first = await waitFor(() => settled(run)[0], 'initial publication');
      const watchpack = await waitFor(
        () => run.compiler.watchFileSystem.watcher,
        'Watchpack ready',
      );
      const ignored = watchpack.watcherOptions.ignored;
      assert.ok(ignored(callerIgnored), 'keeps the configured Watchpack glob');
      for (const file of generated) {
        assert.ok(ignored(file), `Watchpack excludes ${file}`);
        assert.equal(
          ignored(`${file}-neighbor`),
          false,
          `Watchpack keeps ${file}-neighbor`,
        );
      }
      for (const directory of directories)
        assert.ok(ignored(path.join(directory, 'leaf.js')));
      assert.ok(opens.includes(fixture.root));
      assert.ok(opens.includes(path.dirname(fixture.sourceFile)));
      assert.ok(traversals.includes(fixture.root));
      assert.deepEqual(generatedHandles(), [], 'initial traversal');

      const invalidate = t.mock.method(run.compiler.watching, 'invalidate');
      const outputProbe = path.join(output, 'watcher-probe.txt');
      const scratch = directories.slice(1);
      notifications.clear();
      const traversalCount = traversals.length;
      for (const directory of scratch) {
        await fs.rm(directory, { recursive: true, force: true });
        await fs.mkdir(directory);
        nodeFs.writeFileSync(path.join(directory, 'leaf.txt'), 'watcher probe');
      }
      nodeFs.writeFileSync(outputProbe, 'watcher probe');
      for (const file of temporaries)
        nodeFs.writeFileSync(file, 'watcher probe');
      await waitFor(
        () =>
          [...scratch, ...temporaries].every((file) => notifications.has(file)),
        'native scratch notifications',
      );
      await delay(200);
      for (const directory of scratch)
        await fs.rm(directory, { recursive: true });
      for (const file of [outputProbe, ...temporaries]) await fs.rm(file);
      await delay(200);
      assert.deepEqual(generatedHandles(), [], 'scratch notifications');
      assert.equal(
        traversals.length,
        traversalCount,
        'scratch notifications do not refresh directories',
      );
      assert.equal(
        invalidate.mock.callCount(),
        0,
        'native scratch notifications do not invalidate',
      );
      assert.deepEqual(compilations, [false]);
      assert.deepEqual(settled(run), [first]);

      await fs.mkdir(neighbor);
      await waitFor(
        () => opens.includes(neighbor),
        'native traversal of the same-prefix neighbor',
      );
      await waitFor(
        () => invalidate.mock.callCount() > 0,
        'native invalidation for the same-prefix neighbor',
      );
      nodeFs.writeFileSync(fixture.sourceFile, entry.replace('flex', 'grid'));
      const next = await waitFor(
        () =>
          settled(run).find(
            ({ cssDigest, invalidatedModules, revision }) =>
              revision.revisionId > first.revision.revisionId &&
              invalidatedModules.includes('src/index.js') &&
              cssDigest !== first.cssDigest,
          ),
        'new revision after a source edit',
      );
      assert.equal(next.revision.sessionId, first.revision.sessionId);
    } finally {
      try {
        await server?.close();
      } finally {
        nodeFs.watch = watch;
        nodeFs.readdirSync = readdir;
      }
    }
  },
);

for (const [label, type, input] of [
  ['publicDir', 'reload-page', 'directory'],
  ['dev.watchFiles', 'reload-page', 'directory'],
  ['dev.watchFiles glob', 'reload-page', 'glob'],
  ['dev.watchFiles reload-server file', 'reload-server', 'file'],
  ['dev.watchFiles reload-server directory', 'reload-server', 'directory'],
]) {
  test(
    `N5 T6.2/T6.3 observes the external Rsbuild ${label}`,
    linux,
    async (t) => {
      const fixture = await makeFixture(t);
      const watched = path.join(fixture.dir, 'watched');
      const runtime = path.join(watched, 'runtime');
      await fs.mkdir(watched);
      await fs.mkdir(runtime, { mode: 0o700 });
      // Detect even a transient mkdir/rmdir in the runtime parent.
      const past = new Date('2000-01-01T00:00:00Z');
      await fs.utimes(runtime, past, past);
      process.env.XDG_RUNTIME_DIR = runtime;
      const candidate = path.join(runtime, 'pandamstyle');
      const client = workspace(t, fixture, candidate);
      const witness = path.join(watched, 'witness.txt');
      const directory = input === 'directory';
      const restart = type === 'reload-server';
      const watchTarget = directory ? watched : witness;
      if (!directory) nodeFs.writeFileSync(witness, 'initial witness');
      const placementPaths = directory
        ? [watched, runtime]
        : [watched, runtime, witness];
      const initialPlacement = await placementState(placementPaths);
      assert.deepEqual(
        initialPlacement[0].entries,
        directory ? ['runtime'] : ['runtime', 'witness.txt'],
      );
      assert.deepEqual(initialPlacement[1].entries, []);
      const core = import.meta.resolve('@rsbuild/core');
      const {
        chokidar_namespaceObject: { default: chokidar },
      } = await import(new URL('./chokidar.js', core));
      const { WebSocketServer } = await import(new URL('./ws.js', core));
      const watchEvent = new AsyncLocalStorage();
      t.after(() => watchEvent.disable());
      const watch = chokidar.watch;
      let activeObservation;
      chokidar.watch = (paths, options) => {
        const watcher = watch(paths, options);
        const cwd = options?.cwd ?? process.cwd();
        if (
          [paths]
            .flat()
            .some((entry) => path.resolve(cwd, entry) === watchTarget)
        ) {
          const current = activeObservation;
          current.watcher = watcher;
          watcher.once('ready', () => {
            current.ready = true;
          });
          const emit = watcher.emit;
          t.mock.method(watcher, 'emit', function (kind, ...args) {
            if (
              !reloadEvents.has(kind) &&
              !['addDir', 'unlinkDir'].includes(kind)
            )
              return emit.call(this, kind, ...args);
            const event = {
              id: current.events.length + 1,
              kind,
              file: path.resolve(cwd, args[0]),
            };
            current.events.push(event);
            return watchEvent.run(event, () => emit.call(this, kind, ...args));
          });
        }
        return watcher;
      };
      t.after(() => {
        chokidar.watch = watch;
      });
      // Tag actual Rsbuild reloads at the server end of the fixture socket.
      // Async context follows each watcher dispatch even if its send is deferred.
      const emitConnection = WebSocketServer.prototype.emit;
      t.mock.method(
        WebSocketServer.prototype,
        'emit',
        function (kind, ...args) {
          const current = activeObservation;
          if (
            kind === 'connection' &&
            args[1].socket.localPort === current?.port
          ) {
            const [peer] = args;
            const send = peer.send;
            t.mock.method(peer, 'send', function (data, ...sendArgs) {
              const message = JSON.parse(data);
              if (message.type === 'full-reload') {
                const event = watchEvent.getStore();
                const id =
                  event && current.events[event.id - 1] === event
                    ? event.id
                    : null;
                current.sentReloads.push(id);
                if (id !== null)
                  data = JSON.stringify({ ...message, watchEvent: id });
              }
              return send.call(this, data, ...sendArgs);
            });
          }
          return emitConnection.call(this, kind, ...args);
        },
      );
      let register;
      const resolutions = wrapAgentEntry(t, (...args) => register(...args));
      const isPublicDir = label === 'publicDir';
      let watchPath = watchTarget;
      if (input === 'glob')
        watchPath = path.join(path.relative(fixture.root, watched), '**/*');
      if (directory && !restart)
        watchPath = path.relative(process.cwd(), watched);
      const config = {
        server: {
          host: '127.0.0.1',
          port: 0,
          publicDir: isPublicDir ? { name: watched, watch: true } : false,
        },
        dev: {
          client: { path: '/_pms_hmr' },
          watchFiles: isPublicDir ? [] : [{ paths: watchPath, type }],
        },
      };
      let baseline;
      for (const phase of ['baseline', 'refused', 'control']) {
        const disabled = phase === 'baseline';
        const control = phase === 'control';
        const gate = Promise.withResolvers();
        const attempts = [];
        const compiles = [];
        const messages = [];
        let forwarded;
        let registrationReady;
        let socket;
        const observation = { events: [], sentReloads: [], restarts: [] };
        activeObservation = observation;
        register = async (startBridge, options) => {
          attempts.push([...options.watchRoots]);
          await gate.promise;
          registrationReady =
            observation.ready && socket?.readyState === WebSocket.OPEN;
          forwarded = control
            ? {
                ...options,
                watchRoots: options.watchRoots.filter((dir) => dir !== watched),
              }
            : options;
          return startBridge(forwarded);
        };
        const placementEvents = [];
        const placementWatches = [];
        let run;
        let server;
        try {
          if (!control) {
            // These are all the existing inodes under the protected root.
            // A new subtree first changes one of the watched directories.
            for (const file of placementPaths) {
              const watcher = nodeFs.watch(file, (kind, name) =>
                placementEvents.push({ file, kind, name }),
              );
              placementWatches.push(watcher);
              watcher.on('error', (error) =>
                placementEvents.push({ file, error }),
              );
            }
          }
          run = await host(fixture, 'development', {
            config,
            options: { agent: disabled ? false : undefined },
            setup(api) {
              if (disabled) {
                // Give the reference socket the same view of the first compile.
                api.onAfterCreateCompiler(({ compiler }) => {
                  compiler.hooks.watchRun.tapPromise(
                    'watch-baseline',
                    () => gate.promise,
                  );
                });
              }
              api.onAfterDevCompile(({ stats }) => {
                compiles.push(stats.hasErrors());
              });
              api.onRestart(({ action, event, filePath }) => {
                observation.restarts.push({
                  id: watchEvent.getStore()?.id ?? null,
                  kind: event,
                  file: filePath,
                  action,
                });
              });
            },
          });
          ({ server } = await run.instance.startDevServer());
          if (!disabled)
            await waitFor(() => attempts.length, 'the bridge write barrier');
          await waitFor(
            () => observation.ready,
            'the external Rsbuild watcher ready event',
          );
          const { watcher } = observation;
          const cwd = watcher.options.cwd ?? process.cwd();
          const watchedFiles = watcher.getWatched();
          assert.equal(
            Object.keys(watchedFiles).some(
              (dir) => path.resolve(cwd, dir) === runtime,
            ),
            directory,
          );
          if (!directory)
            assert.ok(
              Object.entries(watchedFiles).some(([dir, children]) =>
                children.some(
                  (child) => path.resolve(cwd, dir, child) === witness,
                ),
              ),
              'the real watcher installed the pre-existing witness file',
            );
          observation.port = server.httpServer.address().port;
          const { webSocketToken } = Object.values(server.environments)[0]
            .context;
          socket = new WebSocket(
            `ws://127.0.0.1:${observation.port}/_pms_hmr?token=${webSocketToken}`,
          );
          socket.addEventListener('message', ({ data }) =>
            messages.push(JSON.parse(data)),
          );
          await once(socket, 'open', { signal: t.signal });
          if (!disabled) {
            assert.equal(attempts.length, 1);
            assert.ok(attempts[0].includes(watched));
            const protectedRoots = [
              fixture.root,
              path.join(fixture.root, '.pandamstyle'),
              ...attempts[0],
            ];
            assert.deepEqual(
              protectedRoots
                .map((dir) => path.resolve(dir))
                .filter(
                  (dir) =>
                    candidate === dir || candidate.startsWith(dir + path.sep),
                ),
              [watched],
            );
          }
          assert.deepEqual(await fs.readdir(runtime), []);
          assert.deepEqual(observation.events, []);
          assert.deepEqual(observation.restarts, []);
          assert.ok(
            !messages.some(({ type }) => type === 'full-reload'),
            JSON.stringify(messages),
          );
          gate.resolve();
          const first = await waitFor(
            () => settled(run)[0],
            'the compile after the bridge decision',
          );
          await waitFor(
            () => messages.some(({ type }) => type === 'ok'),
            'successful compilation on HMR',
          );
          if (disabled) {
            assert.equal(resolutions(), 0);
            assert.equal(attempts.length, 0);
          } else {
            assert.equal(
              registrationReady,
              true,
              'watcher and HMR ready at bridge start',
            );
            const [declared] = attempts;
            assert.deepEqual(
              forwarded.watchRoots,
              control
                ? declared.toSpliced(declared.indexOf(watched), 1)
                : declared,
            );
          }
          assert.deepEqual(
            run.warnings.map(JSON.parse),
            phase === 'refused'
              ? [
                  {
                    pandamstyle: 'agent-bridge',
                    started: false,
                    reason: 'runtime-dir-overlap',
                  },
                ]
              : [],
          );
          const receivedReloads = () =>
            messages
              .filter(({ type }) => type === 'full-reload')
              .map((message) => message.watchEvent ?? null);
          const fileEvents = () =>
            observation.events.filter(({ kind }) => reloadEvents.has(kind));
          const checkEffects = async (paths, description) => {
            await waitFor(() => {
              const events = fileEvents();
              return (
                paths.every((file) =>
                  events.some((event) => event.file === file),
                ) &&
                (restart ? observation.restarts : receivedReloads()).length > 0
              );
            }, description);
            await delay(200);
            const expected = restart ? [] : fileEvents().map(({ id }) => id);
            assert.deepEqual(
              [...observation.sentReloads].sort((a, b) => a - b),
              expected,
              `one full-reload sent per watcher file event: ${JSON.stringify(fileEvents())}`,
            );
            assert.deepEqual(
              receivedReloads().sort((a, b) => a - b),
              expected,
              `one full-reload received per watcher file event: ${JSON.stringify(fileEvents())}`,
            );
            assert.deepEqual(
              [...observation.restarts].sort((a, b) => a.id - b.id),
              restart
                ? fileEvents().map((event) => ({ ...event, action: 'dev' }))
                : [],
              'one onRestart call per watcher file event in JS API mode',
            );
          };
          const checkQuiet = async () => {
            await delay(200);
            assert.deepEqual(observation.events, []);
            assert.deepEqual(observation.sentReloads, []);
            assert.deepEqual(receivedReloads(), []);
            assert.deepEqual(observation.restarts, []);
          };
          const trace = () => ({
            compiles: [...compiles],
            plugin: run.events.map(({ kind }) => kind).sort(),
            hmr: messages
              .map(({ type }) => type)
              .filter((type) => type !== 'full-reload')
              .sort(),
          });
          if (control) {
            assert.deepEqual(
              outcome(await client.attach(), 'success').identities.revision,
              first.revision,
            );
            const entries = (await fs.readdir(candidate)).map((file) =>
              path.join(candidate, file),
            );
            assert.deepEqual(entries.map((file) => path.extname(file)).sort(), [
              '.json',
              '.key',
              '.sock',
            ]);
            assert.ok(
              (
                await fs.lstat(entries.find((file) => file.endsWith('.sock')))
              ).isSocket(),
            );
            if (directory) {
              await checkEffects(
                entries,
                'watcher effects for the three bridge entries',
              );
              assert.ok(
                observation.events.every(
                  ({ file }) =>
                    file === candidate || file.startsWith(candidate + path.sep),
                ),
                JSON.stringify(observation.events),
              );
            } else {
              // The glob expands at startup and the file watch names only the witness.
              await checkQuiet();
            }
          } else {
            outcome(await client.attach(), 'owner-required', 'owner-absent');
            await checkQuiet();
          }
          assert.deepEqual(run.failures, []);
          assert.deepEqual(compiles, [false]);
          if (disabled) baseline = trace();
          else assert.deepEqual(trace(), baseline);

          if (!control) {
            const state = await placementState(placementPaths);
            await nextTurn();
            assert.deepEqual(
              { state, events: placementEvents },
              { state: initialPlacement, events: [] },
              'the protected root changed before the witness',
            );
          }
          if (phase === 'refused') {
            nodeFs.writeFileSync(witness, 'witness');
            await checkEffects(
              [witness],
              'an effect from the post-refusal witness',
            );
            assert.ok(
              fileEvents().some(
                ({ kind }) => kind === (directory ? 'add' : 'change'),
              ),
            );
            assert.ok(observation.events.every(({ file }) => file === witness));
            assert.deepEqual(trace(), baseline);
          }
          assert.equal(socket.readyState, WebSocket.OPEN);
        } finally {
          gate.resolve();
          try {
            for (const watcher of placementWatches) watcher.close();
            socket?.close();
            await (server ? server.close() : observation.watcher?.close());
          } finally {
            run?.restoreSignals();
            if (socket)
              await waitFor(
                () => socket.readyState === WebSocket.CLOSED,
                'the HMR socket to close',
              );
          }
        }
        assert.equal(observation.watcher.closed, true);
        assert.equal(await leaseCount(fixture), 0);
        assert.deepEqual(await files(candidate), []);
        if (phase === 'refused' && directory) await fs.unlink(witness);
      }
    },
  );
}

test(
  'Q6 dev opt-out does not resolve the agent entry or install signal handlers',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const resolutions = wrapAgentEntry(t, () =>
      assert.fail('agent entry was loaded'),
    );
    const { run } = await start(t, fixture, { options: { agent: false } });
    await waitFor(() => settled(run).length, 'the opt-out compile');
    assert.equal(resolutions(), 0);
    assert.deepEqual(run.signals, []);
    assert.equal(await leaseCount(fixture), 1);
    outcome(
      await workspace(t, fixture).attach(),
      'owner-required',
      'owner-absent',
    );
  },
);

test(
  'T6.2 resolves the distinct external watch trees passed to the bridge',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const external = {};
    for (const name of [
      'dist',
      'public',
      'plain',
      'cwd',
      'glob',
      'config',
      'dependency',
      'definition',
      'env',
    ]) {
      external[name] = path.join(fixture.dir, name);
      await fs.mkdir(external[name]);
    }
    const definitionFile = path.join(external.definition, 'definition.mjs');
    nodeFs.writeFileSync(
      definitionFile,
      `export default ${JSON.stringify(definition)};`,
    );
    const relativeWatch = path.relative(process.cwd(), external.plain);
    const cwdWatch = path.join(external.cwd, 'inputs');
    await fs.mkdir(cwdWatch);
    const envFile = path.join(external.env, '.env');
    nodeFs.writeFileSync(envFile, 'FIXTURE=1');
    const configFile = path.join(external.config, 'rsbuild.config.mjs');
    const configDependency = path.join(external.dependency, 'dependency.mjs');
    nodeFs.writeFileSync(configFile, '');
    nodeFs.writeFileSync(configDependency, '');
    const watchRoots = [];
    wrapAgentEntry(t, (startBridge, options) => {
      watchRoots.push(...options.watchRoots);
      return startBridge(options);
    });
    const { run } = await start(t, fixture, {
      options: { definition: definitionFile },
      config: {
        _privateMeta: {
          configFilePath: configFile,
          configFileDependencies: [configDependency],
        },
        server: {
          host: '127.0.0.1',
          port: 0,
          publicDir: { name: external.public, watch: false },
        },
        output: { distPath: { root: external.dist } },
        dev: {
          watchFiles: [
            { paths: relativeWatch },
            { paths: 'inputs', options: { cwd: external.cwd } },
            { paths: path.join(external.glob, '**/*.txt') },
            // Rsbuild represents loaded env files as restart paths in this list.
            { paths: envFile, type: 'restart' },
          ],
        },
      },
    });
    await waitFor(
      () => settled(run).length,
      'the first compile with external trees',
    );
    for (const dir of [
      ...Object.values(external).filter((dir) => dir !== external.cwd),
      cwdWatch,
    ]) {
      const candidate = path.join(dir, 'runtime');
      const containing = [...new Set(watchRoots)].filter((watch) =>
        candidate.startsWith(watch + path.sep),
      );
      assert.deepEqual(containing, [dir]);
    }
    outcome(await workspace(t, fixture).attach(), 'success');
  },
);

test(
  'T4.11 the Rsbuild CLI restarts after a reload-server witness and agents reconnect',
  { ...linux, timeout: 65000 },
  async (t) => {
    const fixture = await makeFixture(t);
    const witness = path.join(fixture.dir, 'restart-inputs/reload.txt');
    await fs.mkdir(path.dirname(witness));
    nodeFs.writeFileSync(witness, 'first');
    const config = path.join(fixture.root, 'rsbuild.config.mjs');
    const adapter = new URL('../src/index.js', import.meta.url).href;
    nodeFs.writeFileSync(
      config,
      `
    import { pandamstyle } from ${JSON.stringify(adapter)};
    export default {
      source: { entry: { index: './src/index.js' } },
      server: { host: '127.0.0.1', port: 0 },
      dev: { cliShortcuts: false, watchFiles: [{ paths: ${JSON.stringify(witness)}, type: 'reload-server' }] },
      plugins: [pandamstyle({
        definition: { systemId: 'rsbuild-owner@1', tokens: {}, themes: {}, recipes: {}, conditions: {} },
        roots: ['src'],
        onEvent(event) {
          if (event.kind === 'settled') process.send({ kind: 'settled', revision: event.revision });
        },
      })],
    };
  `,
    );
    const cli = new URL(
      '../bin/rsbuild.js',
      import.meta.resolve('@rsbuild/core'),
    );
    const preload = new URL('./owner-cli-probe.mjs', import.meta.url);
    const child = fork(cli, ['dev', '--config-loader', 'native'], {
      cwd: fixture.root,
      env: {
        ...process.env,
        PMS_RSBUILD_WATCH_WITNESS: witness,
        NODE_ENV: 'development',
        NO_COLOR: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      execArgv: ['--import', preload.href],
    });
    const exited = once(child, 'exit');
    fixture.cleanups.push(async () => {
      child.kill('SIGKILL');
      await exited;
    });
    const events = [];
    let log = '';
    child.on('message', (message) => events.push(message));
    child.stdout.on('data', (data) => {
      log += data;
    });
    child.stderr.on('data', (data) => {
      log += data;
    });
    const waitForCli = async (read, description) => {
      try {
        return await waitFor(
          () => {
            assert.equal(child.exitCode, null, log);
            assert.equal(child.signalCode, null, log);
            return read();
          },
          description,
          25000,
        );
      } catch (error) {
        throw new Error(`${error.message}\n${log}`, { cause: error });
      }
    };
    await waitForCli(
      () => events.some(({ kind }) => kind === 'watch-ready'),
      'CLI restart watcher readiness',
    );
    const initial = await waitForCli(
      () => events.find(({ kind }) => kind === 'settled'),
      'first CLI compile',
    );
    const client = workspace(t, fixture);
    assert.equal((await files(fixture.runtimeDir)).length, 3, log);
    assert.deepEqual(
      outcome(await client.attach(), 'success').identities.revision,
      initial.revision,
    );
    nodeFs.writeFileSync(witness, 'second');
    const next = await waitForCli(
      () =>
        events.find(
          ({ revision }) =>
            revision && revision.sessionId !== initial.revision.sessionId,
        ),
      'a restarted CLI owner',
    );
    assert.match(log, /restarting server as reload\.txt changed/);
    outcome(
      await client.dispatch('session.status'),
      'owner-required',
      'owner-closed',
    );
    const reconnected = outcome(await client.attach(), 'success');
    assert.equal(
      reconnected.result.previousSessionId,
      initial.revision.sessionId,
    );
    assert.deepEqual(reconnected.identities.revision, next.revision);
    assert.equal(await leaseCount(fixture), 1);
    child.kill('SIGTERM');
    const [code, signal] = await exited;
    assert.equal(signal, null);
    assert.equal(code, 143);
    assert.deepEqual(await files(fixture.runtimeDir), []);
    assert.equal(await leaseCount(fixture), 0);
  },
);
