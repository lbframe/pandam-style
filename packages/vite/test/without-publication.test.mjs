/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #560: the server of a test run beside the one that owns the output. Vitest
 * gives each server that it starts an environment `__vitest__`; the qualifier
 * `tools/pilot/qualify-vitest.mjs` has the same with Vitest itself.
 */

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createLogger, createServer } from 'vite';

import { pandamstyle } from '../src/index.js';

const MODULE = '.pandamstyle/design.pandamstyle.js';
const CSS = '.pandamstyle/styles.css';
const FONT = Buffer.from('wOF2 not a real font');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
const page = (size) => `import { create, props, token } from '../${MODULE}';
const s = create({ a: { backgroundImage: ['$resource', 'mark'], fontFamily: token('fontFamilies.body'), padding: ${size} } });
export const { className } = props(s.a);
`;
const GAP = "token('spacing.gap')";

/** Each file with its bytes and times. The time of a read is not one. */
function treeOf(root) {
  const tree = {};
  const visit = (name) => {
    const file = path.join(root, name);
    const stat = fs.lstatSync(file, { bigint: true });
    tree[name] = [stat.ino, stat.mode, stat.mtimeNs, stat.ctimeNs].join();
    if (stat.isDirectory())
      for (const entry of fs.readdirSync(file)) visit(path.join(name, entry));
    else if (stat.isFile()) tree[name] += fs.readFileSync(file, 'latin1');
  };
  visit('.');
  return tree;
}

function project(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-beside-')),
  );
  const cacheDir = `${root}-cache`;
  t.after(() => {
    for (const directory of [root, cacheDir])
      fs.rmSync(directory, { recursive: true, force: true });
  });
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
  write('design/mono.woff2', FONT);
  write('design/mark.svg', SVG);
  write(
    'design/system.js',
    `export default { systemId: 'beside@1', tokens: {
  spacing: { gap: { value: '16px', visibility: 'public' } },
  fontFamilies: { body: { value: [['$resource', 'mono'], 'monospace'], visibility: 'public' } },
}, resources: {
  mono: { kind: 'fontFace', value: { family: 'M', faces: [{ src: [{ file: './mono.woff2' }] }] } },
  mark: { kind: 'asset', value: { file: './mark.svg', svg: true } },
} };
`,
  );
  write('src/a.js', page(GAP));
  const warnings = [];
  const customLogger = Object.assign(createLogger('silent'), {
    warn: (text) => warnings.push(text),
  });
  const start = async (tests, options, plugins = []) => {
    const server = await createServer({
      configFile: false,
      root,
      cacheDir,
      customLogger,
      plugins: [
        pandamstyle({
          definition: './design/system.js',
          roots: ['src'],
          ...options,
        }),
        ...plugins,
      ],
      optimizeDeps: { noDiscovery: true },
      server: {
        middlewareMode: true,
        ws: false,
        ...(tests ? { hmr: false, watch: null } : {}),
      },
      ...(tests ? { environments: { __vitest__: {} } } : {}),
    });
    t.after(() => server.close());
    return {
      server,
      load: async (id) => (await server.ssrLoadModule(id)).default,
      page: async () => (await server.ssrLoadModule('/src/a.js')).className,
      digest: async () =>
        (await server.ssrLoadModule(path.join(root, MODULE))).manifest
          .registryDigest,
    };
  };
  return { root, write, start, warnings };
}

test('a test run writes nothing, and reads nothing that another process wrote', async (t) => {
  const { root, write, start, warnings } = project(t);
  const runtime = path.join(root, 'runtime');
  fs.mkdirSync(runtime, { mode: 0o700 });
  const { XDG_RUNTIME_DIR } = process.env;
  process.env.XDG_RUNTIME_DIR = runtime;
  t.after(() => {
    if (XDG_RUNTIME_DIR == null) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = XDG_RUNTIME_DIR;
  });
  const shown = [];
  for (const output of ['none', 'of another process']) {
    if (output !== 'none') {
      write(CSS, 'p { color: red }');
      write(MODULE, 'export const manifest = { registryDigest: 1 };\n');
      // An interrupted publication, which an owner would finish or undo.
      write('..pandamstyle.pms-state.pending.json', '{');
    }
    const before = treeOf(root);
    const run = await start(true);
    const seen = { page: await run.page(), digest: await run.digest() };
    for (const query of ['inline', 'raw']) {
      seen[query] = await run.load(`${path.join(root, CSS)}?${query}`);
      assert.equal(await run.load(`/${CSS}?${query}`), seen[query]);
    }
    assert.equal(
      (await run.server.ssrLoadModule(`/${MODULE}`)).manifest.registryDigest,
      seen.digest,
    );
    assert.equal(await run.load(`/${CSS}?url`), `/${CSS}`);
    await run.server.close();
    assert.deepEqual(treeOf(root), before, output);
    shown.push(seen);
  }
  assert.deepEqual(shown[1], shown[0]);
  // It offers itself to no agent.
  assert.deepEqual(warnings, []);
  const [{ inline: css, raw, digest }] = shown;
  assert.match(css, /16px/);
  assert.match(raw, new RegExp(digest));
  // The addresses: the published ones, and in a test the bytes themselves.
  const addresses = (text) =>
    [...text.matchAll(/url\("([^"]*)"\)/g)].map(([, url]) => url).sort();
  assert.equal(addresses(raw).length, 2);
  for (const url of addresses(raw))
    assert.match(url, /^\.\/assets\/[0-9a-f]{20}\.(?:svg|woff2)$/);
  assert.deepEqual(addresses(css), [
    `data:font/woff2;base64,${FONT.toString('base64')}`,
    `data:image/svg+xml;base64,${SVG.toString('base64')}`,
  ]);
});

test('a server and two test runs share one output', async (t) => {
  const { root, write, start } = project(t);
  const owner = await start(false, { agent: false });
  const runs = [await start(true), await start(true)];
  const expected = await owner.page();
  const digest = await owner.digest();
  // The published text, in a file outside the roots. A covered one is refused.
  const text = `export { default } from '../${CSS}?raw';\n`;
  write('test/published.js', text);
  const published = treeOf(path.join(root, '.pandamstyle'));
  for (const run of runs) {
    assert.equal(await run.page(), expected);
    assert.equal(await run.digest(), digest);
    assert.equal(
      await run.load(`/${CSS}?raw`),
      fs.readFileSync(path.join(root, CSS), 'utf8'),
    );
    assert.equal(
      await run.load('/test/published.js'),
      await run.load(`/${CSS}?raw`),
    );
  }
  assert.deepEqual(treeOf(path.join(root, '.pandamstyle')), published);
  // A refusal is the one of the run, and the output stays the one of the owner.
  write('src/a.js', page("'12px'"));
  const late = await start(true);
  await assert.rejects(late.page(), /PMS_FORBIDDEN_VALUE/);
  await late.server.close();
  write('src/a.js', text);
  const covered = await start(true);
  await assert.rejects(covered.page(), /PMS_FORBIDDEN_STYLE_CHANNEL/);
  await covered.server.close();
  assert.deepEqual(
    Object.keys(treeOf(path.join(root, '.pandamstyle'))),
    Object.keys(published),
  );
});

test('only Vitest starts such a run', async (t) => {
  const { VITEST } = process.env;
  process.env.VITEST = 'true';
  t.after(() => {
    if (VITEST == null) delete process.env.VITEST;
    else process.env.VITEST = VITEST;
  });
  const { root, start } = project(t);
  const owner = await start(false, { agent: false });
  await owner.page();
  assert.ok(fs.existsSync(path.join(root, CSS)));
  const second = await start(false, { agent: false });
  // Each request has the cause, and not only the first one.
  for (const request of ['page', 'digest', 'page'])
    await assert.rejects(
      second[request](),
      /Another active Project Service session/,
    );
});

test('the generated module cannot leave the output directory', async (t) => {
  const { root, start } = project(t);
  for (const designSystemFile of ['../src/a.js', path.join(root, 'x.js')])
    for (const tests of [false, true])
      await assert.rejects(start(tests, { designSystemFile }), (error) => {
        assert.deepEqual(error.diagnostics[0].context, {
          reason: 'path-out-of-bounds',
          field: 'designSystemFile',
        });
        return true;
      });
});

test('a test has the font and the image that were saved last', async (t) => {
  const { root, write, start } = project(t);
  const run = await start(true);
  // The watcher of a test run is the one of Vitest.
  const plugin = run.server.config.plugins.find(
    ({ name }) => name === 'pandamstyle',
  );
  const saves = Object.assign(new EventEmitter(), { add() {}, unwatch() {} });
  plugin.configureVitest({
    project: { config: { exclude: [], root } },
    vitest: { vite: { watcher: saves } },
  });
  const css = () => run.load(`/${CSS}?inline`);
  await css();
  const font = Buffer.from('wOF2 another font');
  write('design/mono.woff2', '');
  saves.emit('change', path.join(root, 'design/mono.woff2'));
  setTimeout(() => write('design/mono.woff2', font), 4);
  assert.ok((await css()).includes(font.toString('base64')));
  // Vitest runs a test again when a file below what it imports changes.
  const { moduleGraph } = run.server.environments.ssr;
  const importers = [
    ...(moduleGraph.getModulesByFile(path.join(root, 'design/mono.woff2')) ??
      []),
  ].flatMap((module) => [...module.importers].map(({ file }) => file));
  assert.ok(importers.includes(path.join(root, CSS)), String(importers));
});

test('Vitest loads its own files before the server has started', async (t) => {
  const { write, start } = project(t);
  const text = 'export default class Reporter {}\n';
  write('reporter.js', text);
  write('src/reporter.js', text);
  const seen = [];
  const files = ['/reporter.js', '/src/reporter.js'];
  const early = (tests) =>
    start(tests, {}, [
      {
        name: 'as-vitest-does',
        async configureServer(server) {
          // A start that fails gives its caller no server to close.
          if (!tests) t.after(() => server.close());
          for (const file of files)
            seen.push((await server.ssrLoadModule(file)).default.name);
        },
      },
    ]);
  const run = await early(true);
  assert.deepEqual(seen, ['Reporter', 'Reporter']);
  assert.match(await run.page(), /\S/);
  await run.server.close();
  // A refused source fails the tests, and not the start of Vitest.
  write('src/a.js', page("'12px'"));
  write('src/reporter.js', '');
  files.pop();
  const refused = await early(true);
  await assert.rejects(refused.page(), /PMS_FORBIDDEN_VALUE/);
  // A development server still opens nothing before it has started.
  await assert.rejects(early(false), { code: 'PMS_UNSUPPORTED_FEATURE' });
});
