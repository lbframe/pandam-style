/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.3 (#70): a project in a directory of its own, which installs the two
 * packages of `design-packages/` from their archives. The hosts test it.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../../../../', import.meta.url));
const sources = path.join(
  repository,
  'packages/compiler/__tests__/pandamstyle/design-packages',
);

function directory(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-packages-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

/** Packs a package, with changes, and unpacks the archive in `target`. */
export function install(root, name, target, change = () => {}) {
  const source = path.join(root, 'sources', name);
  fs.rmSync(source, { recursive: true, force: true });
  fs.cpSync(path.join(sources, name), source, { recursive: true });
  change(source);
  const [{ filename }] = JSON.parse(
    execFileSync(
      'npm',
      ['pack', '--json', '--offline', '--pack-destination', root],
      { cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ),
  );
  // An install replaces the directory at once.
  const next = `${target}.next`;
  fs.mkdirSync(next, { recursive: true });
  execFileSync('tar', [
    '-xzf',
    path.join(root, filename),
    '-C',
    next,
    '--strip-components=1',
  ]);
  fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(next, target);
}

export const edit = (file, from, to) => {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(from), `${file} has ${from}`);
  fs.writeFileSync(file, text.replace(from, to));
};

export function project(t, { linked = false, hosts = [] } = {}) {
  const root = directory(t);
  const file = (...parts) => path.join(root, 'app', ...parts);
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), text);
  };
  fs.mkdirSync(file('node_modules/@acme'), { recursive: true });
  const modules = path.join(repository, 'node_modules');
  for (const name of ['@pandamstyle', ...hosts])
    fs.symlinkSync(path.join(modules, name), file('node_modules', name), 'dir');
  const at = {};
  for (const name of ['brand', 'ui']) {
    const installed = file('node_modules/@acme', name);
    at[name] = linked ? path.join(root, 'libs', name) : installed;
    install(root, name, at[name]);
    if (linked) {
      fs.symlinkSync(at[name], installed, 'dir');
      fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
      const above = path.join(root, 'node_modules/@pandamstyle');
      if (!fs.existsSync(above))
        fs.symlinkSync(path.join(modules, '@pandamstyle'), above, 'dir');
    }
  }
  write('package.json', '{"type":"module"}');
  write(
    'design.js',
    `import brand from '@acme/brand';
import ui from '@acme/ui';
export default {
  systemId: 'consumer',
  packages: { brand, ui },
  approvedResources: ['brand.inter', 'brand.logo', 'brand.unused'],
  propertyDomains: { isolation: { values: ['isolate'] } },
};
`,
  );
  const page = (body) =>
    `import { create, props, recipes } from '../.pandamstyle/design.pandamstyle.js';
${body}`;
  write(
    'src/main.js',
    page(`const s = create({ a: { backgroundImage: ['$resource', 'brand.logo'] } });
document.body.className = props(recipes['brand.button']({ size: 'md' }), s.a).className;
void import('./late.js');
`),
  );
  write(
    'src/late.js',
    page("document.body.id = props(recipes['ui.button']()).className;\n"),
  );
  // The entry of Rsbuild makes its own page.
  write(
    'index.html',
    '<html><head></head><body><script type="module" src="/src/main.js"></script></body></html>',
  );
  return {
    root,
    at,
    file,
  };
}
