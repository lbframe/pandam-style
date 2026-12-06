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

const COMPILER = path.resolve(__dirname, '../..');
const REPO = path.resolve(COMPILER, '../..');
const FIXTURES = path.join(__dirname, 'fixtures');

const CONSUMER = `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import definition from './_shared/design.pms.config.mjs';
import { createProjectSession } from '@pandamstyle/compiler';
import * as agent from '@pandamstyle/compiler/agent';
import * as client from '@pandamstyle/compiler/agent/client';
import { EXIT_STATUS } from './node_modules/@pandamstyle/agent/src/cli.js';
import { FRAME_SOURCES, parseInvocation } from './node_modules/@pandamstyle/agent/src/invocation.js';

assert.deepEqual(Object.keys(agent), ['startOwnerBridge']);
assert.deepEqual(Object.keys(client), [
  'AGENT_PROTOCOL', 'AGENT_PROTOCOL_VERSION', 'AUDIT_STEPS', 'MAX_REQUEST_BYTES',
  'OPERATION_BINDINGS', 'OUTCOMES', 'PLANNED_OPERATIONS', 'REQUEST_FRAME_FIELDS',
  'WORKSPACE_OPERATIONS', 'createWorkspaceBinding', 'internalTransportError',
  'invalidTransportRequest', 'prepareAuditStep',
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
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const { stdout, stderr } = await promisify(execFile)('node_modules/.bin/pandamstyle-agent',
        ['check', '--project', rootDir, '--rev', 'session']);
      const checked = await workspace.dispatch({
        operation: 'check', protocolVersion: 1, input: { rev: revision },
      }, { capability });
      assert.equal(stderr, '');
      assert.equal(stdout, JSON.stringify(checked) + '\\n');
      const prepared = await client.prepareAuditStep(workspace, {
        operation: 'audit.compute', protocolVersion: 1, input: { rev: revision },
      }, { capability });
      assert.deepEqual(prepared.envelope, checked);
      assert.ok(prepared.next);
      const computed = await workspace.dispatch(prepared.next, { capability });
      const audit = await promisify(execFile)('node_modules/.bin/pandamstyle-agent',
        ['audit.compute', '--owner', 'attach', '--project', rootDir, '--rev', 'session', '--check']);
      assert.equal(audit.stderr, '');
      assert.equal(audit.stdout, JSON.stringify(computed) + '\\n');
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
`;

const TYPES = `
import type { ProjectSession } from '@pandamstyle/compiler';
import { startOwnerBridge } from '@pandamstyle/compiler/agent';
import type { CheckOutput as OwnerCheckOutput } from '@pandamstyle/compiler/agent';
import { AGENT_PROTOCOL_VERSION, createWorkspaceBinding, prepareAuditStep } from '@pandamstyle/compiler/agent/client';
import type { CheckOutput, OperationInputs } from '@pandamstyle/compiler/agent/client';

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

export async function audit(projectDir: string, rev: OperationInputs['audit.compute']['rev']) {
  const workspace = createWorkspaceBinding({ projectDir });
  const capability = workspace.mintCapability({ grants: ['consult'] });
  const prepared = await prepareAuditStep(workspace, {
    protocolVersion: 1, operation: 'audit.compute', input: { rev },
  }, { capability });
  if (prepared.next === null) return prepared.envelope.result;
  const result = await workspace.dispatch(prepared.next, { capability });
  return result.result?.audit;
}

export type Result = CheckOutput;
export const fromOwner = (output: OwnerCheckOutput): CheckOutput => output;
export const fromClient = (output: CheckOutput): OwnerCheckOutput => output;
`;

const testOnLinux = process.platform === 'linux' ? test : test.skip;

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
      execFileSync(process.execPath, ['--input-type=module', '-'], {
        input: CONSUMER,
        cwd: root,
        env: { ...process.env, XDG_RUNTIME_DIR: runtime },
        timeout: 30000,
      });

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
