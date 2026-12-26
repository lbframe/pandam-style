/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - one candidate and one simulated repair on a lane's own Node.
 *
 * The compiler group runs the complete candidate suites on Node 22.22.0. The
 * Node 24 and Node 26 lanes run this selection with the runtime they installed.
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const SUITES = 'packages/compiler/__tests__/pandamstyle';
const LOADER_PROOF = 'loader proof: ';
const CANDIDATE_CHECKS = {
  [`${SUITES}/candidate-loader-proof-test.js`]: null,
  [`${SUITES}/candidate-operations-test.js`]:
    'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
  [`${SUITES}/repair-operations-test.js`]:
    'a simulation keeps a resolved repair for its binding and changes neither the owner nor the disk',
};

/**
 * The names of the tests that ran. A suite that skips itself on this Node, a
 * renamed test and a failed one each throw: none of them proves the version.
 */
function readCandidateResults(results, repo) {
  const passed = [];
  for (const [file, title] of Object.entries(CANDIDATE_CHECKS)) {
    const suite = results.testResults.find(
      ({ name }) => path.relative(repo, name) === file,
    );
    assert(suite != null, `${file} did not run`);
    const selected = suite.assertionResults.filter(({ title: name }) =>
      title === null ? name.startsWith(LOADER_PROOF) : name === title,
    );
    assert(selected.length > 0, `${file} has no selected test`);
    for (const { title: name, status } of selected) {
      assert.equal(status, 'passed', `${file}: ${name}`);
      passed.push(name);
    }
  }
  return passed;
}

/** Runs the selection with `runtime` and never throws: the lane records it. */
async function qualifyCandidates(run, repo, runtime) {
  const outputFile = path.join(run.output, 'candidates.json');
  const names = [LOADER_PROOF, ...Object.values(CANDIDATE_CHECKS)];
  try {
    const result = await run.run(
      runtime,
      [
        path.join(repo, 'node_modules/jest/bin/jest.js'),
        '--config',
        path.join(repo, 'jest.config.js'),
        '--ci',
        '--runInBand',
        '--json',
        '--outputFile',
        outputFile,
        '--testNamePattern',
        `^(${names.filter((name) => name !== null).join('|')})`,
        '--runTestsByPath',
        ...Object.keys(CANDIDATE_CHECKS).map((file) => path.join(repo, file)),
      ],
      'candidates',
      { cwd: repo },
    );
    assert.equal(result.code, 0, result.text);
    const passed = readCandidateResults(
      JSON.parse(await fs.readFile(outputFile, 'utf8')),
      repo,
    );
    return { pass: true, passed, elapsedMs: result.elapsedMs };
  } catch (error) {
    return { pass: false, error: { message: error.message } };
  }
}

module.exports = { CANDIDATE_CHECKS, qualifyCandidates, readCandidateResults };
