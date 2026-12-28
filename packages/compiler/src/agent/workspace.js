/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import compilerManifest from '../../package.json' with { type: 'json' };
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
  attachableOwner,
  connectOwner,
} from './bridge/client.js';
import {
  capabilityDenial,
  grantsOf,
  mintCapability,
  missingGrant,
} from './capabilities.js';
import { canonicalPath } from './bridge/runtime-dir.js';
import { discoverCompilerVersion } from './handlers/discover.js';
import { REGISTRY, WORKSPACE_OPERATIONS } from './registry.js';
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

const ownerRequired = (reason) =>
  new AgentError({
    outcome: 'owner-required',
    code: AgentCodes.OWNER_REQUIRED,
    reason,
    stage: 'request',
  });

/** One word of a POSIX shell. */
const shellWord = (text) =>
  /^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;

/**
 * An owner that attaches from the workspace's directory or, with `project`, from
 * that directory below it.
 */
function ownerPresent(project = null) {
  const target = project == null ? '' : `--project=${shellWord(project)} `;
  return new AgentError({
    outcome: 'denied-access',
    code: AgentCodes.ACCESS_DENIED,
    reason: 'owner-present',
    stage: 'execution',
    context: project == null ? {} : { project },
    advice: `A development server or build that runs owns this project. Ask it: from the project directory, run the same command with ${target}--rev session in place of --owner standalone, --session-input and --grant, and without --rev for an operation that takes no revision: node_modules/.bin/pandamstyle-agent <operation> ${target}--rev session --input '<input>'.`,
  });
}

const closeFailed = () =>
  new AgentError({
    outcome: 'internal-error',
    code: AgentCodes.INTERNAL,
    reason: 'owner-close-failed',
    stage: 'execution',
  });

/**
 * The conditional effects of replacing a live standalone owner: its session
 * is closed and its output lease released, under `manage-session` alone
 * (AG-01.1 §3.2.2; `REPLACES_STANDALONE_OWNER` in the registry).
 */
const RETIREMENT_EFFECTS = Object.freeze([
  'closes-session',
  'releases-output-lease',
]);

/** How many replaced sessions a workspace can tell from unknown ones. */
export const PREVIOUS_SESSIONS = 64;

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
    send: (value, options) =>
      connection.request(value, {
        view: value.view === 'detail' ? 'detail' : 'compact',
        signal: options?.signal,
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
  let closing = null;
  return {
    kind: 'standalone',
    sessionId: standalone.sessionId,
    maxRequestBytes: registry.request.maxRequestBytes,
    // One process, one registry: the workspace describes its own operations.
    forwardsRegistry: false,
    closed: () => closing != null,
    async send(value, options) {
      return {
        envelope: await standalone.binding.dispatch(value, {
          capability: present(options?.capability),
          signal: options?.signal,
        }),
      };
    },
    // One close, and one result for whoever asks again.
    close: () => (closing ??= standalone.close()),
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
  // The sessions this workspace replaced or closed, by id: whether each was
  // attached or standalone. An older one is unknown again.
  const previousSessions = new Map();
  const remember = ({ sessionId, kind }) => {
    previousSessions.delete(sessionId);
    previousSessions.set(sessionId, kind);
    if (previousSessions.size > PREVIOUS_SESSIONS)
      previousSessions.delete(previousSessions.keys().next().value);
  };
  const key = Object.freeze({ revoked: () => disposed });
  const runtime = Object.freeze({ runtimeDir, env, tmpdir });

  /**
   * Whether a conditional effect of a workspace operation would happen in the
   * workspace's present state. Replacing a live standalone owner retires it.
   * A closed subject has nothing left to close, and an attached one is a
   * connection: the session behind it is its host's. Any other conditional
   * effect counts as happening, so its grant is always needed.
   */
  const happens = (effect) =>
    effect.kind !== 'session-lifecycle' ||
    !RETIREMENT_EFFECTS.includes(effect.detail) ||
    (subject != null && subject.kind === 'standalone' && !subject.closed());

  /**
   * The workspace's authority check, in its present state (§3.10, "Replacing
   * an owner"). `session.attach` and `session.open` refuse with it, and
   * `protocol.operations` reports availability with it: one function.
   */
  const missingGrantOf = (entry, grants) =>
    missingGrant(entry, grants, happens);

  /** Refuses a transition that `grants` do not allow in the present state. */
  function authorize(operation, grants) {
    const missing = missingGrantOf(own(registry.byName, operation), grants);
    if (missing == null) return;
    throw new AgentError({
      outcome: 'denied-access',
      code: AgentCodes.ACCESS_DENIED,
      reason: 'missing-grant',
      stage: 'execution',
      capability: `grant:${missing}`,
    });
  }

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
   * Makes `next` the subject. Returns the replaced session's id, or `null`
   * when there was none or it is the same session.
   *
   * The replaced subject is closed first. While that runs the workspace is
   * detached: a session-bound request is `owner-required: owner-closed`, so
   * none is served by an owner that is going away or by one that is not
   * installed yet. Then the swap and the retirement of the replaced session
   * are one synchronous step: no request can meet the new subject before the
   * old session's revisions are `stale-revision: session-changed`.
   *
   * If the close fails, nothing is installed: `next` is closed, the workspace
   * stays detached and the request is `internal-error: owner-close-failed`.
   */
  async function replaceSubject(next) {
    const previous = subject;
    if (previous != null && !previous.closed()) {
      try {
        await previous.close();
      } catch {
        await next.close().catch(() => undefined);
        throw closeFailed();
      }
    }
    if (disposed) {
      // Disposed while the replaced subject closed.
      await next.close();
      throw ownerRequired('owner-closed');
    }
    subject = next;
    previousSessions.delete(next.sessionId);
    if (previous == null || previous.sessionId === next.sessionId) return null;
    remember(previous);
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
    attach: (input, { grants }) =>
      exclusive(async () => {
        authorize('session.attach', grants);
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
    /**
     * `session.close` (AG-10.1): ends the standalone session that this
     * workspace opened. The subject stays, closed, so that the next owner
     * retires it. A session behind a bridge belongs to its host.
     */
    close: ({ sessionId }) =>
      exclusive(async () => {
        const known = subject?.sessionId === sessionId;
        const kind = known ? subject.kind : previousSessions.get(sessionId);
        if (kind === 'attached')
          throw new AgentError({
            outcome: 'denied-access',
            code: AgentCodes.ACCESS_DENIED,
            reason: 'host-session',
            stage: 'execution',
          });
        if (kind == null)
          throw new AgentError({
            outcome: 'invalid-input',
            code: AgentCodes.INVALID_REQUEST,
            reason: 'unknown-session',
            stage: 'execution',
          });
        if (known) {
          try {
            await subject.close();
          } catch {
            throw closeFailed();
          }
        }
        return { identities: null, result: { sessionId, closed: true } };
      }),
    /** `session.open` (§3.10): explicit, lease-protected standalone owner. */
    open: (input, { view, maxResponseBytes, grants }) =>
      exclusive(async () => {
        authorize('session.open', grants);
        // (1) An attachable owner is used, never doubled. Nothing has been
        // executed, and the standalone module is not even loaded. The probe
        // is `session.attach`'s own search, from the same directory, and the
        // reference is the input that reached the owner.
        const owner = await attachableOwner({ projectDir, ...runtime });
        if (owner != null)
          return {
            classified: classifyError(ownerPresent()),
            references: [
              {
                operation: 'session.attach',
                view,
                input: {
                  protocolVersions: [AGENT_PROTOCOL_VERSION],
                  ...owner,
                },
              },
            ],
          };
        const installed = discoverCompilerVersion(projectDir);
        if (
          installed.status !== 'absent' &&
          installed.version !== compilerManifest.version
        )
          throw new AgentError({
            outcome: 'unsupported-capability',
            code: AgentCodes.OPERATION_UNSUPPORTED,
            reason: 'compiler-version-mismatch',
            stage: 'bootstrap',
            capability: 'compiler-version',
          });
        // (2) to (4): the only path of the agent layer that executes a
        // configuration or creates a session.
        const { loadHostConfig, loadStandaloneConfig, openStandalone } =
          await import('./standalone.js');
        const sessionConfig =
          input.config == null
            ? await loadHostConfig({ projectDir })
            : await loadStandaloneConfig({ projectDir, config: input.config });
        // The configuration can put the root of the host below this directory,
        // where step (1) did not look and `session.attach` does not either.
        const root = canonicalPath(projectDir);
        if (
          input.config == null &&
          sessionConfig.rootDir !== root &&
          (await attachableOwner({
            projectDir: sessionConfig.rootDir,
            ...runtime,
          })) != null
        )
          throw ownerPresent(
            path
              .relative(root, sessionConfig.rootDir)
              .split(path.sep)
              .join('/'),
          );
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
    missingGrantOf,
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

  /** The request binds a revision of a session this workspace replaced. */
  const retired = (value) => {
    const bound = value.input?.rev ?? value.input?.baseRevision;
    return (
      bound != null &&
      typeof bound === 'object' &&
      previousSessions.has(bound.sessionId)
    );
  };
  const sessionChanged = (entry, value) =>
    local(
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
      WORKSPACE_OPERATIONS.includes(value.operation) ||
      (!to.forwardsRegistry && value.operation === 'protocol.operations')
    )
      return null;
    const entry = own(registry.byName, value.operation) ?? null;
    // An attached owner applies its own checks to what it receives; the
    // workspace only checks whether the tooling may talk to an owner.
    // The bridge checks cancellation when the request reaches the wire.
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
    }
    const answer = await to.send(value, options);
    if (answer.envelope == null)
      return local(entry, value, classifyError(answer.error));
    // The owner's binding has applied the whole AG-01.1 order to the
    // request: protocol, operation, capability and input schema come first.
    // Only a revision it then refuses as another session's is classified
    // here, when that session is one this workspace replaced (§3.9): the
    // agent's request is not to blame for an owner change.
    if (
      answer.envelope.outcome === 'invalid-input' &&
      answer.envelope.failure?.reason === 'foreign-identity' &&
      retired(value)
    )
      return sessionChanged(entry, value);
    return answer.envelope;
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
