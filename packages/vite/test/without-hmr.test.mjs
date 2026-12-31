/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-13.2: a server with `server.hmr: false`, which is how Vitest starts Vite.
 * Vite then tells its plugins of no save. A request that follows the event of a
 * save gets the state after it: the definition below takes longer to load than
 * the request takes to come.
 */

import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

import { pandamstyle } from '../src/index.js';

const DESIGN = '/.pandamstyle/design.pandamstyle.js';
const DEFINITION = `import { gap } from './scale.js';
await new Promise((resolve) => setTimeout(resolve, 150));
export default { systemId: 'without-hmr@1', tokens: {
  colors: { ink: { value: '#112233' } }, spacing: { gap: { value: gap } },
} };
`;
const page = (color) => `import { create, props, token } from '..${DESIGN}';
const s = create({ a: { color: ${color}, padding: token('spacing.gap') } });
export const { className } = props(s.a);
`;
const INK = "token('colors.ink')";

// `shared`: the watcher is that of another server, as in a Vitest workspace.
async function open(t, { shared = false, color = INK } = {}) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-without-hmr-')),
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
  write('design/scale.js', "export const gap = '16px';\n");
  write('design/system.js', DEFINITION);
  write('src/a.js', page(color));
  const plugin = pandamstyle({
    definition: './design/system.js',
    roots: ['src'],
    agent: false,
  });
  const server = await createServer({
    configFile: false,
    root,
    logLevel: 'silent',
    plugins: [plugin],
    environments: { __vitest__: {} },
    server: {
      middlewareMode: true,
      hmr: false,
      ws: false,
      ...(shared ? { watch: null } : {}),
    },
  });
  t.after(() => server.close());
  const watcher = shared
    ? Object.assign(new EventEmitter(), { add() {}, unwatch() {} })
    : server.watcher;
  const exclude = [];
  plugin.configureVitest({
    project: { config: { exclude, root } },
    vitest: { vite: { watcher } },
  });
  if (!shared && !watcher._readyEmitted) await once(watcher, 'ready');
  const css = async () =>
    (await server.ssrLoadModule('/.pandamstyle/styles.css?inline')).default;
  const digest = async () =>
    (await server.ssrLoadModule(path.join(root, DESIGN))).manifest
      .registryDigest;
  return {
    exclude,
    server,
    watcher,
    root,
    write,
    css,
    digest,
    // Resolves at the event that an action gives.
    async event(name, file, action) {
      await delay(60);
      const target = path.join(root, file);
      const named = new Promise((resolve) => {
        const listen = (changed) => {
          if (changed !== target) return;
          watcher.off(name, listen);
          resolve();
        };
        watcher.on(name, listen);
      });
      await action(target);
      await Promise.race([
        named,
        delay(5000).then(() => assert.fail(`no ${name} of ${file}`)),
      ]);
    },
    // Resolves at the event of the save, not at the end of what it starts.
    // Vite's watcher drops a save that follows another one at once, so save
    // again until it names the file.
    async save(file, text) {
      const target = path.join(root, file);
      const names = new Set();
      const onChange = (changed) => names.add(changed);
      watcher.on('change', onChange);
      write(file, text);
      if (shared) watcher.emit('change', target);
      for (const end = Date.now() + 5000; !names.has(target); ) {
        assert.ok(Date.now() < end, `the watcher never named ${file}`);
        await delay(20);
        if (!names.has(target)) write(file, text);
      }
      watcher.off('change', onChange);
    },
    read: async () => ({
      page: (await server.ssrLoadModule('/src/a.js')).className,
      digest: await digest(),
      css: await css(),
    }),
  };
}

for (const shared of [false, true])
  test(`each save reaches the next request${shared ? ', from the watcher of another server' : ''}`, async (t) => {
    const { read, save } = await open(t, { shared });
    const first = await read();
    assert.match(first.css, /:16px;/);

    await save('src/a.js', page(INK).replace('padding', 'paddingTop'));
    const component = await read();
    assert.notEqual(component.page, first.page);
    assert.equal(component.digest, first.digest);
    assert.match(component.css, /padding-top:/);

    await save('design/system.js', DEFINITION.replace('#112233', '#445566'));
    const definition = await read();
    assert.notEqual(definition.digest, first.digest);
    assert.match(definition.css, /#445566/);

    // The definition imports it, and no page does.
    await save('design/scale.js', "export const gap = '20px';\n");
    const imported = await read();
    assert.notEqual(imported.digest, definition.digest);
    assert.match(imported.css, /:20px;/);
  });

test('a refused save gives its diagnostic until the correction', async (t) => {
  const { read, save } = await open(t);
  const { page: accepted } = await read();
  for (const [file, wrong, right] of [
    ['src/a.js', page("'red'"), page(INK)],
    [
      'design/scale.js',
      "export const gap = '16 px';\n",
      "export const gap = '16px';\n",
    ],
  ]) {
    await save(file, wrong);
    await assert.rejects(read(), /PMS_FORBIDDEN_VALUE/);
    await save(file, right);
    assert.equal((await read()).page, accepted);
  }
});

test('a server that starts on a refused revision takes the correction', async (t) => {
  const { read, save } = await open(t, { color: "'red'" });
  await assert.rejects(read(), /PMS_FORBIDDEN_VALUE/);
  await save('src/a.js', page(INK));
  assert.match((await read()).page, /\S/);
});

test('Vitest knows what is below the generated module, and what is no test', async (t) => {
  const { exclude, read, server } = await open(t);
  await read();
  assert.deepEqual(exclude, ['.pandamstyle/**']);
  const { moduleGraph } = server.environments.ssr;
  const importers = (file) =>
    [
      ...moduleGraph.getModulesByFile(path.join(server.config.root, file)),
    ].flatMap((module) => [...module.importers].map(({ id }) => id));
  // The styles of the page are static: it does not import the module.
  for (const file of ['design/system.js', 'design/scale.js'])
    for (const above of [
      path.join(server.config.root, 'src/a.js'),
      '\0pandamstyle:generated-design-system',
    ])
      assert.ok(
        importers(file).includes(above),
        `${file} is not below ${above}`,
      );
});

// A page waits in the queue of the plugin, so it hides a stylesheet or a module
// that does not wait for the save.
test('the stylesheet and the module alone wait for the save', async (t) => {
  const { read, css, digest, event } = await open(t);
  const { digest: first } = await read();
  const edit = (from, to) =>
    event('change', 'design/system.js', (file) =>
      fs.writeFileSync(file, DEFINITION.replace(from, to)),
    );
  await edit('#112233', '#445566');
  assert.match(await css(), /#445566/);
  await edit('#112233', '#778899');
  const second = await digest();
  assert.notEqual(second, first);
  await edit('#112233', '#112233');
  assert.equal(await digest(), first);
});

test('each way to another revision gives its stylesheet', async (t) => {
  const { read, css, event, root } = await open(t);
  const { css: first } = await read();
  const other = page(INK).replace('padding:', 'marginTop:');
  // No test has asked for the new component yet.
  await event('add', 'src/b.js', (file) => fs.writeFileSync(file, other));
  assert.match(await css(), /margin-top:/);
  await event('add', 'src/c.js', (file) =>
    fs.renameSync(path.join(root, 'src/b.js'), file),
  );
  assert.match(await css(), /margin-top:/);
  await event('unlink', 'src/c.js', (file) => fs.rmSync(file));
  assert.equal(await css(), first);
  // A new file that is refused, and the two ways to correct it.
  const refuse = () =>
    event('add', 'src/d.js', (file) => fs.writeFileSync(file, page("'red'")));
  const remove = () => event('unlink', 'src/d.js', (file) => fs.rmSync(file));
  await refuse();
  await assert.rejects(css(), /PMS_FORBIDDEN_VALUE/);
  await event('change', 'src/d.js', (file) => fs.writeFileSync(file, other));
  assert.match(await css(), /margin-top:/);
  await remove();
  assert.equal(await css(), first);
  await refuse();
  await assert.rejects(css(), /PMS_FORBIDDEN_VALUE/);
  await remove();
  assert.equal(await css(), first);
});

test('a save that empties the file first is read whole', async (t) => {
  const { read, css, event } = await open(t);
  await read();
  const files = {
    'src/a.js': [page(INK).replace('padding:', 'marginTop:'), /margin-top:/],
    'design/scale.js': ["export const gap = '20px';\n", /:20px;/],
    'design/system.js': [DEFINITION.replace(': gap', ": '24px'"), /:24px;/],
  };
  const original = {
    'src/a.js': page(INK),
    'design/scale.js': "export const gap = '16px';\n",
    'design/system.js': DEFINITION,
  };
  for (const pause of [1, 4, 15])
    for (const [name, [text, expected]] of Object.entries(files)) {
      const save = (content) =>
        event('change', name, async (file) => {
          const handle = fs.openSync(file, 'w');
          await delay(pause);
          fs.writeSync(handle, content);
          fs.closeSync(handle);
        });
      await save(text);
      assert.match(await css(), expected, `${name}, empty for ${pause} ms`);
      await save(original[name]);
      const back = await css();
      assert.match(back, /:16px;/);
      assert.doesNotMatch(back, expected);
    }
});

test('a test waits for a save that the watcher has no event for', async (t) => {
  const { read, css, event, root, watcher, write } = await open(t);
  await read();
  const file = path.join(root, 'src/a.js');
  // The time stands still, and the watcher drops a change as it does at once.
  const now = performance.now();
  t.mock.method(performance, 'now', () => now);
  await event('change', 'src/a.js', () =>
    write('src/a.js', page(INK).replace('padding:', 'marginTop:')),
  );
  assert.match(await css(), /margin-top:/);
  const { _throttle: real } = watcher;
  t.mock.method(watcher, '_throttle', function (kind, name, ...rest) {
    return kind === 'change' && name === file
      ? false
      : real.call(this, kind, name, ...rest);
  });
  // A definition that loads holds the queue, and the plugin reads a source long
  // after it knows of the save.
  await event('change', 'design/system.js', () =>
    write('design/system.js', `${DEFINITION}// Again.\n`),
  );
  const { readFile } = fsp;
  t.mock.method(fsp, 'readFile', async (...args) => {
    if (args[0] === file) await delay(100);
    return readFile(...args);
  });
  const known = once(watcher, 'raw');
  write('src/a.js', page(INK).replace('padding:', 'marginBottom:'));
  await known;
  assert.match(await css(), /margin-bottom:/);
});

test('only the output of the project is excluded', async (t) => {
  const { root } = await open(t);
  for (const [outDir, dir, expected] of [
    ['./generated/ui', undefined, 'generated/ui/**'],
    ['./generated/ui', 'src', '../generated/ui/**'],
    ['./(group)/[ui]', undefined, '\\(group\\)/\\[ui\\]/**'],
  ]) {
    const plugin = pandamstyle({
      definition: './design/system.js',
      roots: ['src'],
      agent: false,
      outDir,
    });
    const server = await createServer({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [plugin],
      environments: { __vitest__: {} },
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    });
    t.after(() => server.close());
    const exclude = [];
    plugin.configureVitest({
      project: {
        config: { exclude, root, dir: dir && path.join(root, dir) },
      },
      vitest: { vite: { watcher: server.watcher } },
    });
    assert.deepEqual(exclude, [expected]);
  }
});

test('a page that is read while its file is empty gets the text', async (t) => {
  const { read, css, watcher, root, write } = await open(t, { shared: true });
  const { page: first } = await read();
  write('src/a.js', '');
  watcher.emit('change', path.join(root, 'src/a.js'));
  const reading = read();
  await delay(20);
  write('src/a.js', page(INK).replace('padding:', 'marginTop:'));
  const { page: second } = await reading;
  assert.match(second, /\S/);
  assert.notEqual(second, first);
  assert.match(await css(), /margin-top:/);
});

test('a change that no event names reaches the stylesheet', async (t) => {
  const { read, css, watcher, write } = await open(t, { shared: true });
  await read();
  write('src/b.js', page(INK).replace('padding:', 'marginTop:'));
  assert.doesNotMatch(await css(), /margin-top:/);
  // The watcher has lost events: the plugin reads each source again.
  watcher.emit('error', new Error('synthetic'));
  for (const end = Date.now() + 5000; !/margin-top:/.test(await css()); )
    assert.ok(await delay(20, Date.now() < end), 'the old stylesheet stays');
});
