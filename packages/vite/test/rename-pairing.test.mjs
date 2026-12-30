/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// The adapter's own session, with a record of the transactions it declares.
const transactions = [];
const key = Symbol.for('pandamstyle.test.rename-pairing');
globalThis[key] = (session) => ({
  ...session,
  applyChanges(transaction) {
    transactions.push(transaction);
    return session.applyChanges(transaction);
  },
});
const compiler = import.meta.resolve('@pandamstyle/compiler');
const hook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === '@pandamstyle/compiler' &&
      context.parentURL?.endsWith('/packages/vite/src/index.js')
      ? {
          url: `data:text/javascript,${encodeURIComponent(
            `export * from ${JSON.stringify(compiler)};
             import { createProjectSession as create } from ${JSON.stringify(compiler)};
             export const createProjectSession = (config) =>
               globalThis[Symbol.for('pandamstyle.test.rename-pairing')](create(config));`,
          )}`,
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});

test('a moved file reaches the compiler as one rename, not as a removal and an addition', async (t) => {
  const { pandamstyle } = await import('../src/index.js');
  hook.deregister();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-vite-rename-'));
  await fs.mkdir(path.join(root, 'src'));
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(
    path.join(root, 'src/Added.js'),
    "import { create, token } from '../.pandamstyle/design.pandamstyle.js';\nexport const added = create({ root: { color: token('colors.ink') } });\n",
  );
  const server = await createServer({
    configFile: false,
    root,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: [
      pandamstyle({
        definition: {
          systemId: 'vite-rename@1',
          tokens: {
            colors: { ink: { value: '#123456', visibility: 'public' } },
          },
        },
        roots: ['src'],
        agent: false,
      }),
    ],
  });
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  await server.listen();
  await server.transformRequest('/src/Added.js');
  // A move before the watcher has read `src` gives no event, and `ready` can
  // come before that. The first scan is silent, so the event of a new file
  // proves that the directory is watched and that its files are known.
  const seen = new Promise((resolve) => {
    server.watcher.on('add', (file) => {
      if (path.basename(file).startsWith('probe-')) resolve(true);
    });
  });
  const scanned = Date.now() + 8000;
  for (let probe = 0; ; probe += 1) {
    assert.ok(Date.now() < scanned, 'timed out waiting for the watcher');
    writeFileSync(path.join(root, 'src', `probe-${probe}.txt`), '');
    if (await Promise.race([seen, delay(20, false)])) break;
  }
  assert.deepEqual(transactions, []);
  await fs.rename(
    path.join(root, 'src/Added.js'),
    path.join(root, 'src/Renamed.js'),
  );
  const deadline = Date.now() + 8000;
  while (transactions.length === 0) {
    assert.ok(Date.now() < deadline, 'timed out waiting for the rename');
    await delay(20);
  }
  assert.deepEqual(
    transactions.map(({ changed, added, removed, renamed }) => ({
      changed,
      added,
      removed,
      renamed,
    })),
    [
      {
        changed: [],
        added: [],
        removed: [],
        renamed: [{ from: 'src/Added.js', to: 'src/Renamed.js' }],
      },
    ],
  );

  // The event of a file that the session holds already opens no revision: an
  // agent would find its own refused as stale. The new file proves that the
  // event was read.
  const renamed = path.join(root, 'src/Renamed.js');
  const source = await fs.readFile(renamed, 'utf8');
  writeFileSync(path.join(root, 'src/New.js'), `${source}// new\n`);
  server.watcher.emit('add', renamed);
  for (const end = Date.now() + 8000; transactions.length === 1; ) {
    assert.ok(Date.now() < end, 'timed out waiting for the new file');
    await delay(20);
  }
  assert.deepEqual(
    transactions.slice(1).map(({ added }) => added),
    [['src/New.js']],
  );
});
