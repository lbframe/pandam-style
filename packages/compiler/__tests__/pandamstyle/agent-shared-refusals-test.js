/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-12.1: the refusals that many operations declare in the same words, tried
 * on every implemented operation that declares them. The registry gives the
 * operations, so a new one is tried without an edit here. The proof matrix
 * names one test per operation: `<block> > <operation>`.
 *
 * The first blocks replace the handlers, because the refusal comes before or
 * around them. The last ones use the real handlers on a real session.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  compiler,
  declares,
  definitionWith,
  mutationsOf,
  observedTriple,
  request,
  sampleOf,
} = require('./agent-helpers');
const { openProject } = require('./session-helpers');

const {
  AGENT_HANDLERS,
  REGISTRY,
  REGISTRY_ENTRIES,
  WORKSPACE_OPERATIONS,
  createAgentBinding,
  createRegistry,
  createWorkspaceBinding,
} = compiler;

const GRANTS = [
  ...new Set(
    REGISTRY_ENTRIES.flatMap(({ requires, effects }) => [
      requires.grant,
      ...effects.map(({ grant }) => grant),
    ]),
  ),
].filter((grant) => grant != null);
const IMPLEMENTED = REGISTRY_ENTRIES.filter(
  ({ status }) => status === 'implemented',
);
const ofWorkspace = ({ name }) => WORKSPACE_OPERATIONS.includes(name);
const declaring = (outcome, code, reason) =>
  IMPLEMENTED.filter((entry) =>
    entry.errors.some(
      (error) =>
        error.outcome === outcome &&
        error.code === code &&
        error.reasons.includes(reason),
    ),
  );

/** One test for each operation, and never an empty table. */
function forEach(entries, check) {
  test('some operations declare it', () => {
    expect(entries.length).toBeGreaterThan(0);
  });
  for (const entry of entries) test(entry.name, () => check(entry));
}

function expectRefusal(entry, response, outcome, code, reason) {
  const triple = observedTriple(response);
  expect(triple).toEqual({ outcome, code, reason });
  expect(declares(entry, triple)).toBe(true);
  expect(response.result).toBeNull();
}

/**
 * A host binding and a workspace binding whose handlers all run `handle`.
 * `edit` changes the registry entries first.
 */
async function replaced(edit = () => {}) {
  const entries = structuredClone(REGISTRY_ENTRIES);
  entries.forEach(edit);
  const state = { calls: 0, handle: () => ({ result: {} }) };
  const registry = createRegistry(
    entries,
    Object.fromEntries(
      Object.keys(AGENT_HANDLERS).map((name) => [
        name,
        async (context) => {
          state.calls += 1;
          return state.handle(context);
        },
      ]),
    ),
  );
  const fixture = openProject('valid');
  const session = fixture.openPublicSession();
  const host = await createAgentBinding({
    session,
    initialize: true,
    owner: { kind: 'standalone', host: null },
    registry,
  });
  const workspace = createWorkspaceBinding({
    projectDir: fixture.project,
    registry,
  });
  const bindingOf = (entry) => (ofWorkspace(entry) ? workspace : host);
  const send = (entry, frame = {}, options = {}) => {
    const binding = bindingOf(entry);
    return binding.dispatch(
      { ...request(entry.name, sampleOf(entry.input)), ...frame },
      Object.hasOwn(options, 'capability')
        ? options
        : {
            capability: binding.mintCapability({ grants: GRANTS }),
            ...options,
          },
    );
  };
  return {
    state,
    host,
    workspace,
    bindingOf,
    send,
    async close() {
      await workspace.dispose();
      await session.close();
    },
  };
}

describe('AG-12.1 refusals around the handler', () => {
  let bench;
  let compact;
  beforeAll(async () => {
    bench = await replaced();
    compact = await replaced((entry) => {
      entry.views = ['compact'];
    });
  });
  afterAll(async () => {
    await bench.close();
    await compact.close();
  });
  beforeEach(() => {
    bench.state.calls = 0;
  });

  describe('request that is not bounded plain data', () => {
    const invalid = 'invalid-input';
    const nested = (depth) => (depth === 0 ? {} : { next: nested(depth - 1) });
    const hidden = Object.defineProperty({}, 'x', { value: 1 });
    const getter = Object.defineProperty({}, 'x', {
      enumerable: true,
      get: () => 1,
    });
    const cycle = {};
    cycle.self = cycle;
    const inputs = [
      ['request-too-large', { x: Array(40).fill('x'.repeat(4000)) }],
      ['too-deep', nested(20)],
      ['string-too-long', { x: 'x'.repeat(4097) }],
      ['array-too-long', { x: Array(513).fill('x') }],
      ['cycle', cycle],
      ['accessor', getter],
      ['non-enumerable', hidden],
      ['symbol-key', { [Symbol('x')]: 1 }],
      ['proxy', new Proxy({}, {})],
      ['non-plain-object', new Map()],
      // eslint-disable-next-line no-sparse-arrays
      ['sparse-array', { x: [1, , 1] }],
      ['unsupported-value', { x: () => 1 }],
      ['non-finite-number', { x: NaN }],
    ];
    forEach(IMPLEMENTED, async (entry) => {
      for (const [reason, input] of inputs)
        expectRefusal(
          entry,
          await bench.send(entry, { input }),
          invalid,
          'PMS_INVALID_REQUEST',
          reason,
        );
      expect(bench.state.calls).toBe(0);
    });
  });

  describe('input outside the schema of the operation', () => {
    const reasonOf = (keyword) =>
      `schema-${keyword.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    forEach(IMPLEMENTED, async (entry) => {
      const mutations = mutationsOf(entry.input);
      expect(mutations.length).toBeGreaterThan(0);
      for (const { keyword, value } of mutations) {
        const response = await bench.send(entry, { input: value });
        const { reason } = response.failure;
        // A value over a request limit is refused before the schema, and a
        // fault inside a `oneOf` can be reported as no branch that matches.
        expect([
          reasonOf(keyword),
          'schema-one-of',
          'string-too-long',
          'array-too-long',
          'request-too-large',
        ]).toContain(reason);
        expectRefusal(
          entry,
          response,
          'invalid-input',
          'PMS_INVALID_REQUEST',
          reason,
        );
      }
      expect(bench.state.calls).toBe(0);
    });
  });

  describe('protocol version, view or response limit out of range', () => {
    forEach(IMPLEMENTED, async (entry) => {
      for (const [target, frame, ...refusal] of [
        [
          bench,
          { protocolVersion: 2 },
          'unsupported-capability',
          'PMS_OPERATION_UNSUPPORTED',
          'protocol-version',
        ],
        [
          compact,
          { view: 'detail' },
          'unsupported-capability',
          'PMS_OPERATION_UNSUPPORTED',
          'view',
        ],
        [
          bench,
          { maxResponseBytes: REGISTRY.views.compact.floor - 1 },
          'invalid-input',
          'PMS_INVALID_REQUEST',
          'response-floor',
        ],
        [
          bench,
          { maxResponseBytes: REGISTRY.views.compact.maxResponseBytes + 1 },
          'invalid-input',
          'PMS_INVALID_REQUEST',
          'response-ceiling',
        ],
      ])
        expectRefusal(entry, await target.send(entry, frame), ...refusal);
      expect(bench.state.calls).toBe(0);
    });
  });

  describe('capability that does not allow the operation', () => {
    let other;
    let revoked;
    beforeAll(async () => {
      other = await replaced();
      revoked = await replaced();
    });
    afterAll(async () => {
      await other.close();
      await revoked.close();
    });
    const old = new Map();
    const mint = (binding, grants = GRANTS) =>
      binding.mintCapability({ grants });
    forEach(
      IMPLEMENTED.filter(({ requires }) => requires.grant != null),
      async (entry) => {
        const binding = bench.bindingOf(entry);
        const lost = revoked.bindingOf(entry);
        if (!old.has(lost)) {
          old.set(lost, mint(lost));
          await lost.dispose();
        }
        const others = GRANTS.filter((grant) => grant !== entry.requires.grant);
        for (const [target, capability, reason] of [
          [bench, undefined, 'no-capability'],
          [bench, { ...mint(binding) }, 'unknown-capability'],
          [bench, mint(other.bindingOf(entry)), 'foreign-binding'],
          [bench, mint(binding, others), 'missing-grant'],
          [revoked, old.get(lost), 'revoked'],
        ])
          expectRefusal(
            entry,
            await target.send(entry, {}, { capability }),
            'denied-access',
            'PMS_ACCESS_DENIED',
            reason,
          );
        expect(bench.state.calls + revoked.state.calls).toBe(0);
      },
    );
  });

  describe('cancellation before the start', () => {
    forEach(
      IMPLEMENTED.filter(({ cancellation }) => cancellation !== 'none'),
      async (entry) => {
        expectRefusal(
          entry,
          await bench.send(entry, {}, { signal: AbortSignal.abort() }),
          'cancelled',
          'PMS_CANCELLED',
          'before-start',
        );
        expect(bench.state.calls).toBe(0);
      },
    );
  });

  // The fault is injected: a handler that breaks its own contract.
  const fault = (code, context = {}) =>
    Object.assign(new Error(code), {
      diagnostics: [{ code, severity: 'error', message: code, context }],
    });
  const throws = (error) => () => {
    throw error;
  };

  describe('fault of the handler', () => {
    const oversized = 'x'.repeat(REGISTRY.views.detail.recordCeiling + 1);
    forEach(IMPLEMENTED, async (entry) => {
      const valid = sampleOf(entry.output);
      for (const [handle, reason] of [
        [throws(new Error('secret host detail')), 'unclassified'],
        [() => ({ result: { undeclared: true } }), 'output-schema-violation'],
        [
          throws(fault('PMS_FORBIDDEN_VALUE', { oversized })),
          'unbounded-failure-record',
        ],
        [
          () => ({
            result: valid,
            diagnostics: Array(64).fill({
              code: 'PMS_X',
              severity: 'warning',
              message: 'x'.repeat(4000),
            }),
          }),
          'response-over-ceiling',
        ],
      ]) {
        bench.state.handle = handle;
        // The limit is lower than what the last handler returns.
        const response = await bench.send(entry, {
          maxResponseBytes: REGISTRY.views.compact.floor,
        });
        expectRefusal(
          entry,
          response,
          'internal-error',
          'PMS_INTERNAL',
          reason,
        );
        expect(JSON.stringify(response)).not.toContain('secret');
      }
      expect(bench.state.calls).toBe(4);
    });
  });

  describe('fault of the session', () => {
    forEach(
      declaring('stale-revision', 'PMS_SESSION_CLOSED', 'session-closed'),
      async (entry) => {
        for (const [outcome, code, reason] of [
          ['constraint-violation', 'PMS_FORBIDDEN_VALUE', 'validation-errors'],
          ['internal-error', 'PMS_SESSION_INTERNAL', 'compiler-fault'],
          ['internal-error', 'PMS_ABI_MISMATCH', 'compiler-fault'],
          [
            'internal-error',
            'PMS_GENERATED_ARTIFACT_MISMATCH',
            'compiler-fault',
          ],
        ]) {
          bench.state.handle = throws(fault(code));
          expectRefusal(entry, await bench.send(entry), outcome, code, reason);
        }
      },
    );
  });
});

describe('AG-12.1 refusals of a project that is not served', () => {
  const SESSION = declaring(
    'owner-required',
    'PMS_OWNER_REQUIRED',
    'owner-absent',
  ).filter(({ requires }) => requires.binding === 'session');
  // These answer nothing without a host step, so they have their own suite.
  const applies = ({ name }) =>
    ['repair.apply', 'extend.apply', 'migration.apply'].includes(name);
  const send = (binding, entry, input = sampleOf(entry.input)) =>
    binding.dispatch(request(entry.name, input), {
      capability: binding.mintCapability({ grants: GRANTS }),
    });
  const open = (session, options = {}) =>
    createAgentBinding({
      session,
      initialize: true,
      owner: { kind: 'standalone', host: null },
      ...options,
    });

  describe('bootstrap that failed', () => {
    let owner;
    let refused;
    beforeAll(async () => {
      const first = openProject('valid');
      owner = first.openPublicSession();
      await owner.initialize();
      refused = await open(
        openProject('valid').openPublicSession({ outDir: first.outDir }),
      );
    });
    afterAll(() => owner.close());
    forEach(SESSION, async (entry) => {
      expectRefusal(
        entry,
        await send(refused, entry),
        'denied-access',
        'PMS_INVALID_REVISION',
        'output-owned',
      );
    });
  });

  describe('session that began or ended before its binding', () => {
    let began;
    let ended;
    let session;
    beforeAll(async () => {
      session = openProject('valid').openPublicSession();
      await session.initialize();
      began = await open(session);
      const closed = openProject('valid').openPublicSession();
      await closed.close();
      ended = await open(closed);
    });
    afterAll(() => session.close());
    forEach(SESSION, async (entry) => {
      for (const [binding, ...refusal] of [
        [began, 'invalid-input', 'PMS_INVALID_REVISION', 'already-initialized'],
        [ended, 'stale-revision', 'PMS_SESSION_CLOSED', 'session-closed'],
      ])
        expectRefusal(entry, await send(binding, entry), ...refusal);
    });
  });

  describe('workspace without a live owner', () => {
    let workspace;
    let left;
    beforeAll(async () => {
      const fixture = openProject('valid');
      workspace = createWorkspaceBinding({ projectDir: fixture.project });
      const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-shared-'));
      const runtimeDir = path.join(runtime, 'pandamstyle');
      const session = fixture.openPublicSession();
      await session.initialize();
      const bridge = await compiler.startOwnerBridge({
        session,
        host: 'test',
        runtimeDir,
      });
      left = createWorkspaceBinding({
        projectDir: fixture.project,
        runtimeDir,
      });
      const attached = await left.dispatch(
        request('session.attach', { protocolVersions: [1] }),
        { capability: left.mintCapability({ grants: GRANTS }) },
      );
      expect(attached.outcome).toBe('success');
      await bridge.close();
      await session.close();
      fs.rmSync(runtime, { recursive: true, force: true });
    });
    afterAll(async () => {
      await workspace.dispose();
      await left.dispose();
    });
    forEach(SESSION, async (entry) => {
      for (const [binding, reason] of [
        [workspace, 'owner-absent'],
        [left, 'owner-closed'],
      ])
        expectRefusal(
          entry,
          await send(binding, entry),
          'owner-required',
          'PMS_OWNER_REQUIRED',
          reason,
        );
    });
  });

  describe('session that is not initialized', () => {
    let session;
    let binding;
    beforeAll(async () => {
      session = openProject('valid').openPublicSession();
      binding = await open(session, { initialize: false });
    });
    afterAll(() => session.close());
    // `agent-apply-refusals-test.js` has the ones that need a host first.
    forEach(
      declaring(
        'invalid-input',
        'PMS_INVALID_REVISION',
        'not-initialized',
      ).filter((entry) => !applies(entry)),
      async (entry) => {
        expectRefusal(
          entry,
          await send(binding, entry),
          'invalid-input',
          'PMS_INVALID_REVISION',
          'not-initialized',
        );
      },
    );
  });

  const inputOf = (entry, revision, inputs) => ({
    ...sampleOf(entry.input),
    ...inputs[entry.name],
    rev: revision,
  });

  describe('revision that is not the current one', () => {
    let session;
    let binding;
    let rev;
    beforeAll(async () => {
      session = openProject('valid').openPublicSession();
      binding = await open(session);
      rev = (await session.current()).revision;
    });
    afterAll(() => session.close());
    forEach(
      declaring(
        'stale-revision',
        'PMS_STALE_REVISION',
        'revision-mismatch',
      ).filter((entry) => !applies(entry)),
      async (entry) => {
        const input = sampleOf(entry.input);
        const key = 'rev' in input ? 'rev' : 'baseRevision';
        for (const [change, ...refusal] of [
          [
            { revisionId: rev.revisionId + 5 },
            'stale-revision',
            'PMS_STALE_REVISION',
            'revision-mismatch',
          ],
          [
            { projectId: 'elsewhere' },
            'invalid-input',
            'PMS_INVALID_REVISION',
            'foreign-identity',
          ],
        ])
          expectRefusal(
            entry,
            await send(binding, entry, {
              ...input,
              [key]: { ...rev, ...change },
            }),
            ...refusal,
          );
      },
    );
  });

  describe('revision without a validation', () => {
    let session;
    let binding;
    beforeAll(async () => {
      session = openProject('valid').openPublicSession();
      binding = await open(session);
    });
    afterAll(() => session.close());
    forEach(
      declaring(
        'invalid-input',
        'PMS_INVALID_REVISION',
        'not-validated',
      ).filter(
        (entry) =>
          // `extend.check` first looks for the request of the extension.
          !applies(entry) && entry.name !== 'extend.check',
      ),
      async (entry) => {
        const { revision } = await session.current();
        expectRefusal(
          entry,
          await send(
            binding,
            entry,
            inputOf(entry, revision, {
              'diagnostics.candidates': {
                domain: { kind: 'from-diagnostic', index: 0 },
              },
            }),
          ),
          'invalid-input',
          'PMS_INVALID_REVISION',
          'not-validated',
        );
      },
    );
  });

  describe('design system that is not available', () => {
    let session;
    let binding;
    beforeAll(async () => {
      const fixture = openProject('valid');
      session = fixture.openPublicSession({
        definition: definitionWith(fixture, ({ tokens }) => {
          for (const [name, ref] of [
            ['loopA', 'spacing.loopB'],
            ['loopB', 'spacing.loopA'],
          ])
            tokens.spacing[name] = { ref, visibility: 'public' };
        }),
      });
      binding = await open(session);
      await session.validate((await session.current()).revision);
    });
    afterAll(() => session.close());
    forEach(
      declaring(
        'constraint-violation',
        'PMS_INVALID_REVISION',
        'design-system-unavailable',
      ).filter((entry) => !applies(entry)),
      async (entry) => {
        const { revision } = await session.current();
        expectRefusal(
          entry,
          await send(
            binding,
            entry,
            inputOf(entry, revision, {
              'records.read': {
                address: {
                  kind: 'candidate',
                  domain: { kind: 'category-index', index: 0 },
                  index: 0,
                },
              },
            }),
          ),
          'constraint-violation',
          'PMS_INVALID_REVISION',
          'design-system-unavailable',
        );
      },
    );
  });

  describe('entity that the revision does not have', () => {
    let session;
    let binding;
    let rev;
    beforeAll(async () => {
      session = openProject('valid').openPublicSession();
      binding = await open(session);
      rev = (await session.current()).revision;
      await session.validate(rev);
    });
    afterAll(() => session.close());
    const inputs = {
      describe: { entity: { kind: 'index', index: 1e6 } },
      impact: { entity: { kind: 'index', index: 1e6 } },
    };
    forEach(
      IMPLEMENTED.filter(({ name }) => Object.hasOwn(inputs, name)),
      async (entry) =>
        expectRefusal(
          entry,
          await send(binding, entry, inputOf(entry, rev, inputs)),
          'invalid-input',
          'PMS_INVALID_REQUEST',
          'index-out-of-range',
        ),
    );
  });
});
