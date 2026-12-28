/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { CandidateInputError } from '../../project/candidate/identity.js';
import { createCandidateReadSet } from '../../project/candidate/read-set.js';
import { recordInfo } from '../../protocol/canonical-json.js';
import {
  MAX_PROPOSALS,
  proposalsOf,
  unsupportedRepair,
} from './diagnostic-proposals.js';
import { simulateRepairProposal } from './simulation.js';

// Content only: no revision, session, counter or private byte. An edit that
// failed keeps its identifier for as long as its cause and its source do.
function alternativeIdOf(target, kind, value, changeHash) {
  return recordInfo([1, target.id, kind, 'direct', value, changeHash]).sha256;
}

function sourceReader(base) {
  let reads;
  // The set checks the bytes against the owner's digest of the decoded text,
  // so a file that is not UTF-8 has diverged too.
  return (file) => {
    reads ??= createCandidateReadSet(base, fs);
    return reads.readSource(file);
  };
}

const steps = (record, fallback) =>
  record.next?.length > 0
    ? record.next.map(({ step }) => ({ step }))
    : [{ step: fallback }];

function plan({ document, base, sites }, index, readSource, scope) {
  const record = document.diagnostics[index];
  const site = sites.get(index);
  const { cause, identity } = record;
  const entry = {
    diagnostic: index,
    code: record.code,
    rule: record.rule,
    target: identity == null ? null : { id: identity.id, site: identity.site },
    cause: {
      class: cause?.class ?? null,
      confidence: cause?.confidence ?? 'unknown',
      reason: cause?.reason ?? null,
      alternatives: cause?.alternatives ?? [],
    },
  };
  const refuse = (status, reason, next) => ({
    entry: { ...entry, status, reason, next },
    proposals: [],
  });
  const unsupported = unsupportedRepair(record, site);
  if (unsupported != null)
    return refuse(
      unsupported.status,
      unsupported.reason,
      unsupported.status === 'consequence'
        ? [{ step: 'fix-cause-first' }]
        : steps(
            record,
            record.role === 'design-system'
              ? 'request-extension'
              : 'inspect-source',
          ),
    );
  if (scope != null && !scope.includes(record.source.file))
    return refuse('unsupported', 'out-of-scope', [{ step: 'widen-scope' }]);
  let offers;
  try {
    offers = proposalsOf({ document, base, index, site, readSource });
  } catch (error) {
    if (!(error instanceof CandidateInputError)) throw error;
    return refuse(
      'unsupported',
      error.reason === 'base-diverged' ? 'source-changed' : error.reason,
      [
        {
          step:
            error.reason === 'base-diverged'
              ? 'refresh-diagnostics'
              : 'inspect-source',
        },
      ],
    );
  }
  if (offers.status === 'refused')
    return refuse('unsupported', offers.reason, offers.next);

  const [{ proposal: first }] = offers.proposals;
  const [{ path, expectedSha256 }] = first.changes;
  const { choiceKind: kind } = offers;
  const proposals = offers.proposals.map(({ value, proposal }) => ({
    alternativeId: alternativeIdOf(
      entry.target,
      kind,
      value,
      proposal.changeHash,
    ),
    choice: { kind, value },
    edits: proposal.changes[0].edits.map(({ start, end, text }) => ({
      start,
      end,
      text,
    })),
    changeHash: proposal.changeHash,
    proposal,
  }));
  return {
    entry: {
      ...entry,
      status: 'proposed',
      reason: null,
      source: { path, sha256: expectedSha256 },
      regions: first.regions.map(({ start, end, regionDigest }) => ({
        start,
        end,
        sha256: regionDigest,
      })),
      // Several values, or a single one, are admitted. Neither tells which one
      // the author meant.
      decision: first.decision,
      equivalence: 'none',
      prerequisites: [...first.prerequisites],
      rationale: { operations: [...first.rationale.operations] },
      effects: { ...first.effects },
      verification: 'not-simulated',
      alternatives: {
        total: offers.total,
        truncated: offers.truncated,
        entries: proposals.map(({ proposal: _proposal, ...shown }) => shown),
      },
      next: [
        { step: 'choose-candidate' },
        { step: 'simulate' },
        { step: 'edit-source' },
      ],
    },
    proposals,
  };
}

// An entry keeps its totals when its list has to be cut.
function fitEntry(entry, maxBytes) {
  if (entry.status !== 'proposed') return entry;
  const { alternatives } = entry;
  for (let count = alternatives.entries.length; count > 0; count--) {
    const fitted = {
      ...entry,
      alternatives: {
        ...alternatives,
        truncated:
          alternatives.truncated || count < alternatives.entries.length,
        entries: alternatives.entries.slice(0, count),
      },
    };
    if (recordInfo(fitted).bytes <= maxBytes) return fitted;
  }
  const { diagnostic, code, rule, target, cause } = entry;
  return {
    diagnostic,
    code,
    rule,
    target,
    cause,
    status: 'unsupported',
    reason: 'proposal-too-large',
    next: [{ step: 'edit-source' }],
  };
}

/**
 * The compiler side of `repair.propose` and `repair.simulate` for one binding.
 * Proposing reads the current revision and nothing else: it consults neither
 * the attempt ledger nor a candidate, so equal requests have equal answers.
 */
export function createRepairOperations(hooks, bindingOf) {
  const inputs = (rev, beforeStart) =>
    hooks.repairInputs(rev, { candidateLimit: MAX_PROPOSALS }, beforeStart);

  return Object.freeze({
    async propose({ rev, diagnostics, scope }, { beforeStart, maxEntryBytes }) {
      const { identities, value } = await inputs(rev, beforeStart);
      const indexes = [...new Set(diagnostics)];
      if (indexes.some((index) => index >= value.document.diagnostics.length))
        return { identities, rejected: 'index-out-of-range' };
      const readSource = sourceReader(value.base);
      const entries = [];
      for (const index of indexes) {
        const { entry } = plan(value, index, readSource, scope);
        entries.push(fitEntry(entry, maxEntryBytes));
        // Parsing is synchronous. Let the owner serve others in between.
        await new Promise(setImmediate);
      }
      return { identities, entries };
    },

    async simulate(
      { rev, selection, changeHash, scope },
      { beforeStart, capability, signal },
    ) {
      const { identities, value } = await inputs(rev, beforeStart);
      const { diagnostic: index, alternativeId } = selection;
      const reject = (outcome, reason, next) => ({
        identities,
        result: { status: 'refused', outcome, reason, next },
        target: null,
      });
      if (index >= value.document.diagnostics.length)
        return reject('invalid-input', 'index-out-of-range', [
          { step: 'refresh-diagnostics' },
        ]);
      const { entry, proposals } = plan(
        value,
        index,
        sourceReader(value.base),
        scope,
      );
      // Every other covered file gives this answer from the base capture.
      if (entry.reason === 'source-changed')
        return reject('stale-revision', 'base-diverged', entry.next);
      if (entry.status !== 'proposed')
        return entry.reason === 'out-of-scope'
          ? reject('constraint-violation', entry.reason, entry.next)
          : reject('invalid-input', 'unknown-alternative', entry.next);
      const selected = proposals.find(
        (proposal) => proposal.alternativeId === alternativeId,
      );
      if (selected == null)
        return reject('invalid-input', 'unknown-alternative', [
          { step: 'propose-again' },
        ]);
      if (selected.changeHash !== changeHash)
        return reject('invalid-input', 'change-mismatch', [
          { step: 'propose-again' },
        ]);
      const { proposal } = selected;
      const result = await simulateRepairProposal(
        bindingOf(),
        proposal,
        proposal.proposalDigest,
        { capability, signal },
      );
      // The owner can have moved or closed while the worker ran.
      const current = await hooks.candidateFinish(() => null);
      return {
        identities: current.identities,
        result,
        target: entry.target,
      };
    },
  });
}
