/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  makeProject,
  verifyRefusal,
  verifyStandaloneProject,
} from '../../../tools/pms/standalone-project.mjs';

const linux = { skip: process.platform !== 'linux', timeout: 60000 };

const OPTIONS =
  "definition: '../design/system.mjs', roots: ['./one', './two'], outDir: '../out/system'";

/** A TypeScript configuration that depends on what Vite tells it. */
const config = (options, marker = null) => `
import { appendFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { pandamstyle } from '@pandamstyle/vite';
import { here } from './web/here';
const served: boolean = process.env.NODE_ENV === 'development';
const observer = { name: 'observer', config: hook, configResolved: hook, buildStart: hook };
function hook() { ${marker == null ? '' : `appendFileSync(${JSON.stringify(marker)}, 'x');`} }
export default defineConfig(({ command, mode }) => ({
  root: command === 'serve' && mode === 'development' && served && here.startsWith(__dirname) ? here : 'missing',
  logLevel: 'info',
  plugins: [false, observer, Promise.resolve([[pandamstyle({ ${options} })]])],
}));
`;

test(
  'without a session module, the standalone owner has the project of the Vite server',
  linux,
  async (t) => {
    const fixture = makeProject(t, {
      'web/index.html': '<!doctype html>',
      // Vite gives each file of a configuration its own directory.
      'web/here.ts': 'export const here: string = __dirname;',
    });
    const marker = path.join(fixture.dir, 'hooks');
    fixture.write('vite.config.ts', config(OPTIONS, marker));
    assert.equal(
      (await fixture.agent(['check', '--owner', 'standalone'])).outcome,
      'success',
    );
    // The file ran, and no hook of its plugins did: no server and no build.
    assert.equal(fs.existsSync(marker), false);
    await verifyStandaloneProject(t, {
      fixture,
      server: ['node_modules/vite/bin/vite.js', '--port', '0'],
      withdraw: () =>
        fixture.write('vite.config.ts', config(`${OPTIONS}, agent: false`)),
    });
  },
);

test(
  'a Vite configuration that does not name one usable project is refused',
  linux,
  async (t) => {
    const fixture = makeProject(t, {});
    const refused = (text, status, reason) =>
      verifyRefusal(fixture, { 'vite.config.mjs': text }, status, reason);
    await refused('export default { plugins: [] };', 20, 'host-config-absent');
    const plugin = `pandamstyle({ ${OPTIONS} })`;
    const withPlugins = (plugins, root = 'web') => `
import { pandamstyle } from '@pandamstyle/vite';
export default { root: ${JSON.stringify(root)}, plugins: [${plugins}] };`;
    await refused(
      withPlugins(`${plugin}, ${plugin}`),
      20,
      'host-config-ambiguous',
    );
    await refused("throw new Error('synthetic');", 21, 'host-config-unusable');
    await refused(withPlugins(plugin, '..'), 21, 'host-config-unusable');
    await refused(
      withPlugins("pandamstyle({ definition: '../design/system.mjs' })"),
      21,
      'host-config-unusable',
    );
  },
);
