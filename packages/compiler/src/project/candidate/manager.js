/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { fileURLToPath } from 'node:url';
import { sameRevisionIdentity } from '../../protocol/identities.js';
import { createRepairAttempts } from '../../agent/repair/attempts.js';
import {
  canonicalSize,
  plainJson,
} from '../../design-system/semantics/snapshot.js';
import {
  captureTargetDataPackages,
  verifyTargetProjection,
} from '../../targets/resolve.js';
import { prepareCandidateChanges } from './base.js';
import { COMPILER_GRAPH_NODE } from './compiler-graph.js';
import {
  CandidateInputError,
  decodeCandidateData,
  digestCandidateData,
} from './identity.js';

const worker = fileURLToPath(
  new URL('./candidate-compiler-load-worker.mjs', import.meta.url),
);
const entry = fileURLToPath(
  new URL('./candidate-target-data-entry.mjs', import.meta.url),
);
const MiB = 1024 * 1024;
export const candidateLimits = Object.freeze({
  capacity: 4,
  concurrency: 1,
  timeoutMs: 30_000,
  heapMb: 512,
  snapshotBytes: 16 * MiB,
  resultBytes: 8 * MiB,
  idleMs: 600_000,
});
const ceilings = {
  capacity: 16,
  concurrency: 4,
  timeoutMs: 300_000,
  heapMb: 2048,
  snapshotBytes: 64 * MiB,
  resultBytes: 32 * MiB,
  idleMs: 3_600_000,
};

export function normalizeCandidateLimits(options = {}) {
  const limits = { ...candidateLimits, ...options };
  for (const [name, value] of Object.entries(limits)) {
    if (
      !Object.hasOwn(ceilings, name) ||
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > ceilings[name]
    )
      throw new TypeError(`Invalid host candidate limit: ${name}`);
  }
  return Object.freeze(limits);
}

const reject = (reason) => {
  throw new CandidateInputError(reason);
};
const failed = (reason) => ({ reason });

// All record transitions run in an owner queue step. Waiting for a worker's
// exit is the caller's responsibility and never holds the owner queue.
export function createCandidateManager(jobs, limits) {
  const table = new Map();
  const reservations = new Set();
  const repairAttempts = new WeakMap();
  let graph;
  let packages;
  let declaration;
  let closed = false;

  function remove(record) {
    clearTimeout(record.idle);
    table.delete(record.id);
  }

  function transition(record, state) {
    clearTimeout(record.idle);
    record.state = state;
    if (state !== 'checking') {
      record.idle = setTimeout(() => remove(record), limits.idleMs);
      record.idle.unref();
    }
  }

  function receipt(record) {
    return {
      candidateId: record.id,
      state: record.state,
      base: {
        revision: record.base.revision,
        designSystem: record.base.designSystem,
        baseDigest: record.baseDigest,
      },
      changeHash: record.changeHash,
      inputDigest: record.inputDigest,
      compilerDigest: record.compilerDigest,
      evidenceDigest: record.evidenceDigest ?? null,
      payloadDigest: record.payloadDigest ?? null,
    };
  }

  function result(record, reason = record.failure) {
    return {
      receipt: receipt(record),
      payload: record.payload ?? null,
      artifactContents: record.artifactContents ?? null,
      ...(reason == null ? {} : { reason }),
    };
  }

  function setStale(record) {
    record.failure = 'base-revision-advanced';
    if (record.run != null) {
      record.run.stop = 'base-revision-advanced';
      record.run.job.cancel();
    } else {
      transition(record, 'stale');
    }
  }

  function observe(record, current) {
    if (
      (record.state === 'created' ||
        record.state === 'checking' ||
        record.state === 'checked') &&
      !sameRevisionIdentity(record.base.revision, current)
    )
      setStale(record);
  }

  function startCreate(base, changes, scope) {
    if (closed || scope.revoked()) reject('session-closed');
    if (process.version !== COMPILER_GRAPH_NODE)
      reject('loader-hooks-unavailable');
    if (table.size + reservations.size >= limits.capacity)
      reject('candidate-capacity');
    const prepared = prepareCandidateChanges(base, changes);
    if (
      Object.keys(base.sources).length > 20_000 ||
      canonicalSize({ base, changes: prepared.changes }) > limits.snapshotBytes
    )
      reject('snapshot-limit');
    try {
      packages ??= captureTargetDataPackages();
      verifyTargetProjection(
        decodeCandidateData(base.targetResolution),
        decodeCandidateData(base.config).targets,
        packages,
        base.targetsDigest,
      );
    } catch {
      reject('compiler-identity-mismatch');
    }
    if (
      canonicalSize({ base, changes: prepared.changes, packages }) >
      limits.snapshotBytes
    )
      reject('snapshot-limit');
    if (graph == null)
      declaration ??= jobs.start(worker, {
        entry,
        captureGraph: true,
        declare: true,
      });
    const job = graph == null ? declaration : null;
    const pending = job?.result ?? Promise.resolve(null);
    const reservation = { scope, job };
    reservations.add(reservation);
    return {
      pending,
      finish(current, outcome) {
        reservations.delete(reservation);
        if (job != null && job === declaration) {
          declaration = null;
          if (!closed && outcome.ok && outcome.value.ok)
            graph = outcome.value.graph;
        }
        if (closed || scope.revoked()) return failed('session-closed');
        if (!sameRevisionIdentity(base.revision, current))
          return failed('base-revision-advanced');
        if (graph == null)
          return failed(
            outcome?.value?.reason ?? outcome?.reason ?? 'worker-crashed',
          );
        const baseDigest = digestCandidateData(base);
        const compilerDigest = graph.graphDigest;
        const record = {
          id: randomUUID(),
          scope,
          base,
          baseDigest,
          compilerDigest,
          ...prepared,
          inputDigest: digestCandidateData([
            baseDigest,
            prepared.changeHash,
            compilerDigest,
          ]),
        };
        table.set(record.id, record);
        transition(record, 'created');
        return { receipt: receipt(record), limits };
      },
    };
  }

  function settle(record, run, outcome, current) {
    if (run.settled != null) return run.settled;
    const stop =
      closed || record.scope.revoked()
        ? 'session-closed'
        : !sameRevisionIdentity(record.base.revision, current)
          ? 'base-revision-advanced'
          : run.stop;
    record.run = null;
    if (stop === 'session-closed' || run.discard) remove(record);
    if (stop != null) {
      run.attempt?.finish?.();
      if (stop !== 'session-closed' && !run.discard) {
        record.failure = stop === 'base-revision-advanced' ? stop : null;
        transition(record, record.failure == null ? 'created' : 'stale');
      }
      return (run.settled = failed(stop));
    }
    const message = outcome.value;
    let reason = outcome.ok
      ? message.ok
        ? null
        : message.reason
      : outcome.reason;
    if (reason === 'target-data-mismatch')
      reason = 'compiler-identity-mismatch';
    if (
      reason == null &&
      (message.graphDigest !== record.compilerDigest ||
        message.projectEvidence == null)
    )
      reason = 'compiler-identity-mismatch';
    if (reason === 'check-concurrency') {
      run.attempt?.finish?.();
      transition(record, 'created');
      return (run.settled = failed(reason));
    }
    if (reason === 'base-diverged') {
      run.attempt?.finish?.();
      record.failure = reason;
      transition(record, 'stale');
      return (run.settled = result(record));
    }
    if (reason === 'undeclared' || reason === 'outside-root') {
      record.payload = {
        verdict: { ok: false, complete: false },
        incomplete: {
          undeclared: reason === 'undeclared' ? (message.paths ?? []) : [],
          outsideRoot: reason === 'outside-root' ? 1 : 0,
        },
        unconsumedChanges: record.changes.map(({ path }) => path).sort(),
        diagnostics: [],
        modules: [],
        artifacts: [],
      };
    } else if (reason == null) {
      const { ok, diagnostics, modules, artifacts } = message.probeResult;
      record.artifactContents = message.probeResult.artifactContents ?? null;
      const { evidenceDigest, unconsumedChanges } = message.projectEvidence;
      record.evidenceDigest = evidenceDigest;
      record.payload = {
        verdict: { ok, complete: unconsumedChanges.length === 0 },
        incomplete: { undeclared: [], outsideRoot: 0 },
        unconsumedChanges,
        diagnostics,
        modules,
        artifacts,
      };
      record.evidence = message.projectEvidence.evidence;
    }
    if (
      record.payload != null &&
      canonicalSize(record.payload) > limits.resultBytes
    ) {
      reason = 'result-limit';
      record.payload =
        record.evidence =
        record.evidenceDigest =
        record.artifactContents =
          null;
    }
    if (record.payload == null) {
      record.failure = reason;
      transition(record, 'failed');
    } else {
      // The portable payload is JSON data. Reconstruct it in the owner's
      // realm before the typed digest inspects its record prototypes.
      record.payload = JSON.parse(plainJson(record.payload));
      record.payloadDigest = digestCandidateData(record.payload);
      transition(record, 'checked');
    }
    const checked = result(
      record,
      record.failure ??
        (record.payload?.verdict.complete === false
          ? 'candidate-incomplete'
          : record.payload?.verdict.ok === false
            ? 'candidate-invalid'
            : null),
    );
    if (
      record.evidenceDigest != null &&
      record.payload?.verdict.complete &&
      message.probeResult.repairComparison != null
    ) {
      checked.repairComparison = message.probeResult.repairComparison;
    }
    if (run.attempt != null) {
      const recorded =
        run.attempt.finish?.(checked.repairComparison?.target.state) ?? false;
      checked.repairAttempt = { continuity: run.attempt.continuity, recorded };
    }
    return (run.settled = checked);
  }

  function startCheck(record, changeHash, signal, repairBaseline) {
    if (
      record.state === 'stale' ||
      record.run?.stop === 'base-revision-advanced'
    )
      reject(record.failure);
    if (record.changeHash !== changeHash) reject('change-mismatch');
    if (record.run != null) reject('check-concurrency');
    if (record.state !== 'created') reject('already-checked');
    if (signal?.aborted) reject('before-start');
    if (
      repairBaseline != null &&
      canonicalSize(repairBaseline) > limits.resultBytes
    ) {
      reject('result-limit');
    }
    let attempt;
    if (repairBaseline != null) {
      let ledger = repairAttempts.get(record.scope);
      if (ledger == null) {
        ledger = createRepairAttempts();
        repairAttempts.set(record.scope, ledger);
      }
      attempt = ledger.begin(repairBaseline, record);
      if (attempt.reason != null) reject(attempt.reason);
    }
    const run = {
      job: null,
      stop: null,
      discard: false,
      settled: null,
      attempt,
    };
    let subscription;
    let job;
    try {
      if (signal != null) {
        subscription = addAbortListener(signal, () => {
          if (record.run !== run) return;
          run.stop ??= 'cancelled';
          run.job.cancel();
        });
      }
      job = jobs.start(worker, {
        entry,
        graph,
        expectedDigest: record.compilerDigest,
        resultBytes: limits.resultBytes,
        probe: {
          mode: 'project',
          base: record.base,
          captured: packages,
          changes: record.changes,
          includeOutputs: true,
          ...(repairBaseline == null ? {} : { repairBaseline }),
        },
      });
      if (job.refused === 'check-concurrency') reject(job.refused);
    } catch (error) {
      attempt?.finish?.();
      subscription?.[Symbol.dispose]();
      throw error;
    }
    run.job = job;
    record.run = run;
    transition(record, 'checking');
    return {
      pending: job.result.finally(() => subscription?.[Symbol.dispose]()),
      finish: (current, value) => settle(record, run, value, current),
    };
  }

  function operate(operation, input, scope, current, signal, repairBaseline) {
    const record = table.get(input.candidateId);
    if (record == null || record.scope !== scope || record.run?.discard)
      reject('unknown-candidate');
    observe(record, current);
    if (record.run?.stop === 'base-revision-advanced' && operation === 'read') {
      const { run } = record;
      return {
        pending: run.job.result,
        finish(revision, value) {
          settle(record, run, value, revision);
          if (closed || scope.revoked()) return failed('session-closed');
          return run.discard ? failed('unknown-candidate') : result(record);
        },
      };
    }
    if (operation === 'check')
      return startCheck(record, input.changeHash, signal, repairBaseline);
    if (operation === 'read') return result(record);
    const discard = operation === 'discard';
    const run = record.run;
    if (run != null) {
      run.discard = discard;
      run.stop ??= 'cancelled';
      run.job.cancel();
      return {
        pending: run.job.result,
        finish(revision, value) {
          settle(record, run, value, revision);
          if (closed || scope.revoked()) return failed('session-closed');
          if (!discard && run.discard) return failed('unknown-candidate');
          return discard ? { discarded: true } : { state: record.state };
        },
      };
    }
    if (discard) {
      remove(record);
      return { discarded: true };
    }
    return { state: record.state };
  }

  function dispose(scope) {
    if (scope != null) repairAttempts.delete(scope);
    const pending = [];
    for (const record of table.values()) {
      if (scope != null && record.scope !== scope) continue;
      if (record.run != null) {
        record.run.job.cancel();
        pending.push(record.run.job.result);
      }
      remove(record);
    }
    for (const reservation of reservations) {
      if (scope == null || scope === reservation.scope)
        reservations.delete(reservation);
    }
    if (
      declaration != null &&
      ![...reservations].some(({ job }) => job === declaration)
    ) {
      const job = declaration;
      declaration = null;
      job.cancel();
      pending.push(job.result);
    }
    return pending;
  }
  return {
    startCreate,
    operate,
    dispose,
    close() {
      closed = true;
      dispose();
      graph = packages = declaration = null;
    },
  };
}
