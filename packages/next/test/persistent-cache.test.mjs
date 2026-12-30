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
const { createOwner, transportSource } = await import(process.argv[1]);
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

test('a page has a declared file that changes with its code', (t) => {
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
  write(
    'design/system.js',
    `import { conditions } from './conditions.js';
export default { systemId: 'cache@1', conditions, tokens: { colors: { ink: { value: '#123456' } } } };
`,
  );
  write(
    'app/page.js',
    `import { create, props, token } from '../.pandamstyle/design.js';
const s = create({ a: { _active: { color: token('colors.ink') } } });
export const page = props(s.a);
`,
  );
  const build = (selector) => {
    write(
      'design/conditions.js',
      `export const conditions = { active: '${selector}' };\n`,
    );
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        BUILD,
        new URL('../src/state.js', import.meta.url).href,
      ],
      { cwd: root, encoding: 'utf8' },
    );
    assert.equal(status, 0, stderr);
    return JSON.parse(stdout);
  };
  const first = build(':hover');
  assert.deepEqual(build(':hover'), first);
  // The file that the host names is the same: only a module that it imports is not.
  const second = build(':focus');
  assert.notEqual(second.code, first.code);
  assert.notDeepEqual(second.digests, first.digests);
});
