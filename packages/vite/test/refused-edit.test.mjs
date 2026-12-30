/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #496: what an author reads after a refused edit is the cause of the refusal,
 * in the log of the server and in the page. #506: two quick saves end on the
 * last one.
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

const DESIGN = '/@id/__x00__pandamstyle:generated-design-system';
const OPAQUE = /PMS_INVALID_REVISION|requires a valid current revision/;
const source = (name, color) =>
  `import { create, token } from '../.pandamstyle/design.pandamstyle.js';
export const ${name} = create({ root: { color: token('colors.${color}') } });
`;
const definition = (ink, more = '') =>
  `export default { systemId: 'refused@1', tokens: { colors: {
  ink: { value: '${ink}', visibility: 'public' }, ${more}
} } };
`;
const unknown = (root, file, color) =>
  `PMS_UNKNOWN_TOKEN: Unknown token: colors.${color}. (${path.join(root, file)}:2:48)`;
const DANGLING =
  'PMS_UNKNOWN_TOKEN: A token references an undeclared token. ' +
  'Refused: token "colors.nowhere", at token "colors.bad".';

async function open(t, before = []) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-refused-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (relative) => path.join(root, relative);
  const write = (relative, text) => fs.writeFileSync(file(relative), text);
  fs.mkdirSync(file('src'));
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    file('node_modules'),
    'dir',
  );
  write('package.json', '{"type":"module"}');
  write('ds.js', definition('#123456'));
  write('src/a.js', source('a', 'ink'));
  write('src/b.js', source('b', 'ink'));
  write(
    'index.html',
    '<html><head></head><body><script type="module" src="/src/a.js"></script></body></html>',
  );
  const errors = [];
  const quiet = () => {};
  const server = await createServer({
    configFile: false,
    root,
    customLogger: {
      hasWarned: false,
      info: quiet,
      warn: quiet,
      warnOnce: quiet,
      clearScreen: quiet,
      hasErrorLogged: () => false,
      error: (message) => errors.push(message),
    },
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      ...before,
      pandamstyle({ definition: './ds.js', roots: ['src'], agent: false }),
    ],
  });
  t.after(() => server.close());
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  const until = async (predicate, what) => {
    for (const end = Date.now() + 8000; !(await predicate()); await delay(20))
      assert.ok(Date.now() < end, `timed out waiting for ${what}`);
  };
  const messages = [];
  const socket = new WebSocket(
    `${base.replace('http', 'ws')}/?token=${server.config.webSocketToken}`,
    'vite-hmr',
  );
  socket.onmessage = ({ data }) => messages.push(JSON.parse(data));
  t.after(() => socket.close());
  await until(() => messages.length > 0, 'the page connection');

  const get = async (url, accept = '*/*') => {
    const response = await fetch(base + url, { headers: { accept } });
    return { status: response.status, text: await response.text() };
  };
  // The stylesheet that a page loads now, by the link of its HTML.
  const pageCss = async () => {
    const { text } = await get('/', 'text/html');
    const [, href] = text.match(/href="([^"]*__pandamstyle\.css[^"]*)"/);
    const css = await get(href.replaceAll('&amp;', '&'));
    assert.equal(css.status, 200, css.text);
    return css.text;
  };
  const published = () =>
    fs.readFileSync(file('.pandamstyle/styles.css'), 'utf8');
  for (const url of ['/src/a.js', '/src/b.js', DESIGN])
    assert.equal((await get(url)).status, 200);
  // The scan of the watcher at the start is not what these tests are about.
  await until(
    () =>
      ['src', 'src/a.js', 'src/b.js', 'ds.js'].every((name) =>
        server.watcher._closers.has(file(name)),
      ),
    'the watcher',
  );
  const accepted = { css: await pageCss(), files: published() };

  /** Every message of the log and of the page has `cause`, and no other. */
  async function refused(cause, urls = ['/src/a.js', '/src/b.js']) {
    // Until the edit is taken, a request gives what was there before it.
    await until(async () => {
      const { status, text } = await get(urls[0]);
      return (
        status === 500 && text.includes(JSON.stringify(cause).slice(1, -1))
      );
    }, cause);
    errors.length = 0;
    messages.length = 0;
    for (const url of urls) {
      server.environments.client.moduleGraph.invalidateAll();
      const { status, text } = await get(url);
      assert.equal(status, 500, url);
      assert.ok(text.includes(JSON.stringify(cause).slice(1, -1)), text);
      assert.doesNotMatch(text, OPAQUE);
    }
    await until(
      () => messages.filter(({ type }) => type === 'error').length > 0,
      'the error of the page',
    );
    for (const { type, err } of messages)
      if (type === 'error') assert.equal(err.message, cause);
    assert.ok(errors.length >= urls.length, JSON.stringify(errors));
    for (const message of errors) {
      assert.ok(message.includes(cause), message);
      assert.doesNotMatch(message, OPAQUE);
      // The build prints no source text either.
      assert.doesNotMatch(message, /create\(|visibility/);
    }
    // What was accepted stays, on the disk and for a page that loads now.
    assert.equal(published(), accepted.files);
    assert.equal(await pageCss(), accepted.css);
  }

  async function corrected(expected) {
    await until(
      async () => (await get('/src/a.js')).status === 200,
      'the correction',
    );
    errors.length = 0;
    for (const url of ['/src/a.js', '/src/b.js', DESIGN])
      assert.equal((await get(url)).status, 200, url);
    assert.deepEqual(errors, []);
    await until(() => published().includes(expected), 'the publication');
    accepted.css = await pageCss();
    accepted.files = published();
    assert.ok(accepted.css.includes(expected));
    assert.ok(messages.some(({ type }) => type === 'full-reload'));
  }
  // The watcher of Vite drops a save that follows another one within 50 ms.
  const save = async (relative, text) => {
    await delay(200);
    if (text == null) fs.rmSync(file(relative));
    else write(relative, text);
  };
  /** The colour of the stylesheet that the open page was last told to load. */
  const told = async () => {
    const last = messages.findLast(
      ({ event }) => event === 'pandamstyle:css-update',
    );
    return last && (await get(last.data.href)).text;
  };
  return { file, server, pageCss, told, until, root, save, refused, corrected };
}

test('a refused source gives its own cause, then the next one, until it is correct', async (t) => {
  const { root, save, refused, corrected } = await open(t);
  await save('src/a.js', source('a', 'absent'));
  await refused(unknown(root, 'src/a.js', 'absent'));
  await save('src/a.js', source('a', 'other'));
  await refused(unknown(root, 'src/a.js', 'other'));
  await save('src/a.js', source('a', 'ink'));
  await corrected('#123456');
});

test('a refused definition gives its cause, also after a refused source', async (t) => {
  const { root, save, refused, corrected } = await open(t);
  const bad = "bad: { ref: 'colors.nowhere', visibility: 'public' },";
  await save('ds.js', definition('#123456', bad));
  await refused(DANGLING);
  await save('ds.js', definition('#654321'));
  await corrected('#654321');
  await save('src/a.js', source('a', 'absent'));
  await refused(unknown(root, 'src/a.js', 'absent'));
  await save('src/a.js', source('a', 'ink'));
  await corrected('#654321');
});

test('a module asked for the first time gives the cause that is in another file', async (t) => {
  const { root, save, refused, corrected } = await open(t);
  await save('src/c.js', source('c', 'absent'));
  // The generated design system is a read of the refused revision too.
  await refused(unknown(root, 'src/c.js', 'absent'), [
    '/src/b.js',
    '/src/c.js',
    DESIGN,
  ]);
  await save('src/c.js', null);
  await corrected('#123456');
});

// Vite's watcher drops a save that follows another one within 50 ms, so this
// test announces both by itself. The first definition saves the next one, and
// does not load before that second save has reached the plugins.
test('a save that comes while another one is taken is the one of the page', async (t) => {
  let announced = null;
  const { file, server, pageCss, told, until } = await open(t, [
    {
      name: 'sees-each-save',
      enforce: 'pre',
      handleHotUpdate: () => announced?.(),
    },
  ]);
  server.watcher.unwatch(file('ds.js'));
  const save = (text) => {
    fs.writeFileSync(file('ds.js'), text);
    server.watcher.emit('change', file('ds.js'));
  };
  const nextAnnounced = () => new Promise((resolve) => (announced = resolve));
  t.after(() => delete globalThis.saveNext);
  for (const [first, ink, more] of [
    ['#111111', '#222222'],
    ['#333333', '#444444', "bad: { ref: 'colors.nowhere' },"],
  ]) {
    let saves = 0;
    globalThis.saveNext = async () => {
      saves += 1;
      const reached = nextAnnounced();
      save(definition(ink));
      await reached;
      // The plugin after that one has the event before the next turn.
      await new Promise((resolve) => setImmediate(resolve));
    };
    save(
      definition(first, more).replace(
        /^export default (.*);\n$/s,
        'export default async () => { await globalThis.saveNext(); return $1; };\n',
      ),
    );
    await until(async () => (await told())?.includes(ink), ink);
    assert.equal(saves, 1);
    assert.ok((await pageCss()).includes(ink));
  }
});
