/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import inspection from '../../../.pms-test-support/compiler-inspection.cjs';
import { pandamstyle } from '../src/index.js';

test('real Vite graph transforms and updates imported sources outside roots and serves exact CSS maps', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pms15d-vite-'));
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  await fs.mkdir(path.join(root, 'semantic'));
  await fs.mkdir(path.join(root, 'shared'));
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(
    path.join(root, 'semantic/page.js'),
    "export { box } from '../shared/styles.js';\n",
  );
  const source = [
    "import { create, token, props, patterns, recipes, themes } from '../generated/design.js';",
    "const styles = create({ box: { color: token('colors.ink') } });",
    "const layout = patterns.stack({gap: token('spacing.sm')});",
    "export const box = props(themes.dark, styles.box, layout, recipes.card({size: 'sm'}).root);",
    '',
  ].join('\n');
  const file = path.join(root, 'shared/styles.js');
  writeFileSync(file, source);
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(), 'pms15d-run-'));
  const previousRuntime = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  t.after(async () => {
    if (previousRuntime === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previousRuntime;
    await fs.rm(runtime, { recursive: true, force: true });
  });
  const plugin = pandamstyle({
    definition: {
      systemId: 'dx@1',
      tokens: {
        spacing: {
          sm: { value: '8px', visibility: 'public' },
          md: { value: '16px', visibility: 'public' },
        },
        colors: {
          ink: { value: '#123456', visibility: 'public' },
          accent: { value: '#654321', visibility: 'public' },
        },
      },
      themes: {
        dark: {
          tokens: { colors: { ink: { value: '#010101' } } },
        },
        light: {
          tokens: { colors: { ink: { value: '#fefefe' } } },
        },
      },
      recipes: {
        card: {
          slots: ['root'],
          base: { root: { display: 'flex' } },
          variants: {
            size: {
              sm: { root: { display: 'block' } },
              md: { root: { display: 'grid' } },
            },
          },
          defaultVariants: { size: 'sm' },
          compoundVariants: [{ size: 'md', css: { root: { opacity: 0.75 } } }],
        },
      },
      conditions: {},
    },
    roots: ['semantic'],
    outDir: 'generated',
    designSystemFile: 'design.js',
  });
  const server = await createServer({
    configFile: false,
    root,
    plugins: [plugin],
    logLevel: 'silent',
    server: { port: 0 },
  });
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const events = [];
  const hot = server.environments.client.hot;
  const send = hot.send.bind(hot);
  hot.send = (event, ...args) => {
    events.push({ event, data: args[0] });
    return send(event, ...args);
  };
  await server.listen();
  await server.transformRequest('/semantic/page.js');
  const transformed = await server.transformRequest('/shared/styles.js');
  assert.match(transformed.code, /__pmsProps/);
  assert.deepEqual(transformed.map.sourcesContent, [source]);
  assert.ok(
    transformed.map.sources.some((item) => item.endsWith('styles.js')),
    JSON.stringify(transformed.map.sources),
  );
  const address = server.httpServer.address();
  const base = `http://localhost:${address.port}`;
  const client = await fetch(base + '/@id/__x00__pandamstyle:client');
  assert.equal(client.status, 200);
  const clientSource = await client.text();
  assert.doesNotMatch(
    clientSource,
    /pandamstyle-vite-diagnostics|showDiagnostics|pandamstyle:diagnostics/,
  );
  assert.match(clientSource, /pandamstyle:css-update/);
  assert.match(clientSource, /link\[data-pandamstyle\]/);
  const css = await fetch(base + '/__pandamstyle.css');
  assert.equal(css.status, 200);
  const mapAddress = css.headers.get('SourceMap');
  assert.ok(mapAddress.endsWith('.map'));
  const map = await (await fetch(base + mapAddress)).json();
  assert.ok(map.sources.some((item) => item.endsWith('/shared/styles.js')));
  assert.ok(map.mappings.length > 0);
  // Drive the host hook against a real module graph without racing Chokidar.
  await server.watcher.unwatch(root);
  const modules = [
    ...server.environments.client.moduleGraph.getModulesByFile(file),
  ];
  const changed = source;
  const updateSource = async (nextSource, previousTransform) => {
    writeFileSync(file, nextSource);
    const updated = await plugin.handleHotUpdate({
      file,
      modules,
      server,
      timestamp: Date.now(),
      read: async () => nextSource,
    });
    assert.ok(updated.some((module) => module.file === file));
    const nextTransform = await server.transformRequest('/shared/styles.js');
    assert.notEqual(nextTransform.code, previousTransform.code);
    return nextTransform;
  };
  const patternEdit = changed.replace(
    "patterns.stack({gap: token('spacing.sm')})",
    "patterns.grid({columns: 2, gap: token('spacing.md')})",
  );
  const next = await updateSource(patternEdit, transformed);
  const response = await fetch(base + '/__pandamstyle.css');
  assert.equal(response.status, 200);
  assert.match(
    await response.text(),
    /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/,
  );
  const recipeEdit = patternEdit.replace("size: 'sm'", "size: 'md'");
  const recipeTransform = await updateSource(recipeEdit, next);
  const themeEdit = recipeEdit.replace('themes.dark', 'themes.light');
  const themeTransform = await updateSource(themeEdit, recipeTransform);
  const tokenEdit = themeEdit.replace('colors.ink', 'colors.accent');
  await updateSource(tokenEdit, themeTransform);
  const cssUpdate = events.findLast(
    ({ event }) => event === 'pandamstyle:css-update',
  ).data;
  const validCssResponse = await fetch(new URL(cssUpdate.href, base));
  assert.equal(validCssResponse.status, 200);
  assert.equal(
    validCssResponse.headers.get('X-PandamStyle-Revision'),
    `${cssUpdate.revision.sessionId}-${cssUpdate.revision.revisionId}`,
  );
  const validCss = await validCssResponse.text();
  const workspace = inspection.createWorkspaceBinding({
    projectDir: root,
    runtimeDir: path.join(runtime, 'pandamstyle'),
  });
  t.after(() => workspace.dispose());
  const capability = workspace.mintCapability({ grants: ['consult'] });
  const dispatch = (operation, input) =>
    workspace.dispatch(
      { protocolVersion: 1, operation, input },
      { capability },
    );
  await dispatch('session.attach', { protocolVersions: [1] });
  const beforeInvalid = await dispatch('session.status', {});
  const invalidCursor = events.length;
  const invalid = tokenEdit.replace('colors.accent', 'colors.missing');
  writeFileSync(file, invalid);
  assert.deepEqual(
    await plugin.handleHotUpdate({
      file,
      modules,
      server,
      timestamp: Date.now(),
      read: async () => invalid,
    }),
    [],
  );
  const invalidEvents = events.slice(invalidCursor);
  // The agent reads the refusal from the owner; the page receives nothing.
  const afterInvalid = await dispatch('session.status', {});
  const checked = await dispatch('check', {
    rev: afterInvalid.identities.revision,
  });
  const diagnostics = checked.result.document;
  assert.equal(diagnostics.documentKind, 'pandamstyle-diagnostics-result');
  assert.equal(diagnostics.schemaVersion, 1);
  assert.equal(diagnostics.ok, false);
  assert.ok(
    diagnostics.diagnostics.some(({ code }) => code === 'PMS_UNKNOWN_TOKEN'),
  );
  assert.equal(afterInvalid.result.validity, 'invalid');
  assert.deepEqual(diagnostics.revision, afterInvalid.identities.revision);
  assert.equal(
    afterInvalid.identities.revision.revisionId,
    beforeInvalid.identities.revision.revisionId + 1,
  );
  assert.equal(
    afterInvalid.result.generationId,
    beforeInvalid.result.generationId,
  );
  assert.deepEqual(invalidEvents, []);
  assert.equal(
    invalidEvents.some(({ event }) => event === 'pandamstyle:css-update'),
    false,
  );
  assert.equal(
    await (await fetch(new URL(cssUpdate.href, base))).text(),
    validCss,
  );
  await assert.rejects(server.transformRequest('/shared/styles.js'), (error) =>
    error.diagnostics?.some(
      ({ code, location }) =>
        code !== 'PMS_INVALID_REVISION' && location?.line > 0,
    ),
  );
  writeFileSync(file, tokenEdit);
  await plugin.handleHotUpdate({
    file,
    modules,
    server,
    timestamp: Date.now(),
    read: async () => tokenEdit,
  });
  assert.match(
    (await server.transformRequest('/shared/styles.js')).code,
    /__pmsProps/,
  );
  // The page gets the CSS revision and Vite's own messages, and no feed of
  // diagnostics or observations.
  assert.deepEqual(
    [
      ...new Set(
        events
          .filter(({ event }) => typeof event === 'string')
          .map(({ event }) => event),
      ),
    ],
    ['pandamstyle:css-update'],
  );
  const output = path.join(root, '.generated.pms-staging/fake.js');
  assert.equal(
    await plugin.handleHotUpdate({
      file: output,
      modules: [],
      read: async () => '',
    }),
    undefined,
  );
});

test('a global token edit updates CSS and reloads without clearing the Vite graph', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pms16b-vite-'));
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  await fs.mkdir(path.join(root, 'semantic'));
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  const definitionFile = path.join(root, 'design.mjs');
  const definition = (value) =>
    `export default { systemId: 'vite16b', tokens: { colors: { ink: { value: '${value}', visibility: 'public' } } } };\n`;
  writeFileSync(definitionFile, definition('#111111'));
  writeFileSync(
    path.join(root, 'semantic/page.js'),
    [
      "import { create, token, props } from '../generated/design.js';",
      "const style = create({ root: { color: token('colors.ink') } });",
      'export const page = props(style.root);',
      '',
    ].join('\n'),
  );
  writeFileSync(
    path.join(root, 'semantic/unrelated.js'),
    'export const unrelated = 1;\n',
  );
  const plugin = pandamstyle({
    definition: 'design.mjs',
    roots: ['semantic'],
    outDir: 'generated',
    designSystemFile: 'design.js',
  });
  const server = await createServer({
    configFile: false,
    root,
    plugins: [plugin],
    logLevel: 'silent',
    server: { port: 0 },
  });
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  await server.listen();
  await server.transformRequest('/semantic/page.js');
  await server.transformRequest('/semantic/unrelated.js');
  // The test drives the definition update through handleHotUpdate itself.
  // The plugin also watches the definition file, so a live watcher event
  // would apply the same edit a second time, racing the manual call.
  await server.watcher.unwatch([root, definitionFile]);

  const graph = server.environments.client.moduleGraph;
  const unrelated = await graph.ensureEntryFromUrl('/semantic/unrelated.js');
  const page = await graph.ensureEntryFromUrl('/semantic/page.js');
  assert.ok(unrelated);
  assert.ok(page);
  const originalInvalidateAll = graph.invalidateAll.bind(graph);
  const originalInvalidateModule = graph.invalidateModule.bind(graph);
  let invalidateAllCalls = 0;
  const invalidatedIds = [];
  graph.invalidateAll = (...args) => {
    invalidateAllCalls += 1;
    return originalInvalidateAll(...args);
  };
  graph.invalidateModule = (module, ...args) => {
    invalidatedIds.push(module.id);
    return originalInvalidateModule(module, ...args);
  };
  let reloadMessages = 0;
  const hot = server.environments.client.hot;
  const originalSend = hot.send.bind(hot);
  hot.send = (event, ...args) => {
    if (event?.type === 'full-reload') reloadMessages += 1;
    return originalSend(event, ...args);
  };

  writeFileSync(definitionFile, definition('#222222'));
  const outcome = await plugin.handleHotUpdate({
    file: definitionFile,
    modules: [],
    server,
    timestamp: Date.now(),
    read: async () => definition('#222222'),
  });
  assert.deepEqual(outcome, []);
  assert.equal(invalidateAllCalls, 0);
  assert.equal(invalidatedIds.includes(unrelated.id), false);
  assert.equal(invalidatedIds.includes(page.id), false);
  assert.equal(reloadMessages, 1);

  const css = await fetch(
    `http://localhost:${server.httpServer.address().port}/__pandamstyle.css`,
  );
  assert.equal(css.status, 200);
  assert.match(await css.text(), /#222222/);
});

test('the plugin forwards `targets` to the Project Service (CE-01.1)', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-ce011-vite-'));
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  await fs.mkdir(path.join(root, 'semantic'));
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(
    path.join(root, 'semantic/page.js'),
    [
      "import { create, token, props } from '../generated/design.js';",
      "const style = create({ root: { color: token('colors.ink') } });",
      'export const page = props(style.root);',
      '',
    ].join('\n'),
  );
  const plugin = pandamstyle({
    definition: {
      systemId: 'vite-targets@1',
      tokens: { colors: { ink: { value: '#111111', visibility: 'public' } } },
    },
    roots: ['semantic'],
    outDir: 'generated',
    designSystemFile: 'design.js',
    targets: { profiles: ['pandamstyle:ios-safari@1'] },
  });
  const server = await createServer({
    configFile: false,
    root,
    plugins: [plugin],
    logLevel: 'silent',
    server: { port: 0 },
  });
  t.after(async () => {
    await server.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  await server.listen();
  await server.transformRequest('/semantic/page.js');
  const manifest = JSON.parse(
    await fs.readFile(path.join(root, 'generated/manifest.json'), 'utf8'),
  );
  assert.equal(manifest.targets.origin, 'project-config');
  assert.equal(manifest.targets.enforcement, 'enforced');
  assert.deepEqual(
    manifest.targets.profiles.map((profile) => profile.ref),
    ['pandamstyle:ios-safari@1'],
  );
});

test('the first page does not make Vite prepare the runtime', async (t) => {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'pms-vite-runtime-')),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  // Vite prepares an installed package, and never a linked one.
  await fs.cp(
    fileURLToPath(new URL('../../core', import.meta.url)),
    path.join(root, 'node_modules/@pandamstyle/core'),
    {
      recursive: true,
      filter: (file) => path.basename(file) !== 'node_modules',
    },
  );
  await fs.mkdir(path.join(root, 'src'));
  writeFileSync(path.join(root, 'index.html'), '<body></body>');
  writeFileSync(path.join(root, 'src/a.js'), 'export const a = 1;\n');
  const plugin = pandamstyle({
    definition: { systemId: 'runtime@1' },
    roots: ['src'],
    agent: false,
  });
  const server = await createServer({
    configFile: false,
    root,
    cacheDir: path.join(root, '.vite'),
    logLevel: 'silent',
    plugins: [plugin],
    server: { host: '127.0.0.1', port: 0 },
  });
  t.after(() => server.close());
  await server.listen();
  const { code } = await server.transformRequest(
    '\0pandamstyle:generated-design-system',
  );
  assert.equal(
    /from "([^"?]+)/.exec(code)[1],
    '/node_modules/@pandamstyle/core/src/index.js',
  );
  // The choice of the project stays.
  const include = ['@pandamstyle/core'];
  assert.equal(plugin.config({ optimizeDeps: { include } }), undefined);
});
