#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

/**
 * Runs qualify-host-pages.mjs in an external consumer, once for each Node:
 *
 *   node tools/pilot/run-host-pages.js <vite|rsbuild> <consumer> <output> [node...]
 *
 * The consumer has the packed packages, the host, its React plugin, React and
 * playwright-core. Each Node writes `host-pages-<version>.json` and a log.
 */

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { qualifyBrowser } = require('../pms/browser');

const STAGED = [
  'tools/pilot/qualify-host-pages.mjs',
  'tools/pms/host-pages.mjs',
  'tools/pms/host-contracts.mjs',
  'tools/pms/style-policy.mjs',
  'tools/pms/engines.mjs',
  'tools/pms/host-css-identity.mjs',
  'tools/pms/css-equivalence.cjs',
];

function runHostPages(host, consumer, output, nodes = [process.execPath]) {
  const repo = path.resolve(__dirname, '../..');
  const env = { ...process.env, PMS_CHROMIUM: qualifyBrowser().executable };
  delete env.NODE_PATH;
  fs.mkdirSync(output, { recursive: true });
  for (const file of STAGED)
    fs.copyFileSync(
      path.join(repo, file),
      path.join(consumer, path.basename(file)),
    );
  return nodes.map((node) => {
    const version = spawnSync(node, ['--version'], {
      encoding: 'utf8',
    }).stdout.trim();
    const report = path.join(output, `host-pages-${version}.json`);
    const result = spawnSync(
      node,
      ['--experimental-vm-modules', 'qualify-host-pages.mjs', host, report],
      { cwd: consumer, env, encoding: 'utf8', maxBuffer: 48 * 1024 * 1024 },
    );
    if (result.error) throw result.error;
    const log = result.stdout + result.stderr;
    fs.writeFileSync(path.join(output, `host-pages-${version}.log`), log);
    assert.equal(result.status, 0, log.slice(-10000));
    const { pass, modes } = JSON.parse(fs.readFileSync(report, 'utf8'));
    assert.equal(pass, true);
    const ms = modes.reduce((sum, mode) => sum + mode.ms, 0);
    console.log(
      `${host} pages on Node ${version}: ${modes.length} cases, ${ms} ms`,
    );
    return { node: version, pass, cases: modes.length, ms };
  });
}

module.exports = { runHostPages };

if (require.main === module) {
  const [host, consumer, output, ...nodes] = process.argv.slice(2);
  assert.ok(
    host && consumer && output,
    'usage: <vite|rsbuild> <consumer> <output> [node...]',
  );
  runHostPages(
    host,
    path.resolve(consumer),
    path.resolve(output),
    nodes.length > 0 ? nodes : undefined,
  );
}
