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
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import definition from './_shared/design.pms.config.mjs';
import { createProjectSession } from '@pandamstyle/compiler';
import * as agent from '@pandamstyle/compiler/agent';
import * as client from '@pandamstyle/compiler/agent/client';
import { EXIT_STATUS } from './node_modules/@pandamstyle/agent/src/cli.js';
import { FRAME_SOURCES, parseInvocation } from './node_modules/@pandamstyle/agent/src/invocation.js';

assert.deepEqual(Object.keys(agent), ['startOwnerBridge']);
assert.deepEqual(Object.keys(client), [
  'AGENT_PROTOCOL', 'AGENT_PROTOCOL_VERSION', 'MAX_REQUEST_BYTES',
  'OPERATION_BINDINGS', 'OUTCOMES', 'PLANNED_OPERATIONS', 'REQUEST_FRAME_FIELDS',
  'WORKSPACE_OPERATIONS', 'createWorkspaceBinding', 'internalTransportError',
  'invalidTransportRequest',
]);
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
      await session.compile(revision);
      const input = { rev: revision, changes: candidateChanges() };
      const denied = await workspace.dispatch({
        operation: 'candidate.create', protocolVersion: 1, input,
      }, { capability });
      assert.equal(denied.outcome, 'denied-access');
      assert.equal(denied.failure.reason, 'missing-grant');
      await assertCandidateCli('create', input, denied, 23);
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

const refused = spawnSync(executable, ['discover', '--owner', 'standalone']);
assert.ifError(refused.error);
assert.equal(refused.status, 20);
assert.equal(refused.signal, null);
assert.deepEqual(refused.stderr, Buffer.alloc(0));
assert.deepEqual(refused.stdout, Buffer.from(JSON.stringify(
  client.invalidTransportRequest('schema-enum', ['argv', 'owner']),
) + '\\n'));

const compiler = 'node_modules/@pandamstyle/compiler';
const expected = Buffer.from(JSON.stringify(client.internalTransportError()) + '\\n');
fs.renameSync(compiler, 'compiler-unavailable');
try {
  const failed = spawnSync(executable, ['discover']);
  assert.ifError(failed.error);
  assert.equal(failed.status, 26);
  assert.equal(failed.signal, null);
  assert.deepEqual(failed.stdout, expected);
  assert.deepEqual(failed.stderr, Buffer.from(JSON.stringify({
    log: 'pandamstyle-agent', v: 1, event: 'sdk-load-failed',
    errorClass: 'Error', code: null, frames: [], framesDropped: 0,
  }) + '\\n'));
} finally {
  fs.renameSync('compiler-unavailable', compiler);
}

function candidateChanges() {
  const candidatePath = 'src/page.js';
  const source = fs.readFileSync(path.join(rootDir, candidatePath), 'utf8');
  const tokenStart = source.indexOf('spacing.sm');
  assert(tokenStart >= 0);
  return [{
    kind: 'edit', path: candidatePath,
    expectedSha256: createHash('sha256').update(source).digest('hex'),
    edits: [{ start: tokenStart, end: tokenStart + 'spacing.sm'.length, text: 'spacing.md' }],
  }];
}

async function assertCandidateCli(action, input, envelope, status) {
  const args = [
    'candidate.' + action, '--project', rootDir, '--input', JSON.stringify(input),
  ];
  const { error, stdout, stderr } = await new Promise((resolve) => {
    execFile(executable, args, { encoding: 'buffer' }, (error, stdout, stderr) => {
      resolve({ error, stdout, stderr });
    });
  });
  assert.equal(error?.signal ?? null, null);
  assert.equal(error?.code ?? 0, status, stdout.toString());
  assert.deepEqual(stderr, Buffer.alloc(0));
  assert.deepEqual(stdout, Buffer.from(JSON.stringify(envelope) + '\\n'));
}

async function withCandidateOwner(session, candidateLimits, run) {
  const options = { session, host: 'vite', grants: ['consult', 'simulate'], candidateLimits };
  const workspace = client.createWorkspaceBinding({ projectDir: rootDir });
  let owner;
  try {
    owner = await agent.startOwnerBridge({
      ...options, registry: null, runtimeDir: path.join(rootDir, 'private-option'),
    });
    assert.equal(owner.started, true, JSON.stringify(owner));
    const capability = workspace.mintCapability({ grants: ['consult'] });
    const dispatch = (operation, input) =>
      workspace.dispatch({ operation, protocolVersion: 1, input }, { capability });
    const attached = await dispatch('session.attach', { protocolVersions: [1] });
    assert.equal(attached.outcome, 'success');
    return await run((action, input) => dispatch('candidate.' + action, input), attached.identities);
  } finally {
    try {
      await workspace.dispose();
    } finally {
      if (owner?.started) await owner.close();
    }
    assert.deepEqual(fs.readdirSync(path.join(process.env.XDG_RUNTIME_DIR, 'pandamstyle')), []);
  }
}

async function assertCandidateLimit(dispatch, input, reason, retry) {
  const envelope = await dispatch('create', input);
  assert.equal(envelope.outcome, 'limit-exceeded');
  assert.equal(envelope.failure.reason, reason);
  assert.equal(envelope.failure.stage, 'execution');
  assert.equal(envelope.failure.retry, retry);
  assert.equal(envelope.diagnostics[0].code, 'PMS_LIMIT_EXCEEDED');
  await assertCandidateCli('create', input, envelope, 30);
}

async function assertCandidateRebind(session) {
  const defaults = {
    capacity: 4, concurrency: 1, timeoutMs: 30000, heapMb: 512,
    snapshotBytes: 16 * 1024 ** 2, resultBytes: 8 * 1024 ** 2, idleMs: 600000,
  };
  const limits = {
    capacity: 1, concurrency: 2, timeoutMs: 60000, heapMb: 768,
    snapshotBytes: 32 * 1024 ** 2, resultBytes: 16 * 1024 ** 2, idleMs: 120000,
  };
  const { identities, input, candidateId: previousId } = await withCandidateOwner(
    session, undefined, async (dispatch, identities) => {
      const rev = identities.revision;
      assert.equal((await session.validate(rev)).ok, true);
      const input = { rev, changes: candidateChanges() };
      const created = await dispatch('create', input);
      assert.equal(created.outcome, 'success', JSON.stringify(created));
      assert.deepEqual(created.result.limits, defaults);
      return { identities, input, candidateId: created.result.receipt.candidateId };
    },
  );

  await withCandidateOwner(session, limits, async (dispatch, attached) => {
    assert.deepEqual(attached, identities);
    const old = await dispatch('read', { candidateId: previousId, part: 'summary' });
    assert.equal(old.failure.reason, 'unknown-candidate');
    await assert.rejects(agent.startOwnerBridge({
      session, host: 'vite', grants: ['consult', 'simulate'], candidateLimits: { capacity: 0 },
    }), { name: 'TypeError', message: 'Invalid host candidate limit: capacity' });
    const unauthorized = { ...input, candidateLimits: { capacity: 2 } };
    const invalid = await dispatch('create', unauthorized);
    assert.equal(invalid.outcome, 'invalid-input');
    assert.equal(invalid.failure.reason, 'schema-additional-properties');
    await assertCandidateCli('create', unauthorized, invalid, 20);

    const created = await dispatch('create', input);
    assert.equal(created.outcome, 'success', JSON.stringify(created));
    assert.deepEqual(created.result.limits, limits);
    const { candidateId, changeHash } = created.result.receipt;
    const checked = await dispatch('check', { candidateId, changeHash });
    assert.equal(checked.outcome, 'success', JSON.stringify(checked));
    assert.deepEqual(checked.result.verdict, { ok: true, complete: true });
    const readInput = { candidateId, part: 'summary' };
    const read = await dispatch('read', readInput);
    assert.equal(read.outcome, 'success');
    await assertCandidateCli('read', readInput, read, 0);
    await assertCandidateLimit(dispatch, input, 'candidate-capacity', 'same-request');
    assert.equal((await dispatch('discard', { candidateId })).outcome, 'success');
    assert.equal((await dispatch('create', input)).outcome, 'success');
  });

  await withCandidateOwner(session, { capacity: 4 }, async (dispatch, attached) => {
    assert.deepEqual(attached, identities);
    for (let count = 0; count < defaults.capacity; count++) {
      const created = await dispatch('create', input);
      assert.equal(created.outcome, 'success', JSON.stringify(created));
      assert.deepEqual(created.result.limits, defaults);
    }
    await assertCandidateLimit(dispatch, input, 'candidate-capacity', 'same-request');
  });

  await withCandidateOwner(session, { snapshotBytes: 1 }, async (dispatch, attached) => {
    assert.deepEqual(attached, identities);
    await assertCandidateLimit(dispatch, input, 'snapshot-limit', 'never');
  });
}

if (process.version === 'v22.22.0') {
  const session = createProjectSession({ rootDir, definition, roots: ['src'], outDir: 'generated' });
  try {
    await session.initialize();
    await assertCandidateRebind(session);
  } finally {
    await session.close();
  }
}

assert.deepEqual(Object.keys(EXIT_STATUS).sort(), [...client.OUTCOMES].sort());
const statuses = Object.values(EXIT_STATUS);
assert.equal(new Set(statuses).size, statuses.length);
assert(!statuses.includes(28) && !statuses.includes(29));
`;

const TYPES = `
import type { ProjectSession } from '@pandamstyle/compiler';
import { startOwnerBridge } from '@pandamstyle/compiler/agent';
import type { CheckOutput as OwnerCheckOutput, OwnerBridgeOptions } from '@pandamstyle/compiler/agent';
import { AGENT_PROTOCOL_VERSION, createWorkspaceBinding } from '@pandamstyle/compiler/agent/client';
import type { CandidateCreateOutput, CheckOutput } from '@pandamstyle/compiler/agent/client';

export async function register(session: ProjectSession) {
  const start = startOwnerBridge({
    session, host: 'vite', grants: ['consult', 'simulate'], candidateLimits: { capacity: 1 },
  });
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

// @ts-expect-error Capacity is a number in the public SDK.
export const invalidLimit = (session: ProjectSession) => startOwnerBridge({ session, host: 'vite', candidateLimits: { capacity: '1' } });

type OwnerLimits = Required<NonNullable<OwnerBridgeOptions['candidateLimits']>>;
type ReportedLimits = CandidateCreateOutput['limits'];
export const fromOwnerLimits = (limits: OwnerLimits): ReportedLimits => limits;
export const fromReportedLimits = (limits: ReportedLimits): OwnerLimits => limits;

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
