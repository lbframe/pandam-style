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
import { capabilityDenial, mintCapability } from './capabilities.js';
import { createDispatchCore } from './dispatch.js';
import { REGISTRY } from './registry.js';
import { stringBytes } from './schema.js';
import { BOUNDS } from './schemas.js';

const sourceAuthorities = new WeakMap();

export function sourceMutationDenial(binding, session, capability) {
  const authority = sourceAuthorities.get(binding);
  if (authority == null || authority.session !== session)
    return 'foreign-binding';
  // Dispatch can still report a bootstrap failure using its binding key.
  // That key confers no authority for a private source mutation.
  if (authority.bootstrapFailed) return 'revoked';
  return capabilityDenial(capability, authority.key, 'mutate-sources');
}

// The owner's candidate table keeps one scope for each binding.
export function candidateScopeOf(binding) {
  return sourceAuthorities.get(binding)?.candidateScope;
}

// For the private apply consumer. Resolve synchronously inside its owner
// step, and observe dependencies afresh while its storage lease is held.
export function checkedRepairSource(session, binding) {
  const authority = sourceAuthorities.get(binding);
  return authority != null && authority.session === session
    ? authority.repairSource
    : null;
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
 */
export async function createAgentBinding({
  session,
  initialize = false,
  limits = {},
  candidateLimits,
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
  const candidateScope = Object.freeze({
    revoked: key.revoked,
    createManager: (getJobs) =>
      createCandidateManager(
        getJobs(() => createCandidateWorkerJobs(simulationLimits)),
        simulationLimits,
      ),
    reasonOf: (error) =>
      error instanceof CandidateInputError ? error.reason : null,
  });
  const core = createDispatchCore({
    registry,
    limits,
    caller: 'createAgentBinding()',
    staticIdentities,
    key,
    kind: 'host',
    hooks,
    candidateScope,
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
      return hooks.disposeCandidateScope(candidateScope);
    },
    // AG-02.1: what the owner bridge needs from its own binding. The paths are
    // the session's canonical ones; `revoked()` is the capability state.
    paths: () => ({ rootDir: paths.rootDir, outDir: paths.outDir }),
    revoked: () => key.revoked(),
  });
  sourceAuthorities.set(binding, {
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
