/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { buildSync } = require('esbuild');
const {
  cleanup,
  compiler,
  entryPath,
  expectDeclared,
  hashTree,
  leaseNames,
  makeRuntimeDir,
  onCleanup,
  openHost,
  readDescriptorFile,
} = require('./agent-bridge-support');
const {
  makeMarkerDir,
  startDriver,
  writeMarkerConfig,
} = require('./agent-standalone-support');
const { emptyMutation } = require('./agent-helpers');
const { openProject } = require('./session-helpers');
const manifest = require('../../package.json');

const {
  AGENT_PROTOCOL,
  AGENT_PROTOCOL_VERSION,
  OPERATION_BINDINGS,
  REQUEST_FRAME_FIELDS,
  REVISION_OPERATIONS,
  WORKSPACE_OPERATIONS,
  createWorkspaceBinding,
  internalTransportError,
  invalidTransportRequest,
  prepareAuditStep,
} = compiler.agentClientSdk;

const request = (operation, input, fields) => ({
  protocolVersion: AGENT_PROTOCOL_VERSION,
  operation,
  input,
  ...fields,
});
const failureOf = (answer) => [answer.outcome, answer.failure?.reason];

jest.setTimeout(30000);
afterEach(cleanup);

function openWorkspace(projectDir, runtimeDir) {
  const workspace = createWorkspaceBinding({ projectDir, runtimeDir });
  onCleanup(() => workspace.dispose());
  const capability = workspace.mintCapability({ grants: ['consult'] });
  return (frame, signal) => workspace.dispatch(frame, { capability, signal });
}

function checkEnvelope(answer) {
  const { names, byName } = compiler.REGISTRY;
  const schema = compiler.envelopeSchema(
    byName[answer.operation]?.output ?? {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    names,
  );
  expect(compiler.validateSchema(schema, answer)).toBeNull();
  expect(answer.limits.responseBytes).toBe(
    Buffer.byteLength(JSON.stringify(answer)),
  );
}

test('transport refusals use the compiler envelope and the closed request vocabulary', () => {
  const at = ['argv', 'view'];
  for (const reason of compiler.REQUEST_FAILURE_REASONS) {
    const answer = invalidTransportRequest(reason, at);
    checkEnvelope(answer);
    expect(failureOf(answer)).toEqual(['invalid-input', reason]);
    expect(answer).toMatchObject({
      protocol: AGENT_PROTOCOL,
      failure: { stage: 'request' },
      diagnostics: [{ context: { path: at } }],
    });
    expect(answer.operation).toBeUndefined();
  }
  expect(() => invalidTransportRequest('arbitrary-reason')).toThrow(TypeError);
  const fault = internalTransportError(new Error('private transport text'));
  checkEnvelope(fault);
  expect(failureOf(fault)).toEqual(['internal-error', 'unclassified']);
  expect(JSON.stringify(fault)).not.toContain('private transport text');
});

test('frozen SDK routing data covers the frame and every registry operation', () => {
  expect(REQUEST_FRAME_FIELDS).toEqual([
    'protocol',
    'protocolVersion',
    'operation',
    'requestId',
    'view',
    'maxResponseBytes',
  ]);
  expect(Object.keys(OPERATION_BINDINGS)).toEqual(compiler.REGISTRY.names);
  for (const entry of compiler.REGISTRY.entries)
    expect(OPERATION_BINDINGS[entry.name]).toBe(entry.requires.binding);
  // An answer of these is about a revision that the input must name.
  for (const name of ['check', 'context', 'describe', 'query'])
    expect(REVISION_OPERATIONS).toContain(name);
  for (const name of ['session.open', 'session.status', 'discover'])
    expect(REVISION_OPERATIONS).not.toContain(name);
  expect(OPERATION_BINDINGS.constructor).toBeUndefined();
  expect(WORKSPACE_OPERATIONS).toEqual([
    'session.attach',
    'session.open',
    'session.close',
    'discover',
    'audit.plan',
    'install.plan',
    'install.apply',
  ]);
  for (const data of [
    REQUEST_FRAME_FIELDS,
    OPERATION_BINDINGS,
    WORKSPACE_OPERATIONS,
  ])
    expect(Object.isFrozen(data)).toBe(true);
});

test.each(['valid', 'neg-forbidden-value'])(
  'SDK follows a static audit plan and leaves explicit dispatch to the caller (%s)',
  async (fixture) => {
    const host = await openHost({ fixture });
    const workspace = createWorkspaceBinding({
      projectDir: host.project,
      runtimeDir: host.runtimeDir,
    });
    onCleanup(() => workspace.dispose());
    const capability = workspace.mintCapability({ grants: ['consult'] });
    const options = { capability };
    const dispatch = (frame) => workspace.dispatch(frame, options);
    const before = hashTree(host.project);
    const plan = await dispatch(
      request('audit.plan', {
        steps: ['audit.read', 'audit.compute', 'future.audit'],
      }),
    );
    expect(plan.result.unsupportedSteps).toEqual(['future.audit']);
    expect(plan.result.steps.at(-1)).toMatchObject({
      operation: 'audit.materialize',
      selection: 'unconfigured',
    });
    expect(plan.result.discovery.owners.entries).toHaveLength(1);
    expect(workspace.subject()).toBeNull();
    const owner = await dispatch(
      request('session.attach', { protocolVersions: [1] }),
    );
    const rev = owner.identities.revision;

    const input = { rev, page: { offset: 0, limit: 1 } };
    const frame = request('audit.compute', input);
    const pending = prepareAuditStep(workspace, frame, options);
    // Changes to the caller's object cannot redirect a prepared audit.
    frame.operation = 'audit.materialize';
    input.page.offset = 4;
    const prepared = await pending;
    checkEnvelope(prepared.envelope);
    expect(prepared.envelope.outcome).toBe(
      fixture === 'valid' ? 'success' : 'constraint-violation',
    );
    expect(prepared.next).toEqual(
      request('audit.compute', { rev, page: { offset: 0, limit: 1 } }),
    );
    const read = await dispatch(request('audit.read', { rev }));
    const audit = await dispatch(prepared.next);
    checkEnvelope(read);
    checkEnvelope(audit);
    expect(read.outcome).toBe('success');
    expect(audit.outcome).toBe('success');
    expect(audit.identities.revision).toEqual(rev);
    expect(audit.result.audit.limitations.includes('validation-failed')).toBe(
      fixture !== 'valid',
    );
    if (fixture === 'valid') {
      const continuation = audit.references.find(
        ({ operation }) => operation === 'audit.compute',
      );
      const page = await dispatch({
        ...continuation,
        protocolVersion: AGENT_PROTOCOL_VERSION,
      });
      expect(page.outcome).toBe('success');
      expect(page.identities.revision).toEqual(rev);
      expect(page.page.offset).toBe(1);
    }

    const stale = await prepareAuditStep(
      workspace,
      request('audit.compute', {
        rev: { ...rev, revisionId: rev.revisionId + 1 },
      }),
      options,
    );
    expect(stale.next).toBeNull();
    expect(failureOf(stale.envelope)).toEqual([
      'stale-revision',
      'revision-mismatch',
    ]);
    const again = await dispatch(prepared.next);
    expect(again).toEqual(audit);
    expect(hashTree(host.project)).toEqual(before);

    // The owner replaces the checked revision before the audit is dispatched.
    await host.session.applyChanges(emptyMutation(rev));
    const replaced = await dispatch(prepared.next);
    expect(failureOf(replaced)).toEqual([
      'stale-revision',
      'revision-mismatch',
    ]);
    expect(replaced.result).toBeNull();
  },
);

test('the client entry only loads agent and protocol modules at startup', () => {
  const { metafile } = buildSync({
    absWorkingDir: path.resolve(__dirname, '../..'),
    entryPoints: ['src/agent/client-sdk.js'],
    platform: 'node',
    format: 'esm',
    external: ['./standalone.js'],
    metafile: true,
    bundle: true,
    write: false,
  });
  expect(
    Object.keys(metafile.inputs).filter(
      (file) =>
        file !== 'package.json' &&
        (!/^src\/(agent|protocol)\//.test(file) ||
          ['src/agent/binding.js', 'src/agent/bridge/server.js'].includes(
            file,
          )),
    ),
  ).toEqual([]);
  const [output] = Object.values(metafile.outputs);
  expect(
    output.imports.filter(({ path }) => !path.startsWith('node:')),
  ).toEqual([
    { path: './standalone.js', kind: 'dynamic-import', external: true },
  ]);
});

test.each([
  ['compact', '0.0.0'],
  ['detail', '9999.0.0'],
])(
  'forwarded %s envelopes equal those of a compatible owner announcing compiler %s',
  async (view, compilerVersion) => {
    const host = await openHost();
    const { name } = host.bridge;
    const descriptor = readDescriptorFile(host.runtimeDir, name);
    fs.writeFileSync(
      entryPath(host.runtimeDir, name, 'json'),
      JSON.stringify({ ...descriptor, compilerVersion }),
    );
    const dispatch = openWorkspace(host.project, host.runtimeDir);
    const local = await compiler.createAgentBinding({
      session: host.session,
      owner: { kind: 'attached', host: 'test' },
    });
    onCleanup(() => local.dispose());
    const capability = local.mintCapability({ grants: ['consult'] });
    const attached = await dispatch(
      request('session.attach', { protocolVersions: [1] }),
    );
    expect(attached.outcome).toBe('success');
    const rev = attached.identities.revision;
    for (const [operation, input, outcome] of [
      ['protocol.operations', { names: ['check'] }, 'success'],
      ['session.status', {}, 'success'],
      ['check', { rev }, 'success'],
      [
        'check',
        { rev: { ...rev, revisionId: rev.revisionId + 1 } },
        'stale-revision',
      ],
      ['audit.materialize', { rev }, 'denied-access'],
    ]) {
      const frame = request(operation, input, {
        view,
        requestId: 'owner-parity',
      });
      const direct = await local.dispatch(frame, { capability });
      const attachedAnswer = await dispatch(frame);
      checkEnvelope(attachedAnswer);
      expect(direct.outcome).toBe(outcome);
      expect(JSON.stringify(attachedAnswer)).toBe(JSON.stringify(direct));
    }
  },
);

test('an attached owner uses its own operation vocabulary in both directions', async () => {
  const future = 'check.future';
  const retired = 'audit.materialize';
  const entries = compiler.REGISTRY.entries
    .filter(({ name }) => name !== retired)
    .concat({ ...compiler.REGISTRY.byName.check, name: future });
  const handlers = {
    ...compiler.AGENT_HANDLERS,
    [future]: compiler.AGENT_HANDLERS.check,
  };
  delete handlers[retired];
  const registry = compiler.createRegistry(entries, handlers);
  const host = await openHost({ bridgeOptions: { registry } });
  const dispatch = openWorkspace(host.project, host.runtimeDir);
  expect(OPERATION_BINDINGS[future]).toBeUndefined();
  expect(OPERATION_BINDINGS[retired]).toBe('session');
  const attached = await dispatch(
    request('session.attach', { protocolVersions: [1] }),
  );
  expect(attached.outcome).toBe('success');
  const rev = attached.identities.revision;
  const available = await dispatch(
    request(future, { rev }, { requestId: 'owner-only' }),
  );
  expect(available).toMatchObject({
    outcome: 'success',
    operation: future,
    requestId: 'owner-only',
    result: { document: { ok: true, revision: rev } },
  });
  expect(
    compiler.validateSchema(
      compiler.envelopeSchema(registry.byName[future].output, registry.names),
      available,
    ),
  ).toBeNull();
  const refused = await dispatch(request(retired, { rev }));
  expect(failureOf(refused)).toEqual(['invalid-input', 'unknown-operation']);
  const operations = await dispatch(
    request('protocol.operations', { names: [future] }),
  );
  expect(operations.result.page.records.map(({ name }) => name)).toEqual([
    future,
  ]);
});

test('cancellation is checked when queued work can be sent and cannot relabel a delivered request', async () => {
  const host = await openHost({ bridge: false });
  const hooks = host.session[compiler.AGENT_SESSION_HOOKS];
  const session = Object.create(host.session);
  let hold = null;
  let calls = 0;
  Object.defineProperty(session, compiler.AGENT_SESSION_HOOKS, {
    value: {
      ...hooks,
      async status(beforeStart) {
        calls += 1;
        if (hold != null) {
          hold.started();
          await hold.release;
        }
        return hooks.status(beforeStart);
      },
    },
  });
  host.bridge = await compiler.startOwnerBridge({
    session,
    host: 'test',
    runtimeDir: host.runtimeDir,
  });
  const dispatch = openWorkspace(host.project, host.runtimeDir);
  const operations = request('protocol.operations', { names: ['check'] });
  const cancelled = AbortSignal.abort();
  expect((await dispatch(operations, cancelled)).outcome).toBe('success');
  expect(
    (await dispatch(request('discover', { include: ['owners'] }), cancelled))
      .outcome,
  ).toBe('cancelled');

  const attach = request('session.attach', { protocolVersions: [1] });
  const handshakeEntered = Promise.withResolvers();
  const handshakeRelease = Promise.withResolvers();
  hold = {
    started: handshakeEntered.resolve,
    release: handshakeRelease.promise,
  };
  onCleanup(() => handshakeRelease.resolve());
  const step = dispatch(attach);
  await handshakeEntered.promise;
  const invocation = new AbortController();
  invocation.abort();
  handshakeRelease.resolve();
  expect((await step).outcome).toBe('success');
  const handshakeCalls = calls;
  expect(
    failureOf(await dispatch(request('session.status', {}), invocation.signal)),
  ).toEqual(['cancelled', 'before-start']);
  expect(calls).toBe(handshakeCalls);
  const cancelledRegistry = await dispatch(operations, cancelled);
  expect(failureOf(cancelledRegistry)).toEqual(['cancelled', 'before-start']);
  expectDeclared(cancelledRegistry);

  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  hold = { started: entered.resolve, release: release.promise };
  onCleanup(() => release.resolve());
  const baseline = calls;
  const status = request('session.status', {});
  const runningSignal = new AbortController();
  const queuedSignal = new AbortController();
  const running = dispatch(status, runningSignal.signal);
  await entered.promise;
  const queued = dispatch(status, queuedSignal.signal);
  // The queued request had a live signal when submitted, while the first
  // request is known to have reached the owner.
  await Promise.resolve();
  queuedSignal.abort();
  runningSignal.abort();
  release.resolve();
  expect((await running).outcome).toBe('success');
  expect(failureOf(await queued)).toEqual(['cancelled', 'before-start']);
  expect(calls - baseline).toBe(1);
  expect((await dispatch(status)).outcome).toBe('success');
  expect(calls - baseline).toBe(2);
});

test.each([
  ['absent', undefined, true],
  [
    'same',
    JSON.stringify({ name: manifest.name, version: manifest.version }),
    true,
  ],
  [
    'different',
    JSON.stringify({ name: manifest.name, version: '0.0.0' }),
    false,
  ],
  ['unreadable', '{', false],
])(
  'standalone V5 compiler manifest state %s',
  async (state, contents, allowed) => {
    const { project, sharedDefinitionPath } = openProject('valid');
    const runtimeDir = makeRuntimeDir();
    if (contents === undefined) {
      // The harness installs a compiler in the fixture's parent. Load the
      // same token helper by URL so the fixture can exercise absence.
      const configUrl = pathToFileURL(
        path.resolve(__dirname, '../../lib/config.mjs'),
      ).href;
      fs.writeFileSync(
        sharedDefinitionPath,
        fs
          .readFileSync(sharedDefinitionPath, 'utf8')
          .replace('@pandamstyle/compiler/config', configUrl),
      );
      fs.unlinkSync(
        path.join(path.dirname(project), 'node_modules', manifest.name),
      );
    } else {
      const installed = path.join(project, 'node_modules', manifest.name);
      fs.mkdirSync(installed, { recursive: true });
      fs.writeFileSync(path.join(installed, 'package.json'), contents);
    }
    const marker = writeMarkerConfig(project, makeMarkerDir());
    const tooling = await startDriver(project, runtimeDir);
    const discovery = await tooling.dispatch('discover', {
      include: ['versions'],
    });
    expect(discovery.outcome).toBe('success');
    expect(
      discovery.result.versions.packages.find(
        ({ name }) => name === manifest.name,
      ).status,
    ).toBe(['same', 'different'].includes(state) ? 'observed' : state);
    const opened = await tooling.open(marker.name);
    checkEnvelope(opened);
    const outDir = path.join(fs.realpathSync(project), 'generated');
    if (!allowed) {
      expect(failureOf(opened)).toEqual([
        'unsupported-capability',
        'compiler-version-mismatch',
      ]);
      expectDeclared(opened);
      expect(opened.failure.stage).toBe('bootstrap');
      expect(marker.executed()).toEqual([0, 0]);
      expect(await tooling.subject()).toBeNull();
      expect(leaseNames(outDir)).toBe(0);
      return;
    }
    expect(opened.outcome).toBe('success');
    expect(marker.executed()).toEqual([1, 1]);
    expect(leaseNames(outDir)).toBe(1);
    const checked = await tooling.dispatch('check', {
      rev: opened.identities.revision,
    });
    expect(checked.outcome).toBe('success');
    const audit = await tooling.dispatch('audit.compute', {
      rev: opened.identities.revision,
      page: { offset: 0, limit: 1 },
    });
    expect(audit.outcome).toBe('success');
    const reference = audit.references.find(
      ({ operation }) => operation === 'audit.compute',
    );
    expect(reference).toBeDefined();
    const follow = (driver) =>
      driver.send('dispatch', {
        grants: ['consult'],
        request: { protocolVersion: AGENT_PROTOCOL_VERSION, ...reference },
      });
    const page = await follow(tooling);
    expect(page.outcome).toBe('success');
    expect(page.page.offset).toBe(reference.input.page.offset);
    // Pin the exit tuple before proving a separate process can acquire the same lease.
    tooling.child.kill('SIGKILL');
    await tooling.exited;
    expect(tooling.child.signalCode).toBe('SIGKILL');
    expect(leaseNames(outDir)).toBe(0);
    const successor = await startDriver(project, runtimeDir, {
      open: marker.name,
    });
    expect(successor.opened.outcome).toBe('success');
    expect(successor.opened.identities.sessionId).not.toBe(
      opened.identities.sessionId,
    );
    expect(leaseNames(outDir)).toBe(1);
    expect(failureOf(await follow(successor))).toEqual([
      'invalid-input',
      'foreign-identity',
    ]);
  },
);

test('discovery and failed attach leave no transient project or runtime writes', async () => {
  const { project } = openProject('valid');
  const runtimeDir = makeRuntimeDir();
  const markerDir = makeMarkerDir();
  const marker = writeMarkerConfig(project, markerDir);
  const before = hashTree(project);
  const events = [];
  const nested = fs
    .readdirSync(project, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(entry.parentPath, entry.name));
  const barriers = [
    project,
    ...nested,
    path.dirname(runtimeDir),
    markerDir,
  ].map((dir) => {
    let fence;
    const watcher = fs.watch(dir, (_kind, file) => {
      if (file === fence?.name) fence.seen.resolve();
      else if (file !== 'control-barrier' && file !== 'dispatch-barrier')
        events.push(file);
    });
    onCleanup(() => watcher.close());
    return async (name) => {
      const seen = Promise.withResolvers();
      fence = { name, seen };
      const probe = path.join(dir, name);
      fs.writeFileSync(probe, '');
      await seen.promise;
      fs.unlinkSync(probe);
    };
  });
  // Positive control: a create/remove pair leaves the same digest but must
  // still be visible to the watcher before its barrier is acknowledged.
  const transient = path.join(project, 'transient-control');
  fs.writeFileSync(transient, 'x');
  fs.unlinkSync(transient);
  await Promise.all(barriers.map((drain) => drain('control-barrier')));
  expect(events).toContain('transient-control');
  expect(hashTree(project)).toEqual(before);
  events.length = 0;
  const dispatch = openWorkspace(project, runtimeDir);
  expect(
    (
      await dispatch(
        request('discover', {
          include: ['owners', 'versions', 'config-files'],
        }),
      )
    ).outcome,
  ).toBe('success');
  expect(
    failureOf(
      await dispatch(request('session.attach', { protocolVersions: [1] })),
    ),
  ).toEqual(['owner-required', 'owner-absent']);
  await Promise.all(barriers.map((drain) => drain('dispatch-barrier')));
  expect(events).toEqual([]);
  expect(marker.executed()).toEqual([0, 0]);
  expect(fs.existsSync(runtimeDir)).toBe(false);
  expect(hashTree(project)).toEqual(before);
});
