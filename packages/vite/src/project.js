/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { runnerImport, transformWithOxc } from 'vite';

/** The plugin's session configuration, of Vite's root and its configuration. */
const PROJECT = Symbol.for('pandamstyle.project');

// The file that Vite takes, in its order.
const CONFIG_FILES = ['js', 'mjs', 'ts', 'cjs', 'mts', 'cts'].map(
  (extension) => `vite.config.${extension}`,
);

/**
 * The names that Vite's default loader gives to each file of a configuration,
 * and that its module runner does not. A file can declare them itself.
 */
const fileNames = {
  name: 'pandamstyle-config-file-names',
  enforce: 'pre',
  transform(code, id) {
    if (!/\b__(?:dir|file)name\b/.test(code)) return null;
    return transformWithOxc(code, id, {
      define: {
        __dirname: JSON.stringify(path.dirname(id)),
        __filename: JSON.stringify(id),
      },
    });
  },
};

/**
 * The PandamStyle projects that the Vite configuration of `projectDir` names,
 * for a standalone owner. The file is evaluated as for `vite dev`. Vite's module
 * runner loads it, because the default loader writes a temporary file in the
 * project. No hook of its plugins runs.
 */
export async function readProjects(projectDir) {
  // Vite sets it before it loads the file.
  process.env.NODE_ENV ||= 'development';
  const file = CONFIG_FILES.map((name) => path.join(projectDir, name)).find(
    (candidate) => fs.existsSync(candidate),
  );
  if (file == null) return [];
  const { module } = await runnerImport(file, {
    logLevel: 'silent',
    plugins: [fileNames],
  });
  const config = await (typeof module.default === 'function'
    ? module.default({
        command: 'serve',
        mode: 'development',
        isSsrBuild: false,
        isPreview: false,
      })
    : module.default);
  const rootDir = path.resolve(projectDir, config.root ?? '');
  // An entry can be a promise, or a list with promises.
  let plugins = [config.plugins];
  do plugins = (await Promise.all(plugins)).flat(Infinity);
  while (plugins.some((plugin) => typeof plugin?.then === 'function'));
  const projects = await Promise.all(
    plugins.map((plugin) => plugin?.[PROJECT]?.(rootDir, config) ?? []),
  );
  return projects.flat();
}
