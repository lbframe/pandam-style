/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const semver = require('semver');
const { REPO, RULES, workTree } = require('../../guardrails/repository-rules');

const tree = workTree();

test.each(Object.keys(RULES))('%s', (name) => {
  const { find, fix } = RULES[name];
  const findings = find(tree);
  if (findings.length !== 0)
    throw new Error(`${name}:\n  ${findings.join('\n  ')}\n${fix}`);
});

test('each package reads the version of a dependency that it declares', () => {
  // Yarn can put another major at the root when a tool of the workspace needs it.
  const wrong = [];
  for (const directory of JSON.parse(tree.read('package.json')).workspaces) {
    const { dependencies, devDependencies } = JSON.parse(
      tree.read(`${directory}/package.json`),
    );
    for (const [name, range] of Object.entries({
      ...dependencies,
      ...devDependencies,
    })) {
      const manifest = [path.join(REPO, directory), REPO]
        .map((root) => path.join(root, 'node_modules', name, 'package.json'))
        .find((file) => fs.existsSync(file));
      const version =
        manifest && JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
      if (!semver.satisfies(version, range, { includePrerelease: true }))
        wrong.push(`${directory}: ${name} ${version}, declared ${range}`);
    }
  }
  expect(wrong).toEqual([]);
});
