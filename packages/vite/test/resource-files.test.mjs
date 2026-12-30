/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-09.2 (#67): a font and an image of the definition reach the page, below the
 * base of the application, in development and in a build.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { pandamstyle } from '../src/index.js';

const png = (text) =>
  Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    Buffer.from(text),
  ]);
const FONT = Buffer.from('wOF2one');
const BASE = '/sub/app/';
const quiet = { logLevel: 'silent' };

function project(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-files-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (relative) => path.join(root, relative);
  const write = (relative, text) => fs.writeFileSync(file(relative), text);
  fs.mkdirSync(file('src'));
  fs.mkdirSync(file('design/files'), { recursive: true });
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    file('node_modules'),
    'dir',
  );
  write('package.json', '{"type":"module"}');
  write(
    'design/system.js',
    `export default { systemId: 'files@1',
  tokens: { fontFamilies: { body: { value: [['$resource', 'mono'], 'monospace'] } } },
  resources: {
    mono: { kind: 'fontFace', value: { family: 'M', faces: [{ src: [{ file: './files/m.woff2' }] }] } },
    hero: { kind: 'asset', value: { file: './files/hero.png' } },
  } };
`,
  );
  write('design/files/m.woff2', FONT);
  write('design/files/hero.png', png('one'));
  write(
    'src/a.js',
    `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ a: { backgroundImage: ['$resource', 'hero'], fontFamily: token('fontFamilies.body') } });
document.body.className = props(s.a).className;
`,
  );
  write(
    'index.html',
    '<html><head></head><body><script type="module" src="/src/a.js"></script></body></html>',
  );
  const config = {
    configFile: false,
    root,
    base: BASE,
    ...quiet,
    plugins: [
      pandamstyle({
        definition: './design/system.js',
        roots: ['src'],
        agent: false,
      }),
    ],
  };
  const urls = (css) =>
    [...css.matchAll(/url\("([^"]+)"\)/g)].map(([, url]) => url);
  return { root, file, write, config, urls };
}

test('a development server serves the files of each revision', async (t) => {
  const { file, write, config, urls } = project(t);
  const server = await createServer({
    ...config,
    server: { host: '127.0.0.1', port: 0 },
  });
  t.after(() => server.close());
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const load = async () => {
    const page = await fetch(origin + BASE, {
      headers: { accept: 'text/html' },
    });
    const [, href] = (await page.text()).match(
      /href="([^"]*__pandamstyle\.css[^"]*)"/,
    );
    const sheet = new URL(href.replaceAll('&amp;', '&'), origin + BASE);
    const response = await fetch(sheet);
    assert.match(response.headers.get('content-type'), /^text\/css/);
    const files = {};
    for (const url of urls(await response.text())) {
      const target = new URL(url, sheet);
      assert.ok(target.pathname.startsWith(`${BASE}assets/`), target.pathname);
      const got = await fetch(target);
      assert.equal(got.status, 200);
      files[got.headers.get('content-type')] = Buffer.from(
        await got.arrayBuffer(),
      );
    }
    return files;
  };
  assert.deepEqual(await load(), {
    'font/woff2': FONT,
    'image/png': png('one'),
  });
  const until = async (text) => {
    for (const end = Date.now() + 8000; ; await delay(50)) {
      if ((await load())['image/png']?.equals(png(text))) return;
      assert.ok(Date.now() < end, `timed out waiting for ${text}`);
    }
  };
  const published = () => fs.readdirSync(file('.pandamstyle/assets')).length;
  write('design/files/hero.png', png('two'));
  await until('two');
  assert.equal(published(), 2);
  // A removed file refuses the revision: the page keeps the last one.
  fs.rmSync(file('design/files/hero.png'));
  await delay(500);
  await until('two');
  write('design/files/hero.png', png('three'));
  await until('three');
  assert.equal(published(), 2);
  // A file is read, never written.
  const [name] = fs.readdirSync(file('.pandamstyle/assets'));
  for (const [method, isServed] of [
    ['HEAD', true],
    ['POST', false],
    ['DELETE', false],
  ]) {
    const answer = await fetch(`${origin}${BASE}assets/${name}`, { method });
    assert.equal(answer.status === 200, isServed, method);
    await answer.arrayBuffer();
  }
  // Only the names of a revision are served.
  const other = await fetch(`${origin}${BASE}assets/hero.png`);
  assert.doesNotMatch(other.headers.get('content-type') ?? '', /image/);
});

test('a build emits the files beside its stylesheet', async (t) => {
  const { file, config, urls } = project(t);
  await build(config);
  const directory = file('dist/pandamstyle');
  const css = fs.readFileSync(path.join(directory, 'styles.css'), 'utf8');
  const files = urls(css).map((url) =>
    fs.readFileSync(path.join(directory, url)),
  );
  assert.deepEqual(files, [FONT, png('one')]);
  assert.match(
    fs.readFileSync(file('dist/index.html'), 'utf8'),
    /href="\/sub\/app\/pandamstyle\/styles\.css"/,
  );
});
