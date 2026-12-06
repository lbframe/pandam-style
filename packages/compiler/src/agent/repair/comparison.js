/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { compareDiagnostics } from '../../protocol/diagnostic-contracts.js';

// Associated with the original in-process request. The dispatch snapshot and
// public candidate envelopes never contain this channel or its contents.
export const repairChecks = new WeakMap();

export function repairBaseline(document, targetIndex) {
  const entries = [];
  let target;
  let targetCause = null;
  for (const [
    index,
    { identity, code, rule, cause },
  ] of document.diagnostics.entries()) {
    if (identity == null) continue;
    if (index === targetIndex) {
      target = entries.length;
      if (cause?.confidence === 'established' && cause.class != null)
        targetCause = Object.freeze({
          class: cause.class,
          reason: cause.reason,
        });
    }
    const { id, site, anchor, sourceDigest, scope } = identity;
    entries.push(
      Object.freeze({
        id,
        site,
        anchor,
        sourceDigest,
        scope: Object.freeze({ ...scope }),
        code,
        rule,
      }),
    );
  }
  return Object.freeze({
    origin: Object.freeze({ ...document.revision }),
    entries: Object.freeze(entries),
    target,
    targetCause,
    unidentified: document.diagnostics.length - entries.length,
  });
}

export function compareRepairDiagnostics(baseline, document, fileEvidenceOf) {
  const states = compareDiagnostics(
    baseline,
    document.revision,
    document,
    fileEvidenceOf,
  );
  const target = states[baseline.target];
  const other = {
    resolved: 0,
    unknown: baseline.unidentified,
    persisting: 0,
    superseded: 0,
  };
  const persisting = new Set();
  const superseded = new Set();
  for (const result of states) {
    const { id, site } = baseline.entries[result.index];
    if (result !== target) other[result.state]++;
    if (result.state === 'persisting') persisting.add(id);
    if (result.state === 'superseded') superseded.add(site);
  }

  const entries = [];
  let total = 0;
  for (const { identity, code, cause } of document.diagnostics) {
    if (
      identity != null &&
      (persisting.has(identity.id) || superseded.has(identity.site))
    ) {
      continue;
    }
    total++;
    if (entries.length < 8) {
      entries.push({
        code,
        continuity: identity == null ? 'unknown' : 'unmatched',
        cause: {
          class: cause?.class ?? null,
          confidence: cause?.confidence ?? 'unknown',
          alternatives: cause?.alternatives ?? [],
        },
      });
    }
  }
  const { index: _index, ...targetState } = target;
  return {
    target: targetState,
    other,
    revealedOrIntroduced: { total, entries },
  };
}
