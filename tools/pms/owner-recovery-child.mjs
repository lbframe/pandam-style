/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { setImmediate as nextTurn } from 'node:timers/promises';

const { framework, mode, root, entry, options, cacheDir } = JSON.parse(
  process.argv[2],
);
const pendingCloses = new Set();
const watchers = new Set();
const unhandled = [];
process.on('unhandledRejection', (error) => unhandled.push(String(error)));

function wrapClose(name, close) {
  return async function (...args) {
    const call = { name };
    pendingCloses.add(call);
    try {
      return await close.apply(this, args);
    } finally {
      pendingCloses.delete(call);
    }
  };
}

function observeRsbuildWatchers() {
  const watch = fs.watch;
  const adapter = new URL(
    '../../packages/rsbuild/src/index.js',
    import.meta.url,
  ).href;
  fs.watch = function (file, ...args) {
    const watcher = watch.call(this, file, ...args);
    if (new Error().stack.split('\n')[2]?.includes(adapter)) {
      const handle = { file };
      watchers.add(handle);
      watcher.once('close', () => watchers.delete(handle));
    }
    return watcher;
  };
}

function heldBuild(compile) {
  const reached = Promise.withResolvers();
  const release = Promise.withResolvers();
  let task;
  return {
    async hold(revision) {
      reached.resolve({ revision });
      await release.promise;
    },
    start() {
      task = compile();
      return Promise.race([
        reached.promise,
        task.then(() =>
          assert.fail('build completed without reaching its hold'),
        ),
      ]);
    },
    async close() {
      release.resolve();
      await task;
    },
    // The host reported the failure through its own build result.
    async closeRejected() {
      release.resolve();
      await task.catch(() => {});
    },
  };
}

async function vite() {
  const host = await import('vite');
  const { pandamstyle } = await import('../../packages/vite/src/index.js');
  const plugin = pandamstyle(options);
  for (const hook of ['closeBundle', 'closeServer', 'closePreviewServer'])
    plugin[hook] = wrapClose(hook, plugin[hook]);
  const config = {
    configFile: false,
    root,
    cacheDir: `${cacheDir}-${process.pid}`,
    logLevel: 'silent',
    plugins: [plugin],
    server: {
      host: '127.0.0.1',
      port: 0,
      ws: false,
      middlewareMode: mode === 'middleware',
    },
  };
  if (mode === 'build') {
    const run = heldBuild(() => host.build(config));
    let revision;
    config.plugins.push({
      name: 'observe-held-vite-owner',
      enforce: 'post',
      moduleParsed(info) {
        if (info.id === entry) revision = info.meta.pandamstyle?.revision;
      },
      writeBundle: {
        order: 'pre',
        sequential: true,
        handler: () => run.hold(revision),
      },
    });
    return run;
  }
  const server = await host.createServer(config);
  let http;
  return {
    async start() {
      if (mode === 'middleware') {
        assert.ok(await server.transformRequest('/src/main.js'));
        http = createHttpServer(server.middlewares);
        await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
      } else {
        await server.listen();
        http = server.httpServer;
      }
      return { port: http.address().port };
    },
    async close() {
      try {
        await server.close();
      } finally {
        if (mode === 'middleware' && http?.listening)
          await new Promise((resolve) => http.close(resolve));
      }
    },
  };
}

async function rsbuild() {
  const { host, waitFor } = await import(
    '../../packages/rsbuild/test/owner-fixture.mjs'
  );
  const findRevision = (kind) =>
    run.events.find((event) => event.kind === kind)?.revision;
  const build = heldBuild(async () => {
    const { stats } = await run.instance.build();
    assert.equal(stats.hasErrors(), false);
  });
  const run = await host(
    { root },
    mode === 'build' ? 'production' : 'development',
    {
      options,
      wrapClose,
      setup(api) {
        if (mode === 'build')
          api.onAfterBuild({
            order: 'pre',
            handler: () => build.hold(findRevision('transform')),
          });
      },
    },
  );
  run.restoreSignals();
  if (mode === 'build') return build;
  let server;
  return {
    async start() {
      // The compiler's failed hook is the rejection witness. Rsbuild may
      // resolve startDevServer even when its first watchRun failed.
      const starting = run.instance
        .startDevServer()
        .then(({ server: actual }) => {
          server = actual;
        });
      void starting.catch(() => {});
      const compiled = await waitFor(
        () => run.failures[0] ?? findRevision('settled'),
        'Rsbuild first compile result',
      );
      if (compiled instanceof Error) {
        await starting.catch(() => {});
        throw compiled;
      }
      await starting;
      return { revision: compiled };
    },
    async invalidate() {
      const compiler = run.compiler;
      assert.ok(compiler.watching);
      const failureCount = run.failures.length;
      compiler.watching.invalidate();
      const compiled = await waitFor(
        () => run.failures[failureCount] ?? findRevision('settled'),
        'second watchRun on the same Rspack compiler',
      );
      assert.equal(run.compiler, compiler);
      assert.ok(!findRevision('settled'), 'the rejected host never compiled');
      if (compiled instanceof Error) throw compiled;
    },
    async close() {
      await server?.close();
    },
  };
}

if (framework === 'rsbuild') observeRsbuildWatchers();
const createHost = framework === 'vite' ? vite : rsbuild;
let run;
let rejected;
process.on('message', async (command) => {
  let result;
  let failure;
  try {
    if (command === 'start') {
      assert.equal(run, undefined, 'close before trying a new host instance');
      rejected = false;
      run = await createHost();
      result = await run.start();
    } else if (command === 'invalidate') {
      await run.invalidate();
    } else {
      assert.equal(command, 'close');
      await (rejected && run.closeRejected ? run.closeRejected() : run.close());
      run = undefined;
    }
  } catch (error) {
    if (command === 'start') rejected = true;
    failure = {
      diagnosticCode: error.diagnostics?.[0]?.code,
      message: error.message,
      // Rolldown's build rejection wraps the plugin error in `errors`.
      reasons: (error.errors ?? [error]).flatMap(
        ({ diagnostics }) =>
          diagnostics?.map(({ context }) => context?.reason) ?? [],
      ),
    };
  }
  await nextTurn();
  process.send({
    result,
    failure,
    pendingCloses: [...pendingCloses].map(({ name }) => name),
    watchers: [...watchers].map(({ file }) => file).sort(),
    unhandled,
  });
});
