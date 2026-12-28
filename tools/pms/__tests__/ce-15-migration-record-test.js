/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// CE-15.0: the committed record of the migrated reference pages. The check
// takes neither a build nor a browser; run.mjs, which writes the record, does.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const migration = path.resolve(
  __dirname,
  '../../../tests/core-evolution/migration',
);
const committed = path.join(migration, 'record.v1.json');

const check = (...args) =>
  spawnSync(
    process.execPath,
    [path.join(migration, 'check-record.mjs'), ...args],
    { encoding: 'utf8' },
  );

describe('the record of the migrated reference pages', () => {
  let directory;
  beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-ce150-'));
  });
  afterAll(() => {
    fs.rmSync(directory, { recursive: true });
  });

  function checkChanged(change) {
    const record = JSON.parse(fs.readFileSync(committed, 'utf8'));
    change(record);
    const file = path.join(directory, 'record.json');
    fs.writeFileSync(file, JSON.stringify(record));
    return check(file);
  }

  test('matches this checkout and its own measurements', () => {
    const { status, stderr } = check();
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });

  test.each([
    [
      'an input that changed',
      (record) => {
        record.inputs.files['tests/core-evolution/migration/src/AppShell.jsx'] =
          '0';
      },
      'src/AppShell.jsx changed: run run.mjs again',
    ],
    [
      'a measurement that contradicts its verdict',
      (record) => {
        const row = record.pages[0].assertions.find((r) => r.id === 'SHELL-L1');
        row.results[0].measured.width = 233;
      },
      'app-shell (desktop-renderer) SHELL-L1: box is not the verdict',
    ],
    [
      'an assertion left out',
      (record) => record.pages[2].assertions.pop(),
      'forms (web): not every assertion of the corpus, once',
    ],
    [
      'a pixel that differs',
      (record) => {
        record.pages[2].states[0].pixels = 1;
      },
      'forms (web) wide rest null: different',
    ],
    [
      'an edit whose output differs from a clean build',
      (record) => record.session.rows[1].different.push('styles.css'),
      'session, token value: styles.css',
    ],
  ])('refuses %s', (_name, change, message) => {
    const { status, stderr } = checkChanged(change);
    expect(stderr).toContain(message);
    expect(status).toBe(1);
  });
});
