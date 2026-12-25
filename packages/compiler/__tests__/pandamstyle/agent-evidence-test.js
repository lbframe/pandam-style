/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  MAX_EVIDENCE_OUTPUT_BYTES,
  assessCheckEvidence,
  createCheckEvidence,
} from '../../src/agent/evidence.js';
import {
  createSessionIdentity,
  makePublicationReceipt,
  makeRevisionIdentity,
} from '../../src/protocol/identities.js';

const session = createSessionIdentity('evidence-project');
const revision = makeRevisionIdentity(session, 1);
const receipt = makePublicationReceipt({
  revision,
  artifactRevision: revision,
  artifactDigest: 'a'.repeat(64),
  generationId: 1,
  designSystem: { systemId: 'test', registryDigest: 'b'.repeat(64) },
});
const binding = {
  kind: 'visual-comparison',
  revision,
  generation: {
    generationId: receipt.generationId,
    artifactDigest: receipt.artifactDigest,
    artifactRevision: receipt.artifactRevision,
    associationRevision: receipt.associationRevision,
    designSystem: receipt.designSystem,
  },
  inputDigest: 'c'.repeat(64),
  environment: {
    digest: 'd'.repeat(64),
    tools: [
      { name: 'playwright', version: '1.2.3' },
      { name: 'node', version: '22.22.0' },
    ],
    browser: { product: 'Chromium', version: '145.0.0.0' },
  },
};
const passed = {
  status: 'completed',
  exitCode: 0,
  verdict: 'pass',
  limitations: [],
};

test.each([
  'compilation',
  'typecheck',
  'dom',
  'accessibility',
  'screenshot',
  'visual-comparison',
  'behavior',
])('a completed %s verdict measures only its own kind', (kind) => {
  const current = { ...binding, kind };
  const evidence = createCheckEvidence(current, passed);
  expect(assessCheckEvidence(evidence, current)).toEqual({
    freshness: 'matching',
    mismatches: [],
    measurement: { kind, verdict: 'pass' },
  });
  if (kind !== 'compilation') {
    const compiled = createCheckEvidence(
      { ...binding, kind: 'compilation' },
      passed,
    );
    expect(assessCheckEvidence(compiled, current)).toEqual({
      freshness: 'stale',
      mismatches: ['kind'],
      measurement: null,
    });
  }
});

test.each([
  ['source revision', 'revision', { revisionId: 2 }],
  ['project', 'revision', { projectId: 'other' }],
  ['session', 'revision', createSessionIdentity('evidence-project')],
  ['generation ID', 'generation', { generationId: 2 }],
  ['artifact digest', 'generation', { artifactDigest: 'e'.repeat(64) }],
  [
    'artifact revision',
    'generation',
    { artifactRevision: makeRevisionIdentity(session, 2) },
  ],
  [
    'design system',
    'generation',
    { designSystem: { ...receipt.designSystem, systemId: 'other' } },
  ],
  [
    'registry digest',
    'generation',
    { designSystem: { ...receipt.designSystem, registryDigest: '1' } },
  ],
  ['environment digest', 'environment', { digest: 'f'.repeat(64) }],
  [
    'tool version',
    'environment',
    {
      tools: [
        binding.environment.tools[0],
        { name: 'node', version: '24.0.0' },
      ],
    },
  ],
  ['tool set', 'environment', { tools: [binding.environment.tools[0]] }],
  [
    'browser version',
    'environment',
    { browser: { ...binding.environment.browser, version: '146.0.0.0' } },
  ],
  [
    'browser product',
    'environment',
    { browser: { ...binding.environment.browser, product: 'Firefox' } },
  ],
])('a different %s invalidates the verdict', (_name, field, change) => {
  const current = { ...binding, [field]: { ...binding[field], ...change } };
  if (field === 'revision') {
    // A generation can be re-associated with a new revision without changing
    // its bytes. The old check still belongs to the old source revision.
    current.generation = {
      ...binding.generation,
      associationRevision: current.revision,
    };
  }
  expect(
    assessCheckEvidence(createCheckEvidence(binding, passed), current),
  ).toEqual({
    freshness: 'stale',
    mismatches: [field],
    measurement: null,
  });
});

test('check input changes invalidate evidence, and mere tool list order does not', () => {
  const evidence = createCheckEvidence(binding, passed);
  expect(
    assessCheckEvidence(evidence, { ...binding, inputDigest: 'e'.repeat(64) }),
  ).toEqual({
    freshness: 'stale',
    mismatches: ['inputDigest'],
    measurement: null,
  });
  const environment = {
    ...binding.environment,
    tools: [...binding.environment.tools].reverse(),
  };
  expect(
    assessCheckEvidence(evidence, { ...binding, environment }).freshness,
  ).toBe('matching');
});

test.each(['inputDigest', 'generation', 'environment'])(
  'missing %s cannot match even when absent on both sides',
  (field) => {
    const unknown = { ...binding, [field]: null };
    const evidence = createCheckEvidence(unknown, passed);
    for (const [record, current] of [
      [evidence, unknown],
      [evidence, binding],
      [createCheckEvidence(binding, passed), unknown],
    ]) {
      expect(assessCheckEvidence(record, current)).toEqual({
        freshness: 'unverified',
        mismatches: [],
        measurement: null,
      });
    }
  },
);

test('a redacted registry digest cannot match, and known differences stay stale', () => {
  // Consult results report the design system with a null registry digest.
  const redacted = {
    ...binding,
    generation: {
      ...binding.generation,
      designSystem: { ...receipt.designSystem, registryDigest: null },
    },
  };
  const evidence = createCheckEvidence(redacted, passed);
  for (const [record, current] of [
    [evidence, redacted],
    [evidence, binding],
    [createCheckEvidence(binding, passed), redacted],
  ]) {
    expect(assessCheckEvidence(record, current)).toEqual({
      freshness: 'unverified',
      mismatches: [],
      measurement: null,
    });
  }
  expect(
    assessCheckEvidence(evidence, {
      ...redacted,
      generation: { ...redacted.generation, generationId: 2 },
    }),
  ).toEqual({
    freshness: 'stale',
    mismatches: ['generation'],
    measurement: null,
  });
});

test('an inconsistent generation association or ambiguous tool set cannot bind', () => {
  for (const current of [
    { ...binding, revision: makeRevisionIdentity(session, 2) },
    { ...binding, environment: { ...binding.environment, tools: [] } },
    {
      ...binding,
      environment: {
        ...binding.environment,
        tools: [
          ...binding.environment.tools,
          { name: 'node', version: '24.0.0' },
        ],
      },
    },
  ]) {
    expect(() => createCheckEvidence(current, passed)).toThrow(TypeError);
    expect(
      assessCheckEvidence(createCheckEvidence(binding, passed), current)
        .freshness,
    ).toBe('unverified');
  }
});

test.each([
  ['completed', 0, null, 'the tool emitted no verdict'],
  ['completed', 2, 'pass', 'the tool reported a conflicting success'],
  ['failed', 2, null, 'the tool crashed'],
  ['incomplete', null, 'pass', 'the report ended before the check completed'],
  ['denied', null, null, 'the host denied authorization'],
  ['unavailable', null, null, 'the declared tool is missing'],
])(
  '%s preserves the report without granting a measurement',
  (status, exitCode, verdict, limitation) => {
    const report = { status, exitCode, verdict, limitations: [limitation] };
    const evidence = createCheckEvidence(binding, report, {
      stderr: Buffer.from(limitation),
    });
    expect(evidence.report).toEqual(report);
    expect(
      Buffer.from(evidence.outputs.stderr.base64, 'base64').toString(),
    ).toBe(limitation);
    expect(assessCheckEvidence(evidence, binding).measurement).toBeNull();
  },
);

test('a completed failed assertion is measured separately from a tool failure', () => {
  const evidence = createCheckEvidence(binding, {
    ...passed,
    exitCode: 1,
    verdict: 'fail',
  });
  expect(assessCheckEvidence(evidence, binding).measurement).toEqual({
    kind: 'visual-comparison',
    verdict: 'fail',
  });
});

test('partial raw outputs keep exact bounded bytes, and missing differs from empty', () => {
  const prefix = Buffer.alloc(MAX_EVIDENCE_OUTPUT_BYTES, 0xff);
  const artifact = Buffer.concat([prefix, Buffer.from('discard this suffix')]);
  const report = {
    status: 'incomplete',
    exitCode: null,
    verdict: null,
    limitations: ['artifact capture interrupted'],
  };
  const evidence = createCheckEvidence(binding, report, {
    stdout: Buffer.alloc(0),
    artifact,
  });
  artifact.fill(0);
  report.limitations.length = 0;
  expect(evidence.outputs).toEqual({
    stdout: { bytes: 0, truncated: false, base64: '' },
    stderr: null,
    artifact: {
      bytes:
        MAX_EVIDENCE_OUTPUT_BYTES + Buffer.byteLength('discard this suffix'),
      truncated: true,
      base64: prefix.toString('base64'),
    },
  });
  expect(evidence.report.limitations).toEqual(['artifact capture interrupted']);
  expect(assessCheckEvidence(evidence, binding).measurement).toBeNull();
});

test('oversized metadata is refused and reaching the exact output cap does not truncate', () => {
  expect(() =>
    createCheckEvidence(binding, {
      ...passed,
      limitations: ['\u0000'.repeat(100)],
    }),
  ).toThrow(TypeError);
  const stdout = Buffer.alloc(MAX_EVIDENCE_OUTPUT_BYTES, 0x7f);
  const evidence = createCheckEvidence(binding, passed, { stdout });
  expect(evidence.outputs.stdout.truncated).toBe(false);
  expect(evidence.outputs.stdout.base64).toBe(stdout.toString('base64'));
});

const absentIdentities = [
  ['generationId', { generationId: null }],
  ['artifactDigest', { artifactDigest: null }],
  ['artifactRevision', { artifactRevision: null }],
  ['associationRevision', { associationRevision: null }],
  ['designSystem', { designSystem: null }],
  ['systemId', { designSystem: { ...receipt.designSystem, systemId: null } }],
  [
    'registryDigest',
    { designSystem: { ...receipt.designSystem, registryDigest: null } },
  ],
];

test.each(absentIdentities)(
  'a null %s gives an unverified record, and a known difference stays stale',
  (_name, absent) => {
    const redacted = {
      ...binding,
      generation: { ...binding.generation, ...absent },
    };
    const evidence = createCheckEvidence(redacted, passed);
    for (const [record, current] of [
      [evidence, redacted],
      [evidence, binding],
      [createCheckEvidence(binding, passed), redacted],
    ]) {
      expect(assessCheckEvidence(record, current)).toEqual({
        freshness: 'unverified',
        mismatches: [],
        measurement: null,
      });
    }
    expect(
      assessCheckEvidence(evidence, {
        ...binding,
        inputDigest: 'e'.repeat(64),
      }),
    ).toEqual({
      freshness: 'stale',
      mismatches: ['inputDigest'],
      measurement: null,
    });
    // Another publication identity decides over the absent one.
    const other =
      absent.generationId === null
        ? { artifactDigest: 'e'.repeat(64) }
        : { generationId: 2 };
    expect(
      assessCheckEvidence(evidence, {
        ...binding,
        generation: { ...binding.generation, ...other },
      }).mismatches,
    ).toEqual(['generation']);
  },
);

test.each([
  ['compilation', 'matching'],
  ['typecheck', 'matching'],
  ['dom', 'matching'],
  ['accessibility', 'matching'],
  ['behavior', 'matching'],
  ['screenshot', 'unverified'],
  ['visual-comparison', 'unverified'],
])('a null browser for %s is %s', (kind, freshness) => {
  const observed = { ...binding, kind };
  const none = {
    ...observed,
    environment: { ...binding.environment, browser: null },
  };
  const measurement =
    freshness === 'matching' ? { kind, verdict: 'pass' } : null;
  expect(assessCheckEvidence(createCheckEvidence(none, passed), none)).toEqual({
    freshness,
    mismatches: [],
    measurement,
  });
  // A browser on one side only: another environment, or an identity that a
  // check requiring a browser did not observe.
  const stale = freshness === 'matching';
  for (const [recorded, current] of [
    [none, observed],
    [observed, none],
  ]) {
    expect(
      assessCheckEvidence(createCheckEvidence(recorded, passed), current),
    ).toEqual({
      freshness: stale ? 'stale' : 'unverified',
      mismatches: stale ? ['environment'] : [],
      measurement: null,
    });
  }
  expect(
    assessCheckEvidence(createCheckEvidence(none, passed), {
      ...observed,
      environment: { ...binding.environment, digest: 'f'.repeat(64) },
    }),
  ).toMatchObject({ freshness: 'stale', mismatches: ['environment'] });
});

test('a foreign record is unverified instead of an exception', () => {
  const evidence = createCheckEvidence(binding, passed);
  for (const foreign of [
    undefined,
    null,
    'record',
    {},
    { binding },
    { report: passed },
    { binding: null, report: null },
    { binding: { ...binding, kind: 'unknown' }, report: passed },
    { binding: { ...binding, generation: {} }, report: passed },
    { binding: { ...binding, environment: {} }, report: passed },
    { binding, report: { ...passed, measured: true } },
    { binding, report: { verdict: 'pass' } },
    {
      get binding() {
        throw new Error('unreadable');
      },
    },
    new Proxy(evidence, {
      get() {
        throw new Error('unreadable');
      },
    }),
  ]) {
    expect(assessCheckEvidence(foreign, binding)).toEqual({
      freshness: 'unverified',
      mismatches: [],
      measurement: null,
    });
  }
});
