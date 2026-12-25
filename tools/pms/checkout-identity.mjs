/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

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

/** The commit and tree of a checkout, refused unless its files are that tree. */
export function cleanCheckoutIdentity(directory, message) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      env: isolatedEnvironment(),
      maxBuffer: 64 * 1024 * 1024,
    }).trim();
  assert.equal(
    git('status', '--porcelain', '--untracked-files=all'),
    '',
    message,
  );
  // `status` says nothing of a file marked assume-unchanged or skip-worktree.
  assert.deepEqual(
    git('ls-files', '-v')
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('H ')),
    [],
    `${message}: Git does not compare these files`,
  );
  const [commit, tree] = git('rev-parse', 'HEAD', 'HEAD^{tree}').split('\n');
  return { commit, tree };
}
