/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  IN_BAND_SUITES,
  compilerSuites,
  partition,
} = require('../run-compiler-tests');

const ROOT = path.resolve(__dirname, '../../..');

test('the two steps run every suite Jest finds, each exactly once', () => {
  const suites = compilerSuites(ROOT);
  const steps = partition(suites);
  expect(steps['in-band']).toEqual([...IN_BAND_SUITES].sort());
  expect([...steps.parallel, ...steps['in-band']].sort()).toEqual(suites);
  // What the single in-band run discovered.
  const discovered = JSON.parse(
    execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'node_modules/jest/bin/jest.js'),
        '--listTests',
        '--json',
        path.join(ROOT, 'packages/compiler/__tests__/pandamstyle'),
        path.join(
          ROOT,
          'packages/compiler/__tests__/engine-absorption-test.js',
        ),
      ],
      { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ),
  );
  expect(discovered.map((file) => path.relative(ROOT, file)).sort()).toEqual(
    suites,
  );
});

/** A suite and the helper modules beside it that it names, transitively. */
function withHelpers(file, found = new Set()) {
  if (found.has(file)) return found;
  found.add(file);
  const source = fs.readFileSync(file, 'utf8');
  for (const [, name] of source.matchAll(/['"`/]([\w.-]+)['"`]/g)) {
    for (const extension of ['', '.js', '.mjs', '.cjs']) {
      const helper = path.join(path.dirname(file), name + extension);
      if (
        /\.[cm]?js$/.test(helper) &&
        !helper.endsWith('-test.js') &&
        fs.existsSync(helper)
      )
        withHelpers(helper, found);
    }
  }
  return found;
}

test('a suite that measures time or sends signals runs in band', () => {
  // A clock reading, a process sent a signal, or a fixed wait for something
  // else to settle, in the suite or in one of its helpers.
  const sensitive =
    /(?:Date|performance)\.now\(|hrtime|monitorEventLoopDelay|\.kill\(|killSignal|(?<!jest\.)setTimeout\(|AbortSignal\.timeout\(|Atomics\.wait|\b(?:sleep|tick|settle|delay|wait\w*)\(/;
  expect(
    compilerSuites(ROOT).filter((suite) =>
      [...withHelpers(path.join(ROOT, suite))].some((file) =>
        sensitive.test(fs.readFileSync(file, 'utf8')),
      ),
    ),
  ).toEqual([...IN_BAND_SUITES].sort());
});

test('a renamed or deleted in-band suite is refused', () => {
  expect(() => partition(IN_BAND_SUITES.slice(1))).toThrow(
    /COMPILER_SUITE_MISSING/,
  );
});
