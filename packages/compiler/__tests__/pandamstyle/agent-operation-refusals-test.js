/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #419: the refusals and the effects that no other suite names for the
 * operation, for the operations that neither run a candidate nor write a source.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const {
  cleanup,
  expectDeclared,
  makeRuntimeDir,
  negotiatingOwner,
  onCleanup,
  openHost,
  openWorkspace,
} = require('./agent-bridge-support');
const {
  compiler,
  observeRefusals,
  openAgentProject,
  request,
  sampleOf,
} = require('./agent-helpers');
const { auditDirOf } = require('./agent-audit-support');
const { openProject } = require('./session-helpers');
const {
  ALL_GRANTS,
  REPLACE_GRANTS,
  startDriver,
} = require('./agent-standalone-support');

jest.setTimeout(60_000);
afterEach(cleanup);

const PAGE = 'src/page.js';
const { REGISTRY } = compiler;

/** The registry declares the answer, and it is this one. */
function expectRefusal(response, outcome, code, reason) {
  expect(expectDeclared(response)).toEqual({ outcome, code, reason });
}

/** A validated project, and a binding with the options of its host. */
async function open(
  options = {},
  binding = {},
  sessionOf = (session) => session,
) {
  const project = await openAgentProject('valid', options);
  onCleanup(() => project.close());
  const own = await compiler.createAgentBinding({
    session: sessionOf(project.session),
    ...binding,
  });
  const call = (operation, input, grants) =>
    own.dispatch(request(operation, input), {
      capability: own.mintCapability({ grants: ['consult', ...grants] }),
    });
  return { ...project, call };
}

describe('#419 protocol.operations through an owner', () => {
  test('protocol.operations: a capability that does not allow it', async () => {
    const host = await openHost();
    const remote = openWorkspace(host);
    expect((await remote.attach()).outcome).toBe('success');
    const other = openWorkspace(host);
    for (const [capability, reason] of [
      [undefined, 'no-capability'],
      [{ ...remote.capability }, 'unknown-capability'],
      [other.capability, 'foreign-binding'],
      [
        remote.workspace.mintCapability({ grants: ['load-config'] }),
        'missing-grant',
      ],
    ])
      expectRefusal(
        await remote.dispatch('protocol.operations', {}, {}, { capability }),
        'denied-access',
        'PMS_ACCESS_DENIED',
        reason,
      );
    // Disposed, the workspace forwards nothing and answers by itself.
    await remote.workspace.dispose();
    expect((await remote.dispatch('protocol.operations', {})).outcome).toBe(
      'success',
    );
  });

  test('protocol.operations: owner-closed', async () => {
    const host = await openHost();
    const remote = openWorkspace(host);
    await remote.attach();
    await host.session.close();
    expectRefusal(
      await remote.dispatch('protocol.operations', {}),
      'owner-required',
      'PMS_OWNER_REQUIRED',
      'owner-closed',
    );
  });

  test('protocol.operations: owner-protocol-error, from an injected owner', async () => {
    const host = await openHost();
    await negotiatingOwner(host, { seqOffset: 5 });
    const remote = openWorkspace(host);
    expect((await remote.attach()).outcome).toBe('success');
    expectRefusal(
      await remote.dispatch('protocol.operations', {}),
      'internal-error',
      'PMS_INTERNAL',
      'owner-protocol-error',
    );
  });
});

describe('#419 the sessions of a workspace', () => {
  test('session.attach: owner-closed', async () => {
    const host = await openHost();
    await host.session.close();
    expectRefusal(
      await openWorkspace(host).attach(),
      'owner-required',
      'PMS_OWNER_REQUIRED',
      'owner-closed',
    );
  });

  test('session.attach: authentication-failed, from an injected owner', async () => {
    // A client proves the key that it read, so the real owner accepts it.
    const host = await openHost();
    await negotiatingOwner(host, {
      refusal: { outcome: 'denied-access', reason: 'authentication-failed' },
    });
    expectRefusal(
      await openWorkspace(host).attach(),
      'denied-access',
      'PMS_ACCESS_DENIED',
      'authentication-failed',
    );
  });

  test('session.close: owner-close-failed, from an injected release', async () => {
    const { project } = openProject('valid');
    const tooling = await startDriver(project, makeRuntimeDir());
    const { sessionId } = (await tooling.open()).identities;
    await tooling.send('fault', { release: 'throw' });
    expectRefusal(
      await tooling.dispatch(
        'session.close',
        { sessionId },
        { grants: REPLACE_GRANTS },
      ),
      'internal-error',
      'PMS_INTERNAL',
      'owner-close-failed',
    );
  });

  test.each([
    ['PMS_SESSION_INTERNAL'],
    ['PMS_ABI_MISMATCH'],
    ['PMS_GENERATED_ARTIFACT_MISMATCH'],
  ])('session.open: compiler-fault, from an injected %s', async (code) => {
    const { project } = openProject('valid');
    const config = path.join(project, 'pandamstyle.config.js');
    // The configuration runs in the process of the owner. This one makes the
    // session fail while it looks for an interrupted publication.
    fs.appendFileSync(
      config,
      `
const fs = require('fs');
const { existsSync } = fs;
fs.existsSync = (file) => {
  if (!String(file).endsWith('.pms-state.pending.json')) return existsSync(file);
  const diagnostic = { code: '${code}', severity: 'error', message: 'x', context: {} };
  throw Object.assign(new Error('x'), { diagnostics: [diagnostic] });
};
`,
    );
    const tooling = await startDriver(project, makeRuntimeDir());
    expectRefusal(
      await tooling.open(),
      'internal-error',
      code,
      'compiler-fault',
    );
  });

  test('another platform has no anchored descriptors', async () => {
    const { project } = openProject('valid');
    const { workspace } = openWorkspace({
      project,
      runtimeDir: makeRuntimeDir(),
    });
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    try {
      for (const operation of [
        'session.open',
        'install.plan',
        'install.apply',
      ]) {
        const { input } = REGISTRY.byName[operation];
        const planId = '00000000-0000-4000-8000-000000000000';
        expectRefusal(
          await workspace.dispatch(
            request(operation, {
              ...sampleOf(input),
              ...{
                'install.plan': { host: 'vite', mode: 'build' },
                'install.apply': {
                  planId,
                  scope: ['vite.config.mjs', `.pms-install-${planId}.tmp`],
                },
              }[operation],
            }),
            {
              capability: workspace.mintCapability({
                grants: [...ALL_GRANTS, 'mutate-sources'],
              }),
            },
          ),
          'unsupported-capability',
          'PMS_OPERATION_UNSUPPORTED',
          'anchoring-unavailable',
        );
      }
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });

  test('a host binding installs nothing', async () => {
    const { call } = await open();
    for (const operation of ['install.plan', 'install.apply'])
      expectRefusal(
        await call(operation, sampleOf(REGISTRY.byName[operation].input), [
          'mutate-sources',
        ]),
        'unsupported-capability',
        'PMS_OPERATION_UNSUPPORTED',
        'binding',
      );
  });
});

describe('#419 the reads of a revision', () => {
  test('check: incomplete-validation, from an injected verdict', async () => {
    // The compiler gives a diagnostic for each revision that it refuses. This is
    // the answer for a refused verdict without one.
    const HOOKS = compiler.AGENT_SESSION_HOOKS;
    const { call, revision } = await open({}, {}, (session) => ({
      ...session,
      [HOOKS]: {
        ...session[HOOKS],
        async check(...args) {
          const { identities, value } = await session[HOOKS].check(...args);
          const document = { ...value.document, ok: false };
          return { identities, value: { ...value, document } };
        },
      },
    }));
    const response = await call('check', { rev: await revision() }, []);
    // The verdict has no diagnostic, so the envelope has no code.
    expect(expectDeclared(response)).toEqual({
      outcome: 'constraint-violation',
      code: null,
      reason: 'incomplete-validation',
    });
  });

  test('diagnostics.candidates: no-candidate-domain', async () => {
    const { call, revision, session } = await open({
      prepare: (fixture) =>
        fs.writeFileSync(fixture.src(PAGE), "import './absent';\n"),
    });
    const rev = await revision();
    await session.validate(rev);
    const domain = { kind: 'from-diagnostic', index: 0 };
    for (const [operation, input] of [
      ['diagnostics.candidates', { rev, domain }],
      [
        'records.read',
        {
          rev,
          address: { kind: 'candidate', domain, index: 0 },
          page: { offset: 0, limit: 1 },
        },
      ],
    ])
      expectRefusal(
        await call(operation, input, []),
        'invalid-input',
        'PMS_INVALID_REQUEST',
        'no-candidate-domain',
      );
    // The graph of this revision has a hole, so nobody can say what is unused.
    expectRefusal(
      await call(
        'records.read',
        {
          rev,
          address: { kind: 'usage', entity: 0, index: 0 },
          page: { offset: 0, limit: 1 },
        },
        [],
      ),
      'constraint-violation',
      'PMS_INVALID_REVISION',
      'usage-unavailable',
    );
  });

  test('records.read: an address that names no record', async () => {
    const { call, revision } = await open();
    const rev = await revision();
    const match = (selector) => ({ kind: 'match', index: 0, ...selector });
    const bootstrap = { kind: 'bootstrap', index: 0 };
    for (const [address, from, reason] of [
      [
        match({
          text: Array.from({ length: 17 }, (_, i) => `t${i}`).join(' '),
        }),
        rev,
        'too-many-terms',
      ],
      [match({ text: '\ud800' }), rev, 'ill-formed-text'],
      [match({ text: 'e\u0301' }), rev, 'text-not-normalized'],
      [match({ filter: { kinds: [] } }), rev, 'invalid-kinds'],
      [{ kind: 'diagnostic', index: 0 }, null, 'missing-revision'],
      [bootstrap, rev, 'unexpected-revision'],
      [bootstrap, null, 'no-bootstrap-failure'],
    ])
      expectRefusal(
        await call(
          'records.read',
          { rev: from, address, page: { offset: 0, limit: 1 } },
          [],
        ),
        'invalid-input',
        'PMS_INVALID_REQUEST',
        reason,
      );
  });

  test('audit.materialize: unsafe-audit-path', async () => {
    const { call, revision, session, fixture } = await open();
    const rev = await revision();
    await session.validate(rev);
    // Something else has the name of the audit directory.
    const directory = auditDirOf(fixture);
    fs.rmSync(directory, { recursive: true, force: true });
    fs.writeFileSync(directory, 'mine');
    expectRefusal(
      await call('audit.materialize', { rev, expectedGenerationId: null }, [
        'materialize-audit',
      ]),
      'constraint-violation',
      'PMS_UNSAFE_AUDIT_PATH',
      'unsafe-audit-path',
    );
    expect(fs.readFileSync(directory, 'utf8')).toBe('mine');
  });
});

describe('#419 the declared checks', () => {
  /** Runs one check: a program that the test writes, on a published project. */
  async function check(program, { sessionOf = (session) => session } = {}) {
    const project = await open(
      { sessionOptions: { acceptedSnapshotRetention: {} } },
      {
        checks: [
          {
            id: 'it',
            kind: 'behavior',
            command: ['./tool'],
            inputs: [PAGE],
          },
        ],
      },
      sessionOf,
    );
    const at = (name) => path.join(project.fixture.project, name);
    fs.writeFileSync(at('tool'), program, { mode: 0o755 });
    const rev = await project.revision();
    await project.session.validate(rev);
    await project.session.compile(rev);
    return project.call('checks.run', { rev, checkId: 'it' }, ['run-checks']);
  }
  const node = (code) =>
    `#!${process.execPath}\nconst fs = require('fs');\n${code}`;
  const report = (verdict) =>
    `fs.writeFileSync(process.env.PANDAMSTYLE_CHECK_REPORT, JSON.stringify({ status: 'completed', verdict: '${verdict}', limitations: [], browser: null }));\n`;

  test('checks.run: check-failed', async () => {
    const response = await check(
      node(`${report('fail')}process.exitCode = 1;`),
    );
    expectRefusal(
      response,
      'constraint-violation',
      'PMS_CHECK_NOT_PASSED',
      'check-failed',
    );
    expect(response.result.verdict).toBe('fail');
  });

  test('checks.run: tool-start-failed', async () => {
    expectRefusal(
      await check('#!/no/such/interpreter\n'),
      'constraint-violation',
      'PMS_CHECK_NOT_PASSED',
      'tool-start-failed',
    );
  });

  test('checks.run: stale-environment', async () => {
    // The program replaces itself, so nobody knows which one gave the verdict.
    expectRefusal(
      await check(
        node(`${report('pass')}fs.appendFileSync(__filename, '\\n');`),
      ),
      'stale-revision',
      'PMS_STALE_REVISION',
      'stale-environment',
    );
  });

  test('checks.run: stale-generation, from an injected publication', async () => {
    // Two publications of one revision have the same bytes, so the compiler
    // keeps their number. The second number of this one is injected.
    let started = false;
    const response = await check(node(report('pass')), {
      sessionOf: (session) => ({
        ...session,
        async pinAcceptedSnapshot(...args) {
          started = true;
          return session.pinAcceptedSnapshot(...args);
        },
        async current() {
          const current = await session.current();
          if (!started) return current;
          const { generation } = current;
          const generationId = generation.generationId + 1;
          return { ...current, generation: { ...generation, generationId } };
        },
      }),
    });
    expectRefusal(
      response,
      'stale-revision',
      'PMS_STALE_REVISION',
      'stale-generation',
    );
  });
});

describe('#419 the effects of publish on its session', () => {
  test('publish: records the verdict and revokes the ticket', async () => {
    const { call, revision, session } = await open(
      {},
      { owner: { kind: 'standalone', host: null } },
    );
    const rev = await revision();
    const validity = async () =>
      (await call('session.status', {}, [])).result.validity;
    expect(await validity()).toBe('not-validated');
    expect((await call('publish', { rev }, ['publish'])).outcome).toBe(
      'success',
    );
    expect(await validity()).toBe('valid');

    const next = await openAgentProject('valid');
    onCleanup(() => next.close());
    const ticket = await next.session.preparePublication(await next.revision());
    const owner = await compiler.createAgentBinding({
      session: next.session,
      owner: { kind: 'standalone', host: null },
    });
    const published = await owner.dispatch(
      request('publish', { rev: await next.revision() }),
      { capability: owner.mintCapability({ grants: ['publish'] }) },
    );
    expect(published.outcome).toBe('success');
    expect(await next.session.abortPrepared(ticket)).toBe(false);
    await expect(next.session.commitPrepared(ticket)).rejects.toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'PMS_STALE_REVISION' })],
    });
    expect((await session.current()).revision).toEqual(rev);
  });
});

describe('#419 a refusal that the operation does not declare', () => {
  test('a reason that a handler raises and the registry lacks is reported', async () => {
    // `agent-helpers.js` puts this check around every handler of its bindings,
    // so the test that meets such a reason fails, in any suite that uses it.
    const seen = [];
    const handlers = observeRefusals(
      {
        ...compiler.AGENT_HANDLERS,
        'session.status': async () => {
          const classified = {
            outcome: 'limit-exceeded',
            stage: 'execution',
            reason: 'never-declared',
          };
          const code = 'PMS_LIMIT_EXCEEDED';
          const record = { code, severity: 'error', message: '', context: {} };
          return { classified: { ...classified, diagnostics: [record] } };
        },
      },
      (name, { outcome, reason }) => seen.push([name, outcome, reason]),
    );
    const registry = compiler.createRegistry(
      compiler.REGISTRY_ENTRIES,
      handlers,
    );
    const { call } = await open({}, { registry });
    const response = await call('session.status', {}, []);
    // The dispatcher serves the reason as it is: it never turns into another.
    expect([response.outcome, response.failure.reason]).toEqual([
      'limit-exceeded',
      'never-declared',
    ]);
    expect(seen).toEqual([
      ['session.status', 'limit-exceeded', 'never-declared'],
    ]);
    expect(() => expectDeclared(response)).toThrow('undeclared');
  });
});
