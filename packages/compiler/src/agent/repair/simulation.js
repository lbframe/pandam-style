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
import { retainCheckedRepair } from '../source-authority.js';
import { repairChecks } from './comparison.js';
import { prepareRepairEdits } from './edits.js';

const preparedProposals = new WeakMap();

function refused(reason, steps, outcome = 'invalid-input') {
  return {
    status: 'refused',
    outcome,
    reason,
    next: [steps].flat().map((step) => ({ step })),
  };
}

/**
 * Private adapter for a base captured by the Project Service and source/site,
 * role and choice evidence supplied by a trusted compiler caller. Registered
 * agent requests cannot supply any of that evidence directly.
 */
export function prepareRepairProposal(base, input, baseline = null) {
  const prepared = prepareRepairEdits(base, input);
  if (prepared.status === 'refused') return prepared;

  // Both withheld identities cover private declarations, and an unkeyed digest
  // over them would confirm a guess. The revision binds the proposal to them.
  const {
    status,
    regions,
    definitionVersion: _definitionVersion,
    designSystem: { systemId },
    ...edits
  } = prepared;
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
    designSystem: Object.freeze({ systemId }),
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

const reasonSteps = {
  'session-closed': 'bind-open-session',
  revoked: 'bind-open-session',
  'candidate-incomplete': 'inspect-source',
  // Every choice can have been tried, so the source is the other way out.
  'repair-attempt-repeated': ['choose-candidate', 'edit-source'],
  'repair-attempt-in-progress': 'wait-for-attempt',
  'repair-attempt-limit': 'inspect-diagnostic',
  'definition-source': 'request-extension',
};
const outcomeSteps = {
  'stale-revision': 'refresh-diagnostics',
  'denied-access': 'request-simulate-grant',
};

// The simulated candidate is discarded, so a rejected repair can only lead to
// another choice or, if it had none, back to its diagnostic.
function stepAfterRejection({ decision }) {
  return decision === 'caller' ? 'choose-candidate' : 'inspect-diagnostic';
}

function candidateRefusal(response, proposal, targetState) {
  const { outcome, failure, result } = response;
  const { reason } = failure;
  const step =
    reason === 'candidate-invalid'
      ? targetState === 'unknown'
        ? // Another error of the same file hides the result of this edit. No
          // other choice can show it: the caller edits both in its source.
          'edit-source'
        : stepAfterRejection(proposal)
      : (reasonSteps[reason] ??
        outcomeSteps[outcome] ??
        'inspect-candidate-failure');
  return {
    ...refused(reason, step, outcome),
    proposalDigest: proposal.proposalDigest,
    simulation: result,
  };
}

// A disposed binding or closed session has already dropped its candidates.
const releasedReasons = ['unknown-candidate', 'session-closed', 'revoked'];

async function release(dispatch, candidateId) {
  try {
    const { outcome, failure } = await dispatch('discard', { candidateId });
    return outcome === 'success' || releasedReasons.includes(failure?.reason);
  } catch {
    return false;
  }
}

async function checkCandidate(
  binding,
  proposal,
  { candidateId, base, changeHash },
  { capability, signal },
) {
  const { proposalDigest } = proposal;
  const { baseline, capturedBaseDigest } = preparedProposals.get(proposal);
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
        state === 'unknown'
          ? 'refresh-diagnostics'
          : stepAfterRejection(proposal),
        'constraint-violation',
      ),
      proposalDigest,
      effects,
      ...attempt,
      simulation: checked.result,
    };
  }
  // Another file can keep the revision refused. This target is still resolved.
  if (
    checked.outcome !== 'success' &&
    !(state === 'resolved' && checked.failure.reason === 'candidate-invalid')
  )
    return {
      ...candidateRefusal(checked, proposal, state),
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
  if (created.outcome !== 'success') return candidateRefusal(created, proposal);

  const { receipt } = created.result;
  const { candidateId } = receipt;
  let result;
  let released;
  try {
    result = await checkCandidate(binding, proposal, receipt, {
      capability,
      signal,
    });
  } finally {
    // A failed release never replaces the result or the exception that ended
    // the simulation. The owner expires the candidate if nobody discards it.
    released = await release(dispatch, candidateId);
  }
  return released ? result : { ...result, unreleasedCandidate: candidateId };
}
