/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #560: a definition that does not load, and the files that only a run of it
 * can name. The load holds the queue of the plugin, so whatever it asks for must
 * not wait for that queue. A page and a test have the cause, never the last
 * value that worked.
 */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodeTest from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer } from 'vite';

import { pandamstyle } from '../src/index.js';

const HTML = '<html><head></head><body></body></html>';
const PAGE = `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ a: { padding: token('spacing.gap') } });
export const { className } = props(s.a);
`;
const system = (load, use = 'gap') => `${load}
export default { systemId: 'faults@1', tokens: { spacing: { gap: { value: ${use} } } } };
`;
const FILES = {
  'package.json': '{"type":"module"}',
  'index.html': HTML,
  'design/system.js': system("import { gap } from './scale.js';"),
  'design/scale.js': "export const gap = '16px';\n",
  'src/a.js': PAGE,
};

function project(t, files = FILES) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-faults-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, text) => {
    const target = path.join(root, name);
    if (text == null) return fs.rmSync(target, { force: true });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  };
  for (const [name, text] of Object.entries(files)) write(name, text);
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  return { root, write };
}

/** `host`: a development server, or the server of a test run. */
const HOSTS = ['vite dev', 'Vitest'];
const options = (root, host) => ({
  configFile: false,
  root,
  logLevel: 'silent',
  plugins: [
    pandamstyle({
      definition: './design/system.js',
      roots: ['src'],
      agent: false,
    }),
  ],
  ...(host === 'Vitest'
    ? {
        environments: { __vitest__: {} },
        server: { middlewareMode: true, hmr: false, ws: false },
      }
    : { server: { host: '127.0.0.1', port: 0 } }),
});

/** What a page or a test has: its class and its stylesheet, or the cause. */
async function read(server, host) {
  try {
    const { className } = await server.ssrLoadModule('/src/a.js');
    const css =
      host === 'Vitest'
        ? (await server.ssrLoadModule('/.pandamstyle/styles.css?inline'))
            .default
        : fs.readFileSync(
            path.join(server.config.root, '.pandamstyle/styles.css'),
            'utf8',
          );
    return { className, gap: css.match(/:(\d+px);/)?.[1] };
  } catch ({ message }) {
    return { message };
  }
}

// Two answers of one server never compare by the text of a cause.
const verdict = ({ message, ...seen }) =>
  message == null
    ? JSON.stringify(seen)
    : message.startsWith('PMS_FORBIDDEN_VALUE')
      ? 'refused'
      : 'does not load';

async function open(t, host, files) {
  const { root, write } = project(t, files);
  const server = await createServer(options(root, host));
  // A server that waits for itself never closes (#428).
  const close = async () => {
    const end = new AbortController();
    const late = delay(5000, 'late', { signal: end.signal }).catch(() => {});
    const first = await Promise.race([server.close(), late]);
    end.abort();
    assert.notEqual(first, 'late', `${host}: the server does not close`);
  };
  t.after(close);
  if (host === 'vite dev') await server.listen();
  if (!server.watcher._readyEmitted) await once(server.watcher, 'ready');
  const state = async () => {
    const seen = await Promise.race([
      read(server, host),
      delay(5000, { message: 'no answer in 5 s' }, { ref: false }),
    ]);
    return seen;
  };
  return {
    root,
    server,
    close,
    state,
    // Resolves at the event of the save. Vite's watcher drops a save that
    // follows another one at once, so save again until it names the file.
    async save(name, text) {
      const target = path.join(root, name);
      const named = new Set();
      const listen = (_event, file) => named.add(file);
      await delay(60);
      server.watcher.on('all', listen);
      write(name, text);
      for (const end = Date.now() + 5000; !named.has(target); ) {
        assert.ok(Date.now() < end, `the watcher never named ${name}`);
        await delay(20);
        if (!named.has(target) && text != null) write(name, text);
      }
      server.watcher.off('all', listen);
    },
    /** A test has the state after the save at once, and a page has it soon. */
    async until(right, what) {
      let seen;
      for (
        const end = Date.now() + (host === 'Vitest' ? 0 : 10_000);
        ;
        await delay(20)
      ) {
        seen = await state();
        if (right(seen)) return seen;
        if (Date.now() >= end) break;
      }
      assert.fail(`${host}, ${what}: ${JSON.stringify(seen)}`);
    },
  };
}
const has =
  (value) =>
  ({ gap }) =>
    gap === `${value}px`;
const fails =
  (...parts) =>
  ({ message }) =>
    message?.startsWith('PMS_INVALID_DEFINITION: ') &&
    parts.every((part) => message.includes(part));
const gap = (value) => `export const gap = '${value}px';\n`;

// The random test starts this file once for each edit, with the project of it: a
// new process that says what it has, and holds no test.
const [, , given] = process.argv;
const test = given == null ? nodeTest : () => {};
async function answer(root) {
  const seen = await createServer(options(root, 'Vitest')).then(
    (server) => read(server, 'Vitest'),
    ({ message }) => ({ message }),
  );
  process.stdout.write(JSON.stringify(seen), () => process.exit(0));
}
if (given != null) void answer(given);

for (const host of HOSTS) {
  test(`${host}: an import without a file gives its cause, and any correction`, async (t) => {
    const { save, until } = await open(t, host);
    await until(has(16), 'the start');
    await save('design/scale.js', "export { gap } from './late.js';\n");
    await until(fails('./late.js', '(design/scale.js'), 'a missing module');
    await save('src/a.js', `${PAGE}// Saved again.\n`);
    await until(fails('./late.js'), 'a save of the page');
    await save('design/late.js', gap(17));
    await until(has(17), 'the module that comes');
    await save('design/late.js', null);
    await until(fails('./late.js', '(design/scale.js'), 'a module that goes');
    await save('design/scale.js', gap(18));
    await until(has(18), 'the file as it was');
    await save('design/system.js', system("import { gap } from './no.js';"));
    await until(fails('./no.js', '(design/system.js'), 'the definition');
    await save('design/system.js', FILES['design/system.js']);
    await until(has(18), 'the definition as it was');
    // A name without an extension, or the directory of a module.
    await save('design/scale.js', "export { gap } from './sizes';\n");
    await until(fails('./sizes'), 'a missing directory');
    await save('design/sizes/index.ts', gap(19));
    await until(has(19), 'the directory that comes');
  });

  // #428: the load of the definition waited for the operation that started it,
  // and the close of the server waited for both.
  for (const saved of ['after its module', 'before its module', 'alone'])
    test(`${host}: a definition with a missing import is taken, and the server closes, ${saved}`, async (t) => {
      const { close, save, until } = await open(t, host);
      await until(has(16), 'the start');
      const late = system("import { gap } from './late.js';");
      await save('design/system.js', late);
      await until(fails('./late.js', '(design/system.js'), 'the definition');
      if (saved === 'after its module') await save('design/late.js', gap(17));
      if (saved !== 'alone')
        await save('design/system.js', `${late}// Saved again.\n`);
      if (saved === 'before its module') {
        await until(fails('./late.js'), 'the definition again');
        await save('design/late.js', gap(17));
      }
      if (saved !== 'alone') await until(has(17), 'the new definition');
      await close();
    });

  test(`${host}: the server closes during a load that never ends`, async (t) => {
    const { close, save, until } = await open(t, host);
    await until(has(16), 'the start');
    await save(
      'design/system.js',
      system('await new Promise(() => {});', "'17px'"),
    );
    // The load has begun, and holds the queue of the plugin.
    await delay(300);
    await close();
  });

  test(`${host}: text that is wrong and a definition that throws give the cause and the file`, async (t) => {
    const { save, until } = await open(t, host);
    await until(has(16), 'the start');
    let value = 16;
    for (const name of ['design/scale.js', 'design/system.js']) {
      await save(name, `\n${FILES[name]}}\n`);
      await until(fails('invalid JS syntax', `(${name}:`), `${name}, syntax`);
      await save(name, FILES[name]);
      await until(has(16), `${name}, its correction`);
      await save(name, `\nthrow new Error('no value');\n${FILES[name]}`);
      await until(fails('no value', `(${name}:2:`), `${name} that throws`);
      await save(name, FILES[name]);
      await until(has(16), `${name}, its correction`);
      // After a refused revision too.
      await save('design/scale.js', gap(' '));
      await until(
        ({ message }) => message?.startsWith('PMS_FORBIDDEN_VALUE'),
        'a refused value',
      );
      await save(name, "throw new Error('no value');\n");
      await until(fails('no value', `(${name}:1:`), `${name} that throws`);
      await save('design/system.js', FILES['design/system.js']);
      await save('design/scale.js', gap((value += 1)));
      await until(has(value), 'the correction of both');
      await save('design/scale.js', FILES['design/scale.js']);
      await until(has(16), 'the start again');
    }
  });

  for (const [what, load] of [
    [
      'a pattern',
      "const n = 'scale';\nconst { gap } = await import(`./${n}.js`);",
    ],
    ['a variable', "const n = './scale.js';\nconst { gap } = await import(n);"],
    [
      'an address',
      "const n = new URL('./scale.js', import.meta.url).href;\nconst { gap } = await import(n);",
    ],
  ])
    test(`${host}: an import that is computed from ${what} is followed`, async (t) => {
      const { save, until } = await open(t, host, {
        ...FILES,
        'design/system.js': system(load),
      });
      await until(has(16), 'the start');
      await save('design/scale.js', gap(17));
      await until(has(17), 'an edit of the module');
      await save('design/system.js', system(`${load}\n// Saved again.`));
      await until(has(17), 'an edit of the definition');
      await save('design/scale.js', "throw new Error('no value');\n");
      await until(fails('no value', '(design/scale.js:1:'), 'a throw');
      await save('design/scale.js', gap(18));
      await until(has(18), 'its correction');
    });
}

test('a page shows why the definition does not load, and comes back', async (t) => {
  const { save, server, until } = await open(t, 'vite dev');
  await until(has(16), 'the start');
  const { port } = server.httpServer.address();
  const origin = `127.0.0.1:${port}`;
  const messages = [];
  const socket = new WebSocket(
    `ws://${origin}/?token=${server.config.webSocketToken}`,
    'vite-hmr',
  );
  socket.onmessage = ({ data }) => messages.push(JSON.parse(data));
  t.after(() => socket.close());
  const message = async (right, what) => {
    for (const end = Date.now() + 10_000; !messages.some(right); ) {
      assert.ok(Date.now() < end, `${what}: ${JSON.stringify(messages)}`);
      await delay(20);
    }
  };
  await message(({ type }) => type === 'connected', 'no connection');
  const get = async (url) => {
    const signal = AbortSignal.timeout(5000);
    const response = await fetch(`http://${origin}${url}`, { signal }).catch(
      ({ message: reason }) => assert.fail(`${url} has no answer: ${reason}`),
    );
    return { status: response.status, text: await response.text() };
  };
  assert.equal((await get('/src/a.js')).status, 200);
  for (const [name, text, cause] of [
    ['design/scale.js', "export { gap } from './late.js';\n", './late.js'],
    ['design/scale.js', `${gap(16)}}\n`, 'invalid JS syntax'],
    ['design/system.js', "throw new Error('no value');\n", 'no value'],
  ]) {
    messages.length = 0;
    await save(name, text);
    // The page that is open, then one that opens now.
    await message(
      ({ type, err }) =>
        type === 'error' &&
        err.message.includes(cause) &&
        err.message.includes(`(${name}`),
      `the open page has no ${cause}`,
    );
    for (const url of [
      '/src/a.js',
      '/@id/__x00__pandamstyle:generated-design-system',
    ]) {
      const { status, text: body } = await get(url);
      assert.equal(status, 500, `${url} hides ${cause}`);
      assert.match(body, /PMS_INVALID_DEFINITION/);
      assert.ok(body.includes(cause), body);
    }
    // It would be refused, and one that a server renders has no way back.
    await delay(100);
    assert.ok(
      messages.every(({ type }) => type !== 'full-reload'),
      'the open page loads again for a refusal',
    );
    messages.length = 0;
    await save(name, FILES[name]);
    await message(
      ({ type }) => type === 'full-reload',
      'the page stays broken',
    );
    await until(has(16), `the correction of ${cause}`);
  }
  // Vite tells its plugins of no file that goes.
  messages.length = 0;
  await save('design/scale.js', null);
  await message(
    ({ type, err }) => type === 'error' && err.message.includes('./scale.js'),
    'the open page has no missing module',
  );
  await save('design/scale.js', gap(16));
  await until(has(16), 'the module that comes back');
  // A value that is refused is another cause, and the page has to ask for it.
  await save('design/scale.js', `${gap(16)}}\n`);
  await until(fails('invalid JS syntax'), 'wrong syntax');
  messages.length = 0;
  await save('design/scale.js', gap(' '));
  await message(
    ({ type }) => type === 'full-reload',
    'the page has the old cause',
  );
  assert.match((await get('/src/a.js')).text, /PMS_FORBIDDEN_VALUE/);
});

test('an edit that leaves the definition as it is keeps the state of the page', async (t) => {
  const shared = (more) => `export const gap = '16px';
export const label = '${more}';
if (import.meta.hot) import.meta.hot.accept();
`;
  const { save, server, state, until } = await open(t, 'vite dev', {
    ...FILES,
    'design/system.js': system("import { gap } from '../src/shared.js';"),
    'src/shared.js': shared('one'),
  });
  await until(has(16), 'the start');
  const { hot } = server.environments.client;
  const messages = [];
  const { send } = hot;
  hot.send = (...args) => {
    messages.push(typeof args[0] === 'string' ? { type: args[0] } : args[0]);
    return send.apply(hot, args);
  };
  const ask = () =>
    server.environments.client.transformRequest('/src/shared.js');
  await ask();
  // What the page was told, once it has a message of `type` and what follows it.
  const told = async (type) => {
    for (const end = Date.now() + 10_000; Date.now() < end; await delay(20))
      if (messages.some((message) => message.type === type)) break;
    await delay(100);
    return messages
      .map((message) => message.type)
      .filter((name) => ['update', 'full-reload', 'error'].includes(name));
  };
  await save('src/shared.js', shared('two'));
  assert.deepEqual(await told('update'), ['update']);
  assert.match((await ask()).code, /two/);
  // A comment in the definition is no change of it either.
  messages.length = 0;
  await save(
    'design/system.js',
    `${system("import { gap } from '../src/shared.js';")}// Note.\n`,
  );
  // It says nothing of the note: the value after it is the only message.
  await delay(500);
  await save('src/shared.js', shared('three').replace('16px', '17px'));
  assert.deepEqual(await told('full-reload'), ['full-reload']);
  await until(has(17), 'an edit of the value');
  assert.match((await ask()).code, /three/);
  assert.equal((await state()).gap, '17px');
});

/** Seeded, so that a failure comes back. */
function random(seed) {
  let state = seed;
  return (size) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * size);
  };
}

// Each file of the definition, right or wrong in one way. A page can import the
// last one too: it is in a source root.
const KINDS = {
  right: 3,
  missing: 1,
  gone: 1,
  syntax: 1,
  throw: 1,
  refused: 1,
};
const CHOICES = Object.entries(KINDS).flatMap(([kind, times]) =>
  Array(times).fill(kind),
);
const PARTS = {
  'design/system.js': (from, space) =>
    system(
      `import { gap } from '${from ?? './scale.js'}';`,
      space ? "gap.replace('px', ' px')" : 'gap',
    ),
  'design/scale.js': (from, space, value) =>
    `import { unit } from '${from ?? '../src/unit.js'}';\nexport const gap = '${value}${space}' + unit;\n`,
  'src/unit.js': (from, space) =>
    `${from == null ? '' : `import '${from}';\n`}export const unit = '${space}px';\n`,
};
function wrote(name, kind, value) {
  if (kind === 'gone') return null;
  const text = PARTS[name](
    kind === 'missing' ? './none.js' : null,
    kind === 'refused' ? ' ' : '',
    value,
  );
  if (kind === 'syntax') return `${text}}\n`;
  return kind === 'throw' ? `throw new Error('no value');\n${text}` : text;
}

function randomEdits(count, seed) {
  const next = random(seed);
  const names = Object.keys(PARTS);
  const files = { ...FILES };
  for (const name of names) files[name] = wrote(name, 'right', 16);
  const start = { ...files };
  const wrong = new Set();
  const edits = [];
  while (edits.length < count) {
    // Often a correction, so that right states come back.
    const [broken] = wrong;
    const corrects = broken != null && next(2) === 0;
    const name = corrects ? broken : names[next(names.length)];
    const kind = corrects ? 'right' : CHOICES[next(CHOICES.length)];
    const text = wrote(name, kind, 17 + edits.length);
    if (files[name] === text) continue;
    if (kind === 'right') wrong.delete(name);
    else wrong.add(name);
    files[name] = text;
    edits.push({ name, kind, text, files: { ...files } });
  }
  return { start, edits };
}

test('after each of 60 random edits a page and a test have what a new process has', async (t) => {
  const seed = Number(process.env.PMS_FAULT_SEED ?? 560);
  const { start, edits } = randomEdits(60, seed);
  const run = promisify(execFile);
  const queue = edits.map((edit) => ({
    edit,
    root: project(t, edit.files).root,
  }));
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let entry = queue.shift(); entry != null; entry = queue.shift()) {
        const { stdout } = await run(
          process.execPath,
          [fileURLToPath(import.meta.url), entry.root],
          { env: { ...process.env, NODE_TEST_CONTEXT: '' }, timeout: 60_000 },
        );
        entry.edit.expected = verdict(JSON.parse(stdout));
      }
    }),
  );
  const answers = edits.map(({ expected }) => expected);
  for (const answer of ['refused', 'does not load'])
    assert.ok(answers.filter((entry) => entry === answer).length > 0, answer);
  assert.ok(new Set(answers).size > 8, `${new Set(answers).size} answers`);

  await Promise.all(
    HOSTS.map(async (host) => {
      const { save, until } = await open(t, host, start);
      await until(has(16), 'the start');
      for (const [index, { name, kind, text, expected }] of edits.entries()) {
        await save(name, text);
        await until(
          (seen) => verdict(seen) === expected,
          `seed ${seed}, edit ${index}, ${kind} in ${name}, not ${expected}`,
        );
      }
    }),
  );
});
