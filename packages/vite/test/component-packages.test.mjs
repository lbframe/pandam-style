/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #580: the package and the two projects of docs/reference/component-packages.md,
 * installed from an archive and linked in a repository with workspaces.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, createServer } from 'vite';
import { pandamstyle } from '../src/index.js';
import {
  assertApart,
  assertRendered,
  buildPackage,
  edit,
  repositoryOf,
} from '../../compiler/__tests__/pandamstyle/component-packages-consumer.mjs';

const TSC = fileURLToPath(
  new URL('../../../node_modules/typescript/bin/tsc', import.meta.url),
);

const KINDS = [
  { own: false, linked: false },
  { own: false, linked: true },
  { own: true, linked: false },
  { own: true, linked: true },
];
const named = ({ own, linked }) =>
  `${linked ? 'linked' : 'installed'}, in a project ${own ? 'with' : 'without'} PandamStyle`;

const configOf = ({ site }, own) => ({
  configFile: false,
  root: site(),
  logLevel: 'silent',
  plugins: own
    ? [
        pandamstyle({
          definition: './design.js',
          roots: ['./src'],
          agent: false,
        }),
      ]
    : [],
});
const textsBelow = (directory, pattern) =>
  fs
    .readdirSync(directory, { recursive: true })
    .filter((name) => pattern.test(name))
    .map((name) => fs.readFileSync(path.join(directory, name), 'utf8'));
const libraryCss = ({ installed }) =>
  fs.readFileSync(path.join(installed, 'dist/pandamstyle/styles.css'), 'utf8');

test('the package holds what the page says, and nothing of the repository', (t) => {
  const { root, installed } = repositoryOf(t, { own: false, linked: false });
  const at = (...parts) => path.join(installed, ...parts);
  const files = fs
    .readdirSync(installed, { recursive: true })
    .filter((name) => fs.statSync(at(name)).isFile());
  for (const name of [
    'dist/index.js',
    'dist/Button.js',
    'dist/pandamstyle/styles.css',
    'design/tokens.js',
    '.pandamstyle/design.pandamstyle.d.ts',
  ])
    assert.ok(files.includes(name), name);
  // The directive is in the file of its component, and in no other one.
  for (const name of files.filter((file) => /^dist\/.*\.js$/.test(file)))
    assert.equal(
      /^['"]use client['"]/.test(fs.readFileSync(at(name), 'utf8')),
      name === 'dist/Details.js',
      name,
    );
  // Without types, a wrong selection is an error when the component runs. In a process
  // of its own: a build of Vite changes the mode that React reads when it loads.
  const wrong = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { Button } from '@acme/ui'; Button({ size: 'md' }); Button({ size: 'xl' });",
    ],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /PMS_INVALID_VARIANT_VALUE/);
  // #556: a project that refuses each file outside its roots that imports its own
  // module has nothing to refuse here.
  for (const text of textsBelow(at('dist'), /\.js$/)) {
    assert.ok(!text.includes('.pandamstyle/'), text);
    for (const [, request] of text.matchAll(/\bfrom\s*["']([^"']+)["']/g))
      assert.match(request, /^(?:\.\.?\/|react(?:\/|$)|@pandamstyle\/core$)/);
  }
  for (const text of textsBelow(at(), /\.(?:js|css|ts|json)$/))
    assert.ok(!text.includes(root));
});

for (const kind of KINDS)
  test(`a build, a server and a rendered page, ${named(kind)}`, async (t) => {
    const made = repositoryOf(t, kind);
    const { site } = made;
    const config = configOf(made, kind.own);
    await build(config);
    await build({
      ...config,
      build: { ssr: './src/server.jsx', outDir: 'server', emptyOutDir: true },
    });
    const library = libraryCss(made);
    const project = kind.own
      ? fs.readFileSync(site('dist/pandamstyle/styles.css'), 'utf8')
      : null;
    if (project != null) assertApart(library, project);
    // Vite writes the stylesheet of the package with its own minifier.
    const published = textsBelow(site('dist'), /\.css$/).join('\n');
    const { render } = await import(pathToFileURL(site('server/server.js')));
    assertRendered(render, library, project);
    for (const [name] of render(true).matchAll(
      /(?<=class="[^"]*)k[0-9a-f]{6}\w+/g,
    ))
      assert.ok(published.includes(`.${name}`), name);

    // The server renders the same page.
    const server = await createServer({
      ...config,
      server: { middlewareMode: true, ws: false },
      appType: 'custom',
    });
    t.after(() => server.close());
    const served = await server.ssrLoadModule('/src/server.jsx');
    assert.equal(served.render(true), render(true));
  });

test('a server follows the source of a linked package after its build', async (t) => {
  const made = repositoryOf(t, { own: true, linked: true });
  const { ui } = made;
  const server = await createServer({
    ...configOf(made, true),
    server: { host: '127.0.0.1', port: 0 },
  });
  t.after(() => server.close());
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  const get = async (url) => {
    const response = await fetch(new URL(url, origin));
    return response.status === 200 ? response.text() : '';
  };
  const until = async (url, text) => {
    for (const end = Date.now() + 15000; !(await get(url)).includes(text); ) {
      assert.ok(Date.now() < end, `timed out waiting for ${text}`);
      await delay(50);
    }
  };
  // What a page asks for: its modules, then those that they name.
  await get('/src/main.jsx');
  const page = await get('/src/App.jsx');
  const [, entry] = /from "([^"]*\/ui\/dist\/index\.js[^"]*)"/.exec(page);
  const [, sheet] = /import "([^"]*\/ui\/dist\/[^"]*styles\.css[^"]*)"/.exec(
    page,
  );
  const [, details] = /from "([^"]*Details\.js[^"]*)"/.exec(await get(entry));
  const html = await fetch(origin, { headers: { accept: 'text/html' } });
  const [, link] = /href="([^"]*__pandamstyle\.css)/.exec(await html.text());
  await until(details, 'More');
  await until(sheet, '#172033');
  await until(link, '#172033');
  let [text, color] = ['More', '#172033'];
  for (const [nextText, nextColor] of [
    ['First', '#173344'],
    ['Second', '#174455'],
  ]) {
    edit(ui('src/Details.tsx'), `>${text}<`, `>${nextText}<`);
    edit(ui('design/values.js'), color, nextColor);
    [text, color] = [nextText, nextColor];
    buildPackage(ui());
    await until(details, text);
    await until(sheet, color);
    // The project reads the tokens of the package again too.
    await until(link, color);
  }
});

test('the types of the package refuse a wrong selection', (t) => {
  const { root, ui, site, installed } = repositoryOf(t, {
    own: false,
    linked: true,
  });
  // The part of `@types/react` that these files name.
  const types = path.join(root, 'node_modules/@types/react');
  fs.mkdirSync(types, { recursive: true });
  fs.writeFileSync(
    path.join(types, 'package.json'),
    JSON.stringify({
      ...{ name: '@types/react', version: '19.0.0', types: 'index.d.ts' },
      exports: {
        '.': { types: './index.d.ts' },
        './jsx-runtime': { types: './jsx-runtime.d.ts' },
      },
    }),
  );
  fs.writeFileSync(
    path.join(types, 'index.d.ts'),
    `export type ReactNode = string | number | boolean | null | undefined | object;
export function useState<T>(value: T): [T, (value: T) => void];
export namespace JSX {
  type Element = object;
  interface ElementChildrenAttribute { children: unknown }
  interface IntrinsicElements { [name: string]: any }
}
`,
  );
  fs.writeFileSync(
    path.join(types, 'jsx-runtime.d.ts'),
    `export { JSX } from 'react';
export const jsx: unknown, jsxs: unknown, Fragment: unknown;
`,
  );
  const check = (cwd, project) => {
    const { status, stdout } = spawnSync(
      process.execPath,
      [TSC, '-p', project],
      { cwd, encoding: 'utf8' },
    );
    return { status, stdout };
  };
  const own = check(ui(), 'tsconfig.json');
  assert.equal(own.status, 0, own.stdout);
  assert.ok(fs.existsSync(path.join(installed, 'dist/index.d.ts')));
  fs.writeFileSync(
    site('src/types.tsx'),
    `import { Button, Theme } from '@acme/ui';
export const right = <Theme name="dark"><Button size="md">a</Button></Theme>;
// @ts-expect-error The recipe has no such size.
export const size = <Button size="xl">a</Button>;
// @ts-expect-error The package has no such theme.
export const theme = <Theme name="night">a</Theme>;
`,
  );
  // Each way to find a module that a project can choose (#622).
  const resolutions = [
    { module: 'esnext', moduleResolution: 'bundler' },
    { module: 'nodenext', moduleResolution: 'nodenext' },
  ];
  const checks = () =>
    resolutions.map((resolution) => {
      fs.writeFileSync(
        site('tsconfig.json'),
        JSON.stringify({
          files: ['src/types.tsx'],
          compilerOptions: {
            ...{ noEmit: true, strict: true, jsx: 'react-jsx' },
            ...{ target: 'es2022', ...resolution },
          },
        }),
      );
      return check(site(), 'tsconfig.json');
    });
  for (const user of checks()) assert.equal(user.status, 0, user.stdout);
  // Without the file that the page ships, each selection is accepted.
  fs.rmSync(ui('.pandamstyle/design.pandamstyle.d.ts'));
  fs.rmSync(ui('.pandamstyle/design.pandamstyle.js'), { force: true });
  for (const { stdout } of checks()) assert.match(stdout, /TS2578/);
});

test('a stylesheet that the definition does not name is refused', async (t) => {
  const made = repositoryOf(t, { own: true, linked: false });
  const { site } = made;
  const config = configOf(made, true);
  const approved = "  approvedStylesheets: ['@acme/ui/styles.css'],\n";
  edit(site('design.js'), approved, '');
  await assert.rejects(build(config), (error) => {
    assert.match(error.message, /PMS_FORBIDDEN_STYLE_CHANNEL/);
    assert.match(error.message, /approvedStylesheets/);
    return true;
  });
  // The definition names a file that the package does not have.
  edit(site('design.js'), '};', `${approved.replace('styles', 'absent')}};`);
  edit(site('src/App.jsx'), '@acme/ui/styles.css', '@acme/ui/absent.css');
  await assert.rejects(build(config), (error) => {
    assert.match(error.message, /@acme\/ui/);
    assert.match(error.message, /absent\.css/);
    return true;
  });
});
