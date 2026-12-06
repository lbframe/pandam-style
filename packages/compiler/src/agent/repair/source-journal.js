/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { acquireProcessOutputLease } from '../../api/output-lease.js';
import { writeJsonAtomic } from '../../artifacts/publication/transaction.js';
import { isLogicalPath } from '../../project/candidate/base.js';
import { hashCandidateBytes } from '../../project/candidate/identity.js';

const VERSION = 1;
const MAX_FILES = 32;
const MAX_PATH_BYTES = 512;
const MAX_CONTENT_BYTES = 1024 * 1024;
const MAX_JOURNAL_BYTES = 128 * 1024;

function isDigest(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function isSequence(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isEntry(entry) {
  return (
    entry != null &&
    isLogicalPath(entry.path) &&
    Buffer.byteLength(entry.path) <= MAX_PATH_BYTES &&
    isDigest(entry.before) &&
    isDigest(entry.after) &&
    entry.before !== entry.after
  );
}

function isManifest(entries) {
  return (
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.length <= MAX_FILES &&
    entries.every(
      (entry, i) =>
        isEntry(entry) && (i === 0 || entries[i - 1].path < entry.path),
    )
  );
}

function prepareRequest({ sequence, requestDigest, changes }) {
  if (
    !isSequence(sequence) ||
    !isDigest(requestDigest) ||
    !Array.isArray(changes) ||
    changes.length === 0 ||
    changes.length > MAX_FILES
  ) {
    throw new Error('pandamstyle: invalid source transaction request');
  }
  const contents = new Map();
  const entries = [];
  let bytes = 0;
  for (const change of changes) {
    const { path, expectedSha256, content } = change ?? {};
    if (typeof content !== 'string') {
      throw new Error('pandamstyle: source transaction requires UTF-8 edits');
    }
    bytes += Buffer.byteLength(content);
    if (bytes > MAX_CONTENT_BYTES) {
      throw new Error(
        'pandamstyle: source transaction exceeds its content limit',
      );
    }
    contents.set(path, content);
    entries.push({
      path,
      before: expectedSha256,
      after: hashCandidateBytes(content),
    });
  }
  if (!entries.every(isEntry)) {
    throw new Error('pandamstyle: invalid source transaction entry');
  }
  entries.sort((a, b) => (a.path === b.path ? 0 : a.path < b.path ? -1 : 1));
  if (!isManifest(entries)) {
    throw new Error('pandamstyle: duplicate source transaction path');
  }
  return { sequence, requestDigest, entries, contents };
}

function isState(record, scope) {
  if (
    record?.version !== VERSION ||
    record.scope !== scope ||
    !isSequence(record.sequence) ||
    !isDigest(record.requestDigest) ||
    !isManifest(record.entries) ||
    !Number.isInteger(record.completed) ||
    record.completed < 0 ||
    record.completed > record.entries.length
  ) {
    return false;
  }
  const next = record.entries[record.completed];
  switch (record.phase) {
    case 'applied':
      return next == null;
    case 'writing':
      return next != null;
    case 'conflict':
      return (
        next != null &&
        (record.conflictPath === next.path ||
          (record.completed === 0 &&
            record.entries.some(({ path }) => path === record.conflictPath)))
      );
    case 'interrupted':
      return (
        next != null &&
        ['before', 'after', 'different', 'missing'].includes(record.observed)
      );
    default:
      return false;
  }
}

function readState(file, scope) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    // Bound the read even if the journal grows after stat. Its directory and
    // the sibling temporary path belong to the transaction owner.
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_JOURNAL_BYTES) {
      throw new Error('pandamstyle: invalid source transaction journal');
    }
    const buffer = Buffer.alloc(stat.size + 1);
    let bytes = 0;
    while (bytes < buffer.length) {
      const read = fs.readSync(fd, buffer, bytes, buffer.length - bytes, null);
      if (read === 0) break;
      bytes += read;
    }
    if (bytes !== stat.size) {
      throw new Error('pandamstyle: invalid source transaction journal');
    }
    const record = JSON.parse(buffer.toString('utf8', 0, bytes));
    if (!isState(record, scope)) {
      throw new Error('pandamstyle: invalid source transaction journal');
    }
    return record;
  } finally {
    fs.closeSync(fd);
  }
}

function receipt(record) {
  const { phase, sequence, requestDigest, entries, completed } = record;
  return {
    status: phase,
    sequence,
    requestDigest,
    completed: entries.slice(0, completed).map(({ path }) => path),
    ...(phase === 'conflict' ? { conflictPath: record.conflictPath } : {}),
    ...(phase === 'interrupted'
      ? {
          inFlight: {
            path: entries[completed].path,
            observed: record.observed,
          },
        }
      : {}),
  };
}

/**
 * Private source transaction coordinator. The owner supplies a journal in its
 * private persistent directory and a stable scope digest for that source store.
 * Use a single fixed journal path per store. A process lease covers that slot
 * and releases on owner death.
 *
 * Store callbacks are synchronous and resolve canonical logical paths.
 * readDigest returns the current byte digest or null for a missing source.
 * compareAndSwap returns true after installing the UTF-8 bytes, false on a
 * mismatch without writing, and throws for an indeterminate outcome. Use a CAS
 * provided by the source store or a lock shared by every writer. A separate
 * read and rename has a race with any writer outside that lock.
 *
 * One slot retains one receipt. A sequence can only advance by one after a
 * terminal receipt. A retry of that sequence returns its historical result.
 * The completed prefix records acknowledged writes, regardless of later edits.
 * Recovery only observes the in-flight path and seals the receipt. An observed
 * digest cannot establish who wrote it. Journal replacement covers process
 * interruption on the same filesystem; it does not promise power-loss durability.
 */
export function createSourceJournal({
  file,
  scope,
  readDigest,
  compareAndSwap,
}) {
  if (!isDigest(scope)) {
    throw new Error('pandamstyle: invalid source transaction scope');
  }
  const journal = path.join(
    fs.realpathSync(path.dirname(file)),
    path.basename(file),
  );

  async function withLock(operation) {
    const lease = await acquireProcessOutputLease(`source-journal\0${journal}`);
    try {
      return operation();
    } finally {
      await lease.release();
    }
  }

  function observe(path) {
    const digest = readDigest(path);
    if (digest !== null && !isDigest(digest)) {
      throw new Error(
        'pandamstyle: invalid source digest from transaction store',
      );
    }
    return digest;
  }

  function save(record) {
    writeJsonAtomic(journal, record);
    return record;
  }

  function recover(record) {
    if (record.phase !== 'writing') return record;
    const { path, before, after } = record.entries[record.completed];
    const digest = observe(path);
    let observed = 'different';
    if (digest === before) observed = 'before';
    if (digest === after) observed = 'after';
    if (digest === null) observed = 'missing';
    return save({ ...record, phase: 'interrupted', observed });
  }

  return {
    recover() {
      return withLock(() => {
        const record = readState(journal, scope);
        return record == null ? null : receipt(recover(record));
      });
    },
    async run(request) {
      const { sequence, requestDigest, entries, contents } =
        prepareRequest(request);
      return withLock(() => {
        const previous = readState(journal, scope);
        if (sequence === previous?.sequence) {
          if (
            requestDigest !== previous.requestDigest ||
            JSON.stringify(entries) !== JSON.stringify(previous.entries)
          ) {
            return { status: 'request-mismatch' };
          }
          return receipt(recover(previous));
        }
        if (sequence !== (previous?.sequence ?? 0) + 1) {
          return { status: 'sequence-mismatch' };
        }
        if (previous?.phase === 'writing') {
          return { status: 'recovery-required' };
        }

        const record = {
          version: VERSION,
          scope,
          sequence,
          requestDigest,
          entries,
          completed: 0,
        };
        // Check the whole set before the first write, then require CAS at each
        // write boundary in case an input moved since this preflight.
        const stale = entries.find(
          ({ path, before }) => observe(path) !== before,
        );
        if (stale != null) {
          return receipt(
            save({ ...record, phase: 'conflict', conflictPath: stale.path }),
          );
        }
        for (const { path, before } of entries) {
          save({ ...record, phase: 'writing' });
          const swapped = compareAndSwap(path, before, contents.get(path));
          if (swapped === false) {
            return receipt(
              save({ ...record, phase: 'conflict', conflictPath: path }),
            );
          }
          if (swapped !== true) {
            throw new Error(
              'pandamstyle: invalid CAS result from transaction store',
            );
          }
          record.completed += 1;
        }
        return receipt(save({ ...record, phase: 'applied' }));
      });
    },
  };
}
