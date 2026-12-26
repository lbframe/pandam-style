/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { capture, captureTimeout } from './agent-packed-capture.mjs';
import { digestIdentities } from './agent-packed-discovery-recorder.mjs';
import { assertNoWrites, observe } from './agent-packed-no-writes.mjs';
import { assertEnvelope } from './agent-packed-output.mjs';
import compiler from '../../../../.pms-test-support/compiler-inspection.cjs';

const preload = new URL(
  './agent-packed-discovery-recorder.mjs',
  import.meta.url,
);
const ownerModes = [undefined, 'none', 'attach', 'standalone'];
// F-none holds almost half of the calls. Its two halves share no state, so each
// gets a fixture of its own. The other fixtures run both halves on one owner.
const matrices = [
  ['F-none', ['workspace']],
  ['F-none', ['session']],
  ['F-live', ['workspace', 'session']],
  ['F-dead', ['workspace', 'session']],
  ['F-lease', ['workspace', 'session']],
];
// Every matrix owns its project, runtime, temporary directory, traces, owner
// and lease. A fixed limit keeps one CPU of four free for the owners.
const concurrentMatrices = 3;
const quietMs = 25;
const observerOptions = { witnessEveryDirectory: true };
const discoverInput = {
  include: [
    'versions',
    'hosts',
    'config-files',
    'roots',
    'artifacts',
    'owners',
  ],
};
const configName = 'pandamstyle.config.js';
const requestedConfig = 't31-open.cjs';
const statusOperation = 'session.status';
const auditOperation = 'audit.materialize';
const plannedOperation = 'session.apply-changes';
const unknownOperation = 't31.unregistered';
const effectControls = [
  'config',
  'spawn',
  'spawn-sync',
  'worker',
  'lease',
  'write',
];
const processEffects = new Set([
  'spawn',
  'spawnSync',
  'execSync',
  'execFileSync',
  'PROCESSWRAP',
  'WORKER',
  'listen',
]);
const routeEvents = new Set([
  'workspace',
  'mint-capability',
  'dispatch',
  'answer',
  'connect',
]);
const controlChecks = {
  config: ['config'],
  dispatch: ['path'],
  forward: ['path', 'owner'],
  grant: ['grants'],
  lease: ['path'],
  spawn: ['path'],
  'spawn-sync': ['path'],
  worker: ['path'],
  write: ['write'],
};
const ownerCode = `
  import assert from 'node:assert/strict';
  import { once } from 'node:events';
  import path from 'node:path';
  import { pathToFileURL } from 'node:url';
  import { createProjectSession } from '@pandamstyle/compiler';
  import { startOwnerBridge } from '@pandamstyle/compiler/agent';
  import { startupPeerClosed } from ${JSON.stringify(preload.href)};
  const [fixture, rootDir] = process.argv.slice(1);
  const { default: config } = await import(pathToFileURL(process.env.PMS_DISCOVERY_CONFIG));
  const { default: definition } = await import(pathToFileURL(path.resolve(rootDir, config.definition)));
  const session = createProjectSession({ rootDir, definition, roots: config.roots, outDir: config.outDir });
  let owner;
  try {
    await session.initialize();
    if (fixture !== 'F-lease') {
      owner = await startOwnerBridge({ session, host: 'vite', grants: ['consult'] });
      assert.equal(owner.started, true);
      // The bridge connects to itself before advertising. Its client can
      // finish before the recorder sees the server side close. No CLI runs
      // until we report readiness, bounded by startOwner's existing timeout.
      await startupPeerClosed;
    }
    const stopping = Promise.race([once(process, 'message'), once(process, 'disconnect')]);
    const { revision } = await session.current();
    let identities;
    let status;
    if (fixture !== 'F-lease' || process.env.PMS_DISCOVERY_REFERENCE) {
      // Take the reference at the Project Service boundary, before any client
      // connects. The private hook reads the initialized revision in one step.
      const key = Object.getOwnPropertySymbols(session).find(
        (symbol) => symbol.description === 'pandamstyle.agentSessionHooks',
      );
      assert.ok(key);
      const { identities: current, value } = await session[key].status();
      assert.deepEqual(current.revision, revision);
      assert.ok(current.designSystem);
      assert.ok(current.discovery);
      assert.equal(current.lastValidDesignSystem, null);
      identities = {
        projectId: session.projectId,
        sessionId: session.sessionId,
        revision,
        designSystem: current.designSystem,
        discovery: current.discovery,
      };
      status = value;
      assert.deepEqual(status, {
        initialized: true,
        generationId: null,
        publishedRevision: null,
        validity: 'not-validated',
        candidate: null,
      });
    }
    process.send({ sessionId: session.sessionId, name: owner?.name ?? null, identities, status });
    await stopping;
  } finally {
    await owner?.close();
    await session.close();
    if (process.connected) process.disconnect();
  }
`;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const digest = (value) => sha256(JSON.stringify(value));

function frame(operation, input, requestId) {
  return {
    operation,
    protocolVersion: 1,
    ...(requestId == null ? {} : { requestId }),
    input,
  };
}

function records(file) {
  return fs
    .readFileSync(file, 'utf8')
    .trimEnd()
    .split('\n')
    .filter(Boolean)
    .map(JSON.parse);
}

function expectTrace(actual, expected, label) {
  assert(isDeepStrictEqual(actual, expected), label);
}

function leaseInodes(address) {
  return fs
    .readFileSync('/proc/net/unix', 'utf8')
    .split('\n')
    .filter((line) => line.endsWith(' ' + address))
    .map((line) => line.trim().split(/\s+/)[6]);
}

async function startOwner(fixture, project, env, trace) {
  const owner = spawn(
    process.execPath,
    ['--input-type=module', '--eval', ownerCode, fixture, project],
    {
      env: {
        ...process.env,
        ...env,
        PMS_DISCOVERY_ROLE: 'owner',
        PMS_DISCOVERY_TRACE: trace,
      },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    },
  );
  const exited = once(owner, 'exit');
  const pid = owner.pid;
  const stop = async (abrupt = false) => {
    const timer = setTimeout(() => owner.kill('SIGKILL'), captureTimeout);
    try {
      if (owner.exitCode == null && owner.signalCode == null) {
        if (abrupt || !owner.connected) owner.kill('SIGKILL');
        else owner.send('stop');
      }
      const status = await exited;
      assert.deepEqual(
        status,
        abrupt ? [null, 'SIGKILL'] : [0, null],
        `${fixture}: fixture exit`,
      );
    } finally {
      clearTimeout(timer);
    }
  };
  const timeout = AbortSignal.timeout(captureTimeout);
  try {
    const ready = await Promise.race([
      once(owner, 'message', { signal: timeout }).then(([message]) => message),
      exited.then(() =>
        assert.fail(`${fixture}: fixture exited before readiness`),
      ),
    ]);
    assert.equal(typeof ready.sessionId, 'string', fixture);
    return { ...ready, pid, owner, stop };
  } catch (error) {
    owner.kill('SIGKILL');
    await exited;
    throw error;
  }
}

function assertFixture(fixture, env, lease, owner) {
  const advertised = fixture === 'F-live' || fixture === 'F-dead';
  const run = path.join(env.XDG_RUNTIME_DIR, 'pandamstyle');
  const entries = fs.existsSync(run) ? fs.readdirSync(run).sort() : [];
  assert.deepEqual(
    entries,
    advertised
      ? ['json', 'key', 'sock'].map((extension) => `${owner.name}.${extension}`)
      : [],
    fixture,
  );
  let descriptor = null;
  if (advertised) {
    descriptor = JSON.parse(
      fs.readFileSync(path.join(run, owner.name + '.json'), 'utf8'),
    );
    assert.equal(descriptor.sessionId, owner.sessionId, fixture);
    assert.equal(descriptor.owner.pid, owner.pid, fixture);
    assert.equal(descriptor.owner.host, 'vite', fixture);
    assert.equal(descriptor.endpoint, owner.name + '.sock', fixture);
    assert(
      fs.lstatSync(path.join(run, owner.name + '.sock')).isSocket(),
      fixture,
    );
  }
  const alive = fixture === 'F-live' || fixture === 'F-lease';
  assert.equal(
    leaseInodes(lease).length,
    Number(alive),
    `${fixture}: preinstalled lease`,
  );
  if (owner)
    assert.equal(owner.owner.signalCode, alive ? null : 'SIGKILL', fixture);
  if (alive) assert.equal(owner.owner.exitCode, null, fixture);
  return descriptor;
}

function discoveryFacts(project, projectFixture) {
  // The packed test installs core and the extracted compiler two levels
  // above the project copy. It installs none of the adapters there.
  const modules = path.join(path.dirname(projectFixture), 'node_modules');
  const installed = ['@pandamstyle/core', '@pandamstyle/compiler'];
  const packages = installed.map((name) => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(modules, name, 'package.json'), 'utf8'),
    );
    assert.equal(manifest.name, name);
    return { name, status: 'observed', version: manifest.version, ancestor: 2 };
  });
  for (const host of ['vite', 'next', 'rsbuild'])
    packages.push({
      name: '@pandamstyle/' + host,
      status: 'absent',
      version: null,
      ancestor: null,
    });

  // The fixture declares no host or adapter and has no host config.
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8')),
    { type: 'commonjs' },
    'Discovery fixture manifest',
  );
  return {
    versions: { label: 'observed', packages },
    hosts: {
      label: 'observed',
      manifest: 'observed',
      entries: ['vite', 'rsbuild', 'next'].map((host) => ({
        host,
        dependency: false,
        adapter: false,
        configFiles: 0,
      })),
    },
  };
}

function assertDiscovery(envelope, fixture, config, owner, facts) {
  assert.deepEqual(envelope.identities, {});
  const result = envelope.result;
  assert.equal(result.kind, 'pandamstyle-agent-discovery');
  assert.equal(result.version, 1);
  assert.deepEqual(
    result.versions,
    facts.versions,
    fixture + ': discover versions',
  );
  assert.deepEqual(result.hosts, facts.hosts, fixture + ': discover hosts');
  assert.deepEqual(result.roots, {
    label: 'unknown',
    reason: 'requires-config',
  });
  assert.deepEqual(result.artifacts, {
    label: 'unknown',
    reason: 'requires-config',
    outDir: '.pandamstyle',
    directory: false,
    generationId: null,
    publishedBy: null,
    freshness: null,
  });
  assert.deepEqual(result['config-files'], {
    label: 'observed',
    reason: null,
    interpreted: false,
    files: [
      {
        path: configName,
        role: 'pandamstyle',
        status: 'observed',
        bytes: config.length,
        sha256: sha256(config),
      },
    ],
  });
  const entries = owner
    ? [
        {
          rootDepth: 0,
          outDir: owner.outDir,
          host: 'vite',
          createdAt: owner.createdAt,
        },
      ]
    : [];
  assert.deepEqual(
    result.owners,
    {
      label: 'advertised',
      verified: false,
      absenceProvesNoWriter: false,
      runtimeDir: owner ? 'usable' : 'absent',
      entries,
      total: entries.length,
      truncated: false,
      invalid: 0,
    },
    fixture,
  );
}

function assertOperationDescriptions(result, label) {
  // Use declarations from the inspection bundle, independent of the packed
  // renderer that supplied the CLI and bridge results.
  const { entries, views } = compiler.REGISTRY;
  const fields = ({ name, requires, effects }) => ({ name, requires, effects });
  assert.equal(result.page.total, entries.length, label);
  assert.deepEqual(
    result.page.records.map(fields),
    entries.slice(0, views.compact.pageLimit).map(fields),
    label + ': operation requirements and effects',
  );
}

function assertDirectAttach(envelope, owner, requestId, label) {
  assert.equal(envelope.requestId, requestId, label);
  if (!owner) {
    assert.deepEqual(envelope.identities, {}, label);
    assert.equal(envelope.result, null, label);
    assert.equal(
      envelope.failure.retry,
      'after-refresh',
      label + ': failure retry',
    );
    assert.equal(
      envelope.failure.stage,
      'execution',
      label + ': failure stage',
    );
    return;
  }
  assert.deepEqual(
    envelope.identities,
    owner.identities,
    label + ': Project Service identities',
  );
  assert.deepEqual(
    envelope.result,
    {
      identities: owner.identities,
      granted: ['consult'],
      previousSessionId: null,
    },
    label,
  );
}

function ownerRequiredContract(operation, reason) {
  return {
    status: 27,
    operation,
    outcome: 'owner-required',
    reason,
    code: 'PMS_OWNER_REQUIRED',
    stage: 'execution',
    retry: 'after-refresh',
    capability: null,
  };
}

function refusalContract(operation, planned, attachReason) {
  // AG-02.5 §5.5 and §6 (S4–S8), AG-01.1 §3.5–3.9.
  if (attachReason != null)
    return ownerRequiredContract('session.attach', attachReason);
  if (operation === planned.name)
    return {
      status: 22,
      operation,
      outcome: 'unsupported-capability',
      reason: 'planned',
      code: 'PMS_OPERATION_UNSUPPORTED',
      stage: 'request',
      retry: 'never',
      capability: `op:${operation}`,
      owner: planned.owner,
    };
  return {
    status: 20,
    outcome: 'invalid-input',
    reason: 'unknown-operation',
    code: 'PMS_UNKNOWN_OPERATION',
    stage: 'request',
    retry: 'never',
    capability: null,
  };
}

function assertRefusal(envelope, expected, identities, requestId, label) {
  assert.equal(envelope.requestId, requestId, `${label}: request ID`);
  assert.deepEqual(envelope.identities, identities, `${label}: identities`);
  assert.deepEqual(
    envelope.failure,
    {
      stage: expected.stage,
      reason: expected.reason,
      precondition: null,
      capability: expected.capability,
      retry: expected.retry,
    },
    `${label}: failure details`,
  );
  assert.equal(envelope.diagnostics.length, 1, `${label}: diagnostics`);
  const { code, severity, phase, rule, context, revision } =
    envelope.diagnostics[0];
  assert.deepEqual(
    { code, severity, phase, rule, context, revision },
    {
      code: expected.code,
      severity: 'error',
      phase: 'agent',
      rule: `agent.${expected.outcome}`,
      context: {
        reason: expected.reason,
        ...(expected.owner == null ? {} : { owner: expected.owner }),
      },
      revision: null,
    },
    `${label}: diagnostic details`,
  );
  assert.equal(envelope.result, null, label);
  assert.equal(envelope.diagnosticsTotal, 1, label);
  assert.equal(envelope.diagnosticsTruncated, false, label);
  assert.deepEqual(envelope.references, expected.references ?? [], label);
  assertCompactEnvelope(envelope, label);
}

function assertCompactEnvelope(envelope, label) {
  assert.deepEqual(envelope.withheld, [], label);
  assert.equal(envelope.page, null, label);
  assert.equal(envelope.view, 'compact', label);
  const { maxResponseBytes, floor, frameMax } = compiler.REGISTRY.views.compact;
  assert.deepEqual(
    envelope.limits,
    {
      maxResponseBytes,
      floor,
      frameMax,
      responseBytes: Buffer.byteLength(JSON.stringify(envelope)),
    },
    `${label}: response limits`,
  );
}

function assertRefusalContentControls(
  envelope,
  expected,
  identities,
  requestId,
  label,
) {
  const { failure, limits } = envelope;
  const [diagnostic] = envelope.diagnostics;
  const mutations = [
    ['request ID', { requestId: 'different-request' }],
    ['identities', { identities: { ...identities, projectId: 'other' } }],
    ['failure details', { failure: { ...failure, stage: 'bootstrap' } }],
    ['failure details', { failure: { ...failure, retry: 'same-request' } }],
    ['failure details', { failure: { ...failure, capability: 'op:other' } }],
    [
      'diagnostic details',
      { diagnostics: [{ ...diagnostic, context: { reason: 'wrong' } }] },
    ],
    ['response limits', { limits: { ...limits, responseBytes: 0 } }],
  ];
  for (const [field, change] of mutations) {
    assert.throws(
      () =>
        assertRefusal(
          { ...envelope, ...change },
          expected,
          identities,
          requestId,
          label,
        ),
      (error) =>
        error.code === 'ERR_ASSERTION' &&
        error.message.split('\n', 1)[0] === `${label}: ${field}`,
      label,
    );
  }
}

async function captureDiscovery(
  executable,
  args,
  options,
  ownerProcess,
  closeIdentity,
  label,
) {
  const closed = Promise.withResolvers();
  const onMessage = (message) => {
    if (
      message?.peerClosed &&
      (closeIdentity.requestId == null
        ? message.sessionId === closeIdentity.sessionId
        : message.requestId === closeIdentity.requestId)
    )
      closed.resolve();
  };
  ownerProcess?.on('message', onMessage);
  let timeout;
  try {
    const result = await capture(executable, args, options);
    if (ownerProcess) {
      timeout = setTimeout(
        () => closed.reject(new Error(label + ': missing owner peer-closed')),
        captureTimeout,
      );
      await closed.promise;
    }
    await delay(quietMs);
    return result;
  } finally {
    clearTimeout(timeout);
    ownerProcess?.off('message', onMessage);
  }
}

function assertClient(
  { cli, pid, executable, frames, socket, envelope, owner },
  label,
) {
  assert(
    cli.every((entry) => entry.pid === pid),
    `${label}: client PID`,
  );
  const events = cli.map(({ event }) => event);
  const effects = events.filter(([kind]) => !routeEvents.has(kind));
  const start = ['preload', path.resolve(executable)];
  const interrupt = ['signal-listener', 'SIGINT'];
  const terminate = ['signal-listener', 'SIGTERM'];
  assert(
    isDeepStrictEqual(effects, [start, interrupt, terminate]) ||
      isDeepStrictEqual(effects, [start, terminate, interrupt]),
    `${label}: client process, worker, socket or signal effect`,
  );
  const dispatches = events
    .filter(([kind]) => routeEvents.has(kind))
    .map((event) => (event[0] === 'mint-capability' ? [event[0]] : event));
  const route = [];
  if (frames.length) route.push(['workspace'], ['mint-capability']);
  for (const [index, request] of frames.entries()) {
    route.push(['dispatch', request]);
    if (index === 0 && socket) route.push(['connect', socket]);
    const final = index === frames.length - 1;
    route.push([
      'answer',
      request.operation,
      final ? envelope.outcome : 'success',
      final
        ? digest(envelope)
        : {
            identities: digestIdentities(owner.identities),
            grants: ['consult'],
          },
    ]);
  }
  expectTrace(dispatches, route, `${label}: client dispatch path`);
}

function assertWire(wire, owner, request, direct, envelope, label) {
  assert(
    wire.every(({ pid }) => pid === owner?.pid),
    `${label}: owner PID`,
  );
  const expected =
    request || direct
      ? [
          ['accept'],
          ['received', 'hello'],
          ['sent', 'challenge'],
          ['received', 'auth'],
          [
            'sent',
            'ready',
            owner.sessionId,
            ['consult'],
            digestIdentities(owner.identities),
          ],
          ...(request
            ? [
                ['received', 'request', 1, request],
                ['sent', 'response', 1, digest(envelope)],
              ]
            : []),
          ['peer-closed'],
        ]
      : [];
  const actual = wire.map(({ event }) => event);
  const summary = actual.map(([kind, type]) =>
    typeof type === 'string' ? `${kind}/${type}` : kind,
  );
  const changed = expected.flatMap((entry, index) =>
    isDeepStrictEqual(entry, actual[index]) ? [] : [index],
  );
  expectTrace(
    actual,
    expected,
    `${label}: owner wire path (${summary.join(', ')}, differs at ${changed.join(', ')})`,
  );
}

function assertControl(control, operation, cli, wire, lease, label) {
  const effect = cli
    .map(({ event }) => event)
    .filter(([kind]) => processEffects.has(kind));
  const command = [process.execPath, '-e', ''];
  const expected = {
    lease: [['listen', '\0' + lease.slice(1)]],
    spawn: [['PROCESSWRAP'], ['spawn', process.execPath, command, true]],
    'spawn-sync': [['spawnSync', process.execPath, command.slice(1)]],
    worker: [['WORKER']],
  };
  expectTrace(
    effect,
    expected[control] ?? [],
    `${label}: planted process effect`,
  );
  if (control === 'dispatch' || control === 'forward') {
    const operations = cli
      .filter(({ event }) => event[0] === 'dispatch')
      .map(({ event }) => event[1].operation);
    assert.deepEqual(
      operations,
      control === 'dispatch'
        ? ['session.attach', 'protocol.operations']
        : ['session.attach', operation, operation],
      label,
    );
  }
  if (control === 'forward') {
    const requests = wire
      .filter(({ event }) => event[1] === 'request')
      .map(({ event }) => event);
    assert.equal(requests.length, 2, label);
    assert.equal(requests[0][2], 1, label);
    expectTrace(
      requests[1],
      ['received', 'request', 2, requests[0][3]],
      `${label}: repeated wire request`,
    );
  }
}

function openContract(mode, fixture, client) {
  const operation = 'session.open';
  if (mode === 'attach')
    return {
      status: 20,
      outcome: 'invalid-input',
      reason: 'schema-enum',
      transport: client.invalidTransportRequest('schema-enum', [
        'argv',
        'owner',
      ]),
    };
  if (mode !== 'standalone')
    return {
      operation,
      status: 23,
      outcome: 'denied-access',
      reason: 'missing-grant',
      stage: 'request',
      capability: 'grant:load-config',
    };
  if (fixture === 'F-live' || fixture === 'F-lease')
    return {
      operation,
      status: 23,
      outcome: 'denied-access',
      reason: fixture === 'F-live' ? 'owner-present' : 'output-owned',
      stage: fixture === 'F-live' ? 'execution' : 'bootstrap',
      capability: null,
    };
  return { operation, status: 0, outcome: 'success' };
}

function statusContract(mode, fixture, client) {
  if (mode === 'standalone') {
    const opening = openContract(mode, fixture, client);
    if (opening.status !== 0) return opening;
  } else if (mode === 'none') {
    return {
      ...ownerRequiredContract(statusOperation, 'owner-absent'),
      stage: 'request',
    };
  } else if (fixture !== 'F-live') {
    return ownerRequiredContract(
      'session.attach',
      fixture === 'F-dead' ? 'owner-unreachable' : 'owner-absent',
    );
  }
  return { operation: statusOperation, status: 0, outcome: 'success' };
}

function assertStatusPayload(
  envelope,
  expected,
  request,
  project,
  owner,
  mode,
  label,
) {
  if (expected.operation === 'session.open') {
    assertOpenPayload(envelope, expected, request, project, owner, label);
    return;
  }
  if (expected.status !== 0) {
    assertRefusal(envelope, expected, {}, request.requestId, label);
    return;
  }
  const { sessionId } = envelope.identities;
  let identities = owner.identities;
  if (mode === 'standalone') {
    assert(typeof sessionId === 'string' && sessionId.length > 0, label);
    assert.notEqual(
      sessionId,
      owner.sessionId,
      `${label}: reused fixture session`,
    );
    identities = {
      ...identities,
      sessionId,
      revision: { ...identities.revision, sessionId },
    };
  }
  assert.equal(envelope.requestId, request.requestId, `${label}: request ID`);
  assert.deepEqual(
    envelope.identities,
    identities,
    `${label}: Project Service identities`,
  );
  assert.deepEqual(
    envelope.result,
    {
      ...owner.status,
      owner:
        mode === 'standalone'
          ? { kind: 'standalone', host: null }
          : { kind: 'attached', host: 'vite' },
      hostFailure: null,
    },
    `${label}: Project Service status`,
  );
  assert.equal(envelope.failure, null, label);
  assert.deepEqual(envelope.diagnostics, [], label);
  assert.equal(envelope.diagnosticsTotal, 0, label);
  assert.equal(envelope.diagnosticsTruncated, false, label);
  assert.deepEqual(envelope.references, [], label);
  assertCompactEnvelope(envelope, label);
}

function assertOpenPayload(envelope, expected, request, project, owner, label) {
  const { identities, failure, references } = envelope;
  const outDir = path.join(project, 'generated');
  if (expected.status === 20) {
    assert.deepEqual(envelope, expected.transport, label);
    assert.equal(envelope.requestId, undefined, label);
    assert.deepEqual(
      envelope.diagnostics.map(({ context }) => context),
      [{ reason: 'schema-enum', path: ['argv', 'owner'] }],
      `${label}: owner argument`,
    );
    return;
  }
  if (
    expected.reason === 'missing-grant' ||
    expected.reason === 'owner-present'
  ) {
    assertRefusal(
      envelope,
      {
        ...expected,
        code: 'PMS_ACCESS_DENIED',
        retry: 'never',
        references:
          expected.reason === 'owner-present'
            ? [
                {
                  operation: 'session.attach',
                  view: 'compact',
                  input: {
                    protocolVersions: [1],
                    projectId: owner.identities.projectId,
                    outDir: path.relative(project, outDir),
                  },
                },
              ]
            : [],
      },
      {},
      request.requestId,
      label,
    );
    return;
  }

  assert.equal(envelope.requestId, request.requestId, `${label}: request ID`);
  assert.deepEqual(references, [], `${label}: references`);
  const sessionId = identities.sessionId;
  assert(
    typeof sessionId === 'string' && sessionId.length > 0,
    `${label}: session ID`,
  );
  assert.notEqual(
    sessionId,
    owner.sessionId,
    `${label}: session reused fixture owner`,
  );
  assert.equal(
    envelope.diagnosticsTruncated,
    false,
    `${label}: diagnostics truncated`,
  );
  if (expected.reason === 'output-owned') {
    assert.deepEqual(
      identities,
      { projectId: project, sessionId },
      `${label}: bootstrap identities`,
    );
    assert.deepEqual(
      failure,
      {
        stage: 'bootstrap',
        reason: 'output-owned',
        precondition: null,
        capability: null,
        retry: 'never',
      },
      `${label}: failure details`,
    );
    assert.deepEqual(
      envelope.diagnostics.map(
        ({ code, severity, phase, rule, context, revision }) => ({
          code,
          severity,
          phase,
          rule,
          context,
          revision,
        }),
      ),
      [
        {
          code: 'PMS_INVALID_REVISION',
          severity: 'error',
          phase: 'lifecycle',
          rule: 'session.revision-identity',
          context: {
            reason: 'output-owned',
            projectId: project,
            outDir,
            filesystemCode: 'EADDRINUSE',
          },
          revision: null,
        },
      ],
      `${label}: lease diagnostic`,
    );
    assert.equal(envelope.diagnosticsTotal, 1, label);
    assert.equal(envelope.result, null, label);
  } else {
    const revision = { ...owner.identities.revision, sessionId };
    const { designSystem } = owner.identities;
    assert.deepEqual(
      identities,
      { ...owner.identities, sessionId, revision },
      `${label}: Project Service identities`,
    );
    assert.deepEqual(
      envelope.result,
      { identities: { revision, designSystem } },
      `${label}: result identities`,
    );
    assert.equal(failure, null, label);
    assert.deepEqual(envelope.diagnostics, [], label);
    assert.equal(envelope.diagnosticsTotal, 0, label);
  }
  assertCompactEnvelope(envelope, label);
}

function assertOpenProcess(
  {
    cli,
    pid,
    executable,
    args,
    request,
    step,
    envelope,
    expected,
    mode,
    socket,
    lease,
    project,
  },
  label,
) {
  const standalone = mode === 'standalone';
  const start = cli.find(
    ({ pid: seen, event }) => seen === pid && event[0] === 'child-start',
  );
  const stagePid = start?.event[1];
  if (standalone)
    assert(
      Number.isSafeInteger(stagePid) && stagePid > 0 && stagePid !== pid,
      `${label}: stage PID`,
    );
  assert(
    cli.every(
      ({ pid: seen }) => seen === pid || (standalone && seen === stagePid),
    ),
    `${label}: unexpected process`,
  );
  const effects = (processId, entry) => {
    const events = cli
      .filter(({ pid: seen }) => seen === processId)
      .map(({ event }) =>
        event[0] === 'mint-capability' && Array.isArray(event[1])
          ? [event[0], [...event[1]].sort()]
          : event,
      );
    expectTrace(events[0], ['preload', entry], `${label}: preload`);
    expectTrace(
      events.slice(1, 3).sort(),
      [
        ['signal-listener', 'SIGINT'],
        ['signal-listener', 'SIGTERM'],
      ],
      `${label}: signal registrations`,
    );
    return events.slice(3);
  };
  const answer = digest(envelope);
  const dispatch = (frame) => [
    ['dispatch', frame],
    frame.requestId == null
      ? ['dispatch-options', 1, ['capability'], true, null]
      : ['dispatch-options', 1, ['capability', 'signal'], true, false],
  ];
  const sdk =
    expected.status === 20
      ? []
      : [
          ['workspace', [{ projectDir: project }]],
          [
            'mint-capability',
            standalone ? ['consult', 'load-config'] : ['consult'],
          ],
          ...dispatch(step ?? request),
        ];
  const leaseAddress = '\0' + lease.slice(1);
  const acquired = standalone && expected.status === 0;
  if (socket) sdk.push(['connect', socket]);
  if (acquired || expected.reason === 'output-owned')
    sdk.push(
      ['listen', leaseAddress],
      acquired
        ? ['lease-listening', leaseAddress]
        : ['lease-error', leaseAddress, 'EADDRINUSE'],
    );
  if (step) {
    const { revision, designSystem } = envelope.identities;
    sdk.push(
      [
        'answer',
        step.operation,
        'success',
        {
          identities: digestIdentities(envelope.identities),
          ...(standalone
            ? {
                result: digestIdentities({
                  identities: { revision, designSystem },
                }),
              }
            : { grants: ['consult'] }),
        },
      ],
      ...dispatch(request),
    );
  }
  if (expected.status !== 20) {
    sdk.push(
      ['answer', request.operation, envelope.outcome, answer],
      ['dispose'],
    );
    if (acquired) sdk.push(['lease-close', leaseAddress]);
    sdk.push(['disposed']);
  }
  const parent = effects(pid, path.resolve(executable));
  if (standalone) {
    const stage = path.resolve('node_modules/@pandamstyle/agent/src/stage.js');
    expectTrace(
      parent,
      [
        ['PROCESSWRAP'],
        ['spawn', process.execPath, [process.execPath, stage, ...args], false],
        ['stdio', ['inherit', 'ignore', 'ignore', 'ipc']],
        ['child-start', stagePid],
        ...(request.requestId == null
          ? []
          : [['child-message', 'signal', null]]),
        ['child-message', 'envelope', answer],
        ['child-exit', stagePid, 0, null],
        ['child-close', stagePid, 0, null],
        ['process-exit', expected.status],
      ],
      `${label}: supervisor path`,
    );
    expectTrace(
      effects(stagePid, stage),
      [...sdk, ['process-exit', 0]],
      `${label}: stage path`,
    );
  } else {
    expectTrace(
      parent,
      [...sdk, ['process-exit', expected.status]],
      `${label}: client path`,
    );
  }
  return stagePid;
}

function reverseJsonKeys(value) {
  if (Array.isArray(value)) return value.map(reverseJsonKeys);
  if (value == null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, child]) => [key, reverseJsonKeys(child)]),
  );
}

function assertOpenControls(capture, stagePid, owner, wire, label) {
  const { cli, envelope, expected, pid, project, request } = capture;
  const checkPayload = (value) =>
    assertOpenPayload(value, expected, request, project, owner, label);
  const reordered = reverseJsonKeys(envelope);
  checkPayload(reordered);
  const mutations = {
    'schema-enum': [
      (e) => {
        e.diagnostics[0].context.path = ['argv', 'input'];
      },
    ],
    'missing-grant': [
      (e) => {
        e.failure.capability = 'grant:consult';
      },
    ],
    'owner-present': [
      (e) => {
        delete e.references[0].input.outDir;
      },
    ],
    'output-owned': [
      (e) => {
        e.identities.sessionId = owner.sessionId;
      },
      (e) => {
        e.diagnostics[0].context.filesystemCode = 'EACCES';
      },
      (e) => {
        e.failure.stage = 'execution';
      },
    ],
    success: [
      (e) => {
        e.identities.revision.revisionId++;
        e.result.identities.revision.revisionId =
          e.identities.revision.revisionId;
      },
      (e) => {
        e.identities.designSystem.registryDigest = '0000000000000000';
        e.result.identities.designSystem.registryDigest = '0000000000000000';
      },
      (e) => {
        e.identities.discovery.digest = '0'.repeat(64);
      },
      (e) => {
        e.result.identities.revision.sessionId = owner.sessionId;
      },
    ],
  };
  for (const mutate of mutations[expected.reason ?? 'success']) {
    const changed = structuredClone(envelope);
    mutate(changed);
    assert.throws(
      () => checkPayload(changed),
      { code: 'ERR_ASSERTION' },
      label,
    );
  }

  const flippedSignals = structuredClone(cli);
  for (const processId of stagePid == null ? [pid] : [pid, stagePid]) {
    const listeners = flippedSignals.filter(
      ({ pid: seen, event }) =>
        seen === processId && event[0] === 'signal-listener',
    );
    [listeners[0].event, listeners[1].event] = [
      listeners[1].event,
      listeners[0].event,
    ];
  }
  for (const { event } of flippedSignals) {
    if (event[0] === 'mint-capability') event[1].reverse();
    if (event[0] === 'dispatch') event[1] = reverseJsonKeys(event[1]);
  }
  assertOpenProcess({ ...capture, cli: flippedSignals }, label);

  if (stagePid == null) return;
  const traceChanges = [
    [
      'spawn',
      (e) => {
        e[2][1] += '-other';
      },
    ],
    [
      'stdio',
      (e) => {
        e[1][1] = 'inherit';
      },
    ],
    [
      'child-message',
      (e) => {
        e[2] = '0'.repeat(64);
      },
      (e) => e[1] === 'envelope',
    ],
    [
      'child-exit',
      (e) => {
        e[2] = 1;
      },
    ],
    ['child-close', null],
    [
      'mint-capability',
      (e) => {
        e[1].push('materialize-audit');
      },
    ],
    [
      'dispatch',
      (e) => {
        e[1].input.config = configName;
      },
    ],
    ['dispose', null],
    ...(expected.status === 0
      ? [
          ['lease-listening', null],
          ['lease-close', null],
        ]
      : []),
    ...(expected.reason === 'output-owned'
      ? [
          [
            'lease-error',
            (e) => {
              e[2] = 'EACCES';
            },
          ],
        ]
      : []),
    ...(capture.socket
      ? [
          [
            'connect',
            (e) => {
              e[1] = '0'.repeat(64);
            },
          ],
        ]
      : []),
  ];
  for (const [kind, mutate, matches = () => true] of traceChanges) {
    const changed = structuredClone(cli);
    const index = changed.findIndex(
      ({ event }) => event[0] === kind && matches(event),
    );
    assert(index >= 0, `${label}: control needs ${kind}`);
    if (mutate) mutate(changed[index].event);
    else changed.splice(index, 1);
    assert.throws(
      () => assertOpenProcess({ ...capture, cli: changed }, label),
      { code: 'ERR_ASSERTION' },
      `${label}: ${kind} control`,
    );
  }
  if (expected.reason === 'owner-present') {
    const forwarded = {
      pid: owner.pid,
      event: ['received', 'request', 1, request],
    };
    for (const changed of [
      wire.slice(0, -1),
      [...wire.slice(0, -1), forwarded, wire.at(-1)],
    ])
      assert.throws(
        () => assertWire(changed, owner, null, true, envelope, label),
        { code: 'ERR_ASSERTION' },
        `${label}: owner connection control`,
      );
  }
}

function assertStatusControls(capture, userRequest, owner, wire, label) {
  const { cli, envelope, expected, mode, project, request, step } = capture;
  const checkPayload = (value) =>
    assertStatusPayload(value, expected, request, project, owner, mode, label);
  checkPayload(reverseJsonKeys(envelope));
  const changedRequest = { ...envelope, requestId: 'other-request' };
  assert.throws(
    () => checkPayload(changedRequest),
    { code: 'ERR_ASSERTION' },
    label,
  );
  if (expected.status === 0) {
    for (const result of [
      { ...envelope.result, initialized: false },
      { ...envelope.result, generationId: 1 },
    ])
      assert.throws(
        () => checkPayload({ ...envelope, result }),
        { code: 'ERR_ASSERTION' },
        label,
      );
    const wrongIdentity = structuredClone(envelope);
    wrongIdentity.identities.revision.revisionId++;
    assert.throws(
      () => checkPayload(wrongIdentity),
      { code: 'ERR_ASSERTION' },
      label,
    );
  }

  const terminal = cli.findIndex(
    ({ event }) =>
      event[0] === 'dispatch' && isDeepStrictEqual(event[1], request),
  );
  assert(terminal >= 0, `${label}: control needs terminal dispatch`);
  const changed = structuredClone(cli);
  if (step) changed.splice(terminal, 1);
  else
    changed.splice(terminal + 1, 0, {
      pid: cli[terminal].pid,
      event: ['dispatch', userRequest],
    });
  assert.throws(
    () => assertOpenProcess({ ...capture, cli: changed }, label),
    { code: 'ERR_ASSERTION' },
    `${label}: missing or extra requested dispatch`,
  );

  if (expected.reason === 'owner-present') {
    const forwarded = {
      pid: owner.pid,
      event: ['received', 'request', 1, userRequest],
    };
    for (const changedWire of [
      wire.slice(0, -1),
      [...wire.slice(0, -1), forwarded, wire.at(-1)],
    ])
      assert.throws(
        () => assertWire(changedWire, owner, null, true, envelope, label),
        { code: 'ERR_ASSERTION' },
        `${label}: probe closure and absence of forwarding`,
      );
  }
}

async function assertFixtureMatrix(
  executable,
  projectFixture,
  client,
  fixture,
  halves,
  planned,
  openedSessions,
) {
  const base = path.resolve(fs.mkdtempSync('d-'));
  const project = path.join(base, 'project');
  const runtime = path.join(base, 'runtime');
  const tmp = path.join(base, 'tmp');
  const marker = path.join(base, 'marker');
  const ownerTrace = path.join(base, 'owner.jsonl');
  const cliTrace = path.join(base, 'cli.jsonl');
  const configPath = path.join(project, configName);
  const outDir = path.join(project, 'generated');
  const lease = '@pandamstyle-output-' + sha256(outDir);
  const env = {
    NODE_OPTIONS: `--import=${preload.href}`,
    XDG_RUNTIME_DIR: runtime,
    TMPDIR: tmp,
    PMS_DISCOVERY_CONFIG: configPath,
    PMS_DISCOVERY_LEASE: lease,
  };
  let owner;
  try {
    fs.cpSync(projectFixture, project, { recursive: true });
    for (const dir of [runtime, tmp]) fs.mkdirSync(dir, { mode: 0o700 });
    const configFor = (prefix) =>
      Buffer.from(`
      require('node:fs').appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(prefix)} + process.pid + '\\n');
      module.exports = {
        definition: '../../_shared/design.pms.config.mjs',
        roots: ['./src'],
        outDir: './generated',
      };
    `);
    const config = configFor('');
    fs.writeFileSync(configPath, config);
    const facts = discoveryFacts(project, projectFixture);
    fs.writeFileSync(marker, '');
    fs.writeFileSync(ownerTrace, '');
    if (fixture !== 'F-none')
      owner = await startOwner(fixture, project, env, ownerTrace);
    if (fixture === 'F-dead') await owner.stop(true);
    const descriptor = assertFixture(fixture, env, lease, owner);
    const socket = descriptor
      ? digest(
          fs.realpathSync.native(
            path.join(runtime, 'pandamstyle', descriptor.endpoint),
          ),
        )
      : null;
    const markerLines = () =>
      fs.readFileSync(marker, 'utf8').trimEnd().split('\n').filter(Boolean);
    const initialMarkers = owner ? [String(owner.pid)] : [];
    assert.deepEqual(
      markerLines(),
      initialMarkers,
      `${fixture}: fixture config`,
    );
    const setup = records(ownerTrace);
    assert.equal(
      setup.filter(({ event }) => event[0] === 'peer-closed').length,
      descriptor ? 1 : 0,
      `${fixture}: startup peer closed before readiness`,
    );
    assert(
      setup.every(({ pid }) => pid === owner?.pid),
      fixture,
    );
    assert.equal(
      setup.filter(
        ({ event }) =>
          event[0] === 'listen' && event[1] === '\0' + lease.slice(1),
      ).length,
      owner ? 1 : 0,
      fixture,
    );
    fs.writeFileSync(ownerTrace, '');

    const run = async (operation, mode, control) => {
      const label = `T3.1 ${fixture} ${operation} ${mode ?? 'omitted'}`;
      const testLabel = control ? `${label} control ${control}` : label;
      const idle = await observe(base, () => delay(quietMs), observerOptions);
      assertNoWrites(idle, `${testLabel}: idle filesystem`);
      expectTrace(records(ownerTrace), [], `${testLabel}: idle owner`);
      assert.deepEqual(
        markerLines(),
        initialMarkers,
        `${testLabel}: idle marker`,
      );

      const requestId = [fixture, operation, mode ?? 'omitted'].join(':');
      const directAttach = operation === 'session.attach';
      const requestRefusal =
        operation === planned.name || operation === unknownOperation;
      const attachInput = { protocolVersions: [1] };
      const input = directAttach
        ? attachInput
        : operation === 'discover'
          ? discoverInput
          : requestRefusal
            ? { probe: requestId }
            : {};
      const args = [
        operation,
        '--project',
        project,
        '--request-id',
        requestId,
        '--input',
        JSON.stringify(input),
      ];
      if (mode != null) args.push('--owner', mode);
      const request = frame(operation, input, requestId);
      const refusal =
        !requestRefusal &&
        (mode === 'standalone' ||
          (mode === 'attach' && operation !== 'protocol.operations'));
      const attachStep =
        !refusal && (mode === 'attach' || (requestRefusal && mode == null));
      const attaches = !refusal && (directAttach || attachStep);
      const attached = attaches && fixture === 'F-live';
      const forwarded = attached && attachStep;
      fs.writeFileSync(cliTrace, '');
      let pid;
      const observations = await observe(
        base,
        () =>
          captureDiscovery(
            executable,
            args,
            {
              overrides: {
                ...env,
                PMS_DISCOVERY_ROLE: 'cli',
                PMS_DISCOVERY_TRACE: cliTrace,
                PMS_DISCOVERY_CONTROL: control ?? '',
              },
              onSpawn(value) {
                pid = value;
              },
            },
            attached ? owner.owner : null,
            directAttach ? { sessionId: owner?.sessionId } : { requestId },
            testLabel,
          ),
        observerOptions,
      );

      const reason =
        fixture === 'F-dead' ? 'owner-unreachable' : 'owner-absent';
      const frames = refusal
        ? []
        : attachStep
          ? [frame('session.attach', attachInput)]
          : [request];
      if (forwarded) frames.push(request);
      let expected;
      if (requestRefusal)
        expected = refusalContract(
          operation,
          planned,
          attachStep && !attached ? reason : null,
        );
      else if (refusal)
        expected = {
          status: 20,
          outcome: 'invalid-input',
          reason: 'schema-enum',
          envelope: client.invalidTransportRequest('schema-enum', [
            'argv',
            'owner',
          ]),
        };
      else if (attaches && !attached)
        expected = {
          status: 27,
          operation: 'session.attach',
          outcome: 'owner-required',
          reason,
        };
      else expected = { status: 0, operation, outcome: 'success' };
      const envelope = assertEnvelope(observations.result, expected, testLabel);
      if (requestRefusal) {
        const identities = forwarded
          ? {
              projectId: owner.identities.projectId,
              sessionId: owner.sessionId,
            }
          : {};
        const resultId = attachStep && !attached ? undefined : requestId;
        assertRefusal(envelope, expected, identities, resultId, testLabel);
        if (control == null)
          assertRefusalContentControls(
            envelope,
            expected,
            identities,
            resultId,
            testLabel,
          );
      }
      if (directAttach && !refusal)
        assertDirectAttach(
          envelope,
          attached ? owner : null,
          requestId,
          testLabel,
        );
      if (!directAttach && expected.status === 0) {
        assert.equal(envelope.requestId, requestId, testLabel);
        if (operation === 'discover')
          assertDiscovery(envelope, fixture, config, descriptor, facts);
        else {
          assert.equal(envelope.result.protocolVersion, 1, testLabel);
          assert.deepEqual(envelope.result.granted, ['consult'], testLabel);
          assertOperationDescriptions(envelope.result, testLabel);
          assert.equal(
            envelope.identities?.sessionId ?? null,
            forwarded ? owner.sessionId : null,
            testLabel,
          );
        }
      }
      const cli = records(cliTrace);
      const wire = records(ownerTrace);
      const mints = cli
        .map(({ event }) => event)
        .filter(([kind]) => kind === 'mint-capability');
      const assertGrants = () =>
        expectTrace(
          mints,
          refusal ? [] : [['mint-capability', ['consult']]],
          `${testLabel}: local capability grants`,
        );
      const assertPath = () =>
        assertClient(
          {
            cli,
            pid,
            executable,
            frames,
            socket: attaches ? socket : null,
            envelope,
            owner,
          },
          testLabel,
        );
      const assertOwner = () =>
        assertWire(
          wire,
          owner,
          forwarded ? request : null,
          directAttach && attached,
          envelope,
          testLabel,
        );
      const assertMarker = () =>
        assert.deepEqual(
          markerLines(),
          initialMarkers,
          `${testLabel}: config evaluations`,
        );
      const assertTree = () =>
        assertNoWrites(observations, `${testLabel}: writes`);
      const checks = {
        grants: assertGrants,
        path: assertPath,
        owner: assertOwner,
        config: assertMarker,
        write: assertTree,
      };
      const affected =
        control === 'dispatch' && attached
          ? ['path', 'owner']
          : (controlChecks[control] ?? []);
      for (const [kind, check] of Object.entries(checks)) {
        if (affected.includes(kind))
          assert.throws(check, { code: 'ERR_ASSERTION' }, testLabel);
        else check();
      }
      if (control)
        assertControl(control, operation, cli, wire, lease, testLabel);
      if (control === 'grant')
        expectTrace(
          mints,
          [['mint-capability', ['consult', 'load-config']]],
          `${testLabel}: planted local grant`,
        );
      if (control === 'config') {
        assert.deepEqual(
          markerLines(),
          [...initialMarkers, String(pid)],
          testLabel,
        );
        fs.writeFileSync(
          marker,
          initialMarkers.length ? initialMarkers.join('\n') + '\n' : '',
        );
      }
      if (control === 'write') {
        assert.deepEqual(
          [...new Set(observations.events.map((event) => event.path))],
          ['tmp/transient-control'],
          testLabel,
        );
        assert.deepEqual(
          observations.changes.map((entry) => entry.path),
          ['tmp'],
          testLabel,
        );
      }
      assertFixture(fixture, env, lease, owner);
      fs.writeFileSync(ownerTrace, '');
      return observations.result.stdout;
    };

    const runWorkspaceHalf = async () => {
      for (const operation of [
        'discover',
        'protocol.operations',
        'session.attach',
      ]) {
        for (const mode of ownerModes) {
          const baseline = await run(operation, mode);
          const discoveryControls =
            fixture === 'F-none' && operation === 'discover' && mode == null
              ? effectControls
              : fixture === 'F-dead' &&
                  mode === 'attach' &&
                  operation === 'protocol.operations'
                ? ['dispatch']
                : fixture === 'F-live' &&
                    mode === 'attach' &&
                    operation === 'protocol.operations'
                  ? ['forward']
                  : [];
          const attachControls =
            fixture === 'F-none' && mode == null
              ? effectControls
              : mode == null && (fixture === 'F-dead' || fixture === 'F-live')
                ? ['dispatch']
                : fixture === 'F-live' && mode === 'standalone'
                  ? ['spawn-sync']
                  : [];
          const controls =
            operation === 'session.attach' ? attachControls : discoveryControls;
          for (const control of controls)
            assert(
              (await run(operation, mode, control)).equals(baseline),
              `${fixture} ${control}: unchanged envelope`,
            );
        }
      }

      for (const operation of [planned.name, unknownOperation]) {
        for (const mode of ownerModes) {
          const baseline = await run(operation, mode);
          const attaches = mode == null || mode === 'attach';
          const controls =
            fixture === 'F-none' && mode === 'standalone'
              ? [
                  ...effectControls,
                  ...(operation === planned.name ? ['grant'] : []),
                ]
              : fixture === 'F-live' && attaches
                ? ['forward']
                : (fixture === 'F-dead' && mode == null) ||
                    (fixture === 'F-none' && mode === 'attach')
                  ? ['dispatch']
                  : [];
          for (const control of controls)
            assert(
              (await run(operation, mode, control)).equals(baseline),
              `${fixture} ${operation} ${control}: unchanged envelope`,
            );
        }
      }
    };

    if (halves.includes('workspace')) await runWorkspaceHalf();
    if (!halves.includes('session')) return;

    const requestedPath = path.join(project, requestedConfig);
    fs.writeFileSync(requestedPath, configFor('requested:'));
    const initialLease = leaseInodes(lease);
    let reference = owner;
    const runSession = async (operation, mode, control) => {
      const requestId = [fixture, operation, mode ?? 'omitted'].join(':');
      const label = control ? `${requestId} control ${control}` : requestId;
      const standalone = mode === 'standalone';
      const directOpen = operation === 'session.open';
      const materialize = operation === auditOperation;
      const probeLive = standalone && fixture === 'F-live';
      const attach = !directOpen && (mode == null || mode === 'attach');
      const forwarded = attach && fixture === 'F-live';
      const openingInput = { config: requestedConfig, mode: 'standalone' };
      const input = directOpen
        ? openingInput
        : materialize
          ? { expectedGenerationId: null }
          : {};
      const userRequest = frame(operation, input, requestId);
      const step = attach
        ? frame('session.attach', { protocolVersions: [1] })
        : !directOpen && standalone
          ? frame('session.open', openingInput)
          : null;
      const expected = materialize
        ? ownerRequiredContract(
            'session.attach',
            fixture === 'F-dead' ? 'owner-unreachable' : 'owner-absent',
          )
        : directOpen
          ? openContract(mode, fixture, client)
          : statusContract(mode, fixture, client);
      const completedStep = step != null && expected.status === 0;
      const request = completedStep ? userRequest : (step ?? userRequest);
      const args = [
        operation,
        '--project',
        project,
        '--request-id',
        requestId,
        '--input',
        JSON.stringify(input),
      ];
      if (mode != null) args.push('--owner', mode);
      if (materialize) args.push('--rev', 'session');
      if (!directOpen && standalone)
        args.push('--session-input', JSON.stringify(openingInput));
      const idle = await observe(base, () => delay(quietMs), observerOptions);
      assertNoWrites(idle, `${label}: idle filesystem`);
      expectTrace(records(ownerTrace), [], `${label}: idle owner`);
      assert.deepEqual(markerLines(), initialMarkers, `${label}: idle markers`);
      assert.deepEqual(
        leaseInodes(lease),
        initialLease,
        `${label}: idle lease`,
      );
      fs.writeFileSync(cliTrace, '');
      let pid;
      const observations = await observe(
        base,
        () =>
          captureDiscovery(
            executable,
            args,
            {
              overrides: {
                ...env,
                PMS_DISCOVERY_ROLE: 'cli',
                PMS_DISCOVERY_TRACE: cliTrace,
                PMS_DISCOVERY_OPEN: '1',
                PMS_DISCOVERY_REQUESTED: requestedPath,
                PMS_DISCOVERY_CONTROL: control ?? '',
              },
              onSpawn(value) {
                pid = value;
              },
            },
            probeLive || forwarded ? owner.owner : null,
            forwarded ? { requestId } : { sessionId: owner?.sessionId },
            label,
          ),
        observerOptions,
      );
      const { result } = observations;
      const envelope = assertEnvelope(result, expected, label);
      const cli = records(cliTrace);
      const wire = records(ownerTrace);
      const capture = {
        cli,
        pid,
        executable,
        args,
        request,
        step: completedStep ? step : null,
        envelope,
        expected,
        mode,
        project,
        lease,
        socket: standalone || attach ? socket : null,
      };
      const checkProcess = () => assertOpenProcess(capture, label);
      const checkWrites = () =>
        assertNoWrites(observations, `${label}: writes`);
      let stagePid;
      if (controlChecks[control]?.includes('path'))
        assert.throws(checkProcess, { code: 'ERR_ASSERTION' }, label);
      else stagePid = checkProcess();
      const checkWire = () =>
        assertWire(
          wire,
          owner,
          forwarded ? userRequest : null,
          probeLive,
          envelope,
          label,
        );
      if (control === 'forward')
        assert.throws(checkWire, { code: 'ERR_ASSERTION' }, label);
      else checkWire();

      const evaluated = standalone && !probeLive;
      const expectedMarkers = evaluated
        ? [...initialMarkers, `requested:${stagePid}`]
        : initialMarkers;
      const checkConfig = () =>
        assert.deepEqual(
          markerLines(),
          expectedMarkers,
          `${label}: config evaluations`,
        );
      if (control === 'config' || control === 'requested-config') {
        assert.throws(checkConfig, { code: 'ERR_ASSERTION' }, label);
        const prefix = control === 'config' ? '' : 'requested:';
        assert.deepEqual(
          markerLines(),
          [...initialMarkers, prefix + pid],
          label,
        );
        fs.writeFileSync(
          marker,
          initialMarkers.map((entry) => entry + '\\n').join(''),
        );
      } else checkConfig();
      if (control === 'write') {
        assert.throws(checkWrites, { code: 'ERR_ASSERTION' }, label);
        assert.deepEqual(
          [...new Set(observations.events.map((event) => event.path))],
          ['tmp/transient-control'],
          label,
        );
        assert.deepEqual(
          observations.changes.map((entry) => entry.path),
          ['tmp'],
          label,
        );
      } else checkWrites();
      if (control) assertControl(control, operation, cli, wire, lease, label);
      assertFixture(fixture, env, lease, owner);
      assert.deepEqual(
        leaseInodes(lease),
        initialLease,
        `${label}: lease after CLI exit`,
      );
      fs.writeFileSync(ownerTrace, '');

      // Take the independent Project Service reference after the last direct
      // open on F-none. The status calls reuse it after its lease closes.
      if (directOpen && fixture === 'F-none' && expected.status === 0) {
        reference = await startOwner(
          'F-lease',
          project,
          {
            ...env,
            PMS_DISCOVERY_CONFIG: requestedPath,
            PMS_DISCOVERY_REFERENCE: '1',
          },
          ownerTrace,
        );
        await reference.stop();
        assert.deepEqual(
          leaseInodes(lease),
          [],
          `${label}: reference lease closed`,
        );
      }
      if (materialize) assertRefusal(envelope, expected, {}, undefined, label);
      else if (directOpen)
        assertOpenPayload(
          envelope,
          expected,
          request,
          project,
          reference,
          label,
        );
      else
        assertStatusPayload(
          envelope,
          expected,
          request,
          project,
          reference,
          mode,
          label,
        );
      if (!control) {
        const sessionId = envelope.identities.sessionId;
        if (standalone && sessionId != null) {
          assert(
            !openedSessions.has(sessionId),
            `${label}: reused standalone session ID`,
          );
          openedSessions.add(sessionId);
        }
        if (materialize)
          assertRefusalContentControls(
            envelope,
            expected,
            {},
            undefined,
            label,
          );
        else if (directOpen)
          assertOpenControls(capture, stagePid, reference, wire, label);
        else assertStatusControls(capture, userRequest, reference, wire, label);
      }
      return result.stdout;
    };

    for (const mode of ownerModes) {
      const baseline = await runSession('session.open', mode);
      if (fixture === 'F-none' && mode == null) {
        for (const control of [...effectControls, 'requested-config'])
          assert(
            (await runSession('session.open', mode, control)).equals(baseline),
            `${control}: unchanged open refusal`,
          );
      }
    }

    // Both classes use the same fixtures, including the independent F-none
    // Project Service reference. Discard its setup observations and the open
    // markers after checking them, before observing another invocation.
    fs.writeFileSync(ownerTrace, '');
    fs.writeFileSync(
      marker,
      initialMarkers.map((entry) => entry + '\n').join(''),
    );
    if (fixture === 'F-none' || fixture === 'F-dead') {
      for (const mode of [undefined, 'attach']) {
        const baseline = await runSession(auditOperation, mode);
        const controls =
          fixture === 'F-none' && mode == null
            ? [...effectControls, 'requested-config']
            : fixture === 'F-dead' && mode === 'attach'
              ? ['dispatch']
              : [];
        for (const control of controls)
          assert(
            (await runSession(auditOperation, mode, control)).equals(baseline),
            `${fixture} ${auditOperation} ${control}: unchanged stdout`,
          );
      }
    }
    for (const mode of ownerModes) {
      const baseline = await runSession(statusOperation, mode);
      const controls =
        fixture === 'F-none' && mode === 'none'
          ? [...effectControls, 'requested-config']
          : fixture === 'F-dead' && mode == null
            ? ['dispatch']
            : fixture === 'F-live' && mode === 'attach'
              ? ['forward']
              : [];
      for (const control of controls)
        assert(
          (await runSession(statusOperation, mode, control)).equals(baseline),
          `${fixture} ${statusOperation} ${control}: unchanged stdout`,
        );
    }
  } finally {
    try {
      if (owner && fixture !== 'F-dead') await owner.stop();
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  }
}

export async function assertDiscoveryMatrix(
  executable,
  projectFixture,
  client,
) {
  const status = compiler.REGISTRY.byName[statusOperation];
  assert.equal(status.status, 'implemented');
  assert.deepEqual(status.requires, {
    binding: 'session',
    grant: 'consult',
    revision: 'none',
  });
  assert.deepEqual(status.effects, [{ kind: 'reads-registry' }]);
  assert(!client.PLANNED_OPERATIONS.includes(statusOperation));
  assert(!client.WORKSPACE_OPERATIONS.includes(statusOperation));
  assert.equal(client.OPERATION_BINDINGS[statusOperation], 'session');
  const audit = compiler.REGISTRY.byName[auditOperation];
  assert.equal(audit.status, 'implemented');
  assert.deepEqual(audit.requires, {
    binding: 'session',
    grant: 'materialize-audit',
    revision: 'current',
  });
  assert.deepEqual(audit.effects, [
    { kind: 'computes' },
    { kind: 'writes-audit' },
  ]);
  assert(!client.PLANNED_OPERATIONS.includes(auditOperation));
  assert(!client.WORKSPACE_OPERATIONS.includes(auditOperation));
  assert.equal(client.OPERATION_BINDINGS[auditOperation], 'session');
  const planned = compiler.REGISTRY.byName[plannedOperation];
  assert.equal(planned.status, 'planned');
  assert.equal(planned.requires.binding, 'session');
  assert.equal(planned.requires.grant, 'mutate-sources');
  assert(client.PLANNED_OPERATIONS.includes(plannedOperation));
  assert.equal(client.OPERATION_BINDINGS[plannedOperation], 'session');
  assert(!Object.hasOwn(compiler.REGISTRY.byName, unknownOperation));
  assert(!Object.hasOwn(client.OPERATION_BINDINGS, unknownOperation));
  const openedSessions = new Set();
  const queue = [...matrices];
  const run = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [fixture, halves] = next;
      try {
        await assertFixtureMatrix(
          executable,
          projectFixture,
          client,
          fixture,
          halves,
          planned,
          openedSessions,
        );
      } catch (error) {
        // Start nothing else, but let the running matrices stop their owners.
        queue.length = 0;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(
    Array.from({ length: concurrentMatrices }, run),
  );
  for (const result of results)
    if (result.status === 'rejected') throw result.reason;
}
