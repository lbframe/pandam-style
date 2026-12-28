/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The text with which each host refuses the rows of the private refusals
// table, in the file it is given. `private-refusals-test.js` runs it: Jest does not
// load the hosts, which are ES modules.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createRsbuild } from '@rsbuild/core';
import { build } from 'vite';
import { createOwner, transportSource } from '../../../next/src/state.js';
import { pandamstyle as rsbuildPlugin } from '../../../rsbuild/src/index.js';
import { pandamstyle as vitePlugin } from '../../../vite/src/index.js';

const { base, rows } = createRequire(import.meta.url)(
  './private-refusals-table.cjs',
);
const modules = fileURLToPath(
  new URL('../../../../node_modules', import.meta.url),
);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-private-hosts-'));
fs.mkdirSync(path.join(root, 'src'));
fs.symlinkSync(modules, path.join(root, 'node_modules'), 'dir');
fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
fs.writeFileSync(path.join(root, 'src/main.js'), 'export const a = 1;\n');
let count = 0;

const HOSTS = {
  vite: (definition, outDir) =>
    build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [vitePlugin({ definition, roots: ['src'], outDir })],
      build: {
        outDir: `${outDir}-dist`,
        rollupOptions: { input: path.join(root, 'src/main.js') },
      },
    }),
  async rsbuild(definition, outDir, log) {
    // Rsbuild prints the error of its compiler and throws another one.
    const observe = {
      name: 'observe',
      enforce: 'post',
      setup(api) {
        api.onAfterCreateCompiler(({ compiler }) =>
          compiler.hooks.failed.tap('observe', (error) => {
            log.push(textOf(error));
          }),
        );
      },
    };
    const instance = await createRsbuild({
      cwd: root,
      rsbuildConfig: {
        mode: 'production',
        source: { entry: { index: './src/main.js' } },
        output: { distPath: { root: `${outDir}-dist` } },
        plugins: [
          rsbuildPlugin({ definition, roots: ['src'], outDir }),
          observe,
        ],
      },
    });
    for (const level of ['error', 'warn', 'log', 'info'])
      instance.logger[level] = (...args) => log.push(args);
    const { close } = await instance.build();
    await close();
  },
  // What the loader of the webpack host throws.
  async next(definition, outDir) {
    const owner = createOwner(
      root,
      { backend: 'webpack', agent: false, definition, roots: ['src'], outDir },
      false,
      `${outDir}-next`,
    );
    try {
      await transportSource({
        id: owner.id,
        kind: 'source',
        file: path.join(root, 'src/main.js'),
        source: 'export const a = 1;\n',
        addDependency() {},
        addContextDependency() {},
      });
    } finally {
      owner.watcher?.close();
      await owner.project?.close();
    }
  },
};

// Everything that a host can print or keep of an error.
const textOf = (error) =>
  [error?.message, error?.stack, inspect(error, { depth: 12 })].join('\n') +
  JSON.stringify(error?.diagnostics ?? null);

async function run(host, { family, fault, definition }) {
  const log = [];
  let error = null;
  try {
    await HOSTS[host](definition, `.out-${(count += 1)}`, log);
  } catch (failure) {
    error = failure;
  }
  return {
    host,
    row: `${family}: ${fault}`,
    failed: error != null,
    text: textOf(error) + inspect(log, { depth: 12 }),
  };
}

async function main() {
  const [output, wanted] = process.argv.slice(2);
  const names = new Set(JSON.parse(wanted));
  const chosen = rows({ private: { visibility: 'private' } }).filter(
    ({ family, fault }) => names.has(`${family}: ${fault}`),
  );
  const valid = { family: 'valid', fault: '' };
  const answers = [];
  try {
    for (const host of Object.keys(HOSTS)) {
      answers.push(await run(host, { ...valid, definition: base('hosts') }));
      for (const row of chosen) answers.push(await run(host, row));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  fs.writeFileSync(output, JSON.stringify(answers));
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
