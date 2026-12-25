/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { acquireProcessOutputLease } from '../../api/output-lease.js';

const accessByAdapter = new WeakMap();

/**
 * The host may qualify a store only if all source mutations (including
 * editor saves and changes to path resolution) run inside withExclusiveWrite
 * for the same fixed journal slot in the same OS socket namespace. Operations
 * must finish their writes before settling. Busy writers fail before their
 * callback runs. Independent writers or unknown coverage are ineligible.
 *
 * The journal file lives in a private persistent directory owned by the host.
 * The scope digest binds the journal to the source store. Host callbacks
 * resolve canonical logical paths within that store. readDigest returns the
 * byte digest or null for a missing source. replaceSource installs UTF-8 bytes
 * and returns undefined only after the write finishes, throwing on failure.
 */
export function createSourceWriteAdapter({
  file,
  scope,
  writerCoverage,
  readDigest,
  replaceSource,
} = {}) {
  if (
    writerCoverage !== 'host-exclusive' ||
    typeof readDigest !== 'function' ||
    typeof replaceSource !== 'function'
  ) {
    throw new Error('pandamstyle: unqualified source write adapter');
  }
  if (typeof scope !== 'string' || !/^[a-f0-9]{64}$/.test(scope)) {
    throw new Error('pandamstyle: invalid source transaction scope');
  }
  const journal = path.join(
    fs.realpathSync(path.dirname(file)),
    path.basename(file),
  );

  async function withExclusiveWrite(operation) {
    const lease = await acquireProcessOutputLease(`source-journal\0${journal}`);
    try {
      return await operation();
    } finally {
      await lease.release();
    }
  }

  const adapter = Object.freeze({ withExclusiveWrite });
  accessByAdapter.set(
    adapter,
    Object.freeze({
      journal,
      scope,
      readDigest,
      replaceSource,
      withExclusiveWrite,
    }),
  );
  return adapter;
}

export function requireSourceWriteAccess(adapter) {
  const access = accessByAdapter.get(adapter);
  if (access === undefined) {
    throw new Error('pandamstyle: unqualified source write adapter');
  }
  return access;
}
