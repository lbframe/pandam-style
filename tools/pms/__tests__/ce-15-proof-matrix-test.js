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
const { pathToFileURL } = require('url');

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
      /E4 is "proved", and its proofs give "accepted limit"/,
    ],
    [
      'an accepted limit that is told as proved, without its gap',
      'CAP-28',
      (record) => {
        record.gaps = [];
        record.classes.E4 = 'proved';
        for (const set of Object.keys(record.sets)) record.sets[set] = 'proved';
      },
      /the accepted limits are not those of the scope decision/,
    ],
    [
      'an accepted limit of another class',
      'CAP-09',
      (record) => {
        record.gaps[0].classes.push('E3');
        record.classes.E3 = 'accepted limit';
      },
      /the accepted limits are not those of the scope decision/,
    ],
    [
      'an accepted limit that no decision accepts',
      'CAP-22',
      (record) => {
        record.gaps = [
          {
            sets: [Object.keys(record.sets)[0]],
            classes: ['E4'],
            state: 'accepted limit',
            missing: 'Something.',
          },
        ];
      },
      /the accepted limits are not those of the scope decision/,
    ],
    [
      'an accepted limit that the record does not name',
      'CAP-02',
      (record) => {
        const [gap] = record.gaps;
        gap.missing = gap.missing.replace('`revert-layer`', 'A keyword');
      },
      /the accepted limit does not say `revert-layer`/,
    ],
    [
      'an accepted limit with another number of pairs',
      'CAP-28',
      (record) => {
        const [gap] = record.gaps;
        gap.missing = gap.missing.replace('56 and 252', '56 and 253');
      },
      /the accepted limit does not say 252/,
    ],
    [
      'an accepted limit without its decision',
      'CAP-09',
      (record) => {
        const [gap] = record.gaps;
        gap.missing = gap.missing.replace(' (#85)', '');
      },
      /the accepted limit does not say Accepted by the scope decision of 2027-01-01 \(#85\)/,
    ],
    [
      'an accepted limit that keeps its capability partial',
      'CAP-02',
      (record) => {
        record.state = 'partial';
      },
      /the state is "partial", and it has to be "proved"/,
    ],
    [
      'an accepted limit of a request',
      'requests',
      (record) => {
        const [one] = Object.values(record.requests);
        one.gaps = [
          {
            classes: one.proofs[0].classes,
            state: 'accepted limit',
            missing: 'Something.',
          },
        ];
      },
      /the scope decision accepts no limit of a request/,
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

  const amended = (record, id) =>
    record.amendments.find((one) => one.id === id);
  changes.push(
    [
      'a diagnostic that no amendment names',
      'amendments.v1',
      (record) => amended(record, 'CONTENT-V1').now.diagnostics.pop(),
      /CONTENT-V1: another diagnostic: .*value:text-wrap\/pretty/,
    ],
    [
      'an amended diagnostic that is missing',
      'amendments.v1',
      (record) =>
        amended(record, 'NOTICES-V1').now.diagnostics.push(
          amended(record, 'CONTENT-V1').now.diagnostics[1],
        ),
      /NOTICES-V1: a missing diagnostic: .*value:break-after\/avoid/,
    ],
    [
      'a diagnostic with one engine less',
      'amendments.v1',
      (record) => amended(record, 'FORMS-V1').now.diagnostics[0].engines.pop(),
      /FORMS-V1: another diagnostic: .*safari, safari_ios/,
    ],
    [
      'an amended place that has another text',
      'amendments.v1',
      (record) => {
        amended(record, 'NOTICES-V1').now.diagnostics[0].place.line -= 1;
      },
      /src\/Notices\.jsx:77 is not "textWrap: 'pretty',"/,
    ],
    [
      'any warning in the place of a list',
      'amendments.v1',
      (record) => {
        amended(record, 'FORMS-V1').now = { accepted: 'with warnings' };
      },
      /FORMS-V1: the new expectation is a list of diagnostics/,
    ],
    [
      'an amended rule twice',
      'amendments.v1',
      (record) => {
        const { rules } = amended(record, 'SSR-C1').now;
        rules.push(rules[0]);
      },
      /SSR-C1: a rule twice: .*route#001/,
    ],
    [
      'an amended state twice',
      'amendments.v1',
      (record) => amended(record, 'SSR-C1').now.states.push('wide rest'),
      /SSR-C1: a state twice: wide rest/,
    ],
    [
      'an amended diagnostic twice',
      'amendments.v1',
      (record) => {
        const { diagnostics } = amended(record, 'NOTICES-V1').now;
        diagnostics.push(diagnostics[0]);
      },
      /NOTICES-V1: a diagnostic twice: .*value:text-wrap\/pretty/,
    ],
    ...[
      ['the record', (record) => record, 'record'],
      ['an amendment', (record) => amended(record, 'FORMS-V1'), 'amendment'],
      [
        'the evidence',
        (record) => amended(record, 'FORMS-V1').evidence,
        'evidence',
      ],
      [
        'a diagnostic',
        (record) => amended(record, 'FORMS-V1').now.diagnostics[0],
        'diagnostic',
      ],
      [
        'a place',
        (record) => amended(record, 'FORMS-V1').now.diagnostics[0].place,
        'place',
      ],
      ['a stylesheet', (record) => amended(record, 'SSR-C1').now, 'stylesheet'],
      ['a rule', (record) => amended(record, 'SSR-C1').now.rules[0], 'rule'],
      ['a cost', (record) => amended(record, 'SSR-C1').now.cost, 'cost'],
    ].map(([name, find, kind]) => [
      `an unknown key of ${name}`,
      'amendments.v1',
      (record) => {
        find(record).atLeast = 1;
      },
      new RegExp(`atLeast is no part of the ${kind}`),
    ]),
    [
      'an amendment without its cost',
      'amendments.v1',
      (record) => {
        delete amended(record, 'SSR-C1').now.cost;
      },
      /SSR-C1: the stylesheet has no cost/,
    ],
    [
      'an evidence that names another record',
      'amendments.v1',
      (record) => {
        amended(record, 'FORMS-V1').evidence.record = 'tests/none.v1.json';
      },
      /FORMS-V1: the evidence is .*forms\.v1\.json, not tests\/none/,
    ],
    [
      'a corpus that is not the corpus',
      'amendments.v1',
      (record) => {
        record.corpus = 'tests/none.v1.json';
      },
      /tests\/none\.v1\.json is not the corpus/,
    ],
    [
      'an amendment that matches nothing',
      'amendments.v1',
      (record) => {
        amended(record, 'FORMS-V1').fixture = 'CE-CORPUS-NOTICES-01';
      },
      /FORMS-V1: CE-CORPUS-NOTICES-01 has no such assertion/,
    ],
    [
      'an amendment of another old expectation',
      'amendments.v1',
      (record) => {
        amended(record, 'FORMS-V1').was.accepted = false;
      },
      /FORMS-V1: the old expectation is not the one of the corpus/,
    ],
    [
      'an amendment that is not on the list',
      'amendments.v1',
      (record) =>
        record.amendments.push({
          ...amended(record, 'FORMS-V1'),
          id: 'FORMS-A5',
        }),
      /FORMS-A5 is not on the list of #606/,
    ],
    [
      'an amendment left out',
      'amendments.v1',
      (record) => record.amendments.pop(),
      /SSR-C1 has no amendment/,
    ],
    [
      'a rule of the second route that is not named',
      'amendments.v1',
      (record) => amended(record, 'SSR-C1').now.rules.pop(),
      /SSR-C1: another rule: .*route#013/,
    ],
    [
      'a state of the second route that is not named',
      'amendments.v1',
      (record) => amended(record, 'SSR-C1').now.states.pop(),
      /SSR-C1: another state: phone hydrated/,
    ],
    [
      'another stylesheet of the second route',
      'amendments.v1',
      (record) => {
        amended(record, 'SSR-C1').now.stylesheet = '/route.css';
      },
      /route\.html loads \/pandamstyle\/styles\.css, not \/route\.css alone/,
    ],
    [
      'amendments that their capability does not name',
      'CAP-45',
      (record) => {
        delete record.amended;
      },
      /what is amended is not what the decision names/,
    ],
    [
      'an amendment of another capability',
      'CAP-09',
      (record) => {
        record.amended = ['FORMS-V1'];
      },
      /what is amended is not what the decision names/,
    ],
  );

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

// The limits that the scope decision of 2027-01-01 accepts (#85). The records
// repeat them, and the compiler and its list of pairs have them.
describe('the accepted limits', () => {
  const PAIRS =
    'packages/compiler/__tests__/pandamstyle/border-cascade-known.v1.json';
  const PAGE = 'docs/architecture/core-evolution-scope-2027-01-01.md';
  const text = (file) => fs.readFileSync(path.join(REPO, file), 'utf8');
  const problemsOf = (inputs) => {
    const { stdout, stderr } = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { limitProblems } from ${JSON.stringify(pathToFileURL(path.join(proofs, 'check.mjs')).href)};
console.log(JSON.stringify(limitProblems(${JSON.stringify(inputs)})));`,
      ],
      { encoding: 'utf8' },
    );
    expect(stderr).toBe('');
    return JSON.parse(stdout);
  };
  const withPairs = (change) => {
    const pairs = JSON.parse(text(PAIRS));
    change(pairs);
    return { pairs };
  };

  test('are those of this checkout', () => {
    expect(problemsOf({})).toEqual([]);
  });

  test.each([
    [
      'one more pair',
      () =>
        withPairs((pairs) =>
          pairs['application-order'].push('border + borderTop | ltr: none'),
        ),
      /has 57 pairs of application-order .* not the 56 accepted ones/,
    ],
    [
      'another pair in the place of an accepted one',
      () =>
        withPairs((pairs) => {
          pairs['legacy-expand-shorthands'][0] =
            'border + borderTop | ltr: none';
        }),
      /has 252 pairs of legacy-expand-shorthands .* not the 252 accepted ones/,
    ],
    [
      'pairs of the default style resolution',
      () =>
        withPairs((pairs) => {
          pairs['property-specificity'] = ['border + borderTop | ltr: none'];
        }),
      /lists application-order, legacy-expand-shorthands, property-specificity, and the accepted limit is for/,
    ],
    [
      'another refused keyword',
      () => ({
        keywords:
          "const CSS_WIDE_UNSUPPORTED = Object.freeze(['revert-layer', 'revert']);",
      }),
      /refuses the keywords revert-layer, revert, and the accepted limit is revert-layer/,
    ],
    [
      'a list of refused keywords that is not found',
      () => ({ keywords: '' }),
      /refuses the keywords \(not found\)/,
    ],
    [
      'a page without the keyword',
      () => ({ page: text(PAGE).replaceAll('`revert-layer`', 'a keyword') }),
      /does not name `revert-layer`/,
    ],
  ])('refuse %s', (_name, inputs, problem) => {
    const problems = problemsOf(inputs());
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(problem);
  });
});

// The amended expectations of the frozen corpus (#606). What the records of the
// migrations do not hold comes from the built compiler.
describe('the amended expectations', () => {
  const committed = path.join(proofs, 'amendments.v1.json');
  const migrated = path.join(proofs, '../migration/records');
  const amendments = (...args) =>
    spawnSync(
      process.execPath,
      [path.join(proofs, 'amendments.mjs'), ...args],
      { encoding: 'utf8' },
    );
  const read = (file, parse = JSON.parse) =>
    parse(fs.readFileSync(file, 'utf8'));
  const problemsOf = (change) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-ce152-'));
    try {
      const records = path.join(directory, 'records');
      fs.cpSync(migrated, records, { recursive: true });
      const file = path.join(directory, 'amendments.v1.json');
      fs.copyFileSync(committed, file);
      const changed = (target, edit) => {
        const record = read(target);
        edit(record);
        fs.writeFileSync(target, JSON.stringify(record));
      };
      change({
        amendment: (id, edit) =>
          changed(file, ({ amendments: all }) =>
            edit(all.find((one) => one.id === id).now),
          ),
        page: (name, edit) =>
          changed(path.join(records, `${name}.v1.json`), edit),
      });
      const { status, stderr } = amendments(file, records);
      expect(status).toBe(1);
      return stderr;
    } finally {
      fs.rmSync(directory, { recursive: true });
    }
  };

  test('are what the built compiler does, and nothing else', () => {
    const { status, stderr } = amendments();
    expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
  }, 60000);

  test('refuse another property, value, condition, place or rule', () => {
    const stderr = problemsOf(({ amendment }) => {
      amendment('FORMS-V1', ({ diagnostics: [one] }) => {
        one.property = 'color';
      });
      amendment('NOTICES-V1', ({ diagnostics: [one] }) => {
        // The other value of the same property, on its own line.
        Object.assign(one.place, { line: 72, text: "textWrap: 'balance'," });
      });
      amendment('CONTENT-V1', ({ diagnostics: [marker, heading] }) => {
        marker.value = '700';
        heading.conditions = [];
      });
      amendment('SSR-C1', ({ rules }) => {
        rules[5].css = ['.x { max-width: var(--x) /* 421px */ }'];
      });
    });
    expect(stderr).toMatch(/FORMS-V1: a missing place: .*"property":"color"/);
    expect(stderr).toMatch(
      /NOTICES-V1: another diagnostic without src\/Notices\.jsx:72: value:text-wrap\/pretty/,
    );
    expect(stderr).toMatch(/CONTENT-V1: a missing place: .*"value":"700"/);
    expect(stderr).toMatch(
      /CONTENT-V1: a missing place: .*"value":"avoid","conditions":\[\]/,
    );
    expect(stderr).toMatch(
      /<section> \.settings-panel has not route#006: \.x \{ max-width: var\(--x\) \/\* 421px/,
    );
  }, 60000);

  test('miss each declaration of the second route that its elements lose', () => {
    // Seven of the thirteen are also declarations of the first route.
    const rows = read(path.join(migrated, '../accounting.v1.json'))
      .pages.flatMap((page) => page.rows)
      .filter(({ id }) => id.includes('-SSR-01:route#'));
    const edits = rows.map(({ at: [place] }) => {
      const [file, line] = place.split(':');
      const source = read(path.join(migrated, '..', file), String).split('\n');
      const text = source[line - 1].trim();
      // The hint has its whole style on one line.
      const style = /\{.*\}/.exec(text)?.[0];
      return {
        file,
        line: Number(line),
        from: style ?? text,
        to: style == null ? '' : '{}',
      };
    });
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { measureAmendments } = await import(${JSON.stringify(path.join(proofs, 'amendments.mjs'))});
        const [record, edits] = process.argv.slice(1).map((text) => JSON.parse(text));
        const found = [];
        for (const edit of edits) found.push(await measureAmendments(record, [edit]));
        process.stdout.write(JSON.stringify(found));`,
        JSON.stringify({
          amendments: read(committed).amendments.filter(
            ({ id }) => id === 'SSR-C1',
          ),
        }),
        JSON.stringify(edits),
      ],
      { encoding: 'utf8' },
    );
    expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
    const found = JSON.parse(stdout).map((problems) => [
      ...new Set(problems.map((one) => /route#\d+/.exec(one)?.[0] ?? one)),
    ]);
    const hint = ['route#012', 'route#013'];
    expect(rows).toHaveLength(13);
    expect(found).toEqual(
      rows.map(({ id }) => {
        const own = id.split(':')[1];
        return hint.includes(own) ? hint : [own];
      }),
    );
  }, 60000);

  test('refuse the records of a page that does something else', () => {
    const rowOf = ({ profiles }, id) =>
      profiles[0].assertions.find((one) => one.id === id);
    const stderr = problemsOf(({ page }) => {
      page('forms', (record) => {
        const { measured } = rowOf(record, 'FORMS-V1').results[0];
        measured.diagnostics.push('warning PMS_OTHER: Another one.');
      });
      page('notices', (record) => {
        rowOf(record, 'NOTICES-V1').status = 'pass';
      });
      page('content', (record) => {
        rowOf(record, 'CONTENT-V1').results[1].ok = false;
      });
      page('ssr', (record) => {
        const { states } = record.profiles[0];
        states.findLast(({ show }) => show === 'route.html').styles = 1;
        rowOf(record, 'SSR-C1').results[0].ok = false;
      });
      page('data-grid', ({ summary }) => {
        summary[0].failing.push('GRID-A3');
      });
    });
    for (const problem of [
      'FORMS-V1: another diagnostic: warning PMS_OTHER: Another one.',
      'NOTICES-V1: the record passes it: there is nothing to amend',
      'CONTENT-V1: the record fails for something else than a diagnostic',
      'SSR-C1: the record fails for something else than the place of the rules',
      'SSR-C1: route.html is not its reference: phone hydrated',
      'GRID-A3 fails, and is not amended',
    ])
      expect(stderr.split('\n')).toContain(problem);
  }, 60000);
});
