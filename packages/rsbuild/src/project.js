/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { loadConfig, loadEnv } from '@rsbuild/core';

/** The plugin's session configuration, as a function of Rsbuild's root. */
const PROJECT = Symbol.for('pandamstyle.project');

/**
 * The PandamStyle projects that the Rsbuild configuration of `projectDir`
 * names, for a standalone owner. Rsbuild loads the env files and the
 * configuration as `rsbuild dev` does. No plugin is set up.
 */
export async function readProjects(projectDir) {
  process.env.NODE_ENV ||= 'development';
  loadEnv({ cwd: projectDir });
  const { content } = await loadConfig({ cwd: projectDir, command: 'dev' });
  const rootDir = path.resolve(projectDir, content.root ?? '');
  // An entry can be a promise, or a list with promises.
  let plugins = [content.plugins];
  do plugins = (await Promise.all(plugins)).flat(Infinity);
  while (plugins.some((plugin) => typeof plugin?.then === 'function'));
  return plugins.flatMap((plugin) => plugin?.[PROJECT]?.(rootDir) ?? []);
}
