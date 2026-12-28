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
  observeViteClient,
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
  drawn: [],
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
  [
    'overlay under another name',
    { drawn: ['document.createElement'] },
    removed,
  ],
  ['CSS listener absent', { listeners: [] }, retained],
  [
    'wrong revision',
    { afterHref: '/__pandamstyle.css?pms=ag-13.3-6' },
    retained,
  ],
  [
    'stylesheet link not queried',
    { selector: 'link[rel=stylesheet]' },
    retained,
  ],
  ['client that does not accept HMR', { accepted: false }, retained],
  [
    'link already on the revision',
    { beforeHref: '/__pandamstyle.css?pms=ag-13.3-7' },
    retained,
  ],
])('refuses %s', (_description, defect, id) => {
  const rows = inventoryRows(inventory);
  expect(() =>
    recordViteSurfaces(rows, { ...goodObservation, ...defect }),
  ).toThrow('Packed Vite surface checks failed');
  expect(rows.find((row) => row.id === id).status).toBe('failed');
});

test.each([
  ['archive identity', { archiveSha256: undefined }],
  ['client identity', { clientSha256: undefined }],
  ['listener list', { listeners: 'pandamstyle:css-update' }],
  ['packed overlay file list', { packedOverlayFiles: '' }],
  ['record of what the client drew', { drawn: undefined }],
  ['client overlay verdict', { clientOverlayMarker: undefined }],
])('refuses a missing %s before passing either row', (_description, defect) => {
  const rows = inventoryRows(inventory);
  expect(() =>
    recordViteSurfaces(rows, { ...goodObservation, ...defect }),
  ).toThrow('missing packed Vite observation');
  expect(rows.every(({ status }) => status === 'unverified')).toBe(true);
});

test.each([
  ['document kind', { documentKind: 'other' }],
  ['schema version', { schemaVersion: 2 }],
  ['entry count', { counts: { ...inventory.counts, total: 1 } }],
])('refuses an inventory with another %s', (_description, defect) => {
  expect(() => inventoryRows({ ...inventory, ...defect })).toThrow(
    'Expected values to be strictly equal',
  );
});

test('refuses an inventory without an entry list', () => {
  const entries = { length: inventory.counts.total };
  expect(() => inventoryRows({ ...inventory, entries })).toThrow(
    'inventory entries are missing',
  );
});

/** The inventory entries with one of them changed. */
const withEntry = (id, change) => (entries) =>
  entries.map((entry) => (entry.id === id ? { ...entry, ...change } : entry));
const badRemoved = 'missing or changed inventory input';
const badRetained = 'missing or unjustified inventory input';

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
  [
    'empty ID',
    withEntry(retained, { id: '' }),
    'invalid or duplicate inventory ID',
  ],
  [
    'ID that is not a string',
    withEntry(retained, { id: [retained] }),
    'invalid or duplicate inventory ID',
  ],
  [
    'unknown decision',
    withEntry('HOST-vite-throw', { decision: 'allowed' }),
    'unknown inventory decision',
  ],
  ['removal reversed', withEntry(removed, { decision: 'retain' }), badRemoved],
  ['other removal owner', withEntry(removed, { owner: 33 }), badRemoved],
  ['no replacement', withEntry(removed, { replacement: null }), badRemoved],
  ['empty replacement', withEntry(removed, { replacement: ' ' }), badRemoved],
  [
    'retention reversed',
    withEntry(retained, { decision: 'remove' }),
    badRetained,
  ],
  ['other class', withEntry(retained, { class: 'contributor' }), badRetained],
  ['no workflow', withEntry(retained, { workflow: null }), badRetained],
  ['no evidence', withEntry(retained, { evidence: null }), badRetained],
  ['empty evidence', withEntry(retained, { evidence: ' ' }), badRetained],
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

describe('what the Vite client draws', () => {
  const plugin = fs.readFileSync(
    path.join(__dirname, '../../../packages/vite/src/index.js'),
    'utf8',
  );
  const client =
    /^function clientModuleSource\(cssUrl\) \{\n {2}return `([\s\S]*?\n)`;\n\}$/m
      .exec(plugin)[1]
      .replace('${JSON.stringify(cssUrl)}', '"/__pandamstyle.css"');
  const drawnBy = (addition) => observeViteClient(client + addition).drawn;

  test('nothing: it only changes the stylesheet link', () => {
    expect(observeViteClient(client)).toEqual({
      accepted: true,
      selector: 'link[data-pandamstyle]',
      beforeHref: '',
      afterHref: '/__pandamstyle.css?pms=ag-13.3-7',
      listeners: ['pandamstyle:css-update'],
      drawn: [],
    });
  });

  const draw = "document.body.append(document.createElement('aside'))";
  test.each([
    ['at load', `${draw};`],
    [
      'from a revision event',
      `import.meta.hot.on('pandamstyle:revision', () => ${draw});`,
    ],
    [
      'from an event with any name',
      `import.meta.hot.on('other', (event) => { if (event.diagnostics) ${draw}; });`,
    ],
    ['after a delay', `setTimeout(() => ${draw}, 1);`],
  ])('an element %s', (_name, addition) => {
    expect(drawnBy(addition)).toEqual(
      expect.arrayContaining(['document.createElement', 'document.body']),
    );
  });

  test.each([
    ["window.alert('refused');", 'window.alert'],
    ["alert('refused');", 'alert()'],
    ["console.error('refused');", 'console.error'],
    ["document.title = 'refused';", 'document.title ='],
    [
      "document.querySelector('#app').textContent = 'refused';",
      'document.querySelector("#app")',
    ],
    [
      "document.querySelector('link[data-pandamstyle]').after('refused');",
      'link.after',
    ],
  ])('%s', (addition, trace) => {
    expect(drawnBy(addition)).toContain(trace);
  });

  test('a client that needs another global does not pass', () => {
    expect(() => drawnBy('new HTMLElement();')).toThrow(
      'the Vite client did not run',
    );
  });
});
