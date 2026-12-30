/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// AG-13.2: the owner of Next webpack, its session and its bridge are real. The
// compilers are only their hooks, so that one can miss a page for certain, and
// `watcher` holds the events of the service, so that their order is forced.
// packages/next/test/webpack-owner.test.js covers the other refusals in Next.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createOwner, wireCompiler } from '../src/state.js';
import {
  definition,
  fixture,
  source,
} from './semantic-dev/coordinator-fixture.mjs';

const { createWorkspaceBinding } = createRequire(import.meta.url)(
  '../../../.pms-test-support/compiler-inspection.cjs',
);

const linux = { skip: process.platform !== 'linux', timeout: 30000 };

/** The events of the recursive watch, which is the one of the service. */
function holdWatcher(t) {
  const watch = fs.watch;
  const held = [];
  let listener;
  let holding = false;
  fs.watch = function (...args) {
    const [root, options, listen] = args;
    if (options?.recursive !== true) return watch.apply(this, args);
    listener = listen;
    return watch.call(this, root, options, (...event) => {
      if (holding) held.push(event);
      else listen(...event);
    });
  };
  syncBuiltinESMExports();
  t.after(() => {
    fs.watch = watch;
    syncBuiltinESMExports();
  });
  return {
    hold() {
      holding = true;
    },
    /** Resolves when the system has reported `file`, which stays held. */
    async reported(file) {
      for (const end = Date.now() + 8000; ; await delay(5)) {
        if (held.some(([, name]) => String(name) === file)) return;
        assert.ok(Date.now() < end, `no event for ${file}`);
      }
    },
    deliver() {
      for (const event of held.splice(0)) listener(...event);
    },
  };
}

/** `restarts`: whether the compiler starts again when the host asks for it. */
function compiler(name, restarts) {
  const hooks = {};
  for (const hook of [
    'invalid',
    'beforeCompile',
    'thisCompilation',
    'done',
    'afterDone',
    'failed',
    'watchClose',
  ]) {
    const tap = (_name, call) => (hooks[hook].call = call);
    hooks[hook] = { tap, tapPromise: tap, call() {} };
  }
  const errors = [];
  let running = Promise.resolve();
  const self = {
    name,
    hooks,
    asked: 0,
    watching: {
      invalidate() {
        self.asked += 1;
        if (restarts) running = running.then(() => self.compile());
      },
    },
    async begin() {
      hooks.invalid.call();
      errors.length = 0;
      await hooks.beforeCompile.call();
      hooks.thisCompilation.call({
        hooks: { finishModules: { tap() {} } },
        errors,
        contextDependencies: new Set(),
        fileDependencies: new Set(),
      });
    },
    async end() {
      await hooks.done.call({
        hasErrors: () => errors.length > 0,
        compilation: { errors },
      });
      hooks.afterDone.call();
    },
    async compile() {
      await self.begin();
      await self.end();
    },
  };
  return self;
}

/** An owner with two compilers that has served its first page to an agent. */
async function start(t, { restarts = false, prepare } = {}) {
  const item = fixture();
  const events = [];
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'pmsrt-'));
  const previous = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  const owner = createOwner(
    item.root,
    {
      definition: prepare?.(item) ?? definition,
      roots: ['semantic'],
      outDir: 'generated',
      agent: { grants: ['consult'] },
      onEvent: (event) => events.push(event),
    },
    true,
    '.next',
  );
  const compilers = ['client', 'server'].map((name) =>
    compiler(name, restarts),
  );
  for (const item of compilers) wireCompiler(owner, item);
  const [client, server] = compilers;
  const workspace = createWorkspaceBinding({
    projectDir: item.root,
    runtimeDir: path.join(runtime, 'pandamstyle'),
  });
  t.after(async () => {
    await workspace.dispose();
    for (const { hooks } of compilers) hooks.watchClose.call();
    await owner.tail;
    if (previous === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previous;
    fs.rmSync(runtime, { recursive: true, force: true });
    item.cleanup();
  });
  const capability = workspace.mintCapability({ grants: ['consult'] });
  const call = async (operation, input) => {
    const response = await workspace.dispatch(
      { protocolVersion: 1, operation, input },
      { capability },
    );
    assert.equal(response.outcome, 'success', JSON.stringify(response));
    return response.result;
  };
  const status = () => call('session.status', {});
  await client.compile();
  await server.compile();
  await call('session.attach', { protocolVersions: [1] });
  const first = await status();
  assert.equal(first.hostFailure, null);
  assert.ok(first.generationId > 0);
  const until = async (what, accept) => {
    for (const end = Date.now() + 8000; ; await delay(5)) {
      const result = await status();
      if (accept(result)) return result;
      assert.ok(Date.now() < end, `no ${what}: ${JSON.stringify(result)}`);
    }
  };
  return {
    item,
    owner,
    events,
    client,
    server,
    status,
    first,
    until,
    /** The host has published the state of the disk, without another change. */
    settled: async (color) => {
      const result = await until(
        'settled host',
        ({ hostFailure, validity, generationId }) =>
          hostFailure === null &&
          validity === 'valid' &&
          generationId > first.generationId,
      );
      if (color != null)
        assert.match(
          fs.readFileSync(item.file('generated/styles.css'), 'utf8'),
          color,
        );
      return result;
    },
  };
}

test(
  'compilers on two revisions are a state until they agree',
  linux,
  async (t) => {
    const { item, owner, client, server, status, first } = await start(t);

    // The server is told of the page after the client has compiled it.
    // Waits until the watcher of the owner has reported the page.
    const save = async (token) => {
      const { revision } = await owner.project.current();
      fs.writeFileSync(item.file('semantic/page.js'), source(token));
      for (const end = Date.now() + 8000; ; await delay(5)) {
        await owner.watcher.flush();
        const now = (await owner.project.current()).revision;
        if (now.revisionId > revision.revisionId) return;
        assert.ok(Date.now() < end, 'the watcher did not report the page');
      }
    };
    // The clock of the owner is held: only `tick` moves it.
    await save('accent');
    const { timers } = t.mock;
    timers.enable({ apis: ['setTimeout'] });
    await client.compile();
    timers.tick(100);
    server.hooks.invalid.call();
    timers.tick(1300);
    timers.reset();
    assert.equal((await status()).hostFailure, null);
    await server.compile();
    const second = await status();
    assert.equal(second.hostFailure, null);
    assert.ok(second.generationId > first.generationId);

    // The server misses the page.
    await save('ink');
    timers.enable({ apis: ['setTimeout'] });
    await client.compile();
    timers.tick(1300);
    timers.reset();
    const refused = await status();
    assert.deepEqual(refused.hostFailure, {
      code: 'PMS_WATCHER_UNAVAILABLE',
      rule: 'next.compilation',
      reason: 'mixed-host-revisions',
      causeCode: null,
    });
    assert.equal(refused.generationId, second.generationId);
    // Another compilation of the same one settles nothing.
    await client.compile();
    assert.equal((await status()).hostFailure?.reason, 'mixed-host-revisions');

    await server.compile();
    const served = await status();
    assert.equal(served.hostFailure, null);
    assert.ok(served.generationId > second.generationId);
  },
);

const refusal = {
  code: 'PMS_WATCHER_UNAVAILABLE',
  rule: 'next.compilation',
  reason: 'refresh-failed',
  causeCode: 'PMS_INVALID_REQUEST',
};

/** Adds a link that the service refuses, and waits until it is reported. */
async function link(t, { item }, watcher) {
  const outside = path.join(os.tmpdir(), `pms-outside-${process.pid}.js`);
  fs.writeFileSync(outside, 'export const outside = 1;\n');
  t.after(() => fs.rmSync(outside, { force: true }));
  fs.symlinkSync(outside, item.file('semantic/link.js'));
  await watcher.reported('link.js');
}

for (const order of ['flush', 'window'])
  test(
    `a refused link is a state until the rest is served: the ${order} is first`,
    linux,
    async (t) => {
      const watcher = holdWatcher(t);
      const h = await start(t);
      const refused = () =>
        h.events.filter(({ type }) => type === 'watcher-error').length;
      watcher.hold();
      await link(t, h, watcher);
      assert.equal(refused(), 0);
      watcher.deliver();
      if (order === 'window') {
        await h.until('refusal', () => refused() === 1);
        assert.deepEqual((await h.status()).hostFailure, refusal);
      } else {
        // The compilation begins in this turn, before any timer.
        assert.ok(h.owner.watcher.stats().pending > 0);
      }
      await h.client.begin();
      assert.equal(refused(), 1);
      // Nothing is served before both compilers end, so no reader misses it.
      const during = await h.status();
      assert.deepEqual(during.hostFailure, refusal);
      assert.equal(during.generationId, h.first.generationId);
      await h.client.end();
      await h.server.begin();
      assert.deepEqual((await h.status()).hostFailure, refusal);
      await h.server.end();
      // A link is no source. The host has served all the others.
      await h.settled();
    },
  );

test(
  'an event that is later than each compilation starts them again',
  linux,
  async (t) => {
    const watcher = holdWatcher(t);
    const h = await start(t, { restarts: true });
    watcher.hold();
    fs.writeFileSync(h.item.file('semantic/page.js'), source('accent'));
    await watcher.reported('page.js');
    await h.client.compile();
    await h.server.compile();
    assert.equal((await h.status()).generationId, h.first.generationId);
    watcher.deliver();
    await h.settled(/#654321/);
  },
);

test(
  'an event between two compilers starts the first one again',
  linux,
  async (t) => {
    const watcher = holdWatcher(t);
    const h = await start(t, { restarts: true });
    watcher.hold();
    fs.writeFileSync(h.item.file('semantic/page.js'), source('accent'));
    await watcher.reported('page.js');
    // webpack has told both, so the event alone starts none.
    h.server.hooks.invalid.call();
    await h.client.compile();
    watcher.deliver();
    await h.server.compile();
    await h.settled(/#654321/);
    assert.equal(h.server.asked, 0);
  },
);

test(
  'a repair that is reported during a refused compilation is served',
  linux,
  async (t) => {
    const watcher = holdWatcher(t);
    const h = await start(t, { restarts: true });
    const page = h.item.file('semantic/page.js');
    watcher.hold();
    fs.writeFileSync(page, 'const = ;\n');
    await watcher.reported('page.js');
    h.server.hooks.invalid.call();
    watcher.deliver();
    await h.client.begin();
    assert.equal((await h.status()).validity, 'invalid');
    fs.writeFileSync(page, source('accent'));
    await watcher.reported('page.js');
    await h.client.end();
    await h.server.begin();
    // The compilation of the server has the errors of the page before.
    watcher.deliver();
    await h.owner.watcher.flush();
    await h.server.end();
    await h.settled(/#654321/);
  },
);

test(
  'a link that is reported after each compilation ends as a state',
  linux,
  async (t) => {
    const watcher = holdWatcher(t);
    const h = await start(t, { restarts: true });
    watcher.hold();
    await link(t, h, watcher);
    await h.client.compile();
    await h.server.compile();
    watcher.deliver();
    await h.settled();
    assert.ok(h.events.some(({ type }) => type === 'watcher-error'));
  },
);

test(
  'a link that is reported during a publication does not refuse it',
  linux,
  async (t) => {
    const watcher = holdWatcher(t);
    const h = await start(t, { restarts: true });
    watcher.hold();
    fs.writeFileSync(h.item.file('semantic/page.js'), source('accent'));
    await watcher.reported('page.js');
    h.server.hooks.invalid.call();
    watcher.deliver();
    await h.client.compile();
    await link(t, h, watcher);
    // The publication flushes the watcher after this event.
    const push = h.events.push.bind(h.events);
    h.events.push = (event) => {
      if (event.type === 'prepared') watcher.deliver();
      return push(event);
    };
    await h.server.compile();
    const types = h.events.map(({ type }) => type);
    assert.ok(
      types.lastIndexOf('watcher-error') > types.lastIndexOf('prepared'),
    );
    assert.ok(!types.includes('publication-error'));
    await h.settled(/#654321/);
  },
);

test(
  'a state that stays refused does not start the compilers for ever',
  linux,
  async (t) => {
    const watcher = holdWatcher(t);
    const h = await start(t, {
      restarts: true,
      prepare(item) {
        fs.writeFileSync(
          item.file('definition.mjs'),
          `export default ${JSON.stringify(definition)};\n`,
        );
        return './definition.mjs';
      },
    });
    watcher.hold();
    fs.writeFileSync(h.item.file('definition.mjs'), 'export default {');
    await link(t, h, watcher);
    await h.client.compile();
    await h.server.compile();
    h.owner.project = {
      ...h.owner.project,
      applyChanges: async () => {
        throw new Error('no discovery');
      },
    };
    watcher.deliver();
    await h.until('restart', () => h.client.asked > 0 && h.server.asked > 0);
    await delay(500);
    assert.deepEqual([h.client.asked, h.server.asked], [1, 1]);
    assert.equal((await h.status()).hostFailure?.reason, 'refresh-failed');
  },
);
