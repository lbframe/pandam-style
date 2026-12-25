/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { loadCompiler, openProject } from './session-helpers.js';

const kinds = [
  'compilation',
  'typecheck',
  'dom',
  'accessibility',
  'screenshot',
  'visual-comparison',
  'behavior',
];
const passed = {
  status: 'completed',
  exitCode: 0,
  verdict: 'pass',
  limitations: [],
};
const { createApplicationCheckCollector } = loadCompiler();

function observation({ snapshot }) {
  return {
    snapshotId: snapshot.snapshotId,
    inputDigest: 'a'.repeat(64),
    environment: {
      digest: 'b'.repeat(64),
      tools: [{ name: 'fixture-executor', version: '1' }],
      browser: { product: 'fixture-browser', version: '1' },
    },
  };
}

function fixtureExecutor() {
  return {
    observe: jest.fn(observation),
    run: jest.fn((context) => {
      context.write('artifact', Buffer.from([0x00, 0xff]));
      return { observation: observation(context), report: passed };
    }),
  };
}

let fixture;
let session;
let revision;
beforeEach(async () => {
  fixture = openProject('valid');
  session = fixture.openPublicSession({
    acceptedSnapshotRetention: { maxPins: 1 },
  });
  ({ revision } = await session.initialize());
});
afterEach(async () => {
  await session.close();
});

function collector(options = {}) {
  return createApplicationCheckCollector({
    session,
    checks: kinds.map((kind) => ({ id: kind, kind })),
    authorize: () => true,
    executor: fixtureExecutor(),
    ...options,
  });
}

test.each(kinds)(
  'collects only the declared %s check against accepted bytes',
  async (kind) => {
    const receipt = await session.compile(revision);
    const executor = fixtureExecutor();
    const result = await collector({ executor }).collect({
      checkId: kind,
      revision,
    });
    expect(result.assessment).toEqual({
      freshness: 'matching',
      mismatches: [],
      measurement: { kind, verdict: 'pass' },
    });
    expect(executor.run).toHaveBeenCalledTimes(1);
    const { snapshot, check } = executor.run.mock.calls[0][0];
    expect(check).toEqual({ id: kind, kind });
    expect(snapshot.associationRevision).toEqual(revision);
    expect(snapshot.files).toHaveLength(5);
    expect(snapshot.files.find(({ kind }) => kind === 'css').content).toContain(
      '{',
    );
    expect(snapshot.moduleArtifacts.length).toBeGreaterThan(0);
    expect(Object.isFrozen(snapshot.files)).toBe(true);
    expect(result.evidence.binding.generation).toMatchObject({
      artifactDigest: receipt.artifactDigest,
      artifactRevision: receipt.artifactRevision,
      associationRevision: receipt.associationRevision,
      generationId: receipt.generationId,
      designSystem: receipt.designSystem,
    });
    expect(result.evidence.binding.inputDigest).not.toEqual(
      observation({ snapshot }).inputDigest,
    );
    expect(await session.acceptedSnapshotRetentionStats()).toMatchObject({
      pins: 0,
    });
  },
);

test('requires a declared ID, an executor, task authorization and an accepted snapshot', async () => {
  const executor = fixtureExecutor();
  const request = { checkId: 'typecheck', revision };
  await expect(
    collector({ executor }).collect({ ...request, command: 'arbitrary' }),
  ).resolves.toEqual({ status: 'unavailable', reason: 'invalid-request' });
  await expect(
    collector({ executor }).collect({ ...request, checkId: 'constructor' }),
  ).resolves.toEqual({ status: 'unavailable', reason: 'check-not-declared' });
  await expect(collector({ executor: null }).collect(request)).resolves.toEqual(
    { status: 'unavailable', reason: 'executor-not-configured' },
  );
  for (const authorize of [
    undefined,
    () => false,
    () => Promise.resolve(true),
    () => Promise.reject(new Error('authorization failed')),
  ]) {
    await expect(
      collector({ executor, authorize }).collect(request),
    ).resolves.toEqual({ status: 'denied', reason: 'authorization-required' });
  }
  await session.validate(revision);
  await expect(collector({ executor }).collect(request)).resolves.toEqual({
    status: 'unavailable',
    reason: 'accepted-snapshot-unavailable',
  });
  expect(executor.observe).not.toHaveBeenCalled();
  expect(executor.run).not.toHaveBeenCalled();
});

test.each(['failed', 'incomplete', 'unavailable'])(
  'preserves bounded raw bytes for %s checks',
  async (status) => {
    await session.compile(revision);
    const executor = fixtureExecutor();
    executor.run.mockImplementation((context) => {
      const chunk = Buffer.alloc(3000, 0xff);
      context.write('stdout', chunk);
      chunk.fill(0);
      context.write('stdout', chunk);
      context.write('stderr', Buffer.from([0xfd, 0xfe]));
      return {
        observation: status === 'unavailable' ? null : observation(context),
        report: {
          status,
          exitCode: status === 'failed' ? 23 : null,
          verdict: null,
          limitations: ['Fixture did not finish.'],
        },
      };
    });
    const result = await collector({ executor }).collect({
      checkId: 'behavior',
      revision,
    });
    expect(result.assessment.measurement).toBeNull();
    expect(result.evidence.report).toMatchObject({
      status,
      exitCode: status === 'failed' ? 23 : null,
      limitations: ['Fixture did not finish.'],
    });
    const { stdout, stderr } = result.evidence.outputs;
    expect(stdout).toMatchObject({ bytes: 6000, truncated: true });
    expect(Buffer.from(stdout.base64, 'base64')).toEqual(
      Buffer.concat([Buffer.alloc(3000, 0xff), Buffer.alloc(1096)]),
    );
    expect(stderr).toEqual({ bytes: 2, truncated: false, base64: '/f4=' });
  },
);

test.each([
  ['inputDigest', (observed) => ({ ...observed, inputDigest: 'c'.repeat(64) })],
  [
    'environment',
    (observed) => ({
      ...observed,
      environment: {
        ...observed.environment,
        browser: { product: 'fixture-browser', version: '2' },
      },
    }),
  ],
])('rejects concurrent changes to %s', async (field, change) => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.observe
    .mockImplementationOnce(observation)
    .mockImplementationOnce((context) => change(observation(context)));
  const result = await collector({ executor }).collect({
    checkId: 'dom',
    revision,
  });
  expect(result.assessment).toEqual({
    freshness: 'stale',
    mismatches: [field],
    measurement: null,
  });
  expect(result.evidence.report.verdict).toBe('pass');
});

test('rejects a project revision and publication that change while the executor runs', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.run.mockImplementation(async (context) => {
    const file = fixture.src('src/page.js');
    fs.writeFileSync(
      file,
      fs
        .readFileSync(file, 'utf8')
        .replace("gap: token('spacing.sm')", "gap: token('spacing.xl')"),
    );
    const next = await session.applyChanges({
      baseRevision: revision,
      mode: 'verified-explicit',
      changed: ['src/page.js'],
      added: [],
      removed: [],
      renamed: [],
    });
    expect(next.revision).not.toEqual(revision);
    await session.compile(next.revision);
    return { observation: observation(context), report: passed };
  });
  const checks = collector({ executor });
  const result = await checks.collect({ checkId: 'behavior', revision });
  expect(result.assessment).toEqual({
    freshness: 'stale',
    mismatches: ['revision'],
    measurement: null,
  });
  await expect(
    checks.collect({ checkId: 'behavior', revision }),
  ).resolves.toMatchObject({ reason: 'stale-revision' });
});

test('withholds output after revocation and preserves thrown failures when authorized', async () => {
  await session.compile(revision);
  let allowed = true;
  const executor = fixtureExecutor();
  executor.run.mockImplementation(({ write }) => {
    write('stderr', Buffer.from('partial'));
    allowed = false;
    throw new Error('private tool details');
  });
  const checks = collector({ executor, authorize: () => allowed });
  const request = { checkId: 'typecheck', revision };
  await expect(checks.collect(request)).resolves.toEqual({
    status: 'denied',
    reason: 'authorization-required',
  });
  executor.run.mockImplementation(({ write }) => {
    write('stderr', Buffer.from('partial'));
    throw new Error('private tool details');
  });
  allowed = true;
  const result = await checks.collect(request);
  expect(result.evidence.report).toMatchObject({
    status: 'failed',
    verdict: null,
  });
  expect(result.evidence.outputs.stderr.bytes).toBe(7);
  expect(result.assessment.measurement).toBeNull();
});

test('seals partial bytes at the deadline and does not overlap a non-settled executor', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  let complete;
  let context;
  executor.run.mockImplementation((input) => {
    context = input;
    input.write('stderr', Buffer.from('partial'));
    return new Promise((resolve) => {
      complete = resolve;
    });
  });
  const checks = collector({ executor, timeoutMs: 200 });
  const request = { checkId: 'typecheck', revision };
  const result = await checks.collect(request);
  expect(context.signal.aborted).toBe(true);
  expect(result.evidence.report.status).toBe('incomplete');
  expect(result.evidence.outputs.stderr.bytes).toBe(7);
  expect(result.assessment.measurement).toBeNull();
  await expect(checks.collect(request)).resolves.toMatchObject({
    reason: 'collector-busy',
  });
  context.write('stderr', Buffer.from('late'));
  complete({ observation: observation(context), report: passed });
  expect(result.evidence.outputs.stderr.bytes).toBe(7);
  expect(await session.acceptedSnapshotRetentionStats()).toMatchObject({
    pins: 0,
  });
});

test('requires observed accepted inputs and browser identity for a screenshot measurement', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  const checks = collector({ executor });
  const request = { checkId: 'screenshot', revision };
  executor.observe.mockImplementationOnce((context) => ({
    ...observation(context),
    environment: { ...observation(context).environment, browser: null },
  }));
  await expect(checks.collect(request)).resolves.toMatchObject({
    reason: 'check-inputs-unverified',
  });
  executor.run.mockImplementationOnce((context) => ({
    observation: observation(context),
    report: passed,
  }));
  const incomplete = await checks.collect(request);
  expect(incomplete.evidence.report.status).toBe('incomplete');
  expect(incomplete.assessment.measurement).toBeNull();
  executor.run.mockImplementationOnce((context) => {
    context.write('artifact', Buffer.from('image'));
    return {
      observation: { ...observation(context), snapshotId: 'unrelated' },
      report: passed,
    };
  });
  const unverified = await checks.collect(request);
  expect(unverified.assessment).toMatchObject({
    freshness: 'unverified',
    measurement: null,
  });
});
