/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  digestCandidateData,
  hashCandidateBytes,
} from '../../project/candidate/identity.js';
import { AGENT_PROTOCOL_VERSION } from '../../protocol/envelope.js';
import { sameRevisionIdentity } from '../../protocol/identities.js';
import { prepareRepairEdits } from './edits.js';

const preparedProposals = new WeakSet();

function refused(reason, step, outcome = 'invalid-input') {
  return { status: 'refused', outcome, reason, next: [{ step }] };
}

/**
 * Private adapter for a base captured by the Project Service and source/site,
 * role and choice evidence supplied by a trusted compiler caller. Registered
 * agent requests cannot supply any of that evidence directly.
 */
export function prepareRepairProposal(base, input) {
  const prepared = prepareRepairEdits(base, input);
  if (prepared.status === 'refused') return prepared;

  const { status, regions, ...edits } = prepared;
  const proposal = {
    schemaVersion: 1,
    ...edits,
    regions: Object.freeze(
      regions.map((region) =>
        Object.freeze({
          ...region,
          regionDigest: hashCandidateBytes(
            input.source.slice(region.start, region.end),
          ),
        }),
      ),
    ),
    prerequisites: Object.freeze(['grant:simulate', 'source:unchanged']),
    rationale: Object.freeze({
      operations: Object.freeze(
        [...new Set(input.requests.map(({ kind }) => kind))].sort(),
      ),
    }),
    effects: Object.freeze({ visualIntent: 'unverified' }),
  };
  const proposalDigest = digestCandidateData(proposal);
  const record = Object.freeze({ status, ...proposal, proposalDigest });
  preparedProposals.add(record);
  return record;
}

function candidateRefusal(response, proposalDigest) {
  const { outcome, failure, result } = response;
  const step =
    {
      'stale-revision': 'refresh-diagnostics',
      'denied-access': 'request-simulate-grant',
      'constraint-violation': 'inspect-candidate-result',
    }[outcome] ?? 'inspect-candidate-failure';
  return {
    ...refused(failure.reason, step, outcome),
    proposalDigest,
    simulation: result,
  };
}

/**
 * Use the binding's existing simulate grant and owner lifecycle. A candidate
 * is temporary here, so discard it even if the check is refused or cancelled.
 */
export async function simulateRepairProposal(
  binding,
  proposal,
  proposalDigest,
  { capability, signal } = {},
) {
  if (!preparedProposals.has(proposal))
    return refused('unknown-proposal', 'prepare-proposal');
  if (proposal.proposalDigest !== proposalDigest)
    return refused('proposal-mismatch', 'prepare-proposal');

  const dispatch = (action, input, operationSignal) =>
    binding.dispatch(
      {
        protocolVersion: AGENT_PROTOCOL_VERSION,
        operation: `candidate.${action}`,
        input,
      },
      { capability, signal: operationSignal },
    );
  const created = await dispatch(
    'create',
    { rev: proposal.revision, changes: proposal.changes },
    signal,
  );
  if (created.outcome !== 'success')
    return candidateRefusal(created, proposalDigest);

  const { candidateId, base, changeHash } = created.result.receipt;
  try {
    // Receipts withhold the registry digest. The session-bound revision already
    // identifies the design system whose digest the proposal holds.
    if (
      !sameRevisionIdentity(base.revision, proposal.revision) ||
      base.designSystem.systemId !== proposal.designSystem.systemId ||
      changeHash !== proposal.changeHash
    ) {
      return refused('candidate-mismatch', 'refresh-diagnostics');
    }

    const checked = await dispatch(
      'check',
      { candidateId, changeHash },
      signal,
    );
    if (checked.outcome !== 'success')
      return candidateRefusal(checked, proposalDigest);
    return {
      status: 'simulated',
      proposalDigest,
      decision: proposal.decision,
      effects: proposal.effects,
      simulation: checked.result,
    };
  } finally {
    try {
      await dispatch('discard', { candidateId });
    } catch {
      // The owner expires a retained candidate. A failed release must not
      // replace the result or the exception that ended the simulation.
    }
  }
}
