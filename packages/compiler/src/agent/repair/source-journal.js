/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as fs from 'node:fs';
import { writeJsonAtomic } from '../../artifacts/publication/transaction.js';
import { isLogicalPath } from '../../project/candidate/base.js';
import {
  CandidateInputError,
  hashCandidateBytes,
} from '../../project/candidate/identity.js';
import { requireSourceWriteAccess } from './source-write-adapter.js';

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
    // Encoding replaces a lone surrogate, and the digest would hide it.
    if (typeof content !== 'string' || !content.isWellFormed()) {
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

// The coordinator has checked the sequence and the digest already. What is left
// is a change set that the journal cannot hold: its limits, or no effect.
function prepareCheckedRequest(request) {
  try {
    return prepareRequest(request);
  } catch {
    throw new CandidateInputError(
      'unsupported-source-edit',
      request.changes.map(({ path }) => path),
    );
  }
}

function isState(record, scope) {
  if (
    record?.version !== VERSION ||
    (Object.hasOwn(record, 'checkedCandidate') &&
      record.checkedCandidate !== true) ||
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
 * Private source transaction coordinator. The host's adapter excludes every
 * declared writer from preflight through the last journal replacement.
 *
 * One slot retains one receipt. A sequence can only advance by one after a
 * terminal receipt. A retry of that sequence returns its historical result.
 * The completed prefix records acknowledged writes, regardless of later edits.
 * Recovery only observes the in-flight path and seals the receipt. An observed
 * digest cannot establish who wrote it. Journal replacement covers process
 * interruption on the same filesystem; it does not promise power-loss durability.
 */
export function createSourceJournal(adapter) {
  const { journal, scope, readDigest, replaceSource, withExclusiveWrite } =
    requireSourceWriteAccess(adapter);

  async function observe(path) {
    const digest = await readDigest(path);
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

  async function recover(record) {
    if (record.phase !== 'writing') return record;
    const { path, before, after } = record.entries[record.completed];
    const digest = await observe(path);
    let observed = 'different';
    if (digest === before) observed = 'before';
    if (digest === after) observed = 'after';
    if (digest === null) observed = 'missing';
    return save({ ...record, phase: 'interrupted', observed });
  }

  function runTransaction(
    { sequence, requestDigest },
    legacy,
    prepare,
    authorize,
  ) {
    if (!isSequence(sequence) || !isDigest(requestDigest)) {
      throw new Error('pandamstyle: invalid source transaction request');
    }
    return withExclusiveWrite(async () => {
      authorize?.();
      const previous = readState(journal, scope);
      if (sequence === previous?.sequence) {
        if (
          requestDigest !== previous.requestDigest ||
          (previous.checkedCandidate === true) !== (prepare != null) ||
          (legacy != null &&
            JSON.stringify(legacy.entries) !== JSON.stringify(previous.entries))
        ) {
          return { status: 'request-mismatch' };
        }
        return receipt(await recover(previous));
      }
      if (sequence !== (previous?.sequence ?? 0) + 1) {
        return { status: 'sequence-mismatch' };
      }
      if (previous?.phase === 'writing') {
        return { status: 'recovery-required' };
      }

      const { entries, contents } =
        legacy ??
        prepareCheckedRequest({
          sequence,
          requestDigest,
          changes: await prepare(observe),
        });
      const record = {
        version: VERSION,
        scope,
        sequence,
        requestDigest,
        entries,
        completed: 0,
        ...(prepare == null ? {} : { checkedCandidate: true }),
      };
      if (legacy != null) {
        // Legacy transactions retain their conflict receipts. Checked
        // candidates run their entire preflight before writing a record.
        for (const { path, before } of entries) {
          if ((await observe(path)) !== before) {
            return receipt(
              save({ ...record, phase: 'conflict', conflictPath: path }),
            );
          }
        }
      }
      authorize?.();
      for (const { path } of entries) {
        save({ ...record, phase: 'writing' });
        if ((await replaceSource(path, contents.get(path))) !== undefined) {
          throw new Error(
            'pandamstyle: invalid replacement result from transaction store',
          );
        }
        record.completed += 1;
      }
      return receipt(save({ ...record, phase: 'applied' }));
    });
  }

  return {
    recover() {
      return withExclusiveWrite(async () => {
        const record = readState(journal, scope);
        return record == null ? null : receipt(await recover(record));
      });
    },
    async run(request) {
      const prepared = prepareRequest(request);
      return runTransaction(prepared, prepared);
    },
    // Both callbacks are private. Preflight sees the same store as the writes,
    // under the same lease. Receipt replay needs authority but no live candidate.
    // Authority is last checked before the first write. A capability revoked
    // after that does not stop the remaining files: stopping there would leave a
    // partial change that no one checked. It refuses every later request.
    async runChecked(request, prepare, authorize) {
      if (typeof prepare !== 'function' || typeof authorize !== 'function') {
        throw new TypeError(
          'pandamstyle: checked transaction requires preflight and authority',
        );
      }
      return runTransaction(request, null, prepare, authorize);
    },
  };
}
