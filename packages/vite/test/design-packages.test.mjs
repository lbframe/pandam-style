/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.3 (#70): a project outside this workspace that installs two
 * design-system packages from their archives, in development and in a build.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { build, createServer } from 'vite';
import { pandamstyle } from '../src/index.js';
import {
  edit,
  install,
  project as consumer,
} from '../../compiler/__tests__/pandamstyle/design-packages-consumer.mjs';

const project = (t, options) => {
  const made = consumer(t, { ...options, hosts: ['vite'] });
  const config = {
    configFile: false,
    root: made.file(),
    logLevel: 'silent',
    plugins: [
      pandamstyle({ definition: './design.js', roots: ['src'], agent: false }),
    ],
  };
  return { ...made, config };
};

test('a build holds what the pages use of the packages, once', async (t) => {
  const { root, file, config } = project(t);
  await build(config);
  const texts = {};
  for (const name of fs.readdirSync(file('dist'), { recursive: true }))
    if (fs.statSync(file('dist', name)).isFile())
      texts[name] = fs.readFileSync(file('dist', name), 'latin1');
  const named = (pattern) =>
    Object.keys(texts).filter((name) => pattern.test(name));
  assert.equal(named(/\.woff2$/).length, 1);
  // The logo, and not the image that no page uses.
  assert.equal(named(/\.svg$/).length, 1);
  assert.ok(texts[named(/\.svg$/)[0]].includes('fill="#0af"'));
  const css = texts['pandamstyle/styles.css'];
  assert.equal(css.split('@font-face').length, 2);
  // Two scripts, and each part of a page is in one of them.
  assert.ok(named(/\.js$/).length >= 2);
  for (const [name, text] of Object.entries(texts)) {
    assert.doesNotMatch(text, /sentinel/i, name);
    assert.ok(!text.includes(root), name);
    assert.ok(!text.includes('node_modules'), name);
  }
  const report = JSON.parse(
    fs.readFileSync(file('.pandamstyle/build-report.json'), 'utf8'),
  );
  assert.deepEqual(
    report.packages.map(({ prefix, name, version }) => [prefix, name, version]),
    [
      ['brand', '@acme/brand', '1.2.0'],
      ['ui', '@acme/ui', '3.0.1'],
    ],
  );
});

async function serve(t, config) {
  const server = await createServer({
    ...config,
    server: { host: '127.0.0.1', port: 0 },
  });
  t.after(() => server.close());
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const css = async () => {
    const page = await fetch(origin, { headers: { accept: 'text/html' } });
    const [, href] = (await page.text()).match(
      /href="([^"]*__pandamstyle\.css[^"]*)"/,
    );
    return (await fetch(new URL(href.replaceAll('&amp;', '&'), origin))).text();
  };
  const until = async (text) => {
    for (const end = Date.now() + 15000; ; await delay(50)) {
      if ((await css()).includes(text)) return;
      assert.ok(Date.now() < end, `timed out waiting for ${text}`);
    }
  };
  const reloads = [];
  const { hot } = server.environments.client;
  const send = hot.send.bind(hot);
  hot.send = (...message) => {
    if (message[0]?.type === 'full-reload') reloads.push(message[0]);
    return send(...message);
  };
  return { css, until, reloads };
}

test('a server follows the edits of a linked package', async (t) => {
  const { at, file, config } = project(t, { linked: true });
  const { css, until } = await serve(t, config);
  await until('#0055ff');
  // A module that only the package imports.
  edit(path.join(at.brand, 'palette.js'), '#0055ff', '#0066ff');
  await until('#0066ff');
  edit(path.join(at.brand, 'index.js'), "'4px'", "'5px'");
  await until('5px');
  // A refused edit, then one that does not parse: the page keeps the last one.
  edit(path.join(at.ui, 'index.js'), "'#ffffff'", '{}');
  await delay(400);
  assert.ok((await css()).includes('#0066ff'));
  edit(path.join(at.ui, 'index.js'), '{}', "'#fffff1' }}}");
  await delay(400);
  assert.ok((await css()).includes('#0066ff'));
  edit(path.join(at.ui, 'index.js'), "'#fffff1' }}}", "'#fffff2'");
  await until('#fffff2');
  // The definition and a package together.
  edit(path.join(at.brand, 'palette.js'), '#0066ff', '#0077ff');
  edit(file('design.js'), "'consumer'", "'consumer2'");
  await until('#0077ff');
});

test('a server follows another installed version', async (t) => {
  const { root, at, file, config } = project(t);
  const { until } = await serve(t, config);
  await until('#0055ff');
  install(root, 'brand', at.brand, (source) => {
    edit(path.join(source, 'package.json'), '1.2.0', '2.0.0');
    edit(path.join(source, 'palette.js'), '#0055ff', '#0088ff');
  });
  await until('#0088ff');
  const report = JSON.parse(
    fs.readFileSync(file('.pandamstyle/build-report.json'), 'utf8'),
  );
  assert.equal(report.packages[0].version, '2.0.0');
});

test('a page loads again for a change of a package, and not for its times alone', async (t) => {
  const { at, file, config } = project(t, { linked: true });
  const { until, reloads } = await serve(t, config);
  await until('#0055ff');
  await delay(400);
  // The first page of a server that starts just after an installation (#587).
  assert.deepEqual(reloads, []);
  const now = new Date();
  for (const name of ['index.js', 'palette.js', 'package.json'])
    fs.utimesSync(path.join(at.brand, name), now, now);
  await delay(600);
  assert.deepEqual(reloads, []);
  // The definition is the same, and the report names another version.
  edit(path.join(at.brand, 'package.json'), '1.2.0', '1.3.0');
  const version = () =>
    JSON.parse(fs.readFileSync(file('.pandamstyle/build-report.json'), 'utf8'))
      .packages[0].version;
  for (const end = Date.now() + 15000; version() !== '1.3.0'; await delay(50))
    assert.ok(Date.now() < end, 'timed out waiting for the version');
  edit(path.join(at.brand, 'palette.js'), '#0055ff', '#0066ff');
  await until('#0066ff');
  assert.ok(reloads.length >= 2);
});
