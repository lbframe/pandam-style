/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A real Vite or Rsbuild development server that dies during `repair.apply`.
 * Once its parent armed it with `{ call, target, nth }`, the process kills
 * itself with SIGKILL just before that change of the disk.
 */

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { REPAIR_GRANTS, repairDefinition } from './dev-repair.mjs';

const { framework, root, cacheDir } = JSON.parse(process.argv[2]);

const armed = { cut: null };
function guard(name) {
  const real = fs[name];
  fs[name] = (from, to) => {
    const { cut } = armed;
    if (cut?.call === name && path.relative(root, to) === cut.target) {
      cut.nth -= 1;
      if (cut.nth === 0) process.kill(process.pid, 'SIGKILL');
    }
    return real(from, to);
  };
}
guard('linkSync');
guard('renameSync');
syncBuiltinESMExports();

const options = {
  projectId: 'dev-kill',
  definition: repairDefinition,
  roots: ['src'],
  agent: { grants: REPAIR_GRANTS },
};
const send = (message) => process.send(message);

async function vite() {
  const { createServer } = await import('vite');
  const { pandamstyle } = await import('../../packages/vite/src/index.js');
  const server = await createServer({
    configFile: false,
    root,
    cacheDir,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: [pandamstyle(options)],
  });
  await server.listen();
  const { port } = server.httpServer.address();
  await (await fetch(`http://127.0.0.1:${port}/__pandamstyle.css`)).text();
  // The page can have an error, or no name yet, after a crash.
  await server.transformRequest('/src/index.js').catch(() => {});
  return () => server.close();
}

async function rsbuild() {
  const { createRsbuild } = await import('@rsbuild/core');
  const { pandamstyle } = await import('../../packages/rsbuild/src/index.js');
  const instance = await createRsbuild({
    cwd: root,
    rsbuildConfig: {
      logLevel: 'silent',
      root,
      source: { entry: { index: './src/index.js' } },
      server: { host: '127.0.0.1', port: 0, printUrls: false },
      plugins: [pandamstyle(options)],
    },
  });
  const compiled = Promise.withResolvers();
  instance.onDevCompileDone(() => compiled.resolve());
  const { server } = await instance.startDevServer();
  await compiled.promise;
  return () => server.close();
}

// eslint-disable-next-line no-undef -- this parser takes a top-level await(...) for a call
const close = await(framework === 'vite' ? vite : rsbuild)();
process.on('message', async (message) => {
  if (message.arm != null) {
    armed.cut = message.arm;
    send({ armed: true });
  } else {
    await close();
    process.exit(0);
  }
});
send({ ready: true });
