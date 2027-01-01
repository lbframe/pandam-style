/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #580: a page loads the stylesheet of a library beside the one of the project. The
 * class names of a library start with a prefix of its own, in each mode of Vite.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { readProjects } from '../src/project.js';
import { pandamstyle } from '../src/index.js';

const LIBRARY = { entry: './src/index.js', formats: ['es'] };
const definition = (systemId) =>
  `export default { systemId: '${systemId}', tokens: { colors: { ink: { value: '#123456' } } } };\n`;

function project(t, systemId = 'library') {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-library-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (...parts) => path.join(root, ...parts);
  const write = (name, text) => fs.writeFileSync(file(name), text);
  fs.mkdirSync(file('src'));
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    file('node_modules'),
    'dir',
  );
  write('package.json', '{"type":"module"}');
  write('design.js', definition(systemId));
  write(
    'src/index.js',
    `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const styles = create({ box: { color: token('colors.ink'), display: 'flex' } });
export const className = props(styles.box).className;
`,
  );
  write(
    'index.html',
    '<html><head></head><body><script type="module" src="/src/index.js"></script></body></html>',
  );
  const config = ({ lib = LIBRARY, engineOptions } = {}) => ({
    configFile: false,
    root,
    logLevel: 'silent',
    build: { lib },
    plugins: [
      pandamstyle({
        definition: './design.js',
        roots: ['src'],
        agent: false,
        ...(engineOptions === undefined ? {} : { engineOptions }),
      }),
    ],
  });
  return { root, file, write, config };
}

/** The one prefix of every class and every variable of a stylesheet. */
function prefixOf(css) {
  const names = [...css.matchAll(/(?:\.|--)([a-z][\w-]*)/gi)].map(([, n]) => n);
  assert.ok(names.length >= 3, css);
  const prefix = /^(?:k[0-9a-f]{6}|own-|x)/.exec(names[0])?.[0];
  assert.ok(prefix != null, names[0]);
  for (const name of names) assert.ok(name.startsWith(prefix), name);
  return prefix;
}

async function built({ file, config }, options) {
  await build(config(options));
  const css = fs.readFileSync(file('dist/pandamstyle/styles.css'), 'utf8');
  const prefix = prefixOf(css);
  // The script names the classes of the stylesheet.
  const [script] = fs
    .readdirSync(file('dist'), { recursive: true })
    .filter((name) => /\.m?js$/.test(name));
  const text = fs.readFileSync(file('dist', script), 'utf8');
  const classes = css.match(new RegExp(`(?<=\\.)${prefix}[\\w-]+`, 'g'));
  assert.ok(
    classes.some((name) => text.includes(name)),
    `${css}\n${text}`,
  );
  return prefix;
}

test('each library has a prefix of its own, and another project has none', async (t) => {
  const one = project(t, 'one');
  const prefix = await built(one);
  assert.match(prefix, /^k[0-9a-f]{6}$/);
  assert.equal(await built(one), prefix);
  assert.equal(await built(project(t, 'one')), prefix);
  assert.notEqual(await built(project(t, 'two')), prefix);
  assert.equal(await built(one, { lib: false }), 'x');
  // What the project names comes first, also when another option is set.
  const named = { classNamePrefix: 'own-' };
  assert.equal(await built(one, { engineOptions: named }), 'own-');
  const other = { maxRelayDepth: 4 };
  assert.equal(await built(one, { engineOptions: other }), prefix);
});

test('a server and the standalone owner have the prefix of the build', async (t) => {
  const made = project(t, 'one');
  const { root, file, write, config } = made;
  const prefix = await built(made);
  const second = await built(project(t, 'two'));
  const server = await createServer({
    ...config(),
    server: { host: '127.0.0.1', port: 0 },
  });
  t.after(() => server.close());
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const css = async () => {
    const page = await fetch(origin, { headers: { accept: 'text/html' } });
    const [, href] = /href="([^"]*__pandamstyle\.css[^"]*)"/.exec(
      await page.text(),
    );
    return (await fetch(new URL(href.replaceAll('&amp;', '&'), origin))).text();
  };
  assert.equal(prefixOf(await css()), prefix);
  // The prefix follows the name of the system.
  write('design.js', definition('two'));
  for (const end = Date.now() + 15000; ; await delay(50)) {
    const text = await css();
    if (text.includes(second)) {
      assert.equal(prefixOf(text), second);
      break;
    }
    assert.ok(Date.now() < end, text);
  }
  const script = await (await fetch(`${origin}/src/index.js`)).text();
  assert.ok(script.includes(second), script);

  write('design.js', definition('one'));
  const read = async (options) => {
    write(
      'vite.config.js',
      `import { pandamstyle } from '@pandamstyle/vite';
export default { ${options}, plugins: [pandamstyle({ definition: './design.js', roots: ['src'] })] };
`,
    );
    const [found, ...more] = await readProjects(root);
    assert.deepEqual(more, []);
    assert.equal(found.rootDir ?? root, root);
    return found.engineOptions?.classNamePrefix;
  };
  const lib = JSON.stringify(LIBRARY);
  assert.equal(await read(`build: { lib: ${lib} }`), prefix);
  const client = `environments: { client: { build: { lib: ${lib} } } }`;
  assert.equal(await read(client), prefix);
  assert.equal(await read('build: {}'), undefined);
  assert.ok(fs.existsSync(file('vite.config.js')));
});

test('a watched build follows the name of the system', async (t) => {
  const made = project(t, 'one');
  const { file, write, config } = made;
  const second = await built(project(t, 'two'));
  const first = await built(made);
  const options = config();
  const watcher = await build({
    ...options,
    build: { ...options.build, watch: {} },
  });
  t.after(() => watcher.close());
  let ended = 0;
  watcher.on('event', ({ code, result }) => {
    if (code === 'END') ended += 1;
    return result?.close();
  });
  const until = async (ready) => {
    for (const end = Date.now() + 15000; !ready(); await delay(50))
      assert.ok(Date.now() < end, 'timed out');
  };
  const sheet = file('dist/pandamstyle/styles.css');
  const shown = () =>
    fs.existsSync(sheet) ? fs.readFileSync(sheet, 'utf8') : '';
  await until(() => ended > 0 && shown().includes(first));
  write('design.js', definition('two'));
  await until(() => shown().includes(second));
  assert.equal(prefixOf(shown()), second);
});
