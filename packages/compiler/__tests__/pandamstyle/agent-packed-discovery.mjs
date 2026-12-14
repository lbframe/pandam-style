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
const fixtures = ['F-none', 'F-live', 'F-lease', 'F-dead'];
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
    }
    const stopping = Promise.race([once(process, 'message'), once(process, 'disconnect')]);
    const { revision } = await session.current();
    let identities;
    if (fixture === 'F-live') {
      // Take the reference at the Project Service boundary, before any client
      // connects. The private hook reads the initialized revision in one step.
      const key = Object.getOwnPropertySymbols(session).find(
        (symbol) => symbol.description === 'pandamstyle.agentSessionHooks',
      );
      assert.ok(key);
      const { identities: current } = await session[key].status();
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
    }
    process.send({ sessionId: session.sessionId, name: owner?.name ?? null, identities });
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

function leaseHeld(address) {
  return fs
    .readFileSync('/proc/net/unix', 'utf8')
    .split('\n')
    .some((line) => line.endsWith(' ' + address));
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
  assert.equal(leaseHeld(lease), alive, `${fixture}: preinstalled lease`);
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

function refusalContract(operation, planned, attachReason) {
  // AG-02.5 §5.5 and §6 (S4–S8), AG-01.1 §3.5–3.9.
  if (attachReason != null)
    return {
      status: 27,
      operation: 'session.attach',
      outcome: 'owner-required',
      reason: attachReason,
      code: 'PMS_OWNER_REQUIRED',
      stage: 'execution',
      retry: 'after-refresh',
      capability: null,
    };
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
  assert.deepEqual(envelope.references, [], label);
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

async function assertFixtureMatrix(
  executable,
  projectFixture,
  client,
  fixture,
  planned,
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
    const config = Buffer.from(`
      require('node:fs').appendFileSync(${JSON.stringify(marker)}, process.pid + '\\n');
      module.exports = {
        definition: '../../_shared/design.pms.config.mjs',
        roots: ['./src'],
        outDir: './generated',
      };
    `);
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
  const planned = compiler.REGISTRY.byName[plannedOperation];
  assert.equal(planned.status, 'planned');
  assert.equal(planned.requires.binding, 'session');
  assert.equal(planned.requires.grant, 'mutate-sources');
  assert(client.PLANNED_OPERATIONS.includes(plannedOperation));
  assert.equal(client.OPERATION_BINDINGS[plannedOperation], 'session');
  assert(!Object.hasOwn(compiler.REGISTRY.byName, unknownOperation));
  assert(!Object.hasOwn(client.OPERATION_BINDINGS, unknownOperation));
  for (const fixture of fixtures)
    await assertFixtureMatrix(
      executable,
      projectFixture,
      client,
      fixture,
      planned,
    );
}
