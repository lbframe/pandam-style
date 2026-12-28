/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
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
  // No executor call follows the revocation.
  expect(executor.observe).toHaveBeenCalledTimes(1);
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

const hang = () => new Promise(() => {});
const changedEnvironment = (change) => (observed) => ({
  ...observed,
  environment: { ...observed.environment, ...change },
});
const phases = ['before', 'during', 'after'];
const observedChanges = [
  [
    'inputDigest',
    'inputs',
    (observed) => ({ ...observed, inputDigest: 'c'.repeat(64) }),
  ],
  [
    'environment',
    'environment digest',
    changedEnvironment({ digest: 'c'.repeat(64) }),
  ],
  [
    'environment',
    'tool version',
    changedEnvironment({ tools: [{ name: 'fixture-executor', version: '2' }] }),
  ],
  [
    'environment',
    'browser version',
    changedEnvironment({
      browser: { product: 'fixture-browser', version: '2' },
    }),
  ],
  ['environment', 'browser use', changedEnvironment({ browser: null })],
];

/** An executor whose observation differs in one phase only. */
function executorChangedIn(phase, change) {
  const observedIn = (current) => (context) =>
    current === phase ? change(observation(context)) : observation(context);
  const executor = fixtureExecutor();
  executor.observe
    .mockImplementationOnce(observedIn('before'))
    .mockImplementationOnce(observedIn('after'));
  executor.run.mockImplementation((context) => ({
    observation: observedIn('during')(context),
    report: passed,
  }));
  return executor;
}

test.each(
  phases.flatMap((phase) =>
    observedChanges.map(([field, name, change]) => [
      name,
      phase,
      field,
      change,
    ]),
  ),
)(
  'a different %s observed %s the run is stale',
  async (_name, phase, field, change) => {
    await session.compile(revision);
    const result = await collector({
      executor: executorChangedIn(phase, change),
    }).collect({ checkId: 'behavior', revision });
    expect(result.assessment).toEqual({
      freshness: 'stale',
      mismatches: [field],
      measurement: null,
    });
  },
);

test.each([
  ['during', 'unobserved', () => null],
  ['after', 'unobserved', () => null],
  ['during', 'without an environment', (o) => ({ ...o, environment: null })],
  ['after', 'without an environment', (o) => ({ ...o, environment: null })],
  ['during', 'without inputs', (o) => ({ ...o, inputDigest: null })],
  ['after', 'without inputs', (o) => ({ ...o, inputDigest: null })],
  ['during', 'of another snapshot', (o) => ({ ...o, snapshotId: 'other' })],
])('%s the run, identities %s are unverified', async (phase, _name, change) => {
  await session.compile(revision);
  const result = await collector({
    executor: executorChangedIn(phase, change),
  }).collect({ checkId: 'behavior', revision });
  expect(result.assessment).toEqual({
    freshness: 'unverified',
    mismatches: [],
    measurement: null,
  });
});

test.each([
  ['an absent observation', () => null],
  ['an absent environment', (o) => ({ ...o, environment: null })],
  ['another snapshot', (o) => ({ ...o, snapshotId: 'other' })],
])('%s before the run prevents it', async (_name, change) => {
  await session.compile(revision);
  const executor = executorChangedIn('before', change);
  await expect(
    collector({ executor }).collect({ checkId: 'behavior', revision }),
  ).resolves.toEqual({
    status: 'unavailable',
    reason: 'check-inputs-unverified',
  });
  expect(executor.run).not.toHaveBeenCalled();
});

/** The same session, reporting another current publication when asked to. */
function sessionReporting(changed) {
  return Object.create(session, {
    current: {
      value: async () => {
        const current = await session.current();
        const { generation } = current;
        return { ...current, generation: { ...generation, ...changed() } };
      },
    },
  });
}

test.each(
  phases.flatMap((phase) =>
    [
      ['generation ID', { generationId: 99 }],
      ['artifact digest', { artifactDigest: 'e'.repeat(64) }],
      [
        'design system',
        { designSystem: { systemId: 'other', registryDigest: 'e' } },
      ],
      ['unknown artifact digest', { artifactDigest: null }],
    ].map(([name, change]) => [name, phase, change]),
  ),
)('a publication with another %s %s the run', async (_name, phase, change) => {
  await session.compile(revision);
  let changed = phase === 'before';
  const executor = fixtureExecutor();
  executor.run.mockImplementation((context) => {
    changed = phase === 'during';
    return { observation: observation(context), report: passed };
  });
  executor.observe
    .mockImplementationOnce(observation)
    .mockImplementationOnce((context) => {
      changed = true;
      return observation(context);
    });
  const result = await collector({
    session: sessionReporting(() => (changed ? change : {})),
    executor,
  }).collect({ checkId: 'behavior', revision });
  if (phase === 'before') {
    expect(result).toEqual({
      status: 'unavailable',
      reason: 'accepted-snapshot-stale',
    });
    expect(executor.observe).not.toHaveBeenCalled();
    expect(executor.run).not.toHaveBeenCalled();
  } else {
    expect(result.assessment).toEqual({
      freshness: 'stale',
      mismatches: ['generation'],
      measurement: null,
    });
  }
});

test.each([
  ['a kind', { ...passed, kind: 'screenshot' }],
  ['a measurement', { ...passed, measurement: { kind: 'dom' } }],
  ['several verdicts', { ...passed, verdict: ['pass', 'pass'] }],
])('a report with %s is invalid', async (_name, report) => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.run.mockImplementation((context) => {
    context.write('stdout', Buffer.from('raw'));
    return { observation: observation(context), report };
  });
  const result = await collector({ executor }).collect({
    checkId: 'compilation',
    revision,
  });
  expect(result.assessment.measurement).toBeNull();
  expect(result.evidence.report).toMatchObject({
    status: 'failed',
    verdict: null,
  });
  expect(result.evidence.outputs.stdout.bytes).toBe(3);
});

test('a compilation check measures compilation, whatever else the executor returns', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.run.mockImplementation((context) => ({
    kind: 'accessibility',
    check: { id: 'dom', kind: 'dom' },
    measurement: { kind: 'visual-comparison', verdict: 'pass' },
    assessment: { measurement: { kind: 'behavior', verdict: 'pass' } },
    observation: { ...observation(context), kind: 'dom' },
    report: passed,
  }));
  // The host's ID does not decide the kind either.
  const result = await collector({
    checks: [{ id: 'dom', kind: 'compilation' }],
    executor,
  }).collect({ checkId: 'dom', revision });
  expect(result.assessment.measurement).toEqual({
    kind: 'compilation',
    verdict: 'pass',
  });
  expect(result.evidence.binding.kind).toBe('compilation');
  expect(Object.keys(result.evidence).sort()).toEqual([
    'binding',
    'outputs',
    'report',
  ]);
});

test.each([
  ['a nonzero exit', { status: 'completed', exitCode: 3 }],
  ['a failure', { status: 'failed', exitCode: 0 }],
  ['a cancellation', { status: 'incomplete', exitCode: null }],
  ['a missing tool', { status: 'unavailable', exitCode: 0 }],
  ['a refusal by the tool', { status: 'denied', exitCode: 0 }],
])('%s that also claims a pass is not measured', async (_name, claim) => {
  await session.compile(revision);
  const report = { ...passed, ...claim, limitations: ['Contradictory claim.'] };
  const executor = fixtureExecutor();
  executor.run.mockImplementation((context) => {
    context.write('stderr', Buffer.from('raw'));
    return { observation: observation(context), report };
  });
  const result = await collector({ executor }).collect({
    checkId: 'behavior',
    revision,
  });
  expect(result.assessment).toEqual({
    freshness: 'matching',
    mismatches: [],
    measurement: null,
  });
  expect(result.evidence.report).toEqual(report);
  expect(result.evidence.outputs.stderr.bytes).toBe(3);
});

const terminalError =
  '\u001b[31mexpect(locator).toBeVisible()\u001b[39m "é😀"\n';
const omitted = 'Further limitations were omitted.';
const nine = Array.from({ length: 9 }, (_, index) => `Case ${index} skipped.`);
test.each([
  ['a limitation at the bound', ['a'.repeat(512)], ['a'.repeat(512)]],
  ['a limitation over the bound', ['a'.repeat(513)], [`${'a'.repeat(509)}…`]],
  ['a long terminal error', [terminalError.repeat(400)], null],
  ['a limitation over the request bound', ['é'.repeat(100_000)], null],
  ['eight limitations', nine.slice(1), nine.slice(1)],
  ['nine limitations', nine, [...nine.slice(0, 7), omitted]],
  ['many limitations', Array(600).fill('Skipped.'), null],
  ['an empty limitation', ['', 'Skipped.'], ['Skipped.']],
])('%s keeps the exit status and the verdict', async (_, given, kept) => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.run.mockImplementation((context) => ({
    observation: observation(context),
    report: { ...passed, exitCode: 1, verdict: 'fail', limitations: given },
  }));
  const result = await collector({ executor }).collect({
    checkId: 'behavior',
    revision,
  });
  expect(result.assessment.measurement).toEqual({
    kind: 'behavior',
    verdict: 'fail',
  });
  const { limitations, ...report } = result.evidence.report;
  expect(report).toEqual({ status: 'completed', exitCode: 1, verdict: 'fail' });
  if (kept != null) expect(limitations).toEqual(kept);
  expect(limitations.length).toBeLessThanOrEqual(8);
  for (const text of limitations) {
    expect(
      Buffer.byteLength(JSON.stringify(text), 'utf8') - 2,
    ).toBeLessThanOrEqual(512);
    if (!given.includes(text) && text !== omitted) {
      expect(text.endsWith('…')).toBe(true);
      expect(given[0].startsWith(text.slice(0, -1))).toBe(true);
      expect(text.isWellFormed()).toBe(true);
    }
  }
});

test.each([
  ['not a list', 'Skipped.'],
  ['not text', [1]],
])('limitations that are %s still make the report invalid', async (_, bad) => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.run.mockImplementation((context) => ({
    observation: observation(context),
    report: { ...passed, limitations: bad },
  }));
  const result = await collector({ executor }).collect({
    checkId: 'behavior',
    revision,
  });
  expect(result.assessment.measurement).toBeNull();
  expect(result.evidence.report.status).toBe('failed');
});

test('a timeout after the run states which limitations it leaves out', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.observe
    .mockImplementationOnce(observation)
    .mockImplementationOnce(hang);
  executor.run.mockImplementation((context) => ({
    observation: observation(context),
    report: { ...passed, limitations: nine.slice(1) },
  }));
  const result = await collector({ executor, timeoutMs: 200 }).collect({
    checkId: 'behavior',
    revision,
  });
  expect(result.evidence.report.limitations).toEqual([
    'Check collection timed out.',
    ...nine.slice(1, 7),
    omitted,
  ]);
});

test('a timeout after the run keeps the report without its verdict', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.observe
    .mockImplementationOnce(observation)
    .mockImplementationOnce(hang);
  executor.run.mockImplementation((context) => {
    context.write('stderr', Buffer.from('raw'));
    return {
      observation: observation(context),
      report: { ...passed, exitCode: 7, limitations: ['Two cases skipped.'] },
    };
  });
  const result = await collector({ executor, timeoutMs: 200 }).collect({
    checkId: 'behavior',
    revision,
  });
  expect(result.assessment.measurement).toBeNull();
  expect(result.evidence.report).toEqual({
    status: 'incomplete',
    exitCode: 7,
    verdict: null,
    limitations: ['Check collection timed out.', 'Two cases skipped.'],
  });
  expect(result.evidence.outputs.stderr.bytes).toBe(3);
});

test.each(['run', 'observe'])(
  'a %s call that blocks past the deadline gives no pass',
  async (method) => {
    await session.compile(revision);
    const executor = fixtureExecutor();
    const block = () =>
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    if (method === 'run') {
      executor.run.mockImplementation((context) => {
        block();
        return { observation: observation(context), report: passed };
      });
    } else {
      executor.observe
        .mockImplementationOnce(observation)
        .mockImplementationOnce((context) => {
          block();
          return observation(context);
        });
    }
    const result = await collector({ executor, timeoutMs: 200 }).collect({
      checkId: 'behavior',
      revision,
    });
    expect(result.evidence.report.status).toBe('incomplete');
    expect(result.assessment.measurement).toBeNull();
  },
);

test('a first observation that times out is named, and the check never runs', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.observe.mockImplementation(hang);
  const checks = collector({ executor, timeoutMs: 200 });
  const request = { checkId: 'behavior', revision };
  await expect(checks.collect(request)).resolves.toEqual({
    status: 'unavailable',
    reason: 'observation-timeout',
  });
  expect(executor.run).not.toHaveBeenCalled();
  await expect(checks.collect(request)).resolves.toMatchObject({
    reason: 'collector-busy',
  });
});

test('an executor that never settles keeps only its own collector busy', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.run.mockImplementation(hang);
  const checks = collector({ executor, timeoutMs: 200 });
  const request = { checkId: 'behavior', revision };
  const first = await checks.collect(request);
  expect(first.evidence.report.status).toBe('incomplete');
  expect(executor.run.mock.calls[0][0].signal.aborted).toBe(true);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await expect(checks.collect(request)).resolves.toEqual({
      status: 'unavailable',
      reason: 'collector-busy',
    });
  }
  expect(executor.run).toHaveBeenCalledTimes(1);
  // The session keeps no pin for it, and the host can create a new collector.
  expect(await session.acceptedSnapshotRetentionStats()).toMatchObject({
    pins: 0,
  });
  const replacement = await collector().collect(request);
  expect(replacement.assessment.measurement).toEqual({
    kind: 'behavior',
    verdict: 'pass',
  });
});

test('an executor that settles late frees the collector and changes nothing', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  let settle;
  executor.run.mockImplementationOnce(
    (context) =>
      new Promise((resolve) => {
        settle = () =>
          resolve({ observation: observation(context), report: passed });
      }),
  );
  const checks = collector({ executor, timeoutMs: 200 });
  const request = { checkId: 'behavior', revision };
  const late = await checks.collect(request);
  settle();
  await new Promise((resolve) => setImmediate(resolve));
  expect(late.evidence.report.status).toBe('incomplete');
  expect((await checks.collect(request)).assessment.measurement).toEqual({
    kind: 'behavior',
    verdict: 'pass',
  });
});

test('an authorization revoked during a timed-out run returns no output', async () => {
  await session.compile(revision);
  let allowed = true;
  const executor = fixtureExecutor();
  executor.run.mockImplementation(({ write }) => {
    write('stdout', Buffer.from('partial'));
    allowed = false;
    return hang();
  });
  await expect(
    collector({
      executor,
      authorize: () => allowed,
      timeoutMs: 200,
    }).collect({ checkId: 'behavior', revision }),
  ).resolves.toEqual({ status: 'denied', reason: 'authorization-required' });
});

test('an authorization revoked during the last observation returns no output', async () => {
  await session.compile(revision);
  let allowed = true;
  const executor = fixtureExecutor();
  executor.observe
    .mockImplementationOnce(observation)
    .mockImplementationOnce((context) => {
      allowed = false;
      return observation(context);
    });
  await expect(
    collector({ executor, authorize: () => allowed }).collect({
      checkId: 'behavior',
      revision,
    }),
  ).resolves.toEqual({ status: 'denied', reason: 'authorization-required' });
});

test('declaration and executor are resolved before authorization', async () => {
  const authorize = jest.fn(() => false);
  await expect(
    collector({ authorize }).collect({ checkId: 'undeclared', revision }),
  ).resolves.toEqual({ status: 'unavailable', reason: 'check-not-declared' });
  await expect(
    collector({ authorize, executor: null }).collect({
      checkId: 'typecheck',
      revision,
    }),
  ).resolves.toEqual({
    status: 'unavailable',
    reason: 'executor-not-configured',
  });
  expect(authorize).not.toHaveBeenCalled();
  await expect(
    collector({ authorize }).collect({ checkId: 'typecheck', revision }),
  ).resolves.toEqual({ status: 'denied', reason: 'authorization-required' });
  expect(authorize).toHaveBeenCalledTimes(1);
});

test('the executor gets the accepted bytes, not what the disk holds now', async () => {
  const receipt = await session.compile(revision);
  const executor = fixtureExecutor();
  const checks = collector({ executor });
  const request = { checkId: 'behavior', revision };
  await checks.collect(request);
  const source = fixture.src('src/page.js');
  const accepted = fs.readFileSync(source, 'utf8');
  const { snapshot } = executor.run.mock.calls[0][0];
  const css = snapshot.files.find(({ kind }) => kind === 'css');
  const published = fs
    .readdirSync(fixture.src('.'), { recursive: true })
    .map(String)
    .filter((file) => file.endsWith(css.file));
  expect(published.length).toBeGreaterThan(0);
  fs.writeFileSync(source, 'this is not a module {');
  for (const file of published) {
    fs.rmSync(fixture.src(file));
    fs.writeFileSync(fixture.src(file), 'changed on disk');
  }
  const result = await checks.collect(request);
  const again = executor.run.mock.calls[1][0].snapshot;
  expect(again).toBe(snapshot);
  expect(again.files.find(({ kind }) => kind === 'css').content).not.toBe(
    'changed on disk',
  );
  expect(
    again.moduleArtifacts.find(({ source: file }) => file === 'src/page.js')
      .sourceDigest,
  ).toBe(createHash('sha256').update(accepted).digest('hex'));
  expect(result.evidence.binding.generation.generationId).toBe(
    receipt.generationId,
  );
});

test('an invalid revision is not measured, nor the valid one before it', async () => {
  await session.compile(revision);
  fs.writeFileSync(fixture.src('src/page.js'), 'this is not a module {');
  const { revision: invalid } = await session.applyChanges({
    baseRevision: revision,
    mode: 'verified-explicit',
    changed: ['src/page.js'],
    added: [],
    removed: [],
    renamed: [],
  });
  await expect(session.compile(invalid)).rejects.toThrow(/^PMS_COVERAGE_GAP: /);
  const executor = fixtureExecutor();
  const checks = collector({ executor });
  await expect(
    checks.collect({ checkId: 'compilation', revision: invalid }),
  ).resolves.toEqual({
    status: 'unavailable',
    reason: 'accepted-snapshot-unavailable',
  });
  await expect(
    checks.collect({ checkId: 'compilation', revision }),
  ).resolves.toEqual({ status: 'unavailable', reason: 'stale-revision' });
  expect(executor.observe).not.toHaveBeenCalled();
  expect(executor.run).not.toHaveBeenCalled();
});

test('closing the session during a run keeps its output and no measurement', async () => {
  await session.compile(revision);
  const executor = fixtureExecutor();
  executor.run.mockImplementation(async (context) => {
    context.write('stdout', Buffer.from('raw'));
    await session.close();
    return { observation: observation(context), report: passed };
  });
  const result = await collector({ executor }).collect({
    checkId: 'behavior',
    revision,
  });
  expect(result.assessment).toEqual({
    freshness: 'stale',
    mismatches: ['revision'],
    measurement: null,
  });
  expect(result.evidence.outputs.stdout.bytes).toBe(3);
});

test.each([
  ['before the first observation', 1, 0],
  ['during the first observation', 2, 1],
])(
  'an authorization revoked %s prevents the run',
  async (_name, granted, observed) => {
    await session.compile(revision);
    const executor = fixtureExecutor();
    let decisions = 0;
    const authorize = () => {
      decisions += 1;
      return decisions <= granted;
    };
    await expect(
      collector({ executor, authorize }).collect({
        checkId: 'behavior',
        revision,
      }),
    ).resolves.toEqual({ status: 'denied', reason: 'authorization-required' });
    expect(executor.observe).toHaveBeenCalledTimes(observed);
    expect(executor.run).not.toHaveBeenCalled();
  },
);

test('a publication that changes during the first observation prevents the run', async () => {
  await session.compile(revision);
  let changed = false;
  const executor = fixtureExecutor();
  executor.observe.mockImplementationOnce((context) => {
    changed = true;
    return observation(context);
  });
  await expect(
    collector({
      session: sessionReporting(() => (changed ? { generationId: 99 } : {})),
      executor,
    }).collect({ checkId: 'behavior', revision }),
  ).resolves.toEqual({
    status: 'unavailable',
    reason: 'accepted-snapshot-stale',
  });
  expect(executor.run).not.toHaveBeenCalled();
});

test('inputs that change around an unobserved run are stale', async () => {
  await session.compile(revision);
  const executor = executorChangedIn('after', (observed) => ({
    ...observed,
    inputDigest: 'c'.repeat(64),
  }));
  executor.run.mockImplementation(() => ({
    observation: null,
    report: passed,
  }));
  const result = await collector({ executor }).collect({
    checkId: 'behavior',
    revision,
  });
  expect(result.assessment).toEqual({
    freshness: 'stale',
    mismatches: ['inputDigest'],
    measurement: null,
  });
});

test('inputs that differ from the first observation are stale without a last one', async () => {
  await session.compile(revision);
  const executor = executorChangedIn('during', (observed) => ({
    ...observed,
    inputDigest: 'c'.repeat(64),
  }));
  executor.observe
    .mockReset()
    .mockImplementationOnce(observation)
    .mockImplementationOnce(() => null);
  const result = await collector({ executor }).collect({
    checkId: 'behavior',
    revision,
  });
  expect(result.assessment).toEqual({
    freshness: 'stale',
    mismatches: ['inputDigest'],
    measurement: null,
  });
});
