/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Whether Node was started on this module: `if (isMain(import.meta.url))`.
 * Both paths are resolved, because Node resolves the links of the module only.
 * A comparison of the two spellings is false behind a link, and a tool that
 * skips its work for that reason still exits 0.
 */
export function isMain(moduleUrl, entry = process.argv[1]) {
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    // `node -e` and a deleted script have no entry file.
    return false;
  }
}
