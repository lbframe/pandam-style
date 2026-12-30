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
    project: { config: { exclude } },
    vitest: { vite: { watcher } },
  });
  if (!shared && !watcher._readyEmitted) await once(watcher, 'ready');
  return {
    exclude,
    server,
    watcher,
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
      digest: (await server.ssrLoadModule(path.join(root, DESIGN))).manifest
        .registryDigest,
      css: (await server.ssrLoadModule('/.pandamstyle/styles.css?inline'))
        .default,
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
  assert.deepEqual(exclude, ['**/.pandamstyle/**']);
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
