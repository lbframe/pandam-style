/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * On the context of a configuration function: the caller reads the project, and
 * starts no host. On its result: the session configuration, as a function of
 * the project directory.
 */
const PROJECT = Symbol.for('pandamstyle.project');

/**
 * The PandamStyle project that the Next configuration of `projectDir` names,
 * for a standalone owner. Next loads the env files and the configuration as
 * `next dev` does. No compiler, no coordinator and no worker starts.
 */
export async function readProjects(projectDir) {
  process.env.NODE_ENV ||= 'development';
  const phase = 'phase-development-server';
  const { default: loadConfig } = require('next/dist/server/config');
  const { defaultConfig } = require('next/dist/server/config-shared');
  const loaded = await loadConfig(phase, projectDir, {
    rawConfig: true,
    silent: true,
  });
  const exported = loaded?.default ?? loaded;
  const config = await (typeof exported === 'function'
    ? exported(phase, { defaultConfig, [PROJECT]: true })
    : exported);
  return config?.[PROJECT] == null ? [] : [config[PROJECT](projectDir)];
}
