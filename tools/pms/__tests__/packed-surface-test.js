/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const inventory = require('../../../docs/architecture/ag-13.1-surface-inventory.v1.json');
const {
  inventoryRows,
  overlayFiles,
  recordViteSurfaces,
} = require('../packed-surface');

const removed = 'HOST-vite-overlay';
const retained = 'HOST-vite-client-css';
const goodObservation = {
  archiveSha256: 'a'.repeat(64),
  clientSha256: 'b'.repeat(64),
  packedOverlayFiles: [],
  clientOverlayMarker: false,
  listeners: ['pandamstyle:css-update'],
  accepted: true,
  selector: 'link[data-pandamstyle]',
  beforeHref: '',
  afterHref: '/__pandamstyle.css?pms=ag-13.3-7',
};

test('records only the probed inventory surfaces and preserves every open row', () => {
  const rows = inventoryRows(inventory);
  recordViteSurfaces(rows, goodObservation);
  expect(rows).toHaveLength(inventory.entries.length);
  expect(
    rows.filter(({ status }) => status === 'passed').map(({ id }) => id),
  ).toEqual([retained, removed]);
  expect(rows.find(({ id }) => id === retained)).toMatchObject({
    workflow: expect.any(String),
    inventoryEvidence: expect.any(String),
    observation: 'viteClient',
  });
  expect(
    rows.find(({ id }) => id === 'HOST-vite-diagnostics-event'),
  ).toMatchObject({
    status: 'unverified',
    decision: 'replace',
  });
  expect(
    rows
      .filter(({ decision }) => decision === 'in-flight')
      .every(
        ({ status, reason }) =>
          status === 'unverified' && reason === 'Inventory decision pending',
      ),
  ).toBe(true);
});

test('distinguishes a stale copied overlay from the unresolved server event', () => {
  const packageDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'pms-overlay-fixture-'),
  );
  try {
    fs.writeFileSync(
      path.join(packageDir, 'README.md'),
      'Use pandamstyle-vite-diagnostics',
    );
    fs.writeFileSync(
      path.join(packageDir, 'index.js'),
      'send("pandamstyle:diagnostics");',
    );
    const packedOverlayFiles = overlayFiles({
      packageDir,
      inventory: [{ path: 'README.md' }, { path: 'index.js' }],
    });
    expect(packedOverlayFiles).toEqual(['README.md']);
    const rows = inventoryRows(inventory);
    expect(() =>
      recordViteSurfaces(rows, { ...goodObservation, packedOverlayFiles }),
    ).toThrow('Packed Vite surface checks failed');
    expect(rows.find(({ id }) => id === removed).status).toBe('failed');
    expect(rows.find(({ id }) => id === retained).status).toBe('passed');
  } finally {
    fs.rmSync(packageDir, { recursive: true, force: true });
  }
});

test.each([
  [
    'overlay marker in delivered client',
    { clientOverlayMarker: true },
    removed,
  ],
  [
    'diagnostic listener restored',
    { listeners: ['pandamstyle:css-update', 'pandamstyle:diagnostics'] },
    removed,
  ],
  ['CSS listener absent', { listeners: [] }, retained],
  [
    'wrong revision',
    { afterHref: '/__pandamstyle.css?pms=ag-13.3-6' },
    retained,
  ],
])('refuses %s', (_description, defect, id) => {
  const rows = inventoryRows(inventory);
  expect(() =>
    recordViteSurfaces(rows, { ...goodObservation, ...defect }),
  ).toThrow('Packed Vite surface checks failed');
  expect(rows.find((row) => row.id === id).status).toBe('failed');
});

test('refuses missing archive identity before passing either row', () => {
  const rows = inventoryRows(inventory);
  expect(() =>
    recordViteSurfaces(rows, { ...goodObservation, archiveSha256: undefined }),
  ).toThrow('missing packed Vite observation');
  expect(rows.every(({ status }) => status === 'unverified')).toBe(true);
});

test.each([
  [
    removed,
    (entries) => entries.filter(({ id }) => id !== removed),
    'missing or changed inventory input',
  ],
  [
    retained,
    (entries) =>
      entries.map((entry) =>
        entry.id === retained ? { ...entry, workflow: '' } : entry,
      ),
    'missing or unjustified inventory input',
  ],
  [
    'duplicate ID',
    (entries) => [...entries, entries[0]],
    'invalid or duplicate inventory ID',
  ],
])('refuses invalid inventory fixture %s', (_description, mutate, reason) => {
  const entries = mutate(inventory.entries);
  expect(() =>
    inventoryRows({
      ...inventory,
      entries,
      counts: { ...inventory.counts, total: entries.length },
    }),
  ).toThrow(reason);
});
