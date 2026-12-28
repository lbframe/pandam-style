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
import { MAX_SOURCE_FILES } from '../schemas.js';
import {
  requireSourceWriteAccess,
  SourceStoreError,
} from './source-write-adapter.js';

const VERSION = 1;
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
    entries.length <= MAX_SOURCE_FILES &&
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
    changes.length > MAX_SOURCE_FILES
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

// A record of the public operation names the session and the binding that asked,
// because its request digest must stay the same after the owner restarts.
function isOrigin(origin) {
  return (
    typeof origin?.sessionId === 'string' &&
    typeof origin.bindingId === 'string'
  );
}

function isOutcome(outcome) {
  const { revision, ok, publication, generationId } = outcome ?? {};
  return (
    (revision === null ||
      (typeof revision?.projectId === 'string' &&
        typeof revision.sessionId === 'string' &&
        isSequence(revision.revisionId))) &&
    (ok === null || typeof ok === 'boolean') &&
    ['published', 'not-published', 'not-observed'].includes(publication) &&
    (generationId === null || isSequence(generationId))
  );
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
  if (record.origin !== undefined && !isOrigin(record.origin)) return false;
  if (record.outcome !== undefined && !isOutcome(record.outcome)) return false;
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
  // The parser quotes the text it rejects, so its error stays here.
  const invalid = () => new SourceStoreError('journal-invalid');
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
    if (!stat.isFile() || stat.size > MAX_JOURNAL_BYTES) throw invalid();
    const buffer = Buffer.alloc(stat.size + 1);
    let bytes = 0;
    while (bytes < buffer.length) {
      const read = fs.readSync(fd, buffer, bytes, buffer.length - bytes, null);
      if (read === 0) break;
      bytes += read;
    }
    if (bytes !== stat.size) throw invalid();
    let record;
    try {
      record = JSON.parse(buffer.toString('utf8', 0, bytes));
    } catch {
      throw invalid();
    }
    if (!isState(record, scope)) throw invalid();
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
    ...(record.origin === undefined
      ? {}
      : { paths: entries.map(({ path }) => path) }),
    ...(record.outcome === undefined ? {} : { outcome: record.outcome }),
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
  const {
    journal,
    scope,
    readDigest,
    identifySource,
    replaceSource,
    restoreSource,
    withExclusiveWrite,
  } = requireSourceWriteAccess(adapter);

  async function observe(path) {
    const digest = await readDigest(path);
    if (digest !== null && !isDigest(digest)) {
      throw new Error(
        'pandamstyle: invalid source digest from transaction store',
      );
    }
    return digest;
  }

  // Two names of one file would each get an edit, and the first one is lost.
  async function requireDistinctFiles(entries) {
    const names = new Map();
    for (const { path } of entries) {
      const file = await identifySource(path);
      if (typeof file !== 'string' || names.has(file)) {
        throw new CandidateInputError('unsupported-source-edit', [
          ...(names.has(file) ? [names.get(file)] : []),
          path,
        ]);
      }
      names.set(file, path);
    }
  }

  function save(record) {
    writeJsonAtomic(journal, record);
    return record;
  }

  async function recover(record) {
    if (record.phase !== 'writing') return record;
    const { path, before, after } = record.entries[record.completed];
    await restoreSource(path, before, after);
    const digest = await observe(path);
    let observed = 'different';
    if (digest === before) observed = 'before';
    if (digest === after) observed = 'after';
    if (digest === null) observed = 'missing';
    return save({ ...record, phase: 'interrupted', observed });
  }

  function runTransaction(
    { sequence: requested, requestDigest, origin },
    legacy,
    prepare,
    authorize,
  ) {
    // Without a sequence, the request digest alone tells a repeated request.
    if (
      !isDigest(requestDigest) ||
      (origin === undefined ? !isSequence(requested) : !isOrigin(origin))
    ) {
      throw new Error('pandamstyle: invalid source transaction request');
    }
    return withExclusiveWrite(async () => {
      authorize?.();
      let previous = readState(journal, scope);
      if (origin !== undefined && previous?.phase === 'writing') {
        previous = await recover(previous);
        if (requestDigest !== previous.requestDigest)
          return { status: 'recovery-required', previous: receipt(previous) };
      }
      // Another binding of the session that wrote it gets no receipt. It has no
      // candidate either, so its request goes on to be refused.
      const repeated =
        requestDigest === previous?.requestDigest &&
        (previous.origin?.sessionId !== origin?.sessionId ||
          previous.origin?.bindingId === origin?.bindingId);
      const sequence =
        requested ??
        (previous == null ? 1 : previous.sequence + (repeated ? 0 : 1));
      if (sequence === previous?.sequence) {
        if (
          requestDigest !== previous.requestDigest ||
          (previous.checkedCandidate === true) !== (prepare != null) ||
          (legacy != null &&
            JSON.stringify(legacy.entries) !== JSON.stringify(previous.entries))
        ) {
          return { status: 'request-mismatch' };
        }
        return {
          ...receipt(await recover(previous)),
          ...(origin === undefined ? {} : { replayed: true }),
        };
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
        ...(origin === undefined ? {} : { origin }),
      };
      await requireDistinctFiles(entries);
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
      try {
        for (const { path, before } of entries) {
          // Another program may not take the lease. Look again just before each
          // write, and let the store refuse what changed after this look.
          let conflict = (await observe(path)) !== before;
          if (!conflict) {
            save({ ...record, phase: 'writing' });
            const result = await replaceSource(
              path,
              contents.get(path),
              before,
            );
            if (result !== undefined && result !== 'conflict') {
              throw new Error(
                'pandamstyle: invalid replacement result from transaction store',
              );
            }
            conflict = result === 'conflict';
          }
          if (conflict) {
            return receipt(
              save({ ...record, phase: 'conflict', conflictPath: path }),
            );
          }
          record.completed += 1;
        }
        return receipt(save({ ...record, phase: 'applied' }));
      } catch (error) {
        // The journal may hold an intent now, so the caller asks it for the state.
        error.began = true;
        throw error;
      }
    });
  }

  return {
    recover() {
      return withExclusiveWrite(async () => {
        const record = readState(journal, scope);
        return record == null ? null : receipt(await recover(record));
      });
    },
    // Adds what the owner did with the written sources, once. A retry gets it.
    settle({ requestDigest }, outcome) {
      return withExclusiveWrite(async () => {
        const record = readState(journal, scope);
        if (
          record?.requestDigest !== requestDigest ||
          record.outcome !== undefined ||
          !isOutcome(outcome)
        )
          return null;
        return receipt(save({ ...record, outcome }));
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
