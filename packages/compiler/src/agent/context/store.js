/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto';
import { canonicalJson } from '../../protocol/canonical-json.js';

function boundedRecords(maxEntries, maxBytes) {
  if (
    !Number.isSafeInteger(maxEntries) ||
    maxEntries < 1 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1
  ) {
    throw new RangeError('Context retention limits must be positive integers.');
  }
  const records = new Map();
  let bytes = 0;
  const remove = (key) => {
    const record = records.get(key);
    if (record === undefined) return;
    records.delete(key);
    bytes -= record.bytes;
  };
  return {
    clear() {
      records.clear();
      bytes = 0;
    },
    get(key, { touch = true } = {}) {
      const record = records.get(key);
      if (record === undefined) return undefined;
      if (touch) {
        records.delete(key);
        records.set(key, record);
      }
      return JSON.parse(record.text);
    },
    put(key, value) {
      const text = canonicalJson(value);
      const size = Buffer.byteLength(key) + text.length;
      remove(key);
      if (size > maxBytes) return false;
      for (const oldest of records.keys()) {
        if (records.size < maxEntries && bytes + size <= maxBytes) break;
        remove(oldest);
      }
      records.set(key, { text, bytes: size });
      bytes += size;
      return true;
    },
  };
}

/**
 * Private retention for one active host owner and compiler session. Bind only
 * from a current Project Service read. The caller supplies a digest covering
 * the inputs to the consumer projection it caches.
 */
export function createContextStore({
  cacheEntries = 16,
  cacheBytes = 2 * 1024 * 1024,
  historyEntries = 64,
  historyBytes = 32 * 1024,
} = {}) {
  const cache = boundedRecords(cacheEntries, cacheBytes);
  const history = boundedRecords(historyEntries, historyBytes);
  let active;
  return {
    clear() {
      active = undefined;
      cache.clear();
      history.clear();
    },
    bind(owner, { projectId, sessionId, key }) {
      if (owner == null)
        throw new TypeError('Context retention requires an owner.');
      const sameOwner =
        active?.owner === owner &&
        active?.projectId === projectId &&
        active?.sessionId === sessionId;
      if (!sameOwner || key == null) history.clear();
      if (!sameOwner || key !== active.key) {
        cache.clear();
        active = { owner, projectId, sessionId, key };
      }
      const bound = active;
      const current = () => active === bound && key != null;
      return {
        get(inputDigest) {
          return current() ? cache.get(inputDigest) : undefined;
        },
        put(inputDigest, projection) {
          return current() && cache.put(inputDigest, projection);
        },
        remember(inputDigest, offset) {
          if (!current()) return null;
          const cursor = randomUUID();
          return history.put(cursor, { key, inputDigest, offset })
            ? cursor
            : null;
        },
        resume(cursor, inputDigest) {
          if (!current()) return { state: 'expired' };
          const entry = history.get(cursor, { touch: false });
          if (entry === undefined || entry.inputDigest !== inputDigest)
            return { state: 'expired' };
          if (entry.key !== key) return { state: 'stale' };
          return { state: 'current', offset: entry.offset };
        },
      };
    },
  };
}
