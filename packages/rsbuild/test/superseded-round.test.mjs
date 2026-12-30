/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-13.1: a second save starts a round before the first one is published. The
 * bundler keeps the modules that the first round compiled, so the second one
 * never asks for them again. With a web and a node compiler, as for a page that
 * the server renders.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createRsbuild } from '@rsbuild/core';

import { pandamstyle } from '../src/index.js';

const page = (
  gap,
  extra,
) => `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
${extra ? "import './extra.js';" : ''}
const s = create({ a: { padding: token('spacing.${gap}') } });
export const page = props(s.a);
`;

test('a round publishes the modules that a superseded round compiled', async (t) => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-rsbuild-rounds-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  fs.symlinkSync(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  write('package.json', '{"type":"module"}');
  write(
    'design.js',
    `export default { systemId: 'rounds@1', tokens: { spacing: {
  first: { value: '16px' }, second: { value: '24px' }, extra: { value: '71px' },
} } };
`,
  );
  const extra = `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
const s = create({ b: { margin: token('spacing.extra') } });
export const extra = props(s.b);
`;
  write('src/extra.js', extra);
  write('src/page.js', page('first', true));
  // The plugin watches the sources itself, beside the bundler. The test holds
  // these notices back, to give them in the middle of a round.
  let notices = null;
  const { watch } = fs;
  t.mock.method(fs, 'watch', (directory, listener) => {
    // The bundler gives no listener here.
    if (directory !== path.join(root, 'src') || listener === undefined)
      return watch(directory, listener);
    return watch(directory, (event, file) => {
      if (notices === null) listener(event, file);
      else notices.push({ file, give: () => listener(event, file) });
    });
  });
  const events = [];
  // Called when the web compiler has its modules and has not written them.
  let onWebModules = null;
  const instance = await createRsbuild({
    cwd: root,
    rsbuildConfig: {
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
      dev: { lazyCompilation: false },
      environments: {
        web: { source: { entry: { index: './src/page.js' } } },
        node: {
          source: { entry: { index: './src/page.js' } },
          output: { target: 'node', distPath: { root: 'dist/server' } },
        },
      },
      plugins: [
        {
          name: 'hold-the-web-compiler',
          setup(api) {
            api.processAssets(
              { stage: 'additional', environments: ['web'] },
              async () => {
                const act = onWebModules;
                onWebModules = null;
                await act?.();
              },
            );
          },
        },
        pandamstyle({
          definition: 'design.js',
          roots: ['src'],
          agent: false,
          onEvent: (event) => events.push(event),
        }),
      ],
    },
  });
  const { server } = await instance.startDevServer();
  t.after(() => server.close());
  const css = () =>
    fs.readFileSync(path.join(root, '.pandamstyle/styles.css'), 'utf8');
  const settled = () => events.some(({ kind }) => kind === 'settled');
  const until = async (seen, label) => {
    for (const end = Date.now() + 8000; !seen(); await delay(30))
      assert.ok(
        Date.now() < end,
        `${label}: ${JSON.stringify(events.slice(-4).map(({ kind, reason, message }) => [kind, reason, message]))}`,
      );
  };
  await until(settled, 'the first page');
  // One change of the project, as a checkout makes it. The notices come when the
  // node compiler is done and the web one is not. A second round starts, and no
  // module is compiled again, because no file differs.
  onWebModules = async () => {
    await until(
      () => notices.some(({ file }) => file === 'extra.js'),
      'the notice of the deletion',
    );
    const before = events.length;
    for (const { give } of notices) give();
    notices = null;
    await until(
      () => events.slice(before).some(({ kind }) => kind === 'revision'),
      'the second round',
    );
  };
  notices = [];
  write('src/page.js', page('second', false));
  fs.rmSync(path.join(root, 'src/extra.js'));
  await until(
    () => css().includes('24px') && !css().includes('71px'),
    'the edited page',
  );
  assert.equal(onWebModules, null);
});
