/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-13.1: a definition that imports a module of the project. The server loads
 * the definition again through Vite, which asks the plugin for that module
 * while the load holds the queue of the plugin.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

import { pandamstyle } from '../src/index.js';

const HTML = '<html><head></head><body></body></html>';
const definition = (ink) => `import { gap } from './scale.js';
export default { systemId: 'imports@1', tokens: {
  colors: { ink: { value: '${ink}' } }, spacing: { gap: { value: gap } },
} };
`;

for (const [name, home] of [
  ['beside it', 'design'],
  // The page and the definition share this one.
  ['in a source root', 'src'],
])
  test(`an edit of a definition whose module is ${name} reaches the page`, async (t) => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'pms-vite-imports-')),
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
    write('index.html', HTML);
    const system = `${home}/system.js`;
    write(`${home}/scale.js`, "export const gap = '16px';\n");
    write(system, definition('#112233'));
    write(
      'src/a.js',
      `import { create, props, token } from '../.pandamstyle/design.pandamstyle.js';
${home === 'src' ? "export { gap } from './scale.js';" : ''}
const s = create({ a: { color: token('colors.ink'), padding: token('spacing.gap') } });
export const page = props(s.a);
`,
    );
    const server = await createServer({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [
        pandamstyle({
          definition: `./${system}`,
          roots: ['src/a.js'],
          agent: false,
        }),
      ],
      server: { host: '127.0.0.1', port: 0 },
    });
    // A server that waits for itself never closes.
    t.after(() => Promise.race([server.close(), delay(2000)]));
    await server.listen();
    await server.transformIndexHtml('/', HTML);
    await server.ssrLoadModule('/src/a.js');
    const css = () =>
      fs.readFileSync(path.join(root, '.pandamstyle/styles.css'), 'utf8');
    for (const ink of ['#445566', '#778899']) {
      // Vite's watcher drops a save that follows another one at once, so save
      // again. A server that waits for itself takes none of them.
      for (const end = Date.now() + 5000; !css().includes(ink); ) {
        assert.ok(Date.now() < end, `the server never published ${ink}`);
        write(system, definition(ink));
        await delay(250);
      }
      const page = await Promise.race([
        server.ssrLoadModule('/src/a.js'),
        delay(5000).then(() => assert.fail('the server does not answer')),
      ]);
      assert.match(page.page.className, /\S/);
    }
  });
