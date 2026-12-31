/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #594: a save that the watcher gives no event for, a package that goes and
 * comes back, and a change of the design system that a refused source holds up.
 * Each of them ends as a server that starts then, with one load of the page.
 */

import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import nodeTest from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { pandamstyle } from '../src/index.js';
import {
  edit,
  install,
  project as consumer,
} from '../../compiler/__tests__/pandamstyle/design-packages-consumer.mjs';

const DESIGN = '/.pandamstyle/design.pandamstyle.js';
const PAGE = '/src/main.js';
const LOADS = 'pandamstyle.test.late-saves';
// A package that is installed at the start of the load is one that changed.
const PAST_TICK = 1000;
const test = (name, run) => nodeTest(name, { timeout: 60_000 }, run);

async function open(t, root) {
  const plugin = pandamstyle({
    definition: './design.js',
    roots: ['src'],
    agent: false,
  });
  const { handleHotUpdate } = plugin;
  let updates = 0;
  plugin.handleHotUpdate = async function (...args) {
    try {
      return await handleHotUpdate.apply(this, args);
    } finally {
      updates += 1;
    }
  };
  const server = await createServer({
    configFile: false,
    root,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0 },
    environments: { edge: { consumer: 'server' } },
    plugins: [plugin],
  });
  let closing = null;
  const close = () => (closing ??= server.close());
  t.after(close);
  await server.listen();
  if (!server.watcher._readyEmitted) await once(server.watcher, 'ready');
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const get = async (url, accept = '*/*') => {
    const answer = await fetch(new URL(url, origin), { headers: { accept } });
    return { status: answer.status, text: await answer.text() };
  };
  const changes = [];
  server.watcher.on('change', (file) =>
    changes.push(path.relative(root, file)),
  );
  const reloads = [];
  const faults = [];
  const publications = [];
  const { hot } = server.environments.client;
  const send = hot.send.bind(hot);
  hot.send = (...message) => {
    if (message[0]?.type === 'full-reload') reloads.push(message[0]);
    if (message[0]?.type === 'error') faults.push(message[0]);
    if (message[0] === 'pandamstyle:css-update') publications.push(message[1]);
    return send(...message);
  };
  const until = async (holds, text) => {
    for (const end = Date.now() + 15_000; !(await holds()); await delay(20))
      assert.ok(Date.now() < end, `timed out waiting for ${text}`);
  };
  const serves = async () => (await get(PAGE)).status === 200;
  return {
    server,
    changes,
    reloads,
    faults,
    publications,
    get,
    until,
    close,
    updates: () => updates,
    served: () => until(serves, 'the page'),
    refused: (text = 'the refusal') =>
      until(async () => !(await serves()), text),
    /** What the page and the other environments get, and what is on the disk. */
    async state() {
      // The addresses of Vite have the time of an update.
      const plain = (text) =>
        text
          .replace(/[?&]t=\d+/g, '')
          .replace(/^\/\/# sourceMappingURL.*$/gm, '');
      const page = await get('/', 'text/html');
      const [, sheet] = page.text.match(
        /href="([^"]*__pandamstyle\.css[^"]*)"/,
      );
      const seen = { css: (await get(sheet.replaceAll('&amp;', '&'))).text };
      for (const url of [PAGE, '/src/late.js', '/src/alias.js', DESIGN]) {
        const answer = await get(url);
        seen[url] = [answer.status, plain(answer.text)];
        for (const name of ['ssr', 'edge'])
          seen[`${name} ${url}`] = plain(
            (await server.environments[name].transformRequest(url)).code,
          );
      }
      const [, own] = seen['/src/late.js'][1].match(
        /from "([^"]*generated-design-system)"/,
      );
      seen.design = plain((await get(own)).text);
      for (const name of ['design.pandamstyle.js', 'styles.css'])
        seen[name] = plain(
          fs.readFileSync(path.join(root, '.pandamstyle', name), 'utf8'),
        );
      seen.artifacts = fs.readFileSync(
        path.join(root, '.pandamstyle/artifacts.json'),
        'utf8',
      );
      return seen;
    },
  };
}

const page = (from) => `import { props, recipes, themes } from '${from}';
const size = location.hash.slice(1) || 'md';
export const { className } = props(
  recipes['brand.button']({ size }),
  themes['brand.dark'],
);
`;

async function start(t, { prepare = () => {}, ...options } = {}) {
  const made = consumer(t, { ...options, hosts: ['vite'] });
  // Two pages that hold the generated module: by its place, and by a name that
  // Vite alone resolves.
  fs.writeFileSync(made.file('src/late.js'), page(`..${DESIGN}`));
  fs.writeFileSync(made.file('src/alias.js'), page('#design'));
  fs.writeFileSync(
    made.file('package.json'),
    JSON.stringify({ type: 'module', imports: { '#design': `.${DESIGN}` } }),
  );
  prepare(made);
  await delay(PAST_TICK);
  const host = await open(t, made.file());
  await host.state();
  host.reloads.length = 0;
  return {
    ...made,
    ...host,
    async asCleanStart() {
      const seen = await host.state();
      await host.close();
      const clean = await open(t, made.file());
      assert.deepEqual(seen, await clean.state());
      await clean.close();
    },
  };
}

const BROKEN = ["'brand.logo'", "'brand.none'"];

/**
 * From here on the watcher drops the changes of `file`, as it does for 50 ms
 * after an event. The time stands still, so a slow machine changes nothing.
 */
function dropChanges(t, { watcher }, file) {
  const real = watcher._throttle;
  const dropped = [];
  t.mock.method(watcher, '_throttle', function (kind, name, ...rest) {
    if (kind !== 'change' || name !== file)
      return real.call(this, kind, name, ...rest);
    dropped.push(name);
    return false;
  });
  return dropped;
}
const holdClock = (t) => {
  const now = performance.now();
  t.mock.method(performance, 'now', () => now);
};

for (const [name, target, from, to] of [
  ['a definition', 'design.js', 'export default {', 'export default {{'],
  ['a source', 'src/main.js', ...BROKEN],
])
  test(`${name} is broken, and its repair has no event`, async (t) => {
    const host = await start(t);
    const file = host.file(target);
    holdClock(t);
    edit(file, from, to);
    await host.refused();
    const dropped = dropChanges(t, host.server, file);
    edit(file, to, from);
    await host.served();
    assert.ok(dropped.length > 0);
    assert.equal(host.reloads.length, 1);
    await host.asCleanStart();
  });

test('the second save of a valid source, and of a file of a package, has no event', async (t) => {
  const host = await start(t, { linked: true });
  holdClock(t);
  for (const [file, first, second, third] of [
    [host.file(PAGE), "size: 'md'", "size: 'sm'", 'size: undefined'],
    [path.join(host.at.brand, 'files/logo.svg'), '#0af', '#0bf', '#0cf'],
  ]) {
    const { css, [PAGE]: before } = await host.state();
    edit(file, first, second);
    await host.until(async () => {
      const seen = await host.state();
      return seen.css !== css || seen[PAGE][1] !== before[1];
    }, 'the first save');
    const settled = await host.state();
    dropChanges(t, host.server, file);
    edit(file, second, third);
    await host.until(async () => {
      const seen = await host.state();
      return seen.css !== settled.css || seen[PAGE][1] !== settled[PAGE][1];
    }, 'the second save');
    host.server.watcher._throttle.mock.restore();
  }
  await host.asCleanStart();
});

test('a save of the same definition ends a refusal, and alone does nothing', async (t) => {
  const host = await start(t);
  const file = host.file(PAGE);
  const save = async () => {
    const before = host.updates();
    const text = fs.readFileSync(host.file('design.js'));
    fs.writeFileSync(host.file('design.js'), text);
    await host.until(() => host.updates() > before, 'the update');
  };
  edit(file, ...BROKEN);
  await host.refused();
  // Nothing at all tells of the repair.
  const { emit } = host.server.watcher;
  const quiet = t.mock.method(host.server.watcher, 'emit', function (...args) {
    return args.some((arg) => `${arg}`.endsWith('main.js'))
      ? false
      : emit.apply(this, args);
  });
  edit(file, ...BROKEN.toReversed());
  await host.until(() => quiet.mock.callCount() > 0, 'the watcher');
  await save();
  await host.served();
  quiet.mock.restore();
  assert.ok(host.reloads.length > 0);
  await delay(300);
  host.reloads.length = 0;
  await save();
  assert.equal(host.reloads.length, 0);
  await host.asCleanStart();
});

test('a save has one load of the page, however many events it has', async (t) => {
  const host = await start(t);
  const file = host.file(PAGE);
  const save = async (from, to) => {
    const before = host.reloads.length;
    edit(file, from, to);
    await host.until(() => host.reloads.length > before, 'the page load');
  };
  await save("size: 'md'", "size: 'sm'");
  // The generated module is what it was.
  const { moduleGraph } = host.server.environments.client;
  const design = moduleGraph.getModuleById(
    '\0pandamstyle:generated-design-system',
  );
  assert.ok(design.transformResult);
  const before = host.updates();
  host.server.watcher.emit('change', file);
  await host.until(() => host.updates() > before, 'the second event');
  assert.equal(host.reloads.length, 1);
  // The watcher has an event for a save that comes later, and for the end of
  // the file.
  await delay(400);
  host.changes.length = 0;
  await save("size: 'sm'", "size: 'md'");
  await delay(200);
  assert.deepEqual(host.changes, ['src/main.js']);
  assert.equal(host.reloads.length, 2);
  holdClock(t);
  await save("size: 'md'", "size: 'sm'");
  host.changes.length = 0;
  const gone = once(host.server.watcher, 'unlink');
  fs.rmSync(file);
  await gone;
  assert.deepEqual(host.changes, []);
});

test('a file that is written again as it is loads no page', async (t) => {
  const host = await start(t);
  const file = host.file(PAGE);
  holdClock(t);
  edit(file, "size: 'md'", "size: 'sm'");
  await host.until(() => host.reloads.length > 0, 'the page load');
  const dropped = dropChanges(t, host.server, file);
  const before = host.updates();
  fs.utimesSync(file, new Date(), new Date());
  await host.until(() => host.updates() > before, 'the event');
  await delay(200);
  assert.ok(dropped.length > 0);
  assert.deepEqual(host.changes, ['src/main.js', 'src/main.js']);
  assert.equal(host.reloads.length, 1);
});

test('a file that is not of PandamStyle has the events of Vite alone', async (t) => {
  const host = await start(t, {
    prepare: ({ file }) => fs.writeFileSync(file('notes.txt'), 'first'),
  });
  const file = host.file('notes.txt');
  holdClock(t);
  fs.writeFileSync(file, 'second');
  await host.until(() => host.changes.length > 0, 'the event');
  const dropped = dropChanges(t, host.server, file);
  fs.writeFileSync(file, 'the third');
  await host.until(() => dropped.length > 0, 'the dropped event');
  await delay(300);
  assert.deepEqual(host.changes, ['notes.txt']);
});

test('many saves have one event each at most, and the page has the last one', async (t) => {
  const host = await start(t);
  const file = host.file(PAGE);
  holdClock(t);
  const save = (n) =>
    fs.appendFileSync(file, `globalThis.saved = ${String(n).padStart(2)};\n`);
  save(0);
  await host.until(() => host.changes.length > 0, 'the event');
  dropChanges(t, host.server, file);
  for (let n = 1; n < 10; n += 1) {
    save(n);
    await delay(5);
  }
  await host.until(
    async () => (await host.get(PAGE)).text.includes('saved = 9'),
    'the last save',
  );
  await delay(200);
  assert.ok(host.changes.length <= 10, `${host.changes.length} events`);
  await host.asCleanStart();
});

test('a save of a module of the definition and of a page is published once', async (t) => {
  const host = await start(t, {
    prepare({ file }) {
      fs.writeFileSync(file('src/id.js'), "export const id = 'consumer';\n");
      edit(file('design.js'), "'consumer'", 'id');
      edit(
        file('design.js'),
        'import ui',
        "import { id } from './src/id.js';\nimport ui",
      );
      edit(file(PAGE), 'void import', "import './id.js';\nvoid import");
    },
  });
  const file = host.file('src/id.js');
  holdClock(t);
  edit(file, 'consumer', 'second');
  await host.until(() => host.reloads.length > 0, 'the page load');
  await delay(200);
  assert.equal(host.publications.length, 1);
  dropChanges(t, host.server, file);
  edit(file, 'second', 'third');
  await host.until(() => host.reloads.length > 1, 'the second page load');
  await delay(200);
  assert.equal(host.reloads.length, 2);
  assert.equal(host.publications.length, 2);
  await host.asCleanStart();
});

// A definition that names a package no more, while a page still uses it. What
// is followed for the correction is no reason to load the definition again.
for (const [name, options, all] of [
  ['the only package', {}, true],
  ['one of two packages', {}, false],
  ['the only package, a link', { linked: true }, true],
  ['one of two packages, a link', { linked: true }, false],
])
  test(`a refused definition without ${name} is loaded for an event alone`, async (t) => {
    const loads = [];
    globalThis[Symbol.for(LOADS)] = loads;
    const host = await start(t, {
      ...options,
      prepare: ({ file }) =>
        edit(
          file('design.js'),
          'export default {',
          `globalThis[Symbol.for('${LOADS}')]?.push(1);\nexport default {`,
        ),
    });
    const design = host.file('design.js');
    const whole = fs.readFileSync(design, 'utf8');
    const without = whole
      .replace(/ {2}packages: .*\n/, all ? '' : '  packages: { ui },\n')
      .replace(/ {2}approvedResources: .*\n/, '');
    const away = path.join(host.root, 'away');
    const entry = host.file('node_modules/@acme/brand');
    const drop = () => fs.writeFileSync(design, without);
    const uninstall = () => fs.renameSync(entry, away);
    const both = () => {
      uninstall();
      drop();
    };
    const actions = {
      'uninstalled before': [uninstall, drop],
      'uninstalled after': [drop, uninstall],
      'uninstalled with the edit': [both],
      updated: [
        drop,
        () => {
          fs.cpSync(entry, away, { recursive: true, verbatimSymlinks: true });
          edit(
            path.join(entry, 'package.json'),
            '"@acme/brand"',
            '"@acme/brand" ',
          );
        },
      ],
      edited: [
        drop,
        () => fs.appendFileSync(path.join(entry, 'palette.js'), '// Edited.\n'),
      ],
    };
    for (const [action, steps] of Object.entries(actions)) {
      loads.length = 0;
      for (const step of steps) {
        step();
        await delay(200);
      }
      await host.refused(`the refusal, ${action}`);
      await delay(200);
      const settled = loads.length;
      await delay(300);
      assert.equal(loads.length - settled, 0, `${action}: loads at rest`);
      assert.ok(settled <= 6, `${action}: ${settled} loads`);
      if (action.startsWith('uninstalled')) fs.renameSync(away, entry);
      else fs.rmSync(away, { recursive: true, force: true });
      fs.writeFileSync(design, whole);
      await host.served();
      await delay(200);
    }
    delete globalThis[Symbol.for(LOADS)];
    await host.asCleanStart();
  });

test('an edit of a source loads no definition that fails', async (t) => {
  const host = await start(t);
  const away = path.join(host.root, 'away');
  fs.renameSync(host.at.brand, away);
  await host.until(() => host.faults.length > 0, 'the fault');
  await delay(200);
  host.faults.length = 0;
  const before = host.updates();
  edit(host.file(PAGE), "size: 'md'", "size: 'sm'");
  await host.until(() => host.updates() > before, 'the update');
  await delay(300);
  assert.equal(host.faults.length, 0);
  fs.renameSync(away, host.at.brand);
  await host.served();
  await host.asCleanStart();
});

test('the watcher tells of a save once, and an old one has no event', async (t) => {
  const host = await start(t);
  const { watcher } = host.server;
  holdClock(t);
  for (const [target, from, to] of [
    ['src/main.js', "size: 'md'", "size: 'sm'"],
    ['design.js', "'consumer'", "'another'"],
  ]) {
    const file = host.file(target);
    const raw = (send) =>
      send('raw', 'change', path.basename(file), {
        watchedPath: path.dirname(file),
      });
    let before = host.reloads.length;
    edit(file, from, to);
    await host.until(() => host.reloads.length > before, 'the page load');
    await delay(100);
    host.changes.length = 0;
    raw(watcher.emit.bind(watcher));
    await delay(100);
    assert.deepEqual(host.changes, []);

    const dropped = dropChanges(t, host.server, file);
    const emit = watcher.emit.bind(watcher);
    const quiet = t.mock.method(watcher, 'emit', (name, ...rest) =>
      name === 'raw' ? false : emit(name, ...rest),
    );
    before = host.reloads.length;
    edit(file, to, from);
    await host.until(() => dropped.length > 0, 'the watcher');
    raw(emit);
    raw(emit);
    await host.until(() => host.reloads.length > before, 'the page load');
    await delay(100);
    assert.deepEqual(host.changes, [target]);
    quiet.mock.restore();
    watcher._throttle.mock.restore();
  }
  assert.equal(host.reloads.length, 4);
  await host.asCleanStart();
});

for (const [name, between] of [
  ['', async () => {}],
  [
    ', and a source changes while it is gone',
    async ({ file, updates, until }) => {
      const before = updates();
      edit(file(PAGE), "size: 'md'", "size: 'sm'");
      await until(() => updates() > before, 'the update');
    },
  ],
])
  test(`a package goes and the same one comes back${name}`, async (t) => {
    const host = await start(t);
    const away = path.join(host.root, 'away');
    fs.renameSync(host.at.brand, away);
    await host.refused();
    await between(host);
    fs.renameSync(away, host.at.brand);
    await host.served();
    assert.equal(host.reloads.length, 1);
    await host.asCleanStart();
  });

test('a package goes with a change of a source, and is back before its event', async (t) => {
  const host = await start(t);
  const away = path.join(host.root, 'away');
  // The session reads the package while it is gone, and then the plugin notices
  // the end of it. It is back when the plugin asks again.
  let step = 'here';
  const { native } = fs.realpathSync;
  t.mock.method(fs.realpathSync, 'native', (file, ...rest) => {
    if (step === 'gone' && file.startsWith(host.at.brand)) step = 'read';
    return native(file, ...rest);
  });
  const { statSync } = fs;
  t.mock.method(fs, 'statSync', (file, ...rest) => {
    try {
      return statSync(file, ...rest);
    } finally {
      if (
        step === 'read' &&
        file === path.join(host.at.brand, 'package.json')
      ) {
        step = 'back';
        fs.renameSync(away, host.at.brand);
      }
    }
  });
  fs.renameSync(host.at.brand, away);
  step = 'gone';
  edit(host.file(PAGE), "size: 'md'", "size: 'sm'");
  await host.until(() => step === 'back', 'the end of the package');
  await host.until(() => host.updates() > 0, 'the update');
  await host.served();
  await host.asCleanStart();
});

test('another file of a package needs no load of the definition', async (t) => {
  const host = await start(t);
  const loads = [];
  globalThis[Symbol.for(LOADS)] = loads;
  const update = async (action) => {
    const before = host.reloads.length;
    action();
    await host.until(() => host.reloads.length > before, 'the page load');
    return loads.length;
  };
  // Without the second package, whose files are of no interest then.
  const count = await update(() =>
    edit(
      host.file('design.js'),
      'packages: { brand, ui }',
      `packages: (globalThis[Symbol.for('${LOADS}')]?.push(1), { brand })`,
    ),
  );
  assert.ok(count > 0);
  const logo = path.join(host.at.brand, 'files/logo.svg');
  assert.equal(await update(() => edit(logo, '#0af', '#0bf')), count);
  edit(path.join(host.at.ui, 'package.json'), '3.0.1', '3.0.2');
  await delay(400);
  assert.equal(loads.length, count);
});

test('the generated module follows a new version of a package', async (t) => {
  const host = await start(t);
  install(host.root, 'brand', host.at.brand, (source) =>
    edit(path.join(source, 'package.json'), '1.2.0', '2.0.0'),
  );
  await host.until(() => host.reloads.length > 0, 'the page load');
  await host.asCleanStart();
  assert.equal(host.reloads.length, 1);
});

test('the generated module follows a change when the refused source goes', async (t) => {
  const host = await start(t);
  const part = host.file('src/part.js');
  fs.writeFileSync(part, fs.readFileSync(host.file(PAGE)));
  edit(part, ...BROKEN);
  await host.refused();
  const before = host.updates();
  edit(host.file('design.js'), "'consumer'", "'another'");
  await host.until(() => host.updates() > before, 'the update');
  fs.rmSync(part);
  await host.served();
  await host.asCleanStart();
});

test('the generated module follows a change that a refused source held up', async (t) => {
  // This part takes its own update. What holds the generated module does not.
  const host = await start(t, {
    prepare({ file }) {
      fs.writeFileSync(
        file('src/part.js'),
        `import { create, props } from '..${DESIGN}';
const s = create({ a: { backgroundImage: ['$resource', 'brand.logo'] } });
export const { className } = props(s.a);
import.meta.hot?.accept();
`,
      );
      edit(file(PAGE), 'void import', "import './part.js';\nvoid import");
    },
  });
  const part = host.file('src/part.js');
  assert.equal((await host.get('/src/part.js')).status, 200);
  let before = host.updates();
  edit(part, "'brand.logo'", "'brand.unused'");
  await host.until(() => host.updates() > before, 'the update');
  await delay(100);
  assert.equal(host.reloads.length, 0);
  edit(part, "'brand.unused'", "'brand.none'");
  await host.refused();
  before = host.updates();
  edit(host.file('design.js'), "'consumer'", "'another'");
  await host.until(() => host.updates() > before, 'the update');
  edit(part, ...BROKEN.toReversed());
  await host.served();
  await host.asCleanStart();
  assert.equal(host.reloads.length, 1);
});
