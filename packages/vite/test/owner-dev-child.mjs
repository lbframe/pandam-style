/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { pandamstyle } from '../src/index.js';

async function main() {
  const [root, options] = process.argv.slice(2);
  let watcherReady;
  const server = await createServer({
    configFile: false,
    root,
    cacheDir: path.join(root, '..', 'vite-cache'),
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: [
      pandamstyle(JSON.parse(options)),
      {
        name: 'observe-dev-readiness',
        configureServer({ watcher }) {
          watcherReady = once(watcher, 'ready', {
            signal: AbortSignal.timeout(5000),
          });
        },
      },
    ],
  });
  try {
    await Promise.all([server.listen(), watcherReady]);
    const deadline = Date.now() + 5000;
    while (!server.watcher._closers?.has(root) && Date.now() < deadline)
      await delay(25);
    assert.ok(
      server.watcher._closers?.has(root),
      'project root watch installed',
    );
    process.send(server.httpServer.address().port);
  } catch (error) {
    await server.close();
    throw error;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
