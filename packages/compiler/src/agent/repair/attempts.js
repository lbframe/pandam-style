/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { digestCandidateData } from '../../project/candidate/identity.js';
import { sameRevisionIdentity } from '../../protocol/identities.js';

const MAX_ATTEMPTS = 32;

// Each ledger belongs to one candidate scope. The owner queue serializes
// reservations and settlement. Keep failed attempts at capacity so eviction
// cannot make an already disproved edit eligible again.
export function createRepairAttempts() {
  const attempts = new Map();
  return {
    begin(baseline, { base, changeHash, compilerDigest }) {
      const { entries, target, targetCause, origin } = baseline;
      const entry = entries[target];
      if (
        targetCause == null ||
        entry == null ||
        entry.anchor !== 'structural' ||
        entry.scope.kind !== 'file' ||
        entry.sourceDigest == null ||
        base.sources[entry.scope.file] !== entry.sourceDigest ||
        !sameRevisionIdentity(origin, base.revision) ||
        entries.some(
          (other, index) => index !== target && other.site === entry.site,
        )
      ) {
        return { continuity: 'unproven' };
      }

      const { site, id } = entry;
      const cause = digestCandidateData([id, targetCause]);
      // Include the complete captured source set: another module can affect
      // the edit through forwarding or module resolution. Revision counters
      // and the proposal digest are intentionally absent.
      const inputs = digestCandidateData([
        base.designSystem,
        base.definitionVersion,
        base.configDigest,
        base.sourcesDigest,
        base.targetsDigest,
        base.targetResolutionDigest,
        base.babelTargetsDigest,
        compilerDigest,
      ]);
      const key = digestCandidateData([site, cause, inputs, changeHash]);
      const previous = attempts.get(key);
      if (previous != null) {
        return {
          reason: previous.failed
            ? 'repair-attempt-repeated'
            : 'repair-attempt-in-progress',
        };
      }
      if (attempts.size >= MAX_ATTEMPTS)
        return { reason: 'repair-attempt-limit' };

      const sameSite = [...attempts.values()].filter(
        (item) => item.site === site,
      );
      const sameCause = sameSite.filter((item) => item.cause === cause);
      const continuity = sameCause.some((item) => item.inputs === inputs)
        ? 'same-cause'
        : sameCause.length > 0
          ? 'inputs-changed'
          : sameSite.length > 0
            ? 'cause-changed'
            : 'first-attempt';
      const attempt = { site, cause, inputs, failed: false };
      attempts.set(key, attempt);
      let settled = false;
      return {
        continuity,
        // Only the first call settles the reservation, so the owner can
        // release on every exit without erasing a recorded failure.
        finish(state) {
          if (settled) return attempt.failed;
          settled = true;
          attempt.failed = state === 'persisting' || state === 'superseded';
          if (!attempt.failed) attempts.delete(key);
          return attempt.failed;
        },
      };
    },
  };
}
