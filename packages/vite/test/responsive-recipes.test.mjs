/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.1 (#68): a page with responsive selections is typed and built. The one
 * that the page writes leaves class names, and the one of its props goes
 * through the selector of the generated module.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { pandamstyle } from '../src/index.js';

const MODULES = fileURLToPath(
  new URL('../../../node_modules', import.meta.url),
);

test('a page with responsive selections is typed and built', async (t) => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-responsive-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (relative) => path.join(root, relative);
  const write = (relative, text) => fs.writeFileSync(file(relative), text);
  fs.mkdirSync(file('src'));
  fs.symlinkSync(MODULES, file('node_modules'), 'dir');
  write('package.json', '{"type":"module"}');
  write(
    'system.js',
    `export default { systemId: 'responsive@1',
  tokens: { spacing: { a: { value: '4px' }, b: { value: '8px' } } },
  conditions: { md: '@media (min-width: 48rem)', lg: '@media (min-width: 64rem)' },
  recipes: { button: {
    base: { display: 'inline-flex' },
    variants: { size: { sm: { opacity: 0.5 }, lg: { opacity: 1 } } },
    defaultVariants: { size: 'sm' },
    responsive: ['md', 'lg'],
  } } };
`,
  );
  write(
    'src/a.ts',
    `import { props, recipes } from '../.pandamstyle/design.pandamstyle.js';
const written = props(recipes.button({ size: { base: 'sm', md: 'lg' } }));
const chosen = (size: 'sm' | 'lg') => props(recipes.button({ size: { lg: size } }));
document.body.className = [written.className, chosen('lg').className].join(' ');
// @ts-expect-error The recipe does not name this condition.
export const refused = () => recipes.button({ size: { xl: 'sm' } });
`,
  );
  // The page of the build has no refused selection.
  const page = fs.readFileSync(file('src/a.ts'), 'utf8');
  write('src/a.ts', page.slice(0, page.indexOf('// @ts-expect-error')));
  write(
    'index.html',
    '<html><head></head><body><script type="module" src="/src/a.ts"></script></body></html>',
  );
  const bundle = async () => {
    await build({
      configFile: false,
      root,
      logLevel: 'silent',
      build: { minify: false },
      plugins: [
        pandamstyle({
          definition: './system.js',
          roots: ['src'],
          agent: false,
        }),
      ],
    });
    const [script] = fs.readdirSync(file('dist/assets'));
    return fs.readFileSync(file(`dist/assets/${script}`), 'utf8');
  };
  const code = await bundle();
  const css = fs.readFileSync(file('dist/pandamstyle/styles.css'), 'utf8');
  const entry = /"(\w+ \w+ \w+)",\s*0\b/.exec(code);
  assert.ok(entry, code.slice(-600));
  const names = entry[1].split(' ');
  assert.equal(names.length, 3);
  assert.match(css, new RegExp(`\\n?\\.${names[0]}[^{]*\\{opacity:\\.5\\}`));
  assert.match(
    css,
    new RegExp(
      `@media \\(min-width: 48rem\\)\\{@media not all and \\(min-width: 64rem\\)\\{\\.${names[1]}[^{]*\\{opacity:1\\}\\}\\}`,
    ),
  );
  assert.match(
    css,
    new RegExp(
      `@media \\(min-width: 64rem\\)\\{\\.${names[2]}[^{]*\\{opacity:1\\}\\}`,
    ),
  );
  // The selector chooses names: it holds no query.
  assert.doesNotMatch(code, /matchMedia|48rem/);

  write('src/a.ts', page);
  const typed = spawnSync(
    path.join(MODULES, '.bin/tsc'),
    [
      ...['--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022'],
      ...['--lib', 'ES2022,DOM', '--types', 'node'],
      ...['--module', 'ESNext', '--moduleResolution', 'bundler'],
      file('src/a.ts'),
    ],
    { cwd: root, encoding: 'utf8' },
  );
  assert.deepEqual([typed.status, typed.stdout], [0, '']);

  // Only a project that uses the option has the runtime of the states.
  const runtime = /has both base and default/;
  assert.match(code, runtime);
  const system = fs.readFileSync(file('system.js'), 'utf8');
  write('system.js', system.replace("    responsive: ['md', 'lg'],\n", ''));
  write(
    'src/a.ts',
    `import { props, recipes } from '../.pandamstyle/design.pandamstyle.js';
const chosen = (size: 'sm' | 'lg') => props(recipes.button({ size }));
document.body.className = String(chosen('lg').className);
`,
  );
  const without = await bundle();
  assert.match(without, /defineRecipeSelector\(/);
  assert.doesNotMatch(without, runtime);
});
