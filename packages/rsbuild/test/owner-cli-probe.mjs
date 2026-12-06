/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { chokidar_namespaceObject } from '../../../node_modules/@rsbuild/core/dist/chokidar.js';

const chokidar = chokidar_namespaceObject.default;
const watch = chokidar.watch;
chokidar.watch = (paths, options) => {
  const watcher = watch(paths, options);
  if (paths.includes(process.env.PMS_RSBUILD_WATCH_WITNESS))
    watcher.once('ready', () => process.send({ kind: 'watch-ready' }));
  return watcher;
};
