/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the compiler suites, in two verification steps.
 *
 * Usage:
 *   node tools/pms/run-compiler-tests.js parallel   every suite not named below
 *   node tools/pms/run-compiler-tests.js in-band    the suites named below
 *
 * A suite is named below when what it observes depends on when things happen:
 * it asserts or records an elapsed time, waits a fixed time for another process
 * or connection to settle, or sends signals to a process it started, itself or
 * in a helper module. Another suite running at the same time could change its
 * result, so it runs alone.
 *
 * Both steps start from the same inventory, so a new suite runs in `parallel`
 * and no suite can be in neither step.
 *
 * With PMS_OUT_DIR, which `verify-pms.sh` sets, a step also records the result of
 * each test there: see `test-results.js`.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { PROVIDER_GUARD } = require('./provider-guard');
const { jestTests, writeTests } = require('./test-results');

const WORKERS = 3;
const SUITES = 'packages/compiler/__tests__';
const IN_BAND_SUITES = [
  'agent-apply-refusals-test.js',
  'agent-audit-io-test.js',
  'agent-audit-test.js',
  'agent-bridge-attack-test.js',
  'agent-bridge-bounds-test.js',
  'agent-bridge-close-test.js',
  'agent-bridge-flow-test.js',
  'agent-bridge-placement-test.js',
  'agent-bridge-process-test.js',
  'agent-bridge-test.js',
  'agent-checks-test.js',
  'agent-cli-test.js',
  'agent-client-sdk-test.js',
  'agent-discover-test.js',
  'agent-discovery-test.js',
  'agent-extension-test.js',
  'agent-install-test.js',
  'agent-long-run-test.js',
  'agent-long-session-test.js',
  'agent-mcp-test.js',
  'agent-operation-refusals-test.js',
  'agent-package-test.js',
  'agent-publish-test.js',
  'agent-result-test.js',
  'agent-standalone-test.js',
  'candidate-operations-test.js',
  'candidate-worker-jobs-test.js',
  'cascade-test.js',
  'declared-checks-test.js',
  'design-packages-test.js',
  'phase-6-design-system-test.js',
  'verified-repairs-test.js',
  'repair-apply-operation-test.js',
  'repair-operations-test.js',
  'focus-treatment-test.js',
  'global-rules-cascade-test.js',
  'keyframes-test.js',
  'motion-render-test.js',
  'planned-properties-render-test.js',
  'resource-files-test.js',
  'responsive-render-test.js',
  'scroll-geometry-test.js',
  'selective-render-test.js',
  'selectors-test.js',
  'session-without-publication-test.js',
  'typography-render-test.js',
].map((name) => `${SUITES}/pandamstyle/${name}`);

/** The tracked suites and those on disk, as paths from the repository root. */
function compilerSuites(repoRoot) {
  const git = spawnSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      `${SUITES}/pandamstyle`,
      `${SUITES}/engine-absorption-test.js`,
    ],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  if (git.error) throw git.error;
  if (git.status !== 0) {
    throw new Error('COMPILER_INVENTORY_FAILED: cannot list the suites');
  }
  return [...new Set(git.stdout.split('\0'))]
    .filter((file) => file.endsWith('-test.js'))
    .sort();
}

/** The suites of each step. They are disjoint and cover the inventory. */
function partition(suites) {
  const missing = IN_BAND_SUITES.filter((file) => !suites.includes(file));
  if (missing.length !== 0) {
    throw new Error(`COMPILER_SUITE_MISSING: ${JSON.stringify(missing)}`);
  }
  return {
    parallel: suites.filter((file) => !IN_BAND_SUITES.includes(file)),
    'in-band': suites.filter((file) => IN_BAND_SUITES.includes(file)),
  };
}

function runCompilerTests(repoRoot, mode) {
  const steps = partition(compilerSuites(repoRoot));
  if (!Object.hasOwn(steps, mode)) {
    throw new Error('usage: run-compiler-tests.js parallel | in-band');
  }
  const expected = steps[mode];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-compiler-tests-'));
  try {
    const outputFile = path.join(scratch, 'results.json');
    const result = spawnSync(
      process.execPath,
      [
        // Jest gives these options to its workers too.
        ...PROVIDER_GUARD,
        path.join(repoRoot, 'node_modules/jest/bin/jest.js'),
        '--config',
        path.join(repoRoot, 'jest.config.js'),
        '--ci',
        mode === 'parallel' ? `--maxWorkers=${WORKERS}` : '--runInBand',
        '--json',
        '--outputFile',
        outputFile,
        '--runTestsByPath',
        ...expected.map((file) => path.join(repoRoot, file)),
      ],
      { cwd: repoRoot, stdio: 'inherit' },
    );
    if (result.error) throw result.error;
    const report = fs.existsSync(outputFile)
      ? JSON.parse(fs.readFileSync(outputFile, 'utf8'))
      : null;
    if (report != null && process.env.PMS_OUT_DIR) {
      writeTests(
        process.env.PMS_OUT_DIR,
        mode === 'parallel' ? 'pandamstyle' : 'pandamstyle-in-band',
        jestTests(report, repoRoot),
      );
    }
    if (result.status !== 0 || report == null) return result.status || 1;
    const executed = report.testResults
      .map(({ name }) => path.relative(repoRoot, name))
      .sort();
    if (JSON.stringify(executed) !== JSON.stringify(expected)) {
      throw new Error(
        'COMPILER_EXECUTION_INCOMPLETE: Jest did not run the intended suites',
      );
    }
    return 0;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    process.exitCode = runCompilerTests(
      path.resolve(__dirname, '../..'),
      process.argv[2],
    );
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

module.exports = { IN_BAND_SUITES, compilerSuites, partition };
