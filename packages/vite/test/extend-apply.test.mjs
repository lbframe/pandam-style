/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build, createLogger, createServer } from 'vite';
import inspection from '../../../.pms-test-support/compiler-inspection.cjs';
import {
  askForToken,
  checkExtension,
  cutLastExtension,
  definitionName,
  EXTENSION_GRANTS,
  extensionDefinition,
  extensionPage,
  extensionSource,
  readExtension,
} from '../../../tools/pms/dev-extension.mjs';
import { receiptOf, storeEntries } from '../../../tools/pms/dev-repair.mjs';
import { observeRevisions } from './owner-revisions.mjs';
import { pandamstyle } from '../src/index.js';

const linux = { skip: process.platform !== 'linux', timeout: 60000 };

async function open(t, { grants = EXTENSION_GRANTS, plugins = [] } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-vite-ext-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'app');
  const runtime = path.join(directory, 'runtime');
  const previous = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  t.after(() => {
    if (previous === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previous;
  });
  await fs.mkdir(runtime, { mode: 0o700 });
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(
    path.join(root, 'index.html'),
    `<script type="module" src="/${extensionPage}"></script>`,
  );
  const definition = path.join(root, definitionName);
  writeFileSync(definition, extensionDefinition());
  const page = path.join(root, extensionPage);
  writeFileSync(page, extensionSource('ink'));
  const config = {
    configFile: false,
    root,
    cacheDir: path.join(directory, 'cache'),
    customLogger: createLogger('silent'),
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: [
      pandamstyle({
        projectId: 'vite-extension',
        definition: definitionName,
        roots: ['src'],
        agent: { grants },
      }),
      ...plugins,
    ],
  };
  // The owner decides with the grants of its host, for each client.
  const connect = () => {
    const workspace = inspection.createWorkspaceBinding({
      projectDir: root,
      runtimeDir: path.join(runtime, 'pandamstyle'),
    });
    t.after(() => workspace.dispose());
    const capability = workspace.mintCapability({ grants: ['consult'] });
    return (operation, input) =>
      workspace.dispatch(
        { protocolVersion: 1, operation, input },
        { capability },
      );
  };
  async function start() {
    const server = await createServer(config);
    t.after(() => server.close());
    await server.listen();
    project.revisions = observeRevisions(server, connect);
    const css = async () => {
      const { port } = server.httpServer.address();
      return (await fetch(`http://127.0.0.1:${port}/__pandamstyle.css`)).text();
    };
    await css();
    return { server, css };
  }
  const project = { root, definition, page, config, connect, start };
  return project;
}

// The definition alone publishes the value. A page that uses it has a rule too.
const usesFailure = /(--[\w-]+):(?:#ff0000|red)[;}][^]*\{color:var\(\1\)\}/;

test(
  'one agent asks for a token, another one extends the definition, the first one uses it',
  linux,
  async (t) => {
    const project = await open(t);
    const { css } = await project.start();
    const { revisionId: first } = await project.revisions.current();
    const consumer = project.connect();
    const author = project.connect();
    const asked = await askForToken(consumer);
    const input = await checkExtension(author, project.root, asked);
    const revisionId = async () =>
      (await project.revisions.current()).revisionId;
    assert.equal(await revisionId(), first);

    const applied = await author('extend.apply', input);
    assert.equal(applied.outcome, 'success', JSON.stringify(applied));
    const { result } = applied;
    assert.equal(result.state, 'applied');
    assert.deepEqual(result.files, [
      { path: definitionName, state: 'written' },
    ]);
    assert.deepEqual(result.revision, {
      ...asked.rev,
      revisionId: asked.rev.revisionId + 1,
    });
    assert.deepEqual(result.publication, {
      status: 'published',
      generationId: 2,
    });
    assert.equal(
      await fs.readFile(project.definition, 'utf8'),
      extensionDefinition(["failure: '#ff0000'", "ink: '#123456'"]),
    );
    // The watcher sees the write after the operation has ended.
    await delay(700);
    assert.equal(await revisionId(), first + 1);

    const read = await readExtension(consumer, asked.requestDigest);
    assert.deepEqual(read.revision, result.revision);
    // At once: the host, in this process, never reads half of a page.
    writeFileSync(project.page, extensionSource('failure'));
    assert.deepEqual(
      await project.revisions.settledAfter(
        first + 1,
        'the revision of the page',
      ),
      { revisionId: first + 2, validity: 'valid' },
    );
    assert.match(await css(), usesFailure);
    const checked = await consumer('check', {
      rev: (await consumer('session.status', {})).identities.revision,
    });
    assert.equal(checked.outcome, 'success', JSON.stringify(checked));

    const again = await author('extend.apply', input);
    assert.deepEqual(receiptOf(again), receiptOf(applied));
    assert.deepEqual(await storeEntries(project.root), ['journal.json']);

    // The next saves of the definition are normal ones, back and forth.
    for (const [index, value] of ['#00ff00', '#123456'].entries()) {
      await delay(150);
      writeFileSync(
        project.definition,
        extensionDefinition(["failure: '#ff0000'", `ink: '${value}'`]),
      );
      assert.equal(
        (
          await project.revisions.settledAfter(
            first + 2 + index,
            `the definition with ${value}`,
          )
        ).revisionId,
        first + 3 + index,
      );
    }
  },
);

test(
  'without its watcher, the server sees a save before it writes, and loads what it wrote',
  linux,
  async (t) => {
    const project = await open(t);
    const { server } = await project.start();
    const author = project.connect();
    const asked = await askForToken(project.connect());
    const input = await checkExtension(author, project.root, asked);
    await server.watcher.close();
    const mine = extensionDefinition(["ink: '#abcdef'"]);
    writeFileSync(project.definition, mine);
    const refused = await author('extend.apply', input);
    assert.deepEqual(
      [refused.outcome, refused.failure.reason, refused.result.state],
      ['stale-revision', 'base-diverged', 'not-applied'],
    );
    assert.equal(await fs.readFile(project.definition, 'utf8'), mine);
    assert.deepEqual(await storeEntries(project.root), []);

    // An application can hold the module in the server. Without an event of the
    // watcher, only the operation itself makes the server load it again.
    writeFileSync(project.definition, extensionDefinition());
    await server.environments.ssr.runner.import(project.definition);
    const applied = await author('extend.apply', input);
    assert.equal(applied.outcome, 'success', JSON.stringify(applied));
  },
);

test(
  'a server killed during the write of the definition can start again',
  linux,
  async (t) => {
    const project = await open(t);
    const { server } = await project.start();
    const asked = await askForToken(project.connect());
    const author = project.connect();
    const input = await checkExtension(author, project.root, asked);
    assert.equal((await author('extend.apply', input)).outcome, 'success');
    await server.close();
    await cutLastExtension(project.root, extensionDefinition());

    // A test run leaves that to the next owner.
    const cut = await storeEntries(project.root);
    await assert.rejects(
      createServer({ ...project.config, environments: { __vitest__: {} } }),
      { code: 'ENOENT' },
    );
    assert.deepEqual(await storeEntries(project.root), cut);

    const { css } = await project.start();
    assert.equal(
      await fs.readFile(project.definition, 'utf8'),
      extensionDefinition(),
    );
    assert.match(await css(), /#123456/);
    assert.deepEqual(await storeEntries(project.root), ['journal.json']);
    // The new owner can extend it.
    const next = await askForToken(project.connect());
    const again = project.connect();
    const applied = await again(
      'extend.apply',
      await checkExtension(again, project.root, next),
    );
    assert.equal(applied.outcome, 'success', JSON.stringify(applied));
  },
);

test('a definition that no write removed is still an error', async (t) => {
  const project = await open(t);
  await fs.rm(project.definition);
  await assert.rejects(createServer(project.config), { code: 'ENOENT' });
});

test('the extension grant needs both other grants', () => {
  const grant = (...grants) => pandamstyle({ agent: { grants } });
  for (const refused of [
    ['consult', 'extend-design-system'],
    ['consult', 'simulate', 'extend-design-system'],
    ['consult', 'mutate-sources', 'extend-design-system'],
    ['simulate', 'mutate-sources', 'extend-design-system'],
  ])
    assert.throws(() => grant(...refused), { code: 'PMS_UNSUPPORTED_FEATURE' });
  assert.doesNotThrow(() => grant(...EXTENSION_GRANTS));
});

test(
  'the default owner, an owner that repairs and a build refuse to extend',
  linux,
  async (t) => {
    const expectDenied = async (project) => {
      const dispatch = project.connect();
      await dispatch('session.attach', { protocolVersions: [1] });
      for (const operation of [
        'extend.propose',
        'extend.check',
        'extend.apply',
      ]) {
        const denied = await dispatch(operation, { grants: EXTENSION_GRANTS });
        assert.deepEqual(
          [denied.outcome, denied.failure.reason, denied.failure.capability],
          ['denied-access', 'missing-grant', 'grant:extend-design-system'],
        );
      }
    };
    for (const grants of [undefined, EXTENSION_GRANTS.slice(0, 3)]) {
      const project = await open(t, { grants: grants ?? ['consult'] });
      const { server } = await project.start();
      await expectDenied(project);
      await server.close();
    }
    let checked = 0;
    const built = await open(t, {
      plugins: [
        {
          name: 'ask-during-build',
          async generateBundle() {
            await expectDenied(built);
            checked += 1;
          },
        },
      ],
    });
    await build(built.config);
    assert.equal(checked, 1);
  },
);
