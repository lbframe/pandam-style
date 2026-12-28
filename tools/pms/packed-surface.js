/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const OVERLAY = 'HOST-vite-overlay';
const CLIENT_CSS = 'HOST-vite-client-css';
const OVERLAY_MARKERS = /pandamstyle-vite-diagnostics|showDiagnostics/;

const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');

function listFiles(root) {
  const output = [];
  function walk(current) {
    for (const entry of fs
      .readdirSync(current, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) output.push(file);
      else if (entry.isSymbolicLink()) output.push(file);
    }
  }
  if (fs.existsSync(root)) walk(root);
  return output;
}

function fileInventory(root) {
  return listFiles(root).map((file) => {
    const relative = path.relative(root, file).split(path.sep).join('/');
    const stat = fs.lstatSync(file);
    const bytes = stat.isSymbolicLink()
      ? Buffer.from(`symlink:${fs.readlinkSync(file)}`)
      : fs.readFileSync(file);
    return { path: relative, size: bytes.length, sha256: sha256(bytes) };
  });
}

/** What the client does in a page, observed in a process of its own. */
function observeViteClient(source) {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, 'vite-client-probe.mjs')],
    { encoding: 'utf8', input: source, timeout: 30_000 },
  );
  assert.equal(
    result.status,
    0,
    `the Vite client did not run:\n${(result.stderr || String(result.error)).slice(-4000)}`,
  );
  return JSON.parse(result.stdout);
}

/**
 * What the archives and the client beside a report hold, recomputed. The client
 * is made again by the function of the packed plugin, so that its recorded text
 * cannot be another one.
 */
function readPackedFiles(report, directory) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-packed-files-'));
  try {
    const packages = {};
    const unpacked = {};
    for (const [name, { archive }] of Object.entries(report.packages ?? {})) {
      assert(archive, `missing archive: ${name}`);
      const file = path.join(directory, archive);
      const target = path.join(scratch, path.basename(name));
      fs.mkdirSync(target);
      const tar = spawnSync('tar', ['-xzf', file, '-C', target]);
      assert.equal(tar.status, 0, `unreadable archive: ${name}`);
      const packageDir = path.join(target, 'package');
      const inventory = fileInventory(packageDir);
      unpacked[name] = { packageDir, inventory };
      packages[name] = {
        archiveSha256: sha256(fs.readFileSync(file)),
        inventoryDigest: sha256(JSON.stringify(inventory)),
      };
    }
    const vite = unpacked['@pandamstyle/vite'];
    assert(vite, 'missing packed Vite package');
    const recorded = report.observations?.viteClient?.clientSource;
    assert(recorded, 'missing packed Vite observation');
    const source = fs.readFileSync(path.join(directory, recorded), 'utf8');
    const plugin = fs.readFileSync(
      path.join(vite.packageDir, 'src/index.js'),
      'utf8',
    );
    const maker =
      /^function clientModuleSource\(cssUrl\) \{\n {2}return `[\s\S]*?\n`;\n\}$/m.exec(
        plugin,
      )?.[0];
    const cssUrl = /^const cssUrl = (".*");$/m.exec(source)?.[1];
    assert(maker && cssUrl, 'the packed plugin makes no such Vite client');
    assert.equal(
      source,
      vm.runInNewContext(`(${maker})(${cssUrl})`),
      'the observed Vite client is not the one of the archive',
    );
    return {
      packages,
      client: {
        ...observeViteClient(source),
        clientSha256: sha256(source),
        clientOverlayMarker: hasOverlayMarker(source),
        packedOverlayFiles: overlayFiles(vite),
      },
    };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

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
      ['retain', 'remove', 'replace', 'not-applicable'].includes(
        entry.decision,
      ),
      `unknown inventory decision: ${entry.id}`,
    );
    rows.set(entry.id, {
      id: entry.id,
      decision: entry.decision,
      sourceLocation: entry.location,
      status: 'unverified',
      reason: 'No observation in this slice',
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
      Array.isArray(observation.drawn) &&
      typeof observation.clientOverlayMarker === 'boolean',
    'missing packed Vite observation',
  );
  const overlayPresent =
    packedOverlayFiles.length !== 0 ||
    observation.clientOverlayMarker ||
    observation.drawn.length !== 0 ||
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
  fileInventory,
  hasOverlayMarker,
  inventoryRows,
  listFiles,
  observeViteClient,
  overlayFiles,
  readPackedFiles,
  recordViteSurfaces,
};
