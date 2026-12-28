/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { build, createLogger, createServer, preview } from 'vite';
import inspection from '../../../.pms-test-support/compiler-inspection.cjs';
import {
  assertCustomOutputPublication,
  assertFixtureMembers,
} from '../../../tools/pms/custom-output-publication.mjs';
import { holdNonWatchBuild } from '../../../tools/pms/non-watch-build.mjs';
import {
  holdBridgeClose,
  holdBridgeStart,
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
import { pandamstyle } from '../src/index.js';

const projectId = 'vite-agent-fixture';
const definition = {
  systemId: 'vite-agent@1',
  tokens: { colors: { ink: { value: '#123456', visibility: 'public' } } },
};
const source = `
import { create, props, token } from '../.pandamstyle/design.pandamstyle';
const styles = create({ box: { color: token('colors.ink') } });
export const box = props(styles.box);
document.body.className = box.className;
`;
const editedSource = source.replace(
  "color: token('colors.ink')",
  "display: 'grid'",
);
const branch = fileURLToPath(new URL('../src/index.js', import.meta.url));
const bin = fileURLToPath(
  new URL('../../../node_modules/vite/bin/vite.js', import.meta.url),
);
const linux = { skip: process.platform !== 'linux', timeout: 15000 };

async function fixture(t, options = {}, runtimeParent = '') {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-vite-owner-'));
  const root = path.join(directory, 'app');
  const runtime = path.join(directory, runtimeParent, 'runtime');
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const previous = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  t.after(() => {
    if (previous === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previous;
  });
  await fs.mkdir(runtime, { mode: 0o700, recursive: true });
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  fsSync.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  fsSync.writeFileSync(
    path.join(root, 'index.html'),
    '<script type="module" src="/src/main.js"></script>',
  );
  const file = path.join(root, 'src/main.js');
  fsSync.writeFileSync(file, source);
  const outDir = path.join(root, '.pandamstyle');
  const pluginOptions = { projectId, definition, roots: ['src'], ...options };
  const plugin = pandamstyle(pluginOptions);
  const config = {
    configFile: false,
    root,
    cacheDir: path.join(directory, 'vite-cache'),
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: [plugin],
  };
  const bridgeDir = path.join(runtime, 'pandamstyle');
  const client = (grants = ['consult']) => {
    const workspace = inspection.createWorkspaceBinding({
      projectDir: root,
      runtimeDir: bridgeDir,
    });
    t.after(() => workspace.dispose());
    const capability = workspace.mintCapability({ grants });
    const request = (operation, input) =>
      workspace.dispatch(
        { protocolVersion: 1, operation, input },
        { capability },
      );
    return {
      request,
      attach: () => request('session.attach', { protocolVersions: [1] }),
    };
  };
  return {
    directory,
    root,
    runtime,
    file,
    outDir,
    bridgeDir,
    config,
    plugin,
    pluginOptions,
    ...client(),
    client,
    entries: async () =>
      fs.readdir(bridgeDir).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return [];
      }),
    async leases() {
      const name =
        '@pandamstyle-output-' +
        createHash('sha256').update(outDir).digest('hex');
      return (await fs.readFile('/proc/net/unix', 'utf8'))
        .split('\n')
        .filter((line) => line.endsWith(name)).length;
    },
  };
}

function failure(response, reason) {
  assert.equal(response.outcome, 'owner-required');
  assert.equal(response.failure.reason, reason);
}

async function idle(f) {
  failure(await f.attach(), 'owner-absent');
  assert.equal(await f.leases(), 0);
  assert.deepEqual(await f.entries(), []);
}

async function discoverPublication(f) {
  const response = await f.request('discover', {
    include: ['owners', 'artifacts'],
  });
  assert.equal(response.outcome, 'success');
  return response.result;
}

function assertPublisher(artifacts, previous, revision) {
  assert.ok(revision);
  assert.equal(artifacts.label, 'observed');
  assert.equal(artifacts.directory, true);
  assert.ok(artifacts.generationId > previous.generationId);
  assert.deepEqual(artifacts.publishedBy, revision);
  assert.deepEqual(artifacts.freshness, {
    status: 'unverified',
    reason: 'owner-absent',
    ownerSessionId: null,
  });
}

function readMembers(f) {
  return Promise.all(
    ['design.pandamstyle.js', 'styles.css'].map((name) =>
      fs.readFile(path.join(f.outDir, name)),
    ),
  );
}

function cssRevision(server) {
  return cssRevisionAt(server.httpServer.address().port);
}

async function cssRevisionAt(port) {
  const response = await fetch(`http://127.0.0.1:${port}/__pandamstyle.css`);
  assert.equal(response.status, 200);
  const value = response.headers.get('X-PandamStyle-Revision');
  await response.text();
  const split = value.lastIndexOf('-');
  return {
    projectId,
    sessionId: value.slice(0, split),
    revisionId: Number(value.slice(split + 1)),
  };
}

async function matchesHost(f, revision) {
  const attached = await f.attach();
  assert.equal(attached.outcome, 'success', JSON.stringify(attached.failure));
  assert.deepEqual(attached.identities.revision, revision);
  assert.deepEqual(
    (await f.request('session.status', {})).identities.revision,
    revision,
  );
  assert.equal(
    (await f.request('check', { rev: revision })).outcome,
    'success',
  );
  assert.equal(await f.leases(), 1);
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function wrapViteAgentEntry(
  t,
  wrap,
  adapter = new URL('../src/index.js', import.meta.url).href,
) {
  const entry = '@pandamstyle/compiler/agent';
  const key = 'pandamstyle.vite.fixture.bridge';
  const symbol = Symbol.for(key);
  const url = `data:text/javascript,${encodeURIComponent(
    `import { startOwnerBridge as start } from ${JSON.stringify(import.meta.resolve(entry))};
     export const startOwnerBridge = (options) =>
       globalThis[Symbol.for(${JSON.stringify(key)})](start, options);`,
  )}`;
  globalThis[symbol] = wrap;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === entry && context.parentURL === adapter)
        return { url, shortCircuit: true };
      return next(specifier, context);
    },
  });
  t.after(() => {
    hook.deregister();
    delete globalThis[symbol];
  });
}

// The watcher of Vite drops a change of a path that comes less than 50 ms after
// the change before, so a file that was just saved is not saved again at once.
const watcherReady = () => delay(200);

async function until(predicate, describeTimeout) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await predicate();
    if (result) return result;
    await delay(25);
  }
  assert.fail(
    describeTimeout?.() ?? 'timed out waiting for Vite lifecycle observation',
  );
}

test('option rejects undeclared fields and grants', () => {
  for (const agent of [
    true,
    null,
    {},
    { grants: [] },
    { grants: ['publish'] },
    { grants: ['consult', 'publish'] },
    { grants: ['consult'], runtimeDir: '/x' },
  ]) {
    assert.throws(() => pandamstyle({ agent }), {
      code: 'PMS_UNSUPPORTED_FEATURE',
    });
  }
});

test(
  'dev disabled: no agent resolution, with an initialized Project Service',
  linux,
  async (t) => {
    const f = await fixture(t, { agent: false });
    const resolved = [];
    const hook = registerHooks({
      resolve(specifier, context, next) {
        if (specifier === '@pandamstyle/compiler/agent')
          resolved.push(specifier);
        return next(specifier, context);
      },
    });
    try {
      const server = await createServer(f.config);
      try {
        await idle(f);
        await server.listen();
        await cssRevision(server);
        assert.equal(await f.leases(), 1);
        failure(await f.attach(), 'owner-absent');
        assert.deepEqual(resolved, []);
      } finally {
        await server.close();
      }
    } finally {
      hook.deregister();
    }
    await idle(f);
  },
);

test(
  'T3.3: Vite dev session matches CSS identity, survives checks and retires on close',
  linux,
  async (t) => {
    const f = await fixture(t);
    const server = await createServer(f.config);
    try {
      await idle(f);
      await server.listen();
      const previous = await cssRevision(server);
      await matchesHost(f, previous);
      const audit = await f.request('audit.materialize', {
        rev: previous,
        expectedGenerationId: 1,
      });
      assert.deepEqual(
        [audit.outcome, audit.failure.reason],
        ['denied-access', 'missing-grant'],
      );
      const graph = server.environments.client.moduleGraph;
      await server.transformRequest('/src/main.js');
      await server.watcher.unwatch(f.file);
      const nextSource = source.replace(
        'styles.box);',
        'styles.box); // source edit',
      );
      fsSync.writeFileSync(f.file, nextSource);
      const updated = f.plugin.handleHotUpdate({
        file: f.file,
        modules: [...graph.getModulesByFile(f.file)],
        server,
        read: () => nextSource,
      });
      const responses = await Promise.all([
        updated,
        ...Array.from({ length: 20 }, () =>
          f.request('check', { rev: previous }),
        ),
      ]);
      for (const response of responses.slice(1)) {
        assert.ok(['success', 'stale-revision'].includes(response.outcome));
        if (response.outcome === 'success')
          assert.deepEqual(response.identities.revision, previous);
      }
      const current = await cssRevision(server);
      assert.notEqual(current.revisionId, previous.revisionId);
      assert.equal(
        (await f.request('check', { rev: previous })).outcome,
        'stale-revision',
      );
      await matchesHost(f, current);
      assert.equal((await f.entries()).length, 3);
    } finally {
      await server.close();
    }
    failure(await f.request('session.status', {}), 'owner-closed');
    failure(await f.client().attach(), 'owner-absent');
    await idle(f);
  },
);

test('T3.3: Vite dev owner is unreachable after SIGKILL', linux, async (t) => {
  const f = await fixture(t);
  await idle(f);
  const child = fork(
    new URL('./owner-dev-child.mjs', import.meta.url),
    [f.root, JSON.stringify(f.pluginOptions)],
    { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] },
  );
  const exited = once(child, 'exit');
  try {
    const [port] = await Promise.race([
      once(child, 'message', { signal: t.signal }),
      exited.then((status) =>
        assert.fail(`Vite exited before dev readiness: ${status}`),
      ),
    ]);
    await matchesHost(f, await cssRevisionAt(port));
    const names = (await f.entries()).sort();
    assert.equal(names.length, 3);

    assert.equal(child.kill('SIGKILL'), true);
    assert.deepEqual(await exited, [null, 'SIGKILL']);

    failure(await f.request('session.status', {}), 'owner-closed');
    failure(await f.client().attach(), 'owner-unreachable');
    assert.deepEqual((await f.entries()).sort(), names);
    assert.equal(await f.leases(), 0);
  } finally {
    child.kill('SIGKILL');
    await exited;
  }
});

test('T4.4 Vite dev holds the lease after bridge close', linux, async (t) => {
  const f = await fixture(t);
  const held = holdBridgeClose(f.bridgeDir, f.leases);
  wrapViteAgentEntry(t, held.wrap);
  const server = await createServer(f.config);
  try {
    await server.listen();
    await matchesHost(f, await cssRevision(server));
    await held.verify(() => server.close());
  } finally {
    await server.close();
  }
  await idle(f);
});

test('T4.4 Vite build holds the lease after bridge close', linux, async (t) => {
  const f = await fixture(t);
  const held = holdBridgeClose(f.bridgeDir, f.leases);
  wrapViteAgentEntry(t, held.wrap);
  await held.verify(() => build(f.config));
  await idle(f);
});

test(
  'T4.14 Vite non-watch build has no close handle during bridge start',
  linux,
  async (t) => {
    const f = await fixture(t);
    const held = holdNonWatchBuild({
      runtimeDir: f.bridgeDir,
      leaseCount: f.leases,
      entries: f.entries,
    });
    wrapViteAgentEntry(t, held.wrap);
    observeCloseBundle(f.plugin, function (close) {
      held.trace.push('closeBundle ' + this.environment.name);
      return close();
    });

    const result = await held.verify(build(f.config), 'closeBundle client');
    assert.ok(
      result.output.some((output) => output.type === 'chunk' && output.isEntry),
    );
    assert.notEqual(typeof result.close, 'function');
    await idle(f);
  },
);

test('T4.12 Vite dev returns to its pre-client fd count', linux, async (t) => {
  const f = await fixture(t);
  await withDevHost(
    t,
    new URL('./owner-dev-child.mjs', import.meta.url),
    [f.root, JSON.stringify(f.pluginOptions)],
    async (pid, port) => {
      const revision = await verifyClientDescriptors(pid, f.root, f.bridgeDir);
      assert.deepEqual(revision, await cssRevisionAt(port));
      assert.equal(await f.leases(), 1);
    },
  );
});

test(
  'T4.12 a read the host ends after readiness is not in the baseline',
  linux,
  async (t) => {
    const f = await fixture(t);
    await withDevHost(
      t,
      new URL('./owner-dev-transient-child.mjs', import.meta.url),
      [f.root, JSON.stringify(f.pluginOptions)],
      (pid) => verifyClientDescriptors(pid, f.root, f.bridgeDir),
    );
  },
);

test(
  'T3.1 C1/C2 and T3.4: completed Vite builds publish or reuse independently of member readability',
  linux,
  async (t) => {
    const f = await fixture(t);
    await build(f.config);
    const previous = (await discoverPublication(f)).artifacts;
    fsSync.writeFileSync(f.file, editedSource);
    const observed = deferred();
    const go = deferred();
    let revision;
    const config = {
      ...f.config,
      plugins: [
        ...f.config.plugins,
        {
          name: 'host-identity',
          moduleParsed(info) {
            if (info.id === f.file) revision = info.meta.pandamstyle?.revision;
          },
          writeBundle: {
            order: 'pre',
            async handler() {
              observed.resolve();
              await go.promise;
            },
          },
        },
      ],
    };
    const task = build(config);
    try {
      await Promise.race([
        observed.promise,
        task.then(() => assert.fail('build escaped the hold')),
      ]);
      assert.ok(revision);
      await matchesHost(f, revision);
      assert.equal(
        (await f.request('check', { rev: revision })).outcome,
        'success',
      );
      assert.equal(
        (await discoverPublication(f)).artifacts.generationId,
        previous.generationId,
      );
    } finally {
      go.resolve();
      await task;
    }
    failure(await f.request('session.status', {}), 'owner-closed');
    await idle(f);
    const state = JSON.parse(
      await fs.readFile(
        path.join(f.root, '..pandamstyle.pms-state.json'),
        'utf8',
      ),
    );
    assert.deepEqual(state.artifactRevisionIdentity, revision);
    const manifest = JSON.parse(
      await fs.readFile(path.join(f.outDir, 'manifest.json'), 'utf8'),
    );
    assert.equal(manifest.systemId, definition.systemId);
    const bytes = await readMembers(f);
    await assertFixtureMembers(f.outDir, bytes, 'vite', 'grid');
    assert.deepEqual(
      bytes[1],
      await fs.readFile(path.join(f.root, 'dist/pandamstyle/styles.css')),
    );
    const published = await discoverPublication(f);
    assert.equal(published.owners.total, 0);
    assert.deepEqual(published.owners.entries, []);
    assert.equal(published.artifacts.generationId, state.generationId);
    assertPublisher(published.artifacts, previous, revision);

    await build(config);
    await idle(f);
    assert.notEqual(
      revision.sessionId,
      published.artifacts.publishedBy.sessionId,
    );
    const reused = await discoverPublication(f);
    assert.equal(reused.owners.total, 0);
    assert.deepEqual(reused.owners.entries, []);
    assert.deepEqual(reused.artifacts, published.artifacts);
    assert.deepEqual(await readMembers(f), bytes);

    const css = path.join(f.outDir, 'styles.css');
    await t.test('mode 000', { skip: process.getuid() === 0 }, async () => {
      const { mode } = await fs.stat(css);
      await fs.chmod(css, 0o000);
      try {
        assert.deepEqual(await discoverPublication(f), reused);
        await assert.rejects(readMembers(f), { code: 'EACCES', path: css });
      } finally {
        await fs.chmod(css, mode & 0o777);
      }
    });
    await fs.unlink(css);
    assert.deepEqual(await discoverPublication(f), reused);
    await assert.rejects(readMembers(f), { code: 'ENOENT', path: css });
  },
);

for (const seedDefault of [false, true]) {
  test(
    `T3.2: Vite custom output ${seedDefault ? 'preserves an earlier default fact' : 'leaves default provenance unknown'}`,
    linux,
    async (t) => {
      const f = await fixture(t);
      await assertCustomOutputPublication({
        host: 'vite',
        root: f.root,
        seedDefault,
        discover: () => discoverPublication(f),
        async runBuild({ outDir, display }) {
          const entry = editedSource
            .replace("'grid'", `'${display}'`)
            .replace('../.pandamstyle/', `../${outDir ?? '.pandamstyle'}/`);
          fsSync.writeFileSync(f.file, entry);
          let revision;
          await build({
            ...f.config,
            plugins: [
              pandamstyle({ ...f.pluginOptions, outDir }),
              {
                name: 'host-identity',
                moduleParsed(info) {
                  if (info.id === f.file)
                    revision = info.meta.pandamstyle?.revision;
                },
              },
            ],
          });
          await idle(f);
          return revision;
        },
      });
    },
  );
}

test(
  'T3.1 C3/C4: rejected Vite builds close cleanly and retain the committed generation',
  linux,
  async (t) => {
    const f = await fixture(t);
    await build(f.config);
    const previous = (await discoverPublication(f)).artifacts;
    const bytes = await readMembers(f);
    fsSync.writeFileSync(f.file, editedSource);

    await assert.rejects(
      build({
        ...f.config,
        plugins: [
          f.plugin,
          {
            name: 'reject-before-publication',
            buildStart: {
              order: 'post',
              async handler() {
                assert.equal((await f.attach()).outcome, 'success');
                throw new Error('injected rejection before publication');
              },
            },
          },
        ],
      }),
      /injected rejection before publication/,
    );
    await idle(f);
    const before = await discoverPublication(f);
    assert.equal(before.owners.total, 0);
    assert.deepEqual(before.owners.entries, []);
    assert.deepEqual(before.artifacts, previous);
    assert.deepEqual(await readMembers(f), bytes);

    let revision;
    await assert.rejects(
      build({
        ...f.config,
        plugins: [
          f.plugin,
          {
            name: 'reject-after-publication',
            enforce: 'post',
            moduleParsed(info) {
              if (info.id === f.file)
                revision = info.meta.pandamstyle?.revision;
            },
            writeBundle: {
              order: 'post',
              sequential: true,
              async handler() {
                await matchesHost(f, revision);
                throw new Error('injected rejection after publication');
              },
            },
          },
        ],
      }),
      /injected rejection after publication/,
    );
    await idle(f);
    const after = await discoverPublication(f);
    assert.equal(after.owners.total, 0);
    assert.deepEqual(after.owners.entries, []);
    assertPublisher(after.artifacts, previous, revision);
    await assertFixtureMembers(f.outDir, await readMembers(f), 'vite', 'grid');
  },
);

for (const stage of ['pre', 'post']) {
  test(
    `T3.1 ${stage === 'pre' ? 'C5' : 'C6'}: Vite SIGKILL (${stage} publication)`,
    linux,
    async (t) => {
      const f = await fixture(t);
      await build(f.config);
      const previous = (await discoverPublication(f)).artifacts;
      const bytes = await readMembers(f);
      fsSync.writeFileSync(f.file, editedSource);
      const child = fork(
        new URL('./owner-build-child.mjs', import.meta.url),
        [f.root, f.file, stage, JSON.stringify(f.pluginOptions)],
        { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] },
      );
      const exited = once(child, 'exit');
      try {
        const [held] = await Promise.race([
          once(child, 'message', { signal: t.signal }),
          exited.then((status) =>
            assert.fail(
              `Vite exited before the ${stage} publication hold: ${status}`,
            ),
          ),
        ]);
        assert.equal(held.stage, stage);
        await matchesHost(f, held.revision);
        const names = (await f.entries()).sort();
        assert.equal(names.length, 3);
        child.kill('SIGKILL');
        assert.deepEqual(await exited, [null, 'SIGKILL']);

        failure(await f.request('session.status', {}), 'owner-closed');
        failure(await f.attach(), 'owner-unreachable');
        assert.deepEqual((await f.entries()).sort(), names);
        assert.equal(await f.leases(), 0);
        const { owners, artifacts } = await discoverPublication(f);
        assert.equal(owners.label, 'advertised');
        assert.equal(owners.verified, false);
        assert.equal(owners.total, 1);
        assert.deepEqual(
          owners.entries.map(({ host }) => host),
          ['vite'],
        );
        if (stage === 'pre') {
          assert.deepEqual(artifacts, previous);
          assert.deepEqual(await readMembers(f), bytes);
        } else {
          assertPublisher(artifacts, previous, held.revision);
          await assertFixtureMembers(
            f.outDir,
            await readMembers(f),
            'vite',
            'grid',
          );
        }
      } finally {
        child.kill('SIGKILL');
        await exited;
      }
    },
  );
}

test(
  'prod rejected build releases the bridge and permits reuse',
  linux,
  async (t) => {
    const f = await fixture(t);
    await assert.rejects(
      build({
        ...f.config,
        plugins: [
          ...f.config.plugins,
          {
            name: 'reject-transform',
            enforce: 'post',
            transform(_code, id) {
              if (id === f.file) throw new Error('injected transform failure');
            },
          },
        ],
      }),
      /injected transform failure/,
    );
    await idle(f);
    await build(f.config);
    await idle(f);
    const server = await preview({
      ...f.config,
      preview: { host: '127.0.0.1', port: 0 },
    });
    try {
      await idle(f);
    } finally {
      await server.close();
    }
  },
);

test(
  'dev rejects use during configure and a rejected start leaves nothing',
  linux,
  async (t) => {
    const f = await fixture(t);
    let savedServer;
    try {
      await assert.rejects(
        createServer({
          ...f.config,
          plugins: [
            ...f.config.plugins,
            {
              name: 'startup-request',
              async configureServer(server) {
                savedServer = server;
                await assert.rejects(
                  server.transformRequest('/src/main.js'),
                  (error) =>
                    error.code === 'PMS_UNSUPPORTED_FEATURE' &&
                    error.details?.reason === 'host-starting',
                );
                await idle(f);
                throw new Error('injected configure failure');
              },
            },
          ],
        }),
        /injected configure failure/,
      );
      await idle(f);
    } finally {
      // The setup that threw retains the only closable handle.
      await savedServer?.close();
    }
    const server = await createServer(f.config);
    try {
      await server.listen();
      await matchesHost(f, await cssRevision(server));
    } finally {
      await server.close();
    }
  },
);

test(
  'dev middleware first use commits from the latest definition bytes',
  linux,
  async (t) => {
    const f = await fixture(t, { definition: 'definition.mjs' });
    const definitionFile = path.join(f.root, 'definition.mjs');
    const write = (value) =>
      fsSync.writeFileSync(
        definitionFile,
        `export default ${JSON.stringify(value)};`,
      );
    write(definition);
    const server = await createServer({
      ...f.config,
      server: { ...f.config.server, middlewareMode: true },
    });
    try {
      await idle(f);
      await server.watcher.unwatch(definitionFile);
      write({ ...definition, systemId: 'vite-edited@1' });
      assert.ok(await server.transformRequest('/src/main.js'));
      const attached = await f.attach();
      assert.equal(attached.outcome, 'success');
      assert.equal(attached.identities.designSystem.systemId, 'vite-edited@1');
    } finally {
      await server.close();
    }
    await idle(f);
  },
);

for (const roots of [['src'], ['.']]) {
  test(
    `dev audit grant excludes writes from the real Vite watcher (roots=${roots})`,
    linux,
    async (t) => {
      const f = await fixture(t, {
        roots,
        agent: { grants: ['consult', 'materialize-audit'] },
      });
      const server = await createServer(f.config);
      const observed = [];
      server.watcher.on('all', (name, file) => observed.push([name, file]));
      try {
        await server.listen();
        const revision = await cssRevision(server);
        await matchesHost(f, revision);
        const status = await f.request('session.status', {});
        const audit = await f.request('audit.materialize', {
          rev: revision,
          expectedGenerationId: status.result.generationId,
        });
        assert.equal(audit.outcome, 'success', JSON.stringify(audit.failure));
        const witness = path.join(f.root, 'watcher-witness.txt');
        fsSync.writeFileSync(witness, 'watcher witness');
        await until(() => observed.some(([, file]) => file === witness));
        assert.ok(
          !observed.some(
            ([, file]) =>
              file.includes('.pandamstyle.pms-audit') ||
              file.startsWith(f.runtime),
          ),
          JSON.stringify(observed),
        );
        assert.deepEqual(await cssRevision(server), revision);
      } finally {
        await server.close();
      }
    },
  );
}

async function runtimeDirectoryState(directory) {
  const { dev, ino, mtimeNs, ctimeNs } = await fs.stat(directory, {
    bigint: true,
  });
  return { dev, ino, mtimeNs, ctimeNs };
}

function watchesPath(watcher, file) {
  // Vite 8.3.1's Chokidar can emit ready during the initial crawl. A path
  // appears in _closers only after its watch has actually been installed.
  return watcher?._closers?.has(file) === true;
}

function verifyViteWatchTrace(roots) {
  return async (t) => {
    const f = await fixture(t, roots ? { roots } : {});
    const auditDir = roots && path.join(f.root, '..pandamstyle.pms-audit');
    const grants = roots ? ['consult', 'materialize-audit'] : ['consult'];
    const witness = path.join(f.root, 'witness.txt');
    let baseline;
    for (const disabled of [true, false]) {
      const client = f.client(grants);
      const trace = ownerWatchTrace(f.runtime, auditDir);
      const logger = createLogger('silent');
      const warnings = [];
      const errors = [];
      logger.warn = (line) => warnings.push(line);
      logger.error = (line) => errors.push(line);
      logger.info = (line) => {
        const file = stripVTControlCharacters(line).match(
          /^(.*) changed, restarting server\.\.\./,
        )?.[1];
        if (file) trace.record('restart', path.resolve(file));
      };
      let ready = false;
      const server = await createServer({
        ...f.config,
        cacheDir: path.join(f.directory, 'vite-cache', String(disabled)),
        customLogger: logger,
        plugins: [
          pandamstyle({
            ...f.pluginOptions,
            agent: disabled ? false : roots ? { grants } : undefined,
          }),
          {
            name: 'observe-owner-watcher',
            configResolved() {
              trace.record('configResolved');
            },
            configureServer({ watcher }) {
              watcher.once('ready', () => {
                ready = true;
              });
              watcher.on('all', (kind, file) =>
                trace.record(kind, path.resolve(f.root, file)),
              );
            },
          },
        ],
      });
      try {
        await until(
          () => ready && watchesPath(server.watcher, f.root),
          () => 'Vite watcher did not become ready for the project root',
        );
        assert.deepEqual(
          await f.entries(),
          [],
          'before the server listens and commits',
        );
        await server.listen();
        const revision = await cssRevision(server);
        assert.match(
          (await server.transformRequest('/src/main.js')).code,
          /className/,
        );
        const checkHost = async () => {
          assert.deepEqual(warnings, []);
          assert.deepEqual(errors, []);
          assert.equal(await f.leases(), 1);
          assert.deepEqual(await cssRevision(server), revision);
          if (disabled) failure(await client.attach(), 'owner-absent');
          else await matchesHost({ ...f, ...client }, revision);
        };
        const phases = await verifyRuntimeRegistration({
          ...f,
          runtimeDir: f.bridgeDir,
          host: 'vite',
          revision,
          disabled,
          trace,
          checkHost,
          materializeAudit:
            roots &&
            (async () => {
              await assert.rejects(fs.lstat(auditDir), { code: 'ENOENT' });
              if (disabled) return;
              const status = await client.request('session.status', {});
              assert.equal(
                status.outcome,
                'success',
                JSON.stringify(status.failure),
              );
              assert.deepEqual(status.identities.revision, revision);
              const generationId = status.result.generationId;
              const audit = await client.request('audit.materialize', {
                rev: revision,
                expectedGenerationId: generationId,
              });
              await verifyMaterializedAudit({
                auditDir,
                audit,
                revision,
                generationId,
                coveredRoots: roots.map((root) => path.resolve(f.root, root)),
              });
            }),
        });
        if (disabled) baseline = phases;
        else assert.deepEqual(phases, baseline);

        fsSync.writeFileSync(witness, 'watcher witness');
        const event = JSON.stringify(['add', witness]);
        await until(
          () => trace.snapshot('source witness').includes(event),
          () => 'Vite watcher did not emit add for the witness',
        );
        assert.deepEqual(
          trace.snapshot('source witness'),
          [...phases.commit, event].sort(),
        );
        await checkHost();
      } finally {
        await server.close();
        await fs.rm(witness, { force: true });
      }
      assert.equal(server.watcher.closed, true);
      await idle({ ...f, attach: f.client().attach });
    }
  };
}

test(
  'T6.1 Vite dev bridge entries leave the watcher trace unchanged',
  linux,
  verifyViteWatchTrace(),
);

for (const roots of [['src'], ['.']]) {
  test(
    `T6.1 Vite dev audit materialization leaves the watcher trace unchanged (roots=${roots})`,
    linux,
    verifyViteWatchTrace(roots),
  );
}

for (const name of ['envDir', 'publicDir']) {
  test(
    `T6.2/T6.3 observes the external Vite ${name} root`,
    linux,
    async (t) => {
      const f = await fixture(t, {}, 'external');
      const external = path.dirname(f.runtime);
      const isEnv = name === 'envDir';
      const witness = path.join(
        external,
        isEnv ? '.env' : 'public-witness.txt',
      );
      const envKey =
        'VITE_PMS_WATCH_WITNESS_' +
        path.basename(f.directory).replaceAll('-', '_');
      const watchedPath = isEnv ? witness : f.runtime;
      const overlapWarning =
        '{"pandamstyle":"agent-bridge","started":false,"reason":"runtime-dir-overlap"}';
      const configFile = path.join(f.root, 'vite.config.mjs');
      let forwardBridge;
      wrapViteAgentEntry(t, (...args) => forwardBridge(...args));

      let baseline;
      for (const run of ['baseline', 'refused', 'control']) {
        if (isEnv) fsSync.writeFileSync(witness, envKey + '=initial\n');

        const attempts = [];
        let configuredWatcher;
        forwardBridge = (start, options) => {
          attempts.push({
            roots: options.watchRoots,
            parentWatched: watchesPath(configuredWatcher, f.runtime),
          });
          return start(
            run === 'control'
              ? {
                  ...options,
                  watchRoots: options.watchRoots.filter(
                    (dir) => dir !== external,
                  ),
                }
              : options,
          );
        };
        fsSync.writeFileSync(
          configFile,
          `import { pandamstyle } from '@pandamstyle/vite';
export default { plugins: [pandamstyle(${JSON.stringify({
            ...f.pluginOptions,
            agent: run === 'baseline' ? false : undefined,
          })})] };`,
        );
        const trace = { events: [], resolutions: [], restarts: [] };
        const warnings = [];
        const errors = [];
        const logger = createLogger('silent');
        logger.warn = (line) => warnings.push(line);
        logger.error = (line) => errors.push(line);
        logger.info = (line) => {
          if (line.includes('changed, restarting server...'))
            trace.restarts.push(line);
        };
        const readyWatchers = new Set();
        let sawBridgeCreation = false;
        // Backdate the parent's mtime so even an immediate mkdir/rmdir
        // changes its metadata. This also covers the envDir's unwatched parent.
        const past = new Date('2000-01-01T00:00:00Z');
        await fs.utimes(f.runtime, past, past);
        const initialRuntime = await runtimeDirectoryState(f.runtime);
        assert.deepEqual(await fs.readdir(f.runtime), []);

        const assertNoRegistration = async (client) => {
          assert.deepEqual(await fs.readdir(f.runtime), []);
          assert.deepEqual(
            await runtimeDirectoryState(f.runtime),
            initialRuntime,
            'the runtime parent changed during a run without registration',
          );
          failure(await client.attach(), 'owner-absent');
        };

        const assertBridgeState = async (revision, starts, client = f) => {
          assert.equal(attempts.length, starts);
          if (starts > 0) {
            const { roots, parentWatched } = attempts.at(-1);
            const containing = [f.root, f.outDir, ...roots].filter(
              (dir) =>
                f.bridgeDir === dir || f.bridgeDir.startsWith(dir + path.sep),
            );
            assert.deepEqual(containing, [external]);
            if (!isEnv)
              assert.ok(
                parentWatched,
                'Vite must watch the runtime parent before bridge start',
              );
          }
          assert.deepEqual(
            warnings,
            run === 'refused' ? Array(starts).fill(overlapWarning) : [],
          );
          if (run !== 'control') {
            await assertNoRegistration(client);
            return [];
          }
          await matchesHost(client, revision);
          assert.notDeepEqual(
            await runtimeDirectoryState(f.runtime),
            initialRuntime,
          );
          const entries = (await f.entries()).map((file) =>
            path.join(f.bridgeDir, file),
          );
          assert.deepEqual(entries.map((file) => path.extname(file)).sort(), [
            '.json',
            '.key',
            '.sock',
          ]);
          for (const entry of entries) {
            const stat = await fs.lstat(entry);
            assert.ok(
              entry.endsWith('.sock') ? stat.isSocket() : stat.isFile(),
              entry,
            );
          }
          return entries;
        };

        const server = await createServer({
          ...f.config,
          configFile,
          [name]: external,
          customLogger: logger,
          plugins: [
            {
              name: 'observe-external-watch-root',
              configResolved(config) {
                trace.resolutions.push([config[name], config.env[envKey]]);
              },
              configureServer: {
                order: 'pre',
                handler(server) {
                  const { watcher } = server;
                  configuredWatcher = watcher;
                  watcher.once('ready', () => readyWatchers.add(watcher));
                  watcher.on('all', (event, file) =>
                    trace.events.push([event, file]),
                  );
                  if (!isEnv) {
                    watcher.on('raw', (event, file, details) => {
                      if (
                        event === 'rename' &&
                        file === path.basename(f.bridgeDir) &&
                        details.watchedPath === f.runtime
                      )
                        sawBridgeCreation = true;
                    });
                  }
                },
              },
            },
          ],
        });
        const watcherReady = () =>
          readyWatchers.has(server.watcher) &&
          watchesPath(server.watcher, watchedPath);
        try {
          await until(watcherReady);
          assert.equal(
            attempts.length,
            0,
            'bridge started before watcher readiness',
          );
          await server.listen();
          const revision = await cssRevision(server);
          assert.equal(await f.leases(), 1);
          assert.deepEqual(trace.resolutions, [
            [external, isEnv ? 'initial' : undefined],
          ]);
          const entries = await assertBridgeState(
            revision,
            run === 'baseline' ? 0 : 1,
          );
          if (run === 'control' && !isEnv) {
            await until(
              () =>
                sawBridgeCreation &&
                entries.every((entry) =>
                  trace.events.some(
                    ([event, file]) => event === 'add' && file === entry,
                  ),
                ),
            );
          }

          // Use the Rsbuild effect control's observation window in all three runs.
          await delay(200);
          assert.deepEqual(errors, []);
          if (run === 'baseline') {
            baseline = structuredClone(trace);
          } else if (run === 'control' && !isEnv) {
            assert.deepEqual(
              {
                ...trace,
                events: trace.events.filter(
                  ([, file]) =>
                    file !== f.bridgeDir &&
                    !file.startsWith(f.bridgeDir + path.sep),
                ),
              },
              baseline,
            );
          } else {
            assert.deepEqual(trace, baseline);
          }
          assert.deepEqual(await cssRevision(server), revision);

          if (run !== 'baseline' && isEnv) {
            const initialConfig = server.config;
            fsSync.writeFileSync(witness, envKey + '=changed\n');
            await until(
              () =>
                server.config !== initialConfig &&
                server.httpServer.listening &&
                watcherReady(),
            );
            assert.ok(
              trace.events.some(
                ([event, file]) => event === 'change' && file === witness,
              ),
            );
            assert.equal(trace.restarts.length, 1);
            assert.ok(
              trace.restarts[0].includes(
                path.relative(process.cwd(), witness) +
                  ' changed, restarting server...',
              ),
            );
            assert.deepEqual(trace.resolutions, [
              [external, 'initial'],
              [external, 'changed'],
            ]);
            assert.deepEqual(errors, []);
            const restartedRevision = await cssRevision(server);
            assert.notEqual(restartedRevision.sessionId, revision.sessionId);
            await assertBridgeState(restartedRevision, 2, {
              ...f,
              ...f.client(),
            });
          } else if (run === 'refused') {
            fsSync.writeFileSync(witness, 'public witness');
            await until(() =>
              trace.events.some(
                ([event, file]) => event === 'add' && file === witness,
              ),
            );
            assert.deepEqual(trace, {
              ...baseline,
              events: [...baseline.events, ['add', witness]],
            });
          }
        } finally {
          await server.close();
        }
        await idle(f);
        if (run !== 'control') await assertNoRegistration(f);
        if (run === 'refused' && !isEnv) await fs.unlink(witness);
      }
    },
  );
}

test(
  'T4.5(b) Vite dev releases resources when mode 0500 retains bridge entries',
  { ...linux, skip: linux.skip || process.getuid?.() === 0 },
  async (t) => {
    const f = await fixture(t);
    const open = () =>
      createServer({
        ...f.config,
        plugins: [pandamstyle(f.pluginOptions)],
      });
    const server = await open();
    const warnings = [];
    server.config.logger.warn = (line) => warnings.push(line);
    let revision;
    try {
      await server.listen();
      revision = await cssRevision(server);
      await matchesHost(f, revision);
      const probe = await observeBridge(f.bridgeDir);
      await fs.chmod(f.bridgeDir, 0o500);
      try {
        await server.close();
        await probe.assertClosed({ entriesRemain: true });
        assert.equal(await f.leases(), 0);
        failure(await f.client().attach(), 'runtime-dir-unusable');
      } finally {
        await fs.chmod(f.bridgeDir, 0o700);
      }
      assert.deepEqual(warnings.map(JSON.parse), [
        {
          pandamstyle: 'agent-bridge',
          closed: false,
          reason: 'bridge-close-fault',
        },
      ]);
      failure(await f.client().attach(), 'owner-unreachable');
      await probe.assertClosed({ entriesRemain: true });
    } finally {
      await server.close();
    }

    const replacement = await open();
    try {
      await replacement.listen();
      const current = await cssRevision(replacement);
      assert.notEqual(current.sessionId, revision.sessionId);
      await matchesHost(f, current);
      await observeBridge(f.bridgeDir);
    } finally {
      await replacement.close();
    }
    await idle(f);
  },
);

test(
  'dev bridge close fault logs once and the host releases the lease',
  linux,
  async (t) => {
    const f = await fixture(t);
    const server = await createServer(f.config);
    await server.listen();
    await matchesHost(f, await cssRevision(server));
    const lines = [];
    const logger = server.config.logger;
    const warn = logger.warn;
    const unlink = fsSync.unlinkSync;
    logger.warn = (line) => lines.push(line);
    fsSync.unlinkSync = function (file) {
      if (
        typeof file === 'string' &&
        file.startsWith('/proc/self/fd/') &&
        /[0-9a-f]{16}-[0-9a-f]{16}\.json$/.test(file)
      )
        throw Object.assign(new Error('cannot unlink descriptor'), {
          code: 'EACCES',
        });
      return unlink(file);
    };
    try {
      await server.close();
    } finally {
      logger.warn = warn;
      fsSync.unlinkSync = unlink;
    }
    assert.equal(await f.leases(), 0);
    assert.deepEqual(
      (await f.entries()).map((file) => path.extname(file)),
      ['.json'],
    );
    assert.deepEqual(lines, [
      '{"pandamstyle":"agent-bridge","closed":false,"reason":"bridge-close-fault"}',
    ]);
    failure(await f.request('session.status', {}), 'owner-closed');
  },
);

for (const name of [
  'cacheDir',
  'build.outDir',
  'definition',
  'configFileDependencies',
]) {
  test(`dev placement declares the external ${name} root`, linux, async (t) => {
    const f = await fixture(t);
    const external = path.join(f.directory, 'external');
    const runtime = path.join(external, 'runtime');
    await fs.mkdir(runtime, { mode: 0o700, recursive: true });
    process.env.XDG_RUNTIME_DIR = runtime;
    const config = { ...f.config };
    if (name === 'build.outDir') {
      config.build = { outDir: external };
    } else if (name === 'definition') {
      const file = path.join(external, 'definition.mjs');
      fsSync.writeFileSync(
        file,
        `export default ${JSON.stringify(definition)};`,
      );
      config.plugins = [pandamstyle({ ...f.pluginOptions, definition: file })];
    } else if (name === 'configFileDependencies') {
      const dependency = path.join(external, 'dependency.mjs');
      fsSync.writeFileSync(dependency, 'export default false;');
      config.configFile = path.join(f.root, 'vite.config.mjs');
      fsSync.writeFileSync(
        config.configFile,
        `import clearScreen from ${JSON.stringify(dependency)};
export default { clearScreen };`,
      );
    } else {
      config[name] = external;
    }
    const server = await createServer(config);
    try {
      if (name === 'configFileDependencies')
        assert.ok(
          server.config.configFileDependencies.includes(
            path.join(external, 'dependency.mjs'),
          ),
        );
      await server.listen();
      await cssRevision(server);
      assert.equal(await f.leases(), 1);
      assert.deepEqual(await fs.readdir(runtime), []);
    } finally {
      await server.close();
    }
  });
}

test(
  'dev contender with the same output unwinds without touching its incumbent',
  linux,
  async (t) => {
    const f = await fixture(t);
    const incumbent = await createServer(f.config);
    const contender = await createServer({
      ...f.config,
      plugins: [pandamstyle(f.pluginOptions)],
    });
    try {
      await incumbent.listen();
      const revision = await cssRevision(incumbent);
      await assert.rejects(contender.listen(), (error) =>
        error.diagnostics?.some(
          (item) => item.context?.reason === 'output-owned',
        ),
      );
      await contender.close();
      await matchesHost(f, revision);
      assert.equal((await f.entries()).length, 3);
    } finally {
      await contender.close();
      await incumbent.close();
    }
    await idle(f);
  },
);

for (const mode of ['dev', 'build']) {
  test(
    `T1.3 Vite ${mode} evaluates the imported marker once`,
    linux,
    async (t) => {
      const f = await fixture(t);
      await verifyDefinitionEvaluation(
        t,
        { ...f, entry: f.file },
        f.pluginOptions,
        'vite',
        mode,
      );
    },
  );
}

for (const mode of ['dev', 'middleware', 'build']) {
  test(
    `T4.13(a) Vite ${mode} rolls back a competing process and retries`,
    linux,
    async (t) => {
      const f = await fixture(t);
      await verifyCommitRecovery(
        t,
        { ...f, entry: f.file },
        f.pluginOptions,
        'vite',
        mode,
      );
    },
  );
}

function observeCloseBundle(plugin, observe) {
  const hook = plugin.closeBundle;
  const handler = typeof hook === 'function' ? hook : hook.handler;
  function wrapped(...args) {
    return observe.call(this, () => handler.apply(this, args));
  }
  plugin.closeBundle =
    typeof hook === 'function' ? wrapped : { ...hook, handler: wrapped };
}

async function loadWithCommitObserver(t, adapter, observe) {
  const key = 'pandamstyle.vite.fixture.startup-commit';
  const symbol = Symbol.for(key);
  globalThis[symbol] = observe;
  t.after(() => delete globalThis[symbol]);
  const hook = registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      if (url !== adapter) return loaded;
      const source = Buffer.from(loaded.source).toString();
      const awaitCommit = 'await commitOwner(record);';
      assert.equal(source.split(awaitCommit).length, 2, 'one startup await');
      // Observe the real promise at the await in readyForRequest. The
      // observer returns that same promise to the unchanged adapter logic.
      return {
        ...loaded,
        source: source.replace(
          awaitCommit,
          `await globalThis[Symbol.for(${JSON.stringify(key)})](commitOwner(record));`,
        ),
      };
    },
  });
  try {
    return (await import(adapter)).pandamstyle;
  } finally {
    hook.deregister();
  }
}

test(
  'T4.14 Vite HTTP dev close reaches the adapter while listen is held',
  linux,
  async (t) => {
    const f = await fixture(t);
    const held = holdBridgeStart(f.bridgeDir, f.leases, f.entries);
    function observeRejection(error) {
      assert.equal(error.code, 'PMS_SESSION_CLOSED');
      held.assertBridgeClosed();
      return error;
    }
    const adapter = new URL('../src/index.js?observe-commit', import.meta.url)
      .href;
    const commits = [];
    let settlement;
    const createPlugin = await loadWithCommitObserver(t, adapter, (commit) => {
      commits.push(commit);
      settlement ??= commit.then(
        () => ({ status: 'fulfilled' }),
        (error) => ({ status: 'rejected', error: observeRejection(error) }),
      );
      void settlement.catch(() => {});
      return commit;
    });
    const plugin = createPlugin(f.pluginOptions);
    wrapViteAgentEntry(t, held.wrap, adapter);
    observeCloseBundle(plugin, function (close) {
      return this.environment.name === 'ssr'
        ? held.observeClose(close)
        : close();
    });
    const server = await createServer({ ...f.config, plugins: [plugin] });
    const listening = server
      .listen()
      .then(
        () => assert.fail('listen fulfilled during the close'),
        observeRejection,
      );
    void listening.catch(() => {});
    let transforming;
    try {
      await held.verify(async () => {
        assert.equal(server.httpServer.listening, false);
        assert.equal(commits.length, 1, 'listen reached the startup commit');
        // Enter the plugin's HTML hook before requesting close so it can
        // observe the same in-flight startup as listen().
        const hook = plugin.transformIndexHtml;
        const handler = typeof hook === 'function' ? hook : hook.handler;
        let pending = true;
        transforming = Promise.resolve(
          handler('<html></html>', { path: '/index.html', server }),
        )
          .then(
            () => assert.fail('HTML hook fulfilled during the close'),
            observeRejection,
          )
          .finally(() => {
            pending = false;
          });
        void transforming.catch(() => {});
        await until(
          () => commits.length >= 2 || !pending,
          () => 'HTML hook never reached the startup commit',
        );
        assert.equal(commits.length, 2, 'HTML hook reached the startup commit');
        assert.equal(
          commits[1],
          commits[0],
          'both calls await the same commit',
        );
        assert.ok(pending, 'HTML hook is awaiting startup before host close');
        return server.close();
      });
      const commit = await settlement;
      assert.equal(
        commit.status,
        'rejected',
        'startup commit fulfilled during the close',
      );
      const [listenError, htmlError] = await Promise.all([
        listening,
        transforming,
      ]);
      assert.equal(
        listenError,
        commit.error,
        'listen received the commit rejection',
      );
      assert.equal(
        htmlError,
        commit.error,
        'the HTML hook received the commit rejection',
      );
      assert.equal(server.httpServer.listening, false);
      await idle(f);
    } finally {
      await server.close();
      await Promise.allSettled([listening, transforming]);
      // A regressed startup can bind HTTP after Vite's close has resolved.
      if (server.httpServer.listening) {
        await new Promise((resolve, reject) => {
          server.httpServer.close((error) =>
            error ? reject(error) : resolve(),
          );
        });
      }
    }
  },
);

test(
  'dev close during a held bridge start waits and rolls back exactly once',
  linux,
  async (t) => {
    const f = await fixture(t);
    const requested = deferred();
    observeCloseBundle(f.plugin, (close) => {
      const result = close();
      requested.resolve();
      return result;
    });
    const server = await createServer({
      ...f.config,
      server: { ...f.config.server, middlewareMode: true },
    });
    const held = deferred();
    const resume = deferred();
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (...args) {
      const [socket, callback] = args;
      if (
        typeof socket === 'string' &&
        socket.startsWith('/proc/self/fd/') &&
        socket.endsWith('.sock')
      ) {
        return listen.call(this, socket, () => {
          held.resolve();
          void resume.promise.then(callback);
        });
      }
      return listen.apply(this, args);
    };
    let closed = false;
    const transforming = server.transformRequest('/src/main.js');
    void transforming.catch(() => {});
    try {
      await Promise.race([
        held.promise,
        transforming.then(() =>
          assert.fail('transform escaped the bridge hold'),
        ),
      ]);
      assert.equal(await f.leases(), 1);
      assert.equal((await f.entries()).length, 2);
      const closing = server.close().then(() => {
        closed = true;
      });
      await requested.promise;
      assert.equal(closed, false);
      assert.equal(await f.leases(), 1);
      resume.resolve();
      await assert.rejects(transforming, { code: 'PMS_SESSION_CLOSED' });
      await closing;
    } finally {
      net.Server.prototype.listen = listen;
      resume.resolve();
      await server.close();
    }
    await idle(f);
  },
);

test(
  'dev restart with a config file changes the advertised session identity',
  linux,
  async (t) => {
    const f = await fixture(t);
    const file = path.join(f.root, 'vite.config.mjs');
    fsSync.writeFileSync(
      file,
      `import { pandamstyle } from '@pandamstyle/vite';
export default { plugins: [pandamstyle(${JSON.stringify(f.pluginOptions)})] };`,
    );
    let entriesOnRestart;
    const server = await createServer({
      ...f.config,
      configFile: file,
      plugins: [
        {
          name: 'observe-restart-cleanup',
          async closeServer({ reason }) {
            if (reason === 'restart') entriesOnRestart = await f.entries();
          },
        },
      ],
    });
    try {
      await server.listen();
      const first = await cssRevision(server);
      await matchesHost(f, first);
      const entriesBefore = (await f.entries()).sort();
      assert.equal(entriesBefore.length, 3);
      await server.restart();
      const second = await cssRevision(server);
      assert.deepEqual(entriesOnRestart, []);
      assert.deepEqual((await f.entries()).sort(), entriesBefore);
      assert.notEqual(first.sessionId, second.sessionId);
      const next = await f.attach();
      assert.equal(next.outcome, 'success');
      assert.equal(next.result.previousSessionId, first.sessionId);
      assert.deepEqual(next.identities.revision, second);
      const old = await f.request('check', { rev: first });
      assert.deepEqual(
        [old.outcome, old.failure.reason],
        ['stale-revision', 'session-changed'],
      );
    } finally {
      await server.close();
    }
    await idle(f);
  },
);

test(
  'dev restart with a reused inline plugin preserves the active owner and closes cleanly',
  linux,
  async (t) => {
    const f = await fixture(t);
    const errors = [];
    const logger = createLogger('silent');
    logger.error = (message) => errors.push(message);
    const server = await createServer({ ...f.config, customLogger: logger });
    const bridgeEntries = async () => {
      const entries = (await f.entries()).sort();
      assert.equal(entries.length, 3);
      return Promise.all(
        entries
          .filter((name) => !name.endsWith('.sock'))
          .map(async (name) =>
            createHash('sha256')
              .update(await fs.readFile(path.join(f.bridgeDir, name)))
              .digest('hex'),
          ),
      );
    };
    try {
      await server.listen();
      const first = await cssRevision(server);
      await matchesHost(f, first);
      const httpServer = server.httpServer;
      const before = await bridgeEntries();
      await server.restart();
      assert.ok(
        errors.some((message) => message.includes('server restart failed')),
      );
      assert.ok(server.httpServer === httpServer);
      assert.deepEqual(await cssRevision(server), first);
      assert.deepEqual(await bridgeEntries(), before);
      await matchesHost(f, first);
    } finally {
      await server.close();
    }
    await idle(f);
  },
);

test(
  'Q6 attributes signal registrations to their owner in dev and prod',
  linux,
  async (t) => {
    const f = await fixture(t);
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    const registrations = [];
    const methods = [
      'on',
      'once',
      'addListener',
      'prependListener',
      'prependOnceListener',
    ];
    const originals = new Map(
      methods.map((method) => [method, process[method]]),
    );
    for (const [method, original] of originals) {
      process[method] = function (event, listener) {
        if (signals.includes(event))
          registrations.push({ event, stack: new Error().stack });
        return original.call(this, event, listener);
      };
    }
    const sample = async (agent) => {
      const config = {
        ...f.config,
        plugins: [pandamstyle({ ...f.pluginOptions, agent })],
      };
      const server = await createServer(config);
      let dev;
      try {
        await server.listen();
        dev = signals.map((signal) => process.listenerCount(signal));
      } finally {
        await server.close();
      }
      let prod;
      await build({
        ...config,
        plugins: [
          ...config.plugins,
          {
            name: 'observe-signals',
            enforce: 'post',
            buildEnd() {
              prod = signals.map((signal) => process.listenerCount(signal));
            },
          },
        ],
      });
      return { dev, prod };
    };
    try {
      const enabled = await sample(undefined);
      const disabled = await sample(false);
      assert.ok(
        registrations.some(
          ({ event, stack }) =>
            event === 'SIGTERM' && stack.includes('/node_modules/vite/'),
        ),
      );
      assert.deepEqual(
        registrations.filter(({ stack }) => stack.includes(branch)),
        [],
      );
      assert.deepEqual(enabled, disabled);
    } finally {
      for (const [method, original] of originals) process[method] = original;
    }
  },
);

test(
  'Q6 Vite CLI SIGINT keeps the host exit status and leaves unreachable stale entries',
  linux,
  async (t) => {
    let stop;
    // Register before fixture() adds its directory removal hook.
    t.after(() => stop?.());
    const f = await fixture(t);
    const configFile = path.join(f.root, 'vite.config.mjs');
    const run = async (agent) => {
      const mode = agent === false ? 'control' : 'agent';
      // The fixture's node_modules symlink leads to the workspace cache.
      // Give each abrupt-exit run its own dependency optimizer state.
      const cacheDir = path.join(f.directory, 'vite-cache', mode);
      fsSync.writeFileSync(
        configFile,
        `import { pandamstyle } from ${JSON.stringify(branch)};
export default { plugins: [pandamstyle(${JSON.stringify({ ...f.pluginOptions, agent })})],
cacheDir: ${JSON.stringify(cacheDir)},
server: { host: '127.0.0.1', port: 0, ws: false } };`,
      );
      const start = performance.now();
      const child = spawn(process.execPath, [bin, '--configLoader', 'native'], {
        cwd: f.root,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let childError;
      child.on('error', (error) => {
        childError = error;
      });
      const closed = new Promise((resolve) => {
        child.once('close', (code, signal) => resolve([code, signal]));
      });
      stop = async () => {
        if (
          child.pid !== undefined &&
          child.exitCode === null &&
          child.signalCode === null
        ) {
          child.kill('SIGKILL');
        }
        await closed;
      };
      let log = '';
      child.stdout.on('data', (data) => {
        log += data;
      });
      child.stderr.on('data', (data) => {
        log += data;
      });
      const describeStartup = () =>
        `Q6 Vite CLI (${mode}) did not announce its URL after ${Math.round(performance.now() - start)} ms (exit: ${child.exitCode}, signal: ${child.signalCode})\n${log}`;
      await until(() => {
        if (childError) throw childError;
        if (child.exitCode != null || child.signalCode != null)
          assert.fail(describeStartup());
        return /Local:\s+http:\/\/127\.0\.0\.1:\d+\//.test(
          stripVTControlCharacters(log),
        );
      }, describeStartup);
      assert.equal(await f.leases(), 1);
      const attached = await f.attach();
      if (agent === false) failure(attached, 'owner-absent');
      else assert.equal(attached.outcome, 'success');
      assert.ok(child.kill('SIGINT'));
      const status = await closed;
      if (childError) throw childError;
      return status;
    };
    assert.deepEqual(await run(false), [null, 'SIGINT']);
    await idle(f);
    assert.deepEqual(await run(undefined), [null, 'SIGINT']);
    const entries = (await f.entries()).sort();
    assert.equal(entries.length, 3);
    failure(await f.attach(), 'owner-unreachable');
    assert.deepEqual((await f.entries()).sort(), entries);
    assert.equal(await f.leases(), 0);
    const replacement = await createServer(f.config);
    try {
      await replacement.listen();
      await matchesHost(f, await cssRevision(replacement));
    } finally {
      await replacement.close();
    }
    await idle(f);
  },
);

// AG-13.2: a refresh that fails outside a request has no caller. The attached
// agent reads it as state; a line of the terminal is not its only trace.
test(
  'a failed watcher refresh is a coded state that an attached agent reads',
  linux,
  async (t) => {
    const f = await fixture(t);
    const lines = [];
    const quiet = () => {};
    f.config.customLogger = {
      hasWarned: false,
      info: quiet,
      warn: quiet,
      warnOnce: quiet,
      clearScreen: quiet,
      hasErrorLogged: () => false,
      error: (line) => lines.push(line),
    };
    const server = await createServer(f.config);
    try {
      await server.listen();
      await cssRevision(server);
      await f.attach();
      const hostFailure = async () => {
        const response = await f.request('session.status', {});
        assert.equal(response.outcome, 'success');
        return response.result.hostFailure;
      };
      assert.equal(await hostFailure(), null);
      const saved = path.join(f.directory, 'saved');
      const breakOutput = async () => {
        await fs.rename(f.outDir, saved);
        fsSync.writeFileSync(f.outDir, '');
      };
      const repairOutput = async () => {
        await fs.rm(f.outDir);
        await fs.rename(saved, f.outDir);
      };
      const record = (reason) => ({
        code: 'PMS_WATCHER_UNAVAILABLE',
        rule: 'vite.watcher-refresh',
        reason,
        causeCode: 'PMS_INVALID_OUTPUT',
      });

      await breakOutput();
      const added = path.join(f.root, 'src/added.js');
      fsSync.writeFileSync(added, 'export const added = 1;\n');
      server.watcher.emit('add', added);
      assert.deepEqual(await until(hostFailure), record('refresh-failed'));

      server.watcher.emit('error', new Error('SECRET watcher text'));
      assert.deepEqual(
        await until(async () => {
          const value = await hostFailure();
          return value?.reason === 'resync-failed' && value;
        }),
        record('resync-failed'),
      );
      // Each line of the log is that record, and quotes no text or path. The
      // system may report the new file a second time.
      assert.deepEqual(
        [...new Set(lines)].map((line) => JSON.parse(line)),
        ['refresh-failed', 'resync-failed'].map((reason) => ({
          pandamstyle: 'watcher',
          code: 'PMS_WATCHER_UNAVAILABLE',
          reason,
          causeCode: 'PMS_INVALID_OUTPUT',
        })),
      );

      // A file that is taken later does not answer for the lost events.
      await repairOutput();
      const before = await cssRevision(server);
      await watcherReady();
      fsSync.writeFileSync(added, 'export const added = 2;\n');
      await until(
        async () =>
          (await cssRevision(server)).revisionId !== before.revisionId,
      );
      assert.equal((await hostFailure()).reason, 'resync-failed');
      server.watcher.emit('error', new Error('again'));
      await until(async () => (await hostFailure()) === null);

      // A saved page that is taken, but not published.
      await breakOutput();
      fsSync.writeFileSync(f.file, source + '\n// saved\n');
      assert.deepEqual(await until(hostFailure), record('refresh-failed'));
      // The next publication holds that page too.
      await repairOutput();
      await watcherReady();
      fsSync.writeFileSync(added, 'export const added = 3;\n');
      await until(async () => (await hostFailure()) === null);
    } finally {
      await server.close();
    }
  },
);

test(
  'a definition that does not load stays a host failure until it is taken',
  linux,
  async (t) => {
    const f = await fixture(t, { definition: 'definition.mjs' });
    const file = path.join(f.root, 'definition.mjs');
    const text = `export default ${JSON.stringify(definition)};\n`;
    fsSync.writeFileSync(file, text);
    const server = await createServer(f.config);
    try {
      await server.listen();
      const before = await cssRevision(server);
      await f.attach();
      const status = async () => {
        const response = await f.request('session.status', {});
        assert.equal(response.outcome, 'success');
        return response.result;
      };
      assert.equal((await status()).hostFailure, null);

      fsSync.writeFileSync(file, 'export default { SECRET');
      const failed = await until(async () => {
        const result = await status();
        return result.hostFailure && result;
      });
      assert.deepEqual(
        [failed.hostFailure.code, failed.hostFailure.reason],
        ['PMS_WATCHER_UNAVAILABLE', 'refresh-failed'],
      );
      assert(!JSON.stringify(failed).includes('SECRET'));

      // A page and a full resync do not load the definition.
      fsSync.writeFileSync(f.file, source + '\n// saved\n');
      await until(
        async () =>
          (await cssRevision(server)).revisionId !== before.revisionId,
      );
      assert.notEqual((await status()).hostFailure, null);

      await watcherReady();
      fsSync.writeFileSync(file, text + '// corrected\n');
      await until(async () => (await status()).hostFailure === null);
    } finally {
      await server.close();
    }
  },
);

for (const [name, statement] of [
  ['an unresolved import', "import './absent.js';"],
  ['a computed dynamic import', "const name = 'a'; import('./' + name);"],
])
  test(`${name} has its file and line in Vite`, linux, async (t) => {
    const f = await fixture(t);
    const server = await createServer(f.config);
    try {
      await server.listen();
      await cssRevision(server);
      await f.attach();
      const before = (await f.request('session.status', {})).result;
      const line = source.split('\n').length + 1;
      await watcherReady();
      // At once: the host, in this process, never reads half of a page.
      fsSync.writeFileSync(f.file, `${source}\n${statement}\n`);
      const { identities, result } = await until(async () => {
        const response = await f.request('session.status', {});
        return response.result.validity === 'invalid' && response;
      });
      const checked = await f.request('check', { rev: identities.revision });
      const [diagnostic, ...others] = checked.result.document.diagnostics;
      assert.deepEqual(others, []);
      assert.deepEqual(
        [diagnostic.source.file, diagnostic.source.line],
        [path.relative(f.root, f.file), line],
      );
      assert.equal(result.hostFailure, null);
      assert.equal(result.generationId, before.generationId);
    } finally {
      await server.close();
    }
  });
