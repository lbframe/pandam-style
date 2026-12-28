/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../../..');
const RUN = 'ci-1001-2';
const PARTS = ['owner', 'webpack', 'node22', 'node24', 'node26'];
const PACKAGES = {
  '@pandamstyle/core': { sha256: 'a'.repeat(64) },
  '@pandamstyle/next': { sha256: 'b'.repeat(64) },
};
const BROWSER = { product: 'Chrome', version: '1' };
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

let scratch;

// The real join script. The two readers of raw lane evidence have their own
// tests, or run on real evidence only: here they record what they were given.
beforeEach(() => {
  scratch = fs.mkdtempSync(
    // The join reports resolved paths, and TMPDIR can be below a symbolic link.
    path.join(fs.realpathSync(os.tmpdir()), 'pms-next-join-'),
  );
  for (const name of [
    'join-next-qualification.mjs',
    'qualify-next-semantic-dev.mjs',
    'browser.js',
    'is-main.mjs',
    'next-browser-profile.js',
  ]) {
    fs.copyFileSync(
      path.join(ROOT, 'tools/pms', name),
      path.join(scratch, name),
    );
  }
  fs.writeFileSync(
    path.join(scratch, 'next-agent-report.js'),
    `const fs = require('fs');
exports.verifyAgentReport = async (report, directory, lane) => {
  if (!report.pass) throw new Error('agent report rejected');
  fs.appendFileSync(__dirname + '/calls', ['agent', lane.node, directory].join(' ') + '\\n');
};
`,
  );
  fs.writeFileSync(
    path.join(scratch, 'next-semantic-dev-performance.mjs'),
    `import fs from 'node:fs';
import path from 'node:path';
export async function writeSemanticDevPerformance(matrixFile, outputFile) {
  const { lanes } = JSON.parse(fs.readFileSync(matrixFile, 'utf8'));
  for (const { node, reportFile } of lanes)
    fs.appendFileSync(import.meta.dirname + '/calls', ['performance', node,
      path.resolve(path.dirname(matrixFile), reportFile)].join(' ') + '\\n');
  fs.writeFileSync(outputFile, '{}');
  return { pass: true };
}
`,
  );
  writeParts();
});

afterEach(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

const writeJSON = (file, value) => {
  fs.mkdirSync(path.dirname(path.join(scratch, file)), { recursive: true });
  fs.writeFileSync(path.join(scratch, file), JSON.stringify(value));
};
const readJSON = (file) =>
  JSON.parse(fs.readFileSync(path.join(scratch, file), 'utf8'));
const edit = (part, change) => {
  const report = readJSON(`${part}/report.json`);
  change(report);
  writeJSON(`${part}/report.json`, report);
};

const lane = (node) => ({
  node,
  runtimeNode: `v${node}`,
  pass: true,
  reportFile: `node${node.split('.')[0]}/report.json`,
  matrix: {
    pass: true,
    rows: Array.from({ length: 40 }, (_, index) => ({
      id: `T${String(index + 1).padStart(2, '0')}`,
      status: 'PASS',
    })).filter(({ id }) => id !== 'T39'),
  },
  strictProduction: { pass: true, cases: [{}] },
  turbopackAgent: { pass: true },
});

/** The strict webpack regression, with the digest that seals its report. */
function writeStrict(change = () => {}, changeProof = () => {}) {
  const source = {
    pass: true,
    packages: PACKAGES,
    production: Array(5).fill({}),
    dev: Array(20).fill({}),
  };
  change(source);
  writeJSON('webpack/strict-regression-report.json', source);
  const proof = {
    pass: true,
    runId: `strict-webpack-${RUN}`,
    scope: 'pandamstyle-next-external-qualification',
    // The path on the machine that ran the part.
    sourceReport: {
      path: '/another/machine/next-webpack/strict-regression-report.json',
      sha256: sha256(JSON.stringify(source)),
    },
    negativeCases: 10,
    nodeBoundary: {
      minimum: '22.12.0',
      production: 'passed',
      dev: 'startup/render passed',
    },
  };
  changeProof(proof);
  writeJSON('webpack/strict-regression-result.json', proof);
}

function writeParts() {
  const common = { pass: true, runId: RUN, packages: PACKAGES };
  writeJSON('owner/report.json', {
    ...common,
    scope: 'pandamstyle-next-webpack-owner',
    browser: BROWSER,
    webpackOwner: { counts: { testsPassed: 27 } },
  });
  writeJSON('webpack/report.json', {
    ...common,
    scope: 'pandamstyle-next-external-qualification',
    browser: BROWSER,
    phase10Complete: false,
    cssIdentity: { status: 'declaration-equivalent' },
  });
  writeStrict();
  for (const [part, node, required, experimental] of [
    ['node22', '22.22.0', [lane('22.22.0')], []],
    ['node24', '24.21.0', [lane('24.21.0')], []],
    // An experimental lane is recorded and never decides the verdict.
    ['node26', '26.10.0', [], [{ ...lane('26.10.0'), pass: false }]],
  ]) {
    writeJSON(`${part}/report.json`, {
      ...common,
      scope: 'pandamstyle-packed-next-semantic-dev-part',
      startedAt: '2026-01-01T00:00:00Z',
      node,
      joinedRows: ['T39'],
      browser: BROWSER,
      executedSourceSha256: 'c'.repeat(64),
      toolchain: { next: '16.3.8', react: '19.2.8', reactDom: '19.2.8' },
      lanes: required,
      experimentalCompatibility: { lanes: experimental },
    });
  }
}

function join(parts = PARTS, env = { PMS_NEXT_QUALIFICATION_RUN: RUN }) {
  const { status, stdout } = spawnSync(
    process.execPath,
    [
      path.join(scratch, 'join-next-qualification.mjs'),
      path.join(scratch, 'out'),
      ...parts.map((part) => path.join(scratch, part)),
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, PMS_NEXT_QUALIFICATION_RUN: '', ...env },
    },
  );
  return { status, stdout, report: readJSON('out/report.json') };
}

function expectRejected(message, ...args) {
  const { status, report } = join(...args);
  expect(report.error).toMatch(message);
  expect({ status, pass: report.pass, done: report.phase10Complete }).toEqual({
    status: 1,
    pass: false,
    done: false,
  });
}

test('green parts are one qualification of 80 rows', () => {
  const { status, report } = join();
  expect(report.error).toBeUndefined();
  expect(status).toBe(0);
  expect(report).toMatchObject({
    scope: 'pandamstyle-next-external-qualification',
    pass: true,
    phase10Complete: true,
    webpackOwner: { counts: { testsPassed: 27 } },
    turbopack: {
      status: 'qualified',
      semanticDev: { pass: true, totalRows: 80, laneCount: 2 },
    },
  });
  const matrix = readJSON('out/turbopack/report.json');
  for (const { matrix: joined } of [
    ...matrix.lanes,
    ...matrix.experimentalCompatibility.lanes,
  ]) {
    expect(joined.rows.map(({ id }) => id)).toEqual(
      Array.from(
        { length: 40 },
        (_, i) => `T${String(i + 1).padStart(2, '0')}`,
      ),
    );
    expect(joined.rows[38].observations).toMatchObject({
      exactCurrentRun: true,
      packageComparison: { '@pandamstyle/next': { identical: true } },
    });
  }
  expect(matrix.experimentalCompatibility.lanes).toMatchObject([
    { node: '26.10.0', pass: false },
  ]);
  // Both readers of raw evidence got each required lane, where it is now.
  expect(
    fs.readFileSync(path.join(scratch, 'calls'), 'utf8').trim().split('\n'),
  ).toEqual([
    `agent 22.22.0 ${scratch}/node22/node22/turbopack-agent`,
    `agent 24.21.0 ${scratch}/node24/node24/turbopack-agent`,
    `performance 22.22.0 ${scratch}/node22/node22/report.json`,
    `performance 24.21.0 ${scratch}/node24/node24/report.json`,
  ]);
});

test.each(PARTS)('part %s without a report is refused', (part) => {
  fs.rmSync(path.join(scratch, part, 'report.json'));
  expectRejected(/ENOENT/);
});

test.each(PARTS)('part %s that did not pass is refused', (part) => {
  edit(part, (report) => (report.pass = false));
  expectRejected(/false !== true/);
});

test.each(PARTS)('part %s of another run is refused', (part) => {
  edit(part, (report) => (report.runId = 'ci-1001-1'));
  expectRejected(/from another run/);
});

test.each(['owner', 'node22', 'node24', 'node26'])(
  'part %s that tested other packages is refused',
  (part) => {
    edit(
      part,
      (report) =>
        (report.packages['@pandamstyle/next'].sha256 = 'd'.repeat(64)),
    );
    expectRejected(/tested other packages/);
  },
);

test('parts that record no tested package are refused', () => {
  for (const part of PARTS) edit(part, (report) => (report.packages = {}));
  expectRejected(/records no tested package/);
});

test.each([
  ['no counts', (report) => delete report.webpackOwner],
  ['no passed test', (r) => (r.webpackOwner.counts.testsPassed = 0)],
])('an owner part with %s is refused', (_, change) => {
  edit('owner', change);
  expectRejected(/records no passed test/);
});

test.each([
  ['toolchain', (report) => (report.toolchain.next = '16.0.0')],
  ['sources', (report) => (report.executedSourceSha256 = 'd'.repeat(64))],
])('a lane that ran with other %s is refused', (_, change) => {
  edit('node24', change);
  expectRejected(/AssertionError.*\/node24$/m);
});

test.each(['owner', 'node22', 'node24', 'node26'])(
  'part %s that used another browser is refused',
  (part) => {
    edit(part, (report) => (report.browser.version = '2'));
    expectRejected(/version: '2'/);
  },
);

test('without a run identity nothing is joined', () => {
  expectRejected(/PMS_NEXT_QUALIFICATION_RUN is required/, PARTS, {});
});

test.each([
  ['a missing lane', ['owner', 'webpack', 'node22', 'node26']],
  ['one lane twice', ['owner', 'webpack', 'node22', 'node22', 'node26']],
  [
    'the webpack parts swapped',
    ['webpack', 'owner', 'node22', 'node24', 'node26'],
  ],
])('%s is refused', (_, parts) => {
  expectRejected(/Expected values to be strictly (deep-)?equal/, parts);
});

test.each([
  ['a failed row', ({ matrix }) => (matrix.rows[4].status = 'FAIL')],
  [
    'a row that did not run',
    ({ matrix }) => (matrix.rows[4].status = 'NOT RUN'),
  ],
  ['a missing row', ({ matrix }) => matrix.rows.splice(4, 1)],
  ['a repeated row', ({ matrix }) => (matrix.rows[4] = matrix.rows[3])],
  ['an extra row', ({ matrix }) => matrix.rows.push({ id: 'T41' })],
  ['a failed matrix', ({ matrix }) => (matrix.pass = false)],
  ['a failed strict production', (l) => (l.strictProduction.pass = false)],
  ['a failed agent report', (l) => (l.turbopackAgent.pass = false)],
  ['a failed lane', (l) => (l.pass = false)],
  ['a lane that is not required', (l) => (l.node = '26.10.0')],
])('%s in a part that claims to pass is refused', (_, change) => {
  edit('node24', (report) => change(report.lanes[0]));
  expectRejected(/./);
});

test.each([
  ['is not recorded', PARTS, (r) => (r.experimentalCompatibility.lanes = [])],
  ['has no part', PARTS.slice(0, -1), () => {}],
])('an experimental lane that %s is refused', (_, parts, change) => {
  edit('node26', change);
  expectRejected(/AssertionError.*node26|strictly deep-equal/, parts);
});

test('failed rows of the experimental lane pass and are shown', () => {
  edit('node26', ({ experimentalCompatibility: { lanes } }) => {
    lanes[0].matrix.pass = false;
    lanes[0].matrix.rows[4].status = 'FAIL';
    lanes[0].matrix.rows[5].status = 'NOT RUN';
  });
  const { status, stdout, report } = join();
  expect({ status, pass: report.pass }).toEqual({ status: 0, pass: true });
  expect(report.turbopack.experimental).toEqual([
    {
      node: '26.10.0',
      pass: false,
      passedRows: 38,
      failedRows: ['T05'],
      notRunRows: ['T06'],
      strictProduction: true,
      turbopackAgent: true,
    },
  ]);
  expect(stdout).toMatch(
    /^::warning title=Experimental Node 26\.10\.0 lane failed::.*"T05"/m,
  );
});

test('an experimental lane that passed gives no warning', () => {
  edit('node26', (report) => {
    report.experimentalCompatibility.lanes[0].pass = true;
  });
  const { status, stdout } = join();
  expect(status).toBe(0);
  expect(stdout).not.toMatch(/::warning/);
});

const NO_ROW = (l) => l.matrix.rows.forEach((row) => (row.status = 'NOT RUN'));
describe.each(['node22', 'node24', 'node26'])('part %s', (part) => {
  test.each([
    [
      'whose runtime did not start',
      (l) => {
        delete l.runtimeNode;
        NO_ROW(l);
        l.error = { message: 'exited 127: libatomic.so.1' };
      },
      /runtime of the Node \S+ lane did not start: exited 127: libatomic/,
    ],
    [
      'that ran on another Node',
      (l) => (l.runtimeNode = 'v20.0.0'),
      /runtime of the Node \S+ lane did not start/,
    ],
    ['whose rows did not run', NO_ROW, /no row ran/],
    ['without rows', (l) => (l.matrix.rows = []), /no row ran/],
  ])('%s is refused, whatever it claims', (_, change, message) => {
    edit(part, ({ lanes, experimentalCompatibility }) =>
      change([...lanes, ...experimentalCompatibility.lanes][0]),
    );
    expectRejected(message);
  });
});

test('a required lane without a strict production case is refused', () => {
  edit('node24', (r) => (r.lanes[0].strictProduction.cases = []));
  expectRejected(/24\.21\.0 lane records no strict production case/);
});

test.each([
  ['its packages differ', (source) => (source.packages = {})],
  ['it did not pass', (source) => (source.pass = false)],
  ['a production case is missing', (source) => source.production.pop()],
  ['a dev case is missing', (source) => source.dev.pop()],
])('T39 fails when, in the strict webpack report, %s', (_, change) => {
  writeStrict(change);
  expectRejected(/22\.22\.0 T39/);
});

test.each([
  ['did not pass', (proof) => (proof.pass = false)],
  ['is from another run', (proof) => (proof.runId = 'strict-webpack-old')],
  ['has another scope', (proof) => (proof.scope = 'other')],
  ['seals other bytes', (proof) => (proof.sourceReport.sha256 = '')],
  ['lacks a negative case', (proof) => (proof.negativeCases = 9)],
  ['has another minimum', (proof) => (proof.nodeBoundary.minimum = '24')],
  ['has no minimum build', (proof) => delete proof.nodeBoundary.production],
  ['has no minimum dev', (proof) => (proof.nodeBoundary.dev = 'not run')],
])('T39 fails when the strict webpack proof %s', (_, change) => {
  writeStrict(undefined, change);
  expectRejected(/22\.22\.0 T39/);
});

test('the delivered CSS must match the canonical stylesheet', () => {
  edit('webpack', (report) => (report.cssIdentity.status = 'different'));
  expectRejected(/different/);
});
