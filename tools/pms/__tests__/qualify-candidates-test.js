/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const path = require('node:path');
const {
  CANDIDATE_CHECKS,
  readCandidateResults,
} = require('../qualify-candidates');

const repo = path.resolve(__dirname, '../../..');
const results = () => ({
  testResults: Object.entries(CANDIDATE_CHECKS).map(([file, title]) => ({
    name: path.join(repo, file),
    assertionResults: [
      { title: title ?? 'loader proof: one', status: 'passed' },
      { title: 'another test of the suite', status: 'pending' },
    ],
  })),
});

test('the lane check names the tests that proved the version', () => {
  expect(readCandidateResults(results(), repo)).toHaveLength(3);
});

test.each([0, 1, 2])(
  'the lane check refuses suite %i when it is skipped, failed, renamed or absent',
  (index) => {
    for (const status of ['pending', 'failed']) {
      const changed = results();
      changed.testResults[index].assertionResults[0].status = status;
      expect(() => readCandidateResults(changed, repo)).toThrow(status);
    }
    const renamed = results();
    renamed.testResults[index].assertionResults.shift();
    expect(() => readCandidateResults(renamed, repo)).toThrow(
      'has no selected test',
    );
    const absent = results();
    absent.testResults.splice(index, 1);
    expect(() => readCandidateResults(absent, repo)).toThrow('did not run');
  },
);
