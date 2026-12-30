/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-13.1, #560: a definition that imports modules of the project. The server loads
 * the definition again through Vite, which asks the plugin for that module
 * while the load holds the queue of the plugin.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

import { pandamstyle } from '../src/index.js';

const HTML = '<html><head></head><body></body></html>';
const definition = (ink, from = "import { gap } from './scale.js';") => `${from}
export default { systemId: 'imports@1', tokens: {
  colors: { ink: { value: '${ink}' } }, spacing: { gap: { value: gap } },
} };
`;

/** A server whose definition is in `home`, with a module beside it. */
async function start(t, home) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-imports-')),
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
  write('index.html', HTML);
  const system = `${home}/system.js`;
  write(`${home}/scale.js`, "export const gap = '16px';\n");
  write(system, definition('#112233'));
  write(
    'src/a.js',
    `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
${home === 'src' ? "export * from './scale.js';" : ''}
const s = create({ a: { color: token('colors.ink'), padding: token('spacing.gap') } });
export const page = props(s.a);
`,
  );
  const server = await createServer({
    configFile: false,
    root,
    logLevel: 'silent',
    plugins: [
      pandamstyle({
        definition: `./${system}`,
        roots: ['src/a.js'],
        agent: false,
      }),
    ],
    server: { host: '127.0.0.1', port: 0 },
  });
  // A server that waits for itself never closes.
  t.after(() => Promise.race([server.close(), delay(2000)]));
  await server.listen();
  await server.transformIndexHtml('/', HTML);
  const load = () =>
    Promise.race([
      server.ssrLoadModule('/src/a.js'),
      delay(5000).then(() => assert.fail('the server does not answer')),
    ]);
  await load();
  const css = () =>
    fs.readFileSync(path.join(root, '.pandamstyle/styles.css'), 'utf8');
  // Vite's watcher drops a save that follows another one at once, so save
  // again. A server that waits for itself takes none of them.
  const save = async (text, seen, file = system) => {
    for (const end = Date.now() + 5000; !css().includes(seen); ) {
      assert.ok(Date.now() < end, `the server never published ${seen}`);
      write(file, text);
      await delay(250);
    }
  };
  return { load, save, write };
}

for (const [name, home] of [
  ['beside it', 'design'],
  // The page and the definition share this one.
  ['in a source root', 'src'],
])
  test(`an edit of a definition whose module is ${name} reaches the page`, async (t) => {
    const { load, save, write } = await start(t, home);
    for (const [ink, gap] of [
      ['#445566', '18px'],
      ['#778899', '20px'],
    ]) {
      // Vite asks again for a module that is saved too.
      write(`${home}/scale.js`, `export const gap = '${gap}';\n`);
      await save(definition(ink), ink);
      assert.match((await load()).page.className, /\S/);
    }
  });

/**
 * The served page, as a browser asks for it: the module, then the stylesheet
 * that the page names. An answer that is an error is its message.
 */
async function open(t, files, options = {}) {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-modules-')),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'app');
  const file = (name) => path.join(root, name);
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), text);
  };
  write('package.json', '{"type":"module"}');
  fs.writeFileSync(path.join(directory, 'package.json'), '{"type":"module"}');
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    file('node_modules'),
    'dir',
  );
  write('index.html', HTML);
  write(
    'src/a.js',
    `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ a: { padding: token('spacing.gap') } });
export const page = props(s.a);
`,
  );
  for (const [name, text] of Object.entries(files)) write(name, text);
  const server = await createServer({
    configFile: false,
    root,
    logLevel: 'silent',
    plugins: [
      pandamstyle({
        definition: './design/system.js',
        roots: ['src'],
        agent: false,
        ...options,
      }),
    ],
    server: { host: '127.0.0.1', port: 0 },
  });
  t.after(() => server.close());
  await server.listen();
  const { port } = server.httpServer.address();
  const gap = async () => {
    try {
      const origin = `http://127.0.0.1:${port}`;
      const page = await fetch(origin, { headers: { accept: 'text/html' } });
      const [, href] = (await page.text()).match(
        /href="([^"]*__pandamstyle\.css[^"]*)"/,
      );
      await server.environments.client.transformRequest('/src/a.js');
      const css = await fetch(new URL(href.replaceAll('&amp;', '&'), origin));
      return (await css.text()).match(/:(\d+px);/)?.[1];
    } catch ({ message }) {
      return message;
    }
  };
  return {
    file,
    // Vite's watcher drops a save that follows another one within 50 ms.
    async save(name, text) {
      await delay(60);
      write(name, text);
    },
    server,
    async until(expected, what) {
      let seen;
      for (const end = Date.now() + 10000; Date.now() < end; await delay(20)) {
        seen = await gap();
        if (
          expected instanceof RegExp ? expected.test(seen) : seen === expected
        )
          return;
      }
      assert.fail(`${what}: ${seen}, not ${expected}`);
    },
    gap,
  };
}

const system = (from) => `import { gap } from '${from}';
export default { systemId: 'modules@1', tokens: { spacing: { gap: { value: gap } } } };
`;
const MODULES = {
  'design/system.js': system('./scale.js'),
  // Node wants the attribute.
  'design/scale.js': `import { unit } from './unit.js';
import sizes from './sizes.json' with { type: 'json' };
import { step } from '../../shared/step.js';
export const gap = sizes.gap * step + unit;
`,
  'design/unit.js': "export const unit = 'px';\n",
  'design/sizes.json': '{"gap":16}',
  '../shared/step.js': 'export const step = 1;\n',
};
test('an edit of any module of the definition reaches the page', async (t) => {
  const { save, until } = await open(t, MODULES);
  await until('16px', 'the start');
  // Straight below the definition, below another module, data, and outside the
  // root of the server.
  await save(
    'design/scale.js',
    MODULES['design/scale.js'].replace('sizes.gap', '(sizes.gap + 1)'),
  );
  await until('17px', 'an imported module');
  await save('design/sizes.json', '{"gap":20}');
  await until('21px', 'a module of that one');
  await save('../shared/step.js', 'export const step = 2;\n');
  await until('42px', 'a module outside the root');
  // A refused value, and its correction.
  await save('design/unit.js', "export const unit = ' px';\n");
  await until(/PMS_FORBIDDEN_VALUE/, 'a refused value');
  await save('design/unit.js', "export const unit = 'px';\n");
  await until('42px', 'its correction');
  // Text that is no module: the page has the cause, not the last value.
  await save('design/unit.js', "export const unit = 'px'; }\n");
  await until(
    /PMS_INVALID_DEFINITION[^]*design\/unit\.js:1/,
    'a module that does not parse',
  );
  await save('design/unit.js', "export const unit = 'px';\n");
  await save('../shared/step.js', 'export const step = 3;\n');
  await until('63px', 'its correction');
});

test('a module that the definition imports can come and go', async (t) => {
  const { file, save, until } = await open(t, MODULES);
  await until('16px', 'the start');
  await save('design/system.js', system('./new.js'));
  await until(/\.\/new\.js[^]*design\/system\.js/, 'a missing module');
  await save('design/new.js', "export const gap = '30px';\n");
  await until('30px', 'the missing module');
  fs.rmSync(file('design/new.js'));
  await until(/\.\/new\.js/, 'the module that goes');
  await save('design/new.js', "export const gap = '31px';\n");
  await until('31px', 'the module that comes back');
});

test('a save that empties the file first reaches the page', async (t) => {
  const { file, save, until } = await open(t, MODULES);
  await until('16px', 'the start');
  let gap = 16;
  for (const pause of [1, 4, 8, 30])
    for (const name of ['design/sizes.json', 'design/system.js']) {
      gap += 1;
      const text =
        name === 'design/sizes.json'
          ? `{"gap":${gap}}`
          : MODULES[name].replace('value: gap', `value: '${gap}px'`);
      await delay(60);
      const handle = fs.openSync(file(name), 'w');
      await delay(pause);
      fs.writeSync(handle, text);
      fs.closeSync(handle);
      await until(`${gap}px`, `${name}, empty for ${pause} ms`);
      if (name === 'design/system.js') {
        await save(name, MODULES[name]);
        await until(`${gap - 1}px`, 'the definition as it was');
      }
    }
});

test('a page and a definition that share a module agree', async (t) => {
  const shared = (px) => `export const gap = '${px}px';\n`;
  const { save, server, until } = await open(t, {
    'design/system.js': system('../src/scale.js'),
    'src/scale.js': shared(16),
    'src/b.js': "export { gap } from './scale.js';\n",
  });
  const page = async () => (await server.ssrLoadModule('/src/b.js')).gap;
  await until('16px', 'the start');
  assert.equal(await page(), '16px');
  await save('src/scale.js', shared(18));
  await until('18px', 'an edit of the shared module');
  // Vite tells the pages after its plugins.
  for (const end = Date.now() + 5000; (await page()) !== '18px'; )
    assert.ok(await delay(20, Date.now() < end), 'the page has the old module');
});

test('a server that starts again has the modules as they are', async (t) => {
  const { save, server, until } = await open(t, MODULES);
  await until('16px', 'the start');
  // Between the end of one server and the start of the next, so that no watcher
  // names it. Node still holds the module of the first start.
  await server.close();
  await save('design/sizes.json', '{"gap":24}');
  const next = await createServer({
    configFile: false,
    root: server.config.root,
    logLevel: 'silent',
    plugins: [
      pandamstyle({
        definition: './design/system.js',
        roots: ['src'],
        agent: false,
      }),
    ],
    server: { middlewareMode: true, ws: false },
  });
  t.after(() => next.close());
  await next.environments.client.transformRequest('/src/a.js');
  assert.match(
    fs.readFileSync(
      path.join(server.config.root, '.pandamstyle/styles.css'),
      'utf8',
    ),
    /:24px;/,
  );
});

test('a server closes while it loads the definition', async (t) => {
  const { save, server, until } = await open(t, MODULES);
  await until('16px', 'the start');
  await save(
    'design/unit.js',
    "await new Promise((resolve) => setTimeout(resolve, 500));\nexport const unit = 'px';\n",
  );
  await delay(200);
  const closed = await Promise.race([
    server.close().then(() => true),
    delay(5000, false),
  ]);
  assert.ok(closed, 'the server waits for a loader that it has closed');
});

test('a module that the definition no longer imports has its styles', async (t) => {
  const { load, save } = await start(t, 'src');
  // From its first save on, Vite loads the definition and what it imports.
  await save(definition('#334455'), '#334455');
  const styled = `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
export const gap = '16px';
const s = create({ box: { margin: token('spacing.gap') } });
export const box = props(s.box);
`;
  // The definition has it still, and cannot run it: the page has that cause.
  await save(styled, 'margin', 'src/scale.js');
  await load().catch((error) => assert.match(String(error), /PMS_TOKEN/));
  await save(definition('#445566', "const gap = '16px';"), '#445566');
  assert.match((await load()).box.className, /\S/);
});
