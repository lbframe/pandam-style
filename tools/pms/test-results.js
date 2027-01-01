/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the result of each test of a run, by name.
 *
 * The proof matrix names tests. A log gives counts only, so each run that the
 * matrix reads also writes `tests/<run>.json` in its evidence directory: one
 * `[suite, [...blocks, test], status]` for each test. `join-groups.js` binds
 * that directory to its commit, run and attempt.
 *
 * This file has no dependency: the final CI job reads the results without an
 * install.
 */

'use strict';

const fs = require('fs');
const path = require('path');

/** The runs that record their tests, and the group that uploads each. */
const TEST_RUNS = {
  pandamstyle: 'compiler',
  'pandamstyle-in-band': 'compiler',
  'dx-runtime': 'packages',
  'webpack-owner': 'next-webpack-owner',
};

/** The `node --test` suites of `verify-dx-runtime.mjs`. */
const DX_SUITES = [
  'packages/next/test/semantic-dev/coordinator.test.mjs',
  'packages/next/test/semantic-dev/transport.test.mjs',
  'packages/next/test/semantic-dev/protocol.test.mjs',
  'packages/next/test/semantic-dev/loader.test.mjs',
  'packages/next/test/semantic-dev/source-map.test.mjs',
  'packages/next/test/semantic-dev/removed-options.test.mjs',
  'packages/next/test/semantic-dev/host-errors.test.mjs',
  'packages/next/test/semantic-dev/host-failure.test.mjs',
  'packages/next/test/mixed-revisions.test.mjs',
  'packages/next/test/persistent-cache.test.mjs',
  'packages/next/test/definition-modules.test.mjs',
  'packages/next/test/phase-13-react-compiler-qualification.test.mjs',
  'packages/vite/test/dx-runtime.test.mjs',
  'packages/vite/test/rename-pairing.test.mjs',
  'packages/vite/test/first-scan.test.mjs',
  'packages/vite/test/late-saves.test.mjs',
  'packages/vite/test/refused-edit.test.mjs',
  'packages/vite/test/missed-edits.test.mjs',
  'packages/vite/test/build-findings.test.mjs',
  'packages/vite/test/build-watch.test.mjs',
  'packages/vite/test/library-prefix.test.mjs',
  'packages/vite/test/resource-files.test.mjs',
  'packages/vite/test/design-packages.test.mjs',
  'packages/vite/test/component-packages.test.mjs',
  'packages/vite/test/definition-faults.test.mjs',
  'packages/vite/test/definition-imports.test.mjs',
  'packages/vite/test/definition-loader.test.mjs',
  'packages/vite/test/definition-modules.test.mjs',
  'packages/vite/test/without-hmr.test.mjs',
  'packages/vite/test/without-publication.test.mjs',
  'packages/vite/test/responsive-recipes.test.mjs',
  'packages/vite/test/agent-owner.test.mjs',
  'packages/vite/test/repair-apply.test.mjs',
  'packages/vite/test/extend-apply.test.mjs',
  'packages/vite/test/declared-checks.test.mjs',
  'packages/vite/test/owner-kill.test.mjs',
  'packages/vite/test/operational-workflows.test.mjs',
  'packages/vite/test/standalone-project.test.mjs',
  'packages/rsbuild/test/dx-runtime.test.mjs',
  'packages/rsbuild/test/resource-files.test.mjs',
  'packages/rsbuild/test/design-packages.test.mjs',
  'packages/rsbuild/test/component-packages.test.mjs',
  'packages/rsbuild/test/owner-build.test.mjs',
  'packages/rsbuild/test/build-watch.test.mjs',
  'packages/rsbuild/test/owner-dev.test.mjs',
  'packages/rsbuild/test/superseded-round.test.mjs',
  'packages/rsbuild/test/page-loads.test.mjs',
  'packages/rsbuild/test/persistent-cache.test.mjs',
  'packages/rsbuild/test/definition-modules.test.mjs',
  'packages/rsbuild/test/host-failure.test.mjs',
  'packages/rsbuild/test/repair-apply.test.mjs',
  'packages/rsbuild/test/extend-apply.test.mjs',
  'packages/rsbuild/test/declared-checks.test.mjs',
  'packages/rsbuild/test/owner-kill.test.mjs',
  'packages/rsbuild/test/standalone-project.test.mjs',
  'tools/pms/__tests__/host-css-identity.test.mjs',
  'tools/pms/__tests__/host-pages-reload.test.mjs',
  'tools/pms/__tests__/style-policy.test.mjs',
  'tools/agent/trials.test.mjs',
];

/** The suite that `qualify-next.mjs --webpack-owner` runs. */
const WEBPACK_OWNER_SUITE = 'packages/next/test/webpack-owner.test.js';

const resultsFile = (evidenceDir, run) =>
  path.join(evidenceDir, 'tests', `${run}.json`);

/** The tests of a Jest `--json` report. */
function jestTests(report, repoRoot) {
  return report.testResults.flatMap(({ name, assertionResults }) =>
    assertionResults.map(({ ancestorTitles, title, status, failing }) => [
      path.relative(repoRoot, name).split(path.sep).join('/'),
      [...ancestorTitles, title],
      // Jest gives `passed` to a `test.failing` whose body throws.
      failing ? 'expected-failure' : status,
    ]),
  );
}

function writeTests(evidenceDir, run, tests) {
  if (!Object.hasOwn(TEST_RUNS, run)) throw new Error(`unknown run: ${run}`);
  const file = resultsFile(evidenceDir, run);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ documentKind: 'pandamstyle-test-results', run, tests }) +
      '\n',
  );
}

/** The recorded tests of a run, or null when the run recorded none. */
function readTests(evidenceDir, run) {
  const file = resultsFile(evidenceDir, run);
  if (!fs.existsSync(file)) return null;
  let document;
  try {
    document = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    // An empty or cut file: the parser names no file.
    throw new Error(`${file} holds no JSON: ${error.message}`);
  }
  const { documentKind, run: recorded, tests } = document;
  if (documentKind !== 'pandamstyle-test-results' || recorded !== run)
    throw new Error(`${file} does not hold the tests of ${run}`);
  return tests;
}

module.exports = {
  DX_SUITES,
  TEST_RUNS,
  WEBPACK_OWNER_SUITE,
  jestTests,
  readTests,
  resultsFile,
  writeTests,
};
