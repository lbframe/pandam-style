/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { Codes } from '../protocol/diagnostics.js';
import {
  AgentCodes,
  AgentError,
  AGENT_PROTOCOL_VERSION,
  classifyError,
  own,
} from '../protocol/envelope.js';
import { createDispatchCore } from './dispatch.js';
import {
  advertisedOwners,
  connectOwner,
  ownerPresent,
} from './bridge/client.js';
import { capabilityDenial, grantsOf, mintCapability } from './capabilities.js';
import { REGISTRY } from './registry.js';
import { validateSchema } from './schema.js';
import { snapshotRequest } from './snapshot.js';

/**
 * AG-02.1 workspace binding (§3.9, §3.10): the sessionless counterpart of
 * `createAgentBinding`, held by the agent's own tooling. It shares the
 * dispatch core of the host binding. Operations of the workspace itself run
 * locally. Every other request goes to the workspace's subject:
 *
 * - an attached owner, over the bridge: forwarded unvalidated (apart from its
 *   frame bound), and the owner's envelope is returned unchanged (§3.8);
 * - a standalone owner that `session.open` created in this process: the
 *   session's own binding, through the same `dispatch` function.
 *
 * Without a subject, a session-bound operation is `owner-required`. This
 * module's static imports reach no session code and no lease (I9): the
 * standalone module is loaded by `session.open` alone.
 */

/** Operations a workspace always answers itself. */
const LOCAL_OPERATIONS = Object.freeze([
  'session.attach',
  'discover',
  'session.open',
]);

const ownerRequired = (reason) =>
  new AgentError({
    outcome: 'owner-required',
    code: AgentCodes.OWNER_REQUIRED,
    reason,
    stage: 'request',
  });

/** The subject of an authenticated bridge connection (§3.9). */
function attachedSubject(connection) {
  return {
    kind: 'attached',
    sessionId: connection.sessionId,
    // The owner's announced request bound; the owner's registry may differ.
    maxRequestBytes: connection.limits.maxRequestBytes,
    // The owner describes its own operations (§3.8).
    forwardsRegistry: true,
    closed: () => connection.closed(),
    /** `{ envelope }`, returned unchanged, or `{ error }`. */
    send: (value) =>
      connection.request(value, {
        view: value.view === 'detail' ? 'detail' : 'compact',
      }),
    async close() {
      connection.close();
    },
  };
}

/**
 * The subject of a standalone owner (§3.10 step 4). The tooling that holds
 * the workspace is this owner's host: a workspace capability is presented to
 * the session's binding as a capability with the same grants, and that
 * binding decides. Anything else is presented as it is, and refused there.
 */
function standaloneSubject(standalone, registry, key) {
  const presented = new WeakMap();
  const present = (capability) => {
    const grants = grantsOf(capability, key);
    if (grants == null || grants.length === 0) return capability;
    let own = presented.get(capability);
    if (own == null) {
      own = standalone.binding.mintCapability({ grants });
      presented.set(capability, own);
    }
    return own;
  };
  let closed = false;
  return {
    kind: 'standalone',
    sessionId: standalone.sessionId,
    maxRequestBytes: registry.request.maxRequestBytes,
    // One process, one registry: the workspace describes its own operations.
    forwardsRegistry: false,
    closed: () => closed,
    async send(value, options) {
      return {
        envelope: await standalone.binding.dispatch(value, {
          capability: present(options?.capability),
          signal: options?.signal,
        }),
      };
    },
    async close() {
      closed = true;
      await standalone.close();
    },
  };
}

export function createWorkspaceBinding({
  projectDir,
  runtimeDir = null,
  env = process.env,
  tmpdir,
  registry = REGISTRY,
} = {}) {
  if (typeof projectDir !== 'string' || !path.isAbsolute(projectDir))
    throw new TypeError(
      'createWorkspaceBinding() requires an absolute projectDir.',
    );
  let disposed = false;
  let subject = null;
  const previousSessions = new Set();
  const key = Object.freeze({ revoked: () => disposed });
  const runtime = Object.freeze({ runtimeDir, env, tmpdir });

  // `session.attach` and `session.open` change the subject: one at a time.
  let transitions = Promise.resolve();
  const exclusive = (step) => {
    const result = transitions.then(step);
    transitions = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  /**
   * Makes `next` the subject and closes the one it replaces. A replaced
   * session's revisions are answered `stale-revision: session-changed`.
   * Returns the replaced session's id, or `null` when it is the same session.
   */
  async function replaceSubject(next) {
    const previous = subject;
    subject = next;
    previousSessions.delete(next.sessionId);
    if (previous == null) return null;
    await previous.close();
    if (previous.sessionId === next.sessionId) return null;
    previousSessions.add(previous.sessionId);
    return previous.sessionId;
  }

  const workspace = Object.freeze({
    projectDir,
    /** The workspace's subject, for `discover`'s freshness label. */
    subject: () =>
      subject == null
        ? null
        : {
            kind: subject.kind,
            sessionId: subject.sessionId,
            closed: subject.closed(),
          },
    /** The advertised owners of the project; nothing is connected to. */
    advertisedOwners: () => advertisedOwners({ projectDir, ...runtime }),
    attach: (input) =>
      exclusive(async () => {
        const connection = await connectOwner({
          projectDir,
          projectId: input.projectId ?? null,
          outDir: input.outDir ?? null,
          protocolVersions: input.protocolVersions,
          ...runtime,
        });
        if (disposed) {
          connection.close();
          throw ownerRequired('owner-closed');
        }
        const previousSessionId = await replaceSubject(
          attachedSubject(connection),
        );
        return {
          identities: connection.identities,
          result: {
            identities: connection.identities,
            granted: [...connection.grants],
            previousSessionId,
          },
        };
      }),
    /** `session.open` (§3.10): explicit, lease-protected standalone owner. */
    open: (input, { view, maxResponseBytes }) =>
      exclusive(async () => {
        // (1) An attachable owner is used, never doubled. Nothing has been
        // executed, and the standalone module is not even loaded.
        const configDir = path.dirname(path.resolve(projectDir, input.config));
        if (await ownerPresent({ projectDir: configDir, ...runtime }))
          return {
            classified: classifyError(
              new AgentError({
                outcome: 'denied-access',
                code: AgentCodes.ACCESS_DENIED,
                reason: 'owner-present',
                stage: 'execution',
              }),
            ),
            references: [
              {
                operation: 'session.attach',
                view,
                input: { protocolVersions: [AGENT_PROTOCOL_VERSION] },
              },
            ],
          };
        // (2) to (4): the only path of the agent layer that executes a
        // configuration or creates a session.
        const { loadStandaloneConfig, openStandalone } = await import(
          './standalone.js'
        );
        const sessionConfig = await loadStandaloneConfig({
          projectDir,
          config: input.config,
        });
        const standalone = await openStandalone({ sessionConfig, registry });
        const status = await standalone.binding.dispatch(
          {
            protocolVersion: AGENT_PROTOCOL_VERSION,
            operation: 'session.status',
            view,
            maxResponseBytes,
            input: {},
          },
          {
            capability: standalone.binding.mintCapability({
              grants: ['consult'],
            }),
          },
        );
        if (status.outcome !== 'success' || disposed) {
          // The lease refused, or the bootstrap failed: the session is
          // closed, nothing was written, and the subject does not change.
          await standalone.close();
          if (status.outcome === 'success') throw ownerRequired('owner-closed');
          return {
            classified: {
              outcome: status.outcome,
              stage: status.failure.stage,
              reason: status.failure.reason,
              precondition: status.failure.precondition,
              capability: status.failure.capability,
              diagnostics: [],
            },
            identities: status.identities,
            diagnostics: status.diagnostics,
            diagnosticsTotal: status.diagnosticsTotal,
            diagnosticsTruncated: status.diagnosticsTruncated,
            withheld: status.withheld,
            // A record withheld here cannot be read later: no subject holds
            // this failure. `withheld` states its size and digest.
            references: [],
          };
        }
        await replaceSubject(standaloneSubject(standalone, registry, key));
        return {
          identities: status.identities,
          result: {
            identities: {
              revision: status.identities.revision,
              designSystem: status.identities.designSystem ?? null,
            },
          },
        };
      }),
  });

  const core = createDispatchCore({
    registry,
    caller: 'createWorkspaceBinding()',
    staticIdentities: Object.freeze({}),
    key,
    kind: 'workspace',
    beforeExecute(entry) {
      if (entry.requires.binding !== 'session') return;
      throw ownerRequired(subject == null ? 'owner-absent' : 'owner-closed');
    },
    workspace,
  });

  function local(entry, value, classified) {
    const view = value.view === 'detail' ? 'detail' : 'compact';
    const requestId =
      typeof value.requestId === 'string' &&
      validateSchema(
        { type: 'string', format: 'request-id' },
        value.requestId,
      ) == null
        ? value.requestId
        : null;
    return core.finish({ entry, requestId, view, classified });
  }

  /** The subject's answer, or `null` when the workspace answers itself. */
  async function forward(to, request, options) {
    const snapshot = snapshotRequest(request, {
      ...registry.request,
      maxRequestBytes: to.maxRequestBytes,
    });
    const value = snapshot.ok ? snapshot.value : null;
    if (
      value == null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      LOCAL_OPERATIONS.includes(value.operation) ||
      (!to.forwardsRegistry && value.operation === 'protocol.operations')
    )
      return null;
    const entry = own(registry.byName, value.operation) ?? null;
    // An attached owner applies its own checks to what it receives; the
    // local ones are the tooling's permission to talk to an owner at all and
    // the request's cancellation. A standalone owner's binding applies the
    // whole AG-01.1 order itself.
    if (to.kind === 'attached') {
      const denial = capabilityDenial(options?.capability, key, 'consult');
      if (denial != null)
        return local(
          entry,
          value,
          classifyError(
            new AgentError({
              outcome: 'denied-access',
              code: AgentCodes.ACCESS_DENIED,
              reason: denial,
              stage: 'request',
              capability: 'grant:consult',
            }),
          ),
        );
      if (options?.signal?.aborted === true)
        return local(
          entry,
          value,
          classifyError(
            new AgentError({
              outcome: 'cancelled',
              code: AgentCodes.CANCELLED,
              reason: 'before-start',
              stage: 'execution',
            }),
          ),
        );
    }
    // A revision of a session that this workspace replaced (§3.9).
    const bound = value.input?.rev ?? value.input?.baseRevision;
    if (
      bound != null &&
      typeof bound === 'object' &&
      previousSessions.has(bound.sessionId)
    )
      return local(
        entry,
        value,
        classifyError(
          new AgentError({
            outcome: 'stale-revision',
            code: Codes.STALE_REVISION,
            reason: 'session-changed',
            stage: 'request',
          }),
        ),
      );
    const answer = await to.send(value, options);
    return answer.envelope ?? local(entry, value, classifyError(answer.error));
  }

  return Object.freeze({
    projectDir,
    mintCapability({ grants } = {}) {
      if (disposed) throw new TypeError('The workspace binding is disposed.');
      return mintCapability(key, grants);
    },
    async dispatch(request, options = {}) {
      const to = subject;
      if (!disposed && to != null && !to.closed()) {
        const forwarded = await forward(to, request, options);
        if (forwarded != null) return forwarded;
      }
      return core.dispatch(request, options);
    },
    /** The workspace's owner session, or `null`. */
    subject: workspace.subject,
    /**
     * Revokes every capability and closes the subject. Resolves once a
     * standalone owner's session is closed and its output lease released.
     */
    dispose() {
      disposed = true;
      // An attached connection closes at once. A transition still running
      // sees `disposed` and closes the owner it was about to install.
      const current = subject;
      const closing =
        current == null || current.closed() ? null : current.close();
      return Promise.all([closing, transitions]).then(() => undefined);
    },
  });
}
