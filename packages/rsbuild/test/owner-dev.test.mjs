/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import nodeFs from 'node:fs';
import fs from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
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
    await fs.writeFile(definitionFile, contents('pending@1'));
    const { run } = await start(t, fixture, {
      options: { definition: definitionFile },
      setup(api) {
        api.onAfterCreateCompiler(() =>
          fs.writeFile(definitionFile, contents('committed@1')),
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

    const edit = fs.writeFile(fixture.sourceFile, source('grid'));
    const checks = Array.from({ length: 20 }, () =>
      client.dispatch('check', { rev: first.revision }),
    );
    await edit;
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
    const competing = await start(t, fixture);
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
    compiler.watching.invalidate();
    const second = await waitFor(
      () => competing.run.failures[1],
      'a second watchRun on the same compiler',
    );
    assert.equal(competing.run.compiler, compiler);
    assert.match(second.message, /PMS_SESSION_CLOSED/);
    assert.equal(settled(competing.run).length, 0);
    await competing.server.close();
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
  'T4.13(b) a failed watcher acquisition closes the earlier handle and releases the lease',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const definitionFile = path.join(fixture.root, 'design.mjs');
    await fs.writeFile(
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
    const { run, server } = await start(t, fixture, {
      options: { definition: definitionFile },
    });
    const error = await waitFor(
      () => run.failures[0],
      'the injected watcher failure',
    );
    assert.match(error.message, /injected second watch failure/);
    assert.deepEqual(watched, [{ closed: true }]);
    assert.equal(await leaseCount(fixture), 0);
    assert.deepEqual(await files(fixture.runtimeDir), []);
    await server.close();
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

test(
  'N5 waits for the real Rsbuild watcher and HMR before allowing bridge writes',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const watched = path.join(fixture.dir, 'watched');
    const runtime = path.join(watched, 'runtime');
    await fs.mkdir(watched);
    // Watch the existing parent and place the candidate directly below it.
    await fs.mkdir(runtime, { mode: 0o700 });
    process.env.XDG_RUNTIME_DIR = runtime;
    const candidate = path.join(runtime, 'pandamstyle');
    const client = workspace(t, fixture, candidate);
    const core = import.meta.resolve('@rsbuild/core');
    const {
      chokidar_namespaceObject: { default: chokidar },
    } = await import(new URL('./chokidar.js', core));
    const watch = chokidar.watch;
    let ready;
    chokidar.watch = (...args) => {
      const watcher = watch(...args);
      if (args[0].includes(watched)) ready = once(watcher, 'ready');
      return watcher;
    };
    t.after(() => {
      chokidar.watch = watch;
    });
    const entered = [];
    const gates = [];
    const observedRoots = [];
    let removeWatchRoot = false;
    wrapAgentEntry(t, async (startBridge, options) => {
      const gate = Promise.withResolvers();
      gates.push(gate);
      observedRoots.push(
        options.watchRoots.filter((dir) =>
          candidate.startsWith(dir + path.sep),
        ),
      );
      entered.push(true);
      await gate.promise;
      return startBridge({
        ...options,
        watchRoots: options.watchRoots.filter(
          (dir) => !removeWatchRoot || dir !== watched,
        ),
      });
    });
    t.after(() => {
      for (const gate of gates) gate.resolve();
    });
    const config = {
      server: {
        host: '127.0.0.1',
        port: 0,
        publicDir: { name: watched, watch: true },
      },
      dev: { client: { path: '/_pms_hmr' } },
    };
    for (const allow of [false, true]) {
      removeWatchRoot = allow;
      const index = Number(allow);
      const { run, server } = await start(t, fixture, { config });
      let socket;
      try {
        await waitFor(() => entered[index], 'the bridge write barrier');
        assert.ok(
          ready,
          'no Rsbuild watcher was opened for the external directory',
        );
        await ready;
        const { webSocketToken } = Object.values(server.environments)[0]
          .context;
        socket = new WebSocket(
          `ws://127.0.0.1:${server.httpServer.address().port}/_pms_hmr?token=${webSocketToken}`,
        );
        const messages = [];
        socket.addEventListener('message', ({ data }) =>
          messages.push(JSON.parse(data).type),
        );
        await once(socket, 'open');
        // Positive control, before allowing registration.
        await fs.writeFile(
          path.join(watched, `witness-${index}.txt`),
          'witness',
        );
        await waitFor(
          () => messages.includes('full-reload'),
          'a watcher-driven full-reload',
        );
        messages.length = 0;
        assert.deepEqual(observedRoots[index], [watched]);
        gates[index].resolve();
        await waitFor(
          () => settled(run).length,
          'the compile after registration',
        );
        if (allow) {
          outcome(await client.attach(), 'success');
          assert.equal((await files(candidate)).length, 3);
          await waitFor(
            () => messages.includes('full-reload'),
            'the reload caused by bridge entries',
          );
        } else {
          outcome(await client.attach(), 'owner-required', 'owner-absent');
          assert.deepEqual(await files(runtime), []);
          assert.deepEqual(run.warnings.map(JSON.parse), [
            {
              pandamstyle: 'agent-bridge',
              started: false,
              reason: 'runtime-dir-overlap',
            },
          ]);
          await delay(200);
          assert.ok(
            !messages.includes('full-reload'),
            JSON.stringify(messages),
          );
        }
      } finally {
        gates[index]?.resolve();
        socket?.close();
        await server.close();
        run.restoreSignals();
      }
    }
  },
);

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
    await fs.writeFile(
      definitionFile,
      `export default ${JSON.stringify(definition)};`,
    );
    const relativeWatch = path.relative(process.cwd(), external.plain);
    const cwdWatch = path.join(external.cwd, 'inputs');
    await fs.mkdir(cwdWatch);
    const envFile = path.join(external.env, '.env');
    await fs.writeFile(envFile, 'FIXTURE=1');
    const configFile = path.join(external.config, 'rsbuild.config.mjs');
    const configDependency = path.join(external.dependency, 'dependency.mjs');
    await fs.writeFile(configFile, '');
    await fs.writeFile(configDependency, '');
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
    await fs.writeFile(witness, 'first');
    const config = path.join(fixture.root, 'rsbuild.config.mjs');
    const adapter = new URL('../src/index.js', import.meta.url).href;
    await fs.writeFile(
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
    await fs.writeFile(witness, 'second');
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
