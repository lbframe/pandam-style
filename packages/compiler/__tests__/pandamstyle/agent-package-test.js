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

assert.deepEqual(Object.keys(agent), ['createApplicationCheckCollector', 'startOwnerBridge']);
await assert.rejects(import('@pandamstyle/compiler/lib/agent.mjs'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
const rootDir = path.resolve('valid');
const session = createProjectSession({ rootDir, definition, roots: ['src'] });
try {
  const { revision } = await session.initialize();
  const checks = agent.createApplicationCheckCollector({ session });
  assert.deepEqual(await checks.collect({ checkId: 'typecheck', revision }),
    { status: 'unavailable', reason: 'check-not-declared' });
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
import type { ProjectSession, RevisionIdentity } from '@pandamstyle/compiler';
import { createApplicationCheckCollector, startOwnerBridge } from '@pandamstyle/compiler/agent';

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

export async function collect(session: ProjectSession, revision: RevisionIdentity) {
  const checks = createApplicationCheckCollector({ session,
    checks: [{ id: 'types', kind: 'typecheck' }],
    authorize: ({ check }) => check.id === 'types',
    executor: {
      observe: () => null,
      run: ({ write }) => {
        write('stderr', new Uint8Array([0xff]));
        return { observation: null, report: {
          status: 'unavailable', exitCode: null, verdict: null, limitations: ['missing tool']
        } };
      }
    }
  });
  const result = await checks.collect({ checkId: 'types', revision });
  return result.status === 'collected' ? result.assessment.measurement : result.reason;
}
`;

const testOnLinux = process.platform === 'linux' ? test : test.skip;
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
      const installed = path.join(modules, '@pandamstyle/compiler');
      fs.mkdirSync(installed, { recursive: true });
      execFileSync('tar', [
        '-xzf',
        path.join(root, pack.filename),
        '--strip-components=1',
        '-C',
        installed,
      ]);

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
        timeout: 10000,
      });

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
        { cwd: root, timeout: 10000, stdio: 'pipe' },
      );
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  },
  30000,
);
