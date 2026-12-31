/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Makes the folders of the independent migrations (CE-14.3). Each one is
// complete by itself: it has the page of the corpus, a Vite project with the
// packed candidate installed, the documentation in the packages and TASK.md.
//
//   node tests/core-evolution/independent/make.mjs \
//     --archives <output of package-qualification.js --candidate-archives> \
//     --cases <directory for the folders> \
//     --baselines <directory outside of them, for the judge> \
//     [--runner <command of this machine that TASK.md puts before each build>]

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { candidateArchives, must, repo, sha256 } from '../migration/build.mjs';
import { CASES, INSTALLED, filesOf, snapshot } from './cases.mjs';

const { values: given } = parseArgs({
  options: {
    archives: { type: 'string' },
    cases: { type: 'string' },
    baselines: { type: 'string' },
    runner: { type: 'string' },
  },
});

function write(root, files) {
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
}

async function main() {
  const { archives, cases, baselines } = given;
  if ([archives, cases, baselines].includes(undefined))
    throw new Error('--archives, --cases and --baselines are required');
  const roots = Object.keys(CASES).map((name) => path.resolve(cases, name));
  for (const root of roots) {
    if (root.startsWith(repo + path.sep))
      throw new Error('--cases must be outside the repository');
    // A folder can hold the only copy of a run.
    if (fs.existsSync(root)) throw new Error(`${root} exists`);
  }
  const { directory } = await candidateArchives(null, path.resolve(archives));
  const candidate = JSON.parse(
    fs.readFileSync(path.join(archives, 'candidate.v1.json'), 'utf8'),
  );
  const installed = {};
  const first = roots[0];
  for (const root of roots) {
    write(root, filesOf(path.basename(root), given.runner));
    fs.mkdirSync(path.join(root, 'archives'));
    for (const name of INSTALLED) {
      const { file, sha256: wanted } =
        candidate.archives[`@pandamstyle/${name}`];
      const bytes = fs.readFileSync(path.join(directory, file));
      if (sha256(bytes) !== wanted)
        throw new Error(`${file} is not the archive of the candidate`);
      fs.writeFileSync(path.join(root, 'archives', file), bytes);
      installed[`@pandamstyle/${name}`] = { file, sha256: wanted };
    }
    if (root === first)
      await must(
        'npm',
        ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
        { cwd: root },
      );
    else
      for (const name of ['node_modules', 'package-lock.json'])
        fs.cpSync(path.join(first, name), path.join(root, name), {
          recursive: true,
          verbatimSymlinks: true,
        });
  }
  fs.mkdirSync(baselines, { recursive: true });
  for (const root of roots) {
    const name = path.basename(root);
    fs.writeFileSync(
      path.join(baselines, `${name}.json`),
      JSON.stringify({
        case: name,
        candidate: { commit: candidate.commit, archives: installed },
        ...snapshot(root),
      }),
    );
    console.log(root);
  }
}

main().catch((error) => {
  console.error(error.stack);
  process.exit(1);
});
