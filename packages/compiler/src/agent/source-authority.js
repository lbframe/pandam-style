/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { capabilityDenial } from './capabilities.js';

// The private authority of each binding over candidates and sources. It is
// apart from the binding so that the repair code can read it.
const sourceAuthorities = new WeakMap();

export function recordSourceAuthority(binding, authority) {
  sourceAuthorities.set(binding, authority);
}

export function sourceMutationDenial(
  binding,
  session,
  capability,
  otherGrants = [],
) {
  const authority = sourceAuthorities.get(binding);
  if (authority == null || authority.session !== session)
    return 'foreign-binding';
  // Dispatch can still report a bootstrap failure using its binding key.
  // That key confers no authority for a private source mutation.
  if (authority.bootstrapFailed) return 'revoked';
  for (const grant of ['mutate-sources', ...otherGrants]) {
    const denial = capabilityDenial(capability, authority.key, grant);
    if (denial != null) return denial;
  }
  return null;
}

// The owner's candidate table keeps one scope for each binding.
export function candidateScopeOf(binding) {
  return sourceAuthorities.get(binding)?.candidateScope;
}

// For the private apply consumer. Resolve synchronously inside its owner
// step, and observe dependencies afresh while its storage lease is held.
export function checkedRepairSource(session, binding, name = 'repair.apply') {
  const authority = sourceAuthorities.get(binding);
  if (authority == null || authority.session !== session) return null;
  if (name === 'extend.apply')
    return { ...authority.repairSource, ...authority.extensionSource };
  if (name === 'migration.apply')
    return { ...authority.repairSource, ...authority.migrationSource };
  return authority.repairSource;
}

export async function retainCheckedRepair(
  binding,
  candidateId,
  check,
  options,
) {
  const authority = sourceAuthorities.get(binding);
  if (authority == null)
    return { status: 'unavailable', reason: 'foreign-binding' };
  return authority.retainRepair(candidateId, check, options);
}
