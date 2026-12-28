/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  CandidateInputError,
  digestCandidateData,
} from '../../project/candidate/identity.js';
import { candidateScopeOf } from '../source-authority.js';

// One step of the owner, then the wait for its worker outside of it.
async function ownerStep(hooks, beforeStart, start) {
  const { value } = await hooks.candidateStart(beforeStart, start);
  if (value?.pending == null) return value;
  const outcome = await value.pending;
  return (
    await hooks.candidateFinish((revision) => value.finish(revision, outcome))
  ).value;
}

/**
 * Checks changes as a temporary candidate, for an operation that names its own
 * kind of record in `kind`. `capture` gives the base and the digest of what the
 * agent asked for. `inspect` gets the answer of the worker and a check
 * that `retainCheckedRepair` can promote before the candidate goes away.
 */
export async function checkIsolated(
  { hooks, binding, beforeStart, signal },
  { capture, changes, kind },
  inspect,
) {
  const scope = candidateScopeOf(binding);
  let base;
  let proposalDigest;
  const created = await ownerStep(hooks, beforeStart, (owner) => {
    ({ base, proposalDigest } = capture(owner));
    return owner.manager(scope, true).startCreate(base, changes, scope);
  });
  if (created.reason != null) throw new CandidateInputError(created.reason);
  const { candidateId, changeHash } = created.receipt;
  const check = {
    ...kind,
    proposal: { proposalDigest, changeHash },
    capturedBaseDigest: digestCandidateData(base),
  };
  const operate = (operation, input, ...rest) =>
    ownerStep(hooks, null, (owner) =>
      owner
        .manager(scope, false)
        ?.operate(operation, input, scope, owner.revision, ...rest),
    );
  try {
    const checked = (await operate(
      'check',
      { candidateId, changeHash },
      signal,
      check,
    )) ?? { reason: 'unknown-candidate' };
    return await inspect({ base, candidateId, check, checked });
  } finally {
    // The record that an apply operation takes is a separate one.
    await operate('discard', { candidateId }).catch(() => {});
  }
}
