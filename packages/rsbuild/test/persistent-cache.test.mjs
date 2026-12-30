/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-13.1, issue 552: a page that Rspack keeps on the disk never reaches the
 * plugin again. Its classes would be those of an earlier design system, so the
 * option is refused before anything is compiled, served or written.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRsbuild } from '@rsbuild/core';

import { pandamstyle } from '../src/index.js';

const OPTIONS = {
  'performance.buildCache': { performance: { buildCache: true } },
  'the cache of Rspack': {
    tools: { rspack: { cache: { type: 'persistent' } } },
  },
  'the new cache of Rspack': {
    tools: {
      rspack: {
        cache: { type: 'filesystem' },
        experiments: { newCache: true },
      },
    },
  },
};

async function project(t, config) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-rsbuild-cache-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(
    path.join(root, 'design.js'),
    "export default { systemId: 'cache@1', tokens: { spacing: { one: { value: '16px' } } } };\n",
  );
  fs.writeFileSync(
    path.join(root, 'src/page.js'),
    `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ a: { padding: token('spacing.one') } });
export const page = props(s.a);
`,
  );
  const instance = await createRsbuild({
    cwd: root,
    rsbuildConfig: {
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
      source: { entry: { index: './src/page.js' } },
      ...config,
      plugins: [
        pandamstyle({ definition: 'design.js', roots: ['src'], agent: false }),
      ],
    },
  });
  return { root, instance };
}

const refusal = (error) => {
  const [diagnostic] = error.diagnostics ?? [];
  assert.equal(diagnostic?.code, 'PMS_UNSUPPORTED_FEATURE', error.message);
  assert.equal(diagnostic.context.option, 'performance.buildCache');
  assert.match(diagnostic.message, /performance\.buildCache/);
  assert.match(diagnostic.message, /cache/);
  return true;
};

for (const [name, config] of Object.entries(OPTIONS)) {
  test(`a build refuses ${name}`, async (t) => {
    const { root, instance } = await project(t, config);
    await assert.rejects(instance.build(), refusal);
    assert.equal(fs.existsSync(path.join(root, 'dist')), false);
  });

  test(`a development server refuses ${name}`, async (t) => {
    const { instance } = await project(t, config);
    await assert.rejects(async () => {
      const { server } = await instance.startDevServer();
      await server.close();
    }, refusal);
  });
}

for (const [name, config] of Object.entries({
  'no cache of Rsbuild': { performance: { buildCache: false } },
  'the cache in memory': { tools: { rspack: { cache: { type: 'memory' } } } },
  'no cache at all': { tools: { rspack: { cache: false } } },
}))
  test(`${name} stays allowed`, async (t) => {
    const { root, instance } = await project(t, config);
    await (await instance.build()).close();
    assert.match(
      fs.readFileSync(path.join(root, '.pandamstyle/styles.css'), 'utf8'),
      /16px/,
    );
  });
