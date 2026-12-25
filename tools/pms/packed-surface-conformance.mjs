/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import packedSurface from './packed-surface.js';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
export const INVENTORY = 'docs/architecture/ag-13.1-surface-inventory.v1.json';
export const PACKAGE_NAMES = [
  '@pandamstyle/core',
  '@pandamstyle/compiler',
  '@pandamstyle/vite',
];
const VITE = '@pandamstyle/vite';
export const EXPECTED_PASSES = ['HOST-vite-client-css', 'HOST-vite-overlay'];
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function checkPackedSurfaceReport(
  report,
  { commit, tree, inventoryBytes },
) {
  assert.equal(
    report?.documentKind,
    'pandamstyle-packed-surface-slice-v1',
    'unknown packed surface report schema',
  );
  assert.equal(report.status, 'passed', 'packed surface producer did not pass');
  assert.equal(report.testedCommit, commit, 'stale tested commit');
  assert.equal(report.testedTree, tree, 'stale tested tree');
  assert.equal(
    report.workspaceDirty,
    false,
    'producer requires a clean checkout',
  );
  assert.equal(report.closure, 'open');
  assert.equal(report.publication, 'blocked');

  const inventory = { path: INVENTORY, sha256: sha256(inventoryBytes) };
  assert.deepEqual(
    report.inventory,
    inventory,
    'stale or missing inventory identity',
  );
  const rows = packedSurface.inventoryRows(JSON.parse(inventoryBytes));

  assert.deepEqual(
    Object.keys(report.packages ?? {}).sort(),
    PACKAGE_NAMES.toSorted(),
    'missing or unexpected packed packages',
  );
  for (const name of PACKAGE_NAMES) {
    assert.match(
      report.packages[name]?.archiveSha256,
      /^[a-f0-9]{64}$/,
      `missing archive digest: ${name}`,
    );
  }

  const node = report.toolchain?.node;
  assert.match(node, /^v\d+\.\d+\.\d+$/, 'missing Node runtime identity');
  const expectedCommands = [
    'build-compiler',
    ...PACKAGE_NAMES.map((name) => `npm-pack-${name}-first`),
    'external-install-packed-surface',
    `external-vite-${node}`,
  ];
  assert.deepEqual(
    report.commandLog?.map((entry) => [entry.name, entry.exitCode]),
    expectedCommands.map((name) => [name, 0]),
    'missing or failed build, pack, install or Vite command',
  );

  const observation = report.observations?.viteClient;
  assert.equal(observation?.package, VITE, 'missing packed Vite observation');
  assert.equal(
    observation.archiveSha256,
    report.packages[VITE].archiveSha256,
    'Vite observation refers to a different archive',
  );
  const graph = report.installedDependencyGraph;
  const installedVite = graph?.installedPandamStyleRealpaths?.[VITE];
  assert(
    graph?.complete === true &&
      typeof installedVite === 'string' &&
      installedVite.length > 0,
    'missing external Vite install evidence',
  );
  assert.deepEqual(
    graph.repositoryPathLeakage,
    [],
    'external install reports repository path leakage or lacks isolation evidence',
  );
  assert.equal(
    observation.runtime?.realpath,
    installedVite,
    'Vite observation refers to a different install',
  );
  assert.equal(
    observation.runtime?.node,
    node,
    'Vite observation refers to a different Node runtime',
  );
  assert(
    Array.isArray(observation.listeners) &&
      observation.listeners.every((listener) => typeof listener === 'string'),
    'invalid Vite listener evidence',
  );
  packedSurface.recordViteSurfaces(rows, observation);
  assert.deepEqual(
    report.rows,
    rows,
    'reported inventory rows disagree with the observations',
  );
  const passedIds = rows
    .filter(({ status }) => status === 'passed')
    .map(({ id }) => id);
  assert.deepEqual(
    passedIds.toSorted(),
    EXPECTED_PASSES,
    'unexpected Vite proof scope',
  );

  return {
    schemaVersion: 1,
    documentKind: 'pandamstyle-agentic-conformance-slice',
    testedCommit: commit,
    testedTree: tree,
    inventory,
    rows: [
      ...EXPECTED_PASSES.map((id) => ({
        id,
        status: 'passed',
        evidence: {
          observation: 'viteClient',
          archiveSha256: observation.archiveSha256,
          clientSha256: observation.clientSha256,
        },
      })),
      {
        id: 'AG-13-final-tarballs',
        status: 'external-evidence-unavailable',
        reason:
          'Requires complete AG-13 closure and qualification of the exact final release tarballs',
      },
    ],
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.equal(
    process.argv.length,
    3,
    'usage: packed-surface-conformance.mjs <report.json>',
  );
  const git = (...args) =>
    execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim();
  assert.equal(
    git('status', '--porcelain'),
    '',
    'validator requires a clean checkout',
  );
  const reportBytes = readFileSync(process.argv[2]);
  const result = checkPackedSurfaceReport(JSON.parse(reportBytes), {
    commit: git('rev-parse', 'HEAD'),
    tree: git('rev-parse', 'HEAD^{tree}'),
    inventoryBytes: readFileSync(join(REPO, INVENTORY)),
  });
  process.stdout.write(
    JSON.stringify({ ...result, reportSha256: sha256(reportBytes) }, null, 2) +
      '\n',
  );
}
