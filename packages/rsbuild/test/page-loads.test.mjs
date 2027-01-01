/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #604: one save loads the page once, and with a server no page keeps an old
 * document. Three parts can ask for a load: the client of Rsbuild, for each
 * compilation, the plugin, and a compilation that the plugin starts. The page
 * here runs the scripts that the server gives, so the client of Rsbuild is the
 * real one. Only the test tells the bundler of a change, because its watcher can
 * report one save twice.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRsbuild } from '@rsbuild/core';

import { pandamstyle } from '../src/index.js';

const source = (
  text,
  gap = 'gap',
) => `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ a: { padding: token('spacing.${gap}') } });
export const page = ${JSON.stringify(text)} + ' ' + props(s.a).className;
`;
const design = (gap) =>
  `export default { systemId: 'loads@1', tokens: { spacing: { gap: { value: '${gap}' } } } };\n`;
// More than the time after which the plugin starts a compiler, then sends a load.
const QUIET = 400;

/** A page of the server, with the client of Rsbuild and no more of a browser. */
function openPage(origin) {
  const page = { documents: 0, html: null, text: null };
  const sockets = [];
  let opening = 0;
  // A browser ends the scripts of a document when the next one comes.
  let leave = () => {};
  const load = async () => {
    const own = ++opening;
    page.documents += 1;
    const html = await (await fetch(origin)).text();
    if (own !== opening) return;
    leave();
    let isOpen = true;
    // A browser takes no second reload of a document that waits for the first.
    let isReloading = false;
    leave = () => {
      isOpen = false;
      for (const socket of sockets.splice(0)) socket.close();
    };
    const scripts = [];
    for (const [, src] of html.matchAll(/<script[^>]* src="([^"]+)"/g))
      scripts.push(await (await fetch(new URL(src, origin))).text());
    if (own !== opening) return;
    const { hostname, port, protocol, pathname } = new URL(origin);
    const global = vm.createContext({
      URL,
      WebSocket: class extends WebSocket {
        constructor(url) {
          super(url);
          sockets.push(this);
        }
      },
      console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
      setTimeout: (act, ms) => setTimeout(() => isOpen && act(), ms).unref(),
      setInterval: () => 0,
      clearInterval() {},
      addEventListener() {},
      location: {
        hostname,
        port,
        protocol,
        pathname,
        reload() {
          if (!isOpen || isReloading) return;
          isReloading = true;
          void load();
        },
      },
    });
    global.self = global;
    global.window = global;
    for (const script of scripts) vm.runInContext(script, global);
    Object.assign(page, { html, text: global.shown });
  };
  page.load = load;
  page.close = () => {
    opening += 1;
    leave();
  };
  return page;
}

async function start(t, { hasServer, failure = null }) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-rsbuild-loads-')),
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
  write('design.js', design('10px'));
  write('src/page.js', source('first'));
  write(
    'src/client.js',
    "import { page } from './page.js';\nself.shown = page;\n",
  );
  write('src/server.js', "export { page } from './page.js';\n");
  // The notices of the plugin's own watcher, when the test holds them.
  const gate = { notices: null };
  const { watch } = fs;
  t.mock.method(fs, 'watch', (directory, listener) => {
    if (listener === undefined) return watch(directory);
    return watch(directory, (...event) => {
      if (gate.notices === null) listener(...event);
      else gate.notices.push(() => listener(...event));
    });
  });
  const events = [];
  const compilers = {};
  let compilations = 0;
  const instance = await createRsbuild({
    cwd: root,
    rsbuildConfig: {
      logLevel: 'silent',
      server: { middlewareMode: true },
      dev: { lazyCompilation: false, client: { overlay: false } },
      tools: {
        rspack: { watchOptions: { ignored: ['**/src/**', '**/design.js'] } },
      },
      environments: {
        web: { source: { entry: { index: './src/client.js' } } },
        ...(hasServer
          ? {
              node: {
                source: { entry: { index: './src/server.js' } },
                output: {
                  target: 'node',
                  module: false,
                  distPath: { root: 'dist/server' },
                },
              },
            }
          : {}),
      },
      plugins: [
        {
          name: 'compilers',
          setup(api) {
            api.onAfterCreateCompiler(({ compiler }) => {
              for (const item of compiler.compilers ?? [compiler])
                compilers[item.name] = item;
            });
            api.onAfterDevCompile(() => {
              compilations += 1;
            });
            api.processAssets({ stage: 'additional' }, ({ compilation }) =>
              failure?.act?.(compilation),
            );
          },
        },
        pandamstyle({
          definition: 'design.js',
          roots: ['src'],
          agent: false,
          onEvent: (event) => events.push(event),
        }),
      ],
    },
  });
  const host = await instance.createDevServer();
  const { web, node } = host.environments;
  // The next document waits, after the server took its text.
  let nextRender = null;
  const holdRender = () => {
    const held = {};
    held.isTaken = new Promise((resolve) => (held.take = resolve));
    held.isReleased = new Promise((resolve) => (held.release = resolve));
    nextRender = held;
    return held;
  };
  const server = http.createServer(async (request, response) => {
    if (request.url !== '/') return void host.middlewares(request, response);
    const held = nextRender;
    nextRender = null;
    const html = await web.getTransformedHtml('index');
    const rendered = hasServer ? (await node.loadBundle('index')).page : '';
    held?.take();
    await held?.isReleased;
    response.end(`${html}<p>${rendered}</p>`);
  });
  host.connectWebSocket({ server });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const pages = [];
  const open = () => {
    pages.push(openPage(`http://127.0.0.1:${server.address().port}/`));
    return pages.at(-1);
  };
  const page = open();
  t.after(async () => {
    for (const item of pages) item.close();
    await host.close();
    server.closeAllConnections();
    server.close();
  });
  await host.afterListen();
  const until = async (seen, label) => {
    for (const end = Date.now() + 8000; !seen(); await delay(10))
      assert.ok(
        Date.now() < end,
        `${label}: ${JSON.stringify([pages, events.slice(-4).map(({ kind, reason }) => reason ?? kind)])}`,
      );
  };
  const of = (kind, from) =>
    events.slice(from).filter((event) => event.kind === kind);
  /** Saves files, and tells these compilers, as the watcher of Rspack does. */
  const save = (files, told = Object.keys(compilers)) => {
    for (const [file, text] of Object.entries(files)) write(file, text);
    const changed = Object.keys(files).map((file) => path.join(root, file));
    for (const name of told) {
      compilers[name].inputFileSystem.purge();
      compilers[name].watching.invalidateWithChangesAndRemovals(
        new Set(changed),
        new Set(),
      );
    }
  };
  /** Whether the open page has the text, from the scripts and from the server. */
  const shows = (text, of = page) =>
    of.text?.startsWith(`${text} `) &&
    (!hasServer || of.html.includes(`<p>${text} `));
  await page.load();
  assert.ok(shows('first'));
  await delay(QUIET);
  assert.equal(page.documents, 1);
  return {
    page,
    open,
    holdRender,
    gate,
    events,
    save,
    shows,
    until,
    of,
    compilations: () => compilations,
    css: () =>
      fs.readFileSync(path.join(root, '.pandamstyle/styles.css'), 'utf8'),
  };
}

// With a server, the plugin adds its own load, and one more when the page came
// back after it.
const isLoadOfSave = (loads, hasServer) =>
  hasServer ? loads === 2 || loads === 3 : loads === 1;

for (const hasServer of [false, true]) {
  const environments = hasServer ? 'two environments' : 'one environment';

  test(`the loads of each save, ${environments}`, async (t) => {
    const h = await start(t, { hasServer });
    const loads = async (act, seen, label) => {
      const from = h.page.documents;
      act();
      await h.until(seen, label);
      await delay(QUIET);
      assert.ok(seen(), label);
      return h.page.documents - from;
    };
    const counts = {
      definition: await loads(
        () => h.save({ 'design.js': design('11px') }),
        () => h.css().includes('11px') && h.page.documents > 1,
        'the definition',
      ),
      page: await loads(
        () => h.save({ 'src/page.js': source('second') }),
        () => h.shows('second'),
        'the page',
      ),
    };
    let from = h.events.length;
    counts.refused = await loads(
      () => h.save({ 'src/page.js': source('second', 'absent') }),
      () => h.of('rejected', from).length > 0 && h.shows('second'),
      'the refusal',
    );
    counts.corrected = await loads(
      () => h.save({ 'src/page.js': source('third') }),
      () => h.shows('third'),
      'the correction',
    );
    from = h.events.length;
    h.save({ 'src/page.js': source('third', 'absent') });
    await h.until(() => h.of('rejected', from).length > 0, 'another refusal');
    await delay(QUIET);
    counts.back = await loads(
      () => h.save({ 'src/page.js': source('third') }),
      () => h.of('settled', from).length > 0 && h.shows('third'),
      'the page as it was',
    );
    const { refused, ...accepted } = counts;
    assert.equal(refused, 0);
    for (const loads of Object.values(accepted))
      assert.ok(isLoadOfSave(loads, hasServer), JSON.stringify(counts));
  });

  test(`a late notice of a published save starts nothing, ${environments}`, async (t) => {
    const h = await start(t, { hasServer });
    const from = h.events.length;
    const before = h.compilations();
    h.gate.notices = [];
    h.save({ 'src/page.js': source('second') });
    await h.until(() => h.of('settled', from).length > 0, 'the publication');
    for (const give of h.gate.notices.splice(0)) give();
    h.gate.notices = null;
    await h.until(() => h.of('reload', from).length > 0, 'the end of the save');
    await delay(QUIET);
    assert.ok(h.shows('second'));
    assert.equal(h.compilations(), before + 1);
    assert.ok(isLoadOfSave(h.page.documents - 1, hasServer));
  });

  test(`a save that only the plugin sees loads the page, ${environments}`, async (t) => {
    const h = await start(t, { hasServer });
    h.save({ 'src/page.js': source('second') }, []);
    await h.until(() => h.shows('second'), 'the page');
    await delay(QUIET);
    assert.ok(isLoadOfSave(h.page.documents - 1, hasServer));
  });

  test(`a compilation that fails once is tried again, ${environments}`, async (t) => {
    const failure = { act: null };
    const h = await start(t, { hasServer, failure });
    // It fails after the time at which the notice would have started another one.
    failure.act = async (compilation) => {
      failure.act = null;
      await delay(200);
      compilation.errors.push(new Error('once'));
    };
    h.save({ 'src/page.js': source('second') });
    await h.until(() => h.shows('second'), 'the page');
    assert.equal(failure.act, null);
  });
}

test('a page that is loaded again during a save shows it', async (t) => {
  const failure = { act: null };
  const h = await start(t, { hasServer: true, failure });
  const held = h.holdRender();
  void h.page.load();
  await held.isTaken;
  // The old document comes while Rspack compiles, and its scripts after that.
  let compile;
  const isCompiled = new Promise((resolve) => (compile = resolve));
  let isCompiling = false;
  failure.act = () => {
    isCompiling = true;
    return isCompiled;
  };
  h.save({ 'src/page.js': source('second') });
  await h.until(() => isCompiling, 'the compilation');
  held.release();
  await delay(QUIET);
  compile();
  await h.until(() => h.shows('second'), 'the document of the save');
});

test('a page that is opened during a save shows it', async (t) => {
  const h = await start(t, { hasServer: true });
  const held = h.holdRender();
  const other = h.open();
  void other.load();
  await held.isTaken;
  const from = h.events.length;
  h.save({ 'src/page.js': source('second') });
  await h.until(() => h.of('reload', from).length > 0, 'the end of the save');
  await h.until(() => h.shows('second'), 'the first page');
  held.release();
  await h.until(() => h.shows('second', other), 'the page that was opened');
  await delay(QUIET);
  const documents = h.page.documents + other.documents;
  await delay(QUIET);
  assert.equal(h.page.documents + other.documents, documents);
});

for (const later of [['third'], ['third', 'fourth']])
  test(`a page shows the last of ${later.length + 1} saves during its load`, async (t) => {
    const h = await start(t, { hasServer: true });
    const held = h.holdRender();
    h.save({ 'src/page.js': source('second') });
    await held.isTaken;
    for (const text of later) {
      const from = h.events.length;
      h.save({ 'src/page.js': source(text) });
      await h.until(() => h.of('reload', from).length > 0, text);
    }
    held.release();
    await h.until(() => h.shows(later.at(-1)), 'the document of the last save');
  });

test('a page of a compilation without its server is loaded again with it', async (t) => {
  const h = await start(t, { hasServer: true });
  const from = h.events.length;
  h.gate.notices = [];
  h.save({ 'src/page.js': source('second') }, ['web']);
  await h.until(() => h.shows('second'), 'the document of the server');
  assert.deepEqual(
    h.of('rejected', from).map(({ reason }) => reason),
    ['mixed-host-revisions'],
  );
});
