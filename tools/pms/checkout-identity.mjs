/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

/**
 * The caller's environment without what redirects Git to another repository or
 * filters tests: `GIT_DIR`, `GIT_WORK_TREE` and the other `GIT_*` variables,
 * the Node options and the context of a surrounding `node --test`.
 */
export function isolatedEnvironment(environment = process.env) {
  return Object.fromEntries(
    Object.entries(environment).filter(
      ([name]) =>
        !/^GIT_/i.test(name) &&
        !['NODE_OPTIONS', 'NODE_TEST_CONTEXT'].includes(name),
    ),
  );
}

// Ignored files that a build or an installation writes. A package does not ship
// them, except `lib`, which the qualification builds itself.
const GENERATED_RE = /^packages\/[^/]+\/(?:lib|node_modules)\//;

/**
 * The commit and tree of a checkout, refused unless its files are that tree. The
 * content of a `lib` left by an earlier build is not checked here: the reference
 * run is the one of the CI, which starts from a fresh checkout.
 */
export function cleanCheckoutIdentity(directory, message) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      env: isolatedEnvironment(),
      maxBuffer: 64 * 1024 * 1024,
    }).trim();
  const files = (...args) =>
    git('ls-files', ...args)
      .split('\n')
      .filter((line) => line !== '');
  assert.equal(
    realpathSync(git('rev-parse', '--show-toplevel')),
    realpathSync(directory),
    `${message}: it belongs to another repository`,
  );
  assert.equal(
    git('status', '--porcelain', '--untracked-files=all'),
    '',
    message,
  );
  // `status` says nothing of a file marked assume-unchanged or skip-worktree.
  assert.deepEqual(
    files('-v').filter((line) => !line.startsWith('H ')),
    [],
    `${message}: Git does not compare these files`,
  );
  // It also hides what a private or global exclude file names, and what the
  // tracked `.gitignore` names. A package could ship such a file.
  const others = ['--others', '--exclude-per-directory=.gitignore'];
  assert.deepEqual(
    [
      ...files(...others),
      ...files(...others, '--ignored', '--', 'packages').filter(
        (file) => !GENERATED_RE.test(file),
      ),
    ],
    [],
    `${message}: these files are not in the commit`,
  );
  const [commit, tree] = git('rev-parse', 'HEAD', 'HEAD^{tree}').split('\n');
  return { commit, tree };
}
