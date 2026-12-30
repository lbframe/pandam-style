/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.2: `next build` keeps the webpack cache of the last build. webpack takes
 * a page from it when no file that the loader declared has changed. So a page
 * whose code changes must have a declared file that changes too.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const at = (relative) => fileURLToPath(new URL(relative, import.meta.url));

/** One build in its own process: the code of the page and its declared files. */
const BUILD = `
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const { createOwner, transportSource } = await import(process.argv[2]);
const root = process.cwd();
const files = new Set();
const directories = new Set();
const owner = createOwner(
  root,
  { backend: 'webpack', definition: './design/system.js', roots: ['app'], agent: false },
  false,
  '.next',
);
const file = path.join(root, 'app/page.js');
const code = await transportSource({
  id: owner.id,
  kind: 'source',
  file,
  source: fs.readFileSync(file, 'utf8'),
  addDependency: (name) => files.add(name),
  addContextDependency: (name) => directories.add(name),
});
for (const directory of directories)
  for (const name of fs.readdirSync(directory)) files.add(path.join(directory, name));
const digests = {};
for (const name of files)
  digests[path.relative(root, name)] = createHash('sha256')
    .update(fs.readFileSync(name))
    .digest('hex');
fs.writeSync(1, JSON.stringify({ code, digests }));
process.exit(0);
`;

/** A project with one page. `build()` gives what one new process gives. */
function project(t, definition) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-next-cache-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  };
  fs.symlinkSync(
    at('../../../node_modules'),
    path.join(root, 'node_modules'),
    'dir',
  );
  write('package.json', '{"type":"module"}');
  write('build.mjs', BUILD);
  write('design/system.js', definition);
  write(
    'app/page.js',
    `import { create, props, token } from '../.pandamstyle/design.js';
const s = create({ a: { _active: { color: token('colors.ink') } } });
export const page = props(s.a);
`,
  );
  const build = () => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        // A file: the worker of the definition takes the options of Node.
        path.join(root, 'build.mjs'),
        new URL('../src/state.js', import.meta.url).href,
      ],
      { cwd: root, encoding: 'utf8' },
    );
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  };
  return { build, write };
}

const conditions = (selector) =>
  `export const conditions = { active: '${selector}' };\n`;

test('a page has a declared file that changes with its code', (t) => {
  const { build, write } = project(
    t,
    `import { conditions } from './conditions.js';
export default { systemId: 'cache@1', conditions, tokens: { colors: { ink: { value: '#123456' } } } };
`,
  );
  write('design/conditions.js', conditions(':hover'));
  const first = build();
  assert.deepEqual(build(), first);
  // The file that the host names is the same: only a module that it imports is not.
  write('design/conditions.js', conditions(':focus'));
  const second = build();
  assert.notEqual(second.code, first.code);
  assert.notDeepEqual(second.digests, first.digests);
});

for (const [name, home, from] of [
  ['a linked package', 'libs/kit', '../libs/kit/index.js'],
  ['an installed package', 'design/node_modules/@acme/kit', '@acme/kit'],
])
  test(`${name} that changes alone changes a declared file of the page`, (t) => {
    const { build, write } = project(
      t,
      `import kit from '${from}';
export default { systemId: 'cache@1', packages: { kit }, tokens: { colors: { ink: { value: '#123456' } } } };
`,
    );
    const manifest = (version) =>
      write(
        `${home}/package.json`,
        `{"name":"@acme/kit","version":"${version}","type":"module","exports":"./index.js"}`,
      );
    manifest('1.0.0');
    write(
      `${home}/index.js`,
      `import { conditions } from './conditions.js';
export default { format: 1, url: import.meta.url, conditions };
`,
    );
    write(`${home}/conditions.js`, conditions(':hover'));
    const first = build();
    assert.deepEqual(build(), first);
    // A module that only the package imports, in the same version.
    write(`${home}/conditions.js`, conditions(':focus'));
    const second = build();
    assert.notEqual(second.code, first.code);
    assert.notDeepEqual(second.digests, first.digests);
    // Another version, whose data give the page the same code.
    manifest('1.1.0');
    const third = build();
    assert.equal(third.code, second.code);
    // And one with other data.
    manifest('1.2.0');
    write(`${home}/conditions.js`, conditions(':hover'));
    const fourth = build();
    assert.equal(fourth.code, first.code);
    assert.notDeepEqual(fourth.digests, third.digests);
  });
