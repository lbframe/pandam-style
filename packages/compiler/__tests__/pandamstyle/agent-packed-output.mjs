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
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  capture,
  captureTimeout,
  processStat,
} from './agent-packed-capture.mjs';
import compiler from '../../../../.pms-test-support/compiler-inspection.cjs';

const colors = [
  { TERM: 'dumb' },
  { TERM: 'xterm-256color' },
  { TERM: 'xterm-256color', FORCE_COLOR: '3' },
  { TERM: 'xterm-256color', NO_COLOR: '1' },
];
const empty = Buffer.alloc(0);
const marker = 'pms-output-probe:';
const trace = 'agent-output-trace.txt';
const probeEnv = {
  NODE_OPTIONS: `--import=${new URL('./agent-output-preload.mjs', import.meta.url).href}`,
  PMS_OUTPUT_TRACE: trace,
};

const dispatchPreload = `
  import { appendFileSync } from 'node:fs';
  import { registerHooks } from 'node:module';

  appendFileSync(process.env.PMS_DISPATCH_TRACE,
    JSON.stringify({ entry: process.argv[1] }) + '\\n');

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      if (specifier !== '@pandamstyle/compiler/agent/client') return resolved;
      const target = JSON.stringify(resolved.url);
      const source = \`
        import { appendFileSync } from 'node:fs';
        import { createWorkspaceBinding as create } from \${target};
        export * from \${target};

        export function createWorkspaceBinding(...args) {
          const workspace = create(...args);
          return {
            ...workspace,
            dispatch(frame, ...options) {
              appendFileSync(process.env.PMS_DISPATCH_TRACE,
                JSON.stringify({ operation: frame?.operation ?? null }) + '\\\\n');
              return workspace.dispatch(frame, ...options);
            },
          };
        }
      \`;
      return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true };
    },
  });
`;

async function captureDispatch(executable, args, label) {
  const directory = fs.mkdtempSync('agent-dispatch-');
  const traceFile = path.resolve(directory, 'trace.jsonl');
  try {
    const result = await capture(executable, args, {
      overrides: {
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(dispatchPreload)}`,
        PMS_DISPATCH_TRACE: traceFile,
      },
    });
    const [ready, ...trace] = fs
      .readFileSync(traceFile, 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.deepEqual(ready, { entry: path.resolve(executable) }, label);
    const dispatches = trace
      .filter((entry) => Object.hasOwn(entry, 'operation'))
      .map(({ operation }) => operation);
    return { result, dispatches };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function assertExit(result, status, label) {
  assert.equal(result.signal, null, label);
  assert.equal(
    result.status,
    status,
    `${label}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`,
  );
}

export function assertEnvelope(result, expected, label) {
  assertExit(result, expected.status, label);
  assert(result.stdout.length > 1, `${label} missing envelope`);
  assert.equal(
    result.stdout.indexOf(0x0a),
    result.stdout.length - 1,
    `${label} stdout must be one LF-ended line`,
  );
  const envelope = JSON.parse(result.stdout);
  assert.deepEqual(
    result.stdout,
    Buffer.from(JSON.stringify(expected.envelope ?? envelope) + '\n'),
    `${label} stdout`,
  );
  assert.deepEqual(result.stderr, expected.stderr ?? empty, `${label} stderr`);

  assertEnvelopeFields(envelope, expected, label);
  return envelope;
}

function assertEnvelopeFields(envelope, expected, label) {
  assert.equal(envelope.operation, expected.operation, label);
  assert.equal(envelope.outcome, expected.outcome, label);
  assert.equal(envelope.failure?.reason, expected.reason, label);
  const { names, byName } = compiler.REGISTRY;
  const schema = compiler.envelopeSchema(
    byName[envelope.operation]?.output ?? {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    names,
  );
  assert.equal(compiler.validateSchema(schema, envelope), null, label);
}

const noiseSource = new URL('./agent-noisy-config.mjs', import.meta.url);
const noisePrefix = 'pms-config-noise:';
const standaloneSession = Symbol('standalone session');
const noiseWriters = {
  stdout: [
    'console.log',
    'console.info',
    'console.debug',
    'console.dir',
    'console.dirxml',
    'console.count',
    'console.group',
    'console.groupCollapsed',
    'console.table',
    'console.timeLog',
    'console.timeEnd',
    'stdout.write',
    'fs.writeSync.1',
    'child.1',
  ],
  stderr: [
    'console.warn',
    'console.error',
    'console.trace',
    'console.assert',
    'stderr.write',
    'fs.writeSync.2',
    'child.2',
    'emitWarning',
  ],
};
const noiseMoments = ['import', 'function', 'timer-1', 'timer-2', 'exit'];
const silentConsole = [
  'console.clear',
  'console.context',
  'console.countReset',
  'console.createTask',
  'console.groupEnd',
  'console.groupEnd',
  'console.profile',
  'console.profileEnd',
  'console.time',
  'console.time',
  'console.timeStamp',
];

const sdkCheck = `
  import { writeFileSync } from 'node:fs';
  import { AGENT_PROTOCOL_VERSION, createWorkspaceBinding } from '@pandamstyle/compiler/agent/client';
  const [projectDir, input, output, requestId] = process.argv.slice(1);
  const workspace = createWorkspaceBinding({ projectDir });
  const capability = workspace.mintCapability({ grants: ['consult', 'load-config'] });
  try {
    const dispatch = (operation, input) => workspace.dispatch({
      operation, input, protocolVersion: AGENT_PROTOCOL_VERSION,
      ...(operation === 'check' && requestId ? { requestId } : {}),
    }, { capability });
    const opened = await dispatch('session.open', JSON.parse(input));
    const response = opened.outcome === 'success'
      ? await dispatch('check', { rev: opened.identities.revision })
      : opened;
    writeFileSync(output, JSON.stringify(response) + '\\n');
  } finally {
    await workspace.dispose();
  }
`;

const noiseEmissions = noiseMoments.flatMap((moment) =>
  Object.entries(noiseWriters).flatMap(([channel, names]) =>
    names
      .filter((name) => moment !== 'exit' || name !== 'emitWarning')
      .map((name) => ({ channel, moment, name })),
  ),
);
const expectedAttempts = [
  ...noiseEmissions,
  ...noiseMoments.flatMap((moment) =>
    silentConsole.map((name) => ({ moment, name })),
  ),
  { moment: 'exit', name: 'emitWarning' },
]
  .map(({ moment, name }) => JSON.stringify({ moment, name }))
  .sort();

function assertNoiseBytes(result, checks) {
  const leaseEmissions = [
    { channel: 'stdout', moment: 'lease', name: 'fs.writeSync.1' },
    { channel: 'stderr', moment: 'lease', name: 'fs.writeSync.2' },
  ];
  for (const { channel, moment, name } of [
    ...noiseEmissions,
    ...(checks ? leaseEmissions : []),
  ]) {
    const marker = `${noisePrefix}${moment}:${name}:end`;
    assert(
      result[channel].includes(marker),
      `SDK ${channel} missing ${marker}`,
    );
  }
  for (const channel of ['stdout', 'stderr']) {
    assert(!result[channel].includes(`${noisePrefix}exit:emitWarning:end`));
    if (!checks) assert(!result[channel].includes(`${noisePrefix}lease:`));
  }
}

function assertQuietEnvelope(result, expected, label) {
  const envelope = assertEnvelope(result, expected, label);
  assert(
    !result.stdout.includes(noisePrefix),
    `${label} stdout leaked a sentinel`,
  );
  return envelope;
}

function assertStandaloneMetadata(envelope, requestId, label) {
  assert.equal(envelope.requestId, requestId, `${label} requestId`);
  // The count includes the field itself and excludes the CLI's trailing LF.
  assert.equal(
    envelope.limits.responseBytes,
    Buffer.byteLength(JSON.stringify(envelope)),
    `${label} responseBytes`,
  );
}

function assertSessionOccurrences(value, sessionId, label) {
  if (value === null || typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value)) {
    const location = `${label}.${key}`;
    if (key === 'sessionId') assert.equal(nested, sessionId, location);
    else assertSessionOccurrences(nested, sessionId, location);
  }
}

function assertStandaloneIdentity(envelope, checks, label) {
  // Both envelope schemas have already been checked. The identities schema
  // allows omission for bootstrap failures, so pin the keys this row needs.
  const { identities } = envelope;
  if (checks) {
    for (const key of ['projectId', 'sessionId', 'revision', 'designSystem']) {
      assert(
        Object.hasOwn(identities, key),
        `${label} missing identities.${key}`,
      );
    }
    assert(envelope.result?.document, `${label} missing check document`);
  } else {
    assert.equal(
      identities.revision,
      undefined,
      `${label} pre-session revision`,
    );
  }
  const sessionId = checks ? identities.sessionId : undefined;
  assertSessionOccurrences(envelope, sessionId, label);
  return sessionId;
}

function comparableStandalone(envelope) {
  const body = { ...envelope, limits: { ...envelope.limits } };
  delete body.limits.responseBytes;
  const sessionId = body.identities.revision?.sessionId;
  // Result, diagnostics and references may repeat the session identity.
  return JSON.parse(JSON.stringify(body), (key, value) =>
    key === 'sessionId' && value === sessionId ? standaloneSession : value,
  );
}

function assertStandalonePayload(sdk, cli, label) {
  assert.deepEqual(
    comparableStandalone(cli),
    comparableStandalone(sdk),
    `${label} SDK/CLI envelope parity`,
  );
}

function assertStandaloneParity(sdk, cli, row, label, opened = new Set()) {
  assertStandaloneMetadata(sdk, row.requestId, `${label} SDK`);
  assertStandaloneMetadata(cli, row.requestId, `${label} CLI`);
  const checks = row.operation === 'check';
  const sdkSession = assertStandaloneIdentity(sdk, checks, `${label} SDK`);
  const cliSession = assertStandaloneIdentity(cli, checks, `${label} CLI`);
  if (checks) {
    assert.notEqual(
      sdkSession,
      cliSession,
      `${label} reused standalone sessionId`,
    );
    for (const sessionId of [sdkSession, cliSession]) {
      assert(
        !opened.has(sessionId),
        `${label} reused earlier standalone sessionId`,
      );
      opened.add(sessionId);
    }
  }
  assertStandalonePayload(sdk, cli, label);
}

function resizeEnvelope(envelope) {
  const sized = { ...envelope, limits: { ...envelope.limits } };
  let bytes = Buffer.byteLength(JSON.stringify(sized));
  while (sized.limits.responseBytes !== bytes) {
    sized.limits.responseBytes = bytes;
    bytes = Buffer.byteLength(JSON.stringify(sized));
  }
  return sized;
}

function assertStandaloneIdentityControls(sdk, cli, row, label) {
  const reject = (changedSdk, changedCli, reason) => {
    const pair = [changedSdk, changedCli].map(resizeEnvelope);
    for (const envelope of pair) assertEnvelopeFields(envelope, row, label);
    assert.throws(() => assertStandaloneParity(...pair, row, label), reason);
  };
  const foreignSession = '00000000-0000-4000-8000-000000000001';
  if (row.operation === 'session.open') {
    reject(
      sdk,
      { ...cli, identities: { ...cli.identities, sessionId: foreignSession } },
      /CLI\.identities\.sessionId/,
    );
    const revision = {
      projectId: 'unexpected',
      sessionId: foreignSession,
      revisionId: 1,
    };
    reject(
      sdk,
      { ...cli, identities: { ...cli.identities, revision } },
      /CLI pre-session revision/,
    );
    return;
  }

  const collision = JSON.parse(JSON.stringify(cli), (key, value) =>
    key === 'sessionId' ? sdk.identities.sessionId : value,
  );
  reject(sdk, collision, /reused standalone sessionId/);
  assert.throws(
    () =>
      assertStandaloneParity(
        sdk,
        cli,
        row,
        label,
        new Set([cli.identities.sessionId]),
      ),
    /reused earlier standalone sessionId/,
  );
  for (const key of ['projectId', 'sessionId', 'revision', 'designSystem']) {
    const pair = [sdk, cli].map((envelope) => {
      const identities = { ...envelope.identities };
      delete identities[key];
      return { ...envelope, identities };
    });
    reject(...pair, new RegExp(`missing identities\\.${key}`));
  }
  reject(
    { ...sdk, result: {} },
    { ...cli, result: {} },
    /missing check document/,
  );
  const malformed = resizeEnvelope({
    ...cli,
    identities: { ...cli.identities, sessionId: 'malformed' },
  });
  assert.throws(() => assertEnvelopeFields(malformed, row, label), {
    code: 'ERR_ASSERTION',
  });
  const atDifferentSession = (envelope) => {
    const changed = structuredClone(envelope);
    changed.result.document.revision.sessionId = foreignSession;
    return changed;
  };
  reject(
    atDifferentSession(sdk),
    atDifferentSession(cli),
    /result\.document\.revision\.sessionId/,
  );
  if (row.reason === 'validation-errors') {
    const changed = structuredClone(cli);
    changed.result.document.diagnostics[0].candidatesQuery.revision.sessionId =
      foreignSession;
    reject(sdk, changed, /candidatesQuery\.revision\.sessionId/);
  }
}

function assertLeaseTrace(entries, checks, label) {
  const leases = entries.filter((entry) =>
    Object.hasOwn(entry, 'leaseAtWrite'),
  );
  assert.deepEqual(
    leases,
    checks ? [{ leaseAtWrite: true }] : [],
    `${label} output lease during writes`,
  );
  const exits = entries.filter((entry) => Object.hasOwn(entry, 'leaseAtExit'));
  assert.deepEqual(
    exits,
    [{ leaseAtExit: false }],
    `${label} output lease before exit writes`,
  );
  const exit = entries.indexOf(exits[0]);
  if (checks) {
    assert.equal(entries[exit - 1], leases[0], `${label} lease write order`);
  }
  const attempts = [];
  for (const [index, entry] of entries.entries()) {
    if (entry === leases[0] || index === exit) continue;
    assert.equal(entry.moment === 'exit', index > exit, label);
    attempts.push(JSON.stringify(entry));
  }
  assert.deepEqual(
    attempts.sort(),
    expectedAttempts,
    `${label} writer attempts`,
  );
}

async function captureNoise(command, args, env, verify) {
  fs.rmSync(env.PMS_NOISE_TRACE, { force: true });
  let supervisor;
  const result = await capture(command, args, {
    overrides: env,
    onSpawn: (pid) => {
      supervisor = pid;
    },
  });
  return verify(result, supervisor);
}

const captureSource = new URL('./agent-packed-capture.mjs', import.meta.url);
const deadlineProbe = `
  import assert from 'node:assert/strict';
  import { spawn } from 'node:child_process';
  import { once } from 'node:events';
  import fs from 'node:fs';
  import { fileURLToPath } from 'node:url';
  const [captureSource, trace, collector, transport] = process.argv.slice(1);
  const { processStat } = await import(captureSource);
  const tty = transport === 'PTY';
  const groups = [];
  const outputs = new Set();
  for (let pid = process.pid; pid !== Number(collector);) {
    const { parent, group, session } = processStat(pid);
    assert.equal(pid, group);
    assert.equal(pid, session);
    groups.push(pid);
    for (const fd of [1, 2]) outputs.add(fs.readlinkSync('/proc/' + pid + '/fd/' + fd));
    pid = parent;
  }
  assert.equal(groups.length, tty ? 3 : 1);
  const watchers = new Map();
  for (const pid of fs.readdirSync('/proc').filter((name) => /^[1-9]\\d*$/.test(name))) {
    try {
      const { group, parent } = processStat(pid);
      if (!groups.includes(group)) continue;
      const [, file, action] = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\\0');
      if (file !== fileURLToPath(captureSource) || action !== 'watch') continue;
      assert.notEqual(parent, group, 'the watcher must be reparented before exec');
      assert(!watchers.has(group), 'one watcher per group');
      for (const fd of fs.readdirSync('/proc/' + pid + '/fd')) {
        const target = fs.readlinkSync('/proc/' + pid + '/fd/' + fd);
        if (Number(fd) <= 2) assert.equal(target, '/dev/null');
        assert(!outputs.has(target), 'watcher inherited a captured descriptor');
      }
      watchers.set(group, Number(pid));
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
    }
  }
  assert.deepEqual([...watchers.keys()].sort(), [...groups].sort());
  const descendant = spawn(process.execPath, ['-e',
    "process.on('SIGHUP', () => {}); setTimeout(() => {}, 7000)"],
    { stdio: 'inherit' },
  );
  await once(descendant, 'spawn');
  assert.equal(processStat(descendant.pid).group, groups[0]);
  fs.writeFileSync(trace, JSON.stringify({
    groups, watchers: [...watchers.values()], descendant: descendant.pid,
  }));
  if (!tty) process.exit(0);
  await once(descendant, 'exit');
`;

function isRunning(pid) {
  try {
    return processStat(pid).state !== 'Z';
  } catch (error) {
    // The process can end between the opening of its file and the reading.
    if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
    return false;
  }
}

async function assertCaptureDeadline(tty) {
  const transport = tty ? 'PTY' : 'pipe';
  const scratch = fs.mkdtempSync('agent-capture-deadline-');
  const traceFile = path.resolve(scratch, 'processes.json');
  let leader;
  try {
    const start = performance.now();
    await assert.rejects(
      capture(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          deadlineProbe,
          captureSource.href,
          traceFile,
          String(process.pid),
          transport,
        ],
        {
          tty,
          onSpawn(pid) {
            leader = pid;
          },
        },
      ),
      /capture exceeded 5000 ms/,
    );
    // eslint-disable-next-line pms-no-elapsed-assertion -- the deadline is the subject
    assert(
      performance.now() - start < captureTimeout + 1000,
      `${transport} deadline`,
    );
    const { groups, watchers, descendant } = JSON.parse(
      fs.readFileSync(traceFile, 'utf8'),
    );
    assert.equal(groups.at(-1), leader);
    const descendants = [...groups, ...watchers, descendant];
    for (
      let attempt = 0;
      attempt < 20 && descendants.some(isRunning);
      attempt++
    )
      await delay(25);
    assert(
      !isRunning(descendant),
      `the ${transport} holder survived the capture deadline`,
    );
    assert.deepEqual(
      descendants.filter(isRunning),
      [],
      `${transport} capture processes still running`,
    );
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

export async function assertCaptureDeadlines() {
  const witness = spawn(
    process.execPath,
    ['-e', "process.on('disconnect', () => {});"],
    { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] },
  );
  const exited = once(witness, 'exit');
  try {
    await once(witness, 'spawn');
    assert.equal(processStat(witness.pid).group, processStat('self').group);
    const results = await Promise.allSettled([
      assertCaptureDeadline(false),
      assertCaptureDeadline(true),
    ]);
    assert(
      isRunning(witness.pid),
      'the process outside the test groups must survive',
    );
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason;
    }
  } finally {
    if (witness.connected) witness.disconnect();
    await exited;
  }
}

// T2.6/T2.6a. The public SDK witnesses the same project in a fresh session.
export async function assertNoisyStandalone(executable) {
  await assertCaptureDeadlines();
  const source = fs.readFileSync(noiseSource, 'utf8');
  const opened = new Set();
  for (const [scenario, operation, status, outcome, reason] of [
    ['valid', 'check', 0, 'success', undefined],
    [
      'config-throws',
      'session.open',
      21,
      'constraint-violation',
      'config-threw',
    ],
    ['invalid', 'check', 21, 'constraint-violation', 'validation-errors'],
  ]) {
    const project = path.resolve(fs.mkdtempSync('agent-noise-'));
    try {
      const config = 'noisy.mjs';
      const configFile = path.join(project, config);
      fs.writeFileSync(configFile, source);
      fs.mkdirSync(path.join(project, 'src'));
      const token =
        scenario === 'invalid' ? 'colors.missing' : 'colors.action.primary';
      fs.writeFileSync(
        path.join(project, 'src', 'page.js'),
        `
        import { create, token } from '../generated/design.pandamstyle';
        export const styles = create({ base: { color: token('${token}') } });
      `,
      );
      const input = JSON.stringify({ config, mode: 'standalone' });
      const env = {
        PMS_NOISE_CASE: scenario,
        PMS_NOISE_TRACE: path.join(project, 'attempts.jsonl'),
        PMS_NOISE_LEASE:
          '@pandamstyle-output-' +
          createHash('sha256')
            .update(path.join(project, 'generated'))
            .digest('hex'),
      };
      const sdkOutput = path.join(project, 'sdk.json');
      const sdkArgs = [
        '--input-type=module',
        '--eval',
        sdkCheck,
        project,
        input,
        sdkOutput,
      ];
      const cliArgs = [
        'check',
        '--project',
        project,
        '--owner',
        'standalone',
        '--rev',
        'session',
        '--session-input',
        input,
      ];
      const requestId = scenario === 'invalid' ? 'packed-invalid' : undefined;
      if (requestId) {
        sdkArgs.push(requestId);
        cliArgs.push('--request-id', requestId);
      }
      const row = { operation, status, outcome, reason, requestId };
      const checks = operation === 'check';
      const assertFinished = async (supervisor, sdk) => {
        const [start, ...entries] = fs
          .readFileSync(env.PMS_NOISE_TRACE, 'utf8')
          .trimEnd()
          .split('\n')
          .map((line) => JSON.parse(line));
        const { pid } = start;
        assert(Number.isSafeInteger(pid) && pid > 0);
        if (sdk) assert.equal(pid, supervisor);
        else assert.notEqual(pid, supervisor);
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
        // The socket closes during watcher exit, before its reaper necessarily
        // removes the last process from the group.
        for (let attempt = 0; attempt < 20; attempt++) {
          try {
            process.kill(-supervisor, 0);
          } catch (error) {
            if (error.code !== 'ESRCH') throw error;
            break;
          }
          await delay(25);
        }
        assert.throws(() => process.kill(-supervisor, 0), { code: 'ESRCH' });
        assertLeaseTrace(entries, checks, `${scenario} ${sdk ? 'SDK' : 'CLI'}`);
        return entries;
      };

      const assertSdk = async (result, pid) => {
        const label = `T2.6a ${scenario} SDK`;
        assertExit(result, 0, label);
        await assertFinished(pid, true);
        const response = JSON.parse(fs.readFileSync(sdkOutput, 'utf8'));
        assertEnvelopeFields(response, row, label);
        if (!checks) assert.equal(response.diagnostics.length, 1, label);
        assertNoiseBytes(result, checks);
        return response;
      };

      const sdk = await captureNoise(process.execPath, sdkArgs, env, assertSdk);
      await captureNoise(executable, cliArgs, env, async (result, pid) => {
        const label = `T2.6 ${scenario}`;
        const cli = assertQuietEnvelope(result, row, label);
        assertStandaloneParity(sdk, cli, row, label, opened);
        assertStandaloneIdentityControls(sdk, cli, row, label);
        const wrongSize = {
          ...cli,
          limits: { ...cli.limits, responseBytes: 0 },
        };
        assert.throws(
          () => assertStandaloneParity(sdk, wrongSize, row, label),
          /responseBytes/,
        );
        const wrongId = { ...cli, requestId: 'unexpected' };
        assert.throws(
          () => assertStandaloneParity(sdk, wrongId, row, label),
          /requestId/,
        );
        if (requestId) {
          delete wrongId.requestId;
          assert.throws(
            () => assertStandaloneParity(sdk, wrongId, row, label),
            /requestId/,
          );
        }
        const entries = await assertFinished(pid, false);
        if (checks) {
          assert.throws(
            () =>
              assertLeaseTrace(
                entries.filter(
                  (entry) => !Object.hasOwn(entry, 'leaseAtWrite'),
                ),
                checks,
                label,
              ),
            /output lease during writes/,
          );
          assert.throws(
            () =>
              assertLeaseTrace(
                entries.map((entry) =>
                  Object.hasOwn(entry, 'leaseAtExit')
                    ? { leaseAtExit: true }
                    : entry,
                ),
                checks,
                label,
              ),
            /output lease before exit writes/,
          );
        } else {
          const dropped = { ...cli, diagnostics: [], diagnosticsTotal: 0 };
          const mutated = assertQuietEnvelope(
            { ...result, stdout: Buffer.from(JSON.stringify(dropped) + '\n') },
            row,
            label,
          );
          assert.throws(
            () => assertStandalonePayload(sdk, mutated, label),
            /SDK\/CLI envelope parity/,
          );
        }
        if (scenario !== 'valid') return;
        for (const mutate of [
          (copy) => {
            copy.result.document.ok = false;
          },
          (copy) => {
            copy.identities.designSystem.registryDigest = '0000000000000000';
          },
        ]) {
          const changed = structuredClone(cli);
          mutate(changed);
          assert.throws(
            () => assertStandalonePayload(sdk, changed, label),
            /SDK\/CLI envelope parity/,
          );
        }
        for (const channel of ['stdout', 'stderr']) {
          const extra = channel === 'stdout' ? 'parasite\n' : 'parasite';
          const polluted = {
            ...result,
            [channel]: Buffer.concat([result[channel], Buffer.from(extra)]),
          };
          assert.throws(
            () => assertQuietEnvelope(polluted, row, label),
            channel === 'stdout' ? /one LF-ended line/ : /stderr/,
          );
        }
      });

      if (scenario === 'valid') {
        const silent = source.replace(
          '(text) => console.info(text)',
          '() => {}',
        );
        assert.notEqual(silent, source);
        fs.writeFileSync(configFile, silent);
        fs.rmSync(sdkOutput);
        await captureNoise(process.execPath, sdkArgs, env, (result, pid) => {
          return assert.rejects(
            () => assertSdk(result, pid),
            /SDK stdout missing pms-config-noise:import:console\.info:end/,
          );
        });
      }
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  }
}

// T1.3. Record the request on entry to the real packed SDK, before the CLI
// can serialize or relabel its answer. With owner none there is one dispatch.
export async function assertRegistryCommands(
  executable,
  projectDir,
  workspace,
  capability,
  exitStatus,
) {
  async function invoke({ operation, view = 'compact', input = {} }) {
    const frame = { operation, protocolVersion: 1, view, input };
    const envelope = await workspace.dispatch(frame, { capability });
    const { result, dispatches } = await captureDispatch(
      executable,
      [
        operation,
        '--project',
        projectDir,
        '--owner',
        'none',
        '--view',
        view,
        '--input',
        JSON.stringify(input),
      ],
      operation,
    );
    assert.deepEqual(dispatches, [operation], `${operation} SDK dispatch`);
    assertEnvelope(
      result,
      {
        envelope,
        status: exitStatus[envelope.outcome],
        operation: envelope.operation,
        outcome: envelope.outcome,
        reason: envelope.failure?.reason,
      },
      operation,
    );
    return JSON.parse(result.stdout);
  }

  const names = [];
  const limit = 7;
  let request = {
    operation: 'protocol.operations',
    input: { page: { offset: 0, limit } },
  };
  for (;;) {
    const response = await invoke(request);
    assert.equal(response.outcome, 'success');
    assert.equal(response.page.offset, names.length);
    assert.equal(response.page.limit, limit);
    assert.equal(response.page.total, compiler.REGISTRY.names.length);
    assert.deepEqual(response.withheld, []);
    const { records } = response.result.page;
    assert.ok(records.length > 0 && records.length <= limit);
    names.push(...records.map((record) => record.name));
    if (!response.page.truncated) break;
    assert.ok(names.length < response.page.total);
    assert.equal(response.references.length, 1);
    [request] = response.references;
    assert.equal(request.operation, 'protocol.operations');
    assert.equal(request.input.page.offset, names.length);
  }
  assert.deepEqual(names, compiler.REGISTRY.names);
  for (const operation of names) {
    const response = await invoke({ operation });
    assert.equal(response.operation, operation);
    assert.notEqual(response.failure?.reason, 'unknown-operation');
  }
  for (const operation of [
    'help',
    'version',
    'protocol.no-such-operation',
    'ops',
  ]) {
    assert.ok(!names.includes(operation));
    const response = await invoke({ operation });
    assert.equal(response.outcome, 'invalid-input');
    assert.equal(response.failure.reason, 'unknown-operation');
  }
}

// T3.2. The host initializes from the fixture definition. Record evaluations
// of both possible CLI configs, including an unintended default lookup.
export async function assertSessionOpenModes(
  executable,
  projectDir,
  ownerPresent,
  invalidTransportRequest,
) {
  const fixture = ownerPresent ? 'F-live' : 'F-none';
  const config = 'session-open-probe.cjs';
  const configPath = path.join(projectDir, config);
  const defaultPath = path.join(projectDir, 'pandamstyle.config.js');
  const source = fs.readFileSync(defaultPath, 'utf8');
  const directory = fs.mkdtempSync('agent-open-');
  const markerFile = path.resolve(directory, 'config-evaluations');
  const requestMarker = 'request config evaluated\n';
  function markedConfig(marker) {
    return `'use strict';\nrequire('node:fs').appendFileSync(${JSON.stringify(markerFile)}, ${JSON.stringify(marker)});\n${source}`;
  }
  try {
    fs.writeFileSync(defaultPath, markedConfig('default config evaluated\n'));
    fs.writeFileSync(configPath, markedConfig(requestMarker));
    const denied = {
      operation: 'session.open',
      status: 23,
      outcome: 'denied-access',
      reason: 'missing-grant',
      capability: 'grant:load-config',
    };
    const attach = {
      envelope: invalidTransportRequest('schema-enum', ['argv', 'owner']),
      status: 20,
      outcome: 'invalid-input',
      reason: 'schema-enum',
    };
    const standalone = ownerPresent
      ? {
          operation: 'session.open',
          status: 23,
          outcome: 'denied-access',
          reason: 'owner-present',
        }
      : { operation: 'session.open', status: 0, outcome: 'success' };

    for (const [mode, expected] of [
      [null, denied],
      ['none', denied],
      ['attach', attach],
      ['standalone', standalone],
    ]) {
      const label = `${fixture} session.open owner=${mode ?? 'omitted'}`;
      fs.writeFileSync(markerFile, '');
      const args = [
        'session.open',
        '--project',
        projectDir,
        '--input',
        JSON.stringify({ config, mode: 'standalone' }),
      ];
      if (mode != null) args.push('--owner', mode);
      const { result, dispatches } = await captureDispatch(
        executable,
        args,
        label,
      );
      const envelope = assertEnvelope(result, expected, label);
      assert.equal(
        envelope.failure?.capability ?? null,
        expected.capability ?? null,
        label,
      );
      assert.equal(
        fs.readFileSync(markerFile, 'utf8'),
        mode === 'standalone' && !ownerPresent ? requestMarker : '',
        `${label}: config evaluations`,
      );
      assert.deepEqual(
        dispatches,
        mode === 'attach' ? [] : ['session.open'],
        `${label}: SDK dispatches`,
      );
    }
  } finally {
    try {
      fs.writeFileSync(defaultPath, source);
      fs.rmSync(configPath, { force: true });
    } finally {
      fs.rmSync(directory, { force: true, recursive: true });
    }
  }
}

export async function assertCaptureControls() {
  // Different invalid UTF-8 bytes, CR, LF and ESC catch decoding, newline
  // translation, ANSI stripping, crossed descriptors and merged streams.
  const stdout = [0x31, 0x1b, 0x0a, 0x0d, 0xff];
  const stderr = [0x32, 0x1b, 0x0d, 0x0a, 0xfe];
  for (const flags of colors) {
    for (const tty of [false, true]) {
      const observed = await capture(
        process.execPath,
        [
          '-e',
          `
        const assert = require('node:assert/strict');
        const fs = require('node:fs');
        const { isatty } = require('node:tty');
        assert.deepEqual([isatty(1), isatty(2)], [${tty}, ${tty}]);
        if (${tty}) assert.notEqual(fs.fstatSync(1).rdev, fs.fstatSync(2).rdev);
        for (const key of ['TERM', 'FORCE_COLOR', 'NO_COLOR']) {
          assert.equal(process.env[key], ${JSON.stringify(flags)}[key]);
        }
        fs.writeSync(1, Buffer.from(${JSON.stringify(stdout)}));
        fs.writeSync(2, Buffer.from(${JSON.stringify(stderr)}));
        process.exit(31);
      `,
        ],
        { tty, overrides: flags },
      );
      const label = `capture control ${tty ? 'PTY' : 'pipe'} ${JSON.stringify(flags)}`;
      assertExit(observed, 31, label);
      assert.deepEqual(observed.stdout, Buffer.from(stdout), label);
      assert.deepEqual(observed.stderr, Buffer.from(stderr), label);
    }
  }

  for (const tty of [false, true]) {
    fs.rmSync(trace, { force: true });
    const control = await capture(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      process.on('SIGINT', () => {});
      process.stdout.write('{}\\n', () => setTimeout(() => process.exit(31), 10));
    `,
      ],
      { tty, overrides: probeEnv },
    );
    const label = `uncontained preload control ${tty ? 'PTY' : 'pipe'}`;
    assertExit(control, 31, label);
    const liveTicks = assertTrace(label);
    assert(
      liveTicks > 0,
      `${label}: interval must fire before exit is requested`,
    );
    for (const [channel, names] of [
      ['stdout', ['console.log', 'stdout.write']],
      ['stderr', ['console.error', 'stderr.write']],
    ]) {
      const lines = (phase) =>
        names.map((name) => `${marker}${phase}:${name}\n`).join('');
      const expected =
        lines('startup') +
        (channel === 'stdout' ? '{}\n' : '') +
        lines('post-flush') +
        lines('live-timer').repeat(liveTicks) +
        lines('shutdown-timer') +
        lines('exit');
      assert.deepEqual(
        control[channel],
        Buffer.from(expected),
        `${label} ${channel}`,
      );
    }

    fs.rmSync(trace);
    const brief = await capture(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      const streams = [process.stdout, process.stderr];
      const original = streams.map((stream) => stream.write.bind(stream));
      const discard = () => true;
      for (const stream of streams) stream.write = discard;
      process.on('SIGINT', () => {});
      original[0]('{}\\n', () => {
        Promise.resolve().then(() => queueMicrotask(() => {
          for (const [index, stream] of streams.entries()) {
            stream.write = (...args) => discard(...args);
            stream.write = original[index];
            stream.write = discard;
            Object.defineProperty(stream, 'write', { value: original[index] });
            stream.write = discard;
            delete stream.write;
            stream.write = discard;
          }
          process.exit(31);
        }));
      });
    `,
      ],
      { tty, overrides: probeEnv },
    );
    const briefLabel = `brief writer control ${tty ? 'PTY' : 'pipe'}`;
    assertExit(brief, 31, briefLabel);
    assertTrace(briefLabel);
    for (const channel of ['stdout', 'stderr']) {
      const envelope = channel === 'stdout' ? '{}\n' : '';
      const probes = `${marker}writer-change:${channel}.write\n`.repeat(3);
      assert.deepEqual(
        brief[channel],
        Buffer.from(envelope + probes),
        `${briefLabel} ${channel}`,
      );
    }
  }
}

export async function assertOutputParity(executable, args, expected) {
  for (const flags of colors) {
    const label = `T2.5 ${expected.outcome} ${JSON.stringify(flags)}`;
    const pipe = await capture(executable, args, { overrides: flags });
    const pty = await capture(executable, args, {
      tty: true,
      overrides: flags,
    });
    assertEnvelope(pipe, expected, `${label} pipe`);
    assertExit(pty, expected.status, `${label} PTY`);
    for (const channel of ['stdout', 'stderr']) {
      assert.deepEqual(pty[channel], pipe[channel], `${label} PTY ${channel}`);
      for (const result of [pipe, pty]) {
        assert(
          !result[channel].includes(0x1b),
          `${label} ${channel} contains ESC`,
        );
      }
    }
  }
}

function assertTrace(label) {
  const attempts = (phase) =>
    ['console.log', 'stdout.write', 'console.error', 'stderr.write'].map(
      (method) => `attempt:${marker}${phase}:${method}`,
    );
  const actual = fs.readFileSync(trace, 'utf8').split('\n');
  const live = attempts('live-timer');
  const liveTicks = actual.filter((line) => line === live[0]).length;
  assert.deepEqual(
    actual,
    [
      ...attempts('startup'),
      'stdout-flushed',
      ...attempts('post-flush'),
      ...Array.from({ length: liveTicks }, () => live).flat(),
      'exit-requested',
      ...attempts('shutdown-timer'),
      ...attempts('exit'),
      '',
    ],
    label,
  );
  return liveTicks;
}

export async function assertLateWrites(executable, args, expected) {
  for (const tty of [false, true]) {
    fs.rmSync(trace, { force: true });
    const label = `T2.6c ${args[0]} (${expected.outcome}) ${tty ? 'PTY' : 'pipe'}`;
    const result = await capture(executable, args, {
      tty,
      overrides: probeEnv,
    });
    assertTrace(label);
    for (const channel of ['stdout', 'stderr']) {
      assert(!result[channel].includes(marker), `${label} ${channel} leaked`);
    }
    assertEnvelope(result, expected, label);
  }
}
