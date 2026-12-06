/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  AgentCodes,
  AgentError,
  classifyError,
} from '../../protocol/envelope.js';
import { Codes } from '../../protocol/diagnostics.js';
import {
  continuation,
  envelopePage,
  pack,
  packChunk,
  pageWindow,
} from './pages.js';

const outcomes = [
  [
    'invalid-input',
    AgentCodes.INVALID_REQUEST,
    [
      'unknown-candidate',
      'change-mismatch',
      'already-checked',
      'invalid-changes',
      'invalid-change-path',
      'invalid-edits',
      'no-result',
      'artifact-bytes-unavailable',
      'invalid-artifact-selector',
      'index-out-of-range',
    ],
  ],
  ['cancelled', AgentCodes.CANCELLED, ['before-start', 'cancelled']],
  ['stale-revision', Codes.SESSION_CLOSED, ['session-closed']],
  [
    'stale-revision',
    Codes.STALE_REVISION,
    ['base-revision-advanced', 'base-diverged'],
  ],
  [
    'limit-exceeded',
    AgentCodes.LIMIT_EXCEEDED,
    [
      'candidate-capacity',
      'check-concurrency',
      'time-limit',
      'memory-limit',
      'snapshot-limit',
      'result-limit',
      'repair-attempt-in-progress',
      'repair-attempt-limit',
    ],
  ],
  [
    'constraint-violation',
    AgentCodes.CANDIDATE_REJECTED,
    ['candidate-incomplete', 'candidate-invalid', 'repair-attempt-repeated'],
  ],
  [
    'unsupported-capability',
    AgentCodes.OPERATION_UNSUPPORTED,
    [
      'loader-hooks-unavailable',
      'config-not-serializable',
      'definition-not-serializable',
      'unsupported-source-path',
    ],
  ],
];

function classify(reason) {
  const [outcome, code] = outcomes.find(([, , reasons]) =>
    reasons.includes(reason),
  ) ?? ['internal-error', AgentCodes.INTERNAL];
  return classifyError(
    new AgentError({
      outcome,
      code,
      reason,
      stage: 'execution',
    }),
  );
}

function summary(value) {
  const { receipt, payload, reason } = value;
  return {
    receipt,
    failure: reason ?? null,
    verdict: payload?.verdict ?? null,
    counts: {
      diagnostics: payload?.diagnostics.length ?? 0,
      modules: payload?.modules.length ?? 0,
      artifacts: payload?.artifacts.length ?? 0,
      unconsumedChanges: payload?.unconsumedChanges.length ?? 0,
      undeclared: payload?.incomplete.undeclared.length ?? 0,
      outsideRoot: payload?.incomplete.outsideRoot ?? 0,
    },
  };
}

function readPage(ctx, value, identities) {
  const { part, artifact, page } = ctx.input;
  const result = summary(value);
  if (artifact != null) {
    if (part !== 'artifact' || page != null)
      return { classified: classify('invalid-artifact-selector'), identities };
    if (value.payload == null)
      return { classified: classify('no-result'), identities };
    const metadata = value.payload.artifacts[artifact.index];
    if (metadata == null)
      return { classified: classify('index-out-of-range'), identities };
    const contents = value.artifactContents?.[artifact.index];
    if (contents == null)
      return { classified: classify('artifact-bytes-unavailable'), identities };
    const chunk = packChunk(ctx, contents, artifact.page);
    return {
      identities,
      result: {
        ...result,
        artifactChunk: {
          ...chunk,
          encoding: 'base64',
          encodedBytes: contents.length,
          bytes: metadata.bytes,
          sha256: metadata.sha256,
        },
      },
      references:
        chunk.nextOffset == null
          ? []
          : [
              {
                operation: 'candidate.read',
                view: ctx.view,
                input: {
                  ...ctx.input,
                  artifact: {
                    ...artifact,
                    page: { ...artifact.page, offset: chunk.nextOffset },
                  },
                },
              },
            ],
    };
  }
  if (part === 'summary') return { result, identities };
  if (value.payload == null)
    return { classified: classify('no-result'), identities };
  const { payload } = value;
  const records = {
    diagnostics: payload.diagnostics,
    modules: payload.modules,
    artifact: payload.artifacts,
    unconsumedChanges: payload.unconsumedChanges.map((path) => ({ path })),
    undeclared: payload.incomplete.undeclared.map((path) => ({ path })),
  }[part];
  const { offset, limit } = pageWindow(ctx);
  if (offset > records.length)
    return { classified: classify('index-out-of-range'), identities };
  const packed = pack(ctx, {
    records: records.slice(offset, offset + limit),
    offset,
    total: records.length,
    addressOf: (index) => ({ kind: 'candidate-record', part, index }),
  });
  return {
    identities,
    result: { ...result, records: packed.records },
    page: envelopePage(offset, limit, packed, records.length),
    withheld: packed.withheld,
    references: packed.truncated
      ? [continuation(ctx, 'candidate.read', packed.nextOffset, limit)]
      : [],
  };
}

export function candidateOperation(operation) {
  return async (ctx) => {
    const { hooks, input, beforeStart, signal, repairCheck } = ctx;
    const scope = ctx.binding.candidateScope;
    let response = await hooks.candidateStart(beforeStart, (owner) => {
      try {
        if (scope.revoked()) return { reason: 'session-closed' };
        const base = operation === 'create' ? owner.capture(input.rev) : null;
        const manager = owner.manager(scope.createManager);
        return operation === 'create'
          ? manager.startCreate(base, input.changes, scope)
          : manager.operate(
              operation,
              input,
              scope,
              owner.revision,
              signal,
              repairCheck?.baseline,
            );
      } catch (error) {
        const reason = scope.reasonOf(error);
        if (reason == null) throw error;
        return { reason };
      }
    });
    if (response.value.pending != null) {
      const { pending, finish } = response.value;
      const outcome = await pending;
      response = await hooks.candidateFinish((revision) =>
        finish(revision, outcome),
      );
    }
    const { value, identities } = response;
    if (repairCheck != null) {
      repairCheck.comparison = value.repairComparison ?? null;
      repairCheck.attempt = value.repairAttempt ?? null;
    }
    if (operation === 'read' && value.receipt != null)
      return readPage(ctx, value, identities);
    const classified =
      value.reason == null ? undefined : classify(value.reason);
    return {
      identities,
      classified,
      ...(operation === 'check' && value.receipt != null
        ? { result: summary(value) }
        : value.reason == null
          ? { result: value }
          : {}),
    };
  };
}
