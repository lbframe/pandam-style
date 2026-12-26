/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-13.2: `publish`, the one-shot build of a project without a host, through
 * the CLI, the SDK and MCP. The reference is the public `compile()` of the same
 * project in a process of its own, with the coverage document: a recorded digest
 * would change with every intended change of the generated files.
 */

'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
  StdioClientTransport,
} = require('@modelcontextprotocol/sdk/client/stdio.js');
const {
  cleanup,
  compiler,
  expectDeclared,
  hashTree,
  leaseNames,
  makeRuntimeDir,
  onCleanup,
  openHost,
  openWorkspace,
} = require('./agent-bridge-support');
const { startDriver } = require('./agent-standalone-support');
const { BUILD_PROJECT, freshCopyOf } = require('./pms-helpers');
const { openProject } = require('./session-helpers');

const REPO = path.resolve(__dirname, '../../../..');
const CLI = path.join(REPO, 'packages/agent/bin/pandamstyle-agent.js');
const SERVER = path.join(REPO, 'packages/agent/bin/pandamstyle-agent-mcp.js');
const CONFIG = 'pandamstyle.config.js';
const OPEN = { config: CONFIG, mode: 'standalone' };
const STANDALONE = [
  '--owner',
  'standalone',
  '--rev',
  'session',
  '--session-input',
  JSON.stringify(OPEN),
];
const GRANT = ['--grant', 'publish'];
const GRANTS = ['consult', 'load-config', 'publish'];

jest.setTimeout(120000);
afterEach(cleanup);

const environment = (runtime) => ({
  ...process.env,
  XDG_RUNTIME_DIR: path.dirname(runtime),
  TMPDIR: path.dirname(runtime),
});

/** Runs a command in `cwd` and resolves to its streams and its status. */
const run = (cwd, args, runtime) =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
      args,
      { cwd, env: environment(runtime) },
      (error, stdout, stderr) =>
        resolve({ status: error?.code ?? 0, stdout, stderr }),
    );
  });

const build = (cwd, runtime) => run(cwd, [BUILD_PROJECT], runtime);

async function agent(cwd, runtime, args) {
  const { status, stdout, stderr } = await run(cwd, [CLI, ...args], runtime);
  expect(stderr).toBe('');
  expect(stdout).toMatch(/^[^\n]*\n$/);
  const envelope = JSON.parse(stdout);
  if (envelope.outcome !== 'success' && envelope.operation != null)
    expectDeclared(envelope);
  return { status, envelope };
}

const publish = (cwd, runtime, args = GRANT) =>
  agent(cwd, runtime, ['publish', ...STANDALONE, ...args]);

const failureOf = ({ outcome, failure }) => [outcome, failure?.reason];
const read = (...segments) => fs.readFileSync(path.join(...segments), 'utf8');

/** The recorded state of the generation, with the one name of its session. */
function stateOf(project, outDir = 'generated') {
  const text = read(project, `.${outDir}.pms-state.json`);
  const value = JSON.parse(text);
  const { sessionId } = value.associationRevisionIdentity;
  return { value, text: text.replaceAll(sessionId, 'S') };
}

/** Removes what a build wrote, so that the next one starts from nothing. */
function reset(project, outDir = 'generated') {
  for (const name of [outDir, `.${outDir}.pms-state.json`])
    fs.rmSync(path.join(project, name), { recursive: true });
}

function open(name = 'valid') {
  return { project: freshCopyOf(name), runtime: makeRuntimeDir() };
}

/** The Vite React pilot, as a project that names its roots without a host. */
function openPilot() {
  const { project, runtime } = open();
  const pilot = path.join(path.dirname(project), 'pilot');
  fs.cpSync(path.join(REPO, 'examples/pilots/vite-react'), pilot, {
    recursive: true,
    filter: (file) =>
      !['node_modules', '.pandamstyle', 'dist'].includes(path.basename(file)),
  });
  fs.writeFileSync(
    path.join(pilot, CONFIG),
    `export default {
  definition: './design.pandamstyle.config.js',
  roots: ['./src'],
  outDir: './.pandamstyle',
};`,
  );
  return { project: pilot, runtime, outDir: '.pandamstyle' };
}

function edit(project, file, before, after) {
  const target = path.join(project, file);
  const source = fs.readFileSync(target, 'utf8');
  expect(source).toContain(before);
  fs.writeFileSync(target, source.replace(before, after));
}

const breakProject = (project) =>
  edit(project, 'src/page.js', "'spacing.sm'", "'spacing.absent'");

describe('P1, P2: one CLI call publishes what the public SDK compiles', () => {
  test.each([
    ['valid', () => open('valid')],
    ['safe-forwarded-props', () => open('safe-forwarded-props')],
    ['the Vite React pilot', openPilot],
  ])('%s', async (_, prepare) => {
    const { project, runtime, outDir = 'generated' } = prepare();
    const sources = hashTree(project);
    expect((await build(project, runtime)).status).toBe(0);
    const built = hashTree(project);
    const state = stateOf(project, outDir);
    expect(Object.keys(built)).toEqual(
      expect.arrayContaining([
        `${outDir}/coverage.json`,
        `${outDir}/manifest.json`,
        `${outDir}/styles.css`,
      ]),
    );
    reset(project, outDir);
    expect(hashTree(project)).toEqual(sources);

    const { status, envelope } = await publish(project, runtime);
    expect(status).toBe(0);
    expect(envelope).toMatchObject({
      operation: 'publish',
      outcome: 'success',
      failure: null,
      diagnostics: [],
    });
    // Every byte of the generation, and of its state except the session name.
    const published = hashTree(project);
    const stateFile = `.${outDir}.pms-state.json`;
    expect({ ...published, [stateFile]: null }).toEqual({
      ...built,
      [stateFile]: null,
    });
    const written = stateOf(project, outDir);
    expect(written.text).toBe(state.text);
    // The receipt is the one on disk.
    expect(envelope.result).toEqual({
      generationId: written.value.generationId,
      artifactDigest: written.value.artifactDigest,
      identities: {
        revision: written.value.associationRevisionIdentity,
        designSystem: envelope.identities.designSystem,
      },
    });
    expect(envelope.result.generationId).toBe(1);
    expect(envelope.result.identities.revision).toEqual(
      envelope.identities.revision,
    );
    expect(leaseNames(path.join(project, outDir))).toBe(0);
  });

  test('without outDir, publish writes the directory of a host', async () => {
    const { project, runtime } = openPilot();
    expect((await publish(project, runtime)).status).toBe(0);
    const generation = hashTree(path.join(project, '.pandamstyle'));
    reset(project, '.pandamstyle');
    edit(project, CONFIG, "  outDir: './.pandamstyle',\n", '');
    const sources = hashTree(project);
    expect((await publish(project, runtime)).status).toBe(0);
    expect(hashTree(path.join(project, '.pandamstyle'))).toEqual(generation);
    // It writes there and nowhere else.
    reset(project, '.pandamstyle');
    expect(hashTree(project)).toEqual(sources);
  });
});

describe('P4: the next publication', () => {
  test('an unchanged project keeps its generation; an edit makes the next one, as with the public SDK', async () => {
    const { project, runtime } = open();
    const first = (await publish(project, runtime)).envelope.result;
    const before = hashTree(path.join(project, 'generated'));
    const second = (await publish(project, runtime)).envelope.result;
    expect(second.generationId).toBe(first.generationId);
    expect(second.artifactDigest).toBe(first.artifactDigest);
    expect(second.identities.revision.sessionId).not.toBe(
      first.identities.revision.sessionId,
    );
    expect(hashTree(path.join(project, 'generated'))).toEqual(before);

    const source = read(project, 'src/page.js');
    edit(project, 'src/page.js', "'spacing.sm'", "'spacing.md'");
    const third = (await publish(project, runtime)).envelope.result;
    expect(third.generationId).toBe(2);
    expect(third.artifactDigest).not.toBe(first.artifactDigest);
    // The same sequence with the public SDK gives the same generations.
    const next = hashTree(path.join(project, 'generated'));
    reset(project);
    fs.writeFileSync(path.join(project, 'src/page.js'), source);
    for (const expected of [before, before]) {
      expect((await build(project, runtime)).status).toBe(0);
      expect(hashTree(path.join(project, 'generated'))).toEqual(expected);
    }
    edit(project, 'src/page.js', "'spacing.sm'", "'spacing.md'");
    expect((await build(project, runtime)).status).toBe(0);
    expect(hashTree(path.join(project, 'generated'))).toEqual(next);
  });

  test('in one SDK session, a repeated call keeps the generation and writes nothing outside it', async () => {
    const { project, runtime } = open();
    const tooling = await startDriver(project, runtime, { open: CONFIG });
    const { revision } = tooling.opened.identities;
    const call = () =>
      tooling.dispatch('publish', { rev: revision }, { grants: GRANTS });
    const first = await call();
    expect(first.outcome).toBe('success');
    const before = hashTree(project);
    const second = await call();
    expect(second.result).toEqual(first.result);
    expect(hashTree(project)).toEqual(before);
    // A generation that somebody damaged is not reported as published.
    fs.rmSync(path.join(project, 'generated/styles.css'));
    expect((await call()).result.generationId).toBe(1);
    expect(hashTree(project)['generated/styles.css']).toBe(
      before['generated/styles.css'],
    );
    expect(Object.keys(hashTree(project))).toEqual(Object.keys(before));
    const status = await tooling.dispatch('session.status', {});
    expect(status.result).toMatchObject({
      generationId: 1,
      publishedRevision: revision,
      validity: 'valid',
    });
    await tooling.dispose();
  });
});

describe('P3: a refusal writes nothing and keeps the last generation', () => {
  /** A project with one valid generation, and what it has on disk. */
  async function published() {
    const opened = open();
    expect((await publish(opened.project, opened.runtime)).status).toBe(0);
    return opened;
  }

  test('an invalid project', async () => {
    const { project, runtime } = await published();
    breakProject(project);
    const before = hashTree(project);
    const { status, envelope } = await publish(project, runtime);
    expect(status).toBe(21);
    expect(failureOf(envelope)).toEqual([
      'constraint-violation',
      'revision-invalid',
    ]);
    expect(envelope.failure.precondition).toBe('revision-valid');
    // `check` has the diagnostics of the project.
    expect(envelope.references).toEqual([
      expect.objectContaining({ operation: 'check' }),
    ]);
    expect(hashTree(project)).toEqual(before);
  });

  // `compile()` and `check` give these the same diagnostics, and `publish` must
  // refuse them as an invalid project before it reaches the output.
  describe.each([
    ['an unresolved import', "import './absent.js';", 'coverage.local-imports'],
    [
      'a computed dynamic import',
      "const name = 'a'; import('./' + name);",
      'coverage.local-imports',
    ],
    ['a syntax error', 'const = 1;', 'coverage.source-syntax'],
  ])('%s', (_, statement, rule) => {
    /** Adds the statement, and returns its line. */
    const breakPage = (project) => {
      const file = path.join(project, 'src/page.js');
      const source = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, `${source}\n${statement}\n`);
      return source.split('\n').length + 1;
    };
    const expectDiagnostics = (checked, line) =>
      expect(checked.result.document.diagnostics).toMatchObject([
        {
          code: 'PMS_COVERAGE_GAP',
          rule,
          source: { file: 'src/page.js', line },
        },
      ]);
    const invalid = ['constraint-violation', 'revision-invalid'];

    test('in a new process', async () => {
      const { project, runtime } = await published();
      const line = breakPage(project);
      const before = hashTree(project);
      const { status, envelope } = await publish(project, runtime);
      expect(status).toBe(21);
      expect(failureOf(envelope)).toEqual(invalid);
      expect(envelope.references).toEqual([
        expect.objectContaining({ operation: 'check' }),
      ]);
      const checked = await agent(project, runtime, ['check', ...STANDALONE]);
      expectDiagnostics(checked.envelope, line);
      expect(hashTree(project)).toEqual(before);
    });

    test('in an open session, and an unusable output is refused after it', async () => {
      const host = await openHost({ bridge: false });
      const { project, session } = host;
      const page = read(project, 'src/page.js');
      const binding = await compiler.createAgentBinding({
        session,
        owner: { kind: 'standalone', host: null },
      });
      const capability = binding.mintCapability({
        grants: ['consult', 'publish'],
      });
      const ask = async (operation) => {
        const { revision: rev } = await session.current();
        return binding.dispatch(
          { protocolVersion: 1, operation, input: { rev } },
          { capability },
        );
      };
      const change = async () =>
        session.applyChanges({
          baseRevision: (await session.current()).revision,
          mode: 'verified-explicit',
          changed: ['src/page.js'],
          added: [],
          removed: [],
          renamed: [],
        });
      expect((await ask('publish')).outcome).toBe('success');
      const { generation } = await session.current();

      const line = breakPage(project);
      await change();
      const output = path.join(project, 'generated');
      fs.rmSync(output, { recursive: true });
      fs.writeFileSync(output, 'x');
      const before = hashTree(project);
      const refused = await ask('publish');
      expectDeclared(refused);
      expect(failureOf(refused)).toEqual(invalid);
      expect(refused.references).toEqual([
        expect.objectContaining({ operation: 'check' }),
      ]);
      expectDiagnostics(await ask('check'), line);
      expect(hashTree(project)).toEqual(before);

      // The valid page meets the refusal of the output.
      fs.writeFileSync(
        path.join(project, 'src/page.js'),
        page.replace("'spacing.sm'", "'spacing.md'"),
      );
      await change();
      const failed = await ask('publish');
      expect(failureOf(failed)).toEqual([
        'internal-error',
        'publication-failed',
      ]);
      expect((await session.current()).generation).toEqual(generation);
    });
  });

  test('a session without the grant, and check with it', async () => {
    const { project, runtime } = open();
    const before = hashTree(project);
    const denied = await publish(project, runtime, []);
    expect(denied.status).toBe(23);
    expect(failureOf(denied.envelope)).toEqual([
      'denied-access',
      'missing-grant',
    ]);
    expect(denied.envelope.failure.capability).toBe('grant:publish');
    const other = await publish(project, runtime, [
      '--grant',
      'materialize-audit',
    ]);
    expect(failureOf(other.envelope)).toEqual([
      'denied-access',
      'missing-grant',
    ]);
    const checked = await agent(project, runtime, [
      'check',
      ...STANDALONE,
      ...GRANT,
    ]);
    expect(checked.status).toBe(0);
    expect(hashTree(project)).toEqual(before);
  });

  test('a request that is stale, foreign, malformed or cancelled', async () => {
    const { project, runtime } = await published();
    // A second owner, of another output.
    const other = 'pandamstyle.other.config.js';
    fs.writeFileSync(
      path.join(project, other),
      read(project, CONFIG).replace("'./generated'", "'./other'"),
    );
    const before = hashTree(project);
    const tooling = await startDriver(project, runtime);
    const grants = [...GRANTS, 'manage-session'];
    const dispatch = (operation, input, options = {}) =>
      tooling.send('dispatch', {
        grants,
        request: { protocolVersion: 1, operation, input },
        ...options,
      });
    expect(failureOf(await dispatch('publish', {}))).toEqual([
      'owner-required',
      'owner-absent',
    ]);
    const { revision: rev } = (await dispatch('session.open', OPEN)).identities;
    for (const [input, failure] of [
      [
        { rev: { ...rev, revisionId: 2 } },
        ['stale-revision', 'revision-mismatch'],
      ],
      [
        { rev: { ...rev, sessionId: 'other' } },
        ['invalid-input', 'foreign-identity'],
      ],
      [{}, ['invalid-input', 'schema-required']],
      [
        { rev, candidateDigest: '0'.repeat(64) },
        ['invalid-input', 'schema-additional-properties'],
      ],
    ]) {
      const refused = await dispatch('publish', input);
      expectDeclared(refused);
      expect(failureOf(refused)).toEqual(failure);
    }
    expect(
      failureOf(await dispatch('publish', { rev }, { aborted: true })),
    ).toEqual(['cancelled', 'before-start']);
    // The next owner retires the revision of the first one.
    expect(
      (await dispatch('session.open', { ...OPEN, config: other })).outcome,
    ).toBe('success');
    expect(failureOf(await dispatch('publish', { rev }))).toEqual([
      'stale-revision',
      'session-changed',
    ]);
    await tooling.dispose();
    expect(hashTree(project)).toEqual(before);
  });

  test('a request that is cancelled while it waits for the session', async () => {
    const host = await openHost({ bridge: false });
    const before = hashTree(host.project);
    const binding = await compiler.createAgentBinding({
      session: host.session,
      owner: { kind: 'standalone', host: null },
    });
    const capability = binding.mintCapability({ grants: ['publish'] });
    const { revision: rev } = await host.session.current();
    const request = {
      protocolVersion: 1,
      operation: 'publish',
      input: { rev },
    };
    const controller = new AbortController();
    const waiting = binding.dispatch(request, {
      capability,
      signal: controller.signal,
    });
    controller.abort();
    expect(failureOf(await waiting)).toEqual(['cancelled', 'before-start']);
    expect(hashTree(host.project)).toEqual(before);
    expect((await binding.dispatch(request, { capability })).outcome).toBe(
      'success',
    );
  });

  test('an output that another owner holds', async () => {
    const { project, runtime } = await published();
    edit(project, 'src/page.js', "'spacing.sm'", "'spacing.md'");
    const before = hashTree(project);
    const holder = await startDriver(project, runtime, { open: CONFIG });
    expect(holder.opened.outcome).toBe('success');
    const refused = await publish(project, runtime);
    expect(refused.status).toBe(23);
    expect(failureOf(refused.envelope)).toEqual([
      'denied-access',
      'output-owned',
    ]);
    expect(hashTree(project)).toEqual(before);
    await holder.dispose();
    const next = await publish(project, runtime);
    expect(next.envelope.result.generationId).toBe(2);
  });

  test('concurrent calls publish one after the other or are refused, and never mix', async () => {
    const { project, runtime } = open();
    const calls = await Promise.all(
      Array.from({ length: 4 }, () => publish(project, runtime)),
    );
    const outcomes = calls.map(({ envelope }) => envelope);
    const succeeded = outcomes.filter(({ outcome }) => outcome === 'success');
    expect(succeeded.length).toBeGreaterThan(0);
    for (const envelope of outcomes)
      if (envelope.outcome !== 'success')
        expect(failureOf(envelope)).toEqual(['denied-access', 'output-owned']);
    const { artifactDigest } = succeeded[0].result;
    for (const { result } of succeeded)
      expect(result).toMatchObject({ generationId: 1, artifactDigest });
    const generation = hashTree(path.join(project, 'generated'));
    reset(project);
    expect((await build(project, runtime)).status).toBe(0);
    expect(hashTree(path.join(project, 'generated'))).toEqual(generation);
    expect(stateOf(project).value.artifactDigest).toBe(artifactDigest);
  });

  test.each([
    'mid-stage',
    'before-manifest',
    'after-swap',
    'before-commit-marker',
  ])('a failure of the write at %s', async (point) => {
    const { project, runtime } = await published();
    edit(project, 'src/page.js', "'spacing.sm'", "'spacing.md'");
    const config = read(project, CONFIG);
    edit(
      project,
      CONFIG,
      "  outDir: './generated',\n",
      `  outDir: './generated',
  publishFailAt: (point) => {
    if (point !== '${point}') return;
    throw Object.assign(new Error('synthetic-private-text'), { code: 'ENOSPC' });
  },\n`,
    );
    const before = hashTree(project);
    const { status, envelope } = await publish(project, runtime);
    expect(status).toBe(26);
    expect(failureOf(envelope)).toEqual([
      'internal-error',
      'publication-failed',
    ]);
    expect(envelope.diagnostics[0].context).toEqual({
      reason: 'publication-failed',
      outputReason: null,
      filesystemCode: 'ENOSPC',
    });
    expect(JSON.stringify(envelope)).not.toContain('synthetic-private-text');
    expect(hashTree(project)).toEqual(before);
    // The next call, once the cause is gone, publishes.
    fs.writeFileSync(path.join(project, CONFIG), config);
    expect((await publish(project, runtime)).envelope.result).toMatchObject({
      generationId: 2,
    });
  });

  test.each([
    [
      'a system error of the publisher',
      (project) => {
        edit(project, 'src/page.js', "'spacing.sm'", "'spacing.md'");
        edit(
          project,
          CONFIG,
          "  outDir: './generated',\n",
          `  outDir: './generated',
  publishFailAt: (point) => {
    if (point === 'before-manifest')
      require('fs').readFileSync('/synthetic-private-text/file');
  },\n`,
        );
      },
      { outputReason: 'filesystem', filesystemCode: 'ENOENT' },
    ],
    [
      'an output path that is a file',
      (project) => {
        fs.rmSync(path.join(project, 'generated'), { recursive: true });
        fs.writeFileSync(path.join(project, 'generated'), 'x');
      },
      { outputReason: 'not-a-directory', filesystemCode: null },
    ],
  ])(
    '%s is a failed publication, not an invalid project',
    async (_, prepare, context) => {
      const { project, runtime } = await published();
      prepare(project);
      const before = hashTree(project);
      const { status, envelope } = await publish(project, runtime);
      expect(status).toBe(26);
      expect(failureOf(envelope)).toEqual([
        'internal-error',
        'publication-failed',
      ]);
      expect(envelope.failure.stage).toBe('execution');
      expect(envelope.diagnostics).toHaveLength(1);
      expect(envelope.diagnostics[0].context).toEqual({
        reason: 'publication-failed',
        ...context,
      });
      expect(JSON.stringify(envelope.diagnostics)).not.toContain('synthetic');
      expect(JSON.stringify(envelope.diagnostics)).not.toContain(project);
      expect(hashTree(project)).toEqual(before);
    },
  );

  test.each([
    [
      'a damaged journal',
      (project) =>
        fs.writeFileSync(
          path.join(project, '.generated.pms-state.pending.json'),
          '{',
        ),
      { reason: 'invalid-journal' },
    ],
    [
      'an output below a file',
      (project) =>
        edit(project, CONFIG, "'./generated'", "'./package.json/out'"),
      { reason: 'filesystem', filesystemCode: 'ENOTDIR' },
    ],
  ])(
    '%s refuses the session, for publish as for check',
    async (_, prepare, context) => {
      const { project, runtime } = await published();
      prepare(project);
      const before = hashTree(project);
      const answers = [
        await publish(project, runtime),
        await agent(project, runtime, ['check', ...STANDALONE]),
      ];
      for (const { status, envelope } of answers) {
        expect(status).toBe(21);
        expect(envelope.operation).toBe('session.open');
        expect(failureOf(envelope)).toEqual([
          'constraint-violation',
          'validation-errors',
        ]);
        expect(envelope.failure.stage).toBe('bootstrap');
        expect(envelope.diagnostics.map((entry) => entry.code)).toEqual([
          'PMS_INVALID_OUTPUT',
        ]);
        expect(envelope.diagnostics[0].context).toEqual(context);
        expect(JSON.stringify(envelope.diagnostics)).not.toContain(project);
      }
      expect(hashTree(project)).toEqual(before);
    },
  );

  test('a session whose initialize() failed gives publish the refusal of check', async () => {
    const fixture = openProject('valid');
    fs.writeFileSync(
      path.join(fixture.project, '.out.pms-state.pending.json'),
      '{',
    );
    const session = fixture.openPublicSession({ outDir: 'out' });
    onCleanup(() => session.close());
    const binding = await compiler.createAgentBinding({
      session,
      initialize: true,
      owner: { kind: 'standalone', host: null },
    });
    const capability = binding.mintCapability({
      grants: ['consult', 'publish'],
    });
    const rev = {
      projectId: session.projectId,
      sessionId: session.sessionId,
      revisionId: 1,
    };
    const ask = async (operation) => {
      const envelope = await binding.dispatch(
        { protocolVersion: 1, operation, input: { rev } },
        { capability },
      );
      expect(envelope.operation).toBe(operation);
      return { ...envelope, operation: null, limits: null };
    };
    const checked = await ask('check');
    expect(checked.failure.stage).toBe('bootstrap');
    expect(checked.diagnostics[0].context).toEqual({
      reason: 'invalid-journal',
    });
    for (let call = 0; call < 2; call += 1)
      expect(await ask('publish')).toEqual(checked);
    // The hook below the binding keeps the same cause.
    await expect(
      session[compiler.AGENT_SESSION_HOOKS].publish(rev),
    ).rejects.toMatchObject({
      diagnostics: [{ code: 'PMS_INVALID_OUTPUT' }],
    });
  });
});

describe('P5: the host of a session publishes it', () => {
  test('an attached owner refuses publish with a code, for every client', async () => {
    const host = await openHost({
      bridgeOptions: { grants: ['consult', 'materialize-audit'] },
    });
    const rev = (await host.session.current()).revision;
    await host.session.validate(rev);
    await host.session.compile(rev);
    const { generation } = await host.session.current();
    edit(host.project, 'src/page.js', "'spacing.sm'", "'spacing.md'");
    const before = hashTree(host.project);
    const refusal = ['unsupported-capability', 'host-session'];

    const { workspace, attach, dispatch } = openWorkspace(host);
    expect((await attach()).result.granted).not.toContain('publish');
    const wide = workspace.mintCapability({ grants: ['consult', 'publish'] });
    for (const options of [{}, { capability: wide }]) {
      const refused = await dispatch('publish', { rev }, {}, options);
      expectDeclared(refused);
      expect(failureOf(refused)).toEqual(refusal);
      expect(refused.failure.capability).toBe('binding:standalone');
    }
    const described = await dispatch('protocol.operations', {
      names: ['publish'],
    });
    expect(described.result.page.records[0].availability).toBe('unsupported');

    const attached = await agent(host.project, host.runtimeDir, [
      'publish',
      '--rev',
      'session',
    ]);
    expect(attached.status).toBe(22);
    expect(failureOf(attached.envelope)).toEqual(refusal);
    // No option asks an attached owner for the grant, and no standalone
    // session starts beside it.
    const asked = await agent(host.project, host.runtimeDir, [
      'publish',
      ...GRANT,
    ]);
    expect(asked.envelope.outcome).toBe('invalid-input');
    const beside = await publish(host.project, host.runtimeDir);
    expect(failureOf(beside.envelope)).toEqual([
      'denied-access',
      'owner-present',
    ]);
    expect(hashTree(host.project)).toEqual(before);
    expect((await host.session.current()).generation).toEqual(generation);
  });

  test('a bridge cannot give the grant', async () => {
    const host = await openHost({ bridge: false });
    const start = () =>
      compiler.startOwnerBridge({
        session: host.session,
        host: 'test',
        runtimeDir: host.runtimeDir,
        grants: ['consult', 'publish'],
      });
    await expect(async () => start()).rejects.toThrow(
      /publish, load-config and manage-session belong/,
    );
  });
});

describe('MCP', () => {
  async function connect(project, runtime, args) {
    const client = new Client({ name: 'test', version: '1' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [SERVER, '--project', project, ...STANDALONE, ...args],
      env: environment(runtime),
      cwd: project,
      stderr: 'ignore',
    });
    onCleanup(() => client.close());
    await client.connect(transport);
    return {
      names: (await client.listTools()).tools.map(({ name }) => name),
      call: async () =>
        JSON.parse(
          (await client.callTool({ name: 'publish', arguments: {} })).content[0]
            .text,
        ),
    };
  }

  test('a standalone server publishes with --grant publish, and only then', async () => {
    const { project, runtime } = open();
    const before = hashTree(project);
    const reader = await connect(project, runtime, []);
    expect(reader.names).not.toContain('publish');
    expect((await reader.call()).outcome).toBe('denied-access');
    expect(hashTree(project)).toEqual(before);

    const writer = await connect(project, runtime, GRANT);
    expect(writer.names).toContain('publish');
    const envelope = await writer.call();
    expect(envelope.outcome).toBe('success');
    const generation = hashTree(path.join(project, 'generated'));
    expect(envelope.result.artifactDigest).toBe(
      stateOf(project).value.artifactDigest,
    );
    reset(project);
    expect((await build(project, runtime)).status).toBe(0);
    expect(hashTree(path.join(project, 'generated'))).toEqual(generation);
  });
});
