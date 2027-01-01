/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// #580: the package and the project of docs/reference/component-packages.md on
// Next, in a repository with workspaces. `next` is installed above the project,
// and the package is a link, as npm makes them. qualify-next-pages.mjs runs it.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  assertApart,
  assertRendered,
  buildPackage,
  builtPackage,
  edit,
  namesOf,
  pageFiles,
  put,
} from '../../packages/compiler/__tests__/pandamstyle/component-packages-consumer.mjs';

const configOf = (
  mode,
) => `import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';
import { withPandamStyle } from '@pandamstyle/next';
export default (phase, context) => withPandamStyle({
  definition: './design.js', roots: ['src'], designSystemFile: 'design.pandamstyle.js',
  ${
    mode === 'webpack'
      ? "backend: 'webpack',"
      : "backend: 'turbopack', publicationMode: phase === PHASE_DEVELOPMENT_SERVER ? 'semantic-dev' : 'strict',"
  }
})({ devIndicators: false, experimental: { cpus: 2 } })(phase, context);
`;

const route = (up, dark) => `import { App } from '${up}src/App.jsx';
export default function Route() { return <App dark={${dark}} />; }
`;

/** Makes the repository in `root`, with the packages of `consumer`. */
function makeRepository(root, consumer, mode) {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root);
  const modules = path.join(root, 'node_modules');
  const copied = spawnSync('cp', [
    '-al',
    path.join(consumer, 'node_modules'),
    modules,
  ]);
  assert.equal(copied.status, 0, String(copied.stderr));
  const ui = path.join(root, 'packages/ui');
  fs.cpSync(builtPackage(), ui, { recursive: true });
  fs.mkdirSync(path.join(modules, '@acme'), { recursive: true });
  fs.symlinkSync('../../packages/ui', path.join(modules, '@acme/ui'), 'dir');
  // The consumer has only Next: the package is built again with this repository's.
  const require = createRequire(import.meta.url);
  for (const name of ['vite', '@pandamstyle/vite']) {
    const target = path.join(modules, name);
    if (fs.existsSync(target)) continue;
    const entry = require.resolve(`${name}/package.json`);
    fs.symlinkSync(path.dirname(entry), target, 'dir');
  }
  const files = pageFiles();
  put(root, [
    ['package.json', '{"private":true,"workspaces":["packages/*","apps/*"]}\n'],
    ['apps/site/package.json', '{"private":true,"type":"module"}\n'],
    ['apps/site/next.config.mjs', configOf(mode)],
    ['apps/site/design.js', files.get('with/design.js')],
    ['apps/site/src/App.jsx', files.get('with/App.jsx')],
    [
      'apps/site/app/layout.jsx',
      'export default function Layout({ children }) { return <html lang="en"><body>{children}</body></html>; }\n',
    ],
    ['apps/site/app/page.jsx', route('../', false)],
    ['apps/site/app/dark/page.jsx', route('../../', true)],
  ]);
  return { ui, site: path.join(root, 'apps/site') };
}

async function pageOf(origin, url) {
  const response = await fetch(new URL(url, origin));
  const html = await response.text();
  assert.equal(response.status, 200, html.slice(0, 2000));
  const links = new Set(
    [...html.matchAll(/href="(\/_next\/[^"]+\.css[^"]*)"/g)].map(([, link]) =>
      link.replaceAll('&amp;', '&'),
    ),
  );
  const sheets = [...links].map(async (link) =>
    (await fetch(new URL(link, origin))).text(),
  );
  return { html, css: (await Promise.all(sheets)).join('\n') };
}

/** Both themes as a server renders them, with the rules that the page loads. */
async function checkPages(origin, { ui, site }) {
  const library = fs.readFileSync(
    path.join(ui, 'dist/pandamstyle/styles.css'),
    'utf8',
  );
  const project = fs.readFileSync(
    path.join(site, '.pandamstyle/styles.css'),
    'utf8',
  );
  assertApart(library, project);
  const light = await pageOf(origin, '/');
  const dark = await pageOf(origin, '/dark');
  assertRendered((isDark) => (isDark ? dark : light).html, library, project);
  const loaded = namesOf(dark.css);
  for (const sheet of [library, project])
    for (const name of namesOf(sheet)) assert.ok(loaded.has(name), name);
}

/**
 * `hostOf` gives the commands of Next for a project, and the directory that has
 * its packages.
 */
export async function qualifyNextWorkspace({ consumer, mode, hostOf }) {
  const root = `${consumer}-workspace-${mode}`;
  try {
    const made = makeRepository(root, consumer, mode);
    const { ui, site } = made;
    const host = hostOf({ root: site, modules: '../../node_modules' });
    await host.build();
    const built = await host.start();
    try {
      await checkPages(built.origin, made);
    } finally {
      await built.stop();
    }
    const served = await host.dev();
    const edits = [
      ['First', '#173344'],
      ['Second', '#174455'],
    ];
    try {
      await checkPages(served.origin, made);
      let [text, color] = ['More', '#172033'];
      for (const [nextText, nextColor] of edits) {
        edit(path.join(ui, 'src/Details.tsx'), `>${text}<`, `>${nextText}<`);
        edit(path.join(ui, 'design/values.js'), color, nextColor);
        buildPackage(ui);
        [text, color] = [nextText, nextColor];
        // The color is a token of the package, and of the project that names it.
        for (const end = Date.now() + 30000; ; await delay(100)) {
          const { html, css } = await pageOf(served.origin, '/').catch(() => ({
            html: '',
            css: '',
          }));
          if (html.includes(text) && css.split(color).length >= 3) break;
          assert.ok(Date.now() < end, `the page does not show ${text}`);
        }
      }
      await checkPages(served.origin, made);
    } finally {
      await served.stop();
    }
    return { linkedPackage: true, edits: edits.length };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
