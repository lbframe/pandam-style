/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import test from 'node:test';
import {
  makeProject,
  verifyRefusal,
  verifyStandaloneProject,
} from '../../../tools/pms/standalone-project.mjs';

const linux = { skip: process.platform !== 'linux', timeout: 60000 };

const OPTIONS =
  "definition: '../design/system.mjs', roots: ['./one', './two'], outDir: '../out/system'";

/** A TypeScript configuration that depends on an env file and the command. */
const config = (options) => `
import { defineConfig } from '@rsbuild/core';
import { pandamstyle } from '@pandamstyle/rsbuild';
const root: string | undefined = process.env.APP_ROOT;
export default defineConfig(({ command, env }) => ({
  root: command === 'dev' && env === 'development' ? root : 'missing',
  source: { entry: { index: './one/index.js' } },
  plugins: [false, Promise.resolve([pandamstyle({ ${options} })])],
}));
`;

test(
  'without a session module, the standalone owner has the project of the Rsbuild server',
  linux,
  async (t) => {
    const fixture = makeProject(t, {
      '.env.development': 'APP_ROOT=web\n',
      'rsbuild.config.ts': config(OPTIONS),
    });
    await verifyStandaloneProject(t, {
      fixture,
      server: [
        'node_modules/@rsbuild/core/bin/rsbuild.js',
        'dev',
        '--port',
        '0',
      ],
      withdraw: () =>
        fixture.write('rsbuild.config.ts', config(`${OPTIONS}, agent: false`)),
    });
  },
);

test(
  'an Rsbuild configuration that does not name one usable project is refused',
  linux,
  async (t) => {
    const fixture = makeProject(t, {});
    const refused = (text, status, reason) =>
      verifyRefusal(fixture, { 'rsbuild.config.mjs': text }, status, reason);
    await refused('export default {};', 20, 'host-config-absent');
    const plugin = `pandamstyle({ ${OPTIONS} })`;
    await refused(
      `import { pandamstyle } from '@pandamstyle/rsbuild';
export default { root: 'web', plugins: [${plugin}, ${plugin}] };`,
      20,
      'host-config-ambiguous',
    );
    await refused("throw new Error('synthetic');", 21, 'host-config-unusable');
  },
);
