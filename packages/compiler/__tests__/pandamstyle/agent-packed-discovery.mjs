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
import { assertNoWrites, observe } from './agent-packed-no-writes.mjs';
import { assertEnvelope } from './agent-packed-output.mjs';

const preload = new URL(
  './agent-packed-discovery-recorder.mjs',
  import.meta.url,
);
const ownerModes = [undefined, 'none', 'attach', 'standalone'];
const fixtures = ['F-none', 'F-live', 'F-lease', 'F-dead'];
const quietMs = 25;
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
const controlChecks = {
  config: ['config'],
  dispatch: ['path'],
  forward: ['path', 'owner'],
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
    process.send({ sessionId: session.sessionId, name: owner?.name ?? null });
    await stopping;
  } finally {
    await owner?.close();
    await session.close();
    if (process.connected) process.disconnect();
  }
`;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const envelopeDigest = (envelope) => sha256(JSON.stringify(envelope));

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
  if (advertised) {
    const descriptor = JSON.parse(
      fs.readFileSync(path.join(run, owner.name + '.json'), 'utf8'),
    );
    assert.equal(descriptor.sessionId, owner.sessionId, fixture);
    assert.equal(descriptor.owner.pid, owner.pid, fixture);
    assert.equal(descriptor.owner.host, 'vite', fixture);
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
}

function assertDiscovery(envelope, fixture, config, owner) {
  assert.deepEqual(envelope.identities, {});
  const result = envelope.result;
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

function assertClient(
  { cli, pid, executable, frames, socket, envelope },
  label,
) {
  assert(
    cli.every((entry) => entry.pid === pid),
    `${label}: client PID`,
  );
  const expected = [
    ['preload', path.resolve(executable)],
    ['signal-listener', 'SIGINT'],
    ['signal-listener', 'SIGTERM'],
  ];
  const dispatchEvents = new Set([
    'workspace',
    'dispatch',
    'answer',
    'connect',
  ]);
  expectTrace(
    cli.map(({ event }) => event).filter(([kind]) => !dispatchEvents.has(kind)),
    expected,
    `${label}: client process, worker, socket or signal effect`,
  );
  const dispatches = cli
    .map(({ event }) => event)
    .filter(([kind]) => dispatchEvents.has(kind));
  const route = [];
  if (frames.length) route.push(['workspace']);
  for (const [index, request] of frames.entries()) {
    route.push(['dispatch', request]);
    if (index === 0 && socket) route.push(['connect', socket]);
    const final = index === frames.length - 1;
    route.push([
      'answer',
      request.operation,
      final ? envelope.outcome : 'success',
      final
        ? envelopeDigest(envelope)
        : {
            sessionId: envelope.identities.sessionId,
            grants: ['consult'],
          },
    ]);
  }
  expectTrace(dispatches, route, `${label}: client dispatch path`);
}

function assertWire(wire, owner, request, envelope, label) {
  assert(
    wire.every(({ pid }) => pid === owner?.pid),
    `${label}: owner PID`,
  );
  const expected = request
    ? [
        ['accept'],
        ['received', 'hello'],
        ['sent', 'challenge'],
        ['received', 'auth'],
        ['sent', 'ready', owner.sessionId, ['consult']],
        ['received', 'request', 1, request],
        ['sent', 'response', 1, envelopeDigest(envelope)],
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

function assertControl(control, cli, wire, lease, label) {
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
        : ['session.attach', 'protocol.operations', 'protocol.operations'],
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
    for (const dir of [runtime, tmp, path.join(base, 'fence')])
      fs.mkdirSync(dir, { mode: 0o700 });
    const config = Buffer.from(`
      require('node:fs').appendFileSync(${JSON.stringify(marker)}, process.pid + '\\n');
      module.exports = {
        definition: '../../_shared/design.pms.config.mjs',
        roots: ['./src'],
        outDir: './generated',
      };
    `);
    fs.writeFileSync(configPath, config);
    fs.writeFileSync(marker, '');
    fs.writeFileSync(ownerTrace, '');
    if (fixture !== 'F-none')
      owner = await startOwner(fixture, project, env, ownerTrace);
    if (fixture === 'F-dead') await owner.stop(true);
    assertFixture(fixture, env, lease, owner);
    const descriptor =
      owner?.name == null
        ? null
        : JSON.parse(
            fs.readFileSync(
              path.join(runtime, 'pandamstyle', owner.name + '.json'),
              'utf8',
            ),
          );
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
      const idle = await observe(base, () => delay(quietMs), 'fence');
      assertNoWrites(idle, `${testLabel}: idle filesystem`);
      expectTrace(records(ownerTrace), [], `${testLabel}: idle owner`);
      assert.deepEqual(
        markerLines(),
        initialMarkers,
        `${testLabel}: idle marker`,
      );

      const requestId = [fixture, operation, mode ?? 'omitted'].join(':');
      const input = operation === 'discover' ? discoverInput : {};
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
      fs.writeFileSync(cliTrace, '');
      let pid;
      const observations = await observe(
        base,
        async () => {
          const result = await capture(executable, args, {
            overrides: {
              ...env,
              PMS_DISCOVERY_ROLE: 'cli',
              PMS_DISCOVERY_TRACE: cliTrace,
              PMS_DISCOVERY_CONTROL: control ?? '',
            },
            onSpawn(value) {
              pid = value;
            },
          });
          await delay(quietMs);
          return result;
        },
        'fence',
      );

      const request = frame(operation, input, requestId);
      const refusal =
        mode === 'standalone' ||
        (operation === 'discover' && mode === 'attach');
      const attach = !refusal && mode === 'attach';
      const forwarded = attach && fixture === 'F-live';
      const reason =
        fixture === 'F-dead' ? 'owner-unreachable' : 'owner-absent';
      const frames = refusal
        ? []
        : attach
          ? [frame('session.attach', { protocolVersions: [1] })]
          : [request];
      if (forwarded) frames.push(request);
      const expected = refusal
        ? {
            status: 20,
            outcome: 'invalid-input',
            reason: 'schema-enum',
            envelope: client.invalidTransportRequest('schema-enum', [
              'argv',
              'owner',
            ]),
          }
        : attach && !forwarded
          ? {
              status: 27,
              operation: 'session.attach',
              outcome: 'owner-required',
              reason,
            }
          : { status: 0, operation, outcome: 'success' };
      const envelope = assertEnvelope(observations.result, expected, testLabel);
      if (expected.status === 0) {
        assert.equal(envelope.requestId, requestId, testLabel);
        if (operation === 'discover')
          assertDiscovery(envelope, fixture, config, descriptor);
        else {
          assert.equal(envelope.result.protocolVersion, 1, testLabel);
          assert.deepEqual(envelope.result.granted, ['consult'], testLabel);
          assert.equal(
            envelope.identities?.sessionId ?? null,
            forwarded ? owner.sessionId : null,
            testLabel,
          );
        }
      }
      const cli = records(cliTrace);
      const wire = records(ownerTrace);
      const assertPath = () =>
        assertClient(
          {
            cli,
            pid,
            executable,
            frames,
            socket: attach && descriptor ? descriptor.endpoint : null,
            envelope,
          },
          testLabel,
        );
      const assertOwner = () =>
        assertWire(
          wire,
          owner,
          forwarded ? request : null,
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
        path: assertPath,
        owner: assertOwner,
        config: assertMarker,
        write: assertTree,
      };
      const affected = controlChecks[control] ?? [];
      for (const [kind, check] of Object.entries(checks)) {
        if (affected.includes(kind))
          assert.throws(check, { code: 'ERR_ASSERTION' }, testLabel);
        else check();
      }
      if (control) assertControl(control, cli, wire, lease, testLabel);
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

    for (const operation of ['discover', 'protocol.operations']) {
      for (const mode of ownerModes) {
        const baseline = await run(operation, mode);
        const controls =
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
        for (const control of controls)
          assert(
            (await run(operation, mode, control)).equals(baseline),
            `${fixture} ${control}: unchanged envelope`,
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
  for (const fixture of fixtures)
    await assertFixtureMatrix(executable, projectFixture, client, fixture);
}
