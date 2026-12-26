/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// AG-13.2: the owner of Next webpack, its session and its bridge are real. The
// compilers are only their hooks, so that one can miss a page for certain.
// packages/next/test/webpack-owner.test.js covers the other refusals in Next.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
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

function compiler(name) {
  const hooks = {};
  for (const hook of [
    'invalid',
    'beforeCompile',
    'thisCompilation',
    'done',
    'failed',
    'watchClose',
  ]) {
    const tap = (_name, call) => (hooks[hook].call = call);
    hooks[hook] = { tap, tapPromise: tap };
  }
  const stats = { hasErrors: () => false, compilation: { errors: [] } };
  return {
    name,
    hooks,
    watching: { invalidate() {} },
    async compile() {
      hooks.invalid.call();
      await hooks.beforeCompile.call();
      await hooks.done.call(stats);
    },
  };
}

test(
  'compilers on two revisions are a state until they agree',
  { skip: process.platform !== 'linux', timeout: 30000 },
  async (t) => {
    const item = fixture();
    const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'pmsrt-'));
    const previous = process.env.XDG_RUNTIME_DIR;
    process.env.XDG_RUNTIME_DIR = runtime;
    const owner = createOwner(
      item.root,
      {
        definition,
        roots: ['semantic'],
        outDir: 'generated',
        agent: { grants: ['consult'] },
      },
      true,
      '.next',
    );
    const compilers = ['client', 'server'].map(compiler);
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
