/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { isMainThread } from 'node:worker_threads';

// Outside the synchronous loader bracket, project reads only use the
// candidate's view. The view owns the original observer handles.
export function sealWorkerFilesystem(loaderRead, projectReads) {
  if (isMainThread)
    throw new Error('Evidence filesystem seal requires a worker.');
  let violated = false;
  const refuse = () => {
    violated = true;
    throw new Error('isolation-violation');
  };
  // From Node 24, some entries are accessors without a setter
  // (`fs.Utf8Stream`), so an assignment would throw.
  const replace = (namespace, name, value) =>
    Object.defineProperty(namespace, name, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
  for (const namespace of [fs, fs.promises]) {
    for (const name of Object.keys(namespace)) {
      const original = namespace[name];
      if (typeof original !== 'function') continue;
      if (namespace !== fs) {
        replace(namespace, name, refuse);
        continue;
      }
      const guard =
        (read) =>
        (...args) =>
          loaderRead?.(name, args)
            ? read(...args)
            : Object.hasOwn(projectReads ?? {}, name)
              ? projectReads[name](...args)
              : refuse();
      const guarded = guard(original);
      if (typeof original.native === 'function')
        guarded.native = guard(original.native);
      replace(namespace, name, guarded);
    }
  }
  syncBuiltinESMExports();
  return () => violated;
}
