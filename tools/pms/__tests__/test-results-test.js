/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  DX_SUITES,
  TEST_RUNS,
  WEBPACK_OWNER_SUITE,
  jestTests,
  readTests,
  resultsFile,
  writeTests,
} = require('../test-results');
const { STEP_GROUPS } = require('../step-groups');

const ROOT = path.resolve(__dirname, '../../..');
let scratch;
beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-test-results-'));
});
afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

/** Runs real tests, because the status words are those of the runner. */
function run(file, source, args) {
  fs.writeFileSync(path.join(scratch, file), source);
  return spawnSync(process.execPath, args, {
    cwd: scratch,
    encoding: 'utf8',
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
}

test('Jest: each test with its blocks, and only a real pass is `passed`', () => {
  const report = path.join(scratch, 'report.json');
  run(
    'names-test.js',
    `describe('block', () => {
       test('passes', () => {});
       test('fails', () => { throw new Error('x'); });
       test.skip('is skipped', () => {});
       test.failing('is expected to fail', () => { throw new Error('x'); });
     });
     test.todo('is to do');`,
    [
      path.join(ROOT, 'node_modules/jest/bin/jest.js'),
      ...['--config', JSON.stringify({ rootDir: scratch, testRegex: 'names' })],
      ...['--json', '--outputFile', report],
    ],
  );
  const suite = 'names-test.js';
  expect(
    jestTests(
      JSON.parse(fs.readFileSync(report, 'utf8')),
      fs.realpathSync(scratch),
    ),
  ).toEqual([
    [suite, ['block', 'passes'], 'passed'],
    [suite, ['block', 'fails'], 'failed'],
    [suite, ['block', 'is skipped'], 'pending'],
    [suite, ['block', 'is expected to fail'], 'expected-failure'],
    [suite, ['is to do'], 'todo'],
  ]);
});

test('node --test: each test with its parents, and only a real pass is `passed`', () => {
  const { stdout } = run(
    'names.test.mjs',
    `import test, { describe } from 'node:test';
     describe('block', { concurrency: 2 }, () => {
       test('passes', async (t) => { await t.test('inner', () => {}); });
       test('fails', () => { throw new Error('x'); });
     });
     test('is skipped', { skip: 'why' }, () => {});
     test.todo('is to do');`,
    [
      '--test',
      `--test-reporter=${path.join(ROOT, 'tools/pms/node-test-results.mjs')}`,
      '--test-reporter-destination=stdout',
      'names.test.mjs',
    ],
  );
  const suite = 'names.test.mjs';
  expect(
    stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line)),
  ).toEqual([
    [suite, ['block', 'passes', 'inner'], 'passed'],
    [suite, ['block', 'passes'], 'passed'],
    [suite, ['block', 'fails'], 'failed'],
    [suite, ['block'], 'failed'],
    [suite, ['is skipped'], 'skipped'],
    [suite, ['is to do'], 'todo'],
  ]);
});

test('a run is written once by name, and read back as that run only', () => {
  const tests = [['a-test.js', ['x'], 'passed']];
  expect(readTests(scratch, 'pandamstyle')).toBeNull();
  writeTests(scratch, 'pandamstyle', tests);
  expect(readTests(scratch, 'pandamstyle')).toEqual(tests);
  fs.copyFileSync(
    resultsFile(scratch, 'pandamstyle'),
    resultsFile(scratch, 'dx-runtime'),
  );
  expect(() => readTests(scratch, 'dx-runtime')).toThrow(
    /does not hold the tests of dx-runtime/,
  );
  expect(() => writeTests(scratch, 'other', tests)).toThrow(/unknown run/);
  // A job that died while it wrote its results leaves an empty file.
  const file = resultsFile(scratch, 'pandamstyle');
  fs.writeFileSync(file, '');
  expect(() => readTests(scratch, 'pandamstyle')).toThrow(
    `${file} holds no JSON`,
  );
});

test('each recorded run belongs to a group, and each named suite exists', () => {
  for (const group of Object.values(TEST_RUNS))
    expect(Object.keys(STEP_GROUPS)).toContain(group);
  for (const suite of [...DX_SUITES, WEBPACK_OWNER_SUITE])
    expect([suite, fs.existsSync(path.join(ROOT, suite))]).toEqual([
      suite,
      true,
    ]);
});
