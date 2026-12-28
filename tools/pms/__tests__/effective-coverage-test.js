/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '../../..');
const run = (args) =>
  spawnSync(process.execPath, args, { cwd: REPO, encoding: 'utf8' });

// The measure is made of ES modules, so it runs in its own process. This suite
// puts it in the `tooling-tests` step, which runs after the build.
test('the effective coverage record is fresh and complete (CE-15.0)', () => {
  const check = run(['tools/coverage/cli.mjs', 'effective', '--check']);
  expect({ status: check.status, stderr: check.stderr }).toEqual({
    status: 0,
    stderr: '',
  });
});

test('the measure sees a compiler that emits something else', () => {
  const { status, stdout, stderr } = run([
    '--test',
    'tools/coverage/effective-checks.mjs',
  ]);
  expect({ status, output: status === 0 ? '' : stdout + stderr }).toEqual({
    status: 0,
    output: '',
  });
});
