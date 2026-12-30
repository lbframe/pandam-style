/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #564: the loader that Rsbuild, both backends of Next and `vite build --watch`
 * share. The definition is all the files that its evaluation asked for.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createDefinitionLoader } from '@pandamstyle/compiler/host';

function project(t, files) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-loader-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (name) => path.join(root, name);
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), text);
  };
  write('package.json', '{"type":"module"}');
  for (const [name, text] of Object.entries(files)) write(name, text);
  const loader = createDefinitionLoader(file('app/system.js'));
  return {
    file,
    write,
    loader,
    names: () => loader.files().map((name) => path.relative(root, name)),
    // Undefined when no file moved.
    gap: async () => (await loader.update())?.gap,
  };
}

// Each evaluation writes a line.
const ENTRY = `import fs from 'node:fs';
import { gap } from './scale.js';
fs.appendFileSync(new URL('./count', import.meta.url), '.');
export default { gap };
`;
const scale = (gap) => `export const gap = ${JSON.stringify(gap)};\n`;

test('the files of the definition are what its evaluation asked for', async (t) => {
  const { gap, names, file, write } = project(t, {
    'app/system.js': `import { createRequire } from 'node:module';
import brand from 'brand';
import linked from 'linked';
import { unit } from './scale.js';
const require = createRequire(import.meta.url);
const { size } = await import(\`./sizes/\${unit}.js\`);
export default () => ({ gap: size + require('./legacy.cjs') + brand + linked + unit });
`,
    'app/scale.js': "export * from '../shared/unit.js';\n",
    'app/sizes/px.js':
      "import sizes from './sizes.json' with { type: 'json' };\nexport const size = sizes.gap;\n",
    'app/sizes/sizes.json': '{"gap":"1"}',
    'app/legacy.cjs': "module.exports = require('./older') + '3';\n",
    'app/older.json': '"2"',
    'app/unused.js': 'throw new Error();\n',
    'shared/unit.js': "export const unit = 'px';\n",
    'libs/linked.js': "export default '5';\n",
    'libs/package.json':
      '{"name":"linked","exports":"./linked.js","type":"module"}',
    'node_modules/brand/package.json':
      '{"name":"brand","type":"module","exports":"./index.js"}',
    'node_modules/brand/index.js': "export default '4';\n",
  });
  fs.symlinkSync(file('libs'), file('node_modules/linked'), 'dir');
  assert.equal(await gap(), '12345px');
  assert.equal(names()[0], 'app/system.js');
  assert.deepEqual(names().sort(), [
    'app/legacy.cjs',
    'app/older.json',
    'app/scale.js',
    'app/sizes/px.js',
    'app/sizes/sizes.json',
    'app/system.js',
    'libs/linked.js',
    'shared/unit.js',
  ]);
  for (const [name, text, seen] of [
    ['app/older.json', '"6"', '16345px'],
    ['app/sizes/sizes.json', '{"gap":"7"}', '76345px'],
    ['libs/linked.js', "export default '8';\n", '76348px'],
  ]) {
    write(name, text);
    assert.equal(await gap(), seen, name);
  }
});

test('the definition is evaluated once for each edit', async (t) => {
  const { gap, file, write, loader } = project(t, {
    'app/system.js': ENTRY,
    'app/scale.js': scale(1),
  });
  const evaluations = () => fs.readFileSync(file('app/count'), 'utf8').length;
  assert.equal(await gap(), 1);
  assert.equal(await gap(), undefined);
  // The same text again is no edit.
  write('app/scale.js', scale(1));
  assert.equal(await gap(), undefined);
  assert.equal(evaluations(), 1);
  // Of the same length, in the same step of the clock.
  for (let index = 2; index < 9; index += 1) {
    write('app/scale.js', scale(index));
    assert.equal(loader.moved([]), true);
    assert.equal(await gap(), index);
    assert.equal(loader.moved([]), false);
  }
  assert.equal(evaluations(), 8);
  // A refusal of the session stands, and the next edit ends it.
  const refusal = new Error('refused');
  loader.refused(refusal);
  await assert.rejects(gap(), refusal);
  assert.equal(evaluations(), 8);
  write('app/scale.js', scale(9));
  assert.equal(await gap(), 9);
  // A revision that another one replaced took nothing.
  loader.refused(
    Object.assign(new Error(), {
      diagnostics: [{ code: 'PMS_STALE_REVISION' }],
    }),
  );
  assert.equal(await gap(), 9);
});

test('an edit during the load is an edit after it', async (t) => {
  const { gap, file, write } = project(t, {
    'app/system.js': ENTRY.replace(
      'export',
      'await new Promise((resolve) => setTimeout(resolve, 300));\nexport',
    ),
    'app/scale.js': scale(1),
  });
  const first = gap();
  while (!fs.existsSync(file('app/count'))) await delay(5);
  write('app/scale.js', scale(2));
  assert.equal(await first, 1);
  assert.equal(await gap(), 2);
  assert.equal(await gap(), undefined);
});

test('a refusal names its file, stands once, and its correction ends it', async (t) => {
  const { gap, names, file, write } = project(t, {
    'app/system.js': ENTRY,
    'app/scale.js': scale(1),
  });
  assert.equal(await gap(), 1);
  const at = (name, line) => new RegExp(`${file(name)}:${line}\\)$`);
  for (const [text, cause] of [
    ['export const gap = 1; }\n', at('app/scale.js', 1)],
    ["export const gap = 1;\nthrow new Error('no');\n", at('app/scale.js', 2)],
    ['export const other = 1;\n', at('app/system.js', 2)],
    ["export { gap } from './new.js';\n", /Cannot find module '.*new\.js'/],
    ["export { gap } from './data.json';\n", /data\.json/],
    ['export const gap = 1;\nprocess.exit(0);\n', /ended/],
    ['export const gap = () => 1;\n', /PMS_INVALID_DEFINITION/],
  ]) {
    write('app/scale.js', text);
    let error;
    await assert.rejects(gap(), (caught) =>
      cause.test((error = caught).message),
    );
    assert.ok(names().includes('app/scale.js'), text);
    await assert.rejects(gap(), (again) => again === error);
    write('app/scale.js', scale(2));
    assert.equal(await gap(), 2, text);
  }
  // The missing file alone, and its deletion.
  write('app/scale.js', "export { gap } from './new.js';\n");
  await assert.rejects(gap(), /Cannot find module/);
  write('app/new.js', scale(3));
  assert.equal(await gap(), 3);
  fs.rmSync(file('app/new.js'));
  await assert.rejects(gap(), /Cannot find module/);
  write('app/new.js', scale(3));
  assert.equal(await gap(), 3);
  // A package has to be there: a save of the same text asks again.
  const wanted = "export { gap } from 'late';\n";
  write('app/scale.js', wanted);
  await assert.rejects(gap(), /late/);
  write('node_modules/late/package.json', '{"type":"module","main":"./a.js"}');
  write('node_modules/late/a.js', scale(4));
  await assert.rejects(gap(), /late/);
  await delay(30);
  write('app/scale.js', wanted);
  assert.equal(await gap(), 4);
});

test('a host prints what the module prints, once for each load', (t) => {
  const { file } = project(t, {
    'app/system.js': `for (let index = 0; index < 2000; index += 1) console.log('line', index);
console.error('to stderr');
export default {};
`,
    'app/host.mjs': `import fs from 'node:fs';
import { createDefinitionLoader } from ${JSON.stringify(import.meta.resolve('@pandamstyle/compiler/host'))};
const file = ${JSON.stringify('system.js')};
await createDefinitionLoader(file).update();
`,
  });
  const text = execFileSync(process.execPath, ['host.mjs'], {
    cwd: path.dirname(file('app/host.mjs')),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  assert.equal(text.split('\n').length, 2001);
});

test('a host that runs as a string has the definition', (t) => {
  const { file } = project(t, {
    'app/system.js': 'export default { a: 1 };\n',
  });
  const text = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `const { createDefinitionLoader } = await import(${JSON.stringify(import.meta.resolve('@pandamstyle/compiler/host'))});
console.log(await createDefinitionLoader('app/system.js').update());`,
    ],
    { cwd: path.dirname(file('app')), encoding: 'utf8' },
  );
  assert.equal(text, '{ a: 1 }\n');
});

test('edits leave no memory behind', { timeout: 60_000 }, (t) => {
  const { file } = project(t, {
    'app/system.js': ENTRY,
    'app/scale.js': scale('x'),
  });
  const child = fileURLToPath(
    new URL('./definition-memory-child.mjs', import.meta.url),
  );
  const { heap, evaluations } = JSON.parse(
    execFileSync(process.execPath, ['--expose-gc', child, file('app')], {
      encoding: 'utf8',
    }),
  );
  assert.equal(evaluations, 201);
  // One module that stays has its text, 100 KB here, for each edit: 20 MB.
  assert.ok(heap < 2e6, `${heap} bytes after 200 edits`);
});
