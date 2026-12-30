/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto';
import { addAbortListener } from 'node:events';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sameRevisionIdentity } from '../../protocol/identities.js';
import { createRepairAttempts } from '../../agent/repair/attempts.js';
import { deepFreeze } from '../../design-system/registry/snapshot.js';
import {
  canonicalSize,
  plainJson,
} from '../../design-system/semantics/snapshot.js';
import {
  captureTargetDataPackages,
  verifyTargetProjection,
} from '../../targets/resolve.js';
import { digestCandidateBase, prepareCandidateChanges } from './base.js';
import { authorsDesignSystem } from './definition-source.js';
import {
  CandidateInputError,
  decodeCandidateData,
  digestCandidateData,
  hashCandidateBytes,
} from './identity.js';
import { hasLoaderHooks } from './loader-proof.js';
import { verifyCandidateEvidence } from './read-set.js';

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

// The caller controls the changes, so a sum that also held the definition would
// measure it: the refusal would move with the length of a private value. The
// host supplies the definition and its packages, and they are not counted here.
function publicSnapshot(
  { definition: _definition, packageFacts: _packageFacts, ...base },
  extra,
) {
  const hostSourceOverlays = Object.fromEntries(
    Object.entries(base.hostSourceOverlays).filter(
      ([, text]) => !authorsDesignSystem(text, base.designSystem.systemId),
    ),
  );
  return { base: { ...base, hostSourceOverlays }, ...extra };
}

// All record transitions run in an owner queue step. Waiting for a worker's
// exit is the caller's responsibility and never holds the owner queue.
export function createCandidateManager(jobs, limits) {
  const table = new Map();
  // Apply records have their own bounded table. Public candidate operations
  // can neither consume a retained ID nor evict one by discarding a check.
  const retained = new Map();
  const reservations = new Set();
  const repairAttempts = new WeakMap();
  // The last completed check of each scope, for `session.status`. It outlives
  // the candidate, and holds no source and no evidence.
  const lastChecks = new WeakMap();
  let graph;
  let packages;
  let declaration;
  let closed = false;

  function remove(record) {
    clearTimeout(record.idle);
    table.delete(record.id);
  }

  // A record that expired is gone at once, not at the next promotion.
  function release(id) {
    clearTimeout(retained.get(id)?.idle);
    retained.delete(id);
  }

  function transition(record, state) {
    clearTimeout(record.idle);
    record.state = state;
    if (state !== 'checking') {
      record.idle = setTimeout(() => remove(record), limits.idleMs);
      record.idle.unref();
    }
  }

  // The base covers private declarations. As in every agent response, a digest
  // over them keeps its key and has no value; the record retains the exact one.
  function receipt(record) {
    return {
      candidateId: record.id,
      state: record.state,
      base: {
        revision: record.base.revision,
        designSystem: {
          systemId: record.base.designSystem.systemId,
          registryDigest: null,
        },
        baseDigest: null,
      },
      changeHash: record.changeHash,
      inputDigest: null,
      compilerDigest: record.compilerDigest,
      // The evidence covers every source file, and a definition can be one.
      evidenceDigest: null,
      payloadDigest: record.payloadDigest ?? null,
    };
  }

  function result(record, reason = record.failure) {
    return {
      receipt: receipt(record),
      payload: record.payload ?? null,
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
    if (!hasLoaderHooks()) reject('loader-hooks-unavailable');
    if (table.size + reservations.size >= limits.capacity)
      reject('candidate-capacity');
    const prepared = prepareCandidateChanges(base, changes);
    if (
      Object.keys(base.sources).length > 20_000 ||
      canonicalSize(publicSnapshot(base, { changes: prepared.changes })) >
        limits.snapshotBytes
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
      canonicalSize(
        publicSnapshot(base, { changes: prepared.changes, packages }),
      ) > limits.snapshotBytes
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
        const compilerDigest = graph.graphDigest;
        const baseDigest = digestCandidateBase(base, compilerDigest);
        const record = {
          id: randomUUID(),
          scope,
          base,
          baseDigest,
          compilerDigest,
          ...prepared,
          inputDigest: digestCandidateData([baseDigest, prepared.changeHash]),
        };
        table.set(record.id, record);
        transition(record, 'created');
        return { receipt: receipt(record), limits };
      },
    };
  }

  function settle(record, run, outcome, current) {
    if (run.settled != null) return run.settled;
    try {
      return settleRun(record, run, outcome, current);
    } finally {
      // An exit without attested evidence, a fault included, must not leave
      // the repair reserved. A recorded failure is already settled.
      run.attempt?.finish?.();
    }
  }

  function settleRun(record, run, outcome, current) {
    const stop =
      closed || record.scope.revoked()
        ? 'session-closed'
        : !sameRevisionIdentity(record.base.revision, current)
          ? 'base-revision-advanced'
          : run.stop;
    record.run = null;
    if (stop === 'session-closed' || run.discard) remove(record);
    if (stop != null) {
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
      transition(record, 'created');
      return (run.settled = failed(reason));
    }
    if (reason === 'base-diverged') {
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
      const { evidenceDigest, unconsumedChanges } = message.projectEvidence;
      record.evidenceDigest = evidenceDigest;
      // Never served: the exact digests that the payload withholds.
      record.modulesDigest = hashCandidateBytes(plainJson(modules));
      record.payload = {
        verdict: { ok, complete: unconsumedChanges.length === 0 },
        incomplete: { undeclared: [], outsideRoot: 0 },
        unconsumedChanges,
        diagnostics,
        // The compiled code and its map can hold the value of a private token
        // that a theme gives to a public one.
        modules: modules.map(({ path }) => ({
          path,
          codeSha256: null,
          mapSha256: null,
        })),
        // Generated artifacts embed the registry digest, and their size
        // depends on private declarations.
        artifacts: artifacts.map(({ kind }) => ({
          kind,
          bytes: null,
          sha256: null,
        })),
      };
      // Never served as it is: the version covers private declarations.
      if (message.probeResult.definitionCheck != null)
        record.definitionCheck = JSON.parse(
          plainJson(message.probeResult.definitionCheck),
        );
      // Like the payload, the worker's portable read evidence must live in
      // the owner realm before a consumer checks its typed digest.
      record.evidence = JSON.parse(plainJson(message.projectEvidence.evidence));
    }
    if (
      record.payload != null &&
      canonicalSize(record.payload) > limits.resultBytes
    ) {
      reason = 'result-limit';
      record.payload = record.evidence = record.evidenceDigest = null;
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
      lastChecks.set(record.scope, {
        candidateId: record.id,
        revision: record.base.revision,
        verdict: { ...record.payload.verdict },
      });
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
    if (record.definitionCheck != null)
      checked.definitionCheck = record.definitionCheck;
    if (run.repairCheck != null) {
      record.repairProof = {
        check: run.repairCheck,
        comparison: checked.repairComparison,
        continuity: run.attempt?.continuity,
      };
    }
    return (run.settled = checked);
  }

  function startCheck(record, changeHash, signal, repairCheck) {
    const repairBaseline = repairCheck?.baseline;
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
      repairCheck,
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

  function operate(operation, input, scope, current, signal, repairCheck) {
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
      return startCheck(record, input.changeHash, signal, repairCheck);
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

  async function readCompilerIdentity(signal) {
    if (closed) return failed('session-closed');
    if (packages == null) return failed('compiler-identity-mismatch');
    const job = jobs.start(worker, {
      entry,
      captureGraph: true,
      declare: true,
    });
    const abort =
      signal == null ? null : addAbortListener(signal, () => job.cancel());
    try {
      const observed = await job.result;
      if (!observed.ok) return failed(observed.reason);
      if (!observed.value.ok) return failed(observed.value.reason);
      try {
        if (
          digestCandidateData(captureTargetDataPackages()) !==
          digestCandidateData(packages)
        )
          return failed('compiler-identity-mismatch');
      } catch {
        return failed('compiler-identity-mismatch');
      }
      return { digest: observed.value.graph.graphDigest };
    } finally {
      abort?.[Symbol.dispose]();
    }
  }

  function isRetained({ record, scope, expires }, current) {
    return (
      expires > Date.now() &&
      !scope.revoked() &&
      sameRevisionIdentity(record.base.revision, current)
    );
  }

  // The record of one kind of operation is unknown to the others: each one has
  // its own request and its own grants.
  const kindOf = ({ extension, migration }) =>
    extension != null ? 'extension' : migration ? 'migration' : 'repair';

  function resolveRetained(id, scope, current, kind = 'repair') {
    const item = retained.get(id);
    return item?.scope === scope &&
      isRetained(item, current) &&
      kindOf(item.record) === kind
      ? item.record
      : null;
  }

  function startPromotion(id, scope, check, current, signal) {
    const record = table.get(id);
    if (
      record == null ||
      record.scope !== scope ||
      record.repairProof?.check !== check
    )
      reject('unknown-candidate');
    observe(record, current);
    if (record.state === 'stale') reject(record.failure);
    const {
      proposal,
      capturedBaseDigest,
      extension = null,
      migration = false,
    } = check;
    const { comparison, continuity } = record.repairProof;
    const ineligible = (reason) => ({
      pending: null,
      finish: () => ({ status: 'ineligible', reason }),
    });
    if (
      record.state !== 'checked' ||
      record.payload?.verdict.complete !== true ||
      record.evidence == null
    )
      return ineligible('candidate-not-accepted');
    // An extension or a migration has no diagnostic to resolve: the whole
    // verdict counts.
    if (extension != null || migration) {
      if (record.payload.verdict.ok !== true)
        return ineligible('candidate-not-accepted');
    } else if (
      continuity == null ||
      continuity === 'unproven' ||
      comparison?.target.state !== 'resolved' ||
      comparison.other.unknown !== 0 ||
      comparison.other.superseded !== 0 ||
      comparison.revealedOrIntroduced.total !== 0
    )
      return ineligible('ambiguous-diagnostic-evidence');
    // Other diagnostics can remain. The refused verdict stays in the record.
    // baseDigest covers only the declared identities. As in the apply consumer,
    // compare the whole captured base.
    if (
      capturedBaseDigest !== digestCandidateData(record.base) ||
      proposal.changeHash !== record.changeHash ||
      digestCandidateData(record.evidence) !== record.evidenceDigest
    )
      reject('candidate-mismatch');
    if (
      record.changes.some(({ path, kind, expectedSha256 }) => {
        const fact = record.evidence.facts[path];
        return (
          kind !== 'edit' ||
          Object.hasOwn(record.base.hostSourceOverlays, path) ||
          fact?.real !== path ||
          fact.sha256 !== expectedSha256
        );
      })
    )
      return ineligible('unsupported-source-edit');
    return {
      pending: readCompilerIdentity(signal),
      finish(revision, capture, identity) {
        if (closed || scope.revoked()) reject('session-closed');
        if (!sameRevisionIdentity(record.base.revision, revision))
          reject('base-revision-advanced');
        // A discard or the idle limit can drop the candidate while the worker
        // runs. A checked record leaves that state only when the revision moves.
        if (table.get(id) !== record) reject('unknown-candidate');
        if (identity.reason != null) reject(identity.reason);
        if (identity.digest !== record.compilerDigest)
          reject('compiler-identity-mismatch');
        // The capture requires a validated owner. Its content is fixed by the
        // revision compared above, and the apply consumer compares it again.
        const { rootDir } = decodeCandidateData(
          capture(record.base.revision).config,
        );
        const verified = verifyCandidateEvidence(rootDir, record.evidence, fs);
        if (!verified.verified) reject(verified.reason);

        for (const [id, item] of retained) {
          if (!isRetained(item, revision)) release(id);
        }
        const previous = [...retained.values()].find(
          (item) =>
            item.scope === scope &&
            item.record.proposalDigest === proposal.proposalDigest &&
            item.record.inputDigest === record.inputDigest,
        )?.record;
        if (previous != null) {
          if (
            previous.evidenceDigest !== record.evidenceDigest ||
            previous.payloadDigest !== record.payloadDigest ||
            previous.modulesDigest !== record.modulesDigest
          ) {
            release(previous.id);
            return {
              status: 'ineligible',
              reason: 'ambiguous-candidate-evidence',
            };
          }
          return { status: 'retained', candidateId: previous.id };
        }
        if (retained.size >= limits.capacity)
          reject('retained-candidate-capacity');
        const checked = deepFreeze({
          id: randomUUID(),
          scope,
          state: 'checked',
          proposalDigest: proposal.proposalDigest,
          inputDigest: record.inputDigest,
          base: record.base,
          baseDigest: record.baseDigest,
          compilerDigest: record.compilerDigest,
          changeHash: record.changeHash,
          changes: record.changes,
          evidence: record.evidence,
          evidenceDigest: record.evidenceDigest,
          payloadDigest: record.payloadDigest,
          modulesDigest: record.modulesDigest,
          payload: record.payload,
          ...(extension == null
            ? {}
            : { extension, definitionCheck: record.definitionCheck }),
          ...(migration ? { migration } : {}),
        });
        const idle = setTimeout(() => release(checked.id), limits.idleMs);
        idle.unref();
        retained.set(checked.id, {
          record: checked,
          scope,
          expires: Date.now() + limits.idleMs,
          idle,
        });
        // The input digest covers private declarations. It stays in the record.
        return { status: 'retained', candidateId: checked.id };
      },
    };
  }

  function dispose(scope) {
    if (scope != null) repairAttempts.delete(scope);
    const pending = [];
    for (const [id, item] of retained) {
      if (scope == null || item.scope === scope) release(id);
    }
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
    startPromotion,
    resolveRetained,
    readCompilerIdentity,
    dispose,
    /** The last check of a scope. The id is null once the candidate is gone. */
    lastCheck(scope) {
      const last = lastChecks.get(scope);
      return last == null
        ? null
        : {
            ...last,
            candidateId: table.has(last.candidateId) ? last.candidateId : null,
          };
    },
    /** How much the table holds now, for the tests of the bounds. */
    stats: () => ({
      candidates: table.size,
      reservations: reservations.size,
      retained: retained.size,
    }),
    close() {
      closed = true;
      dispose();
      graph = packages = declaration = null;
    },
  };
}
