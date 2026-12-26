/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-02.1 `discover` (AC3; design note §3.11, §5.2): observed, unknown and
 * advertised facts of a project, read as bytes and JSON. Nothing is executed,
 * created, connected to or written, whatever the project contains.
 */

'use strict';

const childProcess = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const {
  cleanup,
  compiler,
  descriptorModule,
  entryPath,
  expectDeclared,
  hashTree,
  leaseNames,
  makeRuntimeDir,
  openHost,
  openWorkspace,
} = require('./agent-bridge-support');
const {
  makeMarkerDir,
  markerCount,
  plantDescriptor,
  startDriver,
  writeMarkerConfig,
} = require('./agent-standalone-support');
const { openProject } = require('./session-helpers');

jest.setTimeout(120000);
afterEach(() => {
  jest.restoreAllMocks();
  return cleanup();
});

const ALL = [
  'versions',
  'hosts',
  'roots',
  'config-files',
  'artifacts',
  'owners',
];
const real = (dir) => fs.realpathSync(dir);
const sha256 = (file) =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const failureOf = (envelope) => [envelope.outcome, envelope.failure?.reason];
const STATE = '..pandamstyle.pms-state.json';
const NO_OWNERS = {
  label: 'advertised',
  verified: false,
  absenceProvesNoWriter: false,
  runtimeDir: 'absent',
  entries: [],
  total: 0,
  truncated: false,
  invalid: 0,
};
const NO_ARTIFACTS = {
  label: 'unknown',
  reason: 'requires-config',
  outDir: '.pandamstyle',
  directory: false,
  generationId: null,
  publishedBy: null,
  freshness: null,
};

/** A workspace over a project that has no owner. */
function workspaceOver(project, runtimeDir = makeRuntimeDir(), projectDir) {
  const opened = openWorkspace({ project, runtimeDir }, { projectDir });
  const discover = async (include = ALL, extra, options) => {
    const envelope = await opened.dispatch(
      'discover',
      { include },
      extra,
      options,
    );
    if (envelope.outcome !== 'success')
      throw new Error(JSON.stringify(envelope.failure));
    return envelope.result;
  };
  return { ...opened, runtimeDir, discover };
}

/** Every call that would reach an owner or a module. */
function watchConnections() {
  return [
    jest.spyOn(net, 'createConnection'),
    jest.spyOn(net, 'connect'),
    jest.spyOn(net.Socket.prototype, 'connect'),
  ];
}

test('audit selection discovers before attaching, then reads and computes an invalid revision', async () => {
  const host = await openHost({ fixture: 'neg-forbidden-value' });
  const { project } = host;
  const marker = writeMarkerConfig(project, makeMarkerDir());
  const before = hashTree(project);
  const { workspace, dispatch, attach } = openWorkspace(host);
  const connections = watchConnections();

  const plan = await dispatch('audit.plan', {});
  expect(plan.outcome).toBe('success');
  expect(plan.identities).toEqual({});
  expect(plan.result).toMatchObject({
    discovery: {
      'config-files': {
        interpreted: false,
        files: expect.arrayContaining([
          expect.objectContaining({ path: marker.name, status: 'observed' }),
        ]),
      },
      owners: { verified: false, total: 1 },
    },
    steps: [
      {
        operation: 'audit.read',
        selection: 'selected',
        grant: 'consult',
        effects: [{ kind: 'reads-generated' }, { kind: 'computes' }],
      },
      {
        operation: 'audit.read.evidence',
        selection: 'unconfigured',
        grant: 'consult',
        effects: [{ kind: 'reads-generated' }, { kind: 'computes' }],
      },
      {
        operation: 'audit.compute',
        selection: 'selected',
        grant: 'consult',
        effects: [{ kind: 'computes' }],
      },
      {
        operation: 'audit.materialize',
        selection: 'unconfigured',
        grant: 'materialize-audit',
        effects: [{ kind: 'computes' }, { kind: 'writes-audit' }],
      },
    ],
    unsupportedSteps: [],
  });
  expect(workspace.subject()).toBeNull();
  for (const connection of connections)
    expect(connection).not.toHaveBeenCalled();
  expect(marker.executed()).toEqual([0, 0]);
  expect(hashTree(project)).toEqual(before);
  connections.forEach((connection) => connection.mockRestore());

  const connected = await attach();
  expect(connected.outcome).toBe('success');
  const { revision: rev } = connected.identities;
  const check = await dispatch('check', { rev });
  expect(check.outcome).toBe('constraint-violation');
  const afterCheck = hashTree(project);
  for (const { operation, selection } of plan.result.steps) {
    if (selection !== 'selected') continue;
    const result = await dispatch(operation, { rev });
    expect(result.outcome).toBe('success');
    expect(result.identities).toEqual(check.identities);
  }

  const writePlan = await dispatch('audit.plan', {
    steps: [
      'audit.materialize',
      'measurement.collect',
      'session.open',
      'audit.materialize',
    ],
  });
  expect(writePlan.outcome).toBe('success');
  expect(writePlan.result.steps.map(({ selection }) => selection)).toEqual([
    'unconfigured',
    'unconfigured',
    'unconfigured',
    'selected',
  ]);
  expect(writePlan.result.unsupportedSteps).toEqual([
    'measurement.collect',
    'session.open',
  ]);
  const denied = await dispatch('audit.materialize', {
    rev,
    expectedGenerationId: null,
  });
  expect(failureOf(denied)).toEqual(['denied-access', 'missing-grant']);
  expect(hashTree(project)).toEqual(afterCheck);
  expect(marker.executed()).toEqual([0, 0]);
});

describe('AG-11.1 audit.plan', () => {
  const AUDITS = [
    'audit.read',
    'audit.read.evidence',
    'audit.compute',
    'audit.materialize',
  ];
  const NOTHING_FOUND = {
    'config-files': {
      label: 'observed',
      reason: null,
      interpreted: false,
      absenceProvesNoConfig: false,
      files: [],
    },
    owners: NO_OWNERS,
  };

  test('a project directory that cannot be read has no list of files', async () => {
    const { project } = openProject('valid');
    const runtimeDir = makeRuntimeDir();
    const unreadable = {
      label: 'unknown',
      reason: 'project-unreadable',
      interpreted: false,
      files: [],
    };
    const ask = async (projectDir) => {
      const { dispatch } = openWorkspace({ project: projectDir, runtimeDir });
      const plan = await dispatch('audit.plan', {});
      const found = await dispatch('discover', {
        include: ['config-files', 'hosts'],
      });
      expect([plan.outcome, found.outcome]).toEqual(['success', 'success']);
      return [
        plan.result.discovery['config-files'],
        found.result['config-files'],
      ];
    };
    const facts = [{ ...unreadable, absenceProvesNoConfig: false }, unreadable];
    expect(await ask(path.join(project, 'absent'))).toEqual(facts);
    // root reads every directory, so the refusal of the system is planted.
    const access = fs.accessSync;
    const denied = jest
      .spyOn(fs, 'accessSync')
      .mockImplementation((...args) => {
        if (args[0] === real(project))
          throw Object.assign(new Error('denied'), { code: 'EACCES' });
        return access(...args);
      });
    expect(await ask(project)).toEqual(facts);
    denied.mockRestore();
    expect((await ask(project))[0].label).toBe('observed');
  });

  test('it needs consult alone, runs nothing and writes nothing', async () => {
    const { project } = openProject('valid');
    const marker = writeMarkerConfig(project, makeMarkerDir());
    const runtimeDir = makeRuntimeDir();
    plantDescriptor(runtimeDir, {
      rootDir: real(project),
      outDir: path.join(real(project), 'generated'),
      sessionId: '00000000-0000-4000-8000-000000000001',
    });
    const { workspace, dispatch } = openWorkspace({ project, runtimeDir });
    const before = [hashTree(project), hashTree(runtimeDir)];
    const calls = [
      ...watchConnections(),
      ...[
        'exec',
        'execFile',
        'execFileSync',
        'execSync',
        'fork',
        'spawn',
        'spawnSync',
      ].map((name) => jest.spyOn(childProcess, name)),
    ];

    const plan = await dispatch('audit.plan', {});
    expect(plan.outcome).toBe('success');
    expect(plan.result.discovery.owners.total).toBe(1);
    for (const call of calls) expect(call).not.toHaveBeenCalled();
    expect(workspace.subject()).toBeNull();
    expect(leaseNames(path.join(real(project), 'generated'))).toBe(0);
    expect(marker.executed()).toEqual([0, 0]);
    expect([hashTree(project), hashTree(runtimeDir)]).toEqual(before);

    const others = compiler.GRANTS.filter((grant) => grant !== 'consult');
    const denied = await dispatch('audit.plan', {}, undefined, {
      capability: workspace.mintCapability({ grants: others }),
    });
    expect(failureOf(denied)).toEqual(['denied-access', 'missing-grant']);
    expect(denied.failure.capability).toBe('grant:consult');
    expectDeclared(denied);
  });

  test('findings are a candidate and an unverified owner, and no finding proves an absence', async () => {
    const { project } = openProject('valid');
    const marker = writeMarkerConfig(project, makeMarkerDir());
    const runtimeDir = makeRuntimeDir();
    plantDescriptor(runtimeDir, {
      rootDir: real(project),
      outDir: path.join(real(project), 'generated'),
      sessionId: '00000000-0000-4000-8000-000000000001',
    });
    const { dispatch } = openWorkspace({ project, runtimeDir });
    const found = (await dispatch('audit.plan', {})).result.discovery;
    expect(found['config-files']).toMatchObject({
      label: 'observed',
      interpreted: false,
      absenceProvesNoConfig: false,
      files: expect.arrayContaining([
        expect.objectContaining({ path: marker.name, status: 'observed' }),
      ]),
    });
    // The descriptor is a leftover: no owner answers behind it.
    expect(found.owners).toMatchObject({
      label: 'advertised',
      verified: false,
      absenceProvesNoWriter: false,
      total: 1,
    });

    for (const name of ['pandamstyle.config.js', marker.name])
      fs.renameSync(path.join(project, name), path.join(project, `my-${name}`));
    const empty = openWorkspace({ project, runtimeDir: makeRuntimeDir() });
    const plan = await empty.dispatch('audit.plan', {});
    expect(plan.outcome).toBe('success');
    expect(plan.result.discovery).toEqual(NOTHING_FOUND);
  });

  test('omitted, empty, duplicate, unknown and too many steps', async () => {
    const { project } = openProject('valid');
    const { dispatch } = openWorkspace({
      project,
      runtimeDir: makeRuntimeDir(),
    });
    const planned = async (input) => {
      const { outcome, result } = await dispatch('audit.plan', input);
      expect(outcome).toBe('success');
      expect(result.steps.map(({ operation }) => operation)).toEqual(AUDITS);
      return [
        result.steps
          .filter(({ selection }) => selection === 'selected')
          .map(({ operation }) => operation),
        result.unsupportedSteps,
      ];
    };
    const defaults = ['audit.read', 'audit.compute'];
    for (const [input, selected, unsupported] of [
      [undefined, defaults, []],
      [{}, defaults, []],
      [{ steps: [] }, [], []],
      [{ steps: [...AUDITS].reverse() }, AUDITS, []],
      [{ steps: ['audit.compute', 'audit.compute'] }, ['audit.compute'], []],
      // First-occurrence order, once each. Registered operations that are not
      // coverage audits are no audit step either.
      [
        { steps: ['z', 'install.plan', 'audit.read', 'z', 'check', 'a'] },
        ['audit.read'],
        ['z', 'install.plan', 'check', 'a'],
      ],
      [
        { steps: Array.from({ length: 8 }, (_, index) => `s${index}`) },
        [],
        ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7'],
      ],
    ])
      expect(await planned(input)).toEqual([selected, unsupported]);

    for (const [steps, reason] of [
      // Nine duplicates of a known step: the bound applies to the request.
      [Array(9).fill('audit.read'), 'schema-max-items'],
      [[''], 'schema-min-length'],
      [['s'.repeat(65)], 'schema-max-length'],
      ['audit.read', 'schema-type'],
    ]) {
      const refused = await dispatch('audit.plan', { steps });
      expect(failureOf(refused)).toEqual(['invalid-input', reason]);
      expect(refused.result).toBeNull();
      expectDeclared(refused);
    }
  });

  test('each step carries the contract of the registry it is given', async () => {
    const { project } = openProject('valid');
    const { dispatch } = openWorkspace({
      project,
      runtimeDir: makeRuntimeDir(),
    });
    const contractsOf = (registry, operations = AUDITS) =>
      operations.map((operation) => {
        const { requires, effects, preconditions } = registry.byName[operation];
        return {
          operation,
          grant: requires.grant,
          effects,
          preconditions: preconditions.map(({ id }) => id),
        };
      });
    const contracts = ({ result }) =>
      result.steps.map(({ selection: _selection, ...contract }) => contract);
    expect(contracts(await dispatch('audit.plan', {}))).toEqual(
      contractsOf(compiler.REGISTRY),
    );

    // Another registry, so a copy of today's values cannot pass, and with one
    // more step, so a list of today's names cannot either.
    const more = [...AUDITS, 'audit.later'];
    const altered = {
      byName: Object.fromEntries(
        more.map((operation, index) => [
          operation,
          {
            name: operation,
            status: 'implemented',
            requires: { grant: `grant-${index}`, binding: 'session' },
            effects: [{ kind: `effect-${index}` }],
            preconditions: [{ id: `precondition-${index}` }],
          },
        ]),
      ),
    };
    const plan = (registry) =>
      compiler.AGENT_HANDLERS['audit.plan']({
        input: { steps: ['audit.read', 'audit.compute'] },
        registry,
        workspace: {
          projectDir: project,
          advertisedOwners: () => ({ handle: null, unusable: false }),
        },
      });
    expect(contracts(await plan(altered))).toEqual(contractsOf(altered, more));

    // An operation that is not implemented is no step: it is unsupported.
    altered.byName['audit.compute'].status = 'planned';
    const { result } = await plan(altered);
    expect(result.steps.map(({ operation }) => operation)).toEqual([
      'audit.read',
      'audit.read.evidence',
      'audit.materialize',
      'audit.later',
    ]);
    expect(result.unsupportedSteps).toEqual(['audit.compute']);
  });
});

describe('AG-02.1 discover: facts are read, never executed (AC3)', () => {
  test('a project whose every config would leave a mark: six facts, no mark, no write, no lease, no connection', async () => {
    const fixture = openProject('valid');
    const { project } = fixture;
    const markers = makeMarkerDir();
    const marker = writeMarkerConfig(project, markers);
    const hostMarker = path.join(markers, 'host');
    fs.writeFileSync(
      path.join(project, 'vite.config.ts'),
      `require('fs').appendFileSync(${JSON.stringify(hostMarker)}, 'x');\n`,
    );
    fs.writeFileSync(
      path.join(project, 'package.json'),
      JSON.stringify({
        type: 'commonjs',
        dependencies: { vite: '^5.0.0' },
        devDependencies: { '@pandamstyle/vite': '*', next: '14.0.0' },
        scripts: { postinstall: `touch ${hostMarker}` },
      }),
    );
    const before = hashTree(project);
    const leases = compiler.projectServiceResourceStats();
    const { workspace, discover, dispatch, attach, runtimeDir } =
      workspaceOver(project);
    const connections = watchConnections();

    const result = await discover();
    expect(Object.keys(result)).toEqual(['kind', 'version', ...ALL]);
    expect([result.kind, result.version]).toEqual([
      'pandamstyle-agent-discovery',
      1,
    ]);
    const installed = require('../../package.json').version;
    expect(result.versions).toEqual({
      label: 'observed',
      packages: [
        ['@pandamstyle/core', 'absent', null, null],
        ['@pandamstyle/compiler', 'observed', installed, 1],
        ['@pandamstyle/vite', 'absent', null, null],
        ['@pandamstyle/next', 'absent', null, null],
        ['@pandamstyle/rsbuild', 'absent', null, null],
      ].map(([name, status, version, ancestor]) => ({
        name,
        status,
        version,
        ancestor,
      })),
    });
    expect(result.hosts).toEqual({
      label: 'observed',
      manifest: 'observed',
      entries: [
        { host: 'vite', dependency: true, adapter: true, configFiles: 1 },
        { host: 'rsbuild', dependency: false, adapter: false, configFiles: 0 },
        { host: 'next', dependency: true, adapter: false, configFiles: 0 },
      ],
    });
    // Roots are a fact of the evaluated config: stated unknown, not guessed.
    expect(result.roots).toEqual({
      label: 'unknown',
      reason: 'requires-config',
    });
    expect(result['config-files']).toEqual({
      label: 'observed',
      reason: null,
      interpreted: false,
      files: [
        ['pandamstyle.config.js', 'pandamstyle'],
        ['pandamstyle.config.mjs', 'pandamstyle'],
        ['vite.config.ts', 'vite'],
      ].map(([name, role]) => ({
        path: name,
        role,
        status: 'observed',
        bytes: fs.statSync(path.join(project, name)).size,
        sha256: sha256(path.join(project, name)),
      })),
    });
    expect(result.artifacts).toEqual(NO_ARTIFACTS);
    expect(result.owners).toEqual(NO_OWNERS);

    // `session.attach` is a read too: with no owner it says so, and stops.
    const absent = await attach();
    expect(failureOf(absent)).toEqual(['owner-required', 'owner-absent']);
    // `consult` does not open anything, and the request cannot ask it to.
    const open = await dispatch('session.open', {
      config: marker.name,
      mode: 'standalone',
    });
    expect([open.outcome, open.failure.capability]).toEqual([
      'denied-access',
      'grant:load-config',
    ]);

    expect(marker.executed()).toEqual([0, 0]);
    expect(markerCount(hostMarker)).toBe(0);
    expect(hashTree(project)).toEqual(before);
    expect(fs.existsSync(runtimeDir)).toBe(false);
    expect(leaseNames(fixture.outDir)).toBe(0);
    expect(leaseNames(path.join(real(project), '.pandamstyle'))).toBe(0);
    expect(compiler.projectServiceResourceStats()).toEqual(leases);
    expect(workspace.subject()).toBe(null);
    for (const spy of connections) expect(spy).not.toHaveBeenCalled();
  });

  test("in the tooling's own process, where a native import() would run: discover, audit.plan and a refused attach leave no mark", async () => {
    // Jest's module registry replaces the native `import()`: the test above
    // could not see a config executed that way. This process can.
    const fixture = openProject('valid');
    const { project } = fixture;
    const marker = writeMarkerConfig(project, makeMarkerDir());
    const before = hashTree(project);
    const tooling = await startDriver(project, makeRuntimeDir());
    const consult = { grants: ['consult'] };

    const discovered = await tooling.dispatch(
      'discover',
      { include: ALL },
      consult,
    );
    expect(discovered.outcome).toBe('success');
    expect(
      discovered.result['config-files'].files.map((file) => file.path),
    ).toContain(marker.name);
    const plan = await tooling.dispatch('audit.plan', {}, consult);
    expect(plan.outcome).toBe('success');
    expect(plan.result.discovery['config-files'].files).toEqual(
      discovered.result['config-files'].files,
    );
    const absent = await tooling.dispatch(
      'session.attach',
      { protocolVersions: [1] },
      consult,
    );
    expect(failureOf(absent)).toEqual(['owner-required', 'owner-absent']);

    expect(marker.executed()).toEqual([0, 0]);
    expect(hashTree(project)).toEqual(before);
    expect(await tooling.subject()).toBe(null);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
    expect(leaseNames(fixture.outDir)).toBe(0);
    // The marks are live: under the explicit grant the same config runs once.
    expect((await tooling.open(marker.name)).outcome).toBe('success');
    expect(marker.executed()).toEqual([1, 1]);
  });

  test('only the facts asked for are computed, and the request is validated like any other', async () => {
    const { project } = openProject('valid');
    const { workspace, discover, dispatch } = workspaceOver(project);
    expect(await discover(['roots'])).toEqual({
      kind: 'pandamstyle-agent-discovery',
      version: 1,
      roots: { label: 'unknown', reason: 'requires-config' },
    });
    expect(Object.keys(await discover(['owners', 'versions']))).toEqual([
      'kind',
      'version',
      'versions',
      'owners',
    ]);
    expect(await discover([])).toEqual({
      kind: 'pandamstyle-agent-discovery',
      version: 1,
    });
    // An unreadable project manifest costs nothing to the facts not asked.
    fs.writeFileSync(path.join(project, 'package.json'), '{');
    expect((await discover(['hosts'])).hosts).toEqual({
      label: 'observed',
      manifest: 'unreadable',
      entries: ['vite', 'rsbuild', 'next'].map((host) => ({
        host,
        dependency: null,
        adapter: null,
        configFiles: 0,
      })),
    });
    fs.rmSync(path.join(project, 'package.json'));
    expect((await discover(['hosts'])).hosts.manifest).toBe('absent');

    const cases = [
      [{ include: ['secrets'] }, 'invalid-input', 'schema-enum'],
      [{ include: 'owners' }, 'invalid-input', 'schema-type'],
      [{}, 'invalid-input', 'schema-required'],
      [
        { include: ['roots'], config: 'pandamstyle.config.js' },
        'invalid-input',
        'schema-additional-properties',
      ],
      [{ include: [...ALL, 'roots'] }, 'invalid-input', 'schema-max-items'],
    ];
    for (const [input, outcome, reason] of cases) {
      const answer = await dispatch('discover', input);
      expect([input, ...failureOf(answer)]).toEqual([input, outcome, reason]);
    }
    const denied = await workspace.dispatch({
      protocolVersion: 1,
      operation: 'discover',
      input: { include: ALL },
    });
    expect(failureOf(denied)).toEqual(['denied-access', 'no-capability']);
    const controller = new AbortController();
    controller.abort();
    const cancelled = await dispatch(
      'discover',
      { include: ALL },
      {},
      { signal: controller.signal },
    );
    expect(failureOf(cancelled)).toEqual(['cancelled', 'before-start']);
    expectDeclared(cancelled);
  });
});

describe('AG-02.1 discover: project files are data of unknown shape (T3)', () => {
  test('config files: a link, a FIFO, a directory and an oversized file are named by status and never read', async () => {
    const { project } = openProject('valid');
    const outside = makeMarkerDir();
    fs.writeFileSync(path.join(outside, 'elsewhere.js'), 'SECRET-TEXT');
    fs.symlinkSync(
      path.join(outside, 'elsewhere.js'),
      path.join(project, 'next.config.js'),
    );
    childProcess.execFileSync('mkfifo', [
      path.join(project, 'vite.config.mjs'),
    ]);
    fs.mkdirSync(path.join(project, 'rsbuild.config.ts'));
    fs.writeFileSync(
      path.join(project, 'pandamstyle.config.cjs'),
      Buffer.alloc(1048577, 0x20),
    );
    fs.writeFileSync(
      path.join(project, 'pandamstyle.config.ts'),
      Buffer.alloc(1048576, 0x20),
    );
    // Names outside the closed set are not listed, whatever they look like.
    fs.writeFileSync(path.join(project, 'webpack.config.js'), 'x');
    fs.writeFileSync(path.join(project, 'pandamstyle.config.json'), '{}');
    const { discover } = workspaceOver(project);

    const { files } = (await discover(['config-files', 'hosts']))[
      'config-files'
    ];
    expect(
      files.map((file) => [file.path, file.status, file.bytes, file.sha256]),
    ).toEqual([
      [
        'pandamstyle.config.js',
        'observed',
        fs.statSync(path.join(project, 'pandamstyle.config.js')).size,
        sha256(path.join(project, 'pandamstyle.config.js')),
      ],
      ['pandamstyle.config.cjs', 'too-large', 1048577, null],
      [
        'pandamstyle.config.ts',
        'observed',
        1048576,
        sha256(path.join(project, 'pandamstyle.config.ts')),
      ],
      ['vite.config.mjs', 'not-regular', null, null],
      ['rsbuild.config.ts', 'not-regular', null, null],
      ['next.config.js', 'not-regular', null, null],
    ]);
    if (process.getuid() !== 0) {
      fs.chmodSync(path.join(project, 'pandamstyle.config.js'), 0o000);
      const again = (await discover(['config-files']))['config-files'].files;
      expect([again[0].path, again[0].status, again[0].sha256]).toEqual([
        'pandamstyle.config.js',
        'unreadable',
        null,
      ]);
      fs.chmodSync(path.join(project, 'pandamstyle.config.js'), 0o644);
    }
  });

  test('versions: the nearest manifest answers, and one that is not that package is unreadable, never quoted', async () => {
    const { project } = openProject('valid');
    const install = (name, text) => {
      const dir = path.join(project, 'node_modules', name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), text);
    };
    install(
      '@pandamstyle/core',
      JSON.stringify({ name: 'SECRET-TEXT', version: '1.0.0' }),
    );
    install(
      '@pandamstyle/vite',
      JSON.stringify({ name: '@pandamstyle/vite', version: '1'.repeat(65) }),
    );
    install(
      '@pandamstyle/next',
      JSON.stringify({ name: '@pandamstyle/next', version: '1.2.3-rc.1' }),
    );
    install('@pandamstyle/rsbuild', '["SECRET-TEXT"]');
    const { discover } = workspaceOver(project);
    const result = await discover(['versions']);
    expect(
      result.versions.packages.map((entry) => [
        entry.name,
        entry.status,
        entry.version,
        entry.ancestor,
      ]),
    ).toEqual([
      ['@pandamstyle/core', 'unreadable', null, 0],
      [
        '@pandamstyle/compiler',
        'observed',
        require('../../package.json').version,
        1,
      ],
      ['@pandamstyle/vite', 'unreadable', null, 0],
      ['@pandamstyle/next', 'observed', '1.2.3-rc.1', 0],
      ['@pandamstyle/rsbuild', 'unreadable', null, 0],
    ]);
    expect(JSON.stringify(result)).not.toMatch(/SECRET/);
    // From a subdirectory, the same manifests are one ancestor further.
    const nested = workspaceOver(project, undefined, path.join(project, 'src'));
    expect(
      (await nested.discover(['versions'])).versions.packages.map(
        (entry) => entry.ancestor,
      ),
    ).toEqual([1, 2, 1, 1, 1]);
  });
});

describe('AG-02.1 discover: artifacts are observed, their freshness is not (A9)', () => {
  /** A host publishing to the default `outDir`, with one generation. */
  async function publishDefault() {
    const fixture = openProject('valid');
    const { project } = fixture;
    fs.mkdirSync(path.join(project, 'empty'));
    const host = await openHost({
      reuse: fixture,
      sessionOptions: {
        outDir: path.join(project, '.pandamstyle'),
        roots: [path.join(project, 'empty')],
      },
    });
    const { workspace, dispatch, attach } = openWorkspace(host);
    const discover = async (include) =>
      (await dispatch('discover', { include })).result;
    return { host, project, workspace, dispatch, attach, discover };
  }

  test('a published default outDir: generation and publisher are read from the state file, freshness is unverified and names who could verify', async () => {
    const { host, project, attach, discover, dispatch } =
      await publishDefault();
    expect((await discover(['artifacts'])).artifacts).toEqual(NO_ARTIFACTS);

    const attached = await attach();
    const { revision } = attached.identities;
    await host.session.commitPrepared(
      await host.session.preparePublication(revision),
    );
    expect(fs.existsSync(path.join(project, STATE))).toBe(true);
    const observed = {
      label: 'observed',
      reason: null,
      outDir: '.pandamstyle',
      directory: true,
      generationId: 1,
      publishedBy: revision,
    };
    expect((await discover(['artifacts'])).artifacts).toEqual({
      ...observed,
      freshness: {
        status: 'unverified',
        reason: 'owner-attached',
        ownerSessionId: host.session.sessionId,
      },
    });
    // `discover` is the workspace's own: the owner is not asked, and a
    // closed owner changes the stated reason, not the observation.
    await host.close();
    expect(failureOf(await dispatch('session.status', {}))).toEqual([
      'owner-required',
      'owner-closed',
    ]);
    expect((await discover(['artifacts'])).artifacts).toEqual({
      ...observed,
      freshness: {
        status: 'unverified',
        reason: 'owner-absent',
        ownerSessionId: null,
      },
    });
    // A workspace that never attached reads the same bytes.
    const fresh = workspaceOver(project);
    expect((await fresh.discover(['artifacts'])).artifacts).toEqual({
      ...observed,
      freshness: {
        status: 'unverified',
        reason: 'owner-absent',
        ownerSessionId: null,
      },
    });
  });

  test('a state file that is not one is state-unreadable; another outDir is unknown until the config is loaded', async () => {
    const fixture = openProject('valid');
    const { project } = fixture;
    // The fixture's own outDir, published: not the default, so not looked at.
    const host = await openHost({ reuse: fixture, bridge: false });
    const binding = await compiler.createAgentBinding({
      session: host.session,
    });
    const status = await binding.dispatch(
      { protocolVersion: 1, operation: 'session.status', input: {} },
      { capability: binding.mintCapability({ grants: ['consult'] }) },
    );
    await host.session.commitPrepared(
      await host.session.preparePublication(status.identities.revision),
    );
    expect(fs.existsSync(path.join(project, '.generated.pms-state.json'))).toBe(
      true,
    );
    const { discover } = workspaceOver(project);
    expect((await discover(['artifacts'])).artifacts).toEqual(NO_ARTIFACTS);

    const state = path.join(project, STATE);
    const identity = { projectId: 'p', sessionId: 's', revisionId: 2 };
    const unreadable = { ...NO_ARTIFACTS, reason: 'state-unreadable' };
    const forgeries = [
      '{',
      '[]',
      'null',
      JSON.stringify({ generationId: '1' }),
      JSON.stringify({ generationId: -1 }),
      JSON.stringify({ generationId: 1.5 }),
      JSON.stringify({ generationId: 1, artifactRevisionIdentity: 'SECRET' }),
      JSON.stringify({
        generationId: 1,
        artifactRevisionIdentity: { ...identity, extra: 'SECRET-TEXT' },
      }),
      JSON.stringify({
        generationId: 1,
        artifactRevisionIdentity: { ...identity, revisionId: -1 },
      }),
      JSON.stringify({
        generationId: 1,
        artifactRevisionIdentity: { ...identity, projectId: 'p'.repeat(1025) },
      }),
    ];
    for (const text of forgeries) {
      fs.writeFileSync(state, text);
      const answer = await discover(['artifacts']);
      expect([text.slice(0, 80), answer.artifacts]).toEqual([
        text.slice(0, 80),
        unreadable,
      ]);
      expect(JSON.stringify(answer)).not.toMatch(/SECRET/);
    }
    // A well-formed state behind a link is not this project's state file.
    const outside = makeMarkerDir();
    const valid = JSON.stringify({
      generationId: 7,
      artifactRevisionIdentity: identity,
    });
    fs.writeFileSync(path.join(outside, 'state.json'), valid);
    fs.rmSync(state);
    fs.symlinkSync(path.join(outside, 'state.json'), state);
    expect((await discover(['artifacts'])).artifacts).toEqual(unreadable);
    fs.rmSync(state);
    fs.writeFileSync(state, valid);
    fs.mkdirSync(path.join(project, '.pandamstyle'));
    expect((await discover(['artifacts'])).artifacts).toEqual({
      label: 'observed',
      reason: null,
      outDir: '.pandamstyle',
      directory: true,
      generationId: 7,
      publishedBy: identity,
      freshness: {
        status: 'unverified',
        reason: 'owner-absent',
        ownerSessionId: null,
      },
    });
    // A state with no generation yet is a state: nothing was published.
    fs.writeFileSync(state, '{}');
    expect((await discover(['artifacts'])).artifacts).toMatchObject({
      label: 'observed',
      generationId: null,
      publishedBy: null,
    });
  });
});

describe('AG-02.1 discover: owners are advertised, never verified (A9, §3.11)', () => {
  test('descriptors are listed without a connection, stale ones included; nothing is removed', async () => {
    const host = await openHost();
    const { project, runtimeDir } = host;
    const root = real(project);
    const stale = plantDescriptor(runtimeDir, {
      rootDir: root,
      outDir: path.join(root, 'stale-out'),
      sessionId: '00000000-0000-4000-8000-000000000000',
    });
    // A file with a descriptor's name that is not a descriptor.
    const junk = descriptorModule.nameOf(root, path.join(root, 'junk-out'));
    fs.writeFileSync(entryPath(runtimeDir, junk, 'json'), '{"SECRET":', {
      mode: 0o600,
    });
    const listing = fs.readdirSync(runtimeDir).sort();
    const { workspace, dispatch, attach } = openWorkspace(host);
    const connections = watchConnections();

    const { result } = await dispatch('discover', { include: ['owners'] });
    const live = JSON.parse(
      fs.readFileSync(entryPath(runtimeDir, host.bridge.name, 'json'), 'utf8'),
    );
    const expected = [
      [host.bridge.name, live],
      [stale.name, stale.descriptor],
    ]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, descriptor]) => ({
        rootDepth: 0,
        outDir: descriptor.outDir,
        host: 'test',
        createdAt: descriptor.createdAt,
      }));
    expect(result.owners).toEqual({
      ...NO_OWNERS,
      runtimeDir: 'usable',
      entries: expected,
      total: 2,
      invalid: 1,
    });
    // No key, no session and no path of the runtime directory is disclosed.
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/SECRET/);
    expect(text).not.toContain(live.sessionId);
    expect(text).not.toContain(runtimeDir);
    for (const spy of connections) expect(spy).not.toHaveBeenCalled();
    expect(fs.readdirSync(runtimeDir).sort()).toEqual(listing);
    expect(workspace.subject()).toBe(null);

    // The spies see a real connection: attaching makes one.
    const attached = await attach({ outDir: 'generated' });
    expect(attached.outcome).toBe('success');
    expect(
      connections.reduce((calls, spy) => calls + spy.mock.calls.length, 0),
    ).toBeGreaterThan(0);
    // Attached, `discover` still answers here: an owner's binding refuses it.
    for (const spy of connections) spy.mockClear();
    const again = await dispatch('discover', { include: ['owners'] });
    expect(again.result.owners.total).toBe(2);
    // No owner identity: the answer is not the attached session's.
    expect(again.identities).toEqual({});
    for (const spy of connections) expect(spy).not.toHaveBeenCalled();

    // From a subdirectory the same owners are one level up.
    const nested = openWorkspace(host, {
      projectDir: path.join(project, 'src'),
    });
    const below = await nested.dispatch('discover', { include: ['owners'] });
    expect(below.result.owners.entries.map((entry) => entry.rootDepth)).toEqual(
      [1, 1],
    );
  });

  test('the list is bounded and says so; an unusable or absent runtime directory is a stated fact, not an error', async () => {
    const { project } = openProject('valid');
    const root = real(project);
    const { discover, runtimeDir } = workspaceOver(project);
    expect((await discover(['owners'])).owners).toEqual(NO_OWNERS);
    const planted = [];
    for (let index = 0; index < 6; index += 1)
      planted.push(
        plantDescriptor(runtimeDir, {
          rootDir: root,
          outDir: path.join(root, `out-${index}`),
          sessionId: `00000000-0000-4000-8000-00000000000${index}`,
        }),
      );
    // Another project's descriptor in the same directory is not this one's.
    plantDescriptor(runtimeDir, {
      rootDir: path.join(path.dirname(root), 'other'),
      outDir: path.join(path.dirname(root), 'other', 'out'),
      sessionId: '00000000-0000-4000-8000-0000000000aa',
    });
    const { owners } = await discover(['owners']);
    expect([owners.total, owners.truncated, owners.invalid]).toEqual([
      6,
      true,
      0,
    ]);
    expect(owners.entries.map((entry) => entry.outDir)).toEqual(
      planted
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .slice(0, 4)
        .map((entry) => entry.descriptor.outDir),
    );
    // Whatever the directory holds, the answer fits the compact view.
    const { dispatch } = openWorkspace({ project, runtimeDir });
    const compact = await dispatch('discover', { include: ALL });
    expect(compact.outcome).toBe('success');
    expect(compact.limits.responseBytes).toBeLessThan(compact.limits.frameMax);

    // A directory another user could write is not read at all.
    fs.chmodSync(runtimeDir, 0o777);
    expect((await discover(['owners'])).owners).toEqual({
      ...NO_OWNERS,
      runtimeDir: 'unusable',
    });
    expect(fs.statSync(runtimeDir).mode & 0o777).toBe(0o777);
    fs.chmodSync(runtimeDir, 0o700);
  });
});
