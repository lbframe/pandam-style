/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// CE-14.1: the committed accounting of the ten reference pages. The check
// takes neither a build nor a browser; accounting.mjs, which writes it, does.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const migration = path.resolve(
  __dirname,
  '../../../tests/core-evolution/migration',
);
const committed = path.join(migration, 'accounting.v1.json');

const check = (...args) =>
  spawnSync(
    process.execPath,
    [path.join(migration, 'accounting-record.mjs'), ...args],
    { encoding: 'utf8' },
  );
const page = (record, name) =>
  record.pages.find((p) => p.documents.some((d) => d.page === name));

test('the weight of `:where()` is nothing, as in a browser', () => {
  const { stdout } = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `import { specificity } from ${JSON.stringify(
        pathToFileURL(path.join(migration, 'accounting-cascade.mjs')).href,
      )};
       console.log(JSON.stringify([
         '.x.x:where(.m[aria-selected="true"] *):not(#a)',
         '.x.x:where(.m:hover *):not(#a)',
         '.x:is(.m[lang], b)',
       ].map(specificity)));`,
    ],
    { encoding: 'utf8' },
  );
  expect(JSON.parse(stdout)).toEqual([
    [1, 2, 0],
    [1, 2, 0],
    [0, 3, 0],
  ]);
});

describe('the accounting of the ten reference pages', () => {
  let directory;
  beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-ce141-'));
  });
  afterAll(() => {
    fs.rmSync(directory, { recursive: true });
  });

  test('is the one of this checkout, with each declaration once', () => {
    const { status, stderr } = check();
    expect(stderr).toBe('');
    expect(status).toBe(0);
    const { totals } = JSON.parse(fs.readFileSync(committed, 'utf8'));
    expect(totals.all.declarations).toBe(840);
  });

  test.each([
    ...[
      'src/Content.jsx',
      'design.pages.js',
      'design.pandamstyle.config.js',
      '../corpus/fixtures/content/reference.css',
    ].map((file) => [
      `another ${file}`,
      (record) => {
        const name = path.posix.join('tests/core-evolution/migration', file);
        expect(record.inputs).toHaveProperty([name]);
        record.inputs[name] = '0';
      },
      `${path.posix.basename(file)} changed: run accounting.mjs again`,
    ]),
    [
      'a declaration left out',
      (record) => page(record, 'content').rows.pop(),
      'CE-CORPUS-CONTENT-01: not every declaration, once',
    ],
    [
      'a gap that is called expressed',
      (record) => {
        const [row] = page(record, 'notices').rows;
        Object.assign(row, { result: 'direct', at: [], css: [] });
      },
      'no source line and no emitted CSS',
    ],
    [
      'a declaration that is missing',
      (record) => {
        page(record, 'notices').rows[0].result = 'missing';
      },
      'CE-CORPUS-NOTICES-01:reference#001 (margin): missing',
    ],
    [
      'a rewrite that is called the same CSS',
      (record) => {
        const row = page(record, 'forms').rows.find((r) => r.rule != null);
        delete row.rule;
        row.result = 'direct';
      },
      'the rewrite is not the one of the rules',
    ],
    [
      'a mutation that was not caught',
      (record) => {
        record.mutations[1].found = null;
      },
      'the record does not show each mutation caught',
    ],
    [
      'a rewrite of `clip` that paints',
      (record) => {
        record.proofs.emptyClip.rewrite.paintedPixels = 1;
      },
      'the rewrite of an empty clip is not proved',
    ],
  ])('refuses %s', (_name, change, message) => {
    const record = JSON.parse(fs.readFileSync(committed, 'utf8'));
    change(record);
    const file = path.join(directory, 'record.json');
    fs.writeFileSync(file, JSON.stringify(record));
    const { status, stderr } = check(file);
    expect(stderr).toContain(message);
    expect(status).toBe(1);
  });
});
