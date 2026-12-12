/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createServer } from 'vite';
import { pandamstyle } from '../src/index.js';

async function main() {
  const [root, options] = process.argv.slice(2);
  const server = await createServer({
    configFile: false,
    root,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: [pandamstyle(JSON.parse(options))],
  });
  try {
    await server.listen();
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
