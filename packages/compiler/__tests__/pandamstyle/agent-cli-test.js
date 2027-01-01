/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { promisify } = require('util');
const {
  cleanup,
  compiler,
  hashTree,
  makeRuntimeDir,
  onCleanup,
  openHost,
  openWorkspace,
  leaseNames,
} = require('./agent-bridge-support');
const { auditDirOf, sha256 } = require('./agent-audit-support');
const {
  hasLoaderHooks,
} = require('../../src/project/candidate/loader-proof.js');
const { emptyMutation } = require('./agent-helpers');
const { openProject } = require('./session-helpers');
const BIN = path.resolve(__dirname, '../../../agent/bin/pandamstyle-agent.js');
const MCP_DISCOVERY = pathToFileURL(
  path.resolve(__dirname, '../../../agent/src/mcp/discovery.js'),
).href;
const AGENT = path.resolve(path.dirname(BIN), '..');
const sessionInput = JSON.stringify({
  config: 'pandamstyle.config.js',
  mode: 'standalone',
});
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

jest.setTimeout(120000);
afterEach(cleanup);

function copyCli(root, directories) {
  for (const dir of directories)
    fs.cpSync(path.join(AGENT, dir), path.join(root, dir), { recursive: true });
  fs.copyFileSync(
    path.join(AGENT, 'package.json'),
    path.join(root, 'package.json'),
  );
  return path.join(root, 'bin/pandamstyle-agent.js');
}

function createCli(project, runtime = makeRuntimeDir()) {
  const env = {
    ...process.env,
    XDG_RUNTIME_DIR: path.dirname(runtime),
    TMPDIR: path.dirname(runtime),
  };
  return function start(
    args,
    {
      input = '',
      stdout = 'pipe',
      bin = BIN,
      holdOutput = false,
      preload = null,
    } = {},
  ) {
    const child = spawn(
      process.execPath,
      [bin, ...args, '--project', project],
      {
        env:
          preload == null
            ? env
            : { ...env, NODE_OPTIONS: `--require ${preload}` },
        stdio: ['pipe', stdout, 'pipe'],
      },
    );
    let output = '';
    let errors = '';
    child.stdout?.setEncoding('utf8').on('data', (data) => (output += data));
    if (holdOutput) child.stdout.pause();
    child.stderr.setEncoding('utf8').on('data', (data) => (errors += data));
    child.stdin.on('error', () => {});
    if (typeof input === 'function') input(child.stdin);
    else child.stdin.end(input);
    onCleanup(() => child.kill('SIGKILL'));
    const done = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (status, signal) =>
        resolve({ output, errors, status, signal }),
      );
    });
    return { child, done };
  };
}

function answer(
  { output, errors, status, signal },
  code,
  operation,
  reason,
  event,
) {
  expect(signal).toBeNull();
  expect(status).toBe(code);
  expect(output).toMatch(/^[^\n]*\n$/);
  const frame = JSON.parse(output);
  expect(frame.operation).toBe(operation);
  expect(frame.failure?.reason).toBe(reason);
  if (event == null) expect(errors).toBe('');
  else
    expect(JSON.parse(errors)).toEqual({
      log: 'pandamstyle-agent',
      v: 1,
      event,
      errorClass: 'Error',
      code: null,
      frames: [],
      framesDropped: 0,
    });
  return frame;
}

test('MCP discovery projects the local registry also described by the CLI', async () => {
  const { project } = openProject('valid');
  const runtime = makeRuntimeDir();
  const { stdout, stderr } = await promisify(execFile)(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `import { loadMcpTools } from ${JSON.stringify(MCP_DISCOVERY)};
       console.log(JSON.stringify(await Promise.all(process.argv.slice(1).map((dir) =>
         loadMcpTools(dir, ${JSON.stringify(compiler.GRANTS)})))));`,
      project,
      path.join(project, 'missing'),
    ],
    { env: { ...process.env, XDG_RUNTIME_DIR: path.dirname(runtime) } },
  );
  expect(stderr).toBe('');
  const [tools, withoutProject] = JSON.parse(stdout);
  expect(tools).toEqual(withoutProject);

  const frame = answer(
    await createCli(
      project,
      runtime,
    )(['protocol.operations', '--view', 'detail']).done,
    0,
    'protocol.operations',
  );
  const records = frame.result.page.records;
  expect(records.map(({ name }) => name)).toEqual(compiler.REGISTRY.names);
  const implemented = compiler.REGISTRY.entries.filter(
    (entry) =>
      entry.status === 'implemented' &&
      entry.effects.every(({ kind }) => kind !== 'executes-config'),
  );
  expect(tools.map(({ name }) => name)).toEqual(
    implemented.map(({ name }) => name),
  );
  expect(tools.map(({ name }) => name)).not.toContain('session.open');

  for (const tool of tools) {
    const record = records.find(({ name }) => name === tool.name);
    const canonical = compiler.REGISTRY.byName[tool.name];
    expect(tool.inputSchema).toEqual(record.input);
    expect(tool.inputSchema).toEqual(canonical.input);
    expect(tool.description.startsWith(canonical.summary + ' ')).toBe(true);
    expect(tool.description).toContain(
      `Requires grant ${canonical.requires.grant ?? 'none'}, binding ${canonical.requires.binding}, revision ${canonical.requires.revision}.`,
    );
    for (const { id } of canonical.preconditions)
      expect(tool.description).toContain(id);
    const contract = tool.description.slice(canonical.summary.length + 1);
    const effectDeclaration = contract.match(/Effects are (.+?)\./)[1];
    expect(effectDeclaration.split(', ')).toEqual(
      record.effects.map(
        ({ kind, detail, grant }) =>
          [kind, detail].filter(Boolean).join(':') +
          (grant ? ` (grant ${grant})` : ''),
      ),
    );
    expect(record.effects).toEqual(canonical.effects);
    expect(contract).toContain(`Retry policy is ${canonical.retry.policy}`);
    expect(contract).toContain(`Cancellation is ${canonical.cancellation}.`);
    expect(contract).toContain(`Views are ${canonical.views.join(', ')}.`);
    expect(tool.annotations.idempotentHint).toBe(canonical.retry.idempotent);
    if (
      canonical.effects.some(
        ({ kind }) =>
          kind.startsWith('writes-') || kind === 'session-lifecycle',
      )
    )
      expect(tool.annotations.readOnlyHint).toBe(false);
  }
  expect(
    tools.find(({ name }) => name === 'check').annotations.readOnlyHint,
  ).toBe(true);
  const planTool = tools.find(({ name }) => name === 'audit.plan');
  expect(planTool.annotations.readOnlyHint).toBe(true);
  // The SDK, the CLI and MCP discovery describe one operation.
  const described = await openWorkspace({
    project,
    runtimeDir: runtime,
  }).dispatch(
    'protocol.operations',
    { names: ['audit.plan'] },
    { view: 'detail' },
  );
  const [planRecord] = described.result.page.records;
  expect(planRecord).toEqual(records.find(({ name }) => name === 'audit.plan'));
  expect(planTool.inputSchema).toEqual(planRecord.input);
  expect(fs.existsSync(runtime)).toBe(false);
});

(hasLoaderHooks() ? test : test.skip)(
  'the SDK, the CLI and the tool that MCP lists request one repair from the owner',
  async () => {
    const file = 'src/page.js';
    const host = await openHost({
      bridgeOptions: { grants: ['consult', 'simulate'] },
      prepare: (fixture) =>
        fs.writeFileSync(
          fixture.src(file),
          "import { recipes as r } from '../generated/design.pandamstyle';\n" +
            "export const button = r.button({ variant: 'bad' });\n",
        ),
    });
    const { revision: rev } = await host.session.current();
    await host.session.validate(rev);
    const before = hashTree(host.project);
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--input-type=module',
      '--eval',
      `import { loadMcpTools } from ${JSON.stringify(MCP_DISCOVERY)};
       console.log(JSON.stringify(await loadMcpTools(process.argv[1], ${JSON.stringify(compiler.GRANTS)})));`,
      host.project,
    ]);
    const tools = JSON.parse(stdout);
    const start = createCli(host.project, host.runtimeDir);
    const remote = openWorkspace(host);
    await remote.attach();
    const owner = await compiler.createAgentBinding({ session: host.session });
    const capability = owner.mintCapability({
      grants: ['consult', 'simulate'],
    });

    // MCP projects definitions only. A call names the tool and sends its input.
    async function everywhere(name, input, code, reason) {
      const tool = tools.find((entry) => entry.name === name);
      expect(compiler.validateSchema(tool.inputSchema, input)).toBeNull();
      expect(tool.annotations.readOnlyHint).toBe(name === 'repair.propose');
      const direct = await owner.dispatch(
        { protocolVersion: 1, operation: tool.name, input },
        { capability },
      );
      const sdk = await remote.dispatch(name, input);
      const cli = answer(
        await start([name, '--input', JSON.stringify(input)]).done,
        code,
        name,
        reason,
      );
      return { direct, sdk, cli };
    }

    const proposed = await everywhere(
      'repair.propose',
      { rev, diagnostics: [0] },
      0,
    );
    expect(proposed.sdk).toEqual(proposed.direct);
    expect(proposed.cli).toEqual(proposed.direct);
    const [{ alternatives }] = proposed.direct.result.page.records;
    const [{ alternativeId, changeHash }] = alternatives.entries;
    const input = {
      rev,
      selection: { diagnostic: 0, alternativeId },
      changeHash,
    };
    const simulated = await everywhere('repair.simulate', input, 0);
    // The connections of one bridge share its binding, so they name one
    // record. The host's own binding keeps another.
    expect(simulated.cli).toEqual(simulated.sdk);
    const { proposalId } = simulated.direct.result;
    expect(simulated.sdk.result.proposalId).not.toBe(proposalId);
    expect({
      ...simulated.sdk,
      result: { ...simulated.sdk.result, proposalId },
    }).toEqual(simulated.direct);
    const refused = await everywhere(
      'repair.simulate',
      { ...input, changeHash: '0'.repeat(64) },
      20,
      'change-mismatch',
    );
    expect(refused.sdk).toEqual(refused.direct);
    expect(refused.cli).toEqual(refused.direct);
    expect(hashTree(host.project)).toEqual(before);
    await owner.dispose();
  },
);

test('the SDK, the CLI and the tool that MCP lists request one context and its delta from the owner', async () => {
  const host = await openHost();
  const { stdout } = await promisify(execFile)(process.execPath, [
    '--input-type=module',
    '--eval',
    `import { loadMcpTools } from ${JSON.stringify(MCP_DISCOVERY)};
     console.log(JSON.stringify(await loadMcpTools(process.argv[1], ${JSON.stringify(compiler.GRANTS)})));`,
    host.project,
  ]);
  const tool = JSON.parse(stdout).find(({ name }) => name === 'context');
  const start = createCli(host.project, host.runtimeDir);
  const remote = openWorkspace(host);
  await remote.attach();
  async function everywhere(input) {
    expect(compiler.validateSchema(tool.inputSchema, input)).toBeNull();
    const sdk = await remote.dispatch('context', input);
    const cli = answer(
      await start(['context', '--input', JSON.stringify(input)]).done,
      0,
      'context',
    );
    expect(cli).toEqual(sdk);
    return sdk.result;
  }

  const task = {
    entities: [{ kind: 'address', address: { token: 'colors.text.primary' } }],
  };
  const budget = { bytes: 100000 };
  const { revision: rev } = await host.session.current();
  const held = await everywhere({ rev, task, budget });
  expect(held.summary.delta).toEqual({ state: 'not-requested' });

  // A page error, with the same definition.
  fs.writeFileSync(
    host.fixture.src('src/page.js'),
    "import { recipes as r } from '../generated/design.pandamstyle';\n" +
      "export const button = r.button({ variant: 'bad' });\n",
  );
  await host.session.applyChanges(emptyMutation(rev));
  const { revision: next } = await host.session.current();
  await host.session.validate(next);
  // Each CLI call is a new connection. The owner keeps what they received.
  const delta = await everywhere({
    rev: next,
    task: { ...task, diagnostics: [{ kind: 'index', index: 0 }] },
    since: held.summary.cursor,
    budget,
  });
  expect(delta.page.list).toBe('context-changes');
  expect(delta.page.records).toEqual([
    expect.objectContaining({
      change: 'added',
      effect: 'behaviour',
      index: 0,
      item: expect.objectContaining({ section: 'violation' }),
    }),
  ]);
  expect(delta.summary).toMatchObject({
    violations: { state: 'listed', errors: 1, inScope: 1 },
    delta: { state: 'delta', kept: held.page.total, added: 1, removed: 0 },
  });
});

test('CLI audit planning accepts an empty selection and matches the workspace SDK', async () => {
  const { project } = openProject('valid');
  const runtimeDir = makeRuntimeDir();
  const start = createCli(project, runtimeDir);
  fs.unlinkSync(path.join(project, 'pandamstyle.config.js'));
  const input = { steps: [] };
  const frame = answer(
    await start(['audit.plan', '--input', JSON.stringify(input)]).done,
    0,
    'audit.plan',
  );
  const { dispatch } = openWorkspace({ project, runtimeDir });
  expect(frame).toEqual(await dispatch('audit.plan', input));
  expect(frame.result.discovery['config-files'].files).toEqual([]);
  expect(frame.result.steps.map(({ selection }) => selection)).toEqual([
    'unconfigured',
    'unconfigured',
    'unconfigured',
    'unconfigured',
  ]);
  answer(
    await start(['audit.plan', '--owner', 'standalone']).done,
    20,
    undefined,
    'schema-enum',
  );
  expect(fs.existsSync(runtimeDir)).toBe(false);
});

test.each(['valid', 'neg-forbidden-value'])(
  'CLI validates the explicitly selected standalone revision and audits it (%s)',
  async (fixtureName) => {
    const fixture = openProject(fixtureName);
    const start = createCli(fixture.project);
    const before = hashTree(fixture.project);
    const standalone = [
      '--owner',
      'standalone',
      '--session-input',
      sessionInput,
      '--rev',
      'session',
    ];
    const plan = answer(await start(['audit.plan']).done, 0, 'audit.plan');
    expect(plan.result.discovery['config-files'].files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'pandamstyle.config.js' }),
      ]),
    );
    answer(
      await start(['audit.compute', '--check']).done,
      20,
      undefined,
      'schema-enum',
    );
    answer(
      await start(['audit.compute', ...standalone]).done,
      20,
      'audit.compute',
      'not-validated',
    );
    const compute = answer(
      await start(['audit.compute', ...standalone, '--check']).done,
      0,
      'audit.compute',
    );
    expect(compute.result.audit.limitations.includes('validation-failed')).toBe(
      fixtureName !== 'valid',
    );
    answer(
      await start(['audit.read', ...standalone, '--check']).done,
      0,
      'audit.read',
    );
    const materialize = [
      'audit.materialize',
      ...standalone,
      '--check',
      '--input',
      '{"expectedGenerationId":null}',
    ];
    answer(
      await start(materialize).done,
      23,
      'audit.materialize',
      'missing-grant',
    );
    const grant = ['--grant', 'materialize-audit'];
    if (fixtureName !== 'valid') {
      answer(
        await start([...materialize, ...grant]).done,
        21,
        'audit.materialize',
        'revision-invalid',
      );
      expect(hashTree(fixture.project)).toEqual(before);
    } else {
      const stale = [
        ...materialize.slice(0, -1),
        '{"expectedGenerationId":1}',
        ...grant,
      ];
      answer(
        await start(stale).done,
        24,
        'audit.materialize',
        'generation-changed',
      );
      expect(hashTree(fixture.project)).toEqual(before);
      const written = answer(
        await start([...materialize, ...grant]).done,
        0,
        'audit.materialize',
      );
      const receipt = written.result;
      const bytes = fs.readFileSync(receipt.path);
      expect(receipt).toMatchObject({
        bytes: bytes.length,
        sha256: sha256(bytes),
        revision: written.identities.revision,
        generationId: null,
      });
      expect(path.dirname(receipt.path)).toBe(auditDirOf(fixture));
      expect(hashTree(fixture.project)).toEqual({
        ...before,
        [path.relative(fixture.project, receipt.path)]: receipt.sha256,
      });
      const after = hashTree(fixture.project);
      answer(
        await start(['audit.compute', ...standalone, '--check', ...grant]).done,
        0,
        'audit.compute',
      );
      expect(hashTree(fixture.project)).toEqual(after);
    }
    expect(leaseNames(fixture.outDir)).toBe(0);
  },
);

test('CLI cancellation after a standalone check prevents the requested audit write', async () => {
  const fixture = openProject('valid');
  const runtime = makeRuntimeDir();
  const start = createCli(fixture.project, runtime);
  const before = hashTree(fixture.project);
  // The stage asks its supervisor for the signal state before the check and
  // again after it. Interrupt the supervisor just before the second question.
  const preload = path.join(path.dirname(runtime), 'interrupt.cjs');
  fs.writeFileSync(
    preload,
    `
    const send = process.send;
    let questions = 0;
    if (send != null)
      process.send = function (message, ...rest) {
        if (message.kind !== 'signal' || ++questions !== 2)
          return send.call(this, message, ...rest);
        process.kill(process.ppid, 'SIGINT');
        setTimeout(() => send.call(this, message, ...rest), 200);
        return true;
      };`,
  );
  const cancelled = await start(
    [
      'audit.materialize',
      '--owner',
      'standalone',
      '--session-input',
      sessionInput,
      '--rev',
      'session',
      '--check',
      '--grant',
      'materialize-audit',
      '--input',
      '{"expectedGenerationId":null}',
    ],
    { preload },
  ).done;
  answer(cancelled, 25, 'audit.materialize', 'before-start');
  expect(hashTree(fixture.project)).toEqual(before);
});

test('CLI cancellation during an attached check prevents the requested audit write', async () => {
  const host = await openHost({ bridge: false });
  const hooks = host.session[compiler.AGENT_SESSION_HOOKS];
  const session = Object.create(host.session);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  Object.defineProperty(session, compiler.AGENT_SESSION_HOOKS, {
    value: {
      ...hooks,
      async check(...args) {
        entered.resolve();
        await release.promise;
        return hooks.check(...args);
      },
    },
  });
  host.bridge = await compiler.startOwnerBridge({
    session,
    host: 'test',
    runtimeDir: host.runtimeDir,
    grants: ['consult', 'materialize-audit'],
  });
  onCleanup(() => release.resolve());
  const start = createCli(host.project, host.runtimeDir);
  const before = hashTree(host.project);
  const selected = ['--owner', 'attach', '--rev', 'session', '--check'];
  const running = start([
    'audit.materialize',
    ...selected,
    '--input',
    '{"expectedGenerationId":null}',
  ]);
  await Promise.race([entered.promise, running.done]);
  expect(running.child.exitCode).toBeNull();
  running.child.kill('SIGINT');
  await tick(60);
  release.resolve();
  answer(await running.done, 25, 'audit.materialize', 'before-start');
  answer(await start(['audit.read', ...selected]).done, 0, 'audit.read');
  answer(await start(['audit.compute', ...selected]).done, 0, 'audit.compute');
  expect(hashTree(host.project)).toEqual(before);
});

test('pre-session refusals, read-only discovery, explicit attach and bounded stdin', async () => {
  const { project } = openProject('valid');
  const runtime = makeRuntimeDir();
  const start = createCli(project, runtime);
  const cases = [
    [[], 20, undefined, 'schema-required', ['argv', 'operation']],
    [
      ['discover', '--unexpected', 'probe'],
      20,
      undefined,
      'schema-additional-properties',
      ['argv'],
    ],
    [
      ['discover', '--owner', 'standalone'],
      20,
      undefined,
      'schema-enum',
      ['argv', 'owner'],
    ],
    [
      ['protocol.operations', '--owner', 'standalone'],
      20,
      undefined,
      'schema-enum',
    ],
    [['discover', '--input', '{'], 20, undefined, 'schema-type'],
    [['discover', '--input', '{"include":["owners"]}'], 0, 'discover'],
    [['session.attach'], 20, 'session.attach', 'schema-required'],
    [['session.status'], 27, 'session.attach', 'owner-absent'],
    [
      ['session.open', '--input', sessionInput],
      23,
      'session.open',
      'missing-grant',
    ],
    [
      ['session.apply-changes', '--owner', 'standalone'],
      22,
      'session.apply-changes',
      'planned',
    ],
    [['unknown', '--owner', 'standalone'], 20, undefined, 'unknown-operation'],
  ];
  for (const [args, code, operation, reason, fields] of cases) {
    const result = await start(args).done;
    answer(result, code, operation, reason);
    if (fields != null)
      expect(result.output).toBe(
        JSON.stringify(
          compiler.agentClientSdk.invalidTransportRequest(reason, fields),
        ) + '\n',
      );
  }
  const oversized = ' '.repeat(compiler.REGISTRY.request.maxRequestBytes + 1);
  const result = await start(['discover', '--input', '-'], { input: oversized })
    .done;
  answer(result, 20, undefined, 'request-too-large');
  expect(result.output).toBe(
    JSON.stringify(
      compiler.agentClientSdk.invalidTransportRequest('request-too-large', [
        'argv',
        'input',
      ]),
    ) + '\n',
  );
  expect(fs.existsSync(runtime)).toBe(false);
  expect(leaseNames(path.join(project, 'generated'))).toBe(0);
});

test('packed protocol mapping has SDK parity for the operations sent to the owner', async () => {
  const host = await openHost();
  const start = createCli(host.project, host.runtimeDir);
  const sdk = openWorkspace(host);
  const attached = await sdk.attach();
  const rev = attached.identities.revision;
  expect((await host.session.validate(rev)).ok).toBe(true);
  await host.session.requestFullAudit(rev);
  await host.session.compile(rev);
  const view = 'detail';
  const requestId = 'same-revision';
  const maxResponseBytes = compiler.REGISTRY.views.detail.floor + 500;
  for (const [operation, input, status, reason] of [
    ['check', { rev }, 0, undefined],
    ['protocol.operations', { names: ['audit.read.evidence'] }, 0, undefined],
    ['audit.read.evidence', { rev }, 0, undefined],
    ['audit.read', { rev }, 22, 'private-evidence'],
    [
      'check',
      { rev: { ...rev, revisionId: rev.revisionId + 1 } },
      24,
      'revision-mismatch',
    ],
    [
      'audit.materialize',
      { rev, expectedGenerationId: null },
      23,
      'missing-grant',
    ],
  ]) {
    const processResult = await start(
      [
        operation,
        '--owner',
        'attach',
        '--input',
        '-',
        '--view',
        view,
        '--request-id',
        requestId,
        '--max-response-bytes',
        String(maxResponseBytes),
      ],
      { input: JSON.stringify(input) },
    ).done;
    answer(processResult, status, operation, reason);
    const direct = await sdk.dispatch(operation, input, {
      view,
      requestId,
      maxResponseBytes,
    });
    expect(processResult.output).toBe(JSON.stringify(direct) + '\n');
  }
  const revision = await start(['check', '--rev', 'session']).done;
  expect(answer(revision, 0, 'check').identities.revision).toEqual(rev);
  const attachRefusal = await start([
    'check',
    '--session-input',
    '{"protocolVersions":[2]}',
  ]).done;
  answer(attachRefusal, 22, 'session.attach', 'protocol-version');
});

test('standalone needs no session module and no revision, and a failed attachment names it', async () => {
  const { project, outDir } = openProject('valid');
  const start = createCli(project);
  const marker = path.join(project, 'read');
  const adapter = path.join(project, 'node_modules/@pandamstyle/vite');
  fs.mkdirSync(adapter, { recursive: true });
  fs.writeFileSync(path.join(project, 'vite.config.mjs'), '');
  fs.writeFileSync(
    path.join(adapter, 'package.json'),
    '{"type":"module","exports":{"./project":"./project.js"}}',
  );
  fs.writeFileSync(
    path.join(adapter, 'project.js'),
    `import fs from 'node:fs';
export async function readProjects(rootDir) {
  fs.appendFileSync(${JSON.stringify(marker)}, process.cwd() + '\\n');
  return [{
    rootDir,
    definition: '../_shared/design.pms.config.mjs',
    roots: ['./src'],
    outDir: './generated',
  }];
}
`,
  );

  // AC3: attachment is the default, and its failure starts and reads nothing.
  const query = ['query', '--input', '{"text":"space"}'];
  const absent = answer(
    await start(query).done,
    27,
    'session.attach',
    'owner-absent',
  );
  expect(absent.diagnostics[0].message).toContain(
    "node_modules/.bin/pandamstyle-agent <operation> --owner standalone --input '<input>'",
  );
  expect(fs.existsSync(marker)).toBe(false);

  const standalone = ['--owner', 'standalone'];
  for (const args of [query, ['check'], ['session.status']])
    answer(await start([...args, ...standalone]).done, 0, args[0]);
  // The host reads its configuration in the directory of the project.
  const reads = `${fs.realpathSync(project)}\n`.repeat(3);
  expect(fs.readFileSync(marker, 'utf8')).toBe(reads);
  // With a session module too, only this command knows the revision.
  answer(
    await start([...query, ...standalone, '--session-input', sessionInput])
      .done,
    0,
    'query',
  );
  expect(fs.readFileSync(marker, 'utf8')).toBe(reads);
  // A revision that the caller gives is not replaced, and a command that may
  // write names its revision itself.
  answer(
    await start(['check', ...standalone, '--input', '{"rev":null}']).done,
    20,
    'check',
    'schema-type',
  );
  answer(
    await start(['publish', ...standalone, '--grant', 'publish']).done,
    20,
    'publish',
    'schema-required',
  );
  expect(leaseNames(outDir)).toBe(0);
  // A definition is no session module.
  fs.writeFileSync(
    path.join(project, 'design.mjs'),
    "export { default } from '../_shared/design.pms.config.mjs';",
  );
  answer(
    await start([
      'check',
      ...standalone,
      '--session-input',
      '{"config":"design.mjs","mode":"standalone"}',
    ]).done,
    20,
    'session.open',
    'config-is-definition',
  );
});

test('standalone contains both descriptors, reports child exit and releases its lease', async () => {
  const { project, outDir } = openProject('valid');
  const start = createCli(project);
  const noisy = path.join(project, 'noisy.mjs');
  fs.writeFileSync(
    noisy,
    `
    import fs from 'node:fs';
    const marker = 'synthetic-stream-marker';
    console.log(marker);
    process.stderr.write(marker);
    process.emitWarning(marker);
    fs.writeSync(1, marker);
    fs.writeSync(2, marker);
    export { default } from './pandamstyle.config.js';
  `,
  );
  const args = [
    'check',
    '--owner',
    'standalone',
    '--rev',
    'session',
    '--session-input',
    JSON.stringify({ config: 'noisy.mjs', mode: 'standalone' }),
  ];
  const first = answer(await start(args).done, 0, 'check');
  expect(leaseNames(outDir)).toBe(0);
  const second = answer(await start(args).done, 0, 'check');
  expect(second.identities.revision.sessionId).not.toBe(
    first.identities.revision.sessionId,
  );
  fs.writeFileSync(noisy, "throw new Error('synthetic-stream-marker');");
  answer(await start(args).done, 21, 'session.open', 'config-threw');
  fs.writeFileSync(noisy, 'process.exit(0);');
  const failed = await start(args).done;
  answer(failed, 26, undefined, 'unclassified', 'stage-failed');
  expect(failed.output).toBe(
    JSON.stringify(compiler.agentClientSdk.internalTransportError()) + '\n',
  );
  expect(leaseNames(outDir)).toBe(0);
});

test('a standalone answer comes after the release of the output lease', async () => {
  const { project, outDir } = openProject('valid');
  fs.writeFileSync(
    path.join(project, 'slow.mjs'),
    `
    import net from 'node:net';
    const { close } = net.Server.prototype;
    net.Server.prototype.close = function (...args) {
      setTimeout(() => close.apply(this, args), 300);
      return this;
    };
    export { default } from './pandamstyle.config.js';
  `,
  );
  const { child, done } = createCli(project)([
    'check',
    '--owner',
    'standalone',
    '--session-input',
    JSON.stringify({ config: 'slow.mjs', mode: 'standalone' }),
  ]);
  const held = new Promise((resolve) =>
    child.stdout.once('data', () => resolve(leaseNames(outDir))),
  );
  expect(await held).toBe(0);
  answer(await done, 0, 'check');
});

test('supervisor failures before a response use the exact SDK envelope', async () => {
  const { project } = openProject('valid');
  const start = createCli(project);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-broken-cli-'));
  onCleanup(() => fs.rmSync(root, { force: true, recursive: true }));
  const bin = copyCli(root, ['bin', 'lib']);
  const src = path.join(root, 'src');
  fs.mkdirSync(src);
  const expected =
    JSON.stringify(compiler.agentClientSdk.internalTransportError()) + '\n';
  for (const [source, event] of [
    ["import '@pandamstyle/compiler/agent/client';", 'sdk-load-failed'],
    [
      "export function execute() { throw new Error('marker'); }",
      'internal-error',
    ],
    ['export function execute() {}', 'internal-error'],
    [
      "export function execute(_args, io) { io.envelope('invalid'); }",
      'internal-error',
    ],
  ]) {
    fs.writeFileSync(path.join(src, 'cli.js'), source);
    const failed = await start(['discover'], { bin }).done;
    answer(failed, 26, undefined, 'unclassified', event);
    expect(failed.output).toBe(expected);
  }
});

test('a failed stdout write exits 28', async () => {
  const { project } = openProject('valid');
  const start = createCli(project);
  const fd = fs.openSync('/dev/full', 'w');
  try {
    const result = await start(
      ['discover', '--input', '{"include":["owners"]}'],
      { stdout: fd },
    ).done;
    expect([result.output, result.status, result.signal]).toEqual([
      '',
      28,
      null,
    ]);
    expect(JSON.parse(result.errors).event).toBe('stdout-write-failed');
  } finally {
    fs.closeSync(fd);
  }
  const severed = start(['protocol.operations', '--view', 'detail'], {
    holdOutput: true,
  });
  severed.child.stdout.destroy();
  const result = await severed.done;
  expect([result.output, result.status, result.signal]).toEqual(['', 28, null]);
  expect(JSON.parse(result.errors).event).toBe('stdout-write-failed');
});

test('a later reader receives the entire envelope and stdin accepts delayed input', async () => {
  const { project } = openProject('valid');
  const start = createCli(project);
  const delayed = start(['discover', '--input', '-'], {
    input: (stdin) =>
      setTimeout(() => stdin.end('{"include":["owners"]}'), 200),
  });
  answer(await delayed.done, 0, 'discover');

  const slow = start(['protocol.operations', '--view', 'detail'], {
    holdOutput: true,
  });
  await tick(240);
  slow.child.stdout.resume();
  const result = await slow.done;
  expect(Buffer.byteLength(result.output)).toBeGreaterThan(65536);
  expect(answer(result, 0, 'protocol.operations').view).toBe('detail');
});

test('an outcome from a newer SDK is passed through with status 29', async () => {
  const { project } = openProject('valid');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-future-agent-'));
  onCleanup(() => fs.rmSync(root, { force: true, recursive: true }));
  const bin = copyCli(root, ['bin', 'lib', 'src']);
  const compilerDir = path.join(root, 'node_modules/@pandamstyle/compiler');
  fs.mkdirSync(compilerDir, { recursive: true });
  fs.writeFileSync(
    path.join(compilerDir, 'package.json'),
    JSON.stringify({
      type: 'module',
      exports: { './agent/client': './client.js' },
    }),
  );
  const future = {
    protocol: 'pandamstyle-agent',
    protocolVersion: 1,
    operation: 'discover',
    outcome: 'future-outcome',
    extension: { retained: true },
  };
  fs.writeFileSync(
    path.join(compilerDir, 'client.js'),
    `
    export const AGENT_PROTOCOL_VERSION = 1, MAX_REQUEST_BYTES = 65536;
    export const OPERATION_BINDINGS = { discover: 'none' };
    export const WORKSPACE_OPERATIONS = ['discover'], PLANNED_OPERATIONS = [], REVISION_OPERATIONS = [], AUDIT_STEPS = [];
    export function invalidTransportRequest() { throw new Error('unexpected refusal'); }
    export function internalTransportError() { throw new Error('unexpected failure'); }
    export function readBoundedStdin() { throw new Error('unexpected stdin read'); }
    export function createWorkspaceBinding() {
      return { mintCapability() {}, async dispose() {}, async dispatch() {
        return ${JSON.stringify(future)};
      } };
    }
  `,
  );
  const start = createCli(project);
  const result = await start(['discover'], { bin }).done;
  expect(result).toEqual({
    output: JSON.stringify(future) + '\n',
    status: 29,
    signal: null,
    errors: '',
  });
});

async function heldOwner() {
  const host = await openHost({ bridge: false });
  const hooks = host.session[compiler.AGENT_SESSION_HOOKS];
  const session = Object.create(host.session);
  const holds = [];
  let calls = 0;
  Object.defineProperty(session, compiler.AGENT_SESSION_HOOKS, {
    value: {
      ...hooks,
      async status(beforeStart) {
        calls += 1;
        const hold = holds.shift();
        if (hold != null) {
          hold.entered.resolve();
          await hold.release.promise;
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
  return {
    host,
    start: createCli(host.project, host.runtimeDir),
    calls: () => calls,
    hold() {
      const entered = Promise.withResolvers();
      const release = Promise.withResolvers();
      holds.push({ entered, release });
      onCleanup(() => release.resolve());
      return { began: entered.promise, resume: release.resolve };
    },
  };
}

test('deadline runs from dispatch and expires only a forwarded request', async () => {
  const { start, hold } = await heldOwner();
  const handshake = hold();
  const invoked = start(['session.status', '--deadline-ms', '500']);
  await handshake.began;
  // Hold the attach longer than the entire operation deadline.
  await tick(650);
  expect(invoked.child.exitCode).toBeNull();
  handshake.resume();
  answer(await invoked.done, 0, 'session.status');

  const attach = hold();
  const request = hold();
  const stalled = start(['session.status', '--deadline-ms', '900']);
  await attach.began;
  attach.resume();
  await request.began;
  answer(await stalled.done, 27, 'session.status', 'owner-closed');
  request.resume();
  answer(await start(['session.status']).done, 0, 'session.status');
});

test('SIGINT before dispatch never reaches the owner and SIGTERM after dispatch preserves its reply', async () => {
  const { host, start, hold, calls } = await heldOwner();
  const handshake = hold();
  const pending = start(['session.status']);
  await handshake.began;
  const handshakeCalls = calls();
  pending.child.kill('SIGINT');
  await tick(60);
  handshake.resume();
  answer(await pending.done, 25, 'session.status', 'before-start');
  expect(calls()).toBe(handshakeCalls);

  const attach = hold();
  const operation = hold();
  const running = start(['session.status']);
  await attach.began;
  attach.resume();
  await operation.began;
  running.child.kill('SIGTERM');
  await tick(160);
  expect(running.child.exitCode).toBeNull();
  operation.resume();
  answer(await running.done, 0, 'session.status');

  const failing = hold();
  const lost = start(['session.status']);
  await failing.began;
  lost.child.kill('SIGINT');
  await host.bridge.close();
  failing.resume();
  answer(await lost.done, 27, 'session.attach', 'owner-closed');
});
