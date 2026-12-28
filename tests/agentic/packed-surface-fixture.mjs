/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import packedSurface from '../../tools/pms/packed-surface.js';

export const inventoryPath =
  'docs/architecture/ag-13.1-surface-inventory.v1.json';
const inventoryBytes = readFileSync(
  new URL(`../../${inventoryPath}`, import.meta.url),
);
export const expected = {
  commit: 'a'.repeat(40),
  tree: 'b'.repeat(40),
  inventoryBytes,
};
export const vite = '@pandamstyle/vite';
const realpath = '/external/consumer/node_modules/@pandamstyle/vite';
const node = 'v22.22.0';
export const archiveSha256 = 'c'.repeat(64);
export const clientSha256 = 'd'.repeat(64);
export const surfaceIds = ['HOST-vite-client-css', 'HOST-vite-overlay'];

const inventoryDigest = '9'.repeat(64);
const digests = {
  '@pandamstyle/core': 'e'.repeat(64),
  '@pandamstyle/compiler': 'f'.repeat(64),
  [vite]: archiveSha256,
};
const client = {
  clientSha256,
  listeners: ['pandamstyle:css-update'],
  packedOverlayFiles: [],
  clientOverlayMarker: false,
  drawn: [],
  accepted: true,
  selector: 'link[data-pandamstyle]',
  beforeHref: '',
  afterHref: '/__pandamstyle.css?pms=ag-13.3-7',
};
/** What the files beside that report hold. */
export const files = {
  packages: Object.fromEntries(
    Object.entries(digests).map(([name, digest]) => [
      name,
      { archiveSha256: digest, inventoryDigest },
    ]),
  ),
  client,
};

/** A complete report of a packed surface run that passed. */
export function fixture() {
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
    packages: Object.fromEntries(
      Object.entries(digests).map(([name, digest]) => [
        name,
        { archiveSha256: digest, installedInventoryDigest: inventoryDigest },
      ]),
    ),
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
        runtime: { node, realpath },
        ...structuredClone(client),
      },
    },
  };
}
