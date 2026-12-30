/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.3 (#70): the design-system packages of a project outside this
 * workspace, in a build and with an edit of each kind in development.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createRsbuild } from '@rsbuild/core';
import { pandamstyle } from '../src/index.js';
import {
  edit,
  install,
  project,
} from '../../compiler/__tests__/pandamstyle/design-packages-consumer.mjs';

const open = (file, mode) =>
  createRsbuild({
    cwd: file(),
    rsbuildConfig: {
      mode,
      logLevel: 'silent',
      source: { entry: { index: './src/main.js' } },
      server: { port: 0, host: '127.0.0.1' },
      dev: { lazyCompilation: false },
      plugins: [
        pandamstyle({ definition: 'design.js', roots: ['src'], agent: false }),
      ],
    },
  });

test('a build holds what the pages use of the packages, once', async (t) => {
  const { root, file } = project(t);
  const instance = await open(file, 'production');
  const result = await instance.build();
  try {
    assert.equal(result.stats.hasErrors(), false);
  } finally {
    await result.close();
  }
  const names = fs
    .readdirSync(file('dist'), { recursive: true })
    .filter((name) => name.startsWith('static/'));
  assert.equal(names.filter((name) => name.endsWith('.woff2')).length, 1);
  assert.equal(names.filter((name) => name.endsWith('.svg')).length, 1);
  for (const name of names)
    if (fs.statSync(file('dist', name)).isFile()) {
      const text = fs.readFileSync(file('dist', name), 'latin1');
      assert.doesNotMatch(text, /sentinel/i, name);
      assert.ok(!text.includes(root), name);
    }
});

for (const linked of [true, false])
  test(`a server follows ${linked ? 'the edits of a linked package' : 'another installed version'}`, async (t) => {
    const { root, at, file } = project(t, { linked });
    const instance = await open(file, 'development');
    const { server } = await instance.startDevServer();
    t.after(() => server.close());
    const until = async (text) => {
      for (const end = Date.now() + 20000; ; await delay(50)) {
        const sheet = file('.pandamstyle/styles.css');
        if (
          fs.existsSync(sheet) &&
          fs.readFileSync(sheet, 'utf8').includes(text)
        )
          return;
        assert.ok(Date.now() < end, `timed out waiting for ${text}`);
      }
    };
    await until('#0055ff');
    if (!linked) {
      install(root, 'brand', at.brand, (source) => {
        edit(path.join(source, 'package.json'), '1.2.0', '2.0.0');
        edit(path.join(source, 'palette.js'), '#0055ff', '#0088ff');
      });
      await until('#0088ff');
      return;
    }
    edit(path.join(at.brand, 'palette.js'), '#0055ff', '#0066ff');
    await until('#0066ff');
    edit(path.join(at.ui, 'index.js'), "'#ffffff'", '{}');
    await delay(400);
    edit(path.join(at.ui, 'index.js'), '{}', "'#fffff2'");
    await until('#fffff2');
  });
