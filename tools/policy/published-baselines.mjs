/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The earlier compilers that migration-examples.mjs compares with.
//
//   node tools/policy/published-baselines.mjs <new directory>
//
// The published versions come from npm, by the exact versions and integrities of
// the lock files in `baselines/`. The CE-02.1 head was never published: it is
// built from its commit, with the installed dependencies of this repository.
// migration-examples.mjs verifies each of them. Prints the variables that the
// two suites read, one `NAME=value` in each line.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '../..');
const CE021_COMMIT = 'b1b2ab49e22dca5c97d8a4ff715d9e2525ec4905';

const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: ['ignore', 2, 2] });

function published(name, directory) {
  fs.cpSync(path.join(import.meta.dirname, 'baselines', name), directory, {
    recursive: true,
  });
  // The hosts are peers, and no check needs them.
  run(
    'npm',
    ['ci', '--legacy-peer-deps', '--ignore-scripts', '--no-audit', '--no-fund'],
    directory,
  );
  return directory;
}

function ce021(directory) {
  const closure = path.join(directory, 'closure');
  const modules = path.join(closure, 'node_modules');
  fs.mkdirSync(path.join(modules, '@pandamstyle'), { recursive: true });
  const archive = path.join(directory, 'source.tar');
  run(
    'git',
    [
      'archive',
      `--output=${archive}`,
      CE021_COMMIT,
      'package.json',
      'packages/core',
      'packages/compiler',
      'tests/fixtures',
      'tests/support',
    ],
    REPO,
  );
  run('tar', ['-xf', archive, '-C', closure], REPO);
  const installed = path.join(REPO, 'node_modules');
  for (const name of fs.readdirSync(installed))
    if (name !== '@pandamstyle')
      fs.symlinkSync(path.join(installed, name), path.join(modules, name));
  for (const name of ['core', 'compiler'])
    fs.symlinkSync(
      path.join(closure, 'packages', name),
      path.join(modules, '@pandamstyle', name),
    );
  run(
    path.join(modules, '.bin/rollup'),
    ['--config', './rollup.config.mjs', '--silent'],
    path.join(closure, 'packages/compiler'),
  );
  fs.writeFileSync(
    path.join(directory, 'candidate.json'),
    `${JSON.stringify({ commit: CE021_COMMIT })}\n`,
  );
  return directory;
}

const [target] = process.argv.slice(2);
assert.ok(target, 'usage: published-baselines.mjs <new directory>');
const root = path.resolve(target);
fs.mkdirSync(path.dirname(root), { recursive: true });
fs.mkdirSync(root);
console.log(
  [
    `PMS_ALPHA1_CLOSURE=${published('alpha1', path.join(root, 'alpha1'))}`,
    `PMS_ALPHA2_CLOSURE=${published('alpha2', path.join(root, 'alpha2'))}`,
    `PMS_CE021_PACK=${ce021(path.join(root, 'ce021'))}`,
  ].join('\n'),
);
