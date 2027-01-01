/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-13.1: a second save starts a round before the first one is published. The
 * bundler keeps the modules that the first round compiled, so the second one
 * never asks for them again. With a web and a node compiler, as for a page that
 * the server renders.
 *
 * #563: a compiler that ended on an older revision than the other one starts
 * again by itself, once.
 *
 * #627: a compilation that a newer one replaces prints no error, and no plugin
 * gets it.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createRsbuild } from '@rsbuild/core';

import { pandamstyle } from '../src/index.js';

const page = (
  gap,
  extra,
) => `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
${extra ? "import './extra.js';" : ''}
const s = create({ a: { padding: token('spacing.${gap}') } });
export const page = props(s.a);
`;

const design = (
  first,
) => `export default { systemId: 'rounds@1', tokens: { spacing: {
  first: { value: '${first}' }, second: { value: '24px' }, extra: { value: '71px' },
} } };
`;

/**
 * A development server with a web and a node compiler, or a build that watches.
 * `isDeaf`: the watcher of the bundler reports no source, so only the test tells
 * a compiler of a change.
 */
async function start(t, { isDeaf = false, isBuild = false, wrap } = {}) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-rsbuild-rounds-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  write('package.json', '{"type":"module"}');
  write('design.js', design('16px'));
  const extra = `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ b: { margin: token('spacing.extra') } });
export const extra = props(s.b);
`;
  write('src/extra.js', extra);
  write('src/page.js', page('first', true));
  // The plugin watches the sources itself, beside the bundler. The test holds
  // these notices back, to give them in the middle of a round. `onWebModules`
  // is called when the web compiler has its modules and has not written them.
  const gate = { notices: isDeaf ? [] : null, onWebModules: null };
  const { watch } = fs;
  t.mock.method(fs, 'watch', (directory, listener) => {
    // The bundler gives no listener here.
    const isHeld =
      directory === path.join(root, 'src') || (isDeaf && directory === root);
    if (!isHeld || listener === undefined) return watch(directory, listener);
    return watch(directory, (event, file) => {
      if (gate.notices === null) listener(event, file);
      else gate.notices.push({ file, give: () => listener(event, file) });
    });
  });
  const events = [];
  const compilers = {};
  const compilations = { web: 0, node: 0 };
  // What each plugin gets, and what Rsbuild prints.
  const ended = [];
  const printed = [];
  const adapter = pandamstyle({
    definition: 'design.js',
    roots: ['src'],
    agent: false,
    onEvent: (event) => events.push(event),
  });
  const { setup } = adapter;
  const instance = await createRsbuild({
    cwd: root,
    rsbuildConfig: {
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
      dev: { lazyCompilation: false },
      ...(isDeaf
        ? {
            tools: {
              rspack: {
                watchOptions: { ignored: ['**/src/**', '**/design.js'] },
              },
            },
          }
        : {}),
      environments: {
        web: { source: { entry: { index: './src/page.js' } } },
        node: {
          source: { entry: { index: './src/page.js' } },
          output: { target: 'node', distPath: { root: 'dist/server' } },
        },
      },
      plugins: [
        {
          name: 'hold-the-web-compiler',
          setup(api) {
            api.onAfterCreateCompiler(({ compiler }) => {
              for (const item of compiler.compilers) {
                compilers[item.name] = item;
                item.hooks.thisCompilation.tap('count', () => {
                  compilations[item.name] += 1;
                });
              }
            });
            api.onAfterEnvironmentCompile(({ environment, stats }) => {
              const css = stats.compilation.getAsset('pandamstyle/styles.css');
              ended.push({
                name: environment.name,
                isGood: !stats.hasErrors(),
                css: css?.source.source().toString() ?? null,
              });
            });
            api.processAssets(
              { stage: 'additional', environments: ['web'] },
              async () => {
                const act = gate.onWebModules;
                gate.onWebModules = null;
                await act?.();
              },
            );
          },
        },
        { ...adapter, setup: (api) => setup({ ...api, ...wrap?.(api) }) },
      ],
    },
  });
  instance.logger.error = (error) => printed.push(String(error));
  // A watch build takes a file of the last two seconds for an edit.
  if (isBuild) await delay(2100);
  const host = isBuild
    ? await instance.build({ watch: true })
    : (await instance.startDevServer()).server;
  t.after(() => host.close());
  const css = () =>
    fs.readFileSync(path.join(root, '.pandamstyle/styles.css'), 'utf8');
  const settled = () => events.some(({ kind }) => kind === 'settled');
  const until = async (seen, label) => {
    for (const end = Date.now() + 8000; !seen(); await delay(30))
      assert.ok(
        Date.now() < end,
        `${label}: ${JSON.stringify(events.slice(-4).map(({ kind, reason, message }) => [kind, reason, message]))}`,
      );
  };
  await until(settled, 'the first page');
  return {
    root,
    write,
    gate,
    events,
    compilers,
    compilations,
    ended,
    printed,
    css,
    until,
  };
}

test('a round publishes the modules that a superseded round compiled', async (t) => {
  const { root, write, gate, events, printed, css, until } = await start(t);
  // One change of the project, as a checkout makes it. The notices come when the
  // node compiler is done and the web one is not. A new file that no page takes
  // starts a second round, and no module is compiled again, because none differs.
  gate.onWebModules = async () => {
    // The bundler can see the new file before the notices are given.
    const before = events.length;
    write('src/other.js', 'export const other = 1;\n');
    await until(
      () => gate.notices.some(({ file }) => file === 'other.js'),
      'the notice of the new file',
    );
    for (const { give } of gate.notices) give();
    gate.notices = null;
    await until(
      () => events.slice(before).some(({ kind }) => kind === 'revision'),
      'the second round',
    );
  };
  gate.notices = [];
  write('src/page.js', page('second', false));
  fs.rmSync(path.join(root, 'src/extra.js'));
  await until(
    () => css().includes('24px') && !css().includes('71px'),
    'the edited page',
  );
  assert.equal(gate.onWebModules, null);
  // Both compilers were told of the second round, one of them while it ran.
  assert.deepEqual(printed, []);
});

/**
 * What the watcher of the bundler does when it reports a change to one compiler
 * and not to the other one, or the same change to one of them again.
 */
const report = (h, name, { changed = [], removed = [] }) => {
  const { inputFileSystem, watching } = h.compilers[name];
  const files = (list) => new Set(list.map((file) => path.join(h.root, file)));
  inputFileSystem.purge();
  watching.invalidateWithChangesAndRemovals(files(changed), files(removed));
};

/** Which environments have compiled the page since `from`. */
const compiledPage = (h, from) =>
  of(h, 'transform', from)
    .filter(({ file }) => file === 'src/page.js')
    .map(({ environment }) => environment)
    .sort();

const of = (h, kind, from = 0) =>
  h.events.slice(from).filter((event) => event.kind === kind);

for (const told of ['web', 'node']) {
  test(`a change that only the ${told} compiler is told of is published`, async (t) => {
    const h = await start(t, { isDeaf: true });
    const from = h.events.length;
    const before = { ...h.compilations };
    h.write('src/page.js', page('second', true));
    report(h, told, { changed: ['src/page.js'] });
    await h.until(
      () => of(h, 'settled', from).length > 0,
      'the page of both compilers',
    );
    assert.match(h.css(), /24px/);
    // The revision of the change, which was refused while one compiler was late.
    assert.deepEqual(
      of(h, 'rejected', from).map(({ reason }) => reason),
      ['mixed-host-revisions'],
    );
    assert.equal(of(h, 'revision', from).length, 1);
    assert.deepEqual(compiledPage(h, from), ['node', 'web']);
    assert.deepEqual(h.compilations, {
      web: before.web + 1,
      node: before.node + 1,
    });
  });

  test(`a definition that only the ${told} compiler is told of is published`, async (t) => {
    const h = await start(t, { isDeaf: true });
    const from = h.events.length;
    h.write('design.js', design('18px'));
    report(h, told, { changed: ['design.js'] });
    await h.until(() => h.css().includes('18px'), 'the new design system');
    // The class of the page follows the value of the token.
    assert.deepEqual(compiledPage(h, from), ['node', 'web']);
  });

  test(`a deletion that the ${told} compiler is told of again is published`, async (t) => {
    const h = await start(t, { isDeaf: true });
    h.write('src/page.js', page('second', false));
    fs.rmSync(path.join(h.root, 'src/extra.js'));
    const change = { changed: ['src/page.js'], removed: ['src/extra.js'] };
    report(h, 'web', change);
    report(h, 'node', change);
    await h.until(
      () => h.css().includes('24px') && !h.css().includes('71px'),
      'the edited page',
    );
    const from = h.events.length;
    const before = { ...h.compilations };
    report(h, told, change);
    await h.until(
      () => of(h, 'settled', from).length > 0,
      'the page of the told compiler',
    );
    // The report is no change, so the other compiler is not late.
    assert.equal(of(h, 'revision', from).length, 0);
    assert.equal(of(h, 'rejected', from).length, 0);
    assert.deepEqual(h.compilations, { ...before, [told]: before[told] + 1 });
  });
}

for (const isBuild of [false, true]) {
  const host = isBuild ? 'a watch build' : 'a server';

  // The web compiler has its modules when the node one alone is told of another
  // edit, which opens the next revision.
  const replaceWeb = async (h, text) => {
    h.gate.onWebModules = async () => {
      const before = h.events.length;
      h.write('src/page.js', text);
      report(h, 'node', { changed: ['src/page.js'] });
      await h.until(
        () => of(h, 'revision', before).length > 0,
        'the next revision',
      );
    };
    h.write('design.js', design('18px'));
    report(h, 'web', { changed: ['design.js'] });
  };

  test(`${host} prints no error for a compilation that a newer one replaces`, async (t) => {
    const h = await start(t, { isDeaf: true, isBuild });
    const from = h.events.length;
    h.ended.length = 0;
    await replaceWeb(h, page('second', true));
    await h.until(
      () => of(h, 'settled', from).length > 0,
      'the page of both edits',
    );
    assert.equal(h.gate.onWebModules, null);
    assert.match(h.css(), /24px/);
    // More than the time after which a late compiler is started.
    await delay(300);
    assert.deepEqual(h.printed, []);
    // No plugin has the one that was replaced, as a good one or as a refused one.
    assert.deepEqual(h.ended.map(({ name, isGood }) => [name, isGood]).sort(), [
      ['node', true],
      ['web', true],
    ]);
    for (const { css } of h.ended) assert.match(css, /24px/);
    assert.equal(of(h, 'settled', from).length, 1);
  });

  test(`${host} prints the error that stays in the compilation that replaces one`, async (t) => {
    const h = await start(t, { isDeaf: true, isBuild });
    h.ended.length = 0;
    await replaceWeb(h, page('absent', true));
    await h.until(
      () => h.printed.some((text) => text.includes('PMS_UNKNOWN_TOKEN')),
      'the error',
    );
    await delay(300);
    assert.equal(h.gate.onWebModules, null);
    assert.ok(h.ended.every(({ isGood }) => !isGood));
    assert.ok(h.printed.every((text) => !text.includes('superseded')));
    assert.match(h.css(), /16px/);
  });
}

test('an error that one compiler is told of ends as this error', async (t) => {
  const h = await start(t, { isDeaf: true });
  const from = h.events.length;
  const before = { ...h.compilations };
  h.write('src/page.js', page('absent', true));
  report(h, 'web', { changed: ['src/page.js'] });
  const refused = () =>
    of(h, 'rejected', from).filter(
      ({ reason }) => reason === 'rspack-compilation',
    );
  await h.until(() => refused().length > 0, 'the error');
  // More than the time after which a late compiler is started.
  await delay(500);
  assert.equal(refused().length, 1);
  assert.equal(refused()[0].diagnostics.ok, false);
  assert.deepEqual(h.compilations, {
    web: before.web + 1,
    node: before.node + 1,
  });
  assert.match(h.css(), /16px/);
  h.write('src/page.js', page('second', true));
  report(h, 'web', { changed: ['src/page.js'] });
  await h.until(() => h.css().includes('24px'), 'the correction');
});

test('revisions that stay mixed do not start the compilers for ever', async (t) => {
  let first = null;
  const h = await start(t, {
    isDeaf: true,
    // Each compilation ends with the node result of the first one.
    wrap: (api) => ({
      onAfterDevCompile: ({ order, handler }) =>
        api.onAfterDevCompile({
          order,
          handler: (result) => {
            const { stats } = result.stats;
            if (first === null) {
              first = stats[1];
              return handler(result);
            }
            return handler({ ...result, stats: { stats: [stats[0], first] } });
          },
        }),
    }),
  });
  const from = h.events.length;
  const before = { ...h.compilations };
  h.write('src/page.js', page('second', true));
  report(h, 'web', { changed: ['src/page.js'] });
  await h.until(
    () => of(h, 'rejected', from).length === 2,
    'the refusal of the second compilation',
  );
  await delay(500);
  assert.deepEqual(h.compilations, {
    web: before.web + 1,
    node: before.node + 1,
  });
  assert.equal(of(h, 'settled', from).length, 0);
  assert.match(h.css(), /16px/);
});
