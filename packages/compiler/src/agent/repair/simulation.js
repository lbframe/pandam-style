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
import { retainCheckedRepair } from '../binding.js';
import { repairChecks } from './comparison.js';
import { prepareRepairEdits } from './edits.js';

const preparedProposals = new WeakMap();

function refused(reason, step, outcome = 'invalid-input') {
  return { status: 'refused', outcome, reason, next: [{ step }] };
}

/**
 * Private adapter for a base captured by the Project Service and source/site,
 * role and choice evidence supplied by a trusted compiler caller. Registered
 * agent requests cannot supply any of that evidence directly.
 */
export function prepareRepairProposal(base, input, baseline = null) {
  const prepared = prepareRepairEdits(base, input);
  if (prepared.status === 'refused') return prepared;

  const { status, regions, ...edits } = prepared;
  const target = baseline?.entries[baseline.target];
  if (
    baseline != null &&
    (target == null ||
      !sameRevisionIdentity(baseline.origin, base.revision) ||
      target.scope.file !== input.file ||
      target.sourceDigest !== hashCandidateBytes(input.source))
  ) {
    return refused('baseline-mismatch', 'refresh-diagnostics');
  }
  const proposal = {
    schemaVersion: 1,
    ...edits,
    ...(target == null
      ? {}
      : { target: Object.freeze({ id: target.id, site: target.site }) }),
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
  preparedProposals.set(record, {
    baseline,
    capturedBaseDigest: digestCandidateData(base),
  });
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
  const attemptStep = {
    'repair-attempt-repeated': 'choose-candidate',
    'repair-attempt-in-progress': 'wait-for-attempt',
    'repair-attempt-limit': 'inspect-diagnostic',
  }[failure.reason];
  return {
    ...refused(failure.reason, attemptStep ?? step, outcome),
    proposalDigest,
    simulation: result,
  };
}

/**
 * The simulation is always temporary. Any accepted handoff is a separate
 * private record and has no access to the source journal or publisher.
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
  const { baseline, capturedBaseDigest } = preparedProposals.get(proposal);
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

    const request = {
      protocolVersion: AGENT_PROTOCOL_VERSION,
      operation: 'candidate.check',
      input: { candidateId, changeHash },
    };
    const check = {
      baseline,
      proposal,
      capturedBaseDigest,
      comparison: null,
      attempt: null,
    };
    if (baseline != null) repairChecks.set(request, check);
    const checked = await binding.dispatch(request, { capability, signal });
    const canCompare =
      baseline != null &&
      (checked.outcome === 'success' ||
        (checked.outcome === 'constraint-violation' && checked.result != null));
    const attempt = check.attempt == null ? {} : { attempt: check.attempt };
    const effects = canCompare
      ? {
          ...proposal.effects,
          simulated: {
            ...check.comparison,
            target: {
              ...proposal.target,
              ...(check.comparison?.target ?? {
                state: 'unknown',
                evidence: 'evidence-unavailable',
              }),
            },
          },
        }
      : proposal.effects;
    const state = effects.simulated?.target.state;
    if (
      state === 'persisting' ||
      state === 'superseded' ||
      (state === 'unknown' && checked.outcome === 'success')
    ) {
      return {
        ...refused(
          'target-not-resolved',
          'inspect-candidate-result',
          'constraint-violation',
        ),
        proposalDigest,
        effects,
        ...attempt,
        simulation: checked.result,
      };
    }
    if (checked.outcome !== 'success')
      return {
        ...candidateRefusal(checked, proposalDigest),
        ...(canCompare ? { effects } : {}),
        ...attempt,
      };
    return {
      status: 'simulated',
      proposalDigest,
      decision: proposal.decision,
      effects,
      ...attempt,
      simulation: checked.result,
      promotion:
        baseline == null
          ? { status: 'ineligible', reason: 'diagnostic-evidence-required' }
          : await retainCheckedRepair(binding, candidateId, check, {
              capability,
              signal,
            }),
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
