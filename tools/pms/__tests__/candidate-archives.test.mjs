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
  assertEntryPointsRun,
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
  let released;
  rewriteManifest(directory, (manifest) => {
    released = manifest.version;
    manifest.version = '0.0.9';
  });
  assert.throws(
    () => auditCandidatePackage(core, pack()),
    ({ actual, expected }) => actual === '0.0.9' && expected === released,
  );
});

test('rejects an archive of another package', (t) => {
  const { directory, pack } = fixture(t, 'core');
  rewriteManifest(directory, (manifest) => {
    manifest.name = '@pandamstyle/core-next';
  });
  assert.throws(pack, /metadata identifies a different package/);
});

for (const field of [
  'dependencies',
  'peerDependencies',
  'optionalDependencies',
]) {
  test(`rejects a core archive with ${field}`, (t) => {
    const { directory, pack } = fixture(t, 'core');
    rewriteManifest(directory, (manifest) => {
      manifest[field] = { tooling: '1.0.0' };
    });
    assert.throws(
      () => auditCandidatePackage(core, pack()),
      /tooling: '1\.0\.0'/,
    );
  });
}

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

test('rejects an internal dependency of another kind and bundled dependencies', async (t) => {
  for (const [name, change, error] of [
    [
      'peer dependency',
      (manifest) => {
        manifest.peerDependencies = {
          '@pandamstyle/compiler': manifest.version,
        };
      },
      /must declare @pandamstyle\/compiler in dependencies/,
    ],
    ...['bundleDependencies', 'bundledDependencies'].map((field) => [
      field,
      (manifest) => {
        manifest[field] = ['@pandamstyle/compiler'];
      },
      /must not bundle dependencies/,
    ]),
  ])
    await t.test(name, (t) => {
      const packed = fixture(t, 'agent').pack();
      const file = path.join(packed.packageDir, 'package.json');
      auditCandidatePackage(agent, packed);
      change(packed.manifest);
      fs.writeFileSync(file, JSON.stringify(packed.manifest));
      assert.throws(() => auditCandidatePackage(agent, packed), error);
    });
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
  await t.test('bin without its mode', (t) => {
    const packed = fixture(t, 'agent').pack();
    fs.chmodSync(
      path.join(packed.packageDir, 'bin/pandamstyle-agent.js'),
      0o644,
    );
    assert.throws(
      () => auditCandidatePackage(agent, packed),
      /bin is not executable/,
    );
  });
});

test('core runtime must use only internal module references', async (t) => {
  for (const [source, error, file] of [
    ["import '@pandamstyle/agent';", /forbidden runtime imports/],
    ["export * from 'node:fs';", /forbidden runtime imports/],
    ["export * from './missing.js';", /forbidden runtime imports/],
    ["require('tooling');", /CommonJS require reference/],
    ['import(specifier);', /nonliteral dynamic import/],
    ["import tool = require('tooling');", /forbidden runtime imports/, 'x.ts'],
    ["import tool = require('./no.js');", /forbidden runtime imports/, 'x.cts'],
    ["export type A = import('tooling').A;", /forbidden runtime/, 'x.d.ts'],
    ["export type A = typeof import('tooling');", /forbidden runtime/, 'x.ts'],
    ['/// <reference types="tooling" />', /reference directive/, 'types.ts'],
    ['///<reference path="../../x.d.ts"/>', /reference directive/, 'x.d.ts'],
    ["export {}; declare module 'tooling' {}", /forbidden runtime/, 'x.ts'],
    ['/** @jsxImportSource tooling */ <a />;', /core has JSX/, 'x.tsx'],
    ["import 'tooling';", /forbidden runtime imports/, 'x.mts'],
    ["import 'tooling';", /forbidden runtime imports/, 'x.d.cts'],
  ].map(([source, error, file = 'index.js']) => [source, error, file])) {
    await t.test(`${file}: ${source}`, (t) => {
      const packed = fixture(t, 'core').pack();
      auditCandidatePackage(core, packed);
      inspectBrowserArtifact('core-tarball', packed.packageDir);
      fs.appendFileSync(
        path.join(packed.packageDir, 'src', file),
        `\n${source}\n`,
      );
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
  const versioned = JSON.parse(originalLock);
  versioned.packages[`node_modules/${core}`].version = '0.0.9';
  fs.writeFileSync(lockPath, JSON.stringify(versioned));
  assert.throws(verify, /lockfile version differs from the archive/);
  fs.writeFileSync(lockPath, originalLock);

  const archiveBytes = fs.readFileSync(packed.archive);
  fs.appendFileSync(packed.archive, 'replaced');
  assert.throws(verify, /archive differs from npm pack integrity/);
  const { integrity } = packed.entry;
  packed.entry.integrity = `sha512-${createHash('sha512').update(fs.readFileSync(packed.archive)).digest('base64')}`;
  assert.throws(verify, /archive changed during qualification/);
  packed.entry.integrity = integrity;
  fs.writeFileSync(packed.archive, archiveBytes);
  assert.doesNotThrow(verify);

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

test('refuses an installed entry point that does not run', async (t) => {
  const name = '@pandamstyle/compiler';
  const exports = {
    '.': { import: './index.mjs' },
    './agent': { import: './agent.mjs' },
    './package.json': './package.json',
  };
  const install = (t, files = {}) => {
    const consumerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-entry-'));
    t.after(() => fs.rmSync(consumerDir, { force: true, recursive: true }));
    const root = path.join(consumerDir, 'node_modules', name);
    const bin = path.join(consumerDir, 'node_modules/.bin');
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(bin);
    for (const [file, source] of Object.entries({
      'package.json': JSON.stringify({ name, type: 'module', exports }),
      'index.mjs': 'export const compile = 1;',
      'agent.mjs': 'export const startOwnerBridge = 1;',
      'cli.mjs': `#!${process.execPath}
process.stdout.write('{"outcome":"invalid-input"}\\n');
process.exitCode = 20;`,
      ...files,
    }))
      fs.writeFileSync(path.join(root, file), source, { mode: 0o755 });
    fs.symlinkSync(
      path.join(root, 'cli.mjs'),
      path.join(bin, 'pandamstyle-agent'),
    );
    return consumerDir;
  };
  const run = (t, files, bin = { 'pandamstyle-agent': './cli.mjs' }) =>
    assertEntryPointsRun(install(t, files), { [name]: { exports, bin } });

  assert.deepEqual(run(t), {
    [name]: {
      modules: [name, `${name}/agent`],
      commands: ['pandamstyle-agent'],
    },
  });
  for (const [description, files, bin, error] of [
    [
      'a subpath that throws',
      { 'agent.mjs': "throw new Error('broken');" },
      undefined,
      /compiler\/agent does not load from the installed archive/,
    ],
    [
      'a subpath with an absent import',
      { 'agent.mjs': "export * from './absent.mjs';" },
      undefined,
      /compiler\/agent does not load from the installed archive/,
    ],
    [
      'a module without exports',
      { 'index.mjs': 'export {};' },
      undefined,
      /compiler does not load from the installed archive/,
    ],
    [
      'a command that throws',
      { 'cli.mjs': `#!${process.execPath}\nthrow new Error('broken');` },
      undefined,
      /installed command pandamstyle-agent does not run \(exit 1\)/,
    ],
    [
      'a command that does nothing',
      { 'cli.mjs': `#!${process.execPath}\nprocess.exitCode = 20;` },
      undefined,
      /installed command pandamstyle-agent does not run \(exit 20\)/,
    ],
    [
      'a command without an expected answer',
      {},
      { 'pms-other': './cli.mjs' },
      /add it to BARE_COMMANDS in tools\/pms\/package-qualification\.js/,
    ],
  ])
    await t.test(description, (t) =>
      assert.throws(() => run(t, files, bin), error),
    );
});
