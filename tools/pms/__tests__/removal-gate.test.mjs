/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Each test puts one fault into an archive and requires that the removal gate
 * names it. The archives are packed from the built files, so run `yarn build`
 * first. The consumer links the dependencies of the workspace: the installation
 * itself is the subject of package-qualification.js.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import qualification from '../package-qualification.js';
import removalGate from '../removal-gate.js';

const { packOne } = qualification;
const {
  PACKAGES,
  checkRemovalGate,
  formatMatrix,
  readInventory,
  runRemovalGate,
} = removalGate;
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const INVENTORY = fs.readFileSync(path.join(REPO, removalGate.INVENTORY));
const testedCommit = 'a'.repeat(40);
const slugOf = (name) => name.split('/')[1];

let root;
let packed;

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-removal-gate-test-'));
  packed = Object.fromEntries(
    PACKAGES.map((name) => [
      name,
      packOne(name, path.join(root, 'packed', slugOf(name)), 'fixture', []),
    ]),
  );
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

/** The six archives, one of them packed again after `change`, installed. */
function candidate(name, change) {
  const directory = fs.mkdtempSync(path.join(root, 'candidate-'));
  const packages = { ...packed };
  if (name) {
    const source = path.join(directory, 'source');
    fs.cpSync(packed[name].packageDir, source, { recursive: true });
    change(source);
    packages[name] = packOne(
      name,
      path.join(directory, 'packed'),
      'fixture',
      [],
      source,
    );
  }
  const consumerDir = path.join(directory, 'consumer');
  const modules = path.join(consumerDir, 'node_modules');
  fs.mkdirSync(path.join(modules, '@pandamstyle'), { recursive: true });
  for (const entry of fs.readdirSync(path.join(REPO, 'node_modules')))
    if (entry !== '@pandamstyle' && entry !== '.bin')
      fs.symlinkSync(
        path.join(REPO, 'node_modules', entry),
        path.join(modules, entry),
      );
  for (const [item, { packageDir }] of Object.entries(packages))
    fs.cpSync(packageDir, path.join(modules, item), { recursive: true });
  return { packages, consumerDir, output: path.join(directory, 'output') };
}

function gate(input, checked = readInventory(INVENTORY)) {
  return runRemovalGate({ ...input, testedCommit, checked });
}

function edit(directory, file, change) {
  const target = path.join(directory, file);
  const text = fs.readFileSync(target, 'utf8');
  const next = change(text);
  assert.notEqual(next, text, `the fault did not change ${file}`);
  fs.writeFileSync(target, next);
}
const manifest = (directory, change) =>
  edit(directory, 'package.json', (text) => {
    const value = JSON.parse(text);
    change(value);
    return JSON.stringify(value);
  });
const append = (directory, file, text) =>
  edit(directory, file, (before_) => `${before_}\n${text}\n`);
const chunk = (directory, prefix) =>
  path.join(
    'lib',
    fs
      .readdirSync(path.join(directory, 'lib'))
      .find((file) => file.startsWith(prefix)),
  );
const withInventory = (change) => {
  const inventory = JSON.parse(INVENTORY);
  change(inventory);
  return () => readInventory(Buffer.from(JSON.stringify(inventory)));
};
const entry = (inventory, id) =>
  inventory.entries.find((item) => item.id === id);

test('the archives of this checkout close the gate, with one row for each entry', () => {
  const input = candidate();
  const report = gate(input);
  const inventory = JSON.parse(INVENTORY);
  assert.equal(report.gate, 'closed');
  assert.deepEqual(report.blocks, []);
  assert.deepEqual(report.failures, []);
  assert.deepEqual(
    report.rows.map(({ id }) => id),
    inventory.entries.map(({ id }) => id),
  );
  assert.deepEqual(Object.keys(report.archives), PACKAGES);
  const lines = formatMatrix(report).trimEnd().split('\n');
  assert.equal(lines.length, inventory.entries.length + PACKAGES.length + 1);
  for (const name of PACKAGES)
    assert(lines.includes(`${name}\t${packed[name].archiveSha256}`));

  const file = path.join(input.output, 'removal-gate.json');
  assert.deepEqual(checkRemovalGate(file, { testedCommit }), report);
  assert.throws(
    () => checkRemovalGate(file, { testedCommit: 'b'.repeat(40) }),
    /report of another commit/,
  );
  // A test does not hide that it was not run here.
  assert(
    report.rows.every(
      ({ observedBy, result }) =>
        (observedBy === 'archive') === (result === 'passed'),
    ),
  );

  const { archive } = report.archives['@pandamstyle/vite'];
  fs.appendFileSync(path.join(input.output, archive), 'changed');
  assert.throws(
    () => checkRemovalGate(file, { testedCommit }),
    /archive changed after the report: @pandamstyle\/vite/,
  );
  // An archive with another content and its own digest contradicts the rows.
  const other = candidate('@pandamstyle/vite', (directory) =>
    append(directory, 'src/index.js', 'console.log("ready");'),
  );
  const { archive: bytes, archiveSha256 } = other.packages['@pandamstyle/vite'];
  fs.copyFileSync(bytes, path.join(input.output, archive));
  report.archives['@pandamstyle/vite'].sha256 = archiveSha256;
  fs.writeFileSync(file, JSON.stringify(report));
  assert.throws(
    () => checkRemovalGate(file, { testedCommit }),
    /the report disagrees with its archives/,
  );
});

const compiler = '@pandamstyle/compiler';
const agent = '@pandamstyle/agent';
const vite = '@pandamstyle/vite';
const next = '@pandamstyle/next';
const API = 'docs/reference/compiler-api.md';

for (const [fault, name, change, message] of [
  [
    'a removed bin',
    compiler,
    (directory) => {
      fs.mkdirSync(path.join(directory, 'bin'));
      fs.writeFileSync(
        path.join(directory, 'bin/pms-build.js'),
        '#!/usr/bin/env node\n',
      );
      manifest(directory, (value) => {
        value.bin = { 'pms-build': './bin/pms-build.js' };
        value.files.push('bin');
      });
    },
    [
      'CLI-pms-build: removed surface is packed: bin @pandamstyle/compiler pms-build',
      'CLI-pms-build: removed surface is packed: file @pandamstyle/compiler bin/pms-build.js',
    ],
  ],
  [
    'a removed export',
    compiler,
    (directory) =>
      append(directory, 'lib/index.mjs', 'export const formatDiagnostic = 1;'),
    [
      'EXP-formatDiagnostic: removed surface is packed: export @pandamstyle/compiler . formatDiagnostic',
      'EXP-formatDiagnostic: removed text is packed: @pandamstyle/compiler lib/index.mjs',
    ],
  ],
  [
    'a removed type',
    compiler,
    (directory) =>
      edit(directory, 'types/index.d.ts', (text) =>
        text.replace(
          'readonly classNamePrefix?: string;',
          '$& readonly debug?: boolean;',
        ),
      ),
    [
      'OPT-engine-debug: removed text is packed: @pandamstyle/compiler types/index.d.ts',
    ],
  ],
  [
    'a removed engine option that is accepted again',
    compiler,
    (directory) =>
      edit(directory, chunk(directory, 'project-'), (text) =>
        text.replace('enableFontSizePxToRem: BOOLEAN,', 'debug: BOOLEAN, $&'),
      ),
    ['OPT-engine-debug: removed option is accepted: engineOptions.debug'],
  ],
  [
    'a removed host option that is accepted again',
    next,
    (directory) =>
      edit(directory, 'src/index.js', (text) =>
        text.replace('if (options.onDiagnostics !== undefined)', 'if (false)'),
      ),
    [
      'OPT-host-callbacks: removed option is accepted: withPandamStyle.onDiagnostics',
    ],
  ],
  [
    'a dead dependency',
    compiler,
    (directory) =>
      manifest(directory, (value) => {
        value.dependencies['@babel/helper-module-imports'] = '^7.25.9';
      }),
    [
      'DEP-helper-module-imports: removed surface is packed: dependency @pandamstyle/compiler @babel/helper-module-imports',
      'dead dependency: @pandamstyle/compiler @babel/helper-module-imports',
    ],
  ],
  [
    'an installed package without an entry',
    vite,
    (directory) =>
      manifest(directory, (value) => {
        value.dependencies.chalk = '*';
      }),
    [
      'no entry of the inventory: dependency @pandamstyle/vite chalk',
      'no entry of the inventory: installed package chalk',
      'dead dependency: @pandamstyle/vite chalk',
    ],
  ],
  [
    'a removed text',
    compiler,
    (directory) =>
      append(
        directory,
        chunk(directory, 'project-'),
        'void "[stylex] dropped";',
      ),
    [
      'OPT-engine-warn: removed text is packed: @pandamstyle/compiler lib/project-',
    ],
  ],
  [
    'a new text for a person',
    vite,
    (directory) =>
      append(
        directory,
        'src/index.js',
        'export const log = () => console.log("ready");',
      ),
    [
      'no entry of the inventory: output @pandamstyle/vite src/index.js console.log 1',
    ],
  ],
  [
    'a second text through a known output',
    next,
    (directory) =>
      append(directory, 'src/cli.js', 'process.stderr.write("Oops");'),
    [
      'OUT-pandamstyle-next-failure: missing: output @pandamstyle/next src/cli.js process.stderr 1',
      'no entry of the inventory: output @pandamstyle/next src/cli.js process.stderr 2',
    ],
  ],
  [
    'an overlay under another name',
    vite,
    (directory) =>
      append(
        directory,
        'src/index.js',
        'export const panel = () => document.createElement("aside");',
      ),
    [
      'no entry of the inventory: output @pandamstyle/vite src/index.js document.createElement 1',
    ],
  ],
  [
    'a terminal color',
    agent,
    (directory) =>
      append(directory, 'src/stage.js', 'export const red = "\\u001b[31m";'),
    ['color code: @pandamstyle/agent src/stage.js'],
  ],
  [
    'a page color',
    vite,
    (directory) =>
      append(
        directory,
        'src/index.js',
        'export const css = `background:#4c1010`;',
      ),
    ['color code: @pandamstyle/vite src/index.js'],
  ],
  [
    'a new export without an entry',
    compiler,
    (directory) => append(directory, 'lib/host.mjs', 'export const extra = 1;'),
    ['no entry of the inventory: export @pandamstyle/compiler ./host extra'],
  ],
  [
    'a new subpath and its file without an entry',
    vite,
    (directory) => {
      fs.writeFileSync(
        path.join(directory, 'src/extra.js'),
        'export const extra = 1;\n',
      );
      manifest(directory, (value) => {
        value.exports['./extra'] = './src/extra.js';
      });
    },
    [
      'no entry of the inventory: export @pandamstyle/vite ./extra extra',
      'no entry of the inventory: file @pandamstyle/vite src/extra.js',
    ],
  ],
  [
    'a missing replacement operation',
    compiler,
    (directory) =>
      edit(directory, 'lib/agent-client.mjs', (text) =>
        text
          .replace(
            'export { AGENT_PROTOCOL,',
            'const WITHOUT = Object.fromEntries(Object.entries(OPERATION_BINDINGS).filter(([name]) => name !== "publish"));\nexport { AGENT_PROTOCOL,',
          )
          .replace(
            ' OPERATION_BINDINGS, PLANNED',
            ' WITHOUT as OPERATION_BINDINGS, PLANNED',
          ),
      ),
    ['CLI-pms-build-success: replacement is missing: operation publish'],
  ],
  [
    'a missing replacement command',
    agent,
    (directory) =>
      manifest(directory, (value) => {
        delete value.bin['pandamstyle-agent'];
      }),
    [
      'CLI-pms-build: replacement is missing: bin @pandamstyle/agent pandamstyle-agent',
      'CLI-pandamstyle-agent: missing: bin @pandamstyle/agent pandamstyle-agent',
    ],
  ],
  [
    'a deleted migration line',
    agent,
    (directory) =>
      edit(directory, API, (text) =>
        text.replace(/^\| `formatDiagnostic` \|.*\n/m, ''),
      ),
    [
      'EXP-formatDiagnostic: migration line is missing: docs/reference/compiler-api.md',
    ],
  ],
  [
    'a removed command that a page still teaches',
    agent,
    (directory) =>
      append(directory, 'docs/agent-use.md', 'Run `pms-build --config a.mjs`.'),
    [
      'CLI-pms-build: removed text is packed: @pandamstyle/agent docs/agent-use.md',
    ],
  ],
])
  test(`refuses ${fault}`, () => {
    const input = candidate(name, change);
    assert.throws(
      () => gate(input),
      (error) => {
        assert.match(error.message, /^removal gate: OPEN, AG-12 blocked:/);
        for (const line of message)
          assert(error.message.includes(line), error.message);
        return true;
      },
    );
    const file = path.join(input.output, 'removal-gate.json');
    const report = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(report.gate, 'open');
    assert.deepEqual(report.blocks, ['AG-12']);
    assert.throws(
      () => checkRemovalGate(file, { testedCommit }),
      /removal gate: OPEN, AG-12 blocked/,
    );
  });

test('a run that did not observe a package is a failure', () => {
  const input = candidate();
  for (const name of PACKAGES) {
    const { [name]: _missing, ...packages } = input.packages;
    assert.throws(
      () => gate({ ...input, packages }),
      /the removal gate needs each package/,
    );
  }
  fs.rmSync(path.join(input.consumerDir, 'node_modules', next), {
    recursive: true,
  });
  assert.throws(() => gate(input), /did not answer the removal gate/);
});

for (const [fault, change, message] of [
  [
    'an entry in flight',
    (inventory) => {
      entry(inventory, 'FLY-134-identifier-limits').decision = 'in-flight';
    },
    /FLY-134-identifier-limits has no decision: in-flight/,
  ],
  [
    'an open removal',
    (inventory) => {
      entry(inventory, 'CLI-pms-build').removal.status = 'open';
    },
    /CLI-pms-build is not closed/,
  ],
  [
    'an unjustified retention',
    (inventory) => {
      entry(inventory, 'EXP-vite').evidence = '';
    },
    /EXP-vite is not justified/,
  ],
  [
    'an entry without a check',
    (inventory) => {
      delete entry(inventory, 'EXP-vite').check;
    },
    /EXP-vite states no way to check it/,
  ],
  [
    'an archive check that looks for nothing',
    (inventory) => {
      delete entry(inventory, 'EXP-vite').ships;
    },
    /EXP-vite names nothing to look for/,
  ],
  [
    'a test that does not exist',
    (inventory) => {
      entry(inventory, 'GEN-css').check.tests[0].text = 'no such assertion';
    },
    /GEN-css names a test that is not in the repository/,
  ],
  [
    'an unobservable entry without a reason',
    (inventory) => {
      entry(inventory, 'WF-ci').check.reason = '';
    },
    /WF-ci does not say why/,
  ],
  [
    'a removal without a migration line or a reason',
    (inventory) => {
      delete entry(inventory, 'HOST-vite-overlay').migration;
    },
    /HOST-vite-overlay has no migration line/,
  ],
  [
    'a surface with two entries',
    (inventory) => {
      entry(inventory, 'EXP-vite').ships.push(
        entry(inventory, 'EXP-rsbuild').ships[0],
      );
    },
    /EXP-rsbuild and EXP-vite claim/,
  ],
])
  test(`refuses an inventory with ${fault}`, () => {
    assert.throws(withInventory(change), message);
  });

test('the counts, the page of the inventory and its tables agree with the entries', () => {
  const { counts, decisions, entries } = JSON.parse(INVENTORY);
  const page = fs.readFileSync(
    path.join(REPO, 'docs/architecture/ag-13.1-surface-inventory.md'),
    'utf8',
  );
  const count = (accept) => entries.filter(accept).length;
  const retained = (kind) =>
    count((item) => item.decision === 'retain' && item.class === kind);
  const observedBy = (by) => count(({ check }) => check.by === by);
  const closed = count(({ removal }) => removal?.status === 'closed');
  assert.deepEqual(counts, {
    total: entries.length,
    retain: count(({ decision }) => decision === 'retain'),
    retainByClass: Object.fromEntries(
      ['agent', 'upstream-transitive', 'legal', 'contributor'].map((kind) => [
        kind,
        retained(kind),
      ]),
    ),
    remove: count(({ decision }) => decision === 'remove'),
    replace: count(({ decision }) => decision === 'replace'),
    notApplicable: count(({ decision }) => decision === 'not-applicable'),
    removal: { closed, open: 0 },
    check: Object.fromEntries(
      ['archive', 'test', 'not-observable'].map((by) => [by, observedBy(by)]),
    ),
  });
  assert.deepEqual(Object.keys(decisions).sort(), [
    'not-applicable',
    'remove',
    'replace',
    'retain',
  ]);

  const between = (start, end) => {
    const from = page.indexOf(`\n## ${start}`);
    const to = page.indexOf(`\n## ${end}`);
    assert(from !== -1 && to > from, `${start} is not before ${end}`);
    return page.slice(from, to);
  };
  const firstCells = (text) =>
    [...text.matchAll(/^\| `([A-Z]+-[\w-]+)` /gm)].map(([, id]) => id);
  const section7 = between('7. Counts', '8. Self-attack');
  for (const [label, value] of [
    ['retain (agent evidence)', retained('agent')],
    ['retain (upstream-transitive)', retained('upstream-transitive')],
    ['retain (legal)', retained('legal')],
    ['retain (contributor)', retained('contributor')],
    ['remove', counts.remove],
    ['replace, then remove', counts.replace],
    ['not applicable', counts.notApplicable],
    ['the archives, in the removal gate', observedBy('archive')],
    ['a named test', observedBy('test')],
    ['nothing in an archive, with the reason', observedBy('not-observable')],
  ])
    assert.equal(
      section7
        .split('\n')
        .find((line) => line.startsWith(`| ${label} `))
        ?.split('|')[2]
        .trim(),
      String(value),
      label,
    );
  const listed = firstCells(between('3. Inventory', '4. Surfaces'));
  const [, only] = section7.split('appear only in the');
  const others = [
    ...only.slice(0, only.indexOf('\n\n')).matchAll(/`([A-Z]+-[\w-]+)`/g),
  ].map(([, id]) => id);
  assert(
    section7.includes(`The data file contains ${entries.length} entries.`),
  );
  assert(section7.includes(`Section 3 lists ${listed.length} entries.`));
  assert.deepEqual(
    [...listed, ...others].sort(),
    entries.map(({ id }) => id).sort(),
  );
  assert.deepEqual(
    firstCells(between('10. Removal record', '11. Removal gate')).sort(),
    entries
      .filter(({ removal }) => removal)
      .map(({ id }) => id)
      .sort(),
  );
});
