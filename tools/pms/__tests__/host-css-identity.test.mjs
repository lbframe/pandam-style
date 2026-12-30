/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.2: which canonical identity the final stylesheet of a host keeps, and
 * where its source map leads. Next needs an installation, so
 * `qualify-next.mjs` has its part. The table is in
 * `docs/architecture/incremental-identity.md`.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { createRsbuild } from '@rsbuild/core';
import { build } from 'vite';
import { pandamstyle as rsbuildPlugin } from '../../../packages/rsbuild/src/index.js';
import { pandamstyle as vitePlugin } from '../../../packages/vite/src/index.js';
import { hostCssIdentity } from '../host-css-identity.mjs';

const PAGE = `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({
  a: {
    color: token('colors.ink'),
    userSelect: 'none',
  },
});
document.body.className = props(s.a).className;
`;

const OPTIONS = { definition: 'design.js', roots: ['src'], agent: false };
const HOSTS = {
  vite: (root) =>
    build({
      configFile: false,
      root,
      logLevel: 'silent',
      build: { sourcemap: true },
      plugins: [vitePlugin(OPTIONS)],
    }),
  async rsbuild(root) {
    const instance = await createRsbuild({
      cwd: root,
      rsbuildConfig: {
        mode: 'production',
        logLevel: 'error',
        source: { entry: { index: './src/index.js' } },
        output: { minify: true, sourceMap: { css: true, js: false } },
        plugins: [rsbuildPlugin(OPTIONS)],
      },
    });
    await (await instance.build()).close();
  },
};

function project(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-host-css-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    'package.json': '{"type":"module"}',
    'design.js':
      "export default { systemId: 'host@1', tokens: { colors: { ink: { value: '#123456' } } } };\n",
    'src/index.js': PAGE,
    'index.html':
      '<html><head></head><body><script type="module" src="/src/index.js"></script></body></html>',
  };
  fs.mkdirSync(path.join(root, 'src'));
  for (const [name, text] of Object.entries(files))
    fs.writeFileSync(path.join(root, name), text);
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  return root;
}

for (const [host, keeps] of [
  ['vite', 'digest'],
  ['rsbuild', 'header'],
])
  test(`${host}: the final stylesheet keeps the ${keeps}, and its map the place`, async (t) => {
    const root = project(t);
    await HOSTS[host](root);
    const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
    const [, href] = read('dist/index.html').match(/href="\/([^"]+\.css)"/);
    const content = read(`dist/${href}`);
    const canonical = read('.pandamstyle/styles.css');
    const identity = hostCssIdentity({
      host,
      mode: 'production',
      canonical,
      assets: [{ file: href, content }],
    });
    assert.equal(identity.keeps, keeps);

    // From the final file alone to the canonical one.
    const { registryDigest, artifacts } = JSON.parse(
      read('.pandamstyle/artifacts.json'),
    );
    const digest = createHash('sha256').update(content).digest('hex');
    if (keeps === 'digest') assert.equal(digest, artifacts.css.sha256);
    else {
      const [, header] = content.match(
        /^\/\* pandamstyle-design-system (\{.*\}) \*\/$/m,
      );
      assert.equal(JSON.parse(header).registryDigest, registryDigest);
      // This host also writes the canonical file beside its own.
      assert.equal(read('dist/pandamstyle/styles.css'), canonical);
    }

    // The rule that the target transformation wrote leads to its `create()`.
    const lines = content.split('\n');
    const line = lines.findIndex((text) =>
      text.includes('-webkit-user-select:none;user-select:none'),
    );
    const { source, ...place } = originalPositionFor(
      new TraceMap(read(`dist/${href}.map`)),
      { line: line + 1, column: lines[line].indexOf('.') },
    );
    assert.ok(source.endsWith('src/index.js'), source);
    const authored = PAGE.split('\n')[place.line - 1];
    assert.ok(authored.slice(place.column).startsWith('create({'), authored);
  });

test('a stylesheet without the first line keeps its rules', () => {
  const canonical =
    '/* pandamstyle-design-system {} */\n.x{color:red}\n.y{color:blue}';
  const keeps = (content) =>
    hostCssIdentity({
      host: 'none',
      mode: 'test',
      canonical,
      assets: [{ file: 'a.css', content }],
    }).keeps;
  assert.equal(keeps('.x{color:red}.y{color:blue}'), 'rules');
  assert.equal(keeps('.x{color:red}'), null);
});
