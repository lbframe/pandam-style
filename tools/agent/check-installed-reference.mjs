/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  assertNoRepositoryLeak,
  assertTarballContents,
  packOne,
  requireSuccess,
} from '../pms/package-qualification.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const PACKAGES = [
  '@pandamstyle/core',
  '@pandamstyle/compiler',
  '@pandamstyle/agent',
];
const FIXTURES = join(REPO, 'packages/compiler/__tests__/pandamstyle/fixtures');

export async function withInstalledAgent(run) {
  const scratch = await mkdtemp(join(tmpdir(), 'pms-ref-'));
  try {
    const cwd = join(scratch, 'consumer');
    await mkdir(cwd);
    await writeFile(join(cwd, 'package.json'), '{"private":true}\n');
    const packages = PACKAGES.map((name) => {
      const pack = packOne(
        name,
        join(scratch, name.split('/')[1]),
        'first',
        [],
      );
      assertTarballContents(name, pack.inventory);
      return pack;
    });
    requireSuccess(
      'npm',
      [
        'install',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        ...packages.map(({ archive }) => archive),
      ],
      { cwd },
    );
    const graph = assertNoRepositoryLeak(cwd, REPO, PACKAGES);
    assert.deepEqual(
      graph.packages
        .filter(({ name }) => name.startsWith('@pandamstyle/'))
        .map(({ realpath }) => realpath)
        .sort(),
      Object.values(graph.installedPandamStyleRealpaths).sort(),
      'The agent dependency closure must use only the local PandamStyle tarballs',
    );
    const lock = JSON.parse(
      await readFile(join(cwd, 'package-lock.json'), 'utf8'),
    );
    for (const { manifest, entry } of packages) {
      assert.equal(
        lock.packages[`node_modules/${manifest.name}`].integrity,
        entry.integrity,
        manifest.name,
      );
    }

    await mkdir(join(cwd, 'project'));
    for (const path of ['package.json', 'src']) {
      await cp(join(FIXTURES, 'valid', path), join(cwd, 'project', path), {
        recursive: true,
      });
    }
    await cp(
      join(FIXTURES, '_shared/design.pms.config.mjs'),
      join(cwd, 'design.mjs'),
    );
    for (const path of [
      'installed-reference-probe.mjs',
      'operation-catalog.mjs',
      'workflows.mjs',
    ]) {
      await cp(new URL(path, import.meta.url), join(cwd, path));
    }
    return await run(cwd);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export function checkInstalledReference(cwd) {
  return requireSuccess(process.execPath, ['installed-reference-probe.mjs'], {
    cwd,
    timeout: 120000,
    env: { NODE_OPTIONS: '', XDG_RUNTIME_DIR: join(cwd, '..', 'runtime') },
  }).stdout;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  withInstalledAgent(checkInstalledReference).then(
    (output) => process.stdout.write(output),
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    },
  );
}
