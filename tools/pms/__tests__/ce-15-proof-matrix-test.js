/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// CE-15.2 (#84): the proof records of the 48 capabilities. The check takes
// neither a build nor a browser. Each change below is one that a record must
// not survive.

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '../../..');
const proofs = path.join(REPO, 'tests/core-evolution/proofs');

const check = (...args) =>
  spawnSync(process.execPath, [path.join(proofs, 'check.mjs'), ...args], {
    encoding: 'utf8',
  });

describe('the proof records of the core evolution', () => {
  test('match this checkout, its plan and its page', () => {
    const { status, stderr } = check();
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });

  const testOf = (record) => record.proofs.find(({ test }) => test != null);
  const changes = [
    [
      'a test that is not in the file',
      'CAP-04',
      (record) => {
        testOf(record).test += ' too';
      },
      /has no test ".* too"/,
    ],
    [
      'a file that does not exist',
      'CAP-04',
      (record) => {
        testOf(record).file = 'packages/compiler/none-test.js';
      },
      /none-test\.js does not exist/,
    ],
    [
      'a test that is skipped',
      'CAP-43',
      (record) => {
        record.proofs[0] = {
          file: 'packages/vite/test/owner-kill.test.mjs',
          // eslint-disable-next-line no-template-curly-in-string -- the title in the source
          test: 'the owner is killed ${kill.name}: the next one answers for it',
          classes: ['E5'],
          sets: record.proofs[0].sets,
          proves: 'Nothing.',
        };
      },
      /does not run \(skip\)/,
    ],
    [
      'a script that no job of the CI starts',
      'CAP-43',
      (record) => {
        Object.assign(record.proofs[0], {
          file: 'tests/core-evolution/validate-corpus.mjs',
          text: 'import',
        });
      },
      /no job of the CI runs tests\/core-evolution\/validate-corpus\.mjs/,
    ],
    [
      'a text that is only in a comment',
      'CAP-43',
      (record) => {
        record.proofs[0].text = 'Vitest starts no other';
      },
      /has no code "Vitest starts no other"/,
    ],
    [
      'a key that a record has not',
      'CAP-45',
      (record) => {
        record.proofs.find(({ key }) => key != null).key = 'pages.none';
      },
      /has nothing at pages\.none/,
    ],
    [
      'a record that nothing reads',
      'CAP-45',
      (record) => {
        record.proofs.find(({ key }) => key != null).file =
          'tests/core-evolution/profiles.v1.json';
      },
      /profiles\.v1\.json has no reader/,
    ],
    [
      'a class that no proof has',
      'CAP-20',
      (record) => {
        for (const proof of record.proofs)
          proof.classes = proof.classes.filter((one) => one !== 'E3');
        record.proofs = record.proofs.filter(({ classes }) => classes.length);
      },
      /category-grammar-compositional-references E3 has no state/,
    ],
    [
      'a gap that is told as proved',
      'CAP-09',
      (record) => {
        record.classes.E4 = 'proved';
      },
      /E4 is "proved", and its proofs give "partial"/,
    ],
    [
      'a gap that is taken away with its state',
      'CAP-22',
      (record) => {
        record.gaps = [{ ...record.gaps[0], state: 'nearly' }];
      },
      /nearly is no state of a gap/,
    ],
    [
      'a planned set that is left out',
      'CAP-12',
      (record) => {
        delete record.sets['text-wrap-keyword-targets'];
      },
      /every planned set and class has a state/,
    ],
    [
      'a proof of what is deferred',
      'CAP-38',
      (record) => {
        delete record.deferred;
      },
      /only what the scope decision defers/,
    ],
    [
      'something else that is deferred',
      'CAP-17',
      (record) => {
        record.deferred = 'Later.';
      },
      /only what the scope decision defers/,
    ],
    [
      'a pending proof that waits for nothing',
      'CAP-47',
      (record) => {
        record.gaps[0].missing = 'Some day.';
      },
      /a pending gap names #83, #84 or the budgets of January/,
    ],
    [
      'a property that is no longer named',
      'CAP-17',
      (record) => {
        record.properties.notAdmitted.pop();
      },
      /the properties that lack something/,
    ],
    [
      'a property left out that the record does not name',
      'CAP-14',
      (record) => {
        record.leftOut = record.leftOut.replace('`mask-border`, ', '');
      },
      /what the scope decision leaves out is not what it names/,
    ],
    [
      'a property that is missing without a decision',
      'CAP-04',
      (record) => {
        record.leftOut =
          'Left out until Chrome, Firefox and Safari have it, by the scope decision of 2026-12-31 (#601): `order`.';
      },
      /what the scope decision leaves out is not what it names/,
    ],
    [
      'a property left out that keeps its capability partial',
      'CAP-08',
      (record) => {
        record.state = 'partial';
      },
      /the state is "partial", and it has to be "proved"/,
    ],
    [
      'a property that is told as admitted',
      'properties.v1',
      (record) => {
        record.notAdmitted.shift();
      },
      /notAdmitted is not what the catalogue gives/,
    ],
    [
      'a request case left out',
      'requests',
      (record) => {
        delete record.requests['REQ-07'];
      },
      /not every request case, once/,
    ],
  ];

  // One process reads every changed copy: most of its time is the catalogue.
  let refused;
  beforeAll(() => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-ce152-'));
    try {
      const copies = changes.map(([, name, change], index) => {
        const copy = path.join(parent, `copy-${index}`);
        fs.mkdirSync(copy);
        for (const one of fs.readdirSync(proofs))
          if (one.endsWith('.json'))
            fs.copyFileSync(path.join(proofs, one), path.join(copy, one));
        const target = path.join(copy, `${name}.json`);
        const record = JSON.parse(fs.readFileSync(target, 'utf8'));
        change(record);
        fs.writeFileSync(target, JSON.stringify(record));
        return copy;
      });
      refused = check(...copies);
    } finally {
      fs.rmSync(parent, { recursive: true });
    }
  }, 60000);

  test.each(
    changes.map(([name, , , message], index) => [name, index, message]),
  )('refuse %s', (_name, index, message) => {
    expect(refused.status).toBe(1);
    const prefix = `copy-${index}: `;
    const found = refused.stderr
      .split('\n')
      .filter((line) => line.startsWith(prefix));
    expect(found.join('\n')).toMatch(message);
  });

  test('the engine cases that the list of properties names exist', () => {
    // The build of the tooling step: the cases come from the built compiler.
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { engineCases } = await import(${JSON.stringify(
          path.join(REPO, 'tools/pms/engine-cases.mjs'),
        )});
        const profiles = ['pandamstyle:default@1', 'pandamstyle:electron@1'];
        const ids = profiles.flatMap((one) => engineCases(one).cases.map(({ id }) => id));
        process.stdout.write(JSON.stringify(ids));`,
      ],
      { encoding: 'utf8', maxBuffer: 1 << 26 },
    );
    expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
    const ids = new Set(JSON.parse(stdout));
    const { browser } = JSON.parse(
      fs.readFileSync(path.join(proofs, 'properties.v1.json'), 'utf8'),
    );
    expect(Object.values(browser.cases).filter((id) => !ids.has(id))).toEqual(
      [],
    );
  });
});
