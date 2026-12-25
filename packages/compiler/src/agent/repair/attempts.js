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
// reservations and settlement. At capacity, only a failure recorded for other
// inputs makes room: it cannot match at this revision. A failure for the
// current inputs is never released, so its edit stays refused.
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
      if (attempts.size >= MAX_ATTEMPTS) {
        // Insertion order is age. The oldest failure goes first.
        const released = [...attempts].find(
          ([, item]) => item.failed && item.inputs !== inputs,
        );
        if (released == null) return { reason: 'repair-attempt-limit' };
        attempts.delete(released[0]);
      }
      const attempt = { site, cause, inputs, failed: false };
      attempts.set(key, attempt);
      let settled = false;
      return {
        continuity,
        // Only the first call settles the reservation, so the owner can
        // release on every exit without erasing a recorded failure. A state
        // comes from a completed comparison only. An unknown target counts:
        // the same inputs cannot prove more in a second run.
        finish(state) {
          if (settled) return attempt.failed;
          settled = true;
          attempt.failed = state != null && state !== 'resolved';
          if (!attempt.failed) attempts.delete(key);
          return attempt.failed;
        },
      };
    },
  };
}
