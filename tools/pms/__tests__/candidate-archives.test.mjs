/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import qualification from '../package-qualification.js';

const {
  assertInstalledArchives,
  auditCandidatePackage,
  inspectBrowserArtifact,
  packOne,
  readPackedArchive,
} = qualification;
const core = '@pandamstyle/core';
const agent = '@pandamstyle/agent';

function fixture(t, slug) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-candidate-test-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const directory = path.join(root, 'source');
  fs.cpSync(new URL(`../../../packages/${slug}/`, import.meta.url), directory, {
    filter: (file) => path.basename(file) !== 'node_modules',
    recursive: true,
  });
  return {
    root,
    directory,
    pack: () =>
      packOne(
        `@pandamstyle/${slug}`,
        path.join(root, 'pack'),
        'fixture',
        [],
        directory,
      ),
  };
}

function rewriteManifest(directory, change) {
  const file = path.join(directory, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(manifest);
  fs.writeFileSync(file, JSON.stringify(manifest));
}

test('rejects npm metadata from another package and changed archive bytes', (t) => {
  const packed = fixture(t, 'core').pack();
  assert.equal(
    packed.archiveSha256,
    createHash('sha256').update(fs.readFileSync(packed.archive)).digest('hex'),
  );
  assert.throws(
    () =>
      readPackedArchive(core, packed.archive, { ...packed.entry, name: agent }),
    /metadata identifies a different package/,
  );
  fs.appendFileSync(packed.archive, 'changed archive');
  assert.throws(
    () => readPackedArchive(core, packed.archive, packed.entry),
    /archive differs from npm pack integrity/,
  );
});

test('rejects a packed version outside the release set', (t) => {
  const { directory, pack } = fixture(t, 'core');
  rewriteManifest(directory, (manifest) => {
    manifest.version = '0.1.0-alpha.2';
  });
  assert.throws(() => auditCandidatePackage(core, pack()), /0\.1\.0-alpha\.1/);
});

test('rejects a non-exact internal dependency in an actual archive', (t) => {
  const { directory, pack } = fixture(t, 'agent');
  rewriteManifest(directory, (manifest) => {
    manifest.dependencies['@pandamstyle/compiler'] = `^${manifest.version}`;
  });
  assert.throws(
    () => auditCandidatePackage(agent, pack()),
    /must pin @pandamstyle\/compiler to the exact candidate version/,
  );
});

test('rejects missing agent resources and invalid packed executables', async (t) => {
  await t.test('missing operation reference', (t) => {
    const { directory, pack } = fixture(t, 'agent');
    fs.unlinkSync(path.join(directory, 'reference/operations.json'));
    assert.throws(
      () => auditCandidatePackage(agent, pack()),
      /missing required packed file reference\/operations\.json/,
    );
  });
  await t.test('invalid bin', (t) => {
    const { directory, pack } = fixture(t, 'agent');
    fs.writeFileSync(
      path.join(directory, 'bin/pandamstyle-agent.js'),
      'export {};\n',
    );
    assert.throws(
      () => auditCandidatePackage(agent, pack()),
      /unexpected Node shebang/,
    );
  });
});

test('core runtime must use only internal module references', async (t) => {
  for (const [source, error] of [
    ["import '@pandamstyle/agent';", /forbidden runtime imports/],
    ["export * from 'node:fs';", /forbidden runtime imports/],
    ["export * from './missing.js';", /forbidden runtime imports/],
    ["require('tooling');", /CommonJS require reference/],
    ['import(specifier);', /nonliteral dynamic import/],
  ]) {
    await t.test(source, (t) => {
      const { directory, pack } = fixture(t, 'core');
      fs.appendFileSync(path.join(directory, 'src/index.js'), `\n${source}\n`);
      const packed = pack();
      auditCandidatePackage(core, packed);
      assert.throws(
        () => inspectBrowserArtifact('core-tarball', packed.packageDir),
        error,
      );
    });
  }
});

test('binds a clean offline installation to the exact tarball and rejects mismatched proof', (t) => {
  const { root, pack } = fixture(t, 'core');
  const packed = pack();
  const manifest = auditCandidatePackage(core, packed);
  assert.deepEqual(manifest.dependencies, {});
  assert(inspectBrowserArtifact('core-tarball', packed.packageDir).length > 0);

  const consumerDir = path.join(root, 'consumer');
  fs.mkdirSync(consumerDir);
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    '{"private":true}\n',
  );
  execFileSync(
    'npm',
    [
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      packed.archive,
    ],
    { cwd: consumerDir },
  );
  const installed = path.join(consumerDir, 'node_modules', core);
  const graph = {
    installedPandamStyleRealpaths: { [core]: installed },
    packages: [{ name: core, realpath: installed }],
  };
  const packages = { [core]: { first: packed } };
  const verify = () => assertInstalledArchives(consumerDir, packages, graph);
  assert.deepEqual(verify().archives, { [core]: packed.archiveSha256 });

  const lockPath = path.join(consumerDir, 'package-lock.json');
  const originalLock = fs.readFileSync(lockPath);
  const lock = JSON.parse(originalLock);
  lock.packages[`node_modules/${core}`].integrity = 'sha512-wrong';
  fs.writeFileSync(lockPath, JSON.stringify(lock));
  assert.throws(verify, /lockfile integrity differs from the archive/);
  fs.writeFileSync(lockPath, originalLock);

  const shadowed = {
    name: core,
    realpath: path.join(installed, 'node_modules', core),
  };
  graph.packages.push(shadowed);
  assert.throws(verify, /resolves outside the candidate set/);
  graph.packages.pop();

  fs.appendFileSync(
    path.join(installed, 'src/index.js'),
    '\n// changed installation\n',
  );
  assert.throws(verify, /installed files differ from the archive/);
});
