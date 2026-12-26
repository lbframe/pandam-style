/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto';
import { AGENT_SESSION_HOOKS } from '../api/project.js';
import { CandidateInputError } from '../project/candidate/identity.js';
import {
  createCandidateManager,
  normalizeCandidateLimits,
} from '../project/candidate/manager.js';
import { createCandidateWorkerJobs } from '../project/candidate/worker-jobs.js';
import { classifyError, failureDiagnostics } from '../protocol/envelope.js';
import { createDeclaredChecks } from './application-checks/operations.js';
import { capabilityDenial, mintCapability } from './capabilities.js';
import { createContextStore } from './context/store.js';
import { createDispatchCore } from './dispatch.js';
import { REGISTRY } from './registry.js';
import { createExtensionOperations } from './extension/operations.js';
import { createMigrationOperations } from './migration/operations.js';
import { createRepairOperations } from './repair/operations.js';
import { createRepairApply } from './repair/source-apply.js';
import { stringBytes } from './schema.js';
import { BOUNDS } from './schemas.js';
import { recordSourceAuthority } from './source-authority.js';

export {
  candidateScopeOf,
  checkedRepairSource,
  retainCheckedRepair,
  sourceMutationDenial,
} from './source-authority.js';

/**
 * AG-01.1 host binding: the only way to mint a capability on a session, and
 * its entry point to the agent protocol (D4). Its dispatch path is the shared
 * core of `dispatch.js` (AG-02.1 §3.9).
 */

function checkHostBound(name, value, bound) {
  if (typeof value !== 'string' || stringBytes(value) > bound) {
    throw new TypeError(
      `createAgentBinding() refuses a session whose ${name} exceeds ${bound} serialized bytes.`,
    );
  }
}

/**
 * Binds a `ProjectSession` for agent use. With `initialize: true` the binding
 * initializes the session once and records a failure as a structured bootstrap
 * failure that every later operation returns (§3.7).
 *
 * `applySources` is the step of a development host for `repair.apply`,
 * `extend.apply` and `migration.apply`. It is host code, never a request field, and a binding without
 * it writes no source. `definitionFile` is the module that the host loads the
 * design system from, and the only file that an extension can edit.
 * `owner` says who holds the session, for `session.status`.
 * `hostFailure` returns what that host failed to refresh, or `null`.
 * `checks` and `onCheckEvidence` are host configuration too: the checks that
 * `checks.run` can start, and what receives their whole evidence (AG-09.2).
 */
export async function createAgentBinding({
  session,
  initialize = false,
  limits = {},
  candidateLimits,
  applySources,
  definitionFile,
  checks,
  onCheckEvidence,
  owner = { kind: 'attached', host: null },
  hostFailure,
  registry = REGISTRY,
} = {}) {
  const hooks = session?.[AGENT_SESSION_HOOKS];
  if (hooks == null) {
    throw new TypeError(
      'createAgentBinding() requires a ProjectSession created by this compiler.',
    );
  }
  checkHostBound('projectId', session.projectId, BOUNDS.projectId);
  const paths = hooks.paths();
  const simulationLimits = normalizeCandidateLimits(candidateLimits);
  checkHostBound('rootDir', paths.rootDir, BOUNDS.rootDir);
  checkHostBound('outDir', paths.outDir, BOUNDS.outDir);

  const staticIdentities = Object.freeze({
    projectId: session.projectId,
    sessionId: session.sessionId,
  });
  let disposed = false;
  let bootstrap = null;
  // Closing the session revokes every capability. A bootstrap failure closes
  // the session too, but its cause stays reportable (§3.7).
  const key = Object.freeze({
    revoked: () => disposed || (bootstrap == null && hooks.closed()),
  });
  const sources = createRepairApply({
    session,
    hooks,
    bindingOf: () => binding,
    applySources,
  });
  const extension = createExtensionOperations({
    hooks,
    bindingOf: () => binding,
    sources,
    definitionFile,
  });
  const migration = createMigrationOperations({
    hooks,
    bindingOf: () => binding,
    sources,
  });
  const declaredChecks = createDeclaredChecks({
    session,
    rootDir: paths.rootDir,
    key,
    checks,
    onEvidence: onCheckEvidence,
  });
  const candidateScope = Object.freeze({
    revoked: key.revoked,
    createManager: (getJobs) =>
      createCandidateManager(
        getJobs(() => createCandidateWorkerJobs(simulationLimits)),
        simulationLimits,
      ),
    reasonOf: (error) =>
      error instanceof CandidateInputError ? error.reason : null,
    // The dispatch path imports no session code, so the binding supplies the
    // planner and the simulator. Both run for this binding only.
    repair: createRepairOperations(hooks, () => binding),
    sources,
    extension,
    migration,
  });
  // Contexts are retained for this binding only: another owner of the same
  // session has its own store and finds nothing here (AG-05.1 §3.15).
  const contexts = createContextStore();
  const core = createDispatchCore({
    registry,
    limits,
    caller: 'createAgentBinding()',
    staticIdentities,
    key,
    kind: 'host',
    hooks,
    candidateScope,
    declaredChecks,
    owner: Object.freeze({ kind: owner.kind, host: owner.host }),
    hostFailure,
    contextRetention: (identity) => contexts.bind(key, identity),
    bootstrapOf: () => bootstrap,
  });

  if (initialize === true) {
    try {
      await session.initialize();
    } catch (error) {
      const classified = classifyError(error, { stage: 'bootstrap' });
      bootstrap = Object.freeze({
        classified: { ...classified, stage: 'bootstrap', diagnostics: [] },
        identities: staticIdentities,
        records: Object.freeze(failureDiagnostics(classified, null)),
      });
    }
  }

  // Before any request: a file that a crash left aside gets its name back.
  const sourceRecovery = sources.available ? await sources.recover() : null;
  const binding = Object.freeze({
    projectId: session.projectId,
    sessionId: session.sessionId,
    mintCapability({ grants } = {}) {
      if (disposed) throw new TypeError('The agent binding is disposed.');
      return mintCapability(key, grants);
    },
    dispatch: core.dispatch,
    dispose() {
      disposed = true;
      contexts.clear();
      extension.clear();
      migration.clear();
      return Promise.all([
        declaredChecks.close(),
        hooks.disposeCandidateScope(candidateScope),
      ]).then(() => undefined);
    },
    // AG-02.1: what the owner bridge needs from its own binding. The paths are
    // the session's canonical ones; `revoked()` is the capability state.
    paths: () => ({ rootDir: paths.rootDir, outDir: paths.outDir }),
    revoked: () => key.revoked(),
    // What the last source transaction of an earlier owner left, or null.
    sourceRecovery,
  });
  recordSourceAuthority(binding, {
    session,
    key,
    candidateScope,
    bootstrapFailed: bootstrap != null,
    repairSource: Object.freeze({
      bindingId: randomUUID(),
      resolveCandidate: (id) =>
        hooks.candidateRetained(
          (manager, revision) =>
            manager?.resolveRetained(id, candidateScope, revision) ?? null,
        ),
      readCompilerDigest: async () => {
        if (key.revoked()) return null;
        const observer = hooks.candidateRetained((manager) => manager);
        const current = await observer?.readCompilerIdentity();
        return key.revoked() ? null : (current?.digest ?? null);
      },
    }),
    extensionSource: Object.freeze({
      resolveCandidate: (id) =>
        hooks.candidateRetained(
          (manager, revision) =>
            manager?.resolveRetained(
              id,
              candidateScope,
              revision,
              'extension',
            ) ?? null,
        ),
    }),
    migrationSource: Object.freeze({
      resolveCandidate: (id) =>
        hooks.candidateRetained(
          (manager, revision) =>
            manager?.resolveRetained(
              id,
              candidateScope,
              revision,
              'migration',
            ) ?? null,
        ),
      preflight: (request) => migration.preflight(key, request),
    }),
    async retainRepair(id, check, { capability, signal }) {
      function authorize() {
        const denial = capabilityDenial(capability, key, 'simulate');
        if (denial != null) throw new CandidateInputError(denial);
        if (signal?.aborted) throw new CandidateInputError('cancelled');
      }
      try {
        const { value: step } = await hooks.candidateStart(
          authorize,
          (owner) => {
            const manager = owner.manager(candidateScope, false);
            if (manager == null)
              throw new CandidateInputError('unknown-candidate');
            return manager.startPromotion(
              id,
              candidateScope,
              check,
              owner.revision,
              signal,
            );
          },
        );
        const identity = await step.pending;
        const { value } = await hooks.candidateStart(authorize, (owner) =>
          step.finish(owner.revision, owner.capture, identity),
        );
        return value;
      } catch (error) {
        const { outcome, reason: classified } = classifyError(error, {
          stage: 'execution',
        });
        const reason =
          error instanceof CandidateInputError ? error.reason : classified;
        return {
          status:
            outcome === 'stale-revision' ||
            reason === 'base-diverged' ||
            reason === 'base-revision-advanced' ||
            reason === 'compiler-identity-mismatch'
              ? 'stale'
              : 'unavailable',
          reason,
        };
      }
    },
  });
  return binding;
}
