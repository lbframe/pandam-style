/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Every project fixture builds with its own host before an agent touches it
// (#446). Each one is copied, gets the packages of this checkout and its pinned
// host, and runs its own `build` script. No model, no container.
// Needs the built compiler (`yarn build`) and the registry. The copies are
// removed at the end.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { after, before, describe, test } from 'node:test';
import { loadCorpus } from '../../src/corpus.mjs';
import { CORPUS_ROOT, REPO_ROOT, readJson, writeJson } from '../src/util.mjs';

const SCOPE = '@pandamstyle/';
const PACKAGES = ['compiler', 'core', 'next', 'rsbuild', 'vite'];
// Packages that a fixture needs and does not declare: only its copy here gets
// them. #449 moves this one into the fixture.
const UNDECLARED = {
  'next-turbopack-docs': { '@types/node': '22.20.8' },
};

function npm(args, cwd) {
  const env = {
    ...process.env,
    // Next.js then reports a missing package and does not install it.
    CI: 'true',
    NEXT_TELEMETRY_DISABLED: '1',
    npm_config_update_notifier: 'false',
  };
  return new Promise((resolve, reject) => {
    execFile(
      'npm',
      args,
      { cwd, env, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error == null) return resolve(stdout);
        const output = `${stdout}\n${stderr}`.slice(-3000);
        reject(new Error(`npm ${args[0]} exited ${error.code}:\n${output}`));
      },
    );
  });
}

/** The manifest of a fixture, with the archives in place of the versions. */
function withArchives(manifest, archives) {
  const out = structuredClone(manifest);
  const direct = new Set();
  for (const deps of [out.dependencies, out.devDependencies])
    for (const name of Object.keys(deps ?? {}))
      if (name.startsWith(SCOPE)) {
        assert.ok(archives[name], `${name} is packed`);
        deps[name] = archives[name];
        direct.add(name);
      }
  // The packages depend on each other by version, and the registry has another
  // build of that version.
  if (direct.size > 0)
    out.overrides = Object.fromEntries(
      Object.entries(archives).map(([name, file]) => [
        name,
        direct.has(name) ? `$${name}` : file,
      ]),
    );
  return out;
}

const { fixtures } = loadCorpus(CORPUS_ROOT);

describe(
  'a project fixture builds with its own host',
  { concurrency: 4 },
  () => {
    // Outside the repository: nothing may resolve from its node_modules.
    let root;
    const archives = {};

    before(async () => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-fixture-builds-'));
      for (const dir of PACKAGES) {
        const [{ filename }] = JSON.parse(
          await npm(
            ['pack', '--json', '--ignore-scripts', '--pack-destination', root],
            path.join(REPO_ROOT, 'packages', dir),
          ),
        );
        archives[SCOPE + dir] = `file:${path.join(root, filename)}`;
      }
    });

    // Only the directory that this run created.
    after(() => {
      if (root) fs.rmSync(root, { recursive: true, force: true });
    });

    const build = async (id, projectDir) => {
      const workspace = path.join(root, id);
      fs.cpSync(projectDir, workspace, { recursive: true });
      const file = path.join(workspace, 'package.json');
      const manifest = withArchives(readJson(file), archives);
      manifest.devDependencies = {
        ...manifest.devDependencies,
        ...UNDECLARED[id],
      };
      writeJson(file, manifest);
      await npm(
        ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
        workspace,
      );
      fs.copyFileSync(path.join(projectDir, 'package.json'), file);
      await npm(['run', 'build'], workspace);
    };

    for (const [id, { projectDir }] of fixtures)
      test(id, () => build(id, projectDir));
  },
);
