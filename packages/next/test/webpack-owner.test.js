/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const repo = path.resolve(__dirname, '../../..');
const fixture = path.join(__dirname, 'fixtures/webpack-owner');
const installed = process.env.PMS_NEXT_WEBPACK_TEST_NODE_MODULES;
const qualification =
  installed != null && process.platform === 'linux' ? describe : describe.skip;

const hash = (value) => createHash('sha256').update(value).digest('hex');
const failure = (response) => [response.outcome, response.failure?.reason];
const entries = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const leaseName = (dir) => `pandamstyle-output-${hash(dir)}`;
const outcome = {
  absent: ['owner-required', 'owner-absent'],
  unreachable: ['owner-required', 'owner-unreachable'],
  closed: ['owner-required', 'owner-closed'],
};

jest.setTimeout(120000);

function prepare() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nw-'));
  const root = path.join(tmp, 'app');
  const runtime = path.join(tmp, 'rt');
  const modules = path.join(root, 'node_modules');
  const pms = path.join(modules, '@pandamstyle');
  const adapter = path.join(pms, 'next');
  const out = path.join(root, '.pandamstyle');
  const runtimeDir = path.join(runtime, 'pandamstyle');
  fs.mkdirSync(runtime, { mode: 0o700 });
  fs.mkdirSync(adapter, { recursive: true });
  fs.mkdirSync(path.join(root, 'app'));
  for (const name of ['next', 'react', 'react-dom'])
    fs.symlinkSync(path.join(installed, name), path.join(modules, name), 'dir');
  for (const name of ['compiler', 'core'])
    fs.symlinkSync(
      path.join(repo, 'packages', name),
      path.join(pms, name),
      'dir',
    );
  fs.symlinkSync(
    path.join(installed, '@jridgewell'),
    path.join(modules, '@jridgewell'),
    'dir',
  );
  fs.cpSync(path.join(repo, 'packages/next/src'), path.join(adapter, 'src'), {
    recursive: true,
  });
  fs.copyFileSync(
    path.join(repo, 'packages/next/package.json'),
    path.join(adapter, 'package.json'),
  );
  fs.copyFileSync(
    path.join(fixture, 'next.config.mjs'),
    path.join(root, 'next.config.mjs'),
  );
  const write = (file, content) =>
    fs.writeFileSync(path.join(root, file), content);
  const definition = fs.readFileSync(
    path.join(repo, 'tests/semantic/fixtures/design.json'),
    'utf8',
  );
  write('package.json', JSON.stringify({ private: true, type: 'module' }));
  write(
    'definition.mjs',
    `
import { token } from '@pandamstyle/compiler/config';
const raw = ${definition};
const refs = value => Array.isArray(value) ? value.map(refs) : value && typeof value === 'object'
  ? Object.keys(value).length === 1 && typeof value.$token === 'string' ? token(value.$token)
  : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, refs(item)])) : value;
export default refs(raw);
`,
  );
  write(
    'pandamstyle.config.js',
    `
export default { definition: './definition.mjs', roots: ['./app'], outDir: './.pandamstyle' };
`,
  );
  write(
    'app/layout.jsx',
    `
import { props, themes } from '../.pandamstyle/design.js';
export default function Layout({ children }) { return <html {...props(themes.light)}><body>{children}</body></html>; }
`,
  );
  write(
    'app/page.jsx',
    `
import Client from './client';
export default function Page() { return <Client />; }
`,
  );
  write(
    'app/client.jsx',
    `
'use client';
import { create, props } from '../.pandamstyle/design.js';
const styles = create({ box: { display: 'block' } });
export default function Client() { return <p {...props(styles.box)}>owner fixture</p>; }
`,
  );
  return { tmp, root, out, runtime, runtimeDir, adapter, write };
}

function holdBuildComplete(project) {
  const adapter = path.join(project.adapter, 'src/adapter.js');
  fs.renameSync(adapter, path.join(project.adapter, 'src/actual-adapter.js'));
  fs.writeFileSync(
    adapter,
    `
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import * as actual from './actual-adapter.js';
export const name = actual.name;
export async function onBuildComplete(context) {
  if (process.env.PMS_FIXTURE_BUILD_BASELINE === '1')
    return actual.onBuildComplete(context);
  fs.appendFileSync(process.env.PMS_FIXTURE_EVENTS,
    JSON.stringify({ type: 'build-complete-held', pid: process.pid }) + '\\n');
  while (!fs.existsSync('build-complete')) await delay(20);
  if (process.env.PMS_FIXTURE_PUBLICATION_DELAY)
    await delay(Number(process.env.PMS_FIXTURE_PUBLICATION_DELAY));
  const result = await actual.onBuildComplete(context);
  if (process.env.PMS_FIXTURE_REJECT_AFTER_COMMIT === '1') {
    fs.appendFileSync(process.env.PMS_FIXTURE_EVENTS,
      JSON.stringify({ type: 'after-commit-held', pid: process.pid }) + '\\n');
    while (!fs.existsSync('reject-after-commit')) await delay(20);
    throw new Error('fixture rejection after onBuildComplete');
  }
  return result;
}
`,
  );
}

function publicationSnapshot(project) {
  const state = fs.readFileSync(
    path.join(project.root, '..pandamstyle.pms-state.json'),
    'utf8',
  );
  const members = Object.fromEntries(
    fs
      .readdirSync(project.out, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = path.join(entry.parentPath, entry.name);
        const { ino, mtimeNs } = fs.statSync(file, { bigint: true });
        return [
          path.relative(project.out, file),
          { digest: hash(fs.readFileSync(file)), ino, mtimeNs },
        ];
      }),
  );
  const { files } = JSON.parse(state);
  expect(files).toBeDefined();
  for (const [file, { digest }] of Object.entries(files))
    expect(members[file]?.digest).toBe(digest);
  return { state, members };
}

function wrapAgentEntry(project, file) {
  const state = path.join(project.adapter, 'src/state.js');
  const source = fs.readFileSync(state, 'utf8');
  const entry = "'@pandamstyle/compiler/agent'";
  expect(source.split(entry)).toHaveLength(2);
  fs.copyFileSync(
    path.join(fixture, file),
    path.join(project.adapter, 'src', file),
  );
  fs.writeFileSync(state, source.replace(entry, `'./${file}'`));
}

async function openHttpConnection(
  port,
  request = 'GET / HTTP/1.1\r\nHost: localhost\r\n',
) {
  const socket = net.createConnection(port, '127.0.0.1');
  socket.on('error', () => {});
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  socket.write(request);
  return socket;
}

async function launch(project, mode, options = {}) {
  const eventsFile = path.join(
    project.tmp,
    `events-${options.label ?? mode}-${randomUUID()}.jsonl`,
  );
  const child = spawn(
    process.execPath,
    [
      path.join(installed, 'next/dist/bin/next'),
      mode,
      '--webpack',
      ...(mode === 'dev' ? ['-H', '127.0.0.1', '-p', '0'] : []),
    ],
    {
      cwd: project.root,
      detached: true,
      env: {
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        NEXT_TELEMETRY_DISABLED: '1',
        ...(options.exitTimeout !== null && {
          NEXT_EXIT_TIMEOUT_MS: String(options.exitTimeout ?? 1000),
        }),
        ...(options.observeDevStop && { PMS_FIXTURE_DEV_SIGNALS: '1' }),
        NODE_OPTIONS: `--require=${path.join(fixture, 'preload.cjs')}`,
        XDG_RUNTIME_DIR: project.runtime,
        PMS_FIXTURE_EVENTS: eventsFile,
        ...options.env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let log = '';
  let exit;
  let cliExit;
  if (options.observeDevStop) {
    child.once('exit', (code, signal) => {
      cliExit = { at: process.hrtime.bigint().toString(), code, signal };
    });
  }
  child.stdout.on('data', (data) => {
    log += data;
  });
  child.stderr.on('data', (data) => {
    log += data;
  });
  const exited = new Promise((resolve) =>
    child.on('close', (code, signal) => {
      exit = { code, signal };
      resolve(exit);
    }),
  );
  const events = () => {
    if (!fs.existsSync(eventsFile)) return [];
    const journal = fs.readFileSync(eventsFile, 'utf8');
    // The host can still be appending the last record while we poll.
    const end = journal.lastIndexOf('\n');
    if (end < 0) return [];
    return journal
      .slice(0, end)
      .split('\n')
      .map((line) => JSON.parse(line));
  };
  async function until(observe) {
    for (let tries = 0; tries < 1800; tries += 1) {
      const observed = observe();
      if (observed) return observed;
      if (exit)
        throw new Error(`Next ${mode} exited during observation: ${log}`);
      await delay(25);
    }
    throw new Error(`Next ${mode} observation timed out: ${log}`);
  }
  const wait = (type, where = () => true) =>
    until(() => events().find((event) => event.type === type && where(event)));
  return {
    child,
    exited,
    cliExit: () => cliExit,
    events,
    wait,
    until,
    ready: async () => {
      const { port } = await wait('http-listening', () => /Ready in/.test(log));
      return port;
    },
    output: () => log,
    cleanup: async () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
      await exited;
    },
  };
}

function socketRows() {
  return fs
    .readFileSync('/proc/net/unix', 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/));
}

function assertProcessOwnsSockets(project, descriptor) {
  const sockets = new Set(
    entries(`/proc/${descriptor.owner.pid}/fd`).map((fd) => {
      try {
        return fs.readlinkSync(`/proc/${descriptor.owner.pid}/fd/${fd}`);
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    }),
  );
  for (const test of [
    (name) => name === `@${leaseName(project.out)}`,
    (name) => name?.endsWith('/' + descriptor.endpoint),
  ]) {
    const listeners = socketRows().filter(
      (row) => row[3] === '00010000' && test(row[7]),
    );
    expect(listeners).toHaveLength(1);
    expect(sockets.has(`socket:[${listeners[0][6]}]`)).toBe(true);
  }
}

const buildCloseMs = 1000;

// The bound covers the close only: it starts at the owner's `committed` event.
// `process.hrtime` reads the monotonic clock that Linux processes share.
async function withinBuildClose(host, released, pending) {
  const elapsed = (from, to = process.hrtime.bigint()) =>
    Number(BigInt(to) - BigInt(from)) / 1e6;
  const answered = pending.then((response) => ({
    response,
    at: process.hrtime.bigint(),
  }));
  const committed = await host.wait('committed');
  let bridgeClosed;
  let closed;
  await host.until(() => {
    // Read the clock before the journal: an end missing after it is late.
    const late = elapsed(committed.at) > buildCloseMs;
    const events = host.events();
    bridgeClosed = events.find(
      (event) => event.type === 'agent-bridge' && event.closed != null,
    );
    closed = events.find((event) => event.type === 'closed');
    return late || (bridgeClosed && closed);
  });
  const answer = await Promise.race([
    answered,
    delay(Math.max(1, buildCloseMs - elapsed(committed.at))),
  ]);
  const publicationMs = elapsed(released, committed.at);
  const ends = Object.entries({
    'bridge close': bridgeClosed,
    'owner close': closed,
    response: answer,
  }).map(([name, end]) => ({
    name,
    missing: end == null,
    ms: elapsed(committed.at, end?.at),
  }));
  if (ends.some(({ missing, ms }) => missing || ms > buildCloseMs)) {
    const times = ends.map(
      ({ name, missing, ms }) =>
        `${name} ${missing ? 'still missing after' : 'took'} ${ms.toFixed(1)} ms`,
    );
    throw new Error(
      `Next build close exceeded ${buildCloseMs} ms. ` +
        `Release to committed took ${publicationMs.toFixed(1)} ms. ` +
        `From committed: ${times.join(', ')}.`,
    );
  }
  return { bridgeClosed, closed, response: answer.response, publicationMs };
}

qualification('Next client minification', () => {
  test('Terser and SWC remove unused manifest helpers from a props-only webpack page', async () => {
    const project = prepare();
    try {
      const {
        loadCompiler,
      } = require('../../compiler/__tests__/pandamstyle/session-helpers');
      const compiler = loadCompiler();
      const designSystem = compiler.buildDesignSystem({
        systemId: 'client-bundle',
      });
      const source = compiler.generateDesignSystemModule({ designSystem });
      project.write('design.js', source);
      project.write(
        'entry.js',
        "import { props } from './design.js'; globalThis.pageProps = props;",
      );
      const dist = path.join(installed, 'next/dist');
      const { webpack } = require(path.join(dist, 'compiled/webpack/webpack'));
      const output = path.join(project.root, 'dist');
      // Hand the same production bundle to both minifiers shipped by Next.
      const stats = await new Promise((resolve, reject) =>
        webpack(
          {
            context: project.root,
            mode: 'production',
            entry: './entry.js',
            output: { path: output, filename: 'client.js' },
            optimization: { minimize: false },
          },
          (error, result) => (error ? reject(error) : resolve(result)),
        ),
      );
      expect(stats.toJson({ all: false, errors: true }).errors).toEqual([]);
      const bundle = fs.readFileSync(path.join(output, 'client.js'), 'utf8');
      const terser = require(path.join(dist, 'compiled/terser'));
      const swc = require(path.join(dist, 'build/swc'));
      await swc.loadBindings();
      const markers = [
        designSystem.snapshot.properties.digest,
        'borderTopLeftRadius',
      ];
      for (const marker of markers) expect(source).toContain(marker);
      const retained = async (minifier) => {
        const { code } = await minifier.minify(bundle, {
          compress: true,
          mangle: true,
        });
        expect(code).toContain('pageProps');
        return markers.filter((marker) => code.includes(marker));
      };
      expect({
        terser: await retained(terser),
        swc: await retained(swc),
      }).toEqual({ terser: [], swc: [] });
    } finally {
      fs.rmSync(project.tmp, { recursive: true, force: true });
    }
  });
});

// #518: a page keeps its styles whether a root covers its layout or not.
qualification('the stylesheet of a Next webpack page', () => {
  const box = (display, design = '../.pandamstyle/design.js') => `
import { create, props } from '${design}';
const styles = create({ box: { display: '${display}' } });
export default function Box() { return <p {...props(styles.box)}>box</p>; }
`;
  const page = (file) => `
import Box from '${file}';
export default function Page() { return <Box />; }
`;
  const rule = (display) => new RegExp(`\\{display:\\s*${display}\\}`);
  let project;
  let hosts;

  beforeEach(() => {
    hosts = [];
    project = prepare();
    fs.rmSync(path.join(project.root, 'app'), { recursive: true });
  });

  afterEach(async () => {
    await Promise.all(hosts.map((host) => host.cleanup()));
    fs.rmSync(project.tmp, { force: true, recursive: true });
  });

  const write = (files) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(project.root, file)), {
        recursive: true,
      });
      project.write(file, text);
    }
  };
  const start = async (mode, roots, env = {}) => {
    const host = await launch(project, mode, {
      env: {
        PMS_FIXTURE_AGENT: 'false',
        PMS_FIXTURE_LAYOUTS: '1',
        PMS_FIXTURE_ROOTS: roots,
        ...env,
      },
    });
    hosts.push(host);
    return host;
  };
  // The files of PandamStyle that each layout imports, and what it compiled.
  const layouts = (host) =>
    Object.fromEntries(
      host
        .events()
        .filter(({ type }) => type === 'layout-module')
        .map(({ file, source }) => [
          file,
          source.match(/\.pandamstyle-next-host\/[^'"]*/g),
        ]),
    );
  const compiled = (host) =>
    host
      .events()
      .filter(({ type }) => type === 'transform')
      .map(({ file }) => file);
  const oneStylesheet = [
    expect.stringMatching(/^\.pandamstyle-next-host\/\w+\/styles\.css$/),
  ];
  const hrefs = (html) =>
    [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
      ([, href]) => href,
    );
  // The rules that a production page links, from the files that Next serves.
  const builtRules = (name) => {
    const dist = path.join(project.root, '.next');
    const pages = fs
      .readdirSync(path.join(dist, 'server'), { recursive: true })
      .filter((file) => path.basename(file) === name);
    expect(pages).toHaveLength(1);
    return hrefs(fs.readFileSync(path.join(dist, 'server', pages[0]), 'utf8'))
      .map((href) =>
        fs.readFileSync(
          path.join(dist, href.replace('/_next/', '').split('?')[0]),
          'utf8',
        ),
      )
      .join('\n');
  };

  // The compiler would refuse the inline style of a covered layout.
  const layout = `
export default function Layout({ children }) {
  return <html><body style={{ margin: Number('7') }}>{children}</body></html>;
}
`;

  test.each([
    ['app', './ui', { 'ui/box.jsx': box('inline-flex') }, '../ui/box'],
    [
      'src/app',
      './src/ui',
      { 'src/ui/box.jsx': box('inline-flex', '../../.pandamstyle/design.js') },
      '../ui/box',
    ],
  ])(
    'a build delivers it through a layout in %s that no root covers',
    async (directory, roots, files, request) => {
      write({
        ...files,
        [`${directory}/layout.jsx`]: layout,
        [`${directory}/page.jsx`]: page(request),
      });
      const host = await start('build', roots);
      expect((await host.exited).code).toBe(0);
      expect(builtRules('index.html')).toMatch(rule('inline-flex'));
      expect(layouts(host)).toEqual({
        [`${directory}/layout.jsx`]: oneStylesheet,
      });
      expect(new Set(compiled(host))).toEqual(new Set(Object.keys(files)));
    },
  );

  test('a build imports it once in each covered layout', async () => {
    write({
      'app/layout.jsx': `
export default function Layout({ children }) { return <html><body>{children}</body></html>; }
`,
      'app/box.jsx': box('inline-flex'),
      'app/page.jsx': page('./box'),
      'app/nested/layout.jsx': `
export default function Layout({ children }) { return <div>{children}</div>; }
`,
      'app/nested/page.jsx': page('../box'),
    });
    const host = await start('build', './app');
    expect((await host.exited).code).toBe(0);
    for (const name of ['index.html', 'nested.html'])
      expect(builtRules(name).match(/\{display:\s*inline-flex\}/g)).toEqual([
        expect.any(String),
      ]);
    expect(layouts(host)).toEqual({
      'app/layout.jsx': oneStylesheet,
      'app/nested/layout.jsx': oneStylesheet,
    });
    expect(compiled(host)).toEqual(
      expect.arrayContaining(['app/layout.jsx', 'app/nested/layout.jsx']),
    );
  });

  test('a build delivers the font and the image of the definition', async () => {
    const files = {
      woff2: Buffer.from('wOF2one'),
      png: Buffer.from('\x89PNG\r\n\x1a\none', 'latin1'),
    };
    write({
      'files/m.woff2': files.woff2,
      'files/hero.png': files.png,
      'definition.mjs': `
export default { systemId: 'files@1',
  tokens: { fontFamilies: { body: { value: [['$resource', 'mono'], 'monospace'] } } },
  resources: {
    mono: { kind: 'fontFace', value: { family: 'M', faces: [{ src: [{ file: './files/m.woff2' }] }] } },
    hero: { kind: 'asset', value: { file: './files/hero.png' } },
  } };
`,
      'ui/box.jsx': `
import { create, props, token } from '../.pandamstyle/design.js';
const styles = create({
  box: { backgroundImage: ['$resource', 'hero'], fontFamily: token('fontFamilies.body') },
});
export default function Box() { return <p {...props(styles.box)}>box</p>; }
`,
      'app/layout.jsx': layout,
      'app/page.jsx': page('../ui/box'),
    });
    const host = await start('build', './ui');
    expect((await host.exited).code).toBe(0);
    const urls = [
      ...builtRules('index.html').matchAll(/url\("?([^")]+)"?\)/g),
    ].map(([, url]) => url);
    const served = urls.map((url) => {
      expect(url).toMatch(/^\/_next\/static\/media\/[^/]+$/);
      return fs.readFileSync(
        path.join(project.root, '.next', url.replace('/_next/', '')),
      );
    });
    expect(served.map(hash).sort()).toEqual(
      Object.values(files).map(hash).sort(),
    );
    expect(entries(path.join(project.out, 'assets'))).toEqual(
      Object.entries(files)
        .map(([type, bytes]) => `${hash(bytes).slice(0, 20)}.${type}`)
        .sort(),
    );
  });

  test('dev delivers it, and each edit, through a layout that no root covers', async () => {
    write({
      'ui/box.jsx': box('nonsense'),
      'app/layout.jsx': layout,
      'app/page.jsx': page('../ui/box'),
    });
    const host = await start('dev', './ui');
    const origin = `http://127.0.0.1:${await host.ready()}`;
    const served = async () => {
      const response = await fetch(origin);
      const html = await response.text();
      if (response.status !== 200) return '';
      const files = await Promise.all(
        hrefs(html).map(async (href) =>
          (await fetch(new URL(href, origin))).text(),
        ),
      );
      return files.join('\n');
    };
    const until = async (expected) => {
      let rules;
      for (let tries = 0; tries < 200; tries += 1) {
        rules = await served();
        if (expected.test(rules)) return rules;
        await delay(100);
      }
      throw new Error(`no ${expected} in ${rules}: ${host.output()}`);
    };
    // Without a first valid revision there is no stylesheet to import yet.
    expect((await fetch(origin)).status).toBe(500);
    expect(host.output()).toContain('PMS_FORBIDDEN_VALUE');
    expect(host.output()).not.toContain('styles.css');
    for (const display of ['inline-flex', 'inline-block']) {
      write({ 'ui/box.jsx': box(display) });
      await until(rule(display));
    }
    expect(new Set(compiled(host))).toEqual(new Set(['ui/box.jsx']));
  });

  describe('without a layout that can import it', () => {
    const warning = (pages) =>
      `PMS_UNSUPPORTED_FEATURE: The PandamStyle stylesheet was not found on these pages: ${pages}. `;

    beforeEach(() =>
      write({
        'ui/box.jsx': box('inline-flex'),
        'ui/index.js': `
export { default as Box } from './box.jsx';
export const size = 4;
`,
        'ui/ink.js': `
import { token } from '../.pandamstyle/design.js';
export const ink = token('colors.text');
`,
        'ui/styles.js': `
import { create } from '../.pandamstyle/design.js';
export const styles = create({ box: { display: 'inline-flex' } });
`,
        // It uses no style: the graph also holds the unused imports.
        'pages/barrel.jsx': `
import { size } from '../ui';
export default function Page() { return <p>{size}</p>; }
`,
        'pages/create.jsx': `
import { props } from '@pandamstyle/core';
import { styles } from '../ui/styles';
export default function Page() { return <p {...props(styles.box)}>create</p>; }
`,
        'pages/index.jsx': page('../ui/box'),
        'pages/ink.jsx': `
import { ink } from '../ui/ink';
export default function Page() { return <p style={{ color: ink }}>ink</p>; }
`,
        'pages/plain.jsx': `
export default function Page() { return <p>plain</p>; }
`,
        'pages/recipe.jsx': `
import { props, recipes } from '../.pandamstyle/design.js';
export default function Page() { return <p {...props(recipes.bare())}>recipe</p>; }
`,
        'pages/api/box.jsx': `
import Box from '../../ui/box';
export default function handler(request, response) { response.json(Box.name); }
`,
      }),
    );

    test('a build names the pages in a warning, also from the cache of webpack', async () => {
      // Next puts this key in the version of the cache of webpack. In a container
      // it does not keep the key that it makes, so each build has a new cache.
      const key = Buffer.alloc(32, 1).toString('base64');
      const build = async () => {
        const host = await start('build', './ui', {
          NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: key,
        });
        expect((await host.exited).code).toBe(0);
        expect(host.events().some(({ type }) => type === 'committed')).toBe(
          true,
        );
        return host;
      };
      const pages =
        'pages/barrel, pages/create, pages/index, pages/ink, pages/recipe';
      expect((await build()).output()).toContain(warning(pages));
      const cached = await build();
      expect(compiled(cached)).toEqual([]);
      expect(cached.output()).toContain(warning(pages));
      // No warning when the project imports the published file itself.
      write({
        'pages/_app.jsx': `
import '../.pandamstyle/styles.css';
export default function App({ Component, pageProps }) { return <Component {...pageProps} />; }
`,
      });
      expect((await build()).output()).not.toContain('PMS_');
    });

    test('dev names the pages in a warning and serves them all', async () => {
      const host = await start('dev', './ui');
      const origin = `http://127.0.0.1:${await host.ready()}`;
      const status = async (name) => (await fetch(`${origin}/${name}`)).status;
      expect(await status('barrel')).toBe(200);
      await host.until(() => host.output().includes(warning('pages/barrel')));
      expect(await status('')).toBe(200);
      await host.until(() =>
        host.output().includes(warning('pages/barrel, pages/index')),
      );
      for (const name of ['plain', 'barrel', ''])
        expect(await status(name)).toBe(200);
      await host.wait('committed');
    });
  });
});

qualification('direct Next webpack owner', () => {
  // Loaded while the suite is defined, because `agent-helpers.js` registers a
  // hook. A skipped suite needs neither these nor the inspection bundle.
  const runs = qualification === describe;
  const { startDriver } = runs
    ? require('../../compiler/__tests__/pandamstyle/agent-standalone-support')
    : {};
  const { cleanup: cleanupDriver } = runs
    ? require('../../compiler/__tests__/pandamstyle/agent-bridge-support')
    : {};
  let project;
  let workspace;
  let dispatch;
  let attach;
  let hosts;

  beforeAll(() => {
    expect(require(path.join(installed, 'next/package.json')).version).toBe(
      '16.3.8',
    );
  });

  beforeEach(async () => {
    hosts = [];
    workspace = null;
    project = prepare();
    workspace = await startDriver(project.root, project.runtimeDir, {
      env: {
        NODE_OPTIONS: `--require=${path.join(fixture, 'preload.cjs')}`,
        PMS_FIXTURE_CLIENT_LEASES: path.join(
          project.tmp,
          'client-leases.jsonl',
        ),
      },
    });
    const grants = [
      'consult',
      'load-config',
      'manage-session',
      'materialize-audit',
      'publish',
    ];
    dispatch = (operation, input = {}) =>
      workspace.dispatch(operation, input, { grants });
    attach = () => dispatch('session.attach', { protocolVersions: [1] });
  });

  afterEach(async () => {
    try {
      await workspace?.dispose();
    } finally {
      await workspace?.kill();
      await cleanupDriver?.();
      await Promise.all((hosts ?? []).map((host) => host.cleanup()));
      if (project) fs.rmSync(project.tmp, { force: true, recursive: true });
    }
  });

  const start = async (...options) => {
    const host = await launch(project, ...options);
    hosts.push(host);
    return host;
  };
  const descriptor = () => {
    const files = entries(project.runtimeDir);
    expect(files.map((file) => path.extname(file)).sort()).toEqual([
      '.json',
      '.key',
      '.sock',
    ]);
    return JSON.parse(
      fs.readFileSync(
        path.join(
          project.runtimeDir,
          files.find((file) => file.endsWith('.json')),
        ),
        'utf8',
      ),
    );
  };
  const leaseCalls = () => {
    const file = path.join(project.tmp, 'client-leases.jsonl');
    return fs.existsSync(file)
      ? fs
          .readFileSync(file, 'utf8')
          .trimEnd()
          .split('\n')
          .map((line) => JSON.parse(line))
      : [];
  };
  const open = () =>
    dispatch('session.open', {
      config: 'pandamstyle.config.js',
      mode: 'standalone',
    });

  async function discover() {
    const envelope = await dispatch('discover', {
      include: ['owners', 'artifacts'],
    });
    expect(envelope.outcome).toBe('success');
    return envelope.result;
  }

  function assertBuildProvenance(artifacts, commit, revision) {
    expect(commit.revision).toEqual(revision);
    expect(commit.receipt.revision).toEqual(revision);
    expect(commit.receipt.generationId).toBeGreaterThan(0);
    expect(artifacts).toMatchObject({
      label: 'observed',
      generationId: commit.receipt.generationId,
      publishedBy: revision,
      freshness: { status: 'unverified', reason: 'owner-absent' },
    });
  }

  async function assertAttached(host) {
    const initialized = await host.wait('initialized');
    const registered = host
      .events()
      .find((event) => event.type === 'agent-bridge');
    expect(registered).toMatchObject({ started: true, leaseHeld: true });
    const advertised = descriptor();
    expect(advertised.owner).toEqual({
      kind: 'attached',
      host: 'next-webpack',
      pid: initialized.pid,
    });
    expect(advertised.sessionId).toBe(initialized.sessionId);
    assertProcessOwnsSockets(project, advertised);
    const attached = await attach();
    expect(attached.outcome).toBe('success');
    expect(attached.result.granted).toEqual(['consult']);
    const revision = attached.identities.revision;
    expect(revision).toEqual(initialized.revision);
    expect((await dispatch('session.status')).identities.revision).toEqual(
      revision,
    );
    expect(
      failure(
        await dispatch('audit.materialize', {
          rev: revision,
          expectedGenerationId: null,
        }),
      ),
    ).toEqual(['denied-access', 'missing-grant']);
    expect(failure(await dispatch('publish', { rev: revision }))).toEqual([
      'unsupported-capability',
      'host-session',
    ]);
    expect(failure(await open())).toEqual(['denied-access', 'owner-present']);
    return revision;
  }

  test.each(['dev', 'build'])(
    '%s attaches to the single compiling authority and publishes once',
    async (mode) => {
      const gate = mode === 'dev' ? 'done-last' : 'done-client';
      const holds = mode === 'dev' ? 'before-client,done-last' : gate;
      if (mode === 'build') holdBuildComplete(project);
      const host = await start(mode, { env: { PMS_FIXTURE_HOLD: holds } });
      if (mode === 'dev') {
        await host.wait('held', (event) => event.gate === 'before-client');
        expect(failure(await attach())).toEqual(outcome.absent);
        expect(entries(project.runtimeDir)).toEqual([]);
        expect(
          socketRows().some((row) => row[7] === `@${leaseName(project.out)}`),
        ).toBe(false);
        project.write('before-client', '');
      }
      await host.wait('held', (event) => event.gate === gate);
      const revision = await assertAttached(host);
      if (mode === 'dev') {
        expect(
          host.events().filter((event) => event.type === 'compilation-done'),
        ).toHaveLength(2);
        expect(
          host.events().filter((event) => event.type === 'prepared'),
        ).toEqual([]);
      }
      expect(
        host.events().filter((event) => event.type === 'committed'),
      ).toEqual([]);
      const checks = await Promise.all(
        Array.from({ length: 5 }, () => dispatch('check', { rev: revision })),
      );
      expect(checks.map((result) => failure(result))).toEqual(
        Array(5).fill(['success', undefined]),
      );
      expect(
        checks.every(
          (result) =>
            result.identities.revision.revisionId === revision.revisionId,
        ),
      ).toBe(true);
      expect(
        host.events().filter((event) => event.type === 'committed'),
      ).toEqual([]);
      project.write(gate, '');
      if (mode === 'build') {
        await host.wait('build-complete-held');
        expect(
          host
            .events()
            .filter((event) => ['prepared', 'committed'].includes(event.type)),
        ).toEqual([]);
        await assertAttached(host);
        project.write('build-complete', '');
      }
      const commit = await host.wait('committed');
      expect(commit.revision).toEqual(revision);
      const starts = host
        .events()
        .filter((event) => event.type === 'compilation-start');
      expect(new Set(starts.map((event) => event.compiler))).toEqual(
        new Set(['client', 'server', 'edge-server']),
      );
      expect(
        starts.every(
          (event) =>
            event.pid === commit.pid &&
            event.revision.revisionId === revision.revisionId,
        ),
      ).toBe(true);
      expect(
        host.events().filter((event) => event.type === 'initialized'),
      ).toHaveLength(1);
      if (mode === 'build') {
        expect(await host.exited).toEqual({ code: 0, signal: null });
        const close = host
          .events()
          .find((event) => event.type === 'agent-bridge' && event.closed);
        expect(close).toMatchObject({
          leaseHeld: true,
          bridgeListening: false,
        });
        expect(
          host.events().find((event) => event.type === 'closed')?.leaseHeld,
        ).toBe(false);
        expect(entries(project.runtimeDir)).toEqual([]);
        expect(failure(await dispatch('session.status'))).toEqual(
          outcome.closed,
        );
        expect(failure(await attach())).toEqual(outcome.absent);
        const discovered = await dispatch('discover', {
          include: ['owners', 'artifacts'],
        });
        expect(discovered.outcome).toBe('success');
        expect(discovered.result.owners.entries).toEqual([]);
        expect(discovered.result.artifacts).toMatchObject({
          label: 'observed',
          freshness: { status: 'unverified', reason: 'owner-absent' },
        });
      }
      expect(
        host.events().filter((event) => event.type === 'committed'),
      ).toHaveLength(1);
      expect(leaseCalls()).toEqual([]);
      if (mode === 'build') {
        expect((await open()).outcome).toBe('success');
        expect(leaseCalls()).toEqual(['\0' + leaseName(project.out)]);
      }
    },
  );

  test.each([
    { publication: 'prompt', delayMs: 0 },
    // Slower than the bound: time before `committed` is not part of the close.
    { publication: 'slow', delayMs: buildCloseMs + 200 },
  ])(
    'T3.6 build closes within one second of a $publication publication with a dispatched request and an idle attachment',
    async ({ delayMs }) => {
      holdBuildComplete(project);
      wrapAgentEntry(project, 'held-request-agent.mjs');
      const host = await start('build', {
        env:
          delayMs > 0 ? { PMS_FIXTURE_PUBLICATION_DELAY: String(delayMs) } : {},
      });
      const before = await host.wait('build-complete-held');
      expect(before.pid).toBe(host.child.pid);
      const revision = await assertAttached(host);
      const idle = await startDriver(project.root, project.runtimeDir);
      try {
        const attached = await idle.dispatch('session.attach', {
          protocolVersions: [1],
        });
        expect(attached.outcome).toBe('success');
        expect(attached.identities.revision).toEqual(revision);

        project.write('hold-agent-request', '');
        let settled = false;
        const pending = dispatch('session.status').finally(() => {
          settled = true;
        });
        await expect(host.wait('agent-request-held')).resolves.toMatchObject({
          pid: before.pid,
        });
        expect(settled).toBe(false);
        const released = process.hrtime.bigint();
        project.write('build-complete', '');
        const { bridgeClosed, closed, response, publicationMs } =
          await withinBuildClose(host, released, pending);
        if (delayMs > 0) expect(publicationMs).toBeGreaterThan(buildCloseMs);
        expect(bridgeClosed).toMatchObject({ pid: before.pid, closed: true });
        expect(closed).toMatchObject({ pid: before.pid, leaseHeld: false });
        expect(failure(response)).toEqual(outcome.closed);
        expect(failure(await idle.dispatch('session.status', {}))).toEqual(
          outcome.closed,
        );
        expect(await host.exited).toEqual({ code: 0, signal: null });
        expect(entries(project.runtimeDir)).toEqual([]);
        expect(failure(await attach())).toEqual(outcome.absent);
        const { owners, artifacts } = await discover();
        expect(owners).toMatchObject({ total: 0, entries: [] });
        assertBuildProvenance(
          artifacts,
          host.events().find((event) => event.type === 'committed'),
          revision,
        );
        expect(leaseCalls()).toEqual([]);
      } finally {
        await idle.kill();
      }
    },
  );

  async function assertBuildWithdrawn() {
    expect(entries(project.runtimeDir)).toEqual([]);
    expect(
      socketRows().some((row) => row[7] === `@${leaseName(project.out)}`),
    ).toBe(false);
    expect(failure(await attach())).toEqual(outcome.absent);
    const { owners, artifacts } = await discover();
    expect(owners).toMatchObject({
      label: 'advertised',
      verified: false,
      total: 0,
      entries: [],
    });
    expect(leaseCalls()).toEqual([]);
    return artifacts;
  }

  async function observeBuildStatus(revision) {
    const {
      rawAuthenticated,
    } = require('../../compiler/__tests__/pandamstyle/agent-bridge-support');
    const { client, ready } = await rawAuthenticated(
      project.runtimeDir,
      descriptor().endpoint.slice(0, -'.sock'.length),
    );
    expect(ready).toMatchObject({ t: 'ready', identities: { revision } });
    const { projectId, sessionId } = revision;
    let sent = 0;
    const request = () => {
      client.send({
        t: 'request',
        seq: ++sent,
        request: { protocolVersion: 1, operation: 'session.status', input: {} },
      });
      return client.next(2 + sent);
    };
    const assertEnvelope = (frame, seq) => {
      expect(frame).toMatchObject({
        t: 'response',
        seq,
        envelope: {
          outcome: 'success',
          identities: {
            projectId,
            sessionId,
            revision: { projectId, sessionId },
          },
        },
      });
      const { lastValidDesignSystem } = frame.envelope.identities;
      if (lastValidDesignSystem != null)
        expect(lastValidDesignSystem.derivedFromRevision).toMatchObject({
          projectId,
          sessionId,
        });
    };
    assertEnvelope(await request(), 1);
    return {
      request,
      async untilClosed() {
        while (!client.isClosed()) {
          const frame = await request();
          if (frame == null || frame.t === 'error') break;
        }
      },
      async assertClosed() {
        await client.closed;
        // Check the wire frames even when the SDK would reject an identity.
        const responses = client.frames.slice(2);
        expect(responses.length).toBeLessThanOrEqual(sent);
        responses.forEach((frame, index) => {
          if (frame.t === 'error' && index === responses.length - 1) {
            expect(frame).toMatchObject({
              seq: index + 1,
              outcome: 'owner-required',
              reason: 'owner-closed',
            });
          } else {
            assertEnvelope(frame, index + 1);
          }
        });
      },
    };
  }

  test.each([
    { signal: 'SIGINT', code: 130, gate: 'done-server' },
    { signal: 'SIGTERM', code: 143, gate: 'done-server' },
    { signal: 'SIGINT', code: 130, gate: 'build-complete' },
    { signal: 'SIGTERM', code: 143, gate: 'build-complete' },
  ])('T3.7 interrupts $gate with $signal', async ({ signal, code, gate }) => {
    const beforeCommit = gate === 'build-complete';
    const env = {
      PMS_FIXTURE_BUILD_SIGNALS: '1',
      ...(!beforeCommit && { PMS_FIXTURE_HOLD: gate }),
    };
    const leaseHeld = ({ out }) =>
      socketRows().some((row) => row[7] === `@${leaseName(out)}`);
    const stateFile = ({ root }) =>
      path.join(root, '..pandamstyle.pms-state.json');
    async function atBarrier(host, run) {
      const held = await (beforeCommit
        ? host.wait('build-complete-held')
        : host.wait('held', (event) => event.gate === gate));
      expect(held.pid).toBe(host.child.pid);
      expect(await host.wait('initialized')).toMatchObject({
        pid: held.pid,
        leaseHeld: true,
      });
      expect(leaseHeld(run)).toBe(true);
      expect(fs.existsSync(path.join(run.root, gate))).toBe(false);
    }
    async function interrupt(host, run) {
      expect(host.child.kill(signal)).toBe(true);
      const exit = await host.exited;
      const terminal = host
        .events()
        .filter(
          (event) =>
            event.pid === host.child.pid &&
            ['build-signal', 'build-exit'].includes(event.type),
        );
      expect(terminal).toMatchObject([
        { type: 'build-signal', signal },
        { type: 'build-exit', code: exit.code },
      ]);
      expect(leaseHeld(run)).toBe(false);
      expect(entries(run.runtimeDir)).toEqual([]);
      expect(
        host
          .events()
          .filter((event) => ['prepared', 'committed'].includes(event.type)),
      ).toEqual([]);
      expect(fs.existsSync(stateFile(run))).toBe(false);
      return { exit, listeners: terminal[0].listeners };
    }

    const control = prepare();
    let disabled;
    try {
      if (beforeCommit) holdBuildComplete(control);
      disabled = await launch(control, 'build', {
        env: { ...env, PMS_FIXTURE_AGENT: 'false' },
      });
      await atBarrier(disabled, control);
      expect(entries(control.runtimeDir)).toEqual([]);
      expect(
        disabled.events().filter((event) => event.type === 'agent-bridge'),
      ).toEqual([]);
      const reference = await interrupt(disabled, control);
      expect(reference).toEqual({
        exit: { code, signal: null },
        listeners: [1, 1],
      });

      if (beforeCommit) holdBuildComplete(project);
      wrapAgentEntry(project, 'held-request-agent.mjs');
      const host = await start('build', { env });
      await atBarrier(host, project);
      const revision = await assertAttached(host);
      const wire = await observeBuildStatus(revision);
      project.write('hold-agent-request', '');
      const pending = wire.request();
      expect(await host.wait('agent-request-held')).toMatchObject({
        pid: host.child.pid,
      });
      expect(await interrupt(host, project)).toEqual(reference);
      await pending;
      await wire.assertClosed();
      expect(failure(await dispatch('session.status'))).toEqual(outcome.closed);
      await assertBuildWithdrawn();
    } finally {
      try {
        await disabled?.cleanup();
      } finally {
        fs.rmSync(control.tmp, { force: true, recursive: true });
      }
    }
  });

  async function buildBaseline() {
    const host = await start('build', {
      label: 'baseline',
      env: { PMS_FIXTURE_BUILD_BASELINE: '1' },
    });
    const exit = await host.exited;
    if (exit.code !== 0 || exit.signal !== null)
      throw new Error(`Next baseline failed: ${host.output()}`);
    const events = host.events();
    const initialized = events.find((event) => event.type === 'initialized');
    expect(initialized.pid).toBe(host.child.pid);
    const commits = events.filter((event) => event.type === 'committed');
    expect(commits).toHaveLength(1);
    const artifacts = await assertBuildWithdrawn();
    assertBuildProvenance(artifacts, commits[0], initialized.revision);
    const snapshot = publicationSnapshot(project);
    expect(JSON.parse(snapshot.state)).toMatchObject({
      generationId: artifacts.generationId,
      artifactRevisionIdentity: initialized.revision,
      associationRevisionIdentity: initialized.revision,
    });
    expect(snapshot.members).toHaveProperty(['styles.css']);
    return { artifacts, snapshot, revision: initialized.revision };
  }

  function changeFixtureDefinition() {
    const original = fs.readFileSync(
      path.join(project.root, 'definition.mjs'),
      'utf8',
    );
    expect(original).toContain('"8px"');
    project.write('definition.mjs', original.replace('"8px"', '"9px"'));
  }

  async function releaseBuildComplete(baseline, env) {
    const host = await start('build', { env });
    expect(await host.wait('build-complete-held')).toMatchObject({
      pid: host.child.pid,
    });
    const revision = await assertAttached(host);
    expect(revision.sessionId).not.toBe(baseline.revision.sessionId);
    expect(publicationSnapshot(project)).toEqual(baseline.snapshot);
    project.write('build-complete', '');
    return { host, revision };
  }

  function assertBuildCommitAndClose(host, revision, artifactRevision) {
    const { pid } = host.child;
    const lifecycle = host
      .events()
      .filter(
        (event) =>
          ['committed', 'closed'].includes(event.type) ||
          (event.type === 'agent-bridge' && event.closed != null),
      );
    expect(lifecycle).toMatchObject([
      {
        type: 'committed',
        pid,
        revision,
        receipt: { revision, artifactRevision, associationRevision: revision },
      },
      {
        type: 'agent-bridge',
        pid,
        closed: true,
        leaseHeld: true,
        bridgeListening: false,
      },
      { type: 'closed', pid, leaseHeld: false },
    ]);
    return lifecycle[0];
  }

  test('C2 completes a new session and reuses the unchanged generation', async () => {
    holdBuildComplete(project);
    const baseline = await buildBaseline();
    const { host, revision } = await releaseBuildComplete(baseline);
    expect(await host.exited).toEqual({ code: 0, signal: null });
    const { receipt } = assertBuildCommitAndClose(
      host,
      revision,
      baseline.revision,
    );
    expect(receipt.generationId).toBe(baseline.artifacts.generationId);
    expect(failure(await dispatch('session.status'))).toEqual(outcome.closed);
    expect(await assertBuildWithdrawn()).toEqual(baseline.artifacts);

    const { state, members } = publicationSnapshot(project);
    const { artifactDigest, files } = JSON.parse(baseline.snapshot.state);
    expect(JSON.parse(state)).toMatchObject({
      generationId: receipt.generationId,
      artifactRevisionIdentity: baseline.revision,
      associationRevisionIdentity: revision,
      artifactDigest,
      files,
    });
    expect(members).toEqual(baseline.snapshot.members);
  });

  test('C3 preserves the newly committed generation after Next rejects the build', async () => {
    holdBuildComplete(project);
    const baseline = await buildBaseline();
    changeFixtureDefinition();
    const { host, revision } = await releaseBuildComplete(baseline, {
      PMS_FIXTURE_REJECT_AFTER_COMMIT: '1',
    });
    expect(await host.wait('after-commit-held')).toMatchObject({
      pid: host.child.pid,
    });
    const commit = assertBuildCommitAndClose(host, revision, revision);
    const { generationId } = commit.receipt;
    expect(generationId).toBeGreaterThan(baseline.artifacts.generationId);
    expect(failure(await dispatch('session.status'))).toEqual(outcome.closed);
    const published = publicationSnapshot(project);
    const memberFiles = Object.keys(published.members).sort();
    expect(Object.keys(JSON.parse(published.state).files).sort()).toEqual(
      memberFiles,
    );
    const {
      readPublishedGenerationMembers,
    } = require('../../../.pms-test-support/compiler-inspection.cjs');
    readPublishedGenerationMembers(project.out, commit.receipt, memberFiles);
    expect(published.members['styles.css'].digest).not.toBe(
      baseline.snapshot.members['styles.css'].digest,
    );
    project.write('reject-after-commit', '');

    expect(await host.exited).toEqual({ code: 1, signal: null });
    expect(host.output()).toContain('fixture rejection after onBuildComplete');
    assertBuildProvenance(await assertBuildWithdrawn(), commit, revision);
    expect(publicationSnapshot(project)).toEqual(published);
  });

  test.each([
    { phase: 'server emit', compiler: 'server', gate: 'emit-server' },
    {
      phase: 'edge-server emit',
      compiler: 'edge-server',
      gate: 'emit-edge-server',
    },
    { phase: 'client emit', compiler: 'client', gate: 'emit-client' },
    { phase: 'prerender', compiler: null, gate: 'done-client' },
  ])(
    'C4 preserves the previous publication after a failed $phase',
    async ({ phase, compiler, gate }) => {
      const baseline = await buildBaseline();
      changeFixtureDefinition();
      const diagnostic = `fixture rejected ${phase}`;
      if (compiler == null)
        project.write(
          'app/page.jsx',
          `export default function Page() { throw new Error(${JSON.stringify(diagnostic)}); }\n`,
        );
      const host = await start('build', {
        env: {
          PMS_FIXTURE_HOLD: gate,
          ...(compiler == null ? {} : { PMS_FIXTURE_REJECT_EMIT: compiler }),
        },
      });
      const held = await host.wait('held', (event) => event.gate === gate);
      expect(held.pid).toBe(host.child.pid);
      const revision = await assertAttached(host);
      expect(revision.sessionId).not.toBe(baseline.revision.sessionId);
      expect(publicationSnapshot(project)).toEqual(baseline.snapshot);
      const wire = await observeBuildStatus(revision);
      const duringFailure = wire.untilClosed();
      project.write(gate, '');

      const [exit] = await Promise.all([host.exited, duringFailure]);
      expect(exit).toEqual({ code: 1, signal: null });
      await wire.assertClosed();
      if (compiler == null) {
        expect(host.output()).toMatch(
          /Error occurred prerendering page "\/"[^\r\n]*\r?\nError: fixture rejected prerender\r?\n/,
        );
      } else {
        expect(host.output()).toContain(diagnostic);
        expect(
          host.events().filter((event) => event.type === 'webpack-hook-error'),
        ).toEqual([
          {
            type: 'webpack-hook-error',
            pid: host.child.pid,
            compiler,
            hook: 'emit',
            message: diagnostic,
          },
        ]);
      }
      expect(
        host
          .events()
          .filter((event) => ['prepared', 'committed'].includes(event.type)),
      ).toEqual([]);
      expect(failure(await dispatch('session.status'))).toEqual(outcome.closed);
      expect(await assertBuildWithdrawn()).toEqual(baseline.artifacts);
      expect(publicationSnapshot(project)).toEqual(baseline.snapshot);
    },
  );

  test.each([
    { cell: 'C5', stage: 'before-publication' },
    { cell: 'C6a', stage: 'committed' },
    { cell: 'C6b', stage: 'bridge-closed' },
  ])('$cell kills the build at $stage', async ({ stage }) => {
    holdBuildComplete(project);
    const host = await start('build', {
      env: { PMS_FIXTURE_STOP_BUILD: stage },
    });
    const before = await host.wait('build-complete-held');
    expect(before.pid).toBe(host.child.pid);
    const revision = await assertAttached(host);
    const advertised = descriptor();
    const announced = entries(project.runtimeDir);
    const state = path.join(project.root, '..pandamstyle.pms-state.json');
    expect(fs.existsSync(state)).toBe(false);

    const beforePublication = stage === 'before-publication';
    if (!beforePublication) {
      project.write('build-complete', '');
      await host.until(() => {
        try {
          return /^State:\s+T\b/m.test(
            fs.readFileSync(`/proc/${before.pid}/status`, 'utf8'),
          );
        } catch (error) {
          // A premature exit can remove /proc before the child close event.
          if (error.code !== 'ENOENT') throw error;
          return false;
        }
      });
    }
    const withdrawn = stage === 'bridge-closed';
    const remaining = withdrawn ? [] : announced;
    const events = host.events();
    const commits = events.filter((event) => event.type === 'committed');
    const closes = events.filter(
      (event) => event.type === 'agent-bridge' && event.closed != null,
    );
    expect(commits).toHaveLength(beforePublication ? 0 : 1);
    expect(closes).toHaveLength(withdrawn ? 1 : 0);
    if (withdrawn)
      expect(closes[0]).toMatchObject({
        pid: before.pid,
        closed: true,
        leaseHeld: true,
      });
    expect(events.filter((event) => event.type === 'closed')).toEqual([]);
    expect(entries(project.runtimeDir)).toEqual(remaining);
    const publishedState = beforePublication
      ? null
      : fs.readFileSync(state, 'utf8');

    expect(host.child.kill('SIGKILL')).toBe(true);
    expect(await host.exited).toEqual({ code: null, signal: 'SIGKILL' });
    expect(host.events()).toEqual(events);
    expect(failure(await attach())).toEqual(
      withdrawn ? outcome.absent : outcome.unreachable,
    );
    const { owners, artifacts } = await discover();
    expect(owners).toMatchObject({
      label: 'advertised',
      verified: false,
      total: withdrawn ? 0 : 1,
      entries: withdrawn
        ? []
        : [
            {
              rootDepth: 0,
              outDir: advertised.outDir,
              host: 'next-webpack',
              createdAt: advertised.createdAt,
            },
          ],
    });
    if (beforePublication) {
      expect(artifacts).toEqual({
        label: 'unknown',
        reason: 'requires-config',
        outDir: '.pandamstyle',
        directory: false,
        generationId: null,
        publishedBy: null,
        freshness: null,
      });
      expect(fs.existsSync(state)).toBe(false);
    } else {
      expect(commits[0].pid).toBe(before.pid);
      assertBuildProvenance(artifacts, commits[0], revision);
      expect(fs.readFileSync(state, 'utf8')).toBe(publishedState);
      expect(JSON.parse(publishedState)).toMatchObject({
        generationId: commits[0].receipt.generationId,
        artifactRevisionIdentity: revision,
      });
    }
    expect(entries(project.runtimeDir)).toEqual(remaining);
    expect(
      socketRows().some((row) => row[7] === `@${leaseName(project.out)}`),
    ).toBe(false);
    expect(leaseCalls()).toEqual([]);
  });

  test('K4 forced stop leaves three unusable entries and the next owner replaces them', async () => {
    wrapAgentEntry(project, 'k4-agent.mjs');
    const host = await start('dev', {
      env: { PMS_FIXTURE_K4: '1' },
      label: 'k4',
      exitTimeout: 100,
    });
    const held = await host.until(() =>
      host.events().find((event) => ['k4', 'initialized'].includes(event.type)),
    );
    expect(held.type).toBe('k4');
    const stale = descriptor();
    expect(stale.owner.pid).toBe(held.pid);
    expect(
      host
        .events()
        .filter((event) =>
          ['agent-bridge', 'initialized', 'compilation-start'].includes(
            event.type,
          ),
        ),
    ).toEqual([]);
    expect((await attach()).identities.revision.sessionId).toBe(
      stale.sessionId,
    );
    process.kill(held.pid, 'SIGSTOP');
    host.child.kill('SIGTERM');
    expect(await host.exited).toEqual({ code: 0, signal: null });
    expect(
      host.events().find((event) => event.type === 'server-exit'),
    ).toMatchObject({
      child: held.pid,
      code: null,
      signal: 'SIGKILL',
    });
    expect(
      host.events().filter((event) => event.type === 'signal-dispatched'),
    ).toEqual([]);
    expect(descriptor()).toEqual(stale);
    expect(failure(await attach())).toEqual(outcome.unreachable);
    expect(leaseCalls()).toEqual([]);

    const restarted = await start('dev', { label: 'after-k4' });
    const revision = await assertAttached(restarted);
    expect(revision.sessionId).not.toBe(stale.sessionId);
    expect(descriptor().keyId).not.toBe(stale.keyId);
  });

  test('a different Next build directory reaches the output lease and cannot replace the incumbent', async () => {
    holdBuildComplete(project);
    const incumbent = await start('build', { label: 'incumbent' });
    await incumbent.wait('build-complete-held');
    const revision = await assertAttached(incumbent);
    const original = descriptor();
    const contender = await start('build', {
      label: 'contender',
      env: { PMS_FIXTURE_DIST: '.next-contender' },
    });
    expect(await contender.exited).toEqual({ code: 1, signal: null });
    expect(
      contender.events().some((event) => event.type === 'webpack-config'),
    ).toBe(true);
    expect(contender.events().some((event) => event.type === 'closed')).toBe(
      true,
    );
    expect(
      contender.events().some((event) => event.type === 'agent-bridge'),
    ).toBe(false);
    expect(contender.output()).toContain(
      'Another process holds this output directory lease',
    );
    expect(descriptor()).toEqual(original);
    expect((await dispatch('check', { rev: revision })).outcome).toBe(
      'success',
    );
    expect((await attach()).identities.revision).toEqual(revision);
    project.write('build-complete', '');
    expect(await incumbent.exited).toEqual({ code: 0, signal: null });
  });

  test('a normal exit during partial registration removes the key', async () => {
    const host = await start('build', {
      env: { PMS_FIXTURE_PARTIAL_EXIT: '1' },
    });
    expect(await host.exited).toEqual({ code: 23, signal: null });
    const partial = host
      .events()
      .find((event) => event.type === 'partial-registration');
    expect(partial?.entries.map((name) => path.extname(name))).toEqual([
      '.key',
    ]);
    expect(
      host.events().filter((event) => event.type === 'agent-bridge'),
    ).toEqual([]);
    expect(entries(project.runtimeDir)).toEqual([]);
    expect(failure(await attach())).toEqual(outcome.absent);
    expect(
      socketRows().some((row) => row[7] === `@${leaseName(project.out)}`),
    ).toBe(false);
  });

  test('a late fallback compiler cannot keep the owner alive after primary watcher failure', async () => {
    fs.mkdirSync(path.join(project.root, 'pages'));
    project.write(
      'pages/boom.js',
      "export default function Page() { throw new Error('fixture route failure'); }",
    );
    project.write(
      'pages/_error.js',
      "if (typeof window === 'undefined') throw new Error('fixture error module failure'); export default function ErrorPage() { return 'error'; }",
    );
    const host = await start('dev');
    const port = await host.ready();
    const url = `http://127.0.0.1:${port}`;
    const home = await fetch(url);
    expect(home.status).toBe(200);
    await home.text();
    await host.wait('committed');
    const rev = await assertAttached(host);
    const broken = await fetch(url + '/boom');
    expect(broken.status).toBe(500);
    await broken.text();
    await host.wait('webpack-config', (event) => event.fallback);
    expect(
      host.events().filter((event) => event.type === 'watchClose'),
    ).toEqual([]);
    expect((await dispatch('session.status')).identities.revision).toEqual(rev);

    project.write('fail-emit', '');
    fs.appendFileSync(
      path.join(project.root, 'app/client.jsx'),
      '\n// trigger primary failure\n',
    );
    const closed = await host.wait('closed');
    expect(closed.leaseHeld).toBe(false);
    expect(
      host
        .events()
        .filter((event) => event.type === 'watchClose' && !event.fallback),
    ).toHaveLength(3);
    expect(entries(project.runtimeDir)).toEqual([]);
    expect(failure(await dispatch('session.status'))).toEqual(outcome.closed);
    expect(failure(await attach())).toEqual(outcome.absent);

    const afterClose = host.events().length;
    fs.rmSync(path.join(project.root, 'fail-emit'));
    fs.appendFileSync(
      path.join(project.root, 'app/client.jsx'),
      '\n// trigger late compiler\n',
    );
    await host.until(() =>
      host
        .events()
        .slice(afterClose)
        .find((event) => event.type === 'fallback-done' && event.errors),
    );
    expect(
      host
        .events()
        .slice(afterClose)
        .filter((event) =>
          ['agent-bridge', 'initialized', 'prepared', 'committed'].includes(
            event.type,
          ),
        ),
    ).toEqual([]);
    expect(failure(await attach())).toEqual(outcome.absent);
  });

  // AG-13.2: each cause is repaired before the next one, in one host.
  test('the refusals of a dev host are states that an attached agent reads', async () => {
    const definitionText = fs.readFileSync(
      path.join(project.root, 'definition.mjs'),
      'utf8',
    );
    const client = (display, extra = '') => `
'use client';
import { create, props } from '../.pandamstyle/design.js';
${extra}
const styles = create({ box: { display: '${display}' } });
export default function Client() { return <p {...props(styles.box)}>owner fixture</p>; }
`;
    const writeClient = (text) => project.write('app/client.jsx', text);
    writeClient(client('block'));
    const gates = ['client', 'server', 'edge-server'].map(
      (name) => `before-${name}`,
    );
    const release = () => gates.forEach((gate) => project.write(gate, ''));
    release();
    const host = await start('dev', {
      env: { PMS_FIXTURE_HOLD: gates.join(',') },
    });
    const port = await host.ready();
    const page = await fetch(`http://127.0.0.1:${port}`);
    expect(page.status).toBe(200);
    await page.text();
    await host.wait('committed');
    expect((await attach()).outcome).toBe('success');
    const status = async () => {
      const response = await dispatch('session.status');
      expect(response.outcome).toBe('success');
      return response;
    };
    const until = async (reason) => {
      let result;
      for (let tries = 0; tries < 800; tries += 1) {
        ({ result } = await status());
        if ((result.hostFailure?.reason ?? null) === reason) return result;
        await delay(25);
      }
      throw new Error(`no ${reason}: ${JSON.stringify(result)}`);
    };
    // A compilation that began after event number `from` and ended refused.
    const refusedCompilation = (from, accept) =>
      host.until(() => {
        const events = host.events().slice(from);
        return events.some(
          (done, index) =>
            done.type === 'compilation-done' &&
            done.errors &&
            accept(done) &&
            events
              .slice(0, index)
              .some(
                ({ type, compiler }) =>
                  type === 'compilation-start' && compiler === done.compiler,
              ),
        );
      });
    let served = await until(null);
    expect(served.generationId).toBeGreaterThan(0);
    const refusal = async (cause, reason, causeCode) => {
      cause();
      const refused = await until(reason);
      expect(refused.hostFailure).toEqual({
        code: 'PMS_WATCHER_UNAVAILABLE',
        rule: 'next.compilation',
        reason,
        causeCode,
      });
      expect(refused.generationId).toBe(served.generationId);
      expect(JSON.stringify(refused)).not.toContain('SECRET');
    };
    const repaired = async (repair) => {
      repair();
      const result = await until(null);
      expect(result.validity).toBe('valid');
      expect(result.generationId).toBeGreaterThan(served.generationId);
      served = result;
    };

    await refusal(
      () => project.write('definition.mjs', 'export default { SECRET'),
      'refresh-failed',
      null,
    );
    // A saved page does not take the definition.
    const before = host.events().length;
    writeClient(client('grid'));
    await refusedCompilation(before, () => true);
    expect((await status()).result.hostFailure?.reason).toBe('refresh-failed');
    await repaired(() => project.write('definition.mjs', definitionText));

    const saved = path.join(project.tmp, 'saved');
    await refusal(
      () => {
        fs.renameSync(project.out, saved);
        fs.writeFileSync(project.out, '');
        writeClient(client('flex'));
      },
      'publication',
      'PMS_INVALID_OUTPUT',
    );
    await repaired(() => {
      fs.rmSync(project.out);
      fs.renameSync(saved, project.out);
      writeClient(client('inline-block'));
    });

    await refusal(
      () =>
        project.write(
          'app/client.jsx',
          client('grid', "import 'absent-package';"),
        ),
      'host-compilation',
      null,
    );
    await repaired(() => writeClient(client('grid')));

    // The service refuses the path of the link. It comes alone: the watcher can
    // report a page saved with it in another transaction, which is served. The
    // state ends when the host has discovered and served the other files, in
    // some milliseconds, so the compilation waits until it is read.
    const outside = path.join(project.tmp, 'outside.js');
    fs.writeFileSync(outside, 'export const outside = 1;\n');
    for (const gate of gates) fs.rmSync(path.join(project.root, gate));
    await refusal(
      () => {
        fs.symlinkSync(outside, path.join(project.root, 'app/link.js'));
      },
      'refresh-failed',
      'PMS_INVALID_REQUEST',
    );
    await repaired(release);
    // The state has ended already, so the publication tells of the next page.
    fs.rmSync(path.join(project.root, 'app/link.js'));
    writeClient(client('inline-flex'));
    await host.wait(
      'committed',
      ({ receipt }) => receipt.generationId > served.generationId,
    );
    served = await until(null);

    // #496: the log of Next has the cause of each refused edit.
    for (const name of ['absent', 'other']) {
      writeClient(
        client(
          'grid',
          `const refused = create({ a: { color: token('colors.${name}') } });`,
        ).replace('create, props', 'create, props, token'),
      );
      const cause = `PMS_UNKNOWN_TOKEN: Unknown token: colors.${name}. (app/client.jsx:4:`;
      await host.until(() => host.output().includes(cause));
      expect((await status()).result.generationId).toBe(served.generationId);
    }
    expect(host.output()).not.toContain('requires a valid current revision');
    writeClient(client('flex'));
    await host.wait(
      'committed',
      ({ receipt }) => receipt.generationId > served.generationId,
    );
    served = await until(null);

    // `check` gives an invalid page, so it is no failure of the host.
    for (const statement of [
      "import './absent.js';",
      "const name = 'a'; import('./' + name);",
    ]) {
      const from = host.events().length;
      writeClient(client('grid', statement));
      let checked;
      for (let tries = 0; tries < 800; tries += 1) {
        const current = await status();
        if (current.result.validity === 'invalid') {
          const rev = current.identities.revision;
          checked = await dispatch('check', { rev });
          // A late watcher event can supersede the revision of the status.
          if (checked.outcome !== 'stale-revision') break;
        }
        await delay(25);
      }
      expect(checked?.result?.document.diagnostics).toMatchObject([
        { source: { file: 'app/client.jsx', line: 4 } },
      ]);
      // The host has told what it makes of the invalid revision.
      const { publishedRevision } = (await status()).result;
      await refusedCompilation(
        from,
        ({ revision }) => revision.revisionId > publishedRevision.revisionId,
      );
      const after = (await status()).result;
      expect(after.hostFailure).toBeNull();
      expect(after.generationId).toBe(served.generationId);
      writeClient(client('block', `// ${statement}`));
      const isNewer = ({ receipt }) =>
        receipt.generationId > after.generationId;
      await host.wait('committed', isNewer);
      const { result } = await status();
      served = result;
      // The status can already have a later commit of the same page.
      await host.wait(
        'committed',
        (event) =>
          isNewer(event) && event.receipt.generationId === result.generationId,
      );
    }
  });

  test.each([5, 10, 100])(
    'the host settles after a watcher event that is %i ms late',
    async (late) => {
      const page = (display, name) => `
'use client';
import { create, props } from '../.pandamstyle/design.js';
const styles = create({ box: { display: '${display}' } });
export default function ${name}() { return <p {...props(styles.box)}>${name}</p>; }
`;
      const host = await start('dev', {
        env: { PMS_FIXTURE_WATCH_DELAY: String(late) },
      });
      const port = await host.ready();
      const response = await fetch(`http://127.0.0.1:${port}`);
      expect(response.status).toBe(200);
      await response.text();
      await host.wait('committed');
      expect((await attach()).outcome).toBe('success');
      // Next compiles again after a publication, and that hides a lost change.
      const idle = async () => {
        for (let seen = -1; seen !== host.events().length; await delay(1000))
          seen = host.events().length;
      };
      // One change, its late event, and then nothing until the host is ready.
      const settles = async (file, change, served) => {
        await idle();
        const from = host.events().length;
        change();
        await host.until(() =>
          host
            .events()
            .slice(from)
            .some(
              (event) => event.type === 'late-watch' && event.file === file,
            ),
        );
        let last;
        for (let tries = 0; tries < 400; tries += 1) {
          const { identities, result } = await dispatch('session.status');
          last = result;
          if (
            result.hostFailure === null &&
            result.validity === 'valid' &&
            result.publishedRevision.revisionId ===
              identities.revision.revisionId &&
            served(
              fs.readFileSync(path.join(project.out, 'styles.css'), 'utf8'),
            )
          )
            return;
          await delay(25);
        }
        throw new Error(`${file} is not settled: ${JSON.stringify(last)}`);
      };
      const write = (file, text) => () => project.write(`app/${file}`, text);
      const has = (display) => (css) => css.includes(`display:${display}`);

      for (const display of ['grid', 'flex', 'inline-block'])
        await settles(
          'client.jsx',
          write('client.jsx', page(display, 'Client')),
          has(display),
        );
      // No compiler reads this page, so only its event tells of it.
      await settles(
        'unused.jsx',
        write('unused.jsx', page('inline-flex', 'Unused')),
        has('inline-flex'),
      );
      // The repair comes while the compilers refuse the page before it.
      const from = host.events().length;
      project.write('app/client.jsx', 'const = ;\n');
      await host.until(() =>
        host
          .events()
          .slice(from)
          .some((event) => event.type === 'compilation-done' && event.errors),
      );
      await settles(
        'client.jsx',
        write('client.jsx', page('grid', 'Client')),
        has('grid'),
      );
      const outside = path.join(project.tmp, 'outside.js');
      fs.writeFileSync(outside, 'export const outside = 1;\n');
      await settles(
        'link.js',
        () => fs.symlinkSync(outside, path.join(project.root, 'app/link.js')),
        has('grid'),
      );
    },
  );

  test('an observer fault after registration unwinds the endpoint and permits a fresh build', async () => {
    const faulty = await start('build', {
      label: 'observer',
      env: { PMS_FIXTURE_THROW_EVENT: 'initialized' },
    });
    expect(await faulty.exited).toEqual({ code: 1, signal: null });
    expect(faulty.output()).toContain('fixture observer failure');
    const events = faulty.events();
    const started = events.findIndex(
      (event) => event.type === 'agent-bridge' && event.started,
    );
    const closedBridge = events.findIndex(
      (event) => event.type === 'agent-bridge' && event.closed,
    );
    const closedOwner = events.findIndex((event) => event.type === 'closed');
    expect(started).toBeGreaterThanOrEqual(0);
    expect(closedBridge).toBeGreaterThan(started);
    expect(closedOwner).toBeGreaterThan(closedBridge);
    expect(events[closedBridge]).toMatchObject({
      leaseHeld: true,
      bridgeListening: false,
    });
    expect(events[closedOwner].leaseHeld).toBe(false);
    expect(entries(project.runtimeDir)).toEqual([]);
    expect(failure(await attach())).toEqual(outcome.absent);

    holdBuildComplete(project);
    const retry = await start('build', { label: 'after-observer' });
    await retry.wait('build-complete-held');
    const revision = await assertAttached(retry);
    expect(revision.sessionId).not.toBe(events[started].revision.sessionId);
    project.write('build-complete', '');
    expect(await retry.exited).toEqual({ code: 0, signal: null });
  });

  test.each(['dev', 'build'])(
    '%s rejects a write grant before webpack creates an owner',
    async (mode) => {
      const host = await start(mode, {
        env: {
          PMS_FIXTURE_AGENT: JSON.stringify({ grants: ['consult', 'publish'] }),
        },
      });
      expect(await host.exited).toEqual({ code: 1, signal: null });
      expect(host.output()).toContain('only supported Next webpack grants');
      expect(
        host
          .events()
          .filter(
            (event) =>
              event.type !== 'server-exit' &&
              !(mode === 'dev' && event.type === 'http-listening'),
          ),
      ).toEqual([]);
      expect(entries(project.runtimeDir)).toEqual([]);
      expect(failure(await attach())).toEqual(outcome.absent);
    },
  );

  test('agent:false keeps a running build private and publishes normally', async () => {
    holdBuildComplete(project);
    const host = await start('build', { env: { PMS_FIXTURE_AGENT: 'false' } });
    await host.wait('build-complete-held');
    expect((await host.wait('initialized')).leaseHeld).toBe(true);
    expect(
      host.events().filter((event) => event.type === 'agent-bridge'),
    ).toEqual([]);
    expect(entries(project.runtimeDir)).toEqual([]);
    expect(failure(await attach())).toEqual(outcome.absent);
    expect(failure(await open())).toEqual(['denied-access', 'output-owned']);
    project.write('build-complete', '');
    expect(await host.exited).toEqual({ code: 0, signal: null });
    expect(
      host.events().filter((event) => event.type === 'committed'),
    ).toHaveLength(1);
  });

  test('#444 without a session module, the standalone owner has the project of the Next server', async () => {
    const bin = path.join(repo, 'packages/agent/bin/pandamstyle-agent.js');
    const agent = (...args) => {
      const result = spawnSync(process.execPath, [bin, ...args], {
        cwd: project.root,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, XDG_RUNTIME_DIR: project.runtime },
      });
      return { status: result.status, ...JSON.parse(result.stdout) };
    };
    const standalone = ['--owner', 'standalone'];
    const project444 = ({ status, identities }) => ({
      status,
      projectId: identities.projectId,
      systemId: identities.designSystem?.systemId,
    });
    // The sources import `design.js`, the default name of this host only.
    const alone = agent('check', ...standalone);
    expect(failure(alone)).toEqual(['success', undefined]);
    expect(alone.identities.projectId).toBe(fs.realpathSync(project.root));
    expect(entries(project.out)).toEqual([]);

    const running = await start('dev');
    await running.ready();
    await running.wait('committed');
    const attached = agent('check', '--rev', 'session');
    expect(project444(attached)).toEqual(project444(alone));
    expect(failure(agent('check', ...standalone))).toEqual([
      'denied-access',
      'owner-present',
    ]);
    await running.cleanup();

    // Turbopack needs its coordinator to start, and not to be read.
    const write = (options, config = '{}') =>
      project.write(
        'next.config.mjs',
        `import { withPandamStyle } from '@pandamstyle/next';
const definition = './definition.mjs';
export default async (phase, context) => ({
  ...(await withPandamStyle({ definition, ${options} })(${config})(phase, context)),
  poweredByHeader: false,
});`,
      );
    write(
      "backend: 'turbopack', publicationMode: phase === 'phase-development-server' ? 'semantic-dev' : 'strict', roots: ['./app']",
    );
    expect(project444(agent('check', ...standalone))).toEqual(
      project444(alone),
    );
    // What the host refuses, and a configuration without PandamStyle.
    write("backend: 'webpack', roots: ['./app']", "{ output: 'export' }");
    expect(failure(agent('check', ...standalone))).toEqual([
      'constraint-violation',
      'host-config-unusable',
    ]);
    project.write('next.config.mjs', 'export default {};');
    expect(failure(agent('check', ...standalone))).toEqual([
      'invalid-input',
      'host-config-absent',
    ]);
  });

  test.each([false, true])(
    'W10 with open HTTP connection, forced=%s',
    async (forced) => {
      const host = await start('dev', { exitTimeout: forced ? 100 : 1000 });
      const port = await host.ready();
      await host.wait('committed');
      const revision = await assertAttached(host);
      const before = descriptor();
      const beforeEntries = entries(project.runtimeDir);
      const socket = await openHttpConnection(port);
      try {
        await host.wait(
          'http-accepted',
          (event) => event.remotePort === socket.localPort,
        );
        if (forced) process.kill(before.owner.pid, 'SIGSTOP');
        host.child.kill('SIGTERM');
        if (!forced) {
          const delivered = await host.wait('signal-dispatched');
          const withdrawn = await host.wait('signal-withdrew');
          expect(delivered).toMatchObject({
            pid: before.owner.pid,
            signal: 'SIGTERM',
          });
          expect(delivered.entries.sort()).toEqual(beforeEntries);
          expect(withdrawn.entries).toEqual([]);
        }
        expect(await host.exited).toEqual({ code: 0, signal: null });
        if (forced) {
          expect(
            host.events().find((event) => event.type === 'server-exit'),
          ).toMatchObject({
            child: before.owner.pid,
            code: null,
            signal: 'SIGKILL',
          });
          expect(
            host.events().filter((event) => event.type === 'signal-dispatched'),
          ).toEqual([]);
          expect(descriptor()).toEqual(before);
        } else {
          expect(entries(project.runtimeDir)).toEqual([]);
        }
        expect(failure(await attach())).toEqual(
          forced ? outcome.unreachable : outcome.absent,
        );
        expect(leaseCalls()).toEqual([]);
      } finally {
        socket.destroy();
      }

      // Reuse the default label. Even a reused port must belong to this launch.
      const restarted = await start('dev');
      const restartedPort = await restarted.ready();
      expect((await assertAttached(restarted)).sessionId).not.toBe(
        revision.sessionId,
      );
      const after = descriptor();
      expect(after.keyId).not.toBe(before.keyId);
      const listeners = (run) =>
        run.events().filter((event) => event.type === 'http-listening');
      expect(listeners(restarted)).toEqual([
        { type: 'http-listening', pid: after.owner.pid, port: restartedPort },
      ]);
      expect(listeners(host)).toEqual([
        { type: 'http-listening', pid: before.owner.pid, port },
      ]);
      expect(failure(await dispatch('check', { rev: revision }))).toEqual([
        'stale-revision',
        'session-changed',
      ]);
    },
  );

  test('the opt-in audit write leaves webpack and its browser channel quiet', async () => {
    const host = await start('dev', {
      env: {
        PMS_FIXTURE_HMR_SEQUENCE: '1',
        PMS_FIXTURE_AGENT: JSON.stringify({
          grants: ['consult', 'materialize-audit'],
        }),
      },
    });
    const port = await host.ready();
    const response = await fetch(`http://127.0.0.1:${port}/`);
    expect(await response.text()).toContain('owner fixture');
    expect(response.status).toBe(200);
    await host.wait('committed');
    const messages = [];
    const hmrUrl = `ws://127.0.0.1:${port}/_next/hmr`;
    const webSocket = new WebSocket(hmrUrl);
    webSocket.addEventListener('message', (message) =>
      messages.push(JSON.parse(message.data)),
    );
    try {
      const sync = await host.until(() =>
        messages.find((message) => message.type === 'sync'),
      );
      expect(sync.hash).toMatch(/\S/);
      const beforeEdit = host.events().length;
      const beforeEditMessages = messages.length;
      const client = path.join(project.root, 'app/client.jsx');
      fs.writeFileSync(
        client,
        fs
          .readFileSync(client, 'utf8')
          .replace('owner fixture', 'edited fixture'),
      );
      await host.until(() =>
        host
          .events()
          .slice(beforeEdit)
          .find((event) => event.type === 'invalid'),
      );
      const built = await host.until(() =>
        messages
          .slice(beforeEditMessages)
          .find(
            (message) => message.type === 'built' && message.hash !== sync.hash,
          ),
      );
      expect(built.hash).toMatch(/\S/);
      expect(built.errors).toEqual([]);
      const committed = await host.until(() =>
        host
          .events()
          .slice(beforeEdit)
          .find((event) => event.type === 'committed'),
      );
      const edited = await fetch(`http://127.0.0.1:${port}/`);
      expect(edited.status).toBe(200);
      expect(await edited.text()).toContain('edited fixture');
      expect((await attach()).result.granted).toEqual([
        'consult',
        'materialize-audit',
      ]);
      const status = await dispatch('session.status');
      expect(status.identities.revision).toEqual(committed.revision);
      // Check the updated Next stats on the original socket. A sync can
      // arrive while other broadcasts are still waiting to be sent.
      const beforeSync = messages.length;
      const probe = new WebSocket(hmrUrl);
      const afterEdit = await host
        .until(() =>
          messages.slice(beforeSync).find((message) => message.type === 'sync'),
        )
        .finally(() => probe.close());
      expect(afterEdit.hash).toMatch(/\S/);
      expect(afterEdit.hash).not.toBe(sync.hash);
      expect(afterEdit.errors).toEqual([]);
      // The edit ends with the App Router refresh. Next compiles the client and
      // the server in either order. Client first, it builds the client again
      // and publishes that build after the refresh; server first, one round is
      // enough and no build follows the refresh. In both orders the edit is
      // over when a build answers the last `building`. Require receipt of every
      // outstanding broadcast on this socket.
      let quietSince;
      let beforeAudit;
      let beforeAuditMessages;
      let completedBuild;
      await host.until(() => {
        const events = host.events();
        if (
          events.length !== beforeAudit ||
          messages.length !== beforeAuditMessages
        ) {
          beforeAudit = events.length;
          beforeAuditMessages = messages.length;
          const editEvents = events.slice(beforeEdit);
          const running = new Set();
          for (const event of editEvents) {
            if (event.type === 'compilation-start') running.add(event.compiler);
            if (event.type === 'compilation-done')
              running.delete(event.compiler);
          }
          const published = editEvents.filter(
            (event) => event.type === 'hmr-published',
          );
          const lastSequence = (type) =>
            published.findLast((event) => event.messageType === type)
              ?.fixtureSequence;
          const received = new Map(
            messages
              .slice(beforeEditMessages)
              .map((message) => [message.fixtureSequence, message]),
          );
          completedBuild =
            lastSequence('serverComponentChanges') != null &&
            lastSequence('built') > lastSequence('building') &&
            received.get(lastSequence('built'));
          quietSince =
            running.size === 0 &&
            completedBuild &&
            published.every((event) => received.has(event.fixtureSequence))
              ? Date.now()
              : null;
        }
        return quietSince != null && Date.now() - quietSince >= 500;
      });
      expect(completedBuild.hash).toMatch(/\S/);
      expect(completedBuild.hash).not.toBe(sync.hash);
      expect(completedBuild.errors).toEqual([]);
      expect(webSocket.readyState).toBe(WebSocket.OPEN);
      const start = Date.now();
      const audit = await dispatch('audit.materialize', {
        rev: status.identities.revision,
        expectedGenerationId: status.result.generationId,
      });
      expect(audit.outcome).toBe('success');
      expect(audit.result.revision).toEqual(status.identities.revision);
      expect(fs.statSync(audit.result.path).mtimeMs).toBeGreaterThanOrEqual(
        start - 25,
      );
      expect(hash(fs.readFileSync(audit.result.path))).toBe(
        audit.result.sha256,
      );
      await delay(700);
      expect(webSocket.readyState).toBe(WebSocket.OPEN);
      const hmrActivity = [
        'building',
        'built',
        'addedPage',
        'removedPage',
        'reloadPage',
        'serverComponentChanges',
        'middlewareChanges',
        'clientChanges',
        'serverOnlyChanges',
        'staticParamsChanged',
      ];
      const auditEvents = host.events().slice(beforeAudit);
      expect(
        auditEvents.filter((event) =>
          [
            'invalid',
            'watchRun',
            'compilation-start',
            'compilation-done',
            'committed',
          ].includes(event.type),
        ),
      ).toEqual([]);
      expect(
        messages
          .slice(beforeAuditMessages)
          .filter((message) => hmrActivity.includes(message.type)),
      ).toEqual([]);
      expect(
        auditEvents.filter(
          (event) =>
            event.type === 'hmr-published' &&
            hmrActivity.includes(event.messageType),
        ),
      ).toEqual([]);
      expect((await dispatch('session.status')).identities).toEqual(
        status.identities,
      );
    } finally {
      webSocket.close();
    }
  });
});

const devStopQualification =
  process.env.PMS_NEXT_WEBPACK_TEST_DEV_SIGNALS === '1'
    ? qualification
    : describe.skip;

describe('direct Next webpack dev stop qualification', () => {
  const idlePairs = 88;
  const idleSignals = [
    { signal: 'SIGINT', code: 130 },
    { signal: 'SIGTERM', code: 143 },
  ];
  const upgradePath = '/_next/webpack-hmr';
  const upgradeRequest = [
    `GET ${upgradePath} HTTP/1.1`,
    'Host: localhost',
    'Connection: Upgrade',
    'Upgrade: websocket',
    'Sec-WebSocket-Version: 13',
    'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
    '',
    '',
  ].join('\r\n');

  function requireNextVersion() {
    expect(require(path.join(installed, 'next/package.json')).version).toBe(
      '16.3.8',
    );
  }

  async function sample(
    { signal, exitTimeout, open = exitTimeout === null },
    disabled,
  ) {
    const project = prepare();
    let host;
    let socket;
    try {
      host = await launch(project, 'dev', {
        observeDevStop: true,
        exitTimeout,
        env: disabled ? { PMS_FIXTURE_AGENT: 'false' } : {},
      });
      const port = await host.ready();
      const {
        pid: cli,
        child: server,
        exitTimeout: timer,
      } = await host.wait('server-fork');
      expect(cli).toBe(host.child.pid);
      expect(server).not.toBe(cli);
      expect(timer).toBe(exitTimeout === null ? null : String(exitTimeout));
      expect(await host.wait('initialized')).toMatchObject({
        pid: server,
        leaseHeld: true,
      });
      expect((await host.wait('committed')).pid).toBe(server);
      expect(
        entries(project.runtimeDir)
          .map((file) => path.extname(file))
          .sort(),
      ).toEqual(disabled ? [] : ['.json', '.key', '.sock']);

      if (open) {
        socket = await openHttpConnection(port, upgradeRequest);
        socket.resume();
        const fromClient = (event) => event.remotePort === socket.localPort;
        expect((await host.wait('http-accepted', fromClient)).pid).toBe(server);
        expect(await host.wait('http-upgrade', fromClient)).toMatchObject({
          pid: server,
          url: upgradePath,
        });
        expect(socket.readyState).toBe('open');
        expect(socket.bytesRead).toBe(0);
      }

      const sentAt = process.hrtime.bigint();
      expect(host.child.kill(signal)).toBe(true);
      const cliStatus = await host.exited;
      const events = host.events();
      const forks = events.filter((event) => event.type === 'server-fork');
      const exits = events.filter((event) => event.type === 'server-exit');
      expect(forks).toHaveLength(1);
      expect(exits).toHaveLength(1);
      const [serverExit] = exits;
      expect(serverExit).toMatchObject({ pid: cli, child: server });
      expect(host.cliExit()).toMatchObject(cliStatus);
      expect(
        events.filter((event) => event.type === 'http-accepted'),
      ).toHaveLength(socket ? 1 : 0);
      expect(
        events.filter((event) =>
          ['signal-dispatched', 'signal-withdrew'].includes(event.type),
        ),
      ).toEqual([]);

      const serverEnd = BigInt(serverExit.at);
      const cliEnd = BigInt(host.cliExit().at);
      expect(serverEnd).toBeGreaterThanOrEqual(sentAt);
      expect(cliEnd).toBeGreaterThanOrEqual(serverEnd);
      return {
        server: { code: serverExit.code, signal: serverExit.signal },
        cli: cliStatus,
        serverMs: Number(serverEnd - sentAt) / 1e6,
        cliMs: Number(cliEnd - sentAt) / 1e6,
      };
    } finally {
      socket?.destroy();
      try {
        await host?.cleanup();
      } finally {
        fs.rmSync(project.tmp, { force: true, recursive: true });
      }
    }
  }

  function compareDurations(disabled, enabled, endpoint) {
    const ordered = (samples) =>
      samples.map((run) => run[endpoint]).sort((a, b) => a - b);
    const reference = ordered(disabled);
    const candidate = ordered(enabled);
    const middle = reference.length / 2;
    const trim = Math.floor(reference.length / 10);
    const median = (series) => (series[middle - 1] + series[middle]) / 2;
    return {
      disabledMedian: median(reference),
      enabledMedian: median(candidate),
      difference: Math.abs(median(reference) - median(candidate)),
      tolerance: Math.max(1, reference.at(-1 - trim) - reference[trim]),
    };
  }

  devStopQualification(
    'T3.8(a,e) deterministic direct Next webpack dev stops',
    () => {
      const repetitions = 10;
      const raisedTimeout = 5000;
      beforeAll(requireNextVersion);

      test.each([
        { signal: 'SIGINT', code: 130, exitTimeout: null },
        { signal: 'SIGTERM', code: 143, exitTimeout: null },
        { signal: 'SIGINT', code: 130, exitTimeout: raisedTimeout },
        { signal: 'SIGTERM', code: 143, exitTimeout: raisedTimeout },
      ])(
        '$signal, NEXT_EXIT_TIMEOUT_MS=$exitTimeout',
        async (cell) => {
          const disabled = [];
          const enabled = [];
          for (let pair = 0; pair < repetitions; pair += 1) {
            disabled.push(await sample(cell, true));
            enabled.push(await sample(cell, false));
          }

          const server = compareDurations(disabled, enabled, 'serverMs');
          const cli = compareDurations(disabled, enabled, 'cliMs');
          process.stdout.write(
            `T3.8 ${JSON.stringify({ ...cell, disabled, enabled, server, cli })}\n`,
          );

          const open = cell.exitTimeout === null;
          const expected = open
            ? { code: null, signal: 'SIGKILL' }
            : { code: cell.code, signal: null };
          const baseline = disabled.map((run) => run.server);
          if (
            open &&
            baseline.some(
              ({ code, signal }) => code !== null || signal !== 'SIGKILL',
            )
          ) {
            throw new Error(
              `T3.8(e) open connection condition not reproduced for ${cell.signal}: ${JSON.stringify(baseline)}`,
            );
          }
          expect(baseline).toEqual(Array(repetitions).fill(expected));
          expect(enabled.map((run) => run.server)).toEqual(
            Array(repetitions).fill(expected),
          );
          for (const [index, run] of enabled.entries()) {
            expect(run.cli).toEqual(disabled[index].cli);
            expect(run.cli).toEqual({ code: 0, signal: null });
          }
          expect(server.difference).toBeLessThan(server.tolerance);
          expect(cli.difference).toBeLessThan(cli.tolerance);
        },
        300000,
      );
    },
  );

  function serverClass({ code, signal }, expectedCode) {
    if (code === expectedCode && signal === null) return 'signal-code';
    if (code === null && signal === 'SIGKILL') return 'kill';
    return 'other';
  }

  function exactPairedP(disabledOnly, enabledOnly) {
    const discordant = disabledOnly + enabledOnly;
    const limit = Math.min(disabledOnly, enabledOnly);
    let probability = 2 ** -discordant;
    let tail = probability;
    for (let count = 1; count <= limit; count += 1) {
      probability *= (discordant - count + 1) / count;
      tail += probability;
    }
    return Math.min(1, 2 * tail);
  }

  function assessIdleRuns(cell, disabled, enabled) {
    const reference = disabled.map((run) => serverClass(run.server, cell.code));
    const candidate = enabled.map((run) => serverClass(run.server, cell.code));
    const disabledKills = reference.filter((kind) => kind === 'kill').length;
    const enabledKills = candidate.filter((kind) => kind === 'kill').length;
    const disabledOnly = reference.filter(
      (kind, index) => kind === 'kill' && candidate[index] !== 'kill',
    ).length;
    const enabledOnly = candidate.filter(
      (kind, index) => kind === 'kill' && reference[index] !== 'kill',
    ).length;
    const difference = enabledKills - disabledKills;
    const pValue = exactPairedP(disabledOnly, enabledOnly);
    const lowerBound = disabledKills === 0 ? 'not-exercised' : 'exercised';
    const server = compareDurations(disabled, enabled, 'serverMs');
    const cli = compareDurations(disabled, enabled, 'cliMs');
    const failures = [];
    if (reference.includes('other') || candidate.includes('other'))
      failures.push('unexpected-server-outcome');
    if (
      [...disabled, ...enabled].some(
        (run) => run.cli.code !== 0 || run.cli.signal !== null,
      )
    )
      failures.push('unexpected-cli-outcome');
    if (disabledKills * 4 > idlePairs) failures.push('idle-not-reproduced');
    if (lowerBound === 'not-exercised')
      failures.push('lower-bound-not-exercised');
    if (Math.abs(difference) * 10 > idlePairs) failures.push('kill-margin');
    if (pValue <= 0.05) failures.push('kill-test');
    if (server.difference >= server.tolerance) failures.push('server-timing');
    if (cli.difference >= cli.tolerance) failures.push('cli-timing');
    return {
      disabledKills,
      enabledKills,
      disabledOnly,
      enabledOnly,
      difference: difference / idlePairs,
      pValue,
      lowerBound,
      server,
      cli,
      failures,
    };
  }

  devStopQualification('T3.8(a) idle direct Next webpack dev stops', () => {
    beforeAll(requireNextVersion);

    test.each(idleSignals)(
      '$signal at the default timer',
      async (cell) => {
        const disabled = [];
        const enabled = [];
        for (let pair = 1; pair <= idlePairs; pair += 1) {
          for (const [agent, runs] of [
            ['disabled', disabled],
            ['default', enabled],
          ]) {
            const run = await sample(
              { ...cell, exitTimeout: null, open: false },
              agent === 'disabled',
            );
            runs.push(run);
            process.stdout.write(
              `T3.8 idle ${JSON.stringify({
                signal: cell.signal,
                pair,
                agent,
                serverClass: serverClass(run.server, cell.code),
                ...run,
              })}\n`,
            );
          }
        }
        const result = assessIdleRuns(cell, disabled, enabled);
        process.stdout.write(
          `T3.8 idle ${JSON.stringify({ signal: cell.signal, ...result })}\n`,
        );
        expect(result.failures).toEqual([]);
      },
      900000,
    );
  });

  describe('idle stop oracle replay', () => {
    const [interrupt] = idleSignals;
    const samples = (cell, kills = 0, offset = 0) =>
      Array.from({ length: idlePairs }, (_, index) => ({
        server:
          index >= offset && index < offset + kills
            ? { code: null, signal: 'SIGKILL' }
            : { code: cell.code, signal: null },
        cli: { code: 0, signal: null },
        serverMs: 40,
        cliMs: 60,
      }));

    test('m6 and m7 reject a shift in either direction', () => {
      const reference = samples(interrupt, 10);
      expect(assessIdleRuns(interrupt, reference, reference).failures).toEqual(
        [],
      );
      for (const candidate of [samples(interrupt, 20), samples(interrupt)]) {
        expect(assessIdleRuns(interrupt, reference, candidate)).toMatchObject({
          pValue: 0.001953125,
          failures: ['kill-margin', 'kill-test'],
        });
      }
      const aborted = samples(interrupt, 10);
      aborted.at(-1).server = { code: 1, signal: null };
      expect(assessIdleRuns(interrupt, reference, aborted).failures).toEqual([
        'unexpected-server-outcome',
      ]);
    });

    test.each(idleSignals)(
      'm8 rejects the opposite code for $signal',
      (cell) => {
        const reference = samples(cell, 10);
        const opposite = samples(cell, 10);
        opposite.at(-1).server.code = cell.signal === 'SIGINT' ? 143 : 130;
        for (const [disabled, enabled] of [
          [reference, opposite],
          [opposite, reference],
        ]) {
          expect(assessIdleRuns(cell, disabled, enabled).failures).toEqual([
            'unexpected-server-outcome',
          ]);
        }
      },
    );

    test('distinguishes an excessive control rate and an unexercised lower bound', () => {
      for (const [kills, failures] of [
        [22, []],
        [23, ['idle-not-reproduced']],
        [0, ['lower-bound-not-exercised']],
      ]) {
        const reference = samples(interrupt, kills);
        expect(
          assessIdleRuns(interrupt, reference, reference).failures,
        ).toEqual(failures);
      }
      expect(
        assessIdleRuns(interrupt, samples(interrupt), samples(interrupt, 6)),
      ).toMatchObject({
        lowerBound: 'not-exercised',
        failures: ['lower-bound-not-exercised', 'kill-test'],
      });
    });

    test('enforces the exact test and the empirical margin independently', () => {
      for (const [kills, pValue, failures] of [
        [5, 0.0625, []],
        [6, 0.03125, ['kill-test']],
      ]) {
        expect(
          assessIdleRuns(
            interrupt,
            samples(interrupt, kills),
            samples(interrupt),
          ),
        ).toMatchObject({ pValue, failures });
      }
      const reference = samples(interrupt, 8);
      expect(
        assessIdleRuns(interrupt, reference, samples(interrupt, 16, 8))
          .failures,
      ).toEqual([]);
      expect(
        assessIdleRuns(interrupt, reference, samples(interrupt, 17, 8))
          .failures,
      ).toEqual(['kill-margin']);
    });

    test('rejects a CLI mismatch and either timing direction at both endpoints', () => {
      const reference = samples(interrupt, 10);
      const candidate = samples(interrupt, 10);
      candidate.at(-1).cli.code = 1;
      expect(assessIdleRuns(interrupt, reference, candidate).failures).toEqual([
        'unexpected-cli-outcome',
      ]);

      for (const shift of [-1, 1]) {
        const shifted = reference.map((run) => ({
          ...run,
          serverMs: run.serverMs + shift,
          cliMs: run.cliMs + shift,
        }));
        expect(assessIdleRuns(interrupt, reference, shifted).failures).toEqual([
          'server-timing',
          'cli-timing',
        ]);
      }
    });
  });
});
