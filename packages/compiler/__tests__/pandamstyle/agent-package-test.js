/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildSync } = require('esbuild');
const { assertAgentTransport } = require('./agent-transport-source.cjs');

const COMPILER = path.resolve(__dirname, '../..');
const REPO = path.resolve(COMPILER, '../..');
const FIXTURES = path.join(__dirname, 'fixtures');

const CONSUMER = `
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import definition from './_shared/design.pms.config.mjs';
import { createProjectSession } from '@pandamstyle/compiler';
import * as agent from '@pandamstyle/compiler/agent';
import * as client from '@pandamstyle/compiler/agent/client';
import { EXIT_STATUS } from './node_modules/@pandamstyle/agent/src/cli.js';
import { FRAME_SOURCES, parseInvocation } from './node_modules/@pandamstyle/agent/src/invocation.js';
const { assertCaptureControls, assertOutputParity, assertLateWrites, assertRegistryCommands } = await import(process.argv[2]);
const { assertBoundedStdin, assertStageLaunches } = await import(process.argv[3]);

assert.deepEqual(Object.keys(agent), ['startOwnerBridge']);
assert.deepEqual(Object.keys(client), [
  'AGENT_PROTOCOL', 'AGENT_PROTOCOL_VERSION', 'MAX_REQUEST_BYTES',
  'OPERATION_BINDINGS', 'OUTCOMES', 'PLANNED_OPERATIONS', 'REQUEST_FRAME_FIELDS',
  'WORKSPACE_OPERATIONS', 'createWorkspaceBinding', 'internalTransportError',
  'invalidTransportRequest', 'readBoundedStdin',
]);
assert.deepEqual(Object.keys(EXIT_STATUS).sort(), [...client.OUTCOMES].sort());
assert.deepEqual(Object.keys(FRAME_SOURCES).sort(), [...client.REQUEST_FRAME_FIELDS, 'input'].sort());
assert.deepEqual(parseInvocation([
  'check', '--request-id', 'frame-mapping', '--view', 'detail', '--max-response-bytes', '123456',
]).frame, {
  operation: 'check', protocolVersion: 1, requestId: 'frame-mapping',
  view: 'detail', maxResponseBytes: 123456,
});
await assert.rejects(import('@pandamstyle/compiler/lib/agent.mjs'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
const rootDir = path.resolve('valid');
const executable = 'node_modules/.bin/pandamstyle-agent';
await assertCaptureControls();
const discovery = client.createWorkspaceBinding({ projectDir: rootDir });
try {
  const capability = discovery.mintCapability({ grants: ['consult'] });
  await assertRegistryCommands(executable, rootDir, discovery, capability, EXIT_STATUS);
  const input = { include: ['owners'] };
  const discovered = await discovery.dispatch({
    operation: 'discover', protocolVersion: 1, input,
  }, { capability });
  const args = ['discover', '--project', rootDir, '--input', JSON.stringify(input)];
  const expected = { envelope: discovered, status: 0, operation: 'discover', outcome: 'success' };
  await assertBoundedStdin(executable, rootDir, input, discovered, client);
  await assertOutputParity(executable, args, expected);
  await assertLateWrites(executable, args, expected);
} finally {
  await discovery.dispose();
}
assertStageLaunches(executable, rootDir, client);
const session = createProjectSession({ rootDir, definition, roots: ['src'], outDir: 'generated' });
try {
  await session.initialize();
  const start = agent.startOwnerBridge({ session, host: 'vite', watchRoots: [rootDir] });
  assert(start instanceof Promise);
  assert.equal(typeof start.withdraw, 'function');
  const owner = await start;
  assert.equal(owner.started, true, JSON.stringify(owner));
  try {
    assert.equal(owner.sessionId, session.sessionId);
    const dir = path.join(process.env.XDG_RUNTIME_DIR, 'pandamstyle');
    const descriptor = JSON.parse(fs.readFileSync(path.join(dir, owner.name + '.json'), 'utf8'));
    assert.equal(descriptor.sessionId, session.sessionId);
    assert.equal(descriptor.owner.host, 'vite');
    const workspace = client.createWorkspaceBinding({ projectDir: rootDir });
    try {
      const capability = workspace.mintCapability({ grants: ['consult'] });
      const attached = await workspace.dispatch({
        operation: 'session.attach', protocolVersion: 1, input: { protocolVersions: [1] },
      }, { capability });
      assert.equal(attached.identities.sessionId, session.sessionId);
      const revision = attached.identities.revision;
      const { stdout, stderr } = await promisify(execFile)(executable,
        ['check', '--project', rootDir, '--rev', 'session']);
      const checked = await workspace.dispatch({
        operation: 'check', protocolVersion: 1, input: { rev: revision },
      }, { capability });
      assert.equal(stderr, '');
      assert.equal(stdout, JSON.stringify(checked) + '\\n');
      await assertLateWrites(executable, ['check', '--project', rootDir, '--rev', 'session'], {
        envelope: checked, status: 0, operation: 'check', outcome: 'success',
      });
      await session.compile(revision);
    } finally {
      await workspace.dispose();
    }
    start.withdraw();
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    await owner.close();
  }
} finally {
  await session.close();
}

const refusedArgs = ['discover', '--owner', 'standalone'];
const refused = {
  envelope: client.invalidTransportRequest('schema-enum', ['argv', 'owner']),
  status: 20, outcome: 'invalid-input', reason: 'schema-enum',
};
await assertOutputParity(executable, refusedArgs, refused);
await assertLateWrites(executable, refusedArgs, refused);

const compiler = 'node_modules/@pandamstyle/compiler';
fs.renameSync(compiler, 'compiler-unavailable');
try {
  await assertOutputParity(executable, ['discover'], {
    envelope: client.internalTransportError(), status: 26, outcome: 'internal-error',
    reason: 'unclassified',
    stderr: Buffer.from(JSON.stringify({
      log: 'pandamstyle-agent', v: 1, event: 'sdk-load-failed',
      errorClass: 'Error', code: null, frames: [], framesDropped: 0,
    }) + '\\n'),
  });
} finally {
  fs.renameSync('compiler-unavailable', compiler);
}
`;

const TYPES = `
import type { ProjectSession } from '@pandamstyle/compiler';
import { startOwnerBridge } from '@pandamstyle/compiler/agent';
import type { CheckOutput as OwnerCheckOutput } from '@pandamstyle/compiler/agent';
import { AGENT_PROTOCOL_VERSION, createWorkspaceBinding, readBoundedStdin } from '@pandamstyle/compiler/agent/client';
import type { CheckOutput } from '@pandamstyle/compiler/agent/client';

export async function register(session: ProjectSession) {
  const start = startOwnerBridge({ session, host: 'vite', grants: ['consult'] });
  const withdraw: () => void = start.withdraw;
  const owner = await start;
  if (owner.started) {
    const identity: string = owner.sessionId;
    await owner.close();
    return { identity, withdraw };
  }
  return owner.reason;
}

// @ts-expect-error The public agent entry cannot override the compiler registry.
export const invalid = (session: ProjectSession) => startOwnerBridge({ session, host: 'vite', registry: {} });

export async function connect(projectDir: string) {
  const workspace = createWorkspaceBinding({ projectDir });
  const capability = workspace.mintCapability({ grants: ['consult'] });
  const result = await workspace.dispatch({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    operation: 'session.status',
    input: {},
  }, { capability });
  const initialized: boolean | undefined = result.result?.initialized;
  await workspace.dispose();
  return initialized;
}

// @ts-expect-error The public client cannot replace the registry.
createWorkspaceBinding({ projectDir: '/fixture', registry: {} });
export type Result = CheckOutput;
export const fromOwner = (output: OwnerCheckOutput): CheckOutput => output;
export const fromClient = (output: CheckOutput): OwnerCheckOutput => output;
export const readTransportInput: () => Promise<string | null> = readBoundedStdin;
// @ts-expect-error The reader accepts neither a path nor a byte limit.
export const invalidRead = () => readBoundedStdin('/fixture');
// @ts-expect-error The owner entry does not expose the transport reader.
export { readBoundedStdin as readFromOwner } from '@pandamstyle/compiler/agent';
`;

const testOnLinux = process.platform === 'linux' ? test : test.skip;

function transportSources(root) {
  return Object.fromEntries(
    fs
      .readdirSync(root, { recursive: true })
      .filter(
        (file) =>
          !file.split(path.sep).includes('node_modules') &&
          /\.[cm]?js$/.test(file),
      )
      .map((file) => [
        file.split(path.sep).join('/'),
        fs.readFileSync(path.join(root, file), 'utf8'),
      ]),
  );
}

test('the agent transport passes the positional command directly into the frame', () => {
  const sources = transportSources(path.join(REPO, 'packages/agent'));
  const invocation = 'src/invocation.js';
  const source = sources[invocation];
  const selection = 'const [operation] = positionals;';
  for (const direct of [
    'const operation = positionals[0];',
    'const [requested] = positionals; const operation = requested;',
  ]) {
    const changed = source.replace(selection, direct);
    expect(changed).not.toBe(source);
    assertAgentTransport({ ...sources, [invocation]: changed });
  }
  for (const changed of [
    source.replace(
      selection,
      `const [requested] = positionals;
      const operation = { 'extra-command': 'protocol.operations' }[requested] ?? requested;`,
    ),
    source.replace(
      selection,
      `const [requested] = positionals;
      const operation = requested === 'another-command' ? 'protocol.operations' : requested;`,
    ),
    source.replace(
      '  const frame = { operation, protocolVersion: AGENT_PROTOCOL_VERSION };',
      `  const frame = { operation, protocolVersion: AGENT_PROTOCOL_VERSION };
  if (operation === 'late-alias') frame.operation = 'protocol.operations';`,
    ),
  ]) {
    expect(changed).not.toBe(source);
    expect(() =>
      assertAgentTransport({ ...sources, [invocation]: changed }),
    ).toThrow(/frame\.operation must come from positionals\[0\]/);
  }
});

test('the agent transport source gate rejects extra launchers, writers and forbidden imports', () => {
  const sources = transportSources(path.join(REPO, 'packages/agent'));
  assertAgentTransport(sources);
  const launcher = 'src/cli.js';
  const mutate = (source) => () =>
    assertAgentTransport({ ...sources, ...source });
  expect(
    mutate({ [launcher]: sources[launcher].replace(/\bspawn\b/g, 'fork') }),
  ).toThrow(/expected spawn only/);
  expect(
    mutate({
      [launcher]: sources[launcher].replace('stdio:', 'shell: false, stdio:'),
    }),
  ).toThrow(/only stdio/);
  expect(
    mutate({
      [launcher]:
        sources[launcher] +
        "\nspawn(process.execPath, [fileURLToPath(new URL('./stage.js', import.meta.url)), ...args], { stdio: ['inherit', 'ignore', 'ignore', 'ipc'] });",
    }),
  ).toThrow(/one stage spawn/);
  expect(
    mutate({ 'src/other.js': "import { spawn } from 'node:child_process';" }),
  ).toThrow(/second process launcher/);
  for (const builtin of [
    'node:fs',
    'fs/promises',
    'node:net',
    'node:readline/promises',
    'node:worker_threads',
  ])
    expect(
      mutate({
        'src/other.js': 'void import(' + JSON.stringify(builtin) + ');',
      }),
    ).toThrow(/forbidden import/);
  for (const [source, builtin] of [
    [
      "import { createRequire } from 'node:module'; const load = createRequire(import.meta.url); load('node:fs');",
      'node:fs',
    ],
    [
      "import { createRequire as makeLoader } from 'module'; const make = makeLoader; const load = make(import.meta.url); const read = load; read(`fs/promises`);",
      'fs/promises',
    ],
    [
      "import * as nodeModule from 'node:module'; nodeModule['createRequire'](import.meta.url)('node:net');",
      'node:net',
    ],
    [
      "import { Module as Mod } from 'node:module'; const make = Mod.createRequire; make(import.meta.url)?.('node:worker_threads');",
      'node:worker_threads',
    ],
  ]) {
    const reject = mutate({
      'src/run.js': sources['src/run.js'] + '\n' + source,
    });
    expect(reject).toThrow('forbidden import ' + builtin);
  }
  expect(
    mutate({
      'src/other.js': `
        import { createRequire as makeLoader } from 'node:module';
        const load = makeLoader(import.meta.url);
        load('node:path');
        function consume(load) { return load('node:fs'); }
      `,
    }),
  ).not.toThrow();
  expect(
    mutate({
      'src/other.js':
        "import { createRequire as makeLoader } from 'node:module'; const load = makeLoader(import.meta.url); load(process.argv[2]);",
    }),
  ).toThrow(/computed module import/);
  expect(mutate({ 'src/other.js': 'console.log("debug");' })).toThrow(
    /console write/,
  );
  expect(mutate({ 'src/other.js': 'process.stdin.read(1);' })).toThrow(
    /unbounded stdin access/,
  );
  expect(
    mutate({
      'src/other.js':
        'const stream = process["stderr"]; stream.write("debug");',
    }),
  ).toThrow(/second stream writer/);
  expect(
    mutate({
      'src/stage.js': sources['src/stage.js'].replace(
        'process.stdout.write = discardWrite;',
        '',
      ),
    }),
  ).toThrow(/mute both stage streams/);
  expect(
    mutate({ 'src/other.js': 'export const text = "console.log node:fs";' }),
  ).not.toThrow();
});

function assertRuntimeGraph(root) {
  const app = 'export * from "./valid/generated/design.pandamstyle.js";';
  const probe = 'tooling-only-fixture';
  const dependency = path.join(root, 'node_modules', probe);
  fs.mkdirSync(dependency);
  fs.writeFileSync(path.join(dependency, 'index.js'), 'export const flag = 1;');
  const foreign = (source, external = []) => {
    const { metafile } = buildSync({
      absWorkingDir: root,
      stdin: { contents: app + source, sourcefile: 'app.js', resolveDir: root },
      platform: 'browser',
      format: 'esm',
      bundle: true,
      splitting: true,
      write: false,
      outdir: 'dist',
      external,
      metafile: true,
    });
    const inputs = Object.keys(metafile.inputs);
    expect(inputs).toContain('valid/generated/design.pandamstyle.js');
    expect(inputs.some((file) => file.includes('/core/src/'))).toBe(true);
    return [
      ...inputs.filter(
        (file) =>
          file !== 'app.js' &&
          !file.startsWith('valid/generated/') &&
          !file.startsWith('node_modules/@pandamstyle/core/'),
      ),
      ...Object.values(metafile.outputs)
        .flatMap(({ imports }) => imports)
        .filter(({ external }) => external)
        .map(({ path }) => path),
    ];
  };
  expect(
    foreign('export const text = "@pandamstyle/compiler/agent/client";'),
  ).toEqual([]);
  expect(foreign(`export { flag } from "${probe}";`)).toEqual([
    `node_modules/${probe}/index.js`,
  ]);
  expect(foreign(`export const lazy = () => import("${probe}");`)).toEqual([
    `node_modules/${probe}/index.js`,
  ]);
  expect(foreign(`export { flag } from "${probe}";`, [probe])).toEqual([probe]);
}

testOnLinux(
  'the packed agent entry starts and withdraws a bridge over the packed SDK session',
  () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-agent-pack-'));
    try {
      const [pack] = JSON.parse(
        execFileSync(
          'npm',
          ['pack', '--json', '--ignore-scripts', '--pack-destination', root],
          {
            cwd: COMPILER,
            encoding: 'utf8',
          },
        ),
      );
      const modules = path.join(root, 'node_modules');
      expect(
        pack.files
          .map(({ path }) => path)
          .filter((file) => file.startsWith('src/')),
      ).toEqual([]);
      expect(pack.files.map(({ path }) => path)).toContain(
        'types/agent-operations.d.ts',
      );
      const installed = path.join(modules, '@pandamstyle/compiler');
      fs.mkdirSync(installed, { recursive: true });
      execFileSync('tar', [
        '-xzf',
        path.join(root, pack.filename),
        '--strip-components=1',
        '-C',
        installed,
      ]);
      expect(
        fs.readFileSync(path.join(installed, 'types/agent-operations.d.ts')),
      ).toEqual(
        fs.readFileSync(path.join(COMPILER, 'types/agent-operations.d.ts')),
      );

      const [agentPack] = JSON.parse(
        execFileSync(
          'npm',
          ['pack', '--json', '--ignore-scripts', '--pack-destination', root],
          { cwd: path.join(REPO, 'packages/agent'), encoding: 'utf8' },
        ),
      );
      expect(agentPack.files.map(({ path }) => path).sort()).toEqual([
        'LICENSE',
        'README.md',
        'bin/pandamstyle-agent.js',
        'lib/transport-fallback.js',
        'package.json',
        'src/cli.js',
        'src/invocation.js',
        'src/run.js',
        'src/stage.js',
      ]);
      const tooling = path.join(modules, '@pandamstyle/agent');
      fs.mkdirSync(tooling);
      execFileSync('tar', [
        '-xzf',
        path.join(root, agentPack.filename),
        '--strip-components=1',
        '-C',
        tooling,
      ]);
      assertAgentTransport(transportSources(tooling));
      fs.mkdirSync(path.join(modules, '.bin'));
      fs.symlinkSync(
        '../@pandamstyle/agent/bin/pandamstyle-agent.js',
        path.join(modules, '.bin/pandamstyle-agent'),
      );

      // Resolve only the declared dependencies from the test installation.
      // The compiler itself, including all its chunks, comes from the tarball.
      const manifest = JSON.parse(
        fs.readFileSync(path.join(installed, 'package.json'), 'utf8'),
      );
      for (const name of Object.keys(manifest.dependencies)) {
        const local = path.join(COMPILER, 'node_modules', name);
        const source = fs.existsSync(local)
          ? local
          : path.join(REPO, 'node_modules', name);
        const target = path.join(modules, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.symlinkSync(source, target, 'dir');
      }

      for (const name of ['valid', '_shared'])
        fs.cpSync(path.join(FIXTURES, name), path.join(root, name), {
          recursive: true,
        });
      const runtime = path.join(root, 'runtime');
      fs.mkdirSync(runtime, { mode: 0o700 });
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-',
          path.join(__dirname, 'agent-packed-output.mjs'),
          path.join(__dirname, 'agent-packed-transport.mjs'),
        ],
        {
          input: CONSUMER,
          cwd: root,
          env: { ...process.env, XDG_RUNTIME_DIR: runtime },
          timeout: 30000,
        },
      );

      const cwd = path.join(root, 'production');
      fs.mkdirSync(cwd);
      const core = path.join(REPO, 'packages/core');
      const [corePack] = JSON.parse(
        execFileSync(
          'npm',
          ['pack', '--json', '--ignore-scripts', '--pack-destination', root],
          { cwd: core, encoding: 'utf8' },
        ),
      );
      fs.writeFileSync(
        path.join(cwd, 'package.json'),
        JSON.stringify({
          private: true,
          dependencies: { '@pandamstyle/core': `file:../${corePack.filename}` },
        }),
      );
      execFileSync(
        'npm',
        [
          'install',
          '--omit=dev',
          '--ignore-scripts',
          '--offline',
          '--no-audit',
          '--no-fund',
        ],
        { cwd },
      );
      const lock = JSON.parse(
        fs.readFileSync(path.join(cwd, 'package-lock.json'), 'utf8'),
      );
      expect(Object.keys(lock.packages).sort()).toEqual([
        '',
        'node_modules/@pandamstyle/core',
      ]);
      fs.cpSync(
        path.join(root, 'valid/generated'),
        path.join(cwd, 'valid/generated'),
        { recursive: true },
      );
      assertRuntimeGraph(cwd);

      fs.writeFileSync(path.join(root, 'app.mts'), TYPES);
      execFileSync(
        process.execPath,
        [
          require.resolve('typescript/bin/tsc'),
          '--noEmit',
          '--strict',
          '--module',
          'nodenext',
          '--target',
          'es2022',
          'app.mts',
        ],
        { cwd: root, timeout: 30000, stdio: 'pipe' },
      );
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  },
  90000,
);
