/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkMatrix,
  checkPlan,
  checkReference,
  exitCodeOf,
  freshReport,
  onOneCheckout,
  operationRows,
  planRequirements,
  proofRows,
  qualification,
  referenceTestResult,
  run,
  suiteBlocks,
  verifyPackedEvidence,
} from '../../tools/pms/agent-conformance.mjs';
import {
  EXTERNAL_EVIDENCE,
  HOST_MODES,
  LOCAL_CHECKS,
  LOTS,
  PLAN,
  WORKFLOWS,
} from '../../tools/pms/agent-conformance-requirements.mjs';
import {
  cleanCheckoutIdentity,
  isolatedEnvironment,
} from '../../tools/pms/checkout-identity.mjs';
import { expected, files, fixture } from './packed-surface-fixture.mjs';

const plan = readFileSync(new URL(`../../${PLAN}`, import.meta.url));
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const SUITE_DIR = 'packages/compiler/__tests__/pandamstyle';
const suites = {};
for (const { suite, describes } of LOCAL_CHECKS)
  for (const block of describes) (suites[suite] ??= {})[block] = 10;

const REFERENCE_NAMES = [
  'the reference matches the local registry detail for every implemented operation',
  'each workflow names implemented operations with their grants, effects and inputs',
  'rejects a missing operation',
  'rejects an extra operation',
  'rejects a schema limit',
  'rejects an error reason',
  'rejects a workflow step',
  'rejects a request limit',
  'rejects a compact view limit',
  'rejects a detail view limit',
  'regeneration is byte-stable and check rejects missing or altered references without writing',
];
const referenceTests = {
  names: REFERENCE_NAMES,
  passed: REFERENCE_NAMES.length,
};

test('requires every frozen plan lot exactly once and rejects a changed plan', () => {
  assert.equal(checkPlan(plan).path, PLAN);
  for (const lots of [
    LOTS.slice(1),
    [...LOTS, LOTS[0]],
    [...LOTS, ['AG-14']],
  ]) {
    assert.throws(() => checkPlan(plan, { lots }), /unknown plan lot/);
  }
  for (const [key, list, message] of [
    ['workflows', WORKFLOWS, /unknown plan workflow: edit tools\/pms\//],
    ['hostModes', HOST_MODES, /unknown plan host mode: edit tools\/pms\//],
  ]) {
    list.forEach((entry, index) =>
      assert.throws(
        () => checkPlan(plan, { [key]: list.toSpliced(index, 1) }),
        message,
        entry[0],
      ),
    );
    for (const changed of [
      [...list, list[0]],
      [...list, ['other', 'autre']],
    ]) {
      assert.throws(() => checkPlan(plan, { [key]: changed }), message);
    }
  }
  assert.throws(
    () => checkPlan(Buffer.concat([plan, Buffer.from('\n')])),
    /reviewed plan changed: reconcile the rows, then repin tools\/pms\/agent-conformance-requirements\.mjs/,
  );
});

test('takes every bullet and exit criterion of the plan as a requirement', () => {
  const text = plan.toString('utf8');
  const { exitCriteria, requirements } = planRequirements(plan);
  assert.equal(requirements.length, 24);
  assert.equal(
    requirements.length,
    text.match(/^(?:- |Critères de passage )/gm).length,
  );
  assert.equal(
    Object.keys(exitCriteria).length,
    text.match(/^Critères de sortie : /gm).length,
  );
  assert.equal(
    exitCriteria['AG-08'],
    'tests de séparation des capacités, validation des extensions et boucle demande/proposition/publication/delta exploitable.',
  );
  assert.match(
    requirements.at(-1).requiredEvidence,
    /changements de définition, dépendances modifiées et .* périmés\.$/,
  );
  assert.throws(
    () =>
      planRequirements(Buffer.from(text + '\n## Autre section\n\n- règle ;\n')),
    /plan section without a requirement prefix: Autre section/,
  );
  assert.throws(
    () => planRequirements(Buffer.from(text + '\n## AG-14 — Autre lot\n')),
    /plan lot without exit criteria: AG-14/,
  );
});

test('represents implemented and planned contracts without awarding behavioral passes', () => {
  const contracts = [
    {
      name: 'check',
      status: 'implemented',
      effects: [{ kind: 'computes' }],
      errors: [],
    },
    {
      name: 'repair.apply',
      status: 'planned',
      effects: [{ kind: 'writes-sources' }],
      errors: [],
    },
  ];
  const names = ['check', 'repair.apply'];
  const reference = ({ operations = contracts.slice(0, 1) } = {}) =>
    JSON.stringify({ operations });
  const rows = operationRows(names, contracts, reference());
  assert.deepEqual(
    rows.map(({ id, status }) => [id, status]),
    [
      ['operation:check', 'proof-required'],
      ['operation:repair.apply', 'planned'],
    ],
  );
  assert.deepEqual(rows[1].contract.effects, contracts[1].effects);
  assert.throws(
    () => operationRows(names, contracts.slice(0, 1), reference()),
    /differs from the compiler registry/,
  );
  assert.throws(
    () => operationRows(['check', 'check'], contracts, reference()),
    /duplicate registry name/,
  );
  assert.throws(
    () => operationRows(names, contracts, reference({ operations: [] })),
    /distributed operation contracts/,
  );
  assert.throws(
    () => operationRows(names, contracts, reference({ operations: contracts })),
    /distributed operation contracts/,
  );
  for (const delta of [
    { effects: [] },
    { errors: [{ outcome: 'invalid-input' }] },
    { input: {} },
  ]) {
    const changed = reference({ operations: [{ ...contracts[0], ...delta }] });
    assert.throws(
      () => operationRows(names, contracts, changed),
      /distributed operation contracts/,
    );
  }
});

test('packed evidence is revalidated against both checkout identities, before merging rows', () => {
  const { inventoryBytes, ...identity } = expected;
  const report = fixture();
  const archives = Object.fromEntries(
    Object.entries(fixture().packages).map(([name, { archiveSha256 }]) => [
      name,
      archiveSha256,
    ]),
  );
  const verify = (changes = {}, value = report, recomputed = files) =>
    verifyPackedEvidence(
      JSON.stringify(value),
      { ...identity, ...changes },
      inventoryBytes,
      archives,
      recomputed,
    );
  assert.deepEqual(
    verify().rows.map(({ id, lot, status }) => [id, lot, status]),
    [
      ['HOST-vite-client-css', 'AG-13', 'passed'],
      ['HOST-vite-overlay', 'AG-13', 'passed'],
      ['AG-13-final-tarballs', 'AG-13', 'external-evidence-unavailable'],
    ],
  );
  assert.throws(
    () => verify({ commit: 'c'.repeat(40) }),
    /stale tested commit/,
  );
  assert.throws(() => verify({ tree: 'c'.repeat(40) }), /stale tested tree/);
  const { inventory: _, ...partial } = report;
  assert.throws(() => verify({}, partial), /missing inventory identity/);
  const edited = structuredClone(report);
  edited.packages['@pandamstyle/vite'].archiveSha256 = '9'.repeat(64);
  edited.observations.viteClient.archiveSha256 = '9'.repeat(64);
  assert.throws(
    () => verify({}, edited),
    /reported digest differs from the archive: @pandamstyle\/vite/,
  );
  // An archive that is really beside the report, but not of this checkout.
  const other = structuredClone(files);
  other.packages['@pandamstyle/vite'].archiveSha256 = '9'.repeat(64);
  assert.throws(
    () => verify({}, edited, other),
    /reported archives differ from the packages of this checkout/,
  );
});

test('takes the packed report only from a producer it runs in an empty directory', () => {
  const directory = mkdtempSync(join(tmpdir(), 'pms-fresh-'));
  const file = join(directory, 'report.json');
  try {
    assert.throws(() => freshReport(directory, () => {}), /ENOENT/);
    assert.throws(
      () =>
        freshReport(directory, () => {
          throw new Error('producer failed');
        }),
      /producer failed/,
    );
    assert(!existsSync(file));
    assert.equal(
      freshReport(directory, (target) =>
        writeFileSync(join(target, 'report.json'), 'new'),
      ).toString(),
      'new',
    );
    assert.throws(
      () => freshReport(directory, () => {}),
      /an earlier report is not evidence/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('judges one clean checkout from start to end', () => {
  const identities =
    (...list) =>
    () =>
      list.shift();
  const first = { commit: 'a', tree: 'b' };
  assert.equal(
    onOneCheckout(identities(first, { ...first }), ({ tree }) => tree),
    'b',
  );
  for (const change of [{ commit: 'c' }, { tree: 'c' }]) {
    assert.throws(
      () => onOneCheckout(identities(first, { ...first, ...change }), () => 1),
      /checkout changed during conformance/,
    );
  }

  const root = mkdtempSync(join(tmpdir(), 'pms-dirty-'));
  try {
    cpSync(join(REPO, 'tools/pms'), join(root, 'tools/pms'), {
      recursive: true,
    });
    symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'));
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    const { status, stderr } = spawnSync(
      process.execPath,
      [join(root, 'tools/pms/agent-conformance.mjs'), join(root, 'out')],
      { encoding: 'utf8' },
    );
    assert.equal(status, 1);
    assert.match(stderr, /conformance requires a clean checkout/);
    assert(!existsSync(join(root, 'out')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('identifies its own clean checkout, whatever the caller sets for Git', () => {
  const root = mkdtempSync(join(tmpdir(), 'pms-identity-'));
  const git = (directory, ...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args],
      { cwd: directory, encoding: 'utf8', env: isolatedEnvironment() },
    ).trim();
  const checkout = (name) => {
    const directory = join(root, name);
    mkdirSync(directory);
    git(directory, 'init', '--quiet');
    writeFileSync(join(directory, 'file'), name);
    git(directory, 'add', '.');
    git(directory, 'commit', '--quiet', '--no-gpg-sign', '-m', name);
    return directory;
  };
  const refused = (directory) =>
    assert.throws(
      () => cleanCheckoutIdentity(directory, 'not clean'),
      /not clean/,
    );
  const saved = { ...process.env };
  try {
    const own = checkout('own');
    const other = checkout('other');
    const identity = cleanCheckoutIdentity(own, 'not clean');
    assert.deepEqual(identity, {
      commit: git(own, 'rev-parse', 'HEAD'),
      tree: git(own, 'rev-parse', 'HEAD^{tree}'),
    });
    process.env.GIT_DIR = join(other, '.git');
    process.env.GIT_WORK_TREE = other;
    assert.deepEqual(cleanCheckoutIdentity(own, 'not clean'), identity);
    assert.equal(
      run(['node', '-p', 'Object.keys(process.env).join()'], { capture: true })
        .split(',')
        .some((name) => name.startsWith('GIT_')),
      false,
    );
    writeFileSync(join(own, 'file'), 'changed');
    refused(own);
    for (const [hide, show] of [
      ['--assume-unchanged', '--no-assume-unchanged'],
      ['--skip-worktree', '--no-skip-worktree'],
    ]) {
      git(own, 'update-index', hide, 'file');
      assert.equal(git(own, 'status', '--porcelain'), '');
      refused(own);
      git(own, 'update-index', show, 'file');
    }

    writeFileSync(join(own, 'file'), 'own');
    assert.deepEqual(cleanCheckoutIdentity(own, 'not clean'), identity);
    mkdirSync(join(own, 'packages/core/src'), { recursive: true });
    const local = join(own, 'packages/core/src/local.log');
    writeFileSync(local, 'local');
    refused(own);
    writeFileSync(join(own, '.git/info/exclude'), '*.log\n');
    assert.equal(git(own, 'status', '--porcelain'), '');
    refused(own);
    writeFileSync(join(own, '.gitignore'), '*.log\ncopy\nlib\n');
    git(own, 'add', '.gitignore');
    git(own, 'commit', '--quiet', '--no-gpg-sign', '-m', 'ignore');
    refused(own);
    rmSync(local);
    mkdirSync(join(own, 'packages/core/lib'));
    writeFileSync(join(own, 'packages/core/lib/built.js'), 'built');
    cleanCheckoutIdentity(own, 'not clean');

    // A copy without `.git`, in a folder that its parent repository ignores.
    mkdirSync(join(own, 'copy'));
    writeFileSync(join(own, 'copy/file'), 'changed');
    refused(join(own, 'copy'));
  } finally {
    for (const name of ['GIT_DIR', 'GIT_WORK_TREE'])
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    rmSync(root, { recursive: true, force: true });
  }
});

test('checks its arguments when it is started through a symbolic link', () => {
  const root = mkdtempSync(join(tmpdir(), 'pms-link-'));
  try {
    symlinkSync(REPO, join(root, 'repo'));
    for (const script of ['agent-conformance', 'packed-surface-conformance']) {
      const { status, stderr } = spawnSync(
        process.execPath,
        [join(root, 'repo/tools/pms', `${script}.mjs`)],
        { encoding: 'utf8', env: isolatedEnvironment() },
      );
      assert.equal(status, 1);
      assert(stderr.includes(`usage: ${script}.mjs`));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('counts only complete, passed runs of the expected suites', () => {
  const result = (change = () => {}) => {
    const value = {
      success: true,
      numPendingTests: 0,
      numTodoTests: 0,
      testResults: Object.entries(suites).map(([suite, blocks]) => ({
        name: join(REPO, SUITE_DIR, suite),
        status: 'passed',
        assertionResults: Object.keys(blocks).map((block) => ({
          ancestorTitles: [block],
          fullName: block,
          status: 'passed',
        })),
      })),
    };
    change(value);
    return value;
  };
  const counted = suiteBlocks(result());
  assert.deepEqual(Object.keys(counted).sort(), Object.keys(suites).sort());
  assert(
    Object.values(counted)
      .flatMap((blocks) => Object.values(blocks))
      .every((count) => count === 1),
  );
  for (const [change, message] of [
    [(value) => (value.success = false), /conformance suites failed/],
    [(value) => (value.numPendingTests = 1), /conformance tests skipped/],
    [(value) => (value.numTodoTests = 1), /conformance tests skipped/],
    [(value) => value.testResults.pop(), /unexpected conformance suite/],
    [
      (value) => value.testResults.push(value.testResults[0]),
      /unexpected conformance suite/,
    ],
    [(value) => (value.testResults[0].status = 'failed'), /-test\.js/],
    [
      (value) => (value.testResults[0].assertionResults[0].status = 'failed'),
      /-test\.js: /,
    ],
    [
      (value) => (value.testResults[0].assertionResults[0].failing = true),
      /expected to fail: /,
    ],
  ]) {
    assert.throws(() => suiteBlocks(result(change)), message);
  }
  for (const { id, suite, describes } of LOCAL_CHECKS) {
    for (const block of describes) {
      const missing = structuredClone(suites);
      delete missing[suite][block];
      assert.throws(
        () => proofRows(missing, referenceTests, [], [], plan),
        (error) =>
          error.message.includes(`no passing tests: ${suite}, "${block}"`) &&
          error.message.includes(id),
      );
    }
  }
});

test('counts the reference tests that ran, not the exit code of their command', () => {
  // Real runs of `node --test` that all exit zero.
  const directory = mkdtempSync(join(tmpdir(), 'reference-tap-'));
  const file = join(directory, 'reference.test.mjs');
  const quoted = REFERENCE_NAMES.map((name) => JSON.stringify(name));
  const first = quoted[0];
  const second = quoted.at(-1);
  const inner = quoted.slice(1, -1);
  const pass = '() => {}';
  const suite = ({
    before = `test(${first}, ${pass});`,
    subtests = inner.map((name) => `await t.test(${name}, ${pass});`),
    parent = 'test',
  } = {}) =>
    `import test from 'node:test';\n${before}\n` +
    `${parent}(${second}, async (t) => {\n${subtests.join('\n')}\n});\n`;
  const command = ['node', '--test', '--test-reporter=tap'];
  const tap = (source, ...flags) => {
    writeFileSync(file, source);
    return run([...command, ...flags, file], { capture: true });
  };
  const complete = { names: REFERENCE_NAMES, passed: REFERENCE_NAMES.length };
  const absent = /missing or unexpected reference test/;
  const passing = inner.map((name) => `await t.test(${name}, ${pass});`);
  try {
    assert.deepEqual(referenceTestResult(tap(suite())), complete);
    for (const [source, message, ...flags] of [
      [
        suite({ before: `test.skip(${first}, ${pass});`, parent: 'test.skip' }),
        /skipped/,
      ],
      [
        suite({
          subtests: passing.with(
            2,
            `await t.test(${inner[2]}, { skip: true }, ${pass});`,
          ),
        }),
        /skipped/,
      ],
      [suite({ parent: 'test.todo' }), /todo/],
      [suite({ before: '' }), absent],
      [suite({ before: `test('other', ${pass});` }), absent],
      [suite({ subtests: passing.slice(1) }), absent],
      [suite({ subtests: [...passing, passing[0]] }), absent],
      ["import 'node:test';", absent],
      [suite(), absent, '--test-name-pattern=no such test'],
      [suite(), absent, '--test-skip-pattern=/^rejects/'],
      [suite(), absent, '--test-skip-pattern=/^rejects a schema limit/'],
    ]) {
      assert.throws(() => referenceTestResult(tap(source, ...flags)), message);
    }
    assert.throws(() => referenceTestResult(''), /report no "fail" count/);

    // The same filter, given to the matrix by its environment, has no effect.
    const { NODE_OPTIONS } = process.env;
    process.env.NODE_OPTIONS = '--test-skip-pattern=/^rejects/';
    try {
      assert.deepEqual(referenceTestResult(tap(suite())), complete);
    } finally {
      if (NODE_OPTIONS === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = NODE_OPTIONS;
    }

    // The result comes from the two commands, run now.
    const output = tap(suite());
    const commands = [];
    const execute = (args) => {
      commands.push(args.join(' '));
      return output;
    };
    assert.deepEqual(checkReference(execute), complete);
    assert.deepEqual(commands, [
      'node tools/agent/build-operation-reference.mjs --check',
      'node --test --test-reporter=tap tools/agent/operation-reference.test.mjs',
    ]);
    assert.throws(() => checkReference(() => ''), /report no "fail" count/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  for (const missing of [undefined, { names: [], passed: 0 }]) {
    assert.throws(
      () => proofRows(suites, missing, [], [], plan),
      /the reference tests did not run/,
    );
  }
});

test('refuses a finished matrix that hides, doubles or awards a requirement', () => {
  const contracts = [
    { name: 'check', status: 'implemented', effects: [], errors: [] },
    { name: 'publish', status: 'planned', effects: [], errors: [] },
  ];
  const operations = operationRows(
    ['check', 'publish'],
    contracts,
    JSON.stringify({ operations: contracts.slice(0, 1) }),
  );
  const rows = () =>
    proofRows(
      suites,
      referenceTests,
      [],
      structuredClone(operations),
      plan,
    ).map((row) =>
      row.status === 'passed' ? row : { ...row, missing: 'not proved here' },
    );
  const check = (value, registry = contracts) =>
    checkMatrix(value, plan, registry);
  assert.equal(check(rows()).length, rows().length);

  const open = rows().filter(({ status }) => status !== 'passed');
  for (const { id } of open) {
    const set = (change) =>
      rows().map((row) => (row.id === id ? { ...row, ...change } : row));
    assert.throws(
      () => check(set({ status: 'passed', evidence: {} })),
      /passed without its own proof|the matrix says passed/,
      id,
    );
    assert.throws(
      () => check(set({ evidence: {} })),
      /open row shown with a proof/,
      id,
    );
    assert.throws(
      () => check(set({ missing: undefined })),
      /open row that does not say what is missing/,
      id,
    );
    assert.throws(
      () => check(set({ status: 'done' })),
      /unknown row status|the matrix says done/,
      id,
    );
  }
  for (const { id } of open.filter(({ id }) =>
    /^(?:AG-\d\d$|requirement:|operation:)/.test(id),
  )) {
    assert.throws(
      () => check(rows().filter((row) => row.id !== id)),
      /matrix rows differ from the/,
      id,
    );
  }
  for (const { id } of rows()) {
    assert.throws(
      () => check([...rows(), rows().find((row) => row.id === id)]),
      /duplicate proof row/,
      id,
    );
  }
  for (const id of ['AG-14', 'requirement:AG-13-6', 'operation:absent'])
    assert.throws(
      () => check([...rows(), { id, status: 'proof-required' }]),
      /matrix rows differ from the/,
    );
  // The registry moves on: the row must follow it, and is still not a pass.
  const implemented = contracts.map((entry) => ({
    ...entry,
    status: 'implemented',
  }));
  assert.throws(
    () => check(rows(), implemented),
    /the registry says publish is implemented, the matrix says planned/,
  );
  assert.throws(
    () => check(rows(), contracts.slice(0, 1)),
    /matrix rows differ from the compiler registry/,
  );
  const withoutEvidence = rows().map(({ evidence: _, ...row }) => row);
  assert.throws(() => check(withoutEvidence), /passed without its own proof/);
});

test('reports only bounded passes and keeps all outstanding qualification required', () => {
  const packedRows = [
    { id: 'HOST-vite-overlay', status: 'passed' },
    { id: 'HOST-vite-client-css', status: 'passed' },
    { id: 'AG-13-final-tarballs', status: 'external-evidence-unavailable' },
  ];
  const rows = proofRows(suites, referenceTests, packedRows, [], plan);
  assert.deepEqual(
    rows,
    proofRows(suites, referenceTests, structuredClone(packedRows), [], plan),
  );
  assert.deepEqual(
    rows.filter(({ status }) => status === 'passed').map(({ id }) => id),
    [
      'AG-01-registry',
      'AG-01-protocol',
      'AG-01-consult-effects',
      'AG-01-audit-effects',
      'AG-01-revision',
      'AG-11.2-operation-reference',
      'HOST-vite-overlay',
      'HOST-vite-client-css',
    ],
  );
  assert.deepEqual(
    rows.flatMap(({ id, status, issue, requiredEvidence }) =>
      issue == null ? [] : [[id, status, issue, Boolean(requiredEvidence)]],
    ),
    [
      [
        'AG-10.1-integrated-recovery',
        'external-evidence-unavailable',
        29,
        true,
      ],
      [
        'AG-11.2-distributed-workflows',
        'external-evidence-unavailable',
        31,
        true,
      ],
      ['AG-13.3-packed-closure', 'external-evidence-unavailable', 33, true],
    ],
  );
  const result = qualification(rows);
  assert.equal(result.status, 'blocked');
  for (const id of [
    'AG-12-final-review',
    'AG-12-final-qualification',
    'AG-12-provider-evaluation',
    'AG-12-csp-runtime',
    'AG-13-final-tarballs',
    'AG-02-transport-parity',
    'workflow:discovery',
    'workflow:composition-usage',
    'workflow:composition-states',
    'workflow:composition-themes',
    'workflow:composition-slots',
    'workflow:composition-variants',
    'workflow:repair',
    'workflow:installation',
    'workflow:audit',
    'workflow:migration',
    'workflow:extension',
    'workflow:measurement',
    'workflow:recovery',
    'workflow:concurrent-work',
    'mode:standalone',
    'mode:ownerless',
    'mode:vite-development',
    'mode:vite-production',
    'mode:rsbuild-development',
    'mode:rsbuild-production',
    'mode:next-webpack-development',
    'mode:next-webpack-production',
    'mode:next-turbopack-semantic-dev',
    'mode:next-turbopack-strict',
  ]) {
    assert(result.blockers.includes(id), id);
  }
  assert.throws(
    () => proofRows({}, referenceTests, packedRows, [], plan),
    /incomplete conformance suites/,
  );
  assert.throws(
    () =>
      proofRows(
        { ...suites, 'agent-audit-test.js': {} },
        referenceTests,
        packedRows,
        [],
        plan,
      ),
    /no passing tests/,
  );
  assert.deepEqual(
    EXTERNAL_EVIDENCE.map(({ id }) => id),
    [
      'AG-10.1-integrated-recovery',
      'AG-11.2-distributed-workflows',
      'AG-13.3-packed-closure',
      'AG-02-transport-parity',
      'AG-12-csp-runtime',
      'AG-12-provider-evaluation',
      'AG-12-final-review',
      'AG-12-final-qualification',
    ],
  );
  assert.equal(result.proven + result.open, rows.length);
  assert.equal(result.publication, 'blocked');
  assert.equal(exitCodeOf(result, true), 1);
  assert.equal(exitCodeOf(result, false), 0);
  const complete = qualification(rows.filter((row) => row.evidence));
  assert.equal(complete.status, 'passed');
  assert.equal(exitCodeOf(complete, true), 0);
  assert.equal(
    complete.publication,
    'blocked',
    'a complete matrix does not allow a publication',
  );
  assert.throws(() => qualification([]), /empty proof matrix/);
});
