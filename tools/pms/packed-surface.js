/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const OVERLAY = 'HOST-vite-overlay';
const CLIENT_CSS = 'HOST-vite-client-css';
const OVERLAY_MARKERS = /pandamstyle-vite-diagnostics|showDiagnostics/;

function hasOverlayMarker(source) {
  return OVERLAY_MARKERS.test(source);
}

function inventoryRows(inventory) {
  assert.equal(inventory.documentKind, 'pandamstyle-surface-inventory');
  assert.equal(inventory.schemaVersion, 1);
  assert.equal(inventory.entries?.length, inventory.counts?.total);
  assert(Array.isArray(inventory.entries), 'inventory entries are missing');
  const rows = new Map();
  for (const entry of inventory.entries) {
    assert(
      typeof entry?.id === 'string' &&
        entry.id.length > 0 &&
        !rows.has(entry.id),
      `invalid or duplicate inventory ID: ${entry?.id}`,
    );
    assert(
      ['retain', 'remove', 'replace', 'in-flight'].includes(entry.decision),
      `unknown inventory decision: ${entry.id}`,
    );
    rows.set(entry.id, {
      id: entry.id,
      decision: entry.decision,
      sourceLocation: entry.location,
      status: 'unverified',
      reason:
        entry.decision === 'in-flight'
          ? 'Inventory decision pending'
          : 'No observation in this slice',
    });
  }
  const removed = inventory.entries.find(({ id }) => id === OVERLAY);
  assert(
    removed?.decision === 'remove' &&
      removed.owner === 32 &&
      typeof removed.replacement === 'string' &&
      removed.replacement.trim(),
    `missing or changed inventory input: ${OVERLAY}`,
  );
  const retained = inventory.entries.find(({ id }) => id === CLIENT_CSS);
  assert(
    retained?.decision === 'retain' &&
      retained.class === 'agent' &&
      typeof retained.workflow === 'string' &&
      retained.workflow.trim() &&
      typeof retained.evidence === 'string' &&
      retained.evidence.trim(),
    `missing or unjustified inventory input: ${CLIENT_CSS}`,
  );
  Object.assign(rows.get(OVERLAY), {
    replacement: removed.replacement,
    reason: 'Packed Vite client observation pending',
  });
  Object.assign(rows.get(CLIENT_CSS), {
    workflow: retained.workflow,
    inventoryEvidence: retained.evidence,
    reason: 'Packed Vite client observation pending',
  });
  return [...rows.values()];
}

function overlayFiles({ inventory, packageDir }) {
  return inventory
    .filter(({ path: file }) =>
      hasOverlayMarker(fs.readFileSync(path.join(packageDir, file), 'utf8')),
    )
    .map(({ path: file }) => file);
}

function recordViteSurfaces(rows, observation) {
  const { archiveSha256, clientSha256, listeners, packedOverlayFiles } =
    observation;
  assert(
    /^[a-f0-9]{64}$/.test(archiveSha256) &&
      /^[a-f0-9]{64}$/.test(clientSha256) &&
      Array.isArray(listeners) &&
      Array.isArray(packedOverlayFiles) &&
      typeof observation.clientOverlayMarker === 'boolean',
    'missing packed Vite observation',
  );
  const overlayPresent =
    packedOverlayFiles.length !== 0 ||
    observation.clientOverlayMarker ||
    listeners.includes('pandamstyle:diagnostics');
  const cssRetained =
    observation.accepted === true &&
    observation.beforeHref === '' &&
    observation.afterHref === '/__pandamstyle.css?pms=ag-13.3-7' &&
    observation.selector === 'link[data-pandamstyle]' &&
    listeners.includes('pandamstyle:css-update');
  for (const [id, pass, reason] of [
    [OVERLAY, !overlayPresent, 'Diagnostic overlay still present'],
    [
      CLIENT_CSS,
      cssRetained,
      'CSS client did not apply the published revision',
    ],
  ]) {
    Object.assign(
      rows.find((row) => row.id === id),
      {
        status: pass ? 'passed' : 'failed',
        reason: pass ? null : reason,
        observation: 'viteClient',
      },
    );
  }
  assert(!overlayPresent && cssRetained, 'Packed Vite surface checks failed');
}

module.exports = {
  hasOverlayMarker,
  inventoryRows,
  overlayFiles,
  recordViteSurfaces,
};
