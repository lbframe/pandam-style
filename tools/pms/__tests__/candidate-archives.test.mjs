/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import candidate from '../candidate-record.js';
import qualification from '../package-qualification.js';

const {
  assertCommittedFiles,
  assertInstalledCandidate,
  assertPublicContents,
  assertRecordedArchives,
  candidateRecord,
  readRecord,
} = candidate;
const {
  assertCleanTree,
  assertDelivery,
  assertEntryPointsRun,
  assertEntryTypes,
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

test('rejects a missing export and an added file', (t) => {
  for (const [name, change, error] of [
    [
      'missing',
      (directory) =>
        rewriteManifest(directory, (manifest) => {
          delete manifest.exports['./package.json'];
        }),
      /'\.\/package\.json'/,
    ],
    [
      'absent target',
      (directory) => fs.unlinkSync(path.join(directory, 'src/index.js')),
      /src\/index\.js/,
    ],
    [
      'added',
      (directory) => {
        fs.mkdirSync(path.join(directory, 'src/notes'));
        fs.writeFileSync(path.join(directory, 'src/notes/a.md'), 'notes');
      },
      /src\/notes\/a\.md/,
    ],
  ]) {
    const { directory, pack } = fixture(t, 'core');
    change(directory);
    assert.throws(() => auditCandidatePackage(core, pack()), error, name);
  }
});

test('rejects a packed file that the commit has not', (t) => {
  const packed = fixture(t, 'core').pack();
  const files = packed.inventory.map((file) => file.path);
  assertCommittedFiles(core, packed.inventory, new Set(files));
  assert.throws(
    () => assertCommittedFiles(core, packed.inventory, new Set(files.slice(1))),
    /packs files that the commit has not/,
  );
});

test('rejects a tree with a changed or an added file', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-candidate-tree-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  assertCleanTree(root);
  fs.writeFileSync(path.join(root, 'added.js'), '');
  assert.throws(() => assertCleanTree(root), /needs a clean tree/);
});

test('rejects a test, a private path and a secret in an archive', (t) => {
  const packed = fixture(t, 'core').pack();
  const check = () => assertPublicContents(core, packed.packageDir, ['/build']);
  check();
  // In parts, so that no scan of this repository finds a credential here.
  const token = (kind, mark, length) => kind + mark + 'a1B2'.repeat(length / 4);
  for (const [file, text, error] of [
    ['src/index.test.js', '', /ships a test/],
    ['src/index-test.js', '', /ships a test/],
    ['src/a.js', '// /build/packages/core', /path of the machine/],
    ['src/a.js', `// ${['', 'home', 'someone', 'x'].join('/')}`, /home direct/],
    ['src/a.js', token('npm', '_', 36), /an npm token/],
    ['src/a.js', token('ghp', '_', 36), /a GitHub token/],
    ['src/a.js', token('sk', '-', 32), /an API key/],
    ['src/a.js', `-----BEGIN ${'PRIVATE'} KEY-----`, /a private key/],
  ]) {
    const added = path.join(packed.packageDir, file);
    fs.writeFileSync(added, text);
    assert.throws(check, error, `${file}: ${text}`);
    fs.unlinkSync(added);
  }
  check();
});

/** A record of six small packages, their archives and an installed copy. */
function recorded(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-candidate-record-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const version = '0.0.1';
  const project = path.join(root, 'project');
  const packages = {};
  for (const slug of ['agent', 'compiler', 'core', 'next', 'rsbuild', 'vite']) {
    const name = `@pandamstyle/${slug}`;
    const source = path.join(root, 'sources', slug);
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(
      path.join(source, 'package.json'),
      JSON.stringify({ name, version }),
    );
    fs.writeFileSync(path.join(source, 'index.js'), `// ${slug}\n`);
    packages[name] = packOne(name, path.join(root, slug), 'one', [], source);
    fs.cpSync(
      packages[name].packageDir,
      path.join(project, 'node_modules', name),
      { recursive: true },
    );
  }
  const archives = path.join(root, 'archives');
  fs.mkdirSync(archives);
  for (const { archive } of Object.values(packages))
    fs.copyFileSync(archive, path.join(archives, path.basename(archive)));
  const record = candidateRecord({
    commit: 'c',
    tree: 't',
    version,
    toolchain: {},
    packages,
  });
  const file = path.join(root, 'candidate.v1.json');
  fs.writeFileSync(file, JSON.stringify(record));
  return { root, archives, file, project, record };
}

test('a record rejects changed, missing and added archives', (t) => {
  const { archives, file, record } = recorded(t);
  const check = () => assertRecordedArchives(readRecord(file), archives);
  check();
  const archive = path.join(archives, record.archives[core].file);
  const bytes = fs.readFileSync(archive);
  const changed = Buffer.from(bytes);
  changed[changed.length - 1] ^= 1;
  fs.writeFileSync(archive, changed);
  assert.throws(check, /is not the recorded archive/);
  fs.unlinkSync(archive);
  assert.throws(check, /does not hold the six archives/);
  fs.writeFileSync(archive, bytes);
  fs.writeFileSync(path.join(archives, 'other.tgz'), bytes);
  assert.throws(check, /does not hold the six archives/);
  fs.unlinkSync(path.join(archives, 'other.tgz'));
  check();
});

test('a record of another kind, version or set of packages is rejected', (t) => {
  const { file, record } = recorded(t);
  readRecord(file);
  const { [core]: _, ...five } = record.archives;
  for (const [change, error] of [
    [{ kind: 'other' }, /is not a candidate record/],
    [{ version: '0.0.2' }, /has not the version of the record/],
    [{ archives: five }, /does not name the six packages/],
  ]) {
    fs.writeFileSync(file, JSON.stringify({ ...record, ...change }));
    assert.throws(() => readRecord(file), error);
  }
});

test('an installed copy that is not the recorded one is rejected', async (t) => {
  for (const [name, change, error] of [
    [
      'a changed file',
      ({ installed }) =>
        fs.appendFileSync(path.join(installed, 'index.js'), '//'),
      /is not the recorded archive[\s\S]*index\.js/,
    ],
    [
      'a missing file',
      ({ installed }) => fs.unlinkSync(path.join(installed, 'index.js')),
      /is not the recorded archive[\s\S]*index\.js/,
    ],
    [
      'an added file',
      ({ installed }) => fs.writeFileSync(path.join(installed, 'b.js'), ''),
      /is not the recorded archive[\s\S]*b\.js/,
    ],
    [
      'another version',
      ({ installed }) =>
        rewriteManifest(installed, (manifest) => {
          manifest.version = '0.0.2';
        }),
      /has another version than the candidate/,
    ],
    [
      'a package that is not installed',
      ({ installed }) => fs.rmSync(installed, { recursive: true }),
      /core is not installed/,
    ],
    [
      'a link to a workspace',
      ({ installed, root }) => {
        fs.rmSync(installed, { recursive: true });
        fs.symlinkSync(path.join(root, 'sources/core'), installed);
      },
      /is a link that leaves the project/,
    ],
    [
      'a second copy below another package',
      ({ installed, project }) => {
        const nested = path.join(
          project,
          'node_modules/some-library/node_modules',
          core,
        );
        fs.cpSync(installed, nested, { recursive: true });
        fs.appendFileSync(path.join(nested, 'index.js'), '//');
      },
      /some-library[\s\S]*is not the recorded archive/,
    ],
    [
      'a copy in the store of pnpm',
      ({ installed, project }) => {
        const stored = path.join(
          project,
          'node_modules/.pnpm/core@0.0.1/node_modules',
          core,
        );
        fs.cpSync(installed, stored, { recursive: true });
        fs.appendFileSync(path.join(stored, 'index.js'), '//');
      },
      /\.pnpm[\s\S]*is not the recorded archive/,
    ],
  ])
    await t.test(name, (t) => {
      const made = recorded(t);
      const { file, project } = made;
      const check = () => assertInstalledCandidate(readRecord(file), project);
      assert.equal(check().length, 6);
      change({ ...made, installed: path.join(project, 'node_modules', core) });
      assert.throws(check, error);
    });
});

test('the command answers for a good and for a wrong copy', (t) => {
  const { file, project } = recorded(t);
  const script = fileURLToPath(
    new URL('../candidate-record.js', import.meta.url),
  );
  const run = () =>
    spawnSync(process.execPath, [script, 'installed', file, project], {
      encoding: 'utf8',
    });
  assert.equal(run().status, 0);
  assert.match(run().stdout, /^candidate 0\.0\.1 of c: @pandamstyle\/agent/);
  fs.appendFileSync(
    path.join(project, 'node_modules', core, 'index.js'),
    '// changed',
  );
  assert.equal(run().status, 1);
  assert.match(run().stderr, /is not the recorded archive/);
});

test('rejects an entry without its types', (t) => {
  const { root, pack } = fixture(t, 'core');
  const packed = pack();
  const consumerDir = path.join(root, 'types');
  const installed = path.join(consumerDir, 'node_modules', core);
  fs.cpSync(packed.packageDir, installed, { recursive: true });
  const packages = { [core]: { first: packed } };
  const check = () => assertEntryTypes(consumerDir, [core], packages);
  assert(check().entries.includes(core));
  const { types } = packed.manifest.exports['.'];
  fs.writeFileSync(path.join(installed, types), 'export {};\n');
  assert.throws(check, /TS2322/);
  fs.unlinkSync(path.join(installed, types));
  assert.throws(check, /TS7016|TS2307/);
});

test('rejects a delivery without its sources, font or image', async (t) => {
  const deliver = (t, change) => {
    const consumerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-delivery-'));
    t.after(() => fs.rmSync(consumerDir, { force: true, recursive: true }));
    const scope = path.join(consumerDir, 'node_modules/@pandamstyle');
    const compiler = path.join(scope, 'compiler');
    fs.mkdirSync(compiler, { recursive: true });
    const workspace = (slug) =>
      fileURLToPath(new URL(`../../../packages/${slug}`, import.meta.url));
    fs.symlinkSync(workspace('next'), path.join(scope, 'next'));
    const lib = (file) =>
      JSON.stringify(path.join(workspace('compiler'), 'lib', file));
    fs.writeFileSync(
      path.join(compiler, 'package.json'),
      JSON.stringify({
        name: '@pandamstyle/compiler',
        type: 'module',
        exports: { '.': './index.mjs', './config': './config.mjs' },
      }),
    );
    fs.writeFileSync(
      path.join(compiler, 'config.mjs'),
      `export * from ${lib('config.mjs')};\n`,
    );
    // The real compiler, with one fault in what it answers.
    fs.writeFileSync(
      path.join(compiler, 'index.mjs'),
      `import fs from 'node:fs';
import path from 'node:path';
import * as real from ${lib('index.mjs')};
export const createProjectSession = (options) => {
  const session = { ...real.createProjectSession(options) };
  const after = (method, change) => {
    const call = session[method].bind(session);
    session[method] = async (...args) => change(await call(...args));
  };
  const editMap = (text, change) => {
    const map = JSON.parse(text);
    change(map);
    return JSON.stringify(map);
  };
  ${change}
  return session;
};
`,
    );
    return assertDelivery(consumerDir);
  };
  const good = deliver(t, '');
  assert.equal(good.maps.page.source, 'src/page.jsx');
  assert.equal(good.maps.stylesheet.source, 'src/page.jsx');
  assert.equal(Object.keys(good.files).length, 2);
  for (const [name, change, error] of [
    [
      'a page map without a mapping',
      "after('readArtifact', (page) => ({ ...page, sourceMap: editMap(page.sourceMap, (map) => { map.mappings = ''; }) }));",
      /no mapping leads from delivery-marker/,
    ],
    [
      'a page map to another source',
      "after('readArtifact', (page) => ({ ...page, sourceMap: editMap(page.sourceMap, (map) => { map.sources = ['x.js']; }) }));",
      /x\.js/,
    ],
    [
      'a stylesheet map without a mapping',
      "after('readGeneratedArtifacts', (set) => ({ ...set, files: set.files.map((file) => file.kind === 'css' ? { ...file, sourceMap: editMap(file.sourceMap, (map) => { map.mappings = ''; }) } : file) }));",
      /no mapping leads from display:/,
    ],
    [
      'a font or an image that is not published',
      "after('compile', () => { fs.rmSync(path.join(options.outDir, 'assets'), { recursive: true }); });",
      /ENOENT/,
    ],
    [
      'a stylesheet without their addresses',
      "after('readGeneratedArtifacts', (set) => ({ ...set, files: set.files.map((file) => file.kind === 'css' ? { ...file, content: file.content.replaceAll('url(', 'uri(') } : file) }));",
      /does not lead to the font and the image/,
    ],
  ])
    await t.test(name, (t) => assert.throws(() => deliver(t, change), error));
});
