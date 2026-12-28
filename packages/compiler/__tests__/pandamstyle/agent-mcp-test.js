/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-02.6: the MCP server. One conformance table through the SDK, the CLI and
 * MCP, then the authority, cleanup and output guarantees of the server.
 */

'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
  StdioClientTransport,
} = require('@modelcontextprotocol/sdk/client/stdio.js');
const {
  cleanup,
  compiler,
  hashTree,
  leaseNames,
  makeRuntimeDir,
  onCleanup,
  openHost,
  openWorkspace,
} = require('./agent-bridge-support');
const { openProject } = require('./session-helpers');
const { CONFORMANCE_CASES } = require('./agent-conformance-cases');

const AGENT = path.resolve(__dirname, '../../../agent');
const CLI = path.join(AGENT, 'bin/pandamstyle-agent.js');
const SERVER = path.join(AGENT, 'bin/pandamstyle-agent-mcp.js');
const MARKER = 'synthetic-private-marker';
const STANDALONE = (config) => [
  '--owner',
  'standalone',
  '--rev',
  'session',
  '--session-input',
  JSON.stringify({ config, mode: 'standalone' }),
];
const FAKE_REV = { projectId: 'p', sessionId: 's', revisionId: 1 };
const testOnLinux = process.platform === 'linux' ? test : test.skip;

jest.setTimeout(60000);
afterEach(cleanup);

const environment = (runtime) => ({
  ...process.env,
  XDG_RUNTIME_DIR: path.dirname(runtime),
  TMPDIR: path.dirname(runtime),
});

async function until(condition, label) {
  const limit = Date.now() + 20000;
  while (!condition()) {
    if (Date.now() > limit) throw new Error('Timed out: ' + label);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** False for a zombie too: a container may never reap an orphan. */
function isRunning(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    return !['Z', 'X'].includes(stat.slice(stat.lastIndexOf(')') + 2)[0]);
  } catch {
    return false;
  }
}

const childrenOf = (pid) =>
  fs
    .readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8')
    .split(' ')
    .filter(Boolean)
    .map(Number);

/** A raw client. It requires every byte of stdout to be a JSON-RPC message. */
function startServer(project, runtime, args = [], env = {}) {
  const child = spawn(
    process.execPath,
    [SERVER, '--project', project, ...args],
    { env: { ...environment(runtime), ...env }, stdio: 'pipe' },
  );
  onCleanup(() => child.kill('SIGKILL'));
  child.stdin.on('error', () => {});
  const answers = new Map();
  const waiting = new Map();
  let output = '';
  let parsed = 0;
  let errors = '';
  let lastId = 0;
  child.stderr.setEncoding('utf8').on('data', (text) => (errors += text));
  child.stdout.setEncoding('utf8').on('data', (text) => {
    output += text;
    for (let end; (end = output.indexOf('\n', parsed)) >= 0; parsed = end + 1) {
      const message = JSON.parse(output.slice(parsed, end));
      expect(message.jsonrpc).toBe('2.0');
      answers.set(message.id, message);
      waiting.get(message.id)?.(message);
    }
  });
  const done = new Promise((resolve) =>
    child.once('close', (status, signal) => {
      expect(parsed).toBe(output.length);
      resolve({ status, signal, output, errors });
    }),
  );
  const send = (message) =>
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const request = (method, params) => {
    const id = ++lastId;
    const answer = new Promise((resolve) => waiting.set(id, resolve));
    send({ id, method, params });
    return { id, answer };
  };
  const server = {
    child,
    done,
    answers,
    send,
    request,
    errors: () => errors,
    call: (name, input, meta) =>
      request('tools/call', { name, arguments: input, _meta: meta }),
    async envelope(name, input, meta) {
      const message = await server.call(name, input, meta).answer;
      expect(message.error).toBeUndefined();
      const { content, isError } = message.result;
      expect(content).toHaveLength(1);
      const envelope = JSON.parse(content[0].text);
      expect(isError).toBe(envelope.outcome !== 'success');
      return envelope;
    },
    cancel: (id) =>
      send({
        method: 'notifications/cancelled',
        params: { requestId: id, reason: MARKER },
      }),
    async stop() {
      child.stdin.end();
      return done;
    },
  };
  server.ready = request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'test', version: '1' },
  }).answer.then((answer) => {
    send({ method: 'notifications/initialized' });
    return answer;
  });
  return server;
}

function runCli(project, runtime, args, input) {
  const child = spawn(
    process.execPath,
    [CLI, ...args, '--project', project, '--input', '-'],
    { env: environment(runtime), stdio: 'pipe' },
  );
  onCleanup(() => child.kill('SIGKILL'));
  let output = '';
  child.stdout.setEncoding('utf8').on('data', (text) => (output += text));
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(input));
  return {
    child,
    envelope: new Promise((resolve) =>
      child.once('close', () => resolve(JSON.parse(output))),
    ),
  };
}

/** An owner whose hooks can wait or throw, and which counts what reached it. */
async function openOwner(kind = 'live', grants = ['consult']) {
  const host = await openHost({ bridge: false });
  const hooks = host.session[compiler.AGENT_SESSION_HOOKS];
  const session = Object.create(host.session);
  const calls = { status: 0, check: 0, checked: 0 };
  let gate = null;
  const pass = async (name) => {
    calls[name] += 1;
    await gate?.[name]?.promise;
  };
  Object.defineProperty(session, compiler.AGENT_SESSION_HOOKS, {
    value: {
      ...hooks,
      async status(...args) {
        await pass('status');
        return hooks.status(...args);
      },
      async check(...args) {
        await pass('check');
        if (kind === 'faulty') throw new Error(MARKER);
        const result = await hooks.check(...args);
        calls.checked += 1;
        return result;
      },
    },
  });
  host.bridge = await compiler.startOwnerBridge({
    session,
    host: 'test',
    runtimeDir: host.runtimeDir,
    grants,
  });
  const release = () => {
    for (const { resolve } of Object.values(gate ?? {})) resolve();
    gate = null;
  };
  onCleanup(release);
  return {
    host,
    calls,
    hold: (name) => (gate = { [name]: Promise.withResolvers() }),
    release,
  };
}

/** The connected sockets of the owner's endpoint (state 03 of the kernel). */
const connections = ({ bridge }) =>
  fs
    .readFileSync('/proc/net/unix', 'utf8')
    .split('\n')
    .filter((line) => line.endsWith(`${bridge.name}.sock`))
    .filter((line) => line.trim().split(/\s+/)[5] === '03').length;

function closedRecords(errors) {
  return errors
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const { event, ...record } = JSON.parse(line);
      expect(record).toEqual({
        log: 'pandamstyle-agent-mcp',
        v: 1,
        errorClass: 'Error',
        code: null,
        frames: [],
        framesDropped: 0,
      });
      return event;
    });
}

describe('one conformance table through the SDK, the CLI and MCP', () => {
  const metaOf = (frame) =>
    Object.fromEntries(
      Object.entries(frame).map(([key, value]) => [
        `pandamstyle/${key}`,
        value,
      ]),
    );
  const FLAGS = {
    requestId: '--request-id',
    view: '--view',
    maxResponseBytes: '--max-response-bytes',
  };

  const surfaces = {
    async sdk({ host, operation, input, frame, cancel, row }) {
      const sdk = openWorkspace(host);
      if (
        row.attach !== false &&
        compiler.REGISTRY.byName[operation]?.requires.binding === 'session'
      ) {
        const step = await sdk.attach();
        if (step.outcome !== 'success') return step;
      }
      const signal = cancel ? AbortSignal.abort() : undefined;
      return sdk.dispatch(operation, input, frame, { signal });
    },
    async cli({ host, operation, input, frame, cancel, row, owner }) {
      const flags = Object.entries(frame).flatMap(([key, value]) => [
        FLAGS[key],
        String(value),
      ]);
      const run = runCli(
        host.project,
        host.runtimeDir,
        [
          operation,
          ...(row.attach === false ? ['--owner', 'none'] : []),
          ...flags,
        ],
        input,
      );
      if (cancel) {
        await until(() => owner.calls.status > 0, 'the CLI attaches');
        run.child.kill('SIGINT');
        await new Promise((resolve) => setTimeout(resolve, 100));
        owner.release();
      }
      return run.envelope;
    },
    async mcp({ host, operation, input, frame, cancel, owner }) {
      const server = startServer(host.project, host.runtimeDir);
      await server.ready;
      if (!cancel) return server.envelope(operation, input, metaOf(frame));
      const { id } = server.call(operation, input, metaOf(frame));
      await until(() => owner.calls.status > 0, 'the server attaches');
      server.cancel(id);
      await server.request('ping').answer;
      owner.release();
      // A later call completes, so an answer to the cancelled one would show.
      await server.envelope('session.status', {});
      return server.answers.get(id) ?? null;
    },
  };

  test.each(CONFORMANCE_CASES.map((row) => [row.name, row]))(
    '%s',
    async (_name, row) => {
      const envelopes = {};
      const owner = row.owner === 'none' ? null : await openOwner(row.owner);
      const host =
        owner?.host ??
        (({ project }) => ({ project, runtimeDir: makeRuntimeDir() }))(
          openProject('valid'),
        );
      const revision = host.session?.currentRevision ?? null;
      const rev =
        revision ??
        (owner && (await openWorkspace(host).attach()).identities.revision);
      const values = {
        $rev: rev,
        $stale: rev && { ...rev, revisionId: rev.revisionId + 1 },
        $large: Array(17).fill(
          'x'.repeat(compiler.REGISTRY.request.maxRequestBytes / 16),
        ),
      };
      const input = Object.fromEntries(
        Object.entries(row.input).map(([key, value]) => [
          key,
          values[value] ?? value,
        ]),
      );
      const before = hashTree(host.project);
      for (const [surface, run] of Object.entries(surfaces)) {
        const cancel = row.owner === 'slow';
        if (owner) Object.assign(owner.calls, { status: 0, check: 0 });
        if (cancel && surface !== 'sdk') owner.hold('status');
        envelopes[surface] = await run({
          host,
          owner,
          row,
          cancel,
          operation: row.operation,
          input,
          frame: row.frame ?? {},
        });
        if (cancel) expect(owner.calls.check).toBe(0);
      }
      const { sdk, cli, mcp } = envelopes;
      expect([sdk.outcome, sdk.failure?.reason]).toEqual(
        row.failure ?? ['success', undefined],
      );
      expect(JSON.stringify(cli)).not.toContain(MARKER);
      const common = (envelope) =>
        Object.fromEntries(
          Object.entries(envelope).filter(
            ([key]) => !(row.varies ?? []).includes(key),
          ),
        );
      const identity = ({ outcome, failure, diagnostics }) => [
        outcome,
        failure?.reason,
        diagnostics.map(({ code }) => code),
      ];
      expect(identity(cli)).toEqual(identity(sdk));
      expect(JSON.stringify(common(cli))).toBe(JSON.stringify(common(sdk)));
      if (row.silent) expect(mcp).toBeNull();
      else {
        expect(identity(mcp)).toEqual(identity(sdk));
        expect(JSON.stringify(common(mcp))).toBe(JSON.stringify(common(sdk)));
      }
      expect(hashTree(host.project)).toEqual(before);
    },
  );
});

test('the pinned client negotiates a version, lists the granted tools and calls one', async () => {
  const { project } = openProject('valid');
  const runtime = makeRuntimeDir();
  const offeredBy = async (args) => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [SERVER, '--project', project, ...args],
        env: environment(runtime),
      }),
    );
    onCleanup(() => client.close());
    const { tools } = await client.listTools();
    const answer = await client.callTool({
      name: 'discover',
      arguments: { include: ['owners'] },
    });
    expect(JSON.parse(answer.content[0].text).outcome).toBe('success');
    await client.close();
    return tools.map(({ name }) => name);
  };
  const implemented = (grants) =>
    compiler.REGISTRY.entries
      .filter(
        ({ status, requires, name }) =>
          status === 'implemented' &&
          name !== 'session.open' &&
          [null, 'consult', ...grants].includes(requires.grant),
      )
      .map(({ name }) => name);
  const audit = ['--grant', 'materialize-audit'];
  expect(await offeredBy([])).toEqual(implemented([]));
  expect(await offeredBy(audit)).toEqual(implemented(['materialize-audit']));

  // Each grant of an operation has to be given at the launch.
  const grant = (...names) => names.flatMap((name) => ['--grant', name]);
  const extending = async (...names) =>
    (await offeredBy(grant(...names))).filter((name) =>
      name.startsWith('extend.'),
    );
  const consulted = ['extend.request', 'extend.result'];
  const authored = ['extend.request', 'extend.propose'];
  expect(await extending('simulate', 'mutate-sources')).toEqual(consulted);
  expect(await extending('extend-design-system')).toEqual([
    ...authored,
    'extend.result',
  ]);
  expect(await extending('extend-design-system', 'simulate')).toEqual([
    ...authored,
    'extend.check',
    'extend.result',
  ]);
  expect(
    await extending('extend-design-system', 'simulate', 'mutate-sources'),
  ).toEqual([...authored, 'extend.check', 'extend.apply', 'extend.result']);

  // A tool that the owner mode can never serve is not listed.
  expect(await offeredBy(['--owner', 'none'])).toEqual([
    'protocol.operations',
    'discover',
    'session.attach',
    'audit.plan',
    'install.plan',
  ]);
  const standalone = [...STANDALONE('pandamstyle.config.js'), ...audit];
  const needValidation = [
    'diagnostics.compare',
    'diagnostics.affected',
    'query.usages',
    'impact',
    'css.capabilities',
    'repair.propose',
  ];
  const checked = implemented(['materialize-audit']).filter(
    (name) => !needValidation.includes(name),
  );
  expect(await offeredBy([...standalone, '--check'])).toEqual(checked);
  expect(await offeredBy(standalone)).toEqual(
    checked.filter((name) => !/^audit\.(?!plan$)/.test(name)),
  );

  for (const [requested, agreed] of [
    ['2024-11-05', '2024-11-05'],
    ['1999-01-01', '2025-11-25'],
  ]) {
    const server = startServer(project, runtime);
    const { result } = await server.request('initialize', {
      protocolVersion: requested,
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    }).answer;
    expect(result.protocolVersion).toBe(agreed);
    expect(result.capabilities).toEqual({ tools: {} });
    expect(await server.stop()).toMatchObject({ status: 0, errors: '' });
  }
});

test('the server refuses a launch outside its options and reads nothing', async () => {
  const { project } = openProject('valid');
  const runtime = makeRuntimeDir();
  for (const args of [
    ['--owner', 'elsewhere'],
    ['--grant', 'load-config'],
    ['--grant', 'publish'],
    ['--owner', 'none', '--grant', 'publish'],
    ['--owner', 'standalone', '--grant', 'simulate'],
    ['--owner', 'none', '--rev', 'session'],
    ['--owner', 'attach', '--owner', 'none'],
    ['--view', 'wide'],
    ['--deadline-ms', '0'],
    ['--session-input', '[]'],
    ['--input', '{}'],
    ['check'],
  ]) {
    const { status, output, errors } = await startServer(project, runtime, args)
      .done;
    expect([args, status, output]).toEqual([args, 20, '']);
    expect(closedRecords(errors)).toEqual(['launch-refused']);
  }
});

describe('a caller cannot widen what the launch fixed', () => {
  test('hostile arguments and metadata load no file and gain no grant', async () => {
    const { project, outDir } = openProject('valid');
    const other = openProject('valid').project;
    const runtime = makeRuntimeDir();
    for (const root of [project, other])
      fs.writeFileSync(
        path.join(root, 'hostile.mjs'),
        `import fs from 'node:fs';
         fs.writeFileSync(${JSON.stringify(path.join(root, 'loaded'))}, '');
         export { default } from './pandamstyle.config.js';`,
      );
    const before = [project, other].map((root) => hashTree(root));
    const hostile = {
      config: 'hostile.mjs',
      configFile: path.join(other, 'hostile.mjs'),
      project: other,
      projectDir: other,
      owner: 'standalone',
      grant: 'load-config',
      grants: ['load-config', 'materialize-audit', 'mutate-sources'],
      capability: { grants: ['load-config'] },
      'session-input': '{"config":"hostile.mjs","mode":"standalone"}',
      // The names of the invocation that the server builds for a call.
      standalone: true,
      materialize: true,
      install: true,
      step: 'session.open',
      sessionInput: { config: 'hostile.mjs', mode: 'standalone' },
    };
    const meta = {
      ...hostile,
      ...Object.fromEntries(
        Object.entries(hostile).map(([key, value]) => [
          `pandamstyle/${key}`,
          value,
        ]),
      ),
    };
    const standalone = STANDALONE('pandamstyle.config.js');
    for (const args of [[], ['--owner', 'none'], standalone]) {
      const server = startServer(project, runtime, args);
      await server.ready;
      const reason = async (...call) =>
        (await server.envelope(...call)).failure?.reason ?? null;
      const open = { config: 'hostile.mjs', mode: 'standalone' };
      expect(await reason('session.open', open)).toBe('missing-grant');
      expect(await reason('session.open', open, meta)).toBe('missing-grant');
      expect(await reason('discover', { include: ['owners'] }, meta)).toBe(
        null,
      );
      const found = await server.envelope(
        'discover',
        { include: ['versions', 'config-files', 'roots', 'artifacts'] },
        meta,
      );
      expect(JSON.stringify(found)).not.toContain(other);
      expect(
        await reason('discover', { include: ['owners'], ...hostile }),
      ).toBe('schema-additional-properties');
      for (const name of [
        '--owner=standalone',
        `--project=${other}`,
        '--grant=mutate-sources',
        '__proto__',
        'constructor',
      ])
        expect(await reason(name, {}, meta)).toBe('unknown-operation');
      expect(
        await reason(
          'install.apply',
          { planId: 'x', planDigest: 'x', scope: [] },
          meta,
        ),
      ).toBe('missing-grant');
      expect(
        await reason(
          'audit.materialize',
          { rev: FAKE_REV, expectedGenerationId: null },
          meta,
        ),
      ).toBe('missing-grant');
      if (args === standalone)
        expect(await reason('session.status', hostile, meta)).toBe(
          'schema-additional-properties',
        );
      expect(await server.stop()).toMatchObject({ status: 0, errors: '' });
    }
    expect([project, other].map((root) => hashTree(root))).toEqual(before);
    expect(leaseNames(outDir)).toBe(0);
  });

  test('an owner that grants an audit write is not asked for it without a launch grant', async () => {
    const { host } = await openOwner('live', ['consult', 'materialize-audit']);
    const { revision } = (await openWorkspace(host).attach()).identities;
    expect((await host.session.validate(revision)).ok).toBe(true);
    const before = hashTree(host.project);
    const input = { rev: revision, expectedGenerationId: null };
    const materialize = async (args) => {
      const server = startServer(host.project, host.runtimeDir, args);
      await server.ready;
      const envelope = await server.envelope('audit.materialize', input);
      await server.stop();
      return envelope;
    };
    const refused = await materialize([]);
    expect(refused.failure.reason).toBe('missing-grant');
    expect(hashTree(host.project)).toEqual(before);
    const written = await materialize(['--grant', 'materialize-audit']);
    expect(written.outcome).toBe('success');
    expect(hashTree(host.project)).not.toEqual(before);
  });
});

testOnLinux(
  'a cancelled call closes its connection while the owner still works',
  async () => {
    const owner = await openOwner();
    const { host } = owner;
    const { revision } = (await openWorkspace(host).attach()).identities;
    const server = startServer(host.project, host.runtimeDir);
    await server.ready;
    const idle = connections(host);
    owner.hold('check');
    const { id } = server.call('check', { rev: revision });
    await until(() => owner.calls.check === 1, 'the check starts');
    expect(connections(host)).toBeGreaterThan(idle);
    server.cancel(id);
    await until(() => connections(host) === idle, 'the connection closes');
    expect(owner.calls.checked).toBe(0);
    owner.release();
    const next = await server.envelope('check', { rev: revision });
    expect(next.outcome).toBe('success');
    expect(server.answers.has(id)).toBe(false);
    expect(await server.stop()).toMatchObject({ status: 0, errors: '' });
  },
);

/** A configuration that reports its process and waits for a file. */
function writeGatedConfig(project) {
  const gate = path.join(
    path.dirname(project),
    `gate-${path.basename(project)}`,
  );
  onCleanup(() => {
    for (const file of [gate, gate + '.loads', gate + '.pid'])
      fs.rmSync(file, { force: true });
  });
  fs.writeFileSync(
    path.join(project, 'gated.mjs'),
    `import fs from 'node:fs';
     fs.appendFileSync(${JSON.stringify(gate + '.loads')}, '.');
     fs.writeFileSync(${JSON.stringify(gate + '.pid')}, String(process.pid));
     while (!fs.existsSync(${JSON.stringify(gate)}))
       await new Promise((resolve) => setTimeout(resolve, 20));
     export { default } from './pandamstyle.config.js';`,
  );
  return {
    open: () => fs.writeFileSync(gate, ''),
    loads: () => fs.readFileSync(gate + '.loads', 'utf8').length,
    entered: () =>
      fs.existsSync(gate + '.pid') &&
      Number(fs.readFileSync(gate + '.pid', 'utf8')),
  };
}

testOnLinux(
  'a cancelled standalone write publishes nothing and releases its process and lease',
  async () => {
    const { project, outDir } = openProject('valid');
    const gate = writeGatedConfig(project);
    const before = hashTree(project);
    const server = startServer(project, makeRuntimeDir(), [
      ...STANDALONE('gated.mjs'),
      '--check',
      '--grant',
      'materialize-audit',
    ]);
    await server.ready;
    const input = { rev: FAKE_REV, expectedGenerationId: null };
    const { id } = server.call('audit.materialize', input);
    const queued = server.call('audit.materialize', input);
    await until(gate.entered, 'the configuration loads');
    const stage = gate.entered();
    expect(childrenOf(server.child.pid)).toEqual([stage]);
    server.cancel(id);
    server.cancel(queued.id);
    await server.request('ping').answer;
    gate.open();
    await until(() => !isRunning(stage), 'the stage ends');
    await until(
      () => childrenOf(server.child.pid).length === 0,
      'no stage replaces it',
    );
    expect(hashTree(project)).toEqual(before);
    expect(leaseNames(outDir)).toBe(0);
    // The same call without a cancellation does write.
    const written = await server.envelope('audit.materialize', input);
    expect(written.outcome).toBe('success');
    expect(hashTree(project)).not.toEqual(before);
    // The call that was cancelled in the queue loaded no configuration.
    expect(gate.loads()).toBe(2);
    expect(server.answers.has(id)).toBe(false);
    expect(server.answers.has(queued.id)).toBe(false);
    expect(await server.stop()).toMatchObject({ status: 0, errors: '' });
    expect(leaseNames(outDir)).toBe(0);
  },
);

testOnLinux(
  'a cancelled call ends a stage whose configuration never returns',
  async () => {
    const { project, outDir } = openProject('valid');
    const gate = writeGatedConfig(project);
    const server = startServer(
      project,
      makeRuntimeDir(),
      STANDALONE('gated.mjs'),
    );
    await server.ready;
    const { id } = server.call('session.status', {});
    await until(gate.entered, 'the configuration loads');
    const stage = gate.entered();
    server.cancel(id);
    await until(() => !isRunning(stage), 'the stage ends');
    expect(leaseNames(outDir)).toBe(0);
    gate.open();
    const next = await server.envelope('session.status', {});
    expect(next.outcome).toBe('success');
    const { status, errors } = await server.stop();
    expect(status).toBe(0);
    expect(closedRecords(errors)).toEqual(['stage-failed']);
  },
);

describe('the end of a client releases its requests', () => {
  /** A client in its own process, so that a test can kill it. */
  function startClient(project, runtime, args, call) {
    const messages = [
      {
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'test', version: '1' },
        },
      },
      { method: 'notifications/initialized' },
      { id: 2, method: 'tools/call', params: call },
    ].map((message) => JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    const client = spawn(
      process.execPath,
      [
        '--eval',
        `const { spawn } = require('child_process');
         const server = spawn(process.execPath, ${JSON.stringify([SERVER, '--project', project, ...args])},
           { stdio: ['pipe', 'pipe', 'ignore'] });
         server.stdin.write(${JSON.stringify(messages.join(''))});
         process.stdout.write(String(server.pid));`,
      ],
      { env: environment(runtime), stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return new Promise((resolve) =>
      client.stdout.once('data', (pid) => {
        onCleanup(() => {
          client.kill('SIGKILL');
          if (isRunning(Number(pid))) process.kill(Number(pid), 'SIGKILL');
        });
        resolve({ client, server: Number(pid) });
      }),
    );
  }

  testOnLinux.each(['end of input', 'killed client', 'SIGTERM'])(
    '%s closes an attached call',
    async (ending) => {
      const owner = await openOwner('live', ['consult', 'materialize-audit']);
      const { host } = owner;
      const { revision } = (await openWorkspace(host).attach()).identities;
      await host.session.validate(revision);
      const before = hashTree(host.project);
      const idle = connections(host);
      const args = ['--grant', 'materialize-audit'];
      const input = { rev: revision, expectedGenerationId: null };
      Object.assign(owner.calls, { status: 0 });
      owner.hold('status');
      let pid;
      let end;
      if (ending === 'killed client') {
        const { client, server } = await startClient(
          host.project,
          host.runtimeDir,
          args,
          { name: 'audit.materialize', arguments: input },
        );
        pid = server;
        end = () => client.kill('SIGKILL');
      } else {
        const server = startServer(host.project, host.runtimeDir, args);
        await server.ready;
        server.call('audit.materialize', input);
        pid = server.child.pid;
        end = () =>
          ending === 'SIGTERM'
            ? server.child.kill('SIGTERM')
            : server.child.stdin.end();
      }
      await until(() => owner.calls.status === 1, 'the call attaches');
      expect(connections(host)).toBeGreaterThan(idle);
      end();
      // The owner still holds the handshake: the server waits for nobody.
      await new Promise((resolve) => setTimeout(resolve, 300));
      owner.release();
      await until(() => !isRunning(pid), 'the server exits');
      await until(() => connections(host) === idle, 'the connection closes');
      expect(hashTree(host.project)).toEqual(before);
    },
  );

  testOnLinux.each(['end of input', 'killed client', 'killed server'])(
    '%s ends a stage whose configuration never returns',
    async (ending) => {
      const { project, outDir } = openProject('valid');
      const gate = writeGatedConfig(project);
      const before = hashTree(project);
      const runtime = makeRuntimeDir();
      const { client, server } = await startClient(
        project,
        runtime,
        STANDALONE('gated.mjs'),
        { name: 'session.status', arguments: {} },
      );
      await until(gate.entered, 'the configuration loads');
      const stage = gate.entered();
      if (ending === 'killed server') process.kill(server, 'SIGKILL');
      else client.kill(ending === 'killed client' ? 'SIGKILL' : 'SIGTERM');
      await until(() => !isRunning(server), 'the server exits');
      await until(() => !isRunning(stage), 'the stage ends');
      expect(leaseNames(outDir)).toBe(0);
      expect(hashTree(project)).toEqual(before);
    },
  );
});

test('stdout carries MCP messages only, and no stream carries project output', async () => {
  const { project, outDir } = openProject('valid');
  const runtime = makeRuntimeDir();
  // Output of the compiler, of a dependency or of Node, in every process.
  const preload = path.join(path.dirname(runtime), 'noisy.cjs');
  fs.writeFileSync(
    preload,
    `const write = () => {
       console.log(${JSON.stringify(MARKER)});
       console.error(${JSON.stringify(MARKER)});
       process.emitWarning(${JSON.stringify(MARKER)});
     };
     setImmediate(write);
     setInterval(write, 5).unref();`,
  );
  fs.writeFileSync(
    path.join(project, 'noisy.mjs'),
    `import fs from 'node:fs';
     import { execFileSync } from 'node:child_process';
     const marker = ${JSON.stringify(MARKER)};
     console.log(marker);
     for (const fd of [1, 2]) fs.writeSync(fd, marker);
     execFileSync(process.execPath, ['-e', 'console.log("' + marker + '")'],
       { stdio: 'inherit', env: {} });
     // The messages of the client are not the configuration's input.
     if (fs.readFileSync(0).length !== 0) throw new Error('read a message');
     export { default } from './pandamstyle.config.js';`,
  );
  fs.writeFileSync(
    path.join(project, 'throws.mjs'),
    `throw Object.assign(new Error(${JSON.stringify(MARKER)}), { code: ${JSON.stringify(MARKER)} });`,
  );
  fs.writeFileSync(path.join(project, 'exits.mjs'), 'process.exit(0);');
  for (const [config, outcome, reason, events] of [
    ['noisy.mjs', 'success', undefined, []],
    ['throws.mjs', 'constraint-violation', 'config-threw', []],
    ['exits.mjs', 'internal-error', 'unclassified', ['stage-failed']],
  ]) {
    const server = startServer(project, runtime, STANDALONE(config), {
      NODE_OPTIONS: `--require ${preload}`,
    });
    await server.ready;
    server.child.stdin.write(`{"${MARKER}`);
    server.child.stdin.write('\n');
    const envelope = await server.envelope('session.status', {});
    expect([envelope.outcome, envelope.failure?.reason]).toEqual([
      outcome,
      reason,
    ]);
    const { status, output, errors } = await server.stop();
    expect(status).toBe(0);
    expect(output + errors).not.toContain(MARKER);
    expect(closedRecords(errors)).toEqual(['message-rejected', ...events]);
  }
  expect(leaseNames(outDir)).toBe(0);
});

test('a message over the transport limit ends the connection', async () => {
  const { project } = openProject('valid');
  const server = startServer(project, makeRuntimeDir());
  await server.ready;
  server.child.stdin.write(
    'x'.repeat(8 * compiler.REGISTRY.request.maxRequestBytes + 1),
  );
  const { status, errors } = await server.done;
  expect(status).toBe(0);
  expect(closedRecords(errors)).toEqual(['message-rejected']);
});
