/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import packedSurface from '../../tools/pms/packed-surface.js';
import { checkPackedSurfaceReport } from '../../tools/pms/packed-surface-conformance.mjs';

const inventoryPath = 'docs/architecture/ag-13.1-surface-inventory.v1.json';
const inventoryBytes = readFileSync(
  new URL(`../../${inventoryPath}`, import.meta.url),
);
const expected = {
  commit: 'a'.repeat(40),
  tree: 'b'.repeat(40),
  inventoryBytes,
};
const vite = '@pandamstyle/vite';
const realpath = '/external/consumer/node_modules/@pandamstyle/vite';
const node = 'v22.22.0';
const archiveSha256 = 'c'.repeat(64);
const clientSha256 = 'd'.repeat(64);
const surfaceIds = ['HOST-vite-client-css', 'HOST-vite-overlay'];

function fixture() {
  const rows = packedSurface.inventoryRows(JSON.parse(inventoryBytes));
  for (const id of surfaceIds) {
    Object.assign(
      rows.find((row) => row.id === id),
      {
        status: 'passed',
        reason: null,
        observation: 'viteClient',
      },
    );
  }
  return {
    documentKind: 'pandamstyle-packed-surface-slice-v1',
    status: 'passed',
    testedCommit: expected.commit,
    testedTree: expected.tree,
    workspaceDirty: false,
    closure: 'open',
    publication: 'blocked',
    inventory: {
      path: inventoryPath,
      sha256: createHash('sha256').update(inventoryBytes).digest('hex'),
    },
    rows,
    packages: {
      '@pandamstyle/core': { archiveSha256: 'e'.repeat(64) },
      '@pandamstyle/compiler': { archiveSha256: 'f'.repeat(64) },
      [vite]: { archiveSha256 },
    },
    toolchain: { node },
    commandLog: [
      'build-compiler',
      'npm-pack-@pandamstyle/core-first',
      'npm-pack-@pandamstyle/compiler-first',
      'npm-pack-@pandamstyle/vite-first',
      'external-install-packed-surface',
      `external-vite-${node}`,
    ].map((name) => ({ name, exitCode: 0 })),
    installedDependencyGraph: {
      complete: true,
      repositoryPathLeakage: [],
      installedPandamStyleRealpaths: { [vite]: realpath },
    },
    observations: {
      viteClient: {
        package: vite,
        archiveSha256,
        clientSha256,
        runtime: { node, realpath },
        listeners: ['pandamstyle:css-update'],
        packedOverlayFiles: [],
        clientOverlayMarker: false,
        accepted: true,
        selector: 'link[data-pandamstyle]',
        beforeHref: '',
        afterHref: '/__pandamstyle.css?pms=ag-13.3-7',
      },
    },
  };
}

test('reports two observed passes and keeps final artifact evidence unavailable', () => {
  const report = fixture();
  const result = checkPackedSurfaceReport(report, expected);
  assert.deepEqual(
    result,
    checkPackedSurfaceReport(structuredClone(report), expected),
  );
  assert.deepEqual(
    result.rows.slice(0, 2),
    surfaceIds.map((id) => ({
      id,
      status: 'passed',
      evidence: { observation: 'viteClient', archiveSha256, clientSha256 },
    })),
  );
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[2].id, 'AG-13-final-tarballs');
  assert.equal(result.rows[2].status, 'external-evidence-unavailable');
  assert.equal(Object.hasOwn(result.rows[2], 'evidence'), false);
});

for (const [description, mutate, message] of [
  [
    'unknown report version',
    (r) => {
      r.documentKind += '-unknown';
    },
    /unknown packed surface report schema/,
  ],
  [
    'failed producer',
    (r) => {
      r.status = 'failed';
    },
    /producer did not pass/,
  ],
  [
    'old commit',
    (r) => {
      r.testedCommit = '1'.repeat(40);
    },
    /stale tested commit/,
  ],
  [
    'old tree',
    (r) => {
      r.testedTree = '1'.repeat(40);
    },
    /stale tested tree/,
  ],
  [
    'dirty producer',
    (r) => {
      r.workspaceDirty = true;
    },
    /requires a clean checkout/,
  ],
  [
    'old inventory',
    (r) => {
      r.inventory.sha256 = '1'.repeat(64);
    },
    /stale or missing inventory identity/,
  ],
  [
    'missing pack digest',
    (r) => {
      delete r.packages['@pandamstyle/core'].archiveSha256;
    },
    /missing archive digest/,
  ],
  [
    'missing install command',
    (r) => {
      r.commandLog.splice(4, 1);
    },
    /missing or failed build, pack, install or Vite command/,
  ],
  [
    'missing observation',
    (r) => {
      delete r.observations;
    },
    /missing packed Vite observation/,
  ],
  [
    'missing client digest',
    (r) => {
      delete r.observations.viteClient.clientSha256;
    },
    /missing packed Vite observation/,
  ],
  [
    'different archive',
    (r) => {
      r.observations.viteClient.archiveSha256 = '1'.repeat(64);
    },
    /different archive/,
  ],
  [
    'repository path leakage',
    (r) => {
      r.installedDependencyGraph.repositoryPathLeakage.push({ name: vite });
    },
    /external install reports repository path leakage/,
  ],
  [
    'different install',
    (r) => {
      r.observations.viteClient.runtime.realpath += '-other';
    },
    /different install/,
  ],
  [
    'different runtime',
    (r) => {
      r.observations.viteClient.runtime.node = 'v22.12.0';
    },
    /different Node runtime/,
  ],
  [
    'restored overlay',
    (r) => {
      r.observations.viteClient.clientOverlayMarker = true;
    },
    /Packed Vite surface checks failed/,
  ],
  [
    'stale CSS revision',
    (r) => {
      r.observations.viteClient.afterHref = '/__pandamstyle.css?pms=ag-13.3-6';
    },
    /Packed Vite surface checks failed/,
  ],
  [
    'missing row',
    (r) => {
      r.rows.pop();
    },
    /rows disagree/,
  ],
  [
    'unsupported pass',
    (r) => {
      r.rows.find(({ status }) => status === 'unverified').status = 'passed';
    },
    /rows disagree/,
  ],
  [
    'publication allowed',
    (r) => {
      r.publication = 'allowed';
    },
    /blocked/,
  ],
  [
    'closed AG-13.3',
    (r) => {
      r.closure = 'closed';
    },
    /'closed' !== 'open'/,
  ],
  [
    'unexpected package',
    (r) => {
      r.packages['@pandamstyle/next'] = { archiveSha256 };
    },
    /missing or unexpected packed packages/,
  ],
  [
    'unknown runtime',
    (r) => {
      r.toolchain.node = 'system';
      r.commandLog.at(-1).name = 'external-vite-system';
      r.observations.viteClient.runtime.node = 'system';
    },
    /missing Node runtime identity/,
  ],
  [
    'incomplete install graph',
    (r) => {
      r.installedDependencyGraph.complete = false;
    },
    /missing external Vite install evidence/,
  ],
  ...['', ['/external']].map((path) => [
    `install path ${JSON.stringify(path)}`,
    (r) => {
      r.installedDependencyGraph.installedPandamStyleRealpaths[vite] = path;
      r.observations.viteClient.runtime.realpath = path;
    },
    /missing external Vite install evidence/,
  ]),
  ...['pandamstyle:css-update', ['pandamstyle:css-update', 1]].map(
    (listeners) => [
      `listeners ${JSON.stringify(listeners)}`,
      (r) => {
        r.observations.viteClient.listeners = listeners;
      },
      /invalid Vite listener evidence/,
    ],
  ),
  ...surfaceIds.map((id) => [
    `removed line ${id}`,
    (r) => {
      r.rows = r.rows.filter((row) => row.id !== id);
    },
    /rows disagree/,
  ]),
]) {
  test(`rejects ${description}`, () => {
    const report = fixture();
    mutate(report);
    assert.throws(() => checkPackedSurfaceReport(report, expected), message);
  });
}

test('rejects a third passed line, even when the observations support it', (t) => {
  const { recordViteSurfaces } = packedSurface;
  const pass = (rows) => {
    rows.find(({ status }) => status === 'unverified').status = 'passed';
  };
  t.mock.method(packedSurface, 'recordViteSurfaces', (rows, observation) => {
    recordViteSurfaces(rows, observation);
    pass(rows);
  });
  const report = fixture();
  pass(report.rows);
  assert.throws(
    () => checkPackedSurfaceReport(report, expected),
    /unexpected Vite proof scope/,
  );
});

test('the command judges the report against its own clean checkout', () => {
  const root = mkdtempSync(join(tmpdir(), 'pms-conformance-'));
  try {
    const checkout = join(root, 'checkout');
    const script = 'tools/pms/packed-surface-conformance.mjs';
    for (const file of [script, 'tools/pms/packed-surface.js', inventoryPath]) {
      mkdirSync(dirname(join(checkout, file)), { recursive: true });
      copyFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        join(checkout, file),
      );
    }
    const git = (...args) =>
      execFileSync(
        'git',
        ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args],
        { cwd: checkout, encoding: 'utf8' },
      ).trim();
    git('init', '--quiet');
    git('add', '.');
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'checkout');
    const reportPath = join(root, 'report.json');
    const bytes = JSON.stringify({
      ...fixture(),
      testedCommit: git('rev-parse', 'HEAD'),
      testedTree: git('rev-parse', 'HEAD^{tree}'),
    });
    writeFileSync(reportPath, bytes);
    const run = (...args) =>
      spawnSync(process.execPath, [join(checkout, script), ...args], {
        encoding: 'utf8',
      });

    const accepted = run(reportPath);
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(
      JSON.parse(accepted.stdout).reportSha256,
      createHash('sha256').update(bytes).digest('hex'),
    );
    const extra = run(reportPath, reportPath);
    assert.equal(extra.status, 1);
    assert.match(extra.stderr, /usage: packed-surface-conformance/);

    writeFileSync(join(checkout, 'untracked'), '');
    const dirty = run(reportPath);
    assert.equal(dirty.status, 1);
    assert.match(dirty.stderr, /validator requires a clean checkout/);
    assert.equal(dirty.stdout, '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
