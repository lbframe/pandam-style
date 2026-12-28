/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import net from 'node:net';
import fs from 'node:fs';
import { AGENT_PROTOCOL } from '../../protocol/envelope.js';
import { createAgentBinding } from '../binding.js';
import { REGISTRY } from '../registry.js';
import { buildDescriptor, nameOf } from './descriptor.js';
import {
  CANCEL_VERSION,
  CEILINGS,
  CONNECTION_LIMIT,
  consumeFrames,
  encodeFrame,
  HANDSHAKE_DEADLINE_MS,
  HOSTS,
  LIMIT_CAP,
  parseFrame,
  requestCeiling,
  selectBridgeVersion,
  validFrame,
} from './frames.js';
import { newKey, nonce, proof, sameProof } from './handshake.js';
import {
  anchoringAvailable,
  openRuntimeDir,
  runtimeDirCandidates,
} from './runtime-dir.js';

/**
 * AG-02.1 owner side (§3.4 through §3.8, §3.10).
 *
 * The bridge creates its own binding over the host's initialized session, so
 * disposing it never revokes the host's in-process binding. Its only call into
 * the agent layer is `binding.dispatch` (I2). A connection gets one capability,
 * minted here from the host's grants after the handshake; it never leaves this
 * process (I3). The output lease is not touched: the bridge starts after
 * `initialize()` and stops before `session.close()` (I1, I8).
 */

/**
 * Grants a host may give bridge connections (§3.7). `publish` is not one: the
 * host publishes its own project (AG-02.5 §5.8).
 */
export const BRIDGE_GRANTS = Object.freeze([
  'consult',
  'mutate-sources',
  'extend-design-system',
  'materialize-audit',
  'simulate',
  'run-checks',
]);

export const START_REFUSALS = Object.freeze([
  'anchoring-unavailable',
  'runtime-dir-overlap',
  'runtime-dir-unsafe',
]);

const unusable = () =>
  Object.assign(new Error('owner bridge: unusable entry'), {
    code: 'runtime-dir-unsafe',
  });

/** Resolves once `socketPath` accepts a connection, which is closed at once. */
function selfConnect(socketPath) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    socket.once('connect', () => {
      socket.destroy();
      resolve();
    });
    socket.once('error', () => reject(unusable()));
  });
}

const live = new Map();
let exitHandlerInstalled = false;
function removeLiveEntries() {
  for (const registration of live.values()) {
    try {
      registration.withdraw();
    } catch {
      /* best effort at exit */
    }
  }
}

function attempt(failures, step) {
  try {
    step();
  } catch (error) {
    failures.push(error);
  }
}

function reportFailures(failures) {
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(failures, 'Owner bridge cleanup failed.');
}

function checkOptions({
  session,
  host,
  grants,
  watchRoots,
  applySources,
  definitionFile,
  onCheckEvidence,
  hostFailure,
}) {
  if (session == null || typeof session !== 'object')
    throw new TypeError('startOwnerBridge() requires a ProjectSession.');
  if (!HOSTS.includes(host))
    throw new TypeError(`startOwnerBridge() host must be one of ${HOSTS}.`);
  if (
    !Array.isArray(grants) ||
    !grants.includes('consult') ||
    !grants.every((grant) => BRIDGE_GRANTS.includes(grant))
  )
    throw new TypeError(
      'startOwnerBridge() grants must include consult and may add mutate-sources, extend-design-system, materialize-audit, simulate or run-checks; publish, load-config and manage-session belong to the host.',
    );
  if (
    !Array.isArray(watchRoots) ||
    !watchRoots.every(
      (root) => typeof root === 'string' && root.startsWith('/'),
    )
  )
    throw new TypeError('startOwnerBridge() watchRoots are absolute paths.');
  if (applySources !== undefined && typeof applySources !== 'function')
    throw new TypeError('startOwnerBridge() applySources is a function.');
  if (
    definitionFile !== undefined &&
    (typeof definitionFile !== 'string' || !definitionFile.startsWith('/'))
  )
    throw new TypeError(
      'startOwnerBridge() definitionFile is an absolute path.',
    );
  if (onCheckEvidence !== undefined && typeof onCheckEvidence !== 'function')
    throw new TypeError('startOwnerBridge() onCheckEvidence is a function.');
  if (hostFailure !== undefined && typeof hostFailure !== 'function')
    throw new TypeError('startOwnerBridge() hostFailure is a function.');
}

/**
 * The promise can be withdrawn synchronously even while starting. Withdrawal
 * unlinks this registration's entries and fences later writes; only close
 * releases the listener, accepted connections and binding.
 */
export function startOwnerBridge(options) {
  const registration = {
    withdrawn: false,
    removeEntries: null,
    withdraw() {
      registration.withdrawn = true;
      const failures = [];
      registration.removeEntries?.(failures);
      reportFailures(failures);
    },
  };
  return Object.assign(start(options, registration), {
    withdraw: registration.withdraw,
  });
}

async function start(
  {
    session,
    host,
    grants = ['consult'],
    watchRoots = [],
    runtimeDir = null,
    registry = REGISTRY,
    candidateLimits,
    applySources,
    definitionFile,
    checks,
    onCheckEvidence,
    hostFailure,
  } = {},
  registration,
) {
  checkOptions({
    session,
    host,
    grants,
    watchRoots,
    applySources,
    definitionFile,
    onCheckEvidence,
    hostFailure,
  });
  if (!anchoringAvailable())
    return { started: false, reason: 'anchoring-unavailable' };

  const binding = await createAgentBinding({
    session,
    initialize: false,
    registry,
    candidateLimits,
    applySources,
    definitionFile,
    checks,
    onCheckEvidence,
    hostFailure,
    owner: { kind: 'attached', host },
  });
  const status = await binding.dispatch(
    { protocolVersion: 1, operation: 'session.status', input: {} },
    { capability: binding.mintCapability({ grants: ['consult'] }) },
  );
  const withdrawn = { started: false, reason: 'withdrawn' };
  if (registration.withdrawn) {
    await binding.dispose();
    return withdrawn;
  }
  if (status.outcome !== 'success' || status.result?.initialized !== true) {
    await binding.dispose();
    throw new TypeError(
      'startOwnerBridge() requires an initialized, open session.',
    );
  }
  const limits = Object.freeze({
    maxRequestBytes: registry.request.maxRequestBytes,
    compact: registry.views.compact.maxResponseBytes,
    detail: registry.views.detail.maxResponseBytes,
  });
  if (Object.values(limits).some((value) => value > LIMIT_CAP)) {
    await binding.dispose();
    throw new TypeError(
      `startOwnerBridge() limits exceed the bridge bound ${LIMIT_CAP}.`,
    );
  }

  const { rootDir, outDir } = binding.paths();
  const candidate = runtimeDir ?? runtimeDirCandidates()[0];
  const opened = openRuntimeDir(candidate, {
    create: true,
    protectedRoots: [rootDir, outDir, ...watchRoots],
  });
  if (opened.refused != null) {
    await binding.dispose();
    return {
      started: false,
      reason: START_REFUSALS.includes(opened.refused)
        ? opened.refused
        : 'runtime-dir-unsafe',
    };
  }
  const dir = opened.handle;
  const name = nameOf(rootDir, outDir);
  const files = {
    json: `${name}.json`,
    key: `${name}.key`,
    sock: `${name}.sock`,
  };
  const sessionId = binding.sessionId;
  const sockets = new Set();
  // Every accepted socket, refused ones included: `close()` destroys them all,
  // so a refused peer that never closes cannot hold `server.close()` open.
  const accepted = new Set();
  let closing = false;
  let server = null;
  let liveKey = null;
  const key = newKey();
  const entries = new Set();
  function removeEntry(file) {
    if (!entries.has(file)) return;
    dir.remove(file);
    entries.delete(file);
  }
  registration.removeEntries = (failures) => {
    for (const file of [files.json, files.key, files.sock])
      attempt(failures, () => removeEntry(file));
  };

  async function releaseResources() {
    const failures = [];
    attempt(failures, () => removeEntry(files.json));
    attempt(failures, () => removeEntry(files.key));
    for (const socket of accepted) attempt(failures, () => socket.destroy());
    if (server != null) {
      try {
        await new Promise((resolve, reject) =>
          server.close((error) => (error == null ? resolve() : reject(error))),
        );
      } catch (error) {
        failures.push(error);
      }
    }
    attempt(failures, () => removeEntry(files.sock));
    registration.removeEntries = null;
    if (liveKey != null) {
      live.delete(liveKey);
      liveKey = null;
    }
    attempt(failures, () => dir.close());
    try {
      await binding.dispose();
    } catch (error) {
      failures.push(error);
    }
    return failures;
  }

  function onConnection(socket) {
    if (closing) {
      socket.destroy();
      return;
    }
    accepted.add(socket);
    socket.once('close', () => accepted.delete(socket));
    if (sockets.size >= CONNECTION_LIMIT) {
      // A refused peer cannot hold the socket: drain what it sends, and
      // destroy the socket once the refusal is flushed.
      socket.on('error', () => socket.destroy());
      socket.resume();
      socket.end(
        encodeFrame({
          t: 'error',
          seq: null,
          outcome: 'owner-required',
          reason: 'owner-busy',
        }),
        () => socket.destroy(),
      );
      return;
    }
    sockets.add(socket);
    const sn = nonce();
    let state = 'hello';
    let cn = null;
    let nextSeq = 1;
    let capability = null;
    let version = null;
    // The request being served, and the last one that the client gave up on.
    let active = null;
    let cancelled = 0;
    const timer = setTimeout(() => {
      if (state !== 'ready') socket.destroy();
    }, HANDSHAKE_DEADLINE_MS);
    socket.once('close', () => {
      sockets.delete(socket);
      clearTimeout(timer);
      active?.abort();
    });
    socket.on('error', () => socket.destroy());
    const fail = (outcome, reason, seq = null) => {
      if (state === 'closed') return;
      state = 'closed';
      consumer.stop();
      active?.abort();
      // Flushed, then destroyed: a failed peer frees its slot at once.
      socket.end(encodeFrame({ t: 'error', seq, outcome, reason }), () =>
        socket.destroy(),
      );
    };
    const handshakeFailure = () =>
      fail(
        'invalid-input',
        state === 'ready' ? 'malformed-frame' : 'malformed-handshake',
      );

    async function onFrame(body) {
      const frame = parseFrame(body);
      if (state === 'hello') {
        if (
          frame?.t === 'hello' &&
          validFrame('hello', frame) &&
          selectBridgeVersion(frame.bridge) == null
        )
          return fail('unsupported-capability', 'protocol-version');
        if (!validFrame('hello', frame)) return handshakeFailure();
        cn = frame.cn;
        version = selectBridgeVersion(frame.bridge);
        state = 'auth';
        socket.write(
          encodeFrame({
            t: 'challenge',
            bridge: version,
            sn,
            sessionId,
            proof: proof(key, 'server', name, cn, sn, sessionId),
          }),
        );
        return;
      }
      if (state === 'auth') {
        if (!validFrame('auth', frame)) return handshakeFailure();
        if (
          !sameProof(frame.proof, proof(key, 'client', name, cn, sn, sessionId))
        )
          return fail('denied-access', 'authentication-failed');
        if (binding.revoked()) return fail('owner-required', 'owner-closed');
        capability = binding.mintCapability({ grants });
        const current = await binding.dispatch(
          { protocolVersion: 1, operation: 'session.status', input: {} },
          { capability },
        );
        if (current.outcome !== 'success' || socket.destroyed)
          return fail('owner-required', 'owner-closed');
        const ready = {
          t: 'ready',
          identities: current.identities,
          grants: [...grants],
          limits,
        };
        if (!validFrame('ready', ready))
          return fail('owner-required', 'owner-closed');
        state = 'ready';
        clearTimeout(timer);
        socket.write(encodeFrame(ready));
        return;
      }
      if (state !== 'ready') return;
      const keys =
        frame != null && typeof frame === 'object' ? Object.keys(frame) : [];
      if (
        frame == null ||
        typeof frame !== 'object' ||
        Array.isArray(frame) ||
        keys.length !== 3 ||
        frame.t !== 'request' ||
        frame.seq !== nextSeq ||
        frame.request == null ||
        typeof frame.request !== 'object' ||
        Array.isArray(frame.request)
      )
        return fail('invalid-input', 'malformed-frame');
      const seq = nextSeq;
      nextSeq += 1;
      if (binding.revoked()) return fail('owner-required', 'owner-closed', seq);
      active = new AbortController();
      if (cancelled === seq) active.abort();
      const envelope = await binding.dispatch(frame.request, {
        capability,
        signal: active.signal,
      });
      active = null;
      if (socket.destroyed || state !== 'ready') return;
      // The session closed while the request waited: the agent meets an owner
      // that is gone, not an authority decision (§3.10).
      if (
        binding.revoked() &&
        envelope.outcome === 'denied-access' &&
        envelope.failure?.reason === 'revoked'
      )
        return fail('owner-required', 'owner-closed', seq);
      if (envelope.protocol !== AGENT_PROTOCOL)
        return fail('owner-required', 'owner-closed', seq);
      socket.write(encodeFrame({ t: 'response', seq, envelope }));
    }

    // A cancellation can name the request being served, the one just received,
    // or one whose answer it crossed on the wire. Each request has at most one.
    function onCancel(body) {
      const frame = parseFrame(body);
      if (
        !validFrame('cancel', frame) ||
        frame.seq > nextSeq ||
        frame.seq <= cancelled
      )
        return false;
      cancelled = frame.seq;
      if (frame.seq === nextSeq - 1) active?.abort();
      return true;
    }

    const consumer = consumeFrames(socket, {
      cancelOf: () =>
        state === 'ready' && version >= CANCEL_VERSION ? onCancel : null,
      ceiling: () =>
        state === 'hello'
          ? CEILINGS.hello
          : state === 'auth'
            ? CEILINGS.auth
            : requestCeiling(limits.maxRequestBytes),
      onFrame,
      onViolation: (reason) =>
        reason === 'malformed-frame'
          ? handshakeFailure()
          : fail('invalid-input', reason),
    });
  }

  try {
    const { dev, ino } = fs.fstatSync(dir.fd, { bigint: true });
    const slot = `${dev}:${ino}:${name}`;
    // Keep the slot even after withdrawal. Node still unlinks its socket
    // path on close, which must not remove a replacement's socket.
    if (live.has(slot)) throw unusable();
    for (const file of [files.json, files.key, files.sock]) dir.remove(file);
    live.set(slot, registration);
    liveKey = slot;
    if (!exitHandlerInstalled) {
      exitHandlerInstalled = true;
      process.on('exit', removeLiveEntries);
    }
    entries.add(files.key);
    dir.write(files.key, key.text);
    if (registration.withdrawn) {
      await releaseResources();
      return withdrawn;
    }
    dir.recheck();
    server = net.createServer(onConnection);
    entries.add(files.sock);
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      server.once('error', onError);
      server.listen(dir.path(files.sock), () => {
        server.off('error', onError);
        resolve();
      });
    });
    // The bound socket's mode follows the umask: set and verify it (R1).
    if (!registration.withdrawn) {
      dir.secureSocket(files.sock);
      // Before advertising, the owner checks it can use what it created: it
      // reads its key back and connects to its own endpoint.
      if (
        dir.read(files.key, CEILINGS.key).bytes?.toString('latin1') !== key.text
      )
        throw unusable();
      await selfConnect(dir.path(files.sock)).catch((error) => {
        if (!registration.withdrawn) throw error;
      });
    }
    if (!registration.withdrawn) {
      const descriptorText = JSON.stringify(
        buildDescriptor({
          projectId: binding.projectId,
          sessionId,
          rootDir,
          outDir,
          keyText: key.text,
          host,
        }),
      );
      entries.add(files.json);
      dir.write(files.json, descriptorText);
      if (
        dir.read(files.json, CEILINGS.descriptor).bytes?.toString('utf8') !==
        descriptorText
      )
        throw unusable();
    }
  } catch (error) {
    closing = true;
    await releaseResources();
    if (registration.withdrawn) return withdrawn;
    return {
      started: false,
      reason:
        error?.code === 'runtime-dir-overlap'
          ? 'runtime-dir-overlap'
          : 'runtime-dir-unsafe',
    };
  }

  let closePromise = null;
  return Object.freeze({
    started: true,
    sourceRecovery: binding.sourceRecovery,
    name,
    sessionId,
    close() {
      if (closePromise != null) return closePromise;
      closing = true;
      closePromise = Promise.resolve().then(async () => {
        reportFailures(await releaseResources());
      });
      return closePromise;
    },
  });
}
