/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The watcher of Vite reads a project in silence when the server starts. A
 * change in that time gives no event. These tests hold that first scan back.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { project as consumer } from '../../compiler/__tests__/pandamstyle/design-packages-consumer.mjs';

// What each request for a page with an unknown token gets.
const REFUSED_PAGE = { message: /^PMS_UNKNOWN_TOKEN: / };

// The watcher takes `readdir` and `stat` when Vite loads. A held path waits for
// `release()`: `before` reads the disk after it, and `stale` gives the list
// that was read before it. The callers then get their answers one by one, in the
// order in which they asked, or from the last one to the first one (`reversed`).
const held = new Map();
for (const name of ['readdir', 'stat']) {
  const real = fs[name];
  fs[name] = function (target, ...rest) {
    const done = rest.at(-1);
    // The scan of dependencies names a directory with a slash at its end.
    const hold =
      typeof done === 'function' ? held.get(`${name}:${target}`) : undefined;
    if (hold == null) return real.call(this, target, ...rest);
    const read = () =>
      new Promise((resolve) => {
        real.call(this, target, ...rest.slice(0, -1), (...result) =>
          resolve(result),
        );
      });
    const early = hold.mode === 'stale' ? read() : null;
    hold.callers.push(async () => done(...(await (early ?? read()))));
    hold.reached();
    return undefined;
  };
}

function holdBack(name, target, mode, { reversed = false } = {}) {
  const hold = { mode, callers: [] };
  hold.held = new Promise((resolve) => (hold.reached = resolve));
  let released = false;
  hold.release = () => {
    if (released) return;
    released = true;
    void (async () => {
      while (hold.callers.length > 0) {
        await (reversed ? hold.callers.pop() : hold.callers.shift())();
        // What the caller does with the answer comes before the next one.
        await new Promise((resolve) => setImmediate(resolve));
      }
      held.delete(`${name}:${target}`);
    })();
  };
  held.set(`${name}:${target}`, hold);
  return hold;
}

// The adapter's own session, with a record of its transactions and publications.
const calls = [];
globalThis[Symbol.for('pandamstyle.test.first-scan')] = (session) => ({
  ...session,
  applyChanges(transaction) {
    calls.push({ root: session.projectId, transaction });
    return session.applyChanges(transaction);
  },
  compile(revision) {
    calls.push({ root: session.projectId, compiled: revision.revisionId });
    return session.compile(revision);
  },
});
const compiler = import.meta.resolve('@pandamstyle/compiler');
const hook = registerHooks({
  resolve(specifier, context, next) {
    return specifier === '@pandamstyle/compiler' &&
      context.parentURL?.endsWith('/packages/vite/src/index.js')
      ? {
          url: `data:text/javascript,${encodeURIComponent(
            `export * from ${JSON.stringify(compiler)};
             import { createProjectSession as create } from ${JSON.stringify(compiler)};
             export const createProjectSession = (config) =>
               globalThis[Symbol.for('pandamstyle.test.first-scan')](create(config));`,
          )}`,
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});
let createServer;
let pandamstyle;
test.before(async () => {
  ({ createServer } = await import('vite'));
  ({ pandamstyle } = await import('../src/index.js'));
  hook.deregister();
});

const source = (name, color) =>
  `import { create, token } from '../.pandamstyle/design.pandamstyle.js';
export const ${name} = create({ root: { color: token('colors.${color}') } });
`;
const definition = (ink) =>
  `export default { systemId: 'first-scan@1', tokens: { colors: {
  ink: { value: '${ink}', visibility: 'public' },
  alt: { value: '#00ff00', visibility: 'public' },
  far: { value: '#0000ff', visibility: 'public' },
} } };
`;

async function makeProject() {
  const root = await fsp.realpath(
    await fsp.mkdtemp(path.join(os.tmpdir(), 'pms-vite-scan-')),
  );
  const file = (relative) => path.join(root, relative);
  await fsp.mkdir(file('src'));
  await fsp.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    file('node_modules'),
    'dir',
  );
  fs.writeFileSync(file('package.json'), '{"type":"module"}');
  fs.writeFileSync(file('ds.js'), definition('#123456'));
  fs.writeFileSync(file('src/a.js'), source('a', 'ink'));
  fs.writeFileSync(file('src/b.js'), source('b', 'alt'));
  return root;
}

const PAST_TICK = 1000;

async function open(
  t,
  {
    mode = 'before',
    name = 'readdir',
    at = 'src',
    files = {},
    ignored,
    reversed,
    packages = false,
  } = {},
) {
  // The second project has a definition that names two installed packages.
  const { root, page } = packages
    ? { root: consumer(t, { hosts: ['vite'] }).file(), page: '/src/main.js' }
    : { root: await makeProject(), page: '/src/a.js' };
  const file = (relative) => path.join(root, relative);
  // A package that is installed at the start of the load is one that changed.
  if (packages) await delay(PAST_TICK);
  for (const [relative, text] of Object.entries(files)) {
    await fsp.mkdir(path.dirname(file(relative)), { recursive: true });
    fs.writeFileSync(file(relative), text);
  }
  const hold = holdBack(name, file(at), mode, { reversed });
  const server = await createServer({
    configFile: false,
    root,
    logLevel: 'silent',
    server: {
      host: '127.0.0.1',
      port: 0,
      ws: false,
      ...(ignored == null ? {} : { watch: { ignored } }),
    },
    plugins: [
      pandamstyle({
        definition: packages ? './design.js' : './ds.js',
        roots: ['src'],
        agent: false,
      }),
    ],
  });
  t.after(async () => {
    hold.release();
    await server.close();
    await fsp.rm(root, { recursive: true, force: true });
  });
  const events = [];
  for (const event of ['add', 'unlink', 'change'])
    server.watcher.on(event, (target) =>
      events.push(`${event} ${path.relative(root, target)}`),
    );
  const reloads = [];
  const { hot } = server.environments.client;
  const { send } = hot;
  hot.send = (...message) => {
    if (message[0]?.type === 'full-reload') reloads.push(message[0]);
    return send.apply(hot, message);
  };
  await server.listen();
  await hold.held;
  const css = async () => {
    const { port } = server.httpServer.address();
    return (await fetch(`http://127.0.0.1:${port}/__pandamstyle.css`)).text();
  };
  await css();
  await server.transformRequest(page);
  const mine = () => calls.filter((call) => call.root === root);
  const project = {
    file,
    server,
    hold,
    events,
    reloads,
    css,
    revisions: () => mine().flatMap(({ transaction }) => transaction ?? []),
    publications: () => mine().filter((call) => call.compiled != null).length,
    async until(predicate, what) {
      const deadline = Date.now() + 8000;
      while (!(await predicate())) {
        assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
        await delay(20);
      }
    },
    // One change is one revision and one publication, also some time later.
    async settled(quiet = 800) {
      await delay(quiet);
      assert.equal(project.revisions().length, 1);
      assert.equal(project.publications(), 2);
    },
  };
  assert.deepEqual(project.revisions(), []);
  assert.equal(project.publications(), 1);
  return project;
}

// Longer than the time that the adapter gives an event to come.
const PAST_GRACE = 1500;
const VALUES = { ink: '#123456', alt: '#00ff00', far: '#0000ff' };

// A served rule, not only the declaration of the token. A token that no rule
// reads has no declaration.
async function uses({ css }, color) {
  const text = await css();
  const declared = text.match(new RegExp(`(--[\\w-]+):${VALUES[color]};`));
  return declared !== null && text.includes(`{color:var(${declared[1]})}`);
}

const CASES = {
  created: {
    change: ({ file }) =>
      fs.writeFileSync(file('src/c.js'), source('c', 'far')),
    expected: { ink: true, alt: true, far: true },
    serves: '/src/c.js',
    late: ['add src/c.js', 'change src/c.js'],
  },
  moved: {
    change: ({ file }) => fsp.rename(file('src/a.js'), file('src/m.js')),
    expected: { ink: true, alt: true, far: false },
    serves: '/src/m.js',
    late: ['unlink src/a.js', 'add src/m.js'],
  },
  deleted: {
    change: ({ file }) => fsp.rm(file('src/b.js')),
    expected: { ink: true, alt: false, far: false },
    serves: '/src/a.js',
    late: ['unlink src/b.js'],
  },
  changed: {
    change: ({ file }) =>
      fs.writeFileSync(file('src/a.js'), source('a', 'far')),
    expected: { ink: false, alt: true, far: true },
    serves: '/src/a.js',
    late: ['change src/a.js'],
  },
};

async function servesPresentFiles(project, { expected, serves }) {
  for (const [color, used] of Object.entries(expected))
    assert.equal(await uses(project, color), used, color);
  // The page asks for the style sheet of that same revision.
  const page = await project.server.transformIndexHtml('/', '<head></head>');
  const [, href] = page.match(/href="([^"]+)"/);
  const { port } = project.server.httpServer.address();
  const linked = await fetch(`http://127.0.0.1:${port}${href}`);
  assert.equal(await linked.text(), await project.css());
  assert.ok(await project.server.transformRequest(serves));
}

for (const mode of ['before', 'stale'])
  for (const [name, scenario] of Object.entries(CASES))
    test(`a file ${name} during the first scan is served after it (${mode})`, async (t) => {
      const project = await open(t, { mode });
      await scenario.change(project);
      await delay(50);
      assert.deepEqual(project.revisions(), []);
      project.hold.release();
      await project.until(() => project.publications() > 1, 'the publication');
      await servesPresentFiles(project, scenario);
      assert.deepEqual(project.events, []);
      await project.settled();
      // The watcher can still tell it. The session has it already.
      for (const event of scenario.late) {
        const [kind, file] = event.split(' ');
        project.server.watcher.emit(kind, project.file(file));
      }
      await project.settled();
      await servesPresentFiles(project, scenario);
    });

for (const name of ['created', 'moved', 'changed'])
  test(`a request for a file ${name} during the first scan does not wait for its end`, async (t) => {
    const project = await open(t);
    await CASES[name].change(project);
    // A change of a known file is read by Vite only when its module is not cached.
    project.server.moduleGraph.invalidateAll();
    await servesPresentFiles(project, {
      expected: {},
      serves: CASES[name].serves,
    });
    await servesPresentFiles(project, CASES[name]);
    project.hold.release();
    await project.settled(PAST_GRACE);
    assert.deepEqual(project.events, []);
  });

test('a definition saved before the watcher has read it is taken', async (t) => {
  const project = await open(t, { name: 'stat', at: 'ds.js' });
  fs.writeFileSync(project.file('ds.js'), definition('#abcdef'));
  await delay(50);
  project.hold.release();
  await project.until(
    async () => (await project.css()).includes('#abcdef'),
    'the definition',
  );
  assert.deepEqual(project.events, []);
  await project.settled();
  project.server.watcher.emit('change', project.file('ds.js'));
  await project.settled();
});

// The watcher reads the root again when an entry of it comes or goes. With the
// `stat` of the definition still open, it then asks for it a second time. If the
// second answer comes first, it tells the definition as a new file.
async function readTwice(t, name, options, save) {
  const project = await open(t, { name: 'stat', at: name, ...options });
  if (save != null) fs.writeFileSync(project.file(name), save);
  const asked = project.hold.callers.length;
  await fsp.mkdir(project.file('other'));
  await project.until(
    () => project.hold.callers.length > asked,
    'the second read of the root',
  );
  project.hold.release();
  await delay(PAST_GRACE);
  return project;
}

for (const reversed of [true, false])
  test(`a saved definition that is read twice is taken once (${reversed ? 'last' : 'first'} answer first)`, async (t) => {
    const project = await readTwice(
      t,
      'ds.js',
      { reversed },
      definition('#abcdef'),
    );
    assert.ok((await project.css()).includes('#abcdef'));
    assert.deepEqual(project.events, reversed ? ['add ds.js'] : []);
    await project.settled();
    assert.equal(project.reloads.length, 1);
  });

test('a saved definition that is told as a new file is served before the scan ends', async (t) => {
  const project = await open(t, { name: 'stat', at: 'ds.js' });
  fs.writeFileSync(project.file('ds.js'), definition('#abcdef'));
  // The scan waits for the held file, so only this event tells the save.
  project.server.watcher.emit('add', project.file('ds.js'));
  await project.until(
    async () => (await project.css()).includes('#abcdef'),
    'the definition',
  );
  assert.equal(project.revisions().length, 1);
  project.hold.release();
  await project.settled(PAST_GRACE);
  assert.equal(project.reloads.length, 1);
});

for (const packages of [false, true])
  test(`a definition told as a new file is no change (${packages ? 'with' : 'without'} packages)`, async (t) => {
    const name = packages ? 'design.js' : 'ds.js';
    const project = await readTwice(t, name, { reversed: true, packages });
    assert.deepEqual(project.events, [`add ${name}`]);
    assert.deepEqual(project.revisions(), []);
    assert.equal(project.publications(), 1);
    assert.deepEqual(project.reloads, []);
    // The next save is still one change.
    fs.writeFileSync(
      project.file(name),
      packages
        ? fs
            .readFileSync(project.file(name), 'utf8')
            .replace("'consumer'", "'consumer2'")
        : definition('#abcdef'),
    );
    await project.until(() => project.reloads.length > 0, 'the save');
    await project.settled();
  });

test('a file that the watcher did not list is watched after the recovery', async (t) => {
  const project = await open(t, { mode: 'stale' });
  await fsp.mkdir(project.file('src/new'));
  const nested = source('n', 'far').replace('../', '../../');
  fs.writeFileSync(project.file('src/new/n.js'), nested);
  project.hold.release();
  await project.until(() => project.publications() > 1, 'the publication');
  await project.settled();
  assert.ok(await uses(project, 'far'));
  fs.writeFileSync(
    project.file('src/new/n.js'),
    nested.replace('colors.far', 'colors.alt'),
  );
  await project.until(async () => !(await uses(project, 'far')), 'the save');
  assert.deepEqual(project.events, ['change src/new/n.js']);
});

test('a scan with no change makes no revision, and the comparison ends', async (t) => {
  const project = await open(t);
  project.hold.release();
  await delay(800);
  assert.deepEqual(project.revisions(), []);
  assert.equal(project.publications(), 1);
  const listed = [];
  const real = fs.readdirSync;
  fs.readdirSync = (target, ...rest) => {
    if (String(target).startsWith(project.file('src'))) listed.push(target);
    return real(target, ...rest);
  };
  await delay(1500);
  fs.readdirSync = real;
  assert.deepEqual(listed, []);
  // The watcher took over: a move stays one rename.
  await fsp.rename(project.file('src/a.js'), project.file('src/m.js'));
  await project.until(() => project.revisions().length > 0, 'the rename');
  assert.deepEqual(project.revisions()[0].renamed, [
    { from: 'src/a.js', to: 'src/m.js' },
  ]);
  await project.settled();
});

test('a change that the watcher tells during the scan keeps its own path', async (t) => {
  const project = await open(t, { name: 'stat', at: 'ds.js' });
  await project.until(
    () =>
      project.server.watcher.getWatched()[project.file('src')]?.length === 2,
    'the scan of src',
  );
  await delay(50);
  await fsp.rename(project.file('src/a.js'), project.file('src/m.js'));
  await project.until(() => project.events.length === 2, 'the events');
  // A request before the refresh of these events does not overtake it.
  await project.server.transformRequest('/src/m.js').catch(() => {});
  await project.until(() => project.publications() > 1, 'the publication');
  project.hold.release();
  await project.settled(PAST_GRACE);
  const [{ mode, renamed }] = project.revisions();
  assert.equal(mode, 'watcher');
  assert.deepEqual(renamed, [{ from: 'src/a.js', to: 'src/m.js' }]);
});

test('an empty directory is not watched before its listing has ended', async (t) => {
  const project = await open(t, {
    mode: 'stale',
    at: 'src/empty',
    files: { 'src/empty/.keep': '' },
  });
  await delay(400);
  fs.writeFileSync(
    project.file('src/empty/e.js'),
    source('e', 'far').replace('../', '../../'),
  );
  project.hold.release();
  await project.until(() => project.publications() > 1, 'the publication');
  assert.ok(await uses(project, 'far'));
  await project.settled();
});

test('a path that the project ignores does not hold up the comparison', async (t) => {
  const project = await open(t, {
    files: { 'src/quiet/q.js': 'export const q = null;\n' },
    ignored: ['**/quiet'],
  });
  await CASES.changed.change(project);
  project.hold.release();
  await project.until(() => project.publications() > 1, 'the publication');
  await servesPresentFiles(project, CASES.changed);
  await project.settled();
});

test('an invalid file that came during the first scan is refused after it', async (t) => {
  const project = await open(t);
  fs.writeFileSync(
    project.file('src/b.js'),
    source('b', 'alt').replace("token('colors.alt')", "'#ff0000'"),
  );
  project.hold.release();
  await project.until(() => project.revisions().length > 0, 'the revision');
  await project.until(
    () =>
      project.server.transformRequest('/src/a.js').then(
        () => false,
        (error) => /PMS_/.test(error.message),
      ),
    'the refusal',
  );
  assert.equal(project.publications(), 1);
  fs.writeFileSync(project.file('src/b.js'), source('b', 'far'));
  await project.until(() => project.publications() > 1, 'the repair');
  assert.ok(await project.server.transformRequest('/src/a.js'));
  assert.equal(project.revisions().length, 2);
});

test('a definition that the watcher tells during the scan is taken once', async (t) => {
  const project = await open(t);
  await project.until(
    () =>
      project.server.watcher.getWatched()[project.file('')]?.includes('ds.js'),
    'the scan of the definition',
  );
  await delay(50);
  fs.writeFileSync(project.file('ds.js'), definition('#abcdef'));
  await project.until(() => project.publications() > 1, 'the publication');
  assert.deepEqual(project.events, ['change ds.js']);
  project.hold.release();
  await project.settled(PAST_GRACE);
});

test('a move that the watcher tells late is still one rename', async (t) => {
  const project = await open(t, { name: 'stat', at: 'ds.js' });
  await project.until(
    () =>
      project.server.watcher.getWatched()[project.file('src')]?.length === 2,
    'the scan of src',
  );
  await delay(50);
  // The watcher reads both of these for the move. Their events come together.
  const late = [
    holdBack('readdir', project.file('src'), 'before'),
    holdBack('stat', project.file('src/a.js'), 'before'),
  ];
  const release = () => late.forEach((hold) => hold.release());
  t.after(release);
  await fsp.rename(project.file('src/a.js'), project.file('src/m.js'));
  project.hold.release();
  await delay(400);
  assert.deepEqual(project.events, []);
  release();
  await project.until(() => project.publications() > 1, 'the publication');
  await project.settled();
  assert.deepEqual(project.revisions()[0].renamed, [
    { from: 'src/a.js', to: 'src/m.js' },
  ]);
});

test('a file with new times and the same bytes opens no revision', async (t) => {
  const project = await open(t);
  const now = new Date();
  await fsp.utimes(project.file('src/a.js'), now, now);
  fs.writeFileSync(project.file('src/b.js'), source('b', 'alt'));
  project.hold.release();
  await delay(2500);
  assert.deepEqual(project.revisions(), []);
  assert.equal(project.publications(), 1);
});

test('the work of the first scan does not grow with the requests', async (t) => {
  const files = Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [
      `lib/m${index}.js`,
      `export const m = ${index};\n`,
    ]),
  );
  const project = await open(t, { files });
  const { server } = project;
  const broken = project.file('src/broken.js');
  fs.writeFileSync(broken, source('c', 'far').replace('far', 'absent'));
  // The first request for the new file compares the sources once.
  await assert.rejects(server.transformRequest('/src/broken.js'), REFUSED_PAGE);
  assert.equal(project.revisions().length, 1);

  let listings = 0;
  const real = fs.readdirSync;
  fs.readdirSync = (target, ...rest) => {
    if (String(target) === project.file('src')) listings += 1;
    return real(target, ...rest);
  };
  t.after(() => (fs.readdirSync = real));
  const refused = (url) =>
    server.transformRequest(url).then(
      () => false,
      () => true,
    );
  for (let again = 0; again < 20; again += 1) {
    // Outside the source roots, unknown there, and refused for its content.
    await refused(`/lib/m${again}.js`);
    await refused('/src/broken.js');
    await refused(`/src/absent-${again}.js`);
  }
  assert.equal(listings, 0);
  assert.equal(project.revisions().length, 1);
});

test('an invalid save that the watcher tells during the scan is taken once', async (t) => {
  const project = await open(t, { name: 'stat', at: 'ds.js' });
  await project.until(
    () =>
      project.server.watcher.getWatched()[project.file('src')]?.length === 2,
    'the scan of src',
  );
  await delay(50);
  fs.writeFileSync(project.file('src/b.js'), source('b', 'absent'));
  await project.until(() => project.revisions().length > 0, 'the revision');
  project.hold.release();
  await delay(2500);
  assert.deepEqual(project.events, ['change src/b.js']);
  assert.equal(project.revisions().length, 1);
});

test('an invalid save that a request finds during the scan is taken once', async (t) => {
  const project = await open(t);
  fs.writeFileSync(project.file('src/a.js'), source('a', 'absent'));
  project.server.moduleGraph.invalidateAll();
  for (let again = 0; again < 3; again += 1)
    await assert.rejects(
      project.server.transformRequest('/src/a.js'),
      REFUSED_PAGE,
    );
  project.hold.release();
  await delay(2500);
  assert.equal(project.revisions().length, 1);
});
