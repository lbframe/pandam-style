/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the groups of verification steps CI runs in parallel.
 *
 * This is the only list of steps per group. Each group is one CI job, named
 * `pandamstyle-<group>`. The job reads its `PMS_ONLY_STEPS` here, and
 * `join-groups.js` reads here which group owes which step.
 *
 * Usage:
 *   node tools/pms/step-groups.js steps <group>
 *       prints the PMS_ONLY_STEPS value of the group
 *   node tools/pms/step-groups.js record <group> <run directory>
 *       writes group.json, which binds the evidence to its group and to the
 *       GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT that produced it
 */

'use strict';

const fs = require('fs');
const path = require('path');

/** Every group runs these first: each job starts from a clean checkout. */
const SETUP_STEPS = ['install', 'build'];

const STEP_GROUPS = {
  'next-webpack-owner': ['next-webpack-owner'],
  'next-webpack': ['next-webpack'],
  'next-node22': ['next-turbopack-node22'],
  'next-node24': ['next-turbopack-node24'],
  'next-node26': ['next-turbopack-node26'],
  compiler: ['pandamstyle', 'pandamstyle-in-band'],
  // `artifacts` and `donor-closure` read the pilot's work directory, and
  // `donor-closure` reads the output of `artifacts`: the three stay together.
  packages: [
    'pandamstyle-core',
    'semantic-oracle',
    'tooling-tests',
    'pilot',
    'artifacts',
    'donor-closure',
    'package-qualification',
    'rsbuild-qualification',
  ],
};

/**
 * Steps that need the evidence of several groups. No group runs them: they only
 * read files, and `join-groups.js` runs them in the final job. `parts` are the
 * steps whose evidence directories the script takes, in this order.
 */
const JOINED_STEPS = {
  'next-qualification': {
    script: 'join-next-qualification.mjs',
    parts: [
      'next-webpack-owner',
      'next-webpack',
      'next-turbopack-node22',
      'next-turbopack-node24',
      'next-turbopack-node26',
    ],
  },
};

/**
 * Jobs that run no group and that the final job needs for another reason: the
 * `static` job builds the proof matrix. They do not change the joined verdict,
 * because `agent-conformance-verdict.mjs` fails without their evidence.
 */
const OTHER_JOBS = ['static'];

/** The CI job that runs a group. */
function jobFor(group) {
  return `pandamstyle-${group}`;
}

/** Every step a group runs, setup included. */
function stepsFor(group) {
  if (!Object.hasOwn(STEP_GROUPS, group)) {
    throw new Error(
      `unknown step group ${JSON.stringify(group)}; expected one of ` +
        Object.keys(STEP_GROUPS).join(', '),
    );
  }
  return [...SETUP_STEPS, ...STEP_GROUPS[group]];
}

/** Binds a run directory to its group and to the CI run that produced it. */
function recordGroup(group, dir, env = process.env) {
  stepsFor(group);
  const runId = env.GITHUB_RUN_ID;
  const runAttempt = env.GITHUB_RUN_ATTEMPT;
  if (!runId || !runAttempt) {
    throw new Error('GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT are required');
  }
  fs.writeFileSync(
    path.join(dir, 'group.json'),
    JSON.stringify(
      {
        documentKind: 'pandamstyle-step-group',
        group,
        runId,
        runAttempt,
      },
      null,
      2,
    ) + '\n',
  );
}

function main([command, group, dir]) {
  if (command === 'steps' && dir === undefined) {
    console.log(stepsFor(group).join(','));
  } else if (command === 'record' && dir !== undefined) {
    recordGroup(group, dir);
  } else {
    throw new Error(
      'usage: step-groups.js steps <group> | record <group> <dir>',
    );
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = {
  JOINED_STEPS,
  OTHER_JOBS,
  SETUP_STEPS,
  STEP_GROUPS,
  jobFor,
  recordGroup,
  stepsFor,
};
