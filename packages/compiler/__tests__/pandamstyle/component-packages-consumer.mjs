/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #580: the package of components of docs/reference/component-packages.md, built
 * as the page says, and a project in the same repository that imports it: from its
 * archive, or as the link that a workspace makes. The hosts test it.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../../../../', import.meta.url));
const modules = path.join(repository, 'node_modules');
const PAGE = path.join(repository, 'docs/reference/component-packages.md');

/** The files of the page: each block with the mark `file:<path>`. */
export function pageFiles() {
  const text = fs.readFileSync(PAGE, 'utf8');
  return new Map(
    [...text.matchAll(/^```\w+ file:(\S+)\n(.*?)^```$/gms)].map(
      ([, name, body]) => [name, body],
    ),
  );
}

export function put(directory, files) {
  for (const [name, text] of files) {
    const file = path.join(directory, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

function temporary() {
  return fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-components-')),
  );
}

/** A directory where Node finds the packages of this repository. */
function link(directory, names) {
  for (const name of names) {
    const target = path.join(directory, 'node_modules', name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.symlinkSync(path.join(modules, name), target, 'dir');
  }
}

const LINKS = ['@pandamstyle', 'react', 'react-dom', 'vite'];

/** What the page names `vite build`, in the directory of the package. */
export function buildPackage(directory) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(modules, 'vite/bin/vite.js'), 'build'],
    { cwd: directory, encoding: 'utf8', env: { ...process.env, NODE_ENV: '' } },
  );
  assert.equal(status, 0, stdout + stderr);
}

// The package is built once for each process, and copied for each test.
let source = null;
export function builtPackage() {
  if (source != null) return source;
  const root = temporary();
  process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
  link(root, LINKS);
  const directory = path.join(root, 'packages/ui');
  put(
    directory,
    [...pageFiles()].filter(([name]) => !/^with(?:out)?\//.test(name)),
  );
  buildPackage(directory);
  source = directory;
  return source;
}

const ENTRY = `import { hydrateRoot } from 'react-dom/client';
import { App } from './App.jsx';
hydrateRoot(document.getElementById('root'), <App />);
`;
const SERVER = `import { renderToString } from 'react-dom/server';
import { App } from './App.jsx';
export const render = (dark) => renderToString(<App dark={dark} />);
`;

/**
 * A repository with `packages/ui` and `apps/site`. `own` gives the project its own
 * PandamStyle. `linked` installs the package as a workspace does.
 */
export function repositoryOf(t, { own, linked, hosts = [] }) {
  const root = temporary();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  link(root, [...new Set([...LINKS, ...hosts])]);
  const ui = (...parts) => path.join(root, 'packages/ui', ...parts);
  const site = (...parts) => path.join(root, 'apps/site', ...parts);
  fs.cpSync(builtPackage(), ui(), { recursive: true });
  const installed = path.join(root, 'node_modules/@acme/ui');
  fs.mkdirSync(path.dirname(installed), { recursive: true });
  if (linked) fs.symlinkSync(ui(), installed, 'dir');
  else {
    const [{ filename }] = JSON.parse(
      execFileSync('npm', ['pack', '--json', '--offline', '--ignore-scripts'], {
        cwd: ui(),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
    fs.mkdirSync(installed);
    execFileSync('tar', [
      ...['-xzf', ui(filename), '-C', installed],
      '--strip-components=1',
    ]);
  }
  const files = pageFiles();
  const kind = own ? 'with/' : 'without/';
  put(site(), [
    ['package.json', '{"type":"module"}'],
    ['src/App.jsx', files.get(`${kind}App.jsx`)],
    ['src/main.jsx', ENTRY],
    ['src/server.jsx', SERVER],
    [
      'index.html',
      '<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>',
    ],
    ...(own ? [['design.js', files.get('with/design.js')]] : []),
  ]);
  return { root, ui, site, installed };
}

export const edit = (file, from, to) => {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(from), `${file} has ${from}`);
  fs.writeFileSync(
    file,
    text.replace(from, () => to),
  );
};

/** The classes and the variables that a stylesheet of PandamStyle names. */
export const namesOf = (css) =>
  new Set(
    [...css.matchAll(/(?:\.|--)([a-z_][\w-]*[a-z0-9])/gi)].map(([, n]) => n),
  );

/**
 * No name of one stylesheet is in the other, and neither has a rule for an
 * element alone: so their order on the page says nothing.
 */
export function assertApart(one, other) {
  const [a, b] = [one, other].map(namesOf);
  assert.ok(a.size > 5 && b.size > 5, `${a.size} and ${b.size} names`);
  assert.deepEqual(
    [...a].filter((name) => b.has(name)),
    [],
  );
  for (const css of [one, other])
    for (const [, selector] of css
      .replace(/\/\*.*?\*\//gs, '')
      .matchAll(/([^{};]+)\{/g))
      assert.match(selector.trim(), /^@|^:root, ?\.|^\./, selector);
}

/** The classes of each element of a rendered page, by the order of the elements. */
const classesOf = (html) =>
  [...html.matchAll(/class="([^"]*)"/g)].map(([, names]) => names.split(' '));

/**
 * The page that a server renders, light and dark: every class has its rule in
 * one of the two stylesheets, and one value changes the theme of each system.
 */
export function assertRendered(render, library, project = null) {
  const light = render(false);
  const dark = render(true);
  assert.match(light, /Send<\/button>/);
  const sheets = [library, ...(project == null ? [] : [project])].map(namesOf);
  for (const html of [light, dark])
    for (const name of classesOf(html).flat())
      assert.equal(
        sheets.filter((names) => names.has(name)).length,
        1,
        `${name} in one stylesheet`,
      );
  // The elements with another class in the dark page, and the sheet of that class.
  const before = classesOf(light);
  const changed = classesOf(dark).flatMap((names, index) =>
    names
      .filter((name) => !before[index].includes(name))
      .map((name) => sheets.findIndex((sheet) => sheet.has(name))),
  );
  assert.deepEqual(changed, project == null ? [0] : [0, 1]);
}
