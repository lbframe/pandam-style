/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
  displayOf,
  receiptOf,
  REPAIR_GRANTS,
  repairDefinition,
  repairFile,
  repairSource,
  simulateRepair,
  storeEntries,
} from '../../../tools/pms/dev-repair.mjs';
import { observeRevisions } from './owner-revisions.mjs';
import { pandamstyle } from '../src/index.js';

const linux = { skip: process.platform !== 'linux', timeout: 60000 };

async function until(read, description) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(20);
  }
  return assert.fail(`timed out waiting for ${description}`);
}

async function open(t, { grants = REPAIR_GRANTS, plugins = [] } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-vite-fix-'));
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
  await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await fs.writeFile(
    path.join(root, 'index.html'),
    `<script type="module" src="/${repairFile}"></script>`,
  );
  const file = path.join(root, repairFile);
  await fs.writeFile(file, repairSource('primary'));
  const messages = [];
  const customLogger = createLogger('silent');
  for (const level of ['info', 'warn', 'error'])
    customLogger[level] = (message) => {
      messages.push(message);
    };
  const config = {
    configFile: false,
    root,
    cacheDir: path.join(directory, 'cache'),
    customLogger,
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: [
      pandamstyle({
        projectId: 'vite-repair',
        definition: repairDefinition,
        roots: ['src'],
        agent: { grants },
      }),
      ...plugins,
    ],
  };
  const connect = () => {
    const workspace = inspection.createWorkspaceBinding({
      projectDir: root,
      runtimeDir: path.join(runtime, 'pandamstyle'),
    });
    t.after(() => workspace.dispose());
    const capability = workspace.mintCapability({ grants: REPAIR_GRANTS });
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
      const response = await fetch(
        `http://127.0.0.1:${port}/__pandamstyle.css`,
      );
      return response.text();
    };
    await css();
    await server.transformRequest(`/${repairFile}`);
    return { server, css };
  }
  const project = { root, file, config, messages, connect, start };
  return project;
}

const published = ({ root }) =>
  fs.readFile(path.join(root, '.pandamstyle/styles.css'), 'utf8');

// At once: the host, in this process, never reads half of a page.
const save = (project, text) => writeFileSync(project.file, text);

/** Saves an invalid value as an editor does, and waits for its revision. */
async function breakPage(project, display) {
  const before = await project.revisions.current();
  save(project, repairSource('absent', display));
  const broken = await project.revisions.settledAfter(
    before.revisionId,
    'the diagnostic revision',
  );
  assert.equal(broken.validity, 'invalid');
  // Let a late event of the same save show up before the test counts.
  await delay(200);
}

test(
  'error, propose, simulate, apply: one revision, one publication, valid CSS',
  linux,
  async (t) => {
    const project = await open(t);
    const { server, css } = await project.start();
    assert.equal(displayOf(await css()), 'block');
    await breakPage(project, 'flex');
    assert.equal(displayOf(await css()), 'block');
    const dispatch = project.connect();
    const { rev, proposalId } = await simulateRepair(dispatch);
    const seen = await project.revisions.current();
    const applied = await dispatch('repair.apply', { rev, proposalId });
    assert.equal(applied.outcome, 'success', JSON.stringify(applied));
    const { result } = applied;
    assert.deepEqual(result, {
      proposalId,
      state: 'applied',
      files: [{ path: repairFile, state: 'written' }],
      revision: { ...rev, revisionId: rev.revisionId + 1 },
      verdict: { ok: true },
      publication: { status: 'published', generationId: 2 },
      previous: null,
      next: [{ step: 'check-revision' }],
    });
    assert.equal(
      await fs.readFile(project.file, 'utf8'),
      repairSource('secondary', 'flex'),
    );
    assert.equal(displayOf(await css()), 'flex');
    assert.equal(displayOf(await published(project)), 'flex');
    // The watcher sees the write after the operation has ended.
    await delay(700);
    assert.equal(
      (await project.revisions.current()).revisionId,
      seen.revisionId + 1,
    );
    assert.deepEqual(
      (await dispatch('session.status', {})).identities.revision,
      result.revision,
    );
    assert.match(
      (await server.transformRequest(`/${repairFile}`)).code,
      /className/,
    );

    const bytes = await fs.stat(project.file, { bigint: true });
    const again = await dispatch('repair.apply', { rev, proposalId });
    assert.deepEqual(receiptOf(again), receiptOf(applied));
    assert.equal(
      (await fs.stat(project.file, { bigint: true })).ino,
      bytes.ino,
    );
    await delay(300);
    assert.equal(
      (await project.revisions.current()).revisionId,
      seen.revisionId + 1,
    );
    assert.deepEqual(await storeEntries(project.root), ['journal.json']);

    // The next save of the same file is a normal one, back and forth. Vite's
    // watcher merges two saves that come within 50 ms.
    for (const display of ['grid', 'flex']) {
      const last = await project.revisions.current();
      save(project, repairSource('secondary', display));
      await project.revisions.settledAfter(
        last.revisionId,
        `the revision of ${display}`,
      );
      assert.equal(displayOf(await css()), display);
      await delay(150);
    }
  },
);

for (const [name, code, value, wrong, right, css] of [
  [
    'condition name',
    'PMS_UNKNOWN_CONDITION',
    'hover',
    "_hovr: { display: 'grid' }",
    "_hover: { display: 'grid' }",
    /:hover[^{]*\{display:grid\}/,
  ],
  [
    'token',
    'PMS_UNKNOWN_TOKEN',
    'colors.paper',
    "backgroundColor: token('colors.absent')",
    "backgroundColor: token('colors.paper')",
    /\{background-color:var\(--[\w-]+\)\}/,
  ],
])
  test(
    `a wrong ${name}: diagnostic, proposal, simulation, apply, published CSS`,
    linux,
    async (t) => {
      const sourceOf = (declaration) =>
        `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const color = token('colors.ink');
const styles = create({ box: { color, ${declaration} } });
document.body.className = props(styles.box).className;
`;
      const project = await open(t);
      const { css: served } = await project.start();
      const before = await served();
      assert.doesNotMatch(before, css);
      const valid = await project.revisions.current();
      save(project, sourceOf(wrong));
      const refused = await project.revisions.settledAfter(
        valid.revisionId,
        'the diagnostic revision',
      );
      assert.equal(refused.validity, 'invalid');
      await delay(200);
      assert.equal(await served(), before);
      const dispatch = project.connect();
      const { rev, proposalId } = await simulateRepair(dispatch, value, code);
      // The simulation wrote nothing and published nothing.
      assert.equal(await fs.readFile(project.file, 'utf8'), sourceOf(wrong));
      assert.equal(await served(), before);
      const applied = await dispatch('repair.apply', { rev, proposalId });
      assert.equal(applied.outcome, 'success', JSON.stringify(applied));
      assert.deepEqual(
        [applied.result.verdict, applied.result.publication.status],
        [{ ok: true }, 'published'],
      );
      assert.equal(await fs.readFile(project.file, 'utf8'), sourceOf(right));
      assert.match(await served(), css);
      assert.match(await published(project), css);
    },
  );

test('the grants come from the plugin option, and writing needs simulating', () => {
  const grant = (...grants) => pandamstyle({ agent: { grants } });
  for (const refused of [
    ['simulate', 'mutate-sources'],
    ['consult', 'mutate-sources'],
    [...REPAIR_GRANTS, 'publish'],
  ])
    assert.throws(() => grant(...refused), { code: 'PMS_UNSUPPORTED_FEATURE' });
  assert.doesNotThrow(() => grant('consult', 'simulate'));
  assert.doesNotThrow(() => grant(...REPAIR_GRANTS));
});

test(
  'the default owner and a build refuse the operation before its input',
  linux,
  async (t) => {
    const expectDenied = async (dispatch) => {
      const attached = await dispatch('session.attach', {
        protocolVersions: [1],
      });
      assert.equal(attached.outcome, 'success');
      const denied = await dispatch('repair.apply', {
        proposalId: 'not even a proposal',
        grants: REPAIR_GRANTS,
      });
      assert.deepEqual(
        [denied.outcome, denied.failure.reason, denied.failure.capability],
        ['denied-access', 'missing-grant', 'grant:mutate-sources'],
      );
      assert.equal(denied.result, null);
    };
    const consulted = await open(t, { grants: ['consult'] });
    const { server } = await consulted.start();
    await expectDenied(consulted.connect());
    await server.close();
    assert.deepEqual(await storeEntries(consulted.root), []);

    let checked = 0;
    const built = await open(t, {
      plugins: [
        {
          name: 'ask-during-build',
          async generateBundle() {
            await expectDenied(built.connect());
            checked += 1;
          },
        },
      ],
    });
    await build(built.config);
    assert.equal(checked, 1);
    assert.deepEqual(await storeEntries(built.root), []);
  },
);

test(
  'a save that nobody reported yet stays, in the target or in another file',
  linux,
  async (t) => {
    const project = await open(t);
    const other = path.join(project.root, 'src/other.js');
    await fs.writeFile(other, 'export const other = 1;\n');
    const { server, css } = await project.start();
    await breakPage(project, 'flex');
    const dispatch = project.connect();
    const { rev, proposalId } = await simulateRepair(dispatch);
    // The watcher is silent, so only the checks of the operation can see it.
    await server.watcher.close();
    for (const [file, text] of [
      [other, 'export const other = 2;\n'],
      [project.file, `${repairSource('absent', 'flex')}// mine\n`],
    ]) {
      const checked = await fs.readFile(file);
      await fs.writeFile(file, text);
      const refused = await dispatch('repair.apply', { rev, proposalId });
      assert.deepEqual(
        [refused.outcome, refused.failure.reason, refused.result.state],
        ['stale-revision', 'base-diverged', 'not-applied'],
      );
      assert.deepEqual(refused.result.next, [{ step: 'refresh-diagnostics' }]);
      assert.equal(await fs.readFile(file, 'utf8'), text);
      await fs.writeFile(file, checked);
    }
    assert.equal(
      await fs.readFile(project.file, 'utf8'),
      repairSource('absent', 'flex'),
    );
    assert.equal(displayOf(await css()), 'block');
    assert.deepEqual(await storeEntries(project.root), []);
  },
);

// The state on disk when the process dies between the two names.
async function cutWrite(project, old) {
  const store = path.join(project.root, '..pandamstyle.pms-source');
  const journal = path.join(store, 'journal.json');
  const record = JSON.parse(await fs.readFile(journal, 'utf8'));
  delete record.outcome;
  record.entries[0].before = createHash('sha256').update(old).digest('hex');
  await fs.writeFile(
    journal,
    JSON.stringify({ ...record, phase: 'writing', completed: 0 }),
  );
  await fs.writeFile(path.join(store, 'held'), old);
  await fs.rename(project.file, path.join(store, 'next'));
}

test(
  'the next owner puts back the file of a cut write, logs it once and answers for it',
  linux,
  async (t) => {
    const project = await open(t);
    const first = await project.start();
    await breakPage(project, 'flex');
    const { rev, proposalId } = await simulateRepair(project.connect());
    const applied = await project.connect()('repair.apply', {
      rev,
      proposalId,
    });
    // This client did not attach, so nothing reached the owner.
    assert.equal(applied.outcome, 'owner-required');
    const client = project.connect();
    await client('session.attach', { protocolVersions: [1] });
    assert.equal(
      (await client('repair.apply', { rev, proposalId })).outcome,
      'success',
    );
    await first.server.close();

    // The old text is a valid one here, because Vite refuses to start on an error.
    const old = repairSource('primary', 'grid');
    await cutWrite(project, old);

    project.messages.length = 0;
    const server = await createServer(project.config);
    t.after(() => server.close());
    await server.listen();
    const { port } = server.httpServer.address();
    await fetch(`http://127.0.0.1:${port}/__pandamstyle.css`);
    const logged = await until(
      () => project.messages.find((text) => text.includes('agent-repair')),
      'the report of the owner',
    );
    assert.deepEqual(JSON.parse(logged), {
      pandamstyle: 'agent-repair',
      recovered: {
        state: 'not-applied',
        files: [{ path: repairFile, state: 'not-written' }],
      },
    });
    assert.equal(await fs.readFile(project.file, 'utf8'), old);
    assert.deepEqual(await storeEntries(project.root), ['journal.json']);

    const next = project.connect();
    await next('session.attach', { protocolVersions: [1] });
    const reported = await next('repair.apply', { rev, proposalId });
    assert.deepEqual(
      [reported.failure.reason, reported.result.state, reported.result.files],
      ['conflict', 'not-applied', [{ path: repairFile, state: 'not-written' }]],
    );
    assert.equal(await fs.readFile(project.file, 'utf8'), old);
  },
);

test(
  'a file that the next owner puts back opens no revision after the first scan',
  linux,
  async (t) => {
    const project = await open(t);
    const first = await project.start();
    await breakPage(project, 'flex');
    const client = project.connect();
    await client('session.attach', { protocolVersions: [1] });
    const { rev, proposalId } = await simulateRepair(client);
    const applied = await client('repair.apply', { rev, proposalId });
    assert.equal(applied.outcome, 'success');
    await first.server.close();
    const old = repairSource('primary', 'grid');
    await cutWrite(project, old);

    const server = await createServer(project.config);
    t.after(() => server.close());
    // The adapter asks this map whether the scan has ended.
    const closers = server.watcher._closers;
    closers.has = () => false;
    await server.listen();
    const { port } = server.httpServer.address();
    await fetch(`http://127.0.0.1:${port}/__pandamstyle.css`);
    const next = project.connect();
    await next('session.attach', { protocolVersions: [1] });
    const { identities } = await next('session.status', {});
    const checked = await next('check', { rev: identities.revision });
    assert.equal(checked.outcome, 'success');
    assert.equal(await fs.readFile(project.file, 'utf8'), old);
    delete closers.has;
    // Longer than the time that the adapter gives an event to come.
    await delay(2500);
    const status = await next('session.status', {});
    assert.deepEqual(status.identities.revision, identities.revision);
  },
);

test(
  'a host that fails after the write says so without its error, and the watcher event ends the work',
  linux,
  async (t) => {
    const project = await open(t);
    const { server, css } = await project.start();
    await breakPage(project, 'flex');
    const dispatch = project.connect();
    const { rev, proposalId } = await simulateRepair(dispatch);
    const { hot } = server.environments.client;
    const { send } = hot;
    hot.send = (event, data) => {
      if (event !== 'pandamstyle:css-update') return send(event, data);
      hot.send = send;
      throw new Error('const secretColor = 1');
    };
    project.messages.length = 0;
    const applied = await dispatch('repair.apply', { rev, proposalId });
    assert.deepEqual(
      [applied.failure.reason, applied.result.state, applied.result.next],
      ['publication-not-observed', 'applied', [{ step: 'check-revision' }]],
    );
    assert.deepEqual(
      project.messages
        .filter((text) => text.includes('agent-repair'))
        .map((text) => JSON.parse(text)),
      [{ pandamstyle: 'agent-repair', published: false, reason: 'host-fault' }],
    );
    const seen = `${project.messages.join()}${JSON.stringify(applied)}`;
    assert.doesNotMatch(seen, /secretColor/);
    const taken = await project.revisions.settledAfter(
      rev.revisionId + 1,
      'the revision of the watcher event',
    );
    assert.equal(taken.validity, 'valid');
    assert.equal(displayOf(await css()), 'flex');
    assert.deepEqual(
      receiptOf(await dispatch('repair.apply', { rev, proposalId })),
      receiptOf(applied),
    );
  },
);
