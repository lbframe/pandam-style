/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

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
 * Private retention for one active host owner, compiler session and audience.
 * Bind only from a current Project Service read. The caller supplies a digest
 * covering the inputs to the consumer projection it caches.
 *
 * The cache holds item lists of the current revision only. The history holds
 * the digest rows of earlier lists (`delta.js`), so a later revision can be
 * compared with them. Both have fixed limits. An evicted list, one of another
 * owner and one that never existed are the same absence.
 */
export function createContextStore({
  cacheEntries = 16,
  cacheBytes = 2 * 1024 * 1024,
  historyEntries = 64,
  historyBytes = 1024 * 1024,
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
    bind(owner, { projectId, sessionId, audience, key }) {
      if (owner == null)
        throw new TypeError('Context retention requires an owner.');
      const sameOwner =
        active?.owner === owner &&
        active?.projectId === projectId &&
        active?.sessionId === sessionId &&
        active?.audience === audience;
      if (!sameOwner || key == null) history.clear();
      if (!sameOwner || key !== active.key) {
        cache.clear();
        active = { owner, projectId, sessionId, audience, key };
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
        retain(cursor, held) {
          return current() && history.put(cursor, held);
        },
        held(cursor) {
          return current() ? history.get(cursor, { touch: false }) : undefined;
        },
      };
    },
  };
}
