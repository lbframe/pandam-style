/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #506: `vite build --watch` keeps its session from one build to the next, and
 * closes it with the watch.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { pandamstyle } from '../src/index.js';

const DESIGN = '\0pandamstyle:generated-design-system';
const source = (color, wrap = 'balance') =>
  `import { create, token } from '../.pandamstyle/design.pandamstyle.js';
export const styles = create({
  root: { color: token('colors.${color}'), textWrap: '${wrap}' },
});
`;
const definition = (ink) =>
  `export default { systemId: 'watch@1',
  propertyDomains: { textWrap: { values: ['pretty', 'balance'] } },
  tokens: { colors: {
    ink: { value: '${ink}', visibility: 'public' },
    red: { value: '#fe0000', visibility: 'public' },
  } },
};
`;

async function watch(t, page) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-watch-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (relative) => path.join(root, relative);
  const write = (relative, text) => fs.writeFileSync(file(relative), text);
  fs.mkdirSync(file('src'));
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    file('node_modules'),
    'dir',
  );
  write('package.json', '{"type":"module"}');
  write('ds.js', definition('#123456'));
  write('src/a.js', page);
  // No module of the build imports this one: only the stylesheet holds it.
  write('src/loose.js', source('ink'));
  write(
    'main.js',
    "import { styles } from './src/a.js';\nconsole.log(styles);\n",
  );
  write('index.html', '<script type="module" src="/main.js"></script>');

  const warnings = [];
  const quiet = () => {};
  const plugin = pandamstyle({
    definition: './ds.js',
    roots: ['src'],
    agent: false,
  });
  const late = { fails: false };
  const watcher = await build({
    root,
    configFile: false,
    customLogger: {
      hasWarned: false,
      info: quiet,
      warn: (line) => {
        warnings.push(line);
      },
      warnOnce: quiet,
      error: quiet,
      clearScreen: quiet,
      hasErrorLogged: () => false,
    },
    build: { watch: {}, minify: false },
    plugins: [
      plugin,
      {
        name: 'fails-after-pandamstyle',
        generateBundle() {
          if (late.fails) throw new Error('late');
        },
      },
    ],
  });
  t.after(() => watcher.close());

  // The error of each build that ended, or null, in order.
  const ended = [];
  let wake = quiet;
  let failure = null;
  watcher.on('event', ({ code, error }) => {
    if (code === 'ERROR') failure = error.message;
    if (code !== 'END') return;
    ended.push(failure);
    failure = null;
    wake();
  });
  // One save can start two builds, so this waits for the expected one.
  const nextEnd = () => new Promise((resolve) => (wake = resolve));
  const until = async (holds) => {
    while (!(ended.length > 0 && holds(ended.at(-1)))) {
      for (const error of ended)
        assert.doesNotMatch(error ?? '', /PMS_SESSION_CLOSED/);
      await nextEnd();
    }
    ended.length = 0;
  };
  const css = () =>
    fs.readFileSync(file('dist/pandamstyle/styles.css'), 'utf8');
  const refused = (cause) => until((error) => error?.includes(cause));
  const accepted = async (...expected) => {
    await until(
      (error) =>
        error == null && expected.every((text) => css().includes(text)),
    );
    // The generation of the compiler follows the output of Vite.
    assert.equal(
      fs.readFileSync(file('.pandamstyle/styles.css'), 'utf8'),
      css(),
    );
  };

  const warned = () =>
    warnings.splice(0).filter((line) => line.startsWith('PMS_TARGET_')).length;
  return {
    write,
    css,
    refused,
    accepted,
    until,
    warned,
    late,
    plugin,
    watcher,
  };
}

const LIMIT = { timeout: 60_000 };

test(
  'a watch build takes each edit, a refused one and its correction, until the watch ends',
  LIMIT,
  async (t) => {
    const { write, css, refused, accepted, until, warned, plugin, watcher } =
      await watch(t, source('ink'));
    await accepted('#123456', 'text-wrap:balance');
    assert.doesNotMatch(css(), /text-wrap:pretty/);
    write('src/a.js', source('red'));
    await accepted();
    write('src/a.js', source('missing'));
    await refused('Unknown token: colors.missing');
    write('src/a.js', source('ink'));
    await accepted();

    assert.equal(warned(), 0);
    write('src/loose.js', source('ink', 'pretty'));
    await accepted('text-wrap:pretty');
    assert.ok(warned() > 0);

    write('ds.js', definition('#654321'));
    await accepted('#654321');
    // Each build says again what it finds.
    assert.ok(warned() > 0);
    write('ds.js', 'export default {');
    await until((error) => error != null);
    write('ds.js', definition('#123456'));
    await accepted('#123456');

    assert.match(await plugin.load(DESIGN), /watch@1/);
    await watcher.close();
    await assert.rejects(plugin.load(DESIGN), { code: 'PMS_SESSION_CLOSED' });
  },
);

test(
  'a watch build starts again after a first build that is refused',
  LIMIT,
  async (t) => {
    const { write, refused, accepted } = await watch(t, source('absent'));
    await refused('Unknown token: colors.absent');
    write('src/a.js', source('ink'));
    await accepted('#123456');
  },
);

test(
  'a watch build publishes the next edit after another plugin failed',
  LIMIT,
  async (t) => {
    const { write, refused, accepted, late } = await watch(t, source('ink'));
    await accepted('#123456');
    late.fails = true;
    write('ds.js', definition('#654321'));
    await refused('late');
    late.fails = false;
    write('ds.js', definition('#abcdef'));
    await accepted('#abcdef');
  },
);
