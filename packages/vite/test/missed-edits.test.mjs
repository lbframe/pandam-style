/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #597: an edit made while another file is refused. An open page has it after
 * the repair, by the same message of Vite: hot updates for modules that accept
 * them, one page load for the others. The page here does what the client of Vite
 * does with these messages.
 */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodeTest from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer, createServerModuleRunner } from 'vite';
import { pandamstyle } from '../src/index.js';

const test = (name, run) => nodeTest(name, { timeout: 60_000 }, run);
const NAMES = ['a', 'b', 'c'];
const ACCEPTS = 'import.meta.hot?.accept();\n';
const spacing = Object.fromEntries(
  ['sm', 'md', 'lg'].map((name, index) => [name, { value: `${index + 1}px` }]),
);

/**
 * `file` is the name of the module `b` without its extension. With a `query`, the
 * page alone loads it, as a script of the HTML: no covered source can add one.
 */
async function open(
  t,
  { accepts, file: special = 'b', query: added = '', base = '/sub/' },
) {
  const fileOf = (name) => (name === 'b' ? special : name);
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-missed-edits-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  // `text` is what a module says, `token` its style: `absent` is refused.
  const save = (name, text, token = 'sm') =>
    write(
      `src/${fileOf(name)}.js`,
      `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const styles = create({ box: { padding: token('spacing.${token}') } });
export const ${name} = ['${text}', props(styles.box).className];
${accepts ? ACCEPTS : ''}`,
    );
  fs.mkdirSync(path.join(root, 'src'));
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  write('package.json', '{"type":"module"}');
  write(
    'src/main.js',
    NAMES.filter((name) => name !== 'b' || added === '')
      .map(
        (name) =>
          `export { ${name} } from ${JSON.stringify(`./${fileOf(name)}.js`)};\n`,
      )
      .join(''),
  );
  // The page loads this one too. No module of `src` imports it.
  write('plain.js', ACCEPTS);
  for (const name of NAMES) save(name, 'first');
  const server = await createServer({
    configFile: false,
    root,
    base,
    cacheDir: path.join(root, 'cache'),
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0 },
    environments: { edge: { consumer: 'server' } },
    plugins: [
      pandamstyle({
        definition: { systemId: 'missed-edits', tokens: { spacing } },
        roots: ['src'],
        agent: false,
      }),
    ],
  });
  t.after(() => server.close());
  await server.listen();
  if (!server.watcher._readyEmitted) await once(server.watcher, 'ready');
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const get = async (name, query = '') => {
    const file = name === 'plain' ? 'plain.js' : `src/${fileOf(name)}.js`;
    const own = name === 'b' ? added : '';
    // `fetch` encodes as a browser does, and neither encodes a `%`.
    const address = `${base}${file}`.replaceAll('%', '%25');
    const answer = await fetch(
      origin +
        address +
        [query, own].filter(Boolean).join('&').replace(/&\?/, '&'),
    );
    const text = await answer.text();
    // Without the addresses of Vite, which have the time of an update.
    return answer.ok ? text.replace(/[?&]t=\d+|^\/\/# source.*$/gm, '') : null;
  };
  const until = async (holds, what) => {
    for (const end = Date.now() + 15_000; !(await holds()); await delay(20))
      assert.ok(Date.now() < end, `timed out waiting for ${what}`);
  };

  // The page. `held` stops it before it asks for anything.
  const page = {};
  const heard = [];
  let held = Promise.resolve();
  let work = Promise.resolve();
  const load = async () => {
    await get('main');
    for (const name of NAMES) page[name] = await get(name);
    await get('plain');
  };
  await load();
  const { hot } = server.environments.client;
  const send = hot.send.bind(hot);
  hot.send = (...message) => {
    const [{ type, updates = [] }] = message;
    const query = `?t=${updates[0]?.timestamp}`;
    const names = [
      ...new Set(
        updates.map((one) => {
          const name = path.basename(one.path.split('?')[0], '.js');
          return name === special ? 'b' : name;
        }),
      ),
    ];
    if (type === 'full-reload') heard.push('load');
    if (type === 'update') heard.push(names.sort().join(' '));
    work = work.then(async () => {
      await held;
      if (type === 'full-reload') await load();
      // An update that has no answer leaves the module that the page has.
      for (const name of names)
        page[name] = (await get(name, query)) ?? page[name];
    });
    return send(...message);
  };
  const edge = createServerModuleRunner(server.environments.edge, {
    hmr: { logger: false },
  });
  t.after(() => edge.close());
  const onServer = async (load) => {
    const { a, b, c } = await load();
    return added === '' ? { a, b, c } : { a, c };
  };
  const servers = {
    ssr: () => onServer(() => server.ssrLoadModule('/src/main.js')),
    edge: () => onServer(() => edge.import('/src/main.js')),
  };
  const { a: first } = await servers.ssr();
  await servers.edge();
  await delay(300);
  return {
    write,
    save,
    heard,
    get,
    refused: () => until(async () => (await get('b')) === null, 'the refusal'),
    accepted: () => until(async () => (await get('b')) !== null, 'the repair'),
    /** The watcher has told of a save, and the page has asked for its part. */
    async quiet() {
      await delay(400);
      await work;
    },
    hold() {
      let release;
      held = new Promise((resolve) => (release = resolve));
      return release;
    },
    /** The page and both servers have each module as it is now. */
    async isCurrent(texts, token = 'sm') {
      const now = {};
      for (const name of NAMES) now[name] = await get(name);
      assert.deepEqual(page, now);
      for (const [name, load] of Object.entries(servers)) {
        const seen = await load();
        for (const [module, [text, className]] of Object.entries(seen)) {
          assert.equal(text, texts[module] ?? 'first', `${name}: ${module}`);
          assert.equal(
            className === first[1],
            module !== 'b' || token === 'sm',
            `${name}: the style of ${module}`,
          );
        }
      }
    },
  };
}

for (const accepts of [true, false]) {
  const kind = accepts ? 'modules that accept updates' : 'other modules';
  const told = (names) => [accepts ? names : 'load'];

  for (const [what, text, token] of [
    ['a text', 'second', 'sm'],
    ['a style', 'first', 'lg'],
  ])
    for (const repaired of ['first', 'second'])
      test(`${what} edited during a refusal is on the page after the repair to ${repaired === 'first' ? 'the same' : 'other'} bytes, ${kind}`, async (t) => {
        const host = await open(t, { accepts });
        host.save('a', 'first', 'absent');
        await host.refused();
        host.save('b', text, token);
        await host.quiet();
        assert.deepEqual(host.heard, []);
        host.save('a', repaired);
        await host.accepted();
        await host.quiet();
        assert.deepEqual(host.heard, told('a b'));
        await host.isCurrent({ a: repaired, b: text }, token);
      });

  test(`an edit that is taken back during the refusal is not told, ${kind}`, async (t) => {
    const host = await open(t, { accepts });
    host.save('a', 'first', 'absent');
    await host.refused();
    host.save('b', 'second');
    host.save('c', 'second');
    await host.quiet();
    host.save('b', 'first');
    await host.quiet();
    host.save('a', 'second');
    await host.accepted();
    await host.quiet();
    assert.deepEqual(host.heard, told('a c'));
    await host.isCurrent({ a: 'second', c: 'second' });
  });

  test(`a file that is refused again before the page asked for the edit, ${kind}`, async (t) => {
    const host = await open(t, { accepts });
    host.save('a', 'first', 'absent');
    await host.refused();
    host.save('b', 'second');
    await host.quiet();
    const release = host.hold();
    host.save('a', 'second');
    await host.accepted();
    await delay(300);
    host.save('a', 'second', 'absent');
    await host.refused();
    release();
    await host.quiet();
    host.heard.length = 0;
    host.save('a', 'third');
    await host.accepted();
    await host.quiet();
    assert.deepEqual(host.heard, told('a b'));
    // It is told once.
    host.heard.length = 0;
    host.save('c', 'second');
    await host.quiet();
    assert.deepEqual(host.heard, told('c'));
    await host.isCurrent({ a: 'third', b: 'second', c: 'second' });
  });

  test(`an edit without a refusal is told alone, also after one, ${kind}`, async (t) => {
    const host = await open(t, { accepts });
    host.save('b', 'second');
    await host.quiet();
    assert.deepEqual(host.heard, told('b'));
    host.save('a', 'first', 'absent');
    await host.refused();
    host.save('c', 'second');
    await host.quiet();
    host.save('a', 'first');
    await host.accepted();
    await host.quiet();
    host.heard.length = 0;
    host.save('b', 'third');
    await host.quiet();
    assert.deepEqual(host.heard, told('b'));
    await host.isCurrent({ b: 'third', c: 'second' });
  });
}

// #612: a page asks for a module by its address, not by the name of its file.
for (const [what, options] of [
  ['with a space', { file: 'b x' }],
  ['with an accent', { file: 'bé' }],
  ['in another script', { file: '日本' }],
  ['of a route', { file: '[...b]' }],
  ['with signs', { file: "(b)&+=,;@$'x" }],
  ['with a percent sign', { file: 'b%20x', query: '?v=1' }],
  ['with a query', { query: '?v=1' }],
  ['with a space and a query', { file: 'b x', query: '?v=é' }],
  ['below a base with a space', { base: '/my é/' }],
])
  test(`a file ${what} that is refused again before the page asked for it`, async (t) => {
    const host = await open(t, { ...options, accepts: true });
    host.save('a', 'first', 'absent');
    await host.refused();
    host.save('b', 'second');
    await host.quiet();
    const release = host.hold();
    host.save('a', 'second');
    await host.accepted();
    await delay(300);
    host.save('a', 'second', 'absent');
    await host.refused();
    release();
    await host.quiet();
    host.heard.length = 0;
    host.save('a', 'third');
    await host.accepted();
    await host.quiet();
    assert.deepEqual(host.heard, ['a b']);
    await host.isCurrent({ a: 'third', b: 'second' });
  });

test('a file that is not of PandamStyle is told by Vite alone', async (t) => {
  const host = await open(t, { accepts: true });
  host.write('plain.js', `${ACCEPTS}}{`);
  await host.quiet();
  host.save('b', 'second');
  await host.quiet();
  assert.deepEqual(host.heard, ['plain', 'b']);
});
