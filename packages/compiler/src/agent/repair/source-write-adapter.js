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
const COVERAGES = ['host-exclusive', 'compare-and-swap'];
const CALLBACK_DEADLINE_MS = 10_000;

const MESSAGES = {
  'writer-busy': 'another source writer holds the source transaction lease',
  'journal-invalid': 'invalid source transaction journal',
  'source-store-failed': 'the source transaction store failed',
  'source-store-timeout': 'the source transaction store did not answer in time',
};

/**
 * The only error of the source store. Its text is one of the constants above:
 * an error of the host, or of a foreign journal, can quote a source, so neither
 * its message nor the error itself is kept.
 */
export class SourceStoreError extends Error {
  constructor(reason, { paths = [], code } = {}) {
    super(`pandamstyle: ${MESSAGES[reason]}`);
    this.name = 'SourceStoreError';
    this.reason = reason;
    this.paths = paths;
    // True when a source could already have changed: the journal has the state.
    this.began = false;
    if (code !== undefined) this.code = code;
  }
}

/** Settles with `run`, or rejects with `onTimeout()` once `ms` have passed. */
export async function withDeadline(ms, run, onTimeout) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  try {
    return await Promise.race([(async () => run())(), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The host qualifies a store in one of two ways. With `host-exclusive`, all
 * source mutations (including editor saves and changes to path resolution) run
 * inside withExclusiveWrite for the same fixed journal slot in the same OS
 * socket namespace. With `compare-and-swap`, other programs write when they
 * like, and replaceSource leaves in place any content that is not the expected
 * one. Operations must finish their writes before settling. Busy writers fail
 * before their callback runs. Unknown coverage is ineligible.
 *
 * The journal file lives in a private persistent directory owned by the host.
 * The scope digest binds the journal to the source store. Host callbacks
 * resolve canonical logical paths within that store. readDigest returns the
 * byte digest or null for a missing source. identifySource names the file that
 * a path reaches, so that two names of one file are equal, or null when the
 * store cannot replace it. replaceSource receives the path, the UTF-8 text and
 * the digest that it may replace. It returns undefined only after the write
 * finishes, or 'conflict' when it left other content in place, and throws on
 * failure. The optional restoreSource ends a replacement that a crash cut.
 *
 * Each callback has a deadline. After it, the lease is released and this
 * adapter refuses to work until the late callback settles.
 */
export function createSourceWriteAdapter({
  file,
  scope,
  writerCoverage,
  readDigest,
  identifySource,
  replaceSource,
  restoreSource = () => undefined,
  deadlineMs = CALLBACK_DEADLINE_MS,
} = {}) {
  if (
    !COVERAGES.includes(writerCoverage) ||
    [readDigest, identifySource, replaceSource, restoreSource].some(
      (callback) => typeof callback !== 'function',
    )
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
  let late = 0;

  // The first argument of every callback is the path that an error names.
  const guarded =
    (callback) =>
    async (name, ...rest) => {
      let work;
      try {
        return await withDeadline(
          deadlineMs,
          () => (work = Promise.resolve(callback(name, ...rest))),
          () => {
            late += 1;
            const settled = () => {
              late -= 1;
            };
            work.then(settled, settled);
            return new SourceStoreError('source-store-timeout', {
              paths: [name],
            });
          },
        );
      } catch (error) {
        if (error instanceof SourceStoreError) throw error;
        throw new SourceStoreError('source-store-failed', { paths: [name] });
      }
    };

  async function withExclusiveWrite(operation) {
    if (late > 0) throw new SourceStoreError('source-store-timeout');
    let lease;
    try {
      lease = await acquireProcessOutputLease(`source-journal\0${journal}`);
    } catch (error) {
      throw new SourceStoreError('writer-busy', { code: error?.code });
    }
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
      readDigest: guarded(readDigest),
      identifySource: guarded(identifySource),
      replaceSource: guarded(replaceSource),
      restoreSource: guarded(restoreSource),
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
