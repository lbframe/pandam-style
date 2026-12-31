/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// CE-14.2: the committed records of the migrated reference pages. The check
// takes neither a build nor a browser; run.mjs, which writes them, does.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const migration = path.resolve(
  __dirname,
  '../../../tests/core-evolution/migration',
);
const committed = path.join(migration, 'records');

const check = (...args) =>
  spawnSync(
    process.execPath,
    [path.join(migration, 'check-record.mjs'), ...args],
    { encoding: 'utf8' },
  );

describe('the records of the migrated reference pages', () => {
  let directory;
  beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-ce150-'));
  });
  afterAll(() => {
    fs.rmSync(directory, { recursive: true });
  });

  function checkChanged(name, change) {
    const copy = fs.mkdtempSync(path.join(directory, 'records-'));
    fs.cpSync(committed, copy, { recursive: true });
    const file = path.join(copy, `${name}.v1.json`);
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    change(record);
    fs.writeFileSync(file, JSON.stringify(record));
    return check(copy);
  }

  test('match this checkout and their own measurements', () => {
    const { status, stderr } = check();
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });

  test.each([
    [
      'an input that changed',
      'inputs',
      (record) => {
        record['tests/core-evolution/migration/src/AppShell.jsx'] = '0';
      },
      'src/AppShell.jsx changed: run run.mjs again',
    ],
    [
      'a page that was judged with other files',
      'notices',
      (record) => {
        record.inputs = '0';
      },
      'notices: made from other files: run it again',
    ],
    [
      'a measurement that contradicts its verdict',
      'app-shell',
      (record) => {
        const row = record.profiles[0].assertions.find(
          (r) => r.id === 'SHELL-L1',
        );
        row.results[0].measured.width = 233;
      },
      'app-shell (desktop-renderer) SHELL-L1: box is not the verdict',
    ],
    [
      'a boundary that forced colors hide',
      'data-grid',
      (record) => {
        const row = record.profiles[0].assertions.find(
          (r) => r.id === 'GRID-A3',
        );
        row.results[0].measured.boundaryPixels.migrated = 0;
      },
      'data-grid (web) GRID-A3: forcedColorsVisible is not the verdict',
    ],
    [
      'an assertion left out',
      'forms',
      (record) => record.profiles[0].assertions.pop(),
      'forms (web): not every assertion of the corpus, once',
    ],
    [
      'an assertion without a verdict',
      'svg-media',
      (record) => {
        const row = record.profiles[0].assertions.find(
          (r) => r.id === 'MEDIA-L4',
        );
        row.results = [];
      },
      'svg-media (web) MEDIA-L4: sameBoxAsReference has no result',
    ],
    [
      'a state left out',
      'rtl-vertical',
      (record) => record.profiles[0].states.pop(),
      'rtl-vertical (web): not every state at every width, once',
    ],
    [
      'a pixel that differs',
      'forms',
      (record) => {
        record.profiles[0].states[0].pixels = 1;
      },
      'forms (web) wide rest: 1 different pixels',
    ],
    [
      'a stylesheet that loads twice',
      'ssr',
      (record) => {
        const [{ migrated }] = record.profiles[0].loads;
        migrated.push(migrated.find((row) => row.kind === 'stylesheet'));
      },
      '/pandamstyle/styles.css: loaded 2 times',
    ],
    [
      'a warning of the hydration',
      'ssr',
      (record) => {
        record.profiles[0].hydration.console.push('error: another text');
      },
      'ssr (web): console: error: another text',
    ],
    [
      'a fault that nothing caught',
      'faults',
      (record) => {
        record.faults[0].caught.states = [];
      },
      'a focus ring is lost: no difference in states',
    ],
    [
      'a box that differs in one engine',
      'engine-webkit',
      (record) => {
        record.engine.pages[0].states[0].boxes.push({
          element: 'main[content]',
          reference: [0, 0, 1, 1],
          migrated: [1, 0, 1, 1],
        });
      },
      'webkit app-shell wide rest: the box of main[content] is 1,0,1,1',
    ],
    [
      'an edit whose output differs from a clean build',
      'compiler',
      (record) => record.session.rows[1].different.push('styles.css'),
      'session, token value: styles.css',
    ],
  ])('refuses %s', (_name, record, change, message) => {
    const { status, stderr } = checkChanged(record, change);
    expect(stderr).toContain(message);
    expect(status).toBe(1);
  });
});
