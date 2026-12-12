/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { isMainThread } from 'node:worker_threads';

// Project reads use private observer handles. Only a supplied synchronous
// loader bracket can admit calls through the ambient interface.
export function sealWorkerFilesystem(loaderRead) {
  if (isMainThread)
    throw new Error('Evidence filesystem seal requires a worker.');
  let violated = false;
  const refuse = () => {
    violated = true;
    throw new Error('isolation-violation');
  };
  for (const namespace of [fs, fs.promises]) {
    for (const name of Object.keys(namespace)) {
      const original = namespace[name];
      if (typeof original !== 'function') continue;
      if (namespace !== fs || loaderRead == null) {
        namespace[name] = refuse;
        continue;
      }
      const guard =
        (read) =>
        (...args) =>
          loaderRead(name, args) ? read(...args) : refuse();
      const guarded = guard(original);
      if (typeof original.native === 'function')
        guarded.native = guard(original.native);
      namespace[name] = guarded;
    }
  }
  syncBuiltinESMExports();
  return () => violated;
}
