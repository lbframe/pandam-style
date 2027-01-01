/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.3 (#70): the design-system packages of a project outside this
 * workspace, in a build and with an edit of each kind in development. #597:
 * each module has the version that is installed, as after a clean start.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

const DESIGN = '../.pandamstyle/design.pandamstyle.js';
const late = `import { __pandamstyle, props, recipes, themes } from '${DESIGN}';
const size = location.hash.slice(1) || 'md';
globalThis.late = [
  __pandamstyle.designSystem.registryDigest,
  props(recipes['brand.button']({ size }), themes['brand.dark']).className,
];
`;

/**
 * A server, and what the page and the other environment have. While `held.now`
 * is true, the one event of `node_modules` that arrives is the one of a font. It
 * starts Rspack without the names of the files that changed.
 */
async function serve(t, file, { two, held }) {
  const events = [];
  const open = { modules: null };
  let compilations = 0;
  let last = null;
  let onReload = () => {};
  const { watch } = fs;
  t.mock.method(fs, 'watch', (...args) => {
    const listen = args.at(-1);
    if (typeof listen !== 'function') return watch.apply(fs, args);
    args.pop();
    return watch.call(fs, ...args, (...event) => {
      const directory = `${args[0]}`;
      if (
        !held.now ||
        !directory.includes('node_modules') ||
        directory.endsWith('files')
      )
        listen(...event);
    });
  });
  const entry = { index: './src/main.js' };
  const instance = await createRsbuild({
    cwd: file(),
    rsbuildConfig: {
      mode: 'development',
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
      dev: { lazyCompilation: false, writeToDisk: true },
      environments: {
        web: { source: { entry } },
        ...(two
          ? {
              node: {
                source: { entry },
                output: { target: 'node', filename: { js: 'server.cjs' } },
              },
            }
          : {}),
      },
      plugins: [
        pandamstyle({
          definition: 'design.js',
          roots: ['src'],
          agent: false,
          onEvent({ kind }) {
            events.push(kind);
            if (kind === 'reload') onReload();
          },
        }),
        {
          name: 'compilations',
          setup: (api) =>
            api.onAfterDevCompile({
              order: 'post',
              handler({ stats }) {
                compilations += 1;
                last = stats;
              },
            }),
        },
      ],
    },
  });
  const { server, port } = await instance.startDevServer();
  let closing = null;
  const close = () => (closing ??= server.close());
  t.after(close);
  const digest = (text) =>
    createHash('sha256').update(text).digest('hex').slice(0, 12);
  // Each module of a bundle by its name.
  const modulesOf = (text) =>
    Object.fromEntries(
      text
        .match(/^"\.\/[^]*?^},$/gm)
        .map((module) => [/"([^"]+)/.exec(module)[1], digest(module)])
        .sort(),
    );
  const get = async (name) =>
    (await fetch(`http://127.0.0.1:${port}/${name}`)).text();
  const load = async () => {
    open.modules = modulesOf(await get('static/js/index.js'));
  };
  await load();
  let loading = Promise.resolve();
  onReload = () => (loading = loading.then(load));
  return {
    events,
    close,
    compilations: () => compilations,
    refused: () => last.hasErrors(),
    /** Ends when nothing was compiled or told for a moment. */
    async quiet() {
      const end = Date.now() + 30_000;
      for (let seen = -1; seen !== events.length + compilations; ) {
        assert.ok(Date.now() < end, 'the server does not come to rest');
        seen = events.length + compilations;
        await delay(700);
      }
      await loading;
    },
    async state() {
      const served = modulesOf(await get('static/js/index.js'));
      const onDisk = (name) => fs.readFileSync(file(name), 'utf8');
      const bundle =
        two &&
        fs
          .readdirSync(file('dist'), { recursive: true })
          .find((name) => name.endsWith('server.cjs'));
      return {
        served,
        page: open.modules,
        node: two && modulesOf(onDisk(`dist/${bundle}`)),
        css: digest(await get('pandamstyle/styles.css')),
        disk: ['design.pandamstyle.js', 'styles.css', 'artifacts.json'].map(
          (name) => digest(onDisk(`.pandamstyle/${name}`)),
        ),
      };
    },
  };
}

const BROKEN = ["'brand.logo'", "'brand.none'"];
const nextRecipe = (source) => {
  edit(path.join(source, 'package.json'), '1.2.0', '2.0.0');
  edit(
    path.join(source, 'index.js'),
    "isolation: 'isolate',",
    "isolation: 'isolate', paddingTop: token('spacing.md'),",
  );
};

// Without a refusal, the event of the font starts Rspack on its old modules: that
// is the defect of #597. A refused compilation drops the modules of the
// application, and the correction builds each one again. So the cases `during a
// refusal` do not show that defect. They guard that the page keeps what it has
// until the correction, and then loads the installed version once.
for (const two of [false, true])
  for (const refused of [false, true])
    test(`another version of a package ${refused ? 'during a refusal ' : ''}is in each module, ${two ? 'two environments' : 'one environment'}`, async (t) => {
      const { root, at, file } = project(t);
      const page = file('src/main.js');
      fs.writeFileSync(file('src/late.js'), late);
      edit(page, "void import('./late.js')", '');
      edit(page, 'import', "import './late.js';\nimport");
      const held = { now: false };
      const host = await serve(t, file, { two, held });
      await host.quiet();
      if (refused) {
        edit(page, ...BROKEN);
        await host.quiet();
        assert.ok(host.refused());
      }
      const before = await host.state();
      host.events.length = 0;
      held.now = true;
      install(root, 'brand', at.brand, nextRecipe);
      await host.quiet();
      if (refused) {
        assert.ok(host.refused());
        assert.deepEqual(await host.state(), before);
        edit(page, ...BROKEN.toReversed());
        await host.quiet();
      }
      assert.equal(host.events.filter((kind) => kind === 'reload').length, 1);
      const seen = await host.state();
      await host.close();
      held.now = false;
      const clean = await serve(t, file, { two, held });
      await clean.quiet();
      assert.deepEqual(seen, await clean.state());
      await clean.close();
    });

test('a refused definition without its packages is loaded for an event alone', async (t) => {
  const { root, at, file } = project(t);
  const design = file('design.js');
  const counter = path.join(root, 'loads');
  fs.writeFileSync(counter, '');
  edit(
    design,
    'export default',
    `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(counter)}, 'x');
export default`,
  );
  const whole = fs.readFileSync(design, 'utf8');
  const host = await serve(t, file, { two: false, held: {} });
  await host.quiet();
  const away = path.join(root, 'away');
  const counts = () => [fs.statSync(counter).size, host.compilations()];
  for (const change of [
    () => fs.renameSync(at.brand, away),
    () => fs.appendFileSync(path.join(at.brand, 'palette.js'), '// Edited.\n'),
  ]) {
    fs.writeFileSync(
      design,
      whole.replace(/ {2}(packages|approvedResources): .*\n/g, ''),
    );
    await host.quiet();
    assert.ok(host.refused());
    change();
    await host.quiet();
    const settled = counts();
    await delay(500);
    assert.deepEqual(counts(), settled);
    if (fs.existsSync(away)) fs.renameSync(away, at.brand);
    fs.writeFileSync(design, whole);
    await host.quiet();
    assert.ok(!host.refused());
  }
  const [loads, compilations] = counts();
  assert.ok(loads <= 12, `${loads} loads`);
  assert.ok(compilations <= 24, `${compilations} compilations`);
});
