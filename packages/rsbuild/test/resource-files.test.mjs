/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-09.2 (#67): the bundler owns the name and the place of the font and of the
 * image of the definition, and each one stays a file.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRsbuild } from '@rsbuild/core';
import { pandamstyle } from '../src/index.js';

const PNG = Buffer.concat([
  Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
  // Not valid UTF-8: the bytes are not a text on their way.
  Buffer.from([0, 255, 254, 128]),
]);
const FONT = Buffer.from('wOF2one');

test('a build has the exact files below the asset prefix', async (t) => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-rsbuild-files-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (relative) => path.join(root, relative);
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    file('node_modules'),
    'dir',
  );
  fs.mkdirSync(file('src'));
  fs.mkdirSync(file('design/files'), { recursive: true });
  fs.writeFileSync(file('package.json'), '{"type":"module"}');
  fs.writeFileSync(file('design/files/m.woff2'), FONT);
  fs.writeFileSync(file('design/files/hero.png'), PNG);
  fs.writeFileSync(
    file('design/system.js'),
    `export default { systemId: 'files@1',
  tokens: { fontFamilies: { body: { value: [['$resource', 'mono'], 'monospace'] } } },
  resources: {
    mono: { kind: 'fontFace', value: { family: 'M', faces: [{ src: [{ file: './files/m.woff2' }] }] } },
    hero: { kind: 'asset', value: { file: './files/hero.png' } },
  } };
`,
  );
  fs.writeFileSync(
    file('src/index.js'),
    `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ a: { backgroundImage: ['$resource', 'hero'], fontFamily: token('fontFamilies.body') } });
document.body.className = props(s.a).className;
`,
  );
  const instance = await createRsbuild({
    cwd: root,
    rsbuildConfig: {
      mode: 'production',
      logLevel: 'error',
      source: { entry: { index: './src/index.js' } },
      output: { assetPrefix: '/sub/app/' },
      plugins: [
        pandamstyle({
          definition: 'design/system.js',
          roots: ['src'],
          agent: false,
        }),
      ],
    },
  });
  const result = await instance.build();
  try {
    assert.equal(result.stats.hasErrors(), false);
  } finally {
    await result.close();
  }
  const urls = (css) =>
    [...css.matchAll(/url\("?([^")]+)"?\)/g)].map(([, url]) => url);
  const [sheet] = fs
    .readdirSync(file('dist/static/css'))
    .filter((name) => name.endsWith('.css'));
  const bundled = urls(
    fs.readFileSync(file(`dist/static/css/${sheet}`), 'utf8'),
  );
  assert.deepEqual(
    bundled.map((url) => {
      assert.ok(url.startsWith('/sub/app/static/'), url);
      return fs.readFileSync(file(`dist/${url.slice('/sub/app/'.length)}`));
    }),
    [FONT, PNG],
  );
  // The stylesheet of the compiler, whose URLs are relative to it.
  const own = fs.readFileSync(file('dist/pandamstyle/styles.css'), 'utf8');
  assert.deepEqual(
    urls(own).map((url) => fs.readFileSync(file(`dist/pandamstyle/${url}`))),
    [FONT, PNG],
  );
});
