/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The files that the records of the comparison depend on, with their digests.

import fs from 'node:fs';
import path from 'node:path';
import { here, repo, sha256 } from './build.mjs';
import { PAGES } from './pages.mjs';

// The records themselves, and what only the accounting of the pages uses.
const OTHER = /^(records[/\\].*|accounting(-record|-source)?\.(mjs|v1\.json))$/;

function filesUnder(directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !OTHER.test(path.relative(directory, file)));
}

/** Each input, as `path -> sha256`; an entry of the corpus has its own row. */
export function recordInputs() {
  const corpus = JSON.parse(
    fs.readFileSync(path.join(here, '../corpus/corpus.v1.json'), 'utf8'),
  );
  const fixtures = PAGES.map(({ fixture }) =>
    corpus.fixtures.find((f) => f.id === fixture),
  );
  const files = [
    ...filesUnder(here),
    path.join(here, '../check-references.mjs'),
    path.join(here, '../reference-judge.mjs'),
    path.join(repo, 'tools/pms/engines.mjs'),
    ...fixtures.flatMap((f) => f.inputs.map((i) => path.join(repo, i.path))),
  ];
  return Object.fromEntries(
    [
      ...fixtures.map((f) => [f.id, sha256(JSON.stringify(f))]),
      ...files.map((file) => [
        path.relative(repo, file).split(path.sep).join('/'),
        sha256(fs.readFileSync(file)),
      ]),
    ].sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

export const digestOf = (inputs) => sha256(JSON.stringify(inputs));
