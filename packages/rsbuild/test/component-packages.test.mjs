/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #580: the two projects of docs/reference/component-packages.md with Rsbuild, and
 * the package installed from an archive, and linked in a repository with workspaces.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createRsbuild } from '@rsbuild/core';
import { pandamstyle } from '../src/index.js';
import {
  assertApart,
  assertRendered,
  buildPackage,
  edit,
  namesOf,
  repositoryOf,
} from '../../compiler/__tests__/pandamstyle/component-packages-consumer.mjs';

const KINDS = [
  { own: false, linked: false },
  { own: false, linked: true },
  { own: true, linked: false },
  { own: true, linked: true },
];
const named = ({ own, linked }) =>
  `${linked ? 'linked' : 'installed'}, in a project ${own ? 'with' : 'without'} PandamStyle`;

const open = ({ site }, own, { mode = 'production', ...more } = {}) =>
  createRsbuild({
    cwd: site(),
    rsbuildConfig: {
      mode,
      logLevel: 'silent',
      source: { entry: { index: './src/main.jsx' } },
      server: { port: 0, host: '127.0.0.1' },
      dev: { lazyCompilation: false },
      tools: {
        swc: { jsc: { transform: { react: { runtime: 'automatic' } } } },
      },
      plugins: own
        ? [
            pandamstyle({
              definition: './design.js',
              roots: ['./src'],
              agent: false,
              ...more.options,
            }),
          ]
        : [],
      ...more.config,
    },
  });

async function build(instance) {
  const result = await instance.build();
  try {
    assert.equal(
      result.stats.hasErrors(),
      false,
      JSON.stringify(result.stats.toJson({ all: false, errors: true })).slice(
        0,
        2000,
      ),
    );
  } finally {
    await result.close();
  }
}
const libraryCss = ({ installed }) =>
  fs.readFileSync(path.join(installed, 'dist/pandamstyle/styles.css'), 'utf8');

for (const kind of KINDS)
  test(`a build and a rendered page, ${named(kind)}`, async (t) => {
    const made = repositoryOf(t, { ...kind, hosts: ['@rsbuild'] });
    const { site } = made;
    await build(await open(made, kind.own));
    const css = fs
      .readdirSync(site('dist'), { recursive: true })
      .filter((name) => name.endsWith('.css'))
      .map((name) => fs.readFileSync(site('dist', name), 'utf8'))
      .join('\n');
    const library = libraryCss(made);
    await build(
      await open(made, kind.own, {
        config: {
          source: { entry: { index: './src/server.jsx' } },
          output: { target: 'node', distPath: { root: 'server' } },
        },
      }),
    );
    const { render } = await import(pathToFileURL(site('server/index.js')));
    const own = kind.own
      ? fs.readFileSync(site('.pandamstyle/styles.css'), 'utf8')
      : null;
    if (own != null) assertApart(library, own);
    assertRendered(render, library, own);
    const published = namesOf(css);
    for (const sheet of [library, own ?? ''])
      for (const name of namesOf(sheet)) assert.ok(published.has(name), name);
  });

test('a server follows the source of a linked package after its build', async (t) => {
  const made = repositoryOf(t, {
    own: true,
    linked: true,
    hosts: ['@rsbuild'],
  });
  const { ui } = made;
  const instance = await open(made, true, { mode: 'development' });
  const { server, urls } = await instance.startDevServer();
  t.after(() => server.close());
  const served = async () => {
    const page = await (await fetch(urls[0])).text();
    const files = [...page.matchAll(/(?:src|href)="(\/static[^"]+)"/g)];
    const texts = await Promise.all(
      files.map(async ([, url]) => (await fetch(new URL(url, urls[0]))).text()),
    );
    return texts.join('\n');
  };
  // The color is in the stylesheet of the package and in the one of the project.
  const until = async (text, color) => {
    for (const end = Date.now() + 20000; ; await delay(100)) {
      const all = await served().catch(() => '');
      if (all.includes(text) && all.split(color).length >= 3) return;
      assert.ok(Date.now() < end, `timed out waiting for ${text} ${color}`);
    }
  };
  let [text, color] = ['More', '#172033'];
  await until(text, color);
  for (const [nextText, nextColor] of [
    ['First', '#173344'],
    ['Second', '#174455'],
  ]) {
    edit(ui('src/Details.tsx'), `>${text}<`, `>${nextText}<`);
    edit(ui('design/values.js'), color, nextColor);
    buildPackage(ui());
    [text, color] = [nextText, nextColor];
    await until(text, color);
  }
});

test('a system that Rsbuild builds for other projects takes its prefix from its options', async (t) => {
  const made = repositoryOf(t, {
    own: true,
    linked: false,
    hosts: ['@rsbuild'],
  });
  const css = async (options) => {
    await build(await open(made, true, { options }));
    return fs.readFileSync(made.site('.pandamstyle/styles.css'), 'utf8');
  };
  const plain = await css({});
  const named = await css({ engineOptions: { classNamePrefix: 'acme' } });
  for (const name of namesOf(named)) assert.match(name, /^acme/);
  assertApart(named, plain);
});

test('a stylesheet that the definition does not name is refused', async (t) => {
  const made = repositoryOf(t, {
    own: true,
    linked: false,
    hosts: ['@rsbuild'],
  });
  const { site } = made;
  const refusal = async () => {
    let errors = [];
    const instance = await open(made, true);
    instance.onAfterEnvironmentCompile(({ stats }) => {
      ({ errors } = stats.toJson({ all: false, errors: true }));
    });
    await assert.rejects(instance.build(), /Rspack build failed/);
    return errors.map(({ message }) => message).join('\n');
  };
  const approved = "  approvedStylesheets: ['@acme/ui/styles.css'],\n";
  edit(site('design.js'), approved, '');
  assert.match(await refusal(), /approvedStylesheets/);
  // The definition names a file that the package does not have.
  edit(site('design.js'), '};', `${approved.replace('styles', 'absent')}};`);
  edit(site('src/App.jsx'), '@acme/ui/styles.css', '@acme/ui/absent.css');
  assert.match(await refusal(), /absent\.css/);
});
