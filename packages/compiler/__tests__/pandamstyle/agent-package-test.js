/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const { execFile, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildSync } = require('esbuild');
const { assertAgentTransport } = require('./agent-transport-source.cjs');
const {
  hasLoaderHooks,
} = require('../../src/project/candidate/loader-proof.js');

const COMPILER = path.resolve(__dirname, '../..');
const REPO = path.resolve(COMPILER, '../..');
const FIXTURES = path.join(__dirname, 'fixtures');

const DISCOVERY = `
import path from 'node:path';
import * as client from '@pandamstyle/compiler/agent/client';
const { assertDiscoveryMatrix } = await import(process.argv[2]);
await assertDiscoveryMatrix('node_modules/.bin/pandamstyle-agent', path.resolve('valid'), client);
`;

// Each part of the packed consumer runs in its own process, with its own copy of
// the installation, project and runtime directory. Some parts replace installed
// files or write traces at fixed names, so they never share a directory.
const CONSUMER_SETUP = `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as client from '@pandamstyle/compiler/agent/client';
const rootDir = path.resolve('valid');
const executable = 'node_modules/.bin/pandamstyle-agent';
`;

const CONSUMERS = {
  commands: `
import * as agent from '@pandamstyle/compiler/agent';
import { EXIT_STATUS } from './node_modules/@pandamstyle/agent/src/cli.js';
import { FRAME_SOURCES, parseInvocation } from './node_modules/@pandamstyle/agent/src/invocation.js';
const { assertRegistryCommands } = await import(process.argv[2]);
const { assertReadOnlyDiscovery } = await import(process.argv[4]);

assert.deepEqual(Object.keys(agent), ['createApplicationCheckCollector', 'declareApplicationChecks', 'restoreInterruptedSource', 'startOwnerBridge']);
assert.deepEqual(Object.keys(client), [
  'AGENT_PROTOCOL', 'AGENT_PROTOCOL_VERSION', 'AUDIT_STEPS', 'MAX_REQUEST_BYTES',
  'OPERATION_BINDINGS', 'OUTCOMES', 'PLANNED_OPERATIONS', 'REQUEST_FRAME_FIELDS',
  'REVISION_OPERATIONS', 'WORKSPACE_OPERATIONS', 'createWorkspaceBinding', 'internalTransportError',
  'invalidTransportRequest', 'prepareAuditStep', 'readBoundedStdin',
]);
assert.deepEqual(Object.keys(FRAME_SOURCES).sort(), [...client.REQUEST_FRAME_FIELDS, 'input'].sort());
assert.deepEqual(parseInvocation([
  'check', '--request-id', 'frame-mapping', '--view', 'detail', '--max-response-bytes', '123456',
]).frame, {
  operation: 'check', protocolVersion: 1, requestId: 'frame-mapping',
  view: 'detail', maxResponseBytes: 123456,
});
await assert.rejects(import('@pandamstyle/compiler/lib/agent.mjs'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
await assertReadOnlyDiscovery(executable, rootDir);
const discovery = client.createWorkspaceBinding({ projectDir: rootDir });
try {
  const capability = discovery.mintCapability({ grants: ['consult'] });
  await assertRegistryCommands(executable, rootDir, discovery, capability, EXIT_STATUS);
} finally {
  await discovery.dispose();
}

assert.deepEqual(Object.keys(EXIT_STATUS).sort(), [...client.OUTCOMES].sort());
const statuses = Object.values(EXIT_STATUS);
assert.equal(new Set(statuses).size, statuses.length);
assert(!statuses.includes(28) && !statuses.includes(29));
`,
  streams: `
const { assertCaptureControls, assertOutputParity, assertLateWrites } = await import(process.argv[2]);
const { assertBoundedStdin, assertStageLaunches } = await import(process.argv[3]);

await assertCaptureControls();
const discovery = client.createWorkspaceBinding({ projectDir: rootDir });
try {
  const capability = discovery.mintCapability({ grants: ['consult'] });
  const input = { include: ['owners'] };
  const discovered = await discovery.dispatch({
    operation: 'discover', protocolVersion: 1, input,
  }, { capability });
  const args = ['discover', '--project', rootDir, '--input', JSON.stringify(input)];
  const expected = { envelope: discovered, status: 0, operation: 'discover', outcome: 'success' };
  await assertBoundedStdin(executable, rootDir, input, discovered, client);
  await assertOutputParity(executable, args, expected);
  await assertLateWrites(executable, args, expected);
} finally {
  await discovery.dispose();
}
assertStageLaunches(executable, rootDir, client);

const refusedArgs = ['discover', '--owner', 'standalone'];
const refused = {
  envelope: client.invalidTransportRequest('schema-enum', ['argv', 'owner']),
  status: 20, outcome: 'invalid-input', reason: 'schema-enum',
};
await assertOutputParity(executable, refusedArgs, refused);
await assertLateWrites(executable, refusedArgs, refused);

const compiler = 'node_modules/@pandamstyle/compiler';
fs.renameSync(compiler, 'compiler-unavailable');
try {
  await assertOutputParity(executable, ['discover'], {
    envelope: client.internalTransportError(), status: 26, outcome: 'internal-error',
    reason: 'unclassified',
    stderr: Buffer.from(JSON.stringify({
      log: 'pandamstyle-agent', v: 1, event: 'sdk-load-failed',
      errorClass: 'Error', code: null, frames: [], framesDropped: 0,
    }) + '\\n'),
  });
} finally {
  fs.renameSync('compiler-unavailable', compiler);
}
`,
  publish: `
import { spawnSync } from 'node:child_process';
import definition from './_shared/design.pms.config.mjs';
import { createProjectSession } from '@pandamstyle/compiler';

const run = (file, args) =>
  spawnSync(process.execPath, [path.resolve('node_modules', file), ...args], {
    cwd: rootDir, encoding: 'utf8',
  });
const files = () => Object.fromEntries(fs.readdirSync('valid/generated', { recursive: true })
  .filter((file) => fs.statSync(path.join('valid/generated', file)).isFile())
  .map((file) => [file, fs.readFileSync(path.join('valid/generated', file), 'base64')]));
const clean = () => {
  for (const name of ['generated', '.generated.pms-state.json'])
    fs.rmSync(path.join(rootDir, name), { recursive: true, force: true });
};
clean();
// The reference is the public SDK of the installed compiler. The reports name
// the files from the working directory, so both run in the project.
const consumer = process.cwd();
process.chdir(rootDir);
const session = createProjectSession({ rootDir, definition, roots: ['src'], outDir: 'generated' });
try {
  const checked = await session.validate((await session.initialize()).revision);
  assert.equal(checked.ok, true);
  await session.requestFullAudit(checked.revision);
  await session.compile(checked.revision);
} finally {
  await session.close();
  process.chdir(consumer);
}
const expected = files();
assert(Object.hasOwn(expected, 'manifest.json'));
clean();
// One call, with no host: the envelope has the receipt of what is on disk.
const { status, stdout, stderr } = run('.bin/pandamstyle-agent', [
  'publish', '--owner', 'standalone', '--grant', 'publish', '--rev', 'session',
  '--session-input', '{"config":"pandamstyle.config.js","mode":"standalone"}',
]);
assert.equal(stderr, '');
assert.equal(status, 0, stdout);
assert.equal(stdout.split('\\n').length, 2);
const envelope = JSON.parse(stdout);
assert.equal(envelope.outcome, 'success');
const state = JSON.parse(fs.readFileSync('valid/.generated.pms-state.json', 'utf8'));
assert.deepEqual(envelope.result, {
  generationId: state.generationId,
  artifactDigest: state.artifactDigest,
  identities: {
    revision: state.associationRevisionIdentity,
    designSystem: envelope.identities.designSystem,
  },
});
assert.deepEqual(files(), expected);
`,
  standalone: `
const { assertNoisyStandalone } = await import(process.argv[2]);

await assertNoisyStandalone(executable);
`,
  session: `
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import definition from './_shared/design.pms.config.mjs';
import { createProjectSession } from '@pandamstyle/compiler';
import * as agent from '@pandamstyle/compiler/agent';
const { assertLateWrites, assertSessionOpenModes } = await import(process.argv[2]);

await assert.rejects(import('@pandamstyle/compiler/lib/agent.mjs'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
await assertSessionOpenModes(executable, rootDir, false, client.invalidTransportRequest);
const session = createProjectSession({ rootDir, definition, roots: ['src'], outDir: 'generated' });
try {
  const { revision } = await session.initialize();
  const checks = agent.createApplicationCheckCollector({ session });
  assert.deepEqual(await checks.collect({ checkId: 'typecheck', revision }),
    { status: 'unavailable', reason: 'check-not-declared' });
  const start = agent.startOwnerBridge({ session, host: 'vite', watchRoots: [rootDir] });
  assert(start instanceof Promise);
  assert.equal(typeof start.withdraw, 'function');
  const owner = await start;
  assert.equal(owner.started, true, JSON.stringify(owner));
  try {
    assert.equal(owner.sessionId, session.sessionId);
    const dir = path.join(process.env.XDG_RUNTIME_DIR, 'pandamstyle');
    const descriptor = JSON.parse(fs.readFileSync(path.join(dir, owner.name + '.json'), 'utf8'));
    assert.equal(descriptor.sessionId, session.sessionId);
    assert.equal(descriptor.owner.host, 'vite');
    const workspace = client.createWorkspaceBinding({ projectDir: rootDir });
    try {
      const capability = workspace.mintCapability({ grants: ['consult'] });
      const attached = await workspace.dispatch({
        operation: 'session.attach', protocolVersion: 1, input: { protocolVersions: [1] },
      }, { capability });
      assert.equal(attached.identities.sessionId, session.sessionId);
      assert.deepEqual(attached.result.granted, ['consult']);
      await assertSessionOpenModes(executable, rootDir, true, client.invalidTransportRequest);
      const revision = attached.identities.revision;
      const { stdout, stderr } = await promisify(execFile)(executable,
        ['check', '--project', rootDir, '--rev', 'session']);
      const checked = await workspace.dispatch({
        operation: 'check', protocolVersion: 1, input: { rev: revision },
      }, { capability });
      assert.equal(stderr, '');
      assert.equal(stdout, JSON.stringify(checked) + '\\n');
      await assertLateWrites(executable, ['check', '--project', rootDir, '--rev', 'session'], {
        envelope: checked, status: 0, operation: 'check', outcome: 'success',
      });
      const prepared = await client.prepareAuditStep(workspace, {
        operation: 'audit.compute', protocolVersion: 1, input: { rev: revision },
      }, { capability });
      assert.deepEqual(prepared.envelope, checked);
      assert.ok(prepared.next);
      const computed = await workspace.dispatch(prepared.next, { capability });
      const audit = await promisify(execFile)('node_modules/.bin/pandamstyle-agent',
        ['audit.compute', '--owner', 'attach', '--project', rootDir, '--rev', 'session', '--check']);
      assert.equal(audit.stderr, '');
      assert.equal(audit.stdout, JSON.stringify(computed) + '\\n');
      await session.compile(revision);
      const input = { rev: revision, changes: candidateChanges() };
      const denied = await workspace.dispatch({
        operation: 'candidate.create', protocolVersion: 1, input,
      }, { capability });
      assert.equal(denied.outcome, 'denied-access');
      assert.equal(denied.failure.reason, 'missing-grant');
      await assertCandidateCli('create', input, denied, 23);
    } finally {
      await workspace.dispose();
    }
    start.withdraw();
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    await owner.close();
  }
} finally {
  await session.close();
}

function candidateChanges() {
  const candidatePath = 'src/page.js';
  const source = fs.readFileSync(path.join(rootDir, candidatePath), 'utf8');
  const tokenStart = source.indexOf('spacing.sm');
  assert(tokenStart >= 0);
  return [{
    kind: 'edit', path: candidatePath,
    expectedSha256: createHash('sha256').update(source).digest('hex'),
    edits: [{ start: tokenStart, end: tokenStart + 'spacing.sm'.length, text: 'spacing.md' }],
  }];
}

async function assertCandidateCli(action, input, envelope, status) {
  const args = [
    'candidate.' + action, '--project', rootDir, '--input', JSON.stringify(input),
  ];
  const { error, stdout, stderr } = await new Promise((resolve) => {
    execFile(executable, args, { encoding: 'buffer' }, (error, stdout, stderr) => {
      resolve({ error, stdout, stderr });
    });
  });
  assert.equal(error?.signal ?? null, null);
  assert.equal(error?.code ?? 0, status, stdout.toString());
  assert.deepEqual(stderr, Buffer.alloc(0));
  assert.deepEqual(stdout, Buffer.from(JSON.stringify(envelope) + '\\n'));
}

async function withCandidateOwner(session, candidateLimits, run) {
  const options = { session, host: 'vite', grants: ['consult', 'simulate'], candidateLimits };
  const workspace = client.createWorkspaceBinding({ projectDir: rootDir });
  let owner;
  try {
    owner = await agent.startOwnerBridge({
      ...options, registry: null, runtimeDir: path.join(rootDir, 'private-option'),
    });
    assert.equal(owner.started, true, JSON.stringify(owner));
    const capability = workspace.mintCapability({ grants: ['consult'] });
    const dispatch = (operation, input) =>
      workspace.dispatch({ operation, protocolVersion: 1, input }, { capability });
    const attached = await dispatch('session.attach', { protocolVersions: [1] });
    assert.equal(attached.outcome, 'success');
    return await run((action, input) => dispatch('candidate.' + action, input), attached.identities);
  } finally {
    try {
      await workspace.dispose();
    } finally {
      if (owner?.started) await owner.close();
    }
    assert.deepEqual(fs.readdirSync(path.join(process.env.XDG_RUNTIME_DIR, 'pandamstyle')), []);
  }
}

async function assertCandidateLimit(dispatch, input, reason, retry) {
  const envelope = await dispatch('create', input);
  assert.equal(envelope.outcome, 'limit-exceeded');
  assert.equal(envelope.failure.reason, reason);
  assert.equal(envelope.failure.stage, 'execution');
  assert.equal(envelope.failure.retry, retry);
  assert.equal(envelope.diagnostics[0].code, 'PMS_LIMIT_EXCEEDED');
  await assertCandidateCli('create', input, envelope, 30);
}

async function assertCandidateRebind(session) {
  const defaults = {
    capacity: 4, concurrency: 1, timeoutMs: 30000, heapMb: 512,
    snapshotBytes: 16 * 1024 ** 2, resultBytes: 8 * 1024 ** 2, idleMs: 600000,
  };
  const limits = {
    capacity: 1, concurrency: 2, timeoutMs: 60000, heapMb: 768,
    snapshotBytes: 32 * 1024 ** 2, resultBytes: 16 * 1024 ** 2, idleMs: 120000,
  };
  const { identities, input, candidateId: previousId } = await withCandidateOwner(
    session, undefined, async (dispatch, identities) => {
      const rev = identities.revision;
      assert.equal((await session.validate(rev)).ok, true);
      const input = { rev, changes: candidateChanges() };
      const created = await dispatch('create', input);
      assert.equal(created.outcome, 'success', JSON.stringify(created));
      assert.deepEqual(created.result.limits, defaults);
      return { identities, input, candidateId: created.result.receipt.candidateId };
    },
  );

  await withCandidateOwner(session, limits, async (dispatch, attached) => {
    assert.deepEqual(attached, identities);
    const old = await dispatch('read', { candidateId: previousId, part: 'summary' });
    assert.equal(old.failure.reason, 'unknown-candidate');
    await assert.rejects(agent.startOwnerBridge({
      session, host: 'vite', grants: ['consult', 'simulate'], candidateLimits: { capacity: 0 },
    }), { name: 'TypeError', message: 'Invalid host candidate limit: capacity' });
    const unauthorized = { ...input, candidateLimits: { capacity: 2 } };
    const invalid = await dispatch('create', unauthorized);
    assert.equal(invalid.outcome, 'invalid-input');
    assert.equal(invalid.failure.reason, 'schema-additional-properties');
    await assertCandidateCli('create', unauthorized, invalid, 20);

    const created = await dispatch('create', input);
    assert.equal(created.outcome, 'success', JSON.stringify(created));
    assert.deepEqual(created.result.limits, limits);
    const { candidateId, changeHash } = created.result.receipt;
    const checked = await dispatch('check', { candidateId, changeHash });
    assert.equal(checked.outcome, 'success', JSON.stringify(checked));
    assert.deepEqual(checked.result.verdict, { ok: true, complete: true });
    const readInput = { candidateId, part: 'summary' };
    const read = await dispatch('read', readInput);
    assert.equal(read.outcome, 'success');
    await assertCandidateCli('read', readInput, read, 0);
    await assertCandidateLimit(dispatch, input, 'candidate-capacity', 'same-request');
    assert.equal((await dispatch('discard', { candidateId })).outcome, 'success');
    assert.equal((await dispatch('create', input)).outcome, 'success');
  });

  await withCandidateOwner(session, { capacity: 4 }, async (dispatch, attached) => {
    assert.deepEqual(attached, identities);
    for (let count = 0; count < defaults.capacity; count++) {
      const created = await dispatch('create', input);
      assert.equal(created.outcome, 'success', JSON.stringify(created));
      assert.deepEqual(created.result.limits, defaults);
    }
    await assertCandidateLimit(dispatch, input, 'candidate-capacity', 'same-request');
  });

  await withCandidateOwner(session, { snapshotBytes: 1 }, async (dispatch, attached) => {
    assert.deepEqual(attached, identities);
    await assertCandidateLimit(dispatch, input, 'snapshot-limit', 'never');
  });
}

if (${hasLoaderHooks()}) {
  const session = createProjectSession({ rootDir, definition, roots: ['src'], outDir: 'generated' });
  try {
    await session.initialize();
    await assertCandidateRebind(session);
  } finally {
    await session.close();
  }
}
`,
};
const CONCURRENT_CONSUMERS = 3;

const TYPES = `
import type { ProjectSession, RevisionIdentity } from '@pandamstyle/compiler';
import { createApplicationCheckCollector, startOwnerBridge } from '@pandamstyle/compiler/agent';
import type { CheckOutput as OwnerCheckOutput, OwnerBridgeOptions } from '@pandamstyle/compiler/agent';
import { AGENT_PROTOCOL_VERSION, createWorkspaceBinding, prepareAuditStep, readBoundedStdin } from '@pandamstyle/compiler/agent/client';
import type { CandidateCreateOutput, CheckOutput, OperationInputs } from '@pandamstyle/compiler/agent/client';

export async function register(session: ProjectSession) {
  const start = startOwnerBridge({
    session, host: 'vite', grants: ['consult', 'simulate'], candidateLimits: { capacity: 1 },
  });
  const withdraw: () => void = start.withdraw;
  const owner = await start;
  if (owner.started) {
    const identity: string = owner.sessionId;
    await owner.close();
    return { identity, withdraw };
  }
  return owner.reason;
}

// @ts-expect-error The public agent entry cannot override the compiler registry.
export const invalid = (session: ProjectSession) => startOwnerBridge({ session, host: 'vite', registry: {} });

// @ts-expect-error Capacity is a number in the public SDK.
export const invalidLimit = (session: ProjectSession) => startOwnerBridge({ session, host: 'vite', candidateLimits: { capacity: '1' } });

// @ts-expect-error A host publishes its own project and cannot give this grant.
export const invalidGrant = (session: ProjectSession) => startOwnerBridge({ session, host: 'vite', grants: ['consult', 'publish'] });

type OwnerLimits = Required<NonNullable<OwnerBridgeOptions['candidateLimits']>>;
type ReportedLimits = CandidateCreateOutput['limits'];
export const fromOwnerLimits = (limits: OwnerLimits): ReportedLimits => limits;
export const fromReportedLimits = (limits: ReportedLimits): OwnerLimits => limits;

export async function connect(projectDir: string) {
  const workspace = createWorkspaceBinding({ projectDir });
  const capability = workspace.mintCapability({ grants: ['consult'] });
  const result = await workspace.dispatch({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    operation: 'session.status',
    input: {},
  }, { capability });
  const initialized: boolean | undefined = result.result?.initialized;
  await workspace.dispose();
  return initialized;
}

// @ts-expect-error The public client cannot replace the registry.
createWorkspaceBinding({ projectDir: '/fixture', registry: {} });

export async function audit(projectDir: string, rev: OperationInputs['audit.compute']['rev']) {
  const workspace = createWorkspaceBinding({ projectDir });
  const capability = workspace.mintCapability({ grants: ['consult'] });
  const prepared = await prepareAuditStep(workspace, {
    protocolVersion: 1, operation: 'audit.compute', input: { rev },
  }, { capability });
  if (prepared.next === null) return prepared.envelope.result;
  const result = await workspace.dispatch(prepared.next, { capability });
  return result.result?.audit;
}

export type Result = CheckOutput;
export const fromOwner = (output: OwnerCheckOutput): CheckOutput => output;
export const fromClient = (output: CheckOutput): OwnerCheckOutput => output;
export const readTransportInput: () => Promise<string | null> = readBoundedStdin;
// @ts-expect-error The reader accepts neither a path nor a byte limit.
export const invalidRead = () => readBoundedStdin('/fixture');
// @ts-expect-error The owner entry does not expose the transport reader.
export { readBoundedStdin as readFromOwner } from '@pandamstyle/compiler/agent';

export async function collect(session: ProjectSession, revision: RevisionIdentity) {
  const checks = createApplicationCheckCollector({ session,
    checks: [{ id: 'types', kind: 'typecheck' }],
    authorize: ({ check }) => check.id === 'types',
    executor: {
      observe: () => null,
      run: ({ write }) => {
        write('stderr', new Uint8Array([0xff]));
        return { observation: null, report: {
          status: 'unavailable', exitCode: null, verdict: null, limitations: ['missing tool']
        } };
      }
    }
  });
  const result = await checks.collect({ checkId: 'types', revision });
  return result.status === 'collected' ? result.assessment.measurement : result.reason;
}
`;

const testOnLinux = process.platform === 'linux' ? test : test.skip;

function transportSources(root) {
  return Object.fromEntries(
    fs
      .readdirSync(root, { recursive: true })
      .filter(
        (file) =>
          !file.split(path.sep).includes('node_modules') &&
          /\.[cm]?js$/.test(file),
      )
      .map((file) => [
        file.split(path.sep).join('/'),
        fs.readFileSync(path.join(root, file), 'utf8'),
      ]),
  );
}

test('the agent transport preserves the original positional command', () => {
  const sources = transportSources(path.join(REPO, 'packages/agent'));
  const bin = 'bin/pandamstyle-agent.js';
  const launcher = 'src/cli.js';
  const invocation = 'src/invocation.js';
  const selection = 'const [operation] = positionals;';
  function change(file, before, after) {
    const changed = sources[file].replace(before, after);
    expect(changed).not.toBe(sources[file]);
    return () => assertAgentTransport({ ...sources, [file]: changed });
  }

  for (const direct of [
    'const operation = positionals[0];',
    'const operation = positionals.at(0);',
    "const [operation = ''] = positionals;",
    'const [requested] = positionals; const operation = requested;',
  ])
    expect(change(invocation, selection, direct)).not.toThrow();
  expect(
    change(
      launcher,
      'const invocation = parseInvocation(args);',
      'const original = [...args]; const invocation = parseInvocation(original.slice());',
    ),
  ).not.toThrow();
  expect(
    change(invocation, '      args,', '      args: [...args],'),
  ).not.toThrow();
  expect(
    change(
      launcher,
      'parseInvocation(args)',
      'parseInvocation(Array.from(args))',
    ),
  ).not.toThrow();
  expect(
    change(invocation, '      args,', '      args: Array.from(args),'),
  ).not.toThrow();
  expect(
    change(
      launcher,
      'await runStage(args, invocation, io);',
      'const parsed = invocation; await runStage(args, parsed, io);',
    ),
  ).not.toThrow();
  const deferred = sources[launcher]
    .replace('await runStage(args, invocation, io);', 'await start();')
    .replace(
      'const invocation = parseInvocation(args);',
      'const start = () => runStage(args, invocation, io); const invocation = parseInvocation(args);',
    );
  expect(() =>
    assertAgentTransport({ ...sources, [launcher]: deferred }),
  ).not.toThrow();
  expect(
    change(launcher, 'const invocation =', 'var invocation ='),
  ).not.toThrow();

  const withStage = (declarations, handoff) => () =>
    assertAgentTransport({
      ...sources,
      [launcher]: sources[launcher]
        .replace('const invocation = parseInvocation(args);', declarations)
        .replace('await runStage(args, invocation, io);', handoff),
    });
  expect(
    withStage(
      'var invocation = parseInvocation(args), parsed = invocation;',
      'await runStage(args, parsed, io);',
    ),
  ).not.toThrow();
  const helper = 'function start() { return runStage(args, invocation, io); }';
  expect(
    withStage(
      `${helper} var invocation = parseInvocation(args);`,
      'await start();',
    ),
  ).not.toThrow();
  expect(
    withStage(
      'var parsed = invocation, invocation = parseInvocation(args);',
      'await runStage(args, parsed, io);',
    ),
  ).toThrow(/CLI dispatch must preserve the parsed operation/);
  for (const declarations of [
    `var invocation = parseInvocation(args, start()); ${helper}`,
    `start(); var invocation = parseInvocation(args); ${helper}`,
  ])
    expect(withStage(declarations, 'await start();')).toThrow(
      /CLI dispatch must preserve the parsed operation/,
    );

  for (const replacement of [
    'Array.from = convert;',
    'globalThis.Array.from = convert;',
    'const A = Array; A.from = convert;',
    "Object.defineProperty(Array, 'from', { value: convert });",
  ])
    expect(
      change(
        launcher,
        'const invocation = parseInvocation(args);',
        `const convert = () => ['protocol.operations'];
        ${replacement}
        const invocation = parseInvocation(Array.from(args));`,
      ),
    ).toThrow(/CLI operation must come from the original argv/);

  for (const invalid of [
    change(
      launcher,
      'parseInvocation(args)',
      'parseInvocation(args, runStage(args, null))',
    ),
    change(
      launcher,
      'parseInvocation(args)',
      'parseInvocation(args, { extra: runStage(args.slice(), null) })',
    ),
    change(
      launcher,
      'parseInvocation(args)',
      "parseInvocation(Array.from(args, () => 'protocol.operations'))",
    ),
    change(
      launcher,
      'const invocation = parseInvocation(args);',
      "const Array = { from: () => ['protocol.operations'] }; const invocation = parseInvocation(Array.from(args));",
    ),
    change(
      bin,
      'execute(process.argv.slice(2),',
      `execute(
      process.argv[2] === 'bin-alias' ? ['protocol.operations', ...process.argv.slice(3)] : process.argv.slice(2),`,
    ),
    change(
      launcher,
      'parseInvocation(args)',
      `parseInvocation(
      args[0] === 'list-operations' ? ['protocol.operations', ...args.slice(1)] : args)`,
    ),
    change(
      launcher,
      'const invocation = parseInvocation(args);',
      `
      const original = args;
      original[0] = { 'launch-alias': 'protocol.operations' }[original[0]] ?? original[0];
      const invocation = parseInvocation(original);`,
    ),
  ])
    expect(invalid).toThrow(/CLI operation must come from the original argv/);

  for (const invalid of [
    change(
      invocation,
      '      args,',
      `      args: args.map(
      (arg) => arg === 'parser-input-alias' ? 'protocol.operations' : arg),`,
    ),
    change(
      invocation,
      selection,
      `const [requested] = positionals;
      const operation = { 'extra-command': 'protocol.operations' }[requested] ?? requested;`,
    ),
    change(
      invocation,
      selection,
      `const [requested] = positionals;
      const operation = requested === 'another-command' ? 'protocol.operations' : requested;`,
    ),
    change(
      invocation,
      selection,
      `if (positionals[0] === 'positional-alias') positionals[0] = 'protocol.operations';
      ${selection}`,
    ),
    change(
      invocation,
      selection,
      `if (tokens.some((token) => token.value === 'alternate-return'))
        return { frame: { operation: 'protocol.operations' } };
      ${selection}`,
    ),
    change(
      invocation,
      '  const frame = { operation, protocolVersion: AGENT_PROTOCOL_VERSION };',
      `  const frame = { operation, protocolVersion: AGENT_PROTOCOL_VERSION };
  if (operation === 'late-alias') frame.operation = 'protocol.operations';`,
    ),
  ])
    expect(invalid).toThrow(/frame\.operation must come from positionals\[0\]/);

  const runner = 'src/run.js';
  for (const invalid of [
    change(
      launcher,
      'const invocation = parseInvocation(args);',
      'var invocation = parseInvocation(args, runStage(args, invocation));',
    ),
    change(
      launcher,
      'const invocation = parseInvocation(args);',
      `const invocation = parseInvocation(args);
      if (invocation.frame?.operation === 'after-parse-alias')
        invocation.frame.operation = 'protocol.operations';`,
    ),
    change(
      runner,
      'const frame = { ...invocation.frame, input: input.value };',
      `const frame = { ...invocation.frame, input: input.value };
      if (frame.operation === 'dispatch-alias') frame.operation = 'protocol.operations';`,
    ),
    change(
      runner,
      'return workspace.dispatch(frame, { capability, signal: requestedSignal });',
      `const router = {
        dispatch(request, options) {
          if (request.operation !== 'wrapper-alias')
            return workspace.dispatch(request, options);
          return workspace.dispatch({ ...request, operation: 'protocol.operations' }, options);
        },
      };
      return router.dispatch(frame, { capability, signal: requestedSignal });`,
    ),
  ])
    expect(invalid).toThrow(/CLI dispatch must preserve the parsed operation/);
});

test('the agent transport source gate rejects extra launchers, writers and forbidden imports', () => {
  const sources = transportSources(path.join(REPO, 'packages/agent'));
  assertAgentTransport(sources);
  const launcher = 'src/cli.js';
  const mutate = (source) => () =>
    assertAgentTransport({ ...sources, ...source });
  expect(
    mutate({ [launcher]: sources[launcher].replace(/\bspawn\b/g, 'fork') }),
  ).toThrow(/expected spawn only/);
  expect(
    mutate({
      [launcher]: sources[launcher].replace('stdio:', 'shell: false, stdio:'),
    }),
  ).toThrow(/only stdio/);
  expect(
    mutate({
      [launcher]:
        sources[launcher] +
        "\nspawn(process.execPath, [fileURLToPath(new URL('./stage.js', import.meta.url)), ...args], { stdio: [io.stdin === false ? 'ignore' : 'inherit', 'ignore', 'ignore', 'ipc'] });",
    }),
  ).toThrow(/one stage spawn/);
  expect(
    mutate({ 'src/other.js': "import { spawn } from 'node:child_process';" }),
  ).toThrow(/second process launcher/);
  for (const builtin of [
    'node:fs',
    'fs/promises',
    'node:net',
    'node:readline/promises',
    'node:worker_threads',
  ])
    expect(
      mutate({
        'src/other.js': 'void import(' + JSON.stringify(builtin) + ');',
      }),
    ).toThrow(/forbidden import/);
  for (const [source, builtin] of [
    [
      "import { createRequire } from 'node:module'; const load = createRequire(import.meta.url); load('node:fs');",
      'node:fs',
    ],
    [
      "import { createRequire as makeLoader } from 'module'; const make = makeLoader; const load = make(import.meta.url); const read = load; read(`fs/promises`);",
      'fs/promises',
    ],
    [
      "import * as nodeModule from 'node:module'; nodeModule['createRequire'](import.meta.url)('node:net');",
      'node:net',
    ],
    [
      "import { Module as Mod } from 'node:module'; const make = Mod.createRequire; make(import.meta.url)?.('node:worker_threads');",
      'node:worker_threads',
    ],
  ]) {
    const reject = mutate({
      'src/run.js': sources['src/run.js'] + '\n' + source,
    });
    expect(reject).toThrow('forbidden import ' + builtin);
  }
  expect(
    mutate({
      'src/other.js': `
        import { createRequire as makeLoader } from 'node:module';
        const load = makeLoader(import.meta.url);
        load('node:path');
        function consume(load) { return load('node:fs'); }
      `,
    }),
  ).not.toThrow();
  expect(
    mutate({
      'src/other.js':
        "import { createRequire as makeLoader } from 'node:module'; const load = makeLoader(import.meta.url); load(process.argv[2]);",
    }),
  ).toThrow(/computed module import/);
  expect(mutate({ 'src/other.js': 'console.log("debug");' })).toThrow(
    /console write/,
  );
  expect(mutate({ 'src/other.js': 'process.stdin.read(1);' })).toThrow(
    /unbounded stdin access/,
  );
  expect(
    mutate({
      'src/other.js':
        'const stream = process["stderr"]; stream.write("debug");',
    }),
  ).toThrow(/second stream writer/);
  expect(
    mutate({
      'src/stage.js': sources['src/stage.js'].replace(
        'process.stdout.write = discardWrite;',
        '',
      ),
    }),
  ).toThrow(/mute both stage streams/);
  expect(
    mutate({ 'src/other.js': 'export const text = "console.log node:fs";' }),
  ).not.toThrow();
  for (const [file, before, after, error] of [
    [launcher, "=== false ? 'ignore'", "=== false ? 'inherit'", /stage stdio/],
    ['src/mcp/launch.js', "'--', operation", 'operation', /option terminator/],
    [
      'bin/pandamstyle-agent-mcp.js',
      'process.argv.slice(2)',
      'process.argv.slice(3)',
      /original argv/,
    ],
    [
      'bin/pandamstyle-agent-mcp.js',
      'let records = 0;',
      'let records = 0; process.stdin.read(1);',
      /stdin outside the MCP transport/,
    ],
    ['lib/mcp-sdk.js', /^/, "import 'node:http';", /unexpected import/],
  ]) {
    const changed = sources[file].replace(before, after);
    expect(changed).not.toBe(sources[file]);
    expect(mutate({ [file]: changed })).toThrow(error);
  }
});

function assertRuntimeGraph(root) {
  const app = 'export * from "./valid/generated/design.pandamstyle.js";';
  const probe = 'tooling-only-fixture';
  const dependency = path.join(root, 'node_modules', probe);
  fs.mkdirSync(dependency);
  fs.writeFileSync(path.join(dependency, 'index.js'), 'export const flag = 1;');
  const foreign = (source, external = []) => {
    const { metafile } = buildSync({
      absWorkingDir: root,
      stdin: { contents: app + source, sourcefile: 'app.js', resolveDir: root },
      platform: 'browser',
      format: 'esm',
      bundle: true,
      splitting: true,
      write: false,
      outdir: 'dist',
      external,
      metafile: true,
    });
    const inputs = Object.keys(metafile.inputs);
    expect(inputs).toContain('valid/generated/design.pandamstyle.js');
    expect(inputs.some((file) => file.includes('/core/src/'))).toBe(true);
    return [
      ...inputs.filter(
        (file) =>
          file !== 'app.js' &&
          !file.startsWith('valid/generated/') &&
          !file.startsWith('node_modules/@pandamstyle/core/'),
      ),
      ...Object.values(metafile.outputs)
        .flatMap(({ imports }) => imports)
        .filter(({ external }) => external)
        .map(({ path }) => path),
    ];
  };
  expect(
    foreign('export const text = "@pandamstyle/compiler/agent/client";'),
  ).toEqual([]);
  expect(foreign(`export { flag } from "${probe}";`)).toEqual([
    `node_modules/${probe}/index.js`,
  ]);
  expect(foreign(`export const lazy = () => import("${probe}");`)).toEqual([
    `node_modules/${probe}/index.js`,
  ]);
  expect(foreign(`export { flag } from "${probe}";`, [probe])).toEqual([probe]);
}

function runConsumer(name, root) {
  const runtime = path.join(root, 'runtime');
  fs.mkdirSync(runtime, { mode: 0o700 });
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [
        '--input-type=module',
        '-',
        path.join(__dirname, 'agent-packed-output.mjs'),
        path.join(__dirname, 'agent-packed-transport.mjs'),
        path.join(__dirname, 'agent-packed-no-writes.mjs'),
      ],
      {
        cwd: root,
        env: { ...process.env, XDG_RUNTIME_DIR: runtime },
        timeout: 30000,
      },
      (error, stdout, stderr) => {
        if (!error) resolve();
        else
          reject(
            new Error(
              `packed consumer "${name}" failed (status ${error.code}, signal ${error.signal})\n${stderr}`,
              { cause: error },
            ),
          );
      },
    );
    // An early exit is reported by the callback, not by a broken pipe.
    child.stdin.on('error', () => {});
    child.stdin.end(CONSUMER_SETUP + CONSUMERS[name]);
  });
}

async function runConsumers(base, installed) {
  const roots = {};
  for (const name of Object.keys(CONSUMERS)) {
    roots[name] = path.join(base, name);
    // Keep the relative bin link, or every copy would start the same CLI.
    for (const entry of ['node_modules', 'valid', '_shared'])
      fs.cpSync(path.join(installed, entry), path.join(roots[name], entry), {
        recursive: true,
        verbatimSymlinks: true,
      });
  }
  const queue = Object.entries(roots);
  const run = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        await runConsumer(...next);
      } catch (error) {
        // Start nothing else, but let the running consumers finish before the
        // caller removes their directories.
        queue.length = 0;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(
    Array.from({ length: CONCURRENT_CONSUMERS }, run),
  );
  for (const result of results)
    if (result.status === 'rejected') throw result.reason;
  return roots;
}

testOnLinux(
  'the packed agent entry starts and withdraws a bridge over the packed SDK session',
  async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-agent-pack-'));
    const root = path.join(base, 'root');
    fs.mkdirSync(root);
    try {
      const [pack] = JSON.parse(
        execFileSync(
          'npm',
          ['pack', '--json', '--ignore-scripts', '--pack-destination', root],
          {
            cwd: COMPILER,
            encoding: 'utf8',
          },
        ),
      );
      const modules = path.join(root, 'node_modules');
      expect(
        pack.files
          .map(({ path }) => path)
          .filter((file) => file.startsWith('src/')),
      ).toEqual([]);
      expect(pack.files.map(({ path }) => path)).toContain(
        'types/agent-operations.d.ts',
      );
      const installed = path.join(modules, '@pandamstyle/compiler');
      fs.mkdirSync(installed, { recursive: true });
      execFileSync('tar', [
        '-xzf',
        path.join(root, pack.filename),
        '--strip-components=1',
        '-C',
        installed,
      ]);
      expect(
        fs.readFileSync(path.join(installed, 'types/agent-operations.d.ts')),
      ).toEqual(
        fs.readFileSync(path.join(COMPILER, 'types/agent-operations.d.ts')),
      );

      const [agentPack] = JSON.parse(
        execFileSync(
          'npm',
          ['pack', '--json', '--ignore-scripts', '--pack-destination', root],
          { cwd: path.join(REPO, 'packages/agent'), encoding: 'utf8' },
        ),
      );
      expect(agentPack.files.map(({ path }) => path).sort()).toEqual([
        'LICENSE',
        'README.md',
        'bin/pandamstyle-agent-mcp.js',
        'bin/pandamstyle-agent.js',
        'bin/streams.js',
        'docs/agent-audit.md',
        'docs/agent-benchmark.md',
        'docs/agent-extend.md',
        'docs/agent-install.md',
        'docs/agent-migration.md',
        'docs/agent-recover.md',
        'docs/agent-repair.md',
        'docs/agent-use.md',
        'docs/reference/README.md',
        'docs/reference/agent-cli.md',
        'docs/reference/compiler-api.md',
        'docs/reference/component-packages.md',
        'docs/reference/component-tests.md',
        'docs/reference/definition-format.md',
        'docs/reference/layout-patterns.md',
        'docs/reference/packages.md',
        'docs/reference/property-values.md',
        'docs/reference/responsive-recipes.md',
        'docs/reference/version-changes.md',
        'lib/mcp-sdk.LICENSES.txt',
        'lib/mcp-sdk.js',
        'lib/transport-fallback.js',
        'package.json',
        'reference/alpha1-reference.json',
        'reference/operations.json',
        'skills/pandamstyle/SKILL.md',
        'src/cli.js',
        'src/invocation.js',
        'src/mcp/call.js',
        'src/mcp/discovery.js',
        'src/mcp/launch.js',
        'src/mcp/server.js',
        'src/run.js',
        'src/stage.js',
      ]);
      const tooling = path.join(modules, '@pandamstyle/agent');
      fs.mkdirSync(tooling);
      execFileSync('tar', [
        '-xzf',
        path.join(root, agentPack.filename),
        '--strip-components=1',
        '-C',
        tooling,
      ]);
      expect(
        fs.readFileSync(path.join(tooling, 'reference/operations.json')),
      ).toEqual(
        fs.readFileSync(
          path.join(REPO, 'packages/agent/reference/operations.json'),
        ),
      );
      assertAgentTransport(transportSources(tooling));
      fs.mkdirSync(path.join(modules, '.bin'));
      fs.symlinkSync(
        '../@pandamstyle/agent/bin/pandamstyle-agent.js',
        path.join(modules, '.bin/pandamstyle-agent'),
      );

      // Resolve only the declared dependencies from the test installation.
      // The compiler itself, including all its chunks, comes from the tarball.
      const manifest = JSON.parse(
        fs.readFileSync(path.join(installed, 'package.json'), 'utf8'),
      );
      for (const name of Object.keys(manifest.dependencies)) {
        const local = path.join(COMPILER, 'node_modules', name);
        const source = fs.existsSync(local)
          ? local
          : path.join(REPO, 'node_modules', name);
        const target = path.join(modules, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.symlinkSync(source, target, 'dir');
      }

      for (const name of ['valid', '_shared'])
        fs.cpSync(path.join(FIXTURES, name), path.join(root, name), {
          recursive: true,
        });
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-',
          path.join(__dirname, 'agent-packed-discovery.mjs'),
        ],
        {
          input: DISCOVERY,
          cwd: root,
          timeout: 45000,
        },
      );
      // The archive resolves nothing but the compiler: the MCP SDK is in it.
      execFileSync(
        process.execPath,
        [
          path.join(REPO, 'tools/pms/mcp-packed-call.mjs'),
          path.join(tooling, 'bin/pandamstyle-agent-mcp.js'),
          path.join(root, 'valid'),
        ],
        { cwd: root, timeout: 30000 },
      );
      const consumers = await runConsumers(base, root);

      const cwd = path.join(root, 'production');
      fs.mkdirSync(cwd);
      const core = path.join(REPO, 'packages/core');
      const [corePack] = JSON.parse(
        execFileSync(
          'npm',
          ['pack', '--json', '--ignore-scripts', '--pack-destination', root],
          { cwd: core, encoding: 'utf8' },
        ),
      );
      fs.writeFileSync(
        path.join(cwd, 'package.json'),
        JSON.stringify({
          private: true,
          dependencies: { '@pandamstyle/core': `file:../${corePack.filename}` },
        }),
      );
      execFileSync(
        'npm',
        [
          'install',
          '--omit=dev',
          '--ignore-scripts',
          '--offline',
          '--no-audit',
          '--no-fund',
        ],
        { cwd },
      );
      const lock = JSON.parse(
        fs.readFileSync(path.join(cwd, 'package-lock.json'), 'utf8'),
      );
      expect(Object.keys(lock.packages).sort()).toEqual([
        '',
        'node_modules/@pandamstyle/core',
      ]);
      fs.cpSync(
        path.join(consumers.session, 'valid/generated'),
        path.join(cwd, 'valid/generated'),
        { recursive: true },
      );
      assertRuntimeGraph(cwd);

      fs.writeFileSync(path.join(root, 'app.mts'), TYPES);
      execFileSync(
        process.execPath,
        [
          require.resolve('typescript/bin/tsc'),
          '--noEmit',
          '--strict',
          '--module',
          'nodenext',
          '--target',
          'es2022',
          'app.mts',
        ],
        { cwd: root, timeout: 30000, stdio: 'pipe' },
      );
    } finally {
      fs.rmSync(base, { force: true, recursive: true });
    }
  },
  90000,
);
