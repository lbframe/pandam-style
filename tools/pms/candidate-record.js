#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-15.1 (#77): the record of the six archives of a release candidate, and the
 * checks of the archives and of an installed copy against it.
 *
 *   node tools/pms/candidate-record.js archives <candidate.v1.json> <directory>
 *   node tools/pms/candidate-record.js installed <candidate.v1.json> <project>
 *
 * `package-qualification.js --candidate-archives` writes the record. It holds no
 * time and no path: two runs on one commit and one toolchain write the same one.
 */

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { fileInventory } = require('./packed-surface.js');

const KIND = 'pandamstyle-release-candidate-v1';
const SLUGS = ['agent', 'compiler', 'core', 'next', 'rsbuild', 'vite'];
const SCOPE = '@pandamstyle';
const NAMES = SLUGS.map((slug) => `${SCOPE}/${slug}`);

const digest = (algorithm, bytes, encoding) =>
  crypto.createHash(algorithm).update(bytes).digest(encoding);

/** `packages` maps each name to what `packOne` returned for it. */
function candidateRecord({ commit, tree, version, toolchain, packages }) {
  return {
    kind: KIND,
    published: false,
    version,
    commit,
    tree,
    toolchain,
    archives: Object.fromEntries(
      NAMES.map((name) => {
        const { archive, archiveSha256, entry, inventory } = packages[name];
        return [
          name,
          {
            file: path.basename(archive),
            sha256: archiveSha256,
            integrity: entry.integrity,
            files: inventory,
          },
        ];
      }),
    ),
  };
}

function readRecord(file) {
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(record.kind, KIND, `${file} is not a candidate record`);
  assert.deepEqual(
    Object.keys(record.archives).sort(),
    NAMES,
    'the record does not name the six packages',
  );
  for (const [name, { file: archive }] of Object.entries(record.archives))
    assert.equal(
      archive,
      `pandamstyle-${name.slice(SCOPE.length + 1)}-${record.version}.tgz`,
      `${name} has not the version of the record`,
    );
  return record;
}

/** The directory holds the six recorded archives, byte for byte, and no other. */
function assertRecordedArchives(record, directory) {
  const expected = Object.values(record.archives).map(({ file }) => file);
  assert.deepEqual(
    fs
      .readdirSync(directory)
      .filter((file) => file.endsWith('.tgz'))
      .sort(),
    expected.sort(),
    `${directory} does not hold the six archives of the record`,
  );
  for (const { file, sha256 } of Object.values(record.archives))
    assert.equal(
      digest('sha256', fs.readFileSync(path.join(directory, file)), 'hex'),
      sha256,
      `${file} is not the recorded archive`,
    );
}

/** Each installed `@pandamstyle` package, also a nested one and a pnpm one. */
function installedCopies(modules, found = new Map()) {
  if (!fs.existsSync(modules)) return found;
  for (const entry of fs.readdirSync(modules, { withFileTypes: true })) {
    const target = path.join(modules, entry.name);
    if (entry.name === '.pnpm') {
      for (const item of fs.readdirSync(target))
        installedCopies(path.join(target, item, 'node_modules'), found);
    } else if (entry.name.startsWith('@')) {
      for (const slug of fs.readdirSync(target)) {
        const copy = path.join(target, slug);
        if (entry.name === SCOPE)
          found.set(fs.realpathSync(copy), `${SCOPE}/${slug}`);
        if (!fs.lstatSync(copy).isSymbolicLink())
          installedCopies(path.join(copy, 'node_modules'), found);
      }
    } else if (entry.isDirectory())
      installedCopies(path.join(target, 'node_modules'), found);
  }
  return found;
}

/**
 * Every `@pandamstyle` file below `project/node_modules` is the one of the
 * record. Returns the names that are installed.
 */
function assertInstalledCandidate(record, project) {
  const root = fs.realpathSync(project);
  const copies = installedCopies(path.join(root, 'node_modules'));
  const names = [...new Set(copies.values())].sort();
  for (const name of [`${SCOPE}/compiler`, `${SCOPE}/core`])
    assert(names.includes(name), `${name} is not installed in ${project}`);
  for (const [directory, name] of copies) {
    const where = path.relative(root, directory);
    assert(
      where.split(path.sep)[0] !== '..' && !path.isAbsolute(where),
      `${name} is a link that leaves the project, not an installed archive`,
    );
    const recorded = record.archives[name];
    assert(recorded, `${name} is not a package of the candidate`);
    const { version } = JSON.parse(
      fs.readFileSync(path.join(directory, 'package.json'), 'utf8'),
    );
    assert.equal(
      version,
      record.version,
      `${where} has another version than the candidate`,
    );
    const actual = new Map(
      fileInventory(directory)
        .filter(({ path: file }) => !file.startsWith('node_modules/'))
        .map(({ path: file, sha256 }) => [file, sha256]),
    );
    const differing = recorded.files
      .filter(({ path: file, sha256 }) => actual.get(file) !== sha256)
      .map(({ path: file }) => file);
    for (const { path: file } of recorded.files) actual.delete(file);
    assert.deepEqual(
      [...differing, ...actual.keys()],
      [],
      `${where} is not the recorded archive`,
    );
  }
  return names;
}

// Text that no archive can hold: the machine of the build, and credentials.
const PRIVATE_TEXT = {
  'a home directory': /(?:\/home|\/Users|[A-Z]:\\\\?Users)[\\/]+[\w.-]+[\\/]/,
  'a private key': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  'an npm token': /\bnpm_[A-Za-z0-9]{36}\b|:_authToken\s*=/,
  'a GitHub token':
    /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22})/,
  'an API key': /\b(?:AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{32})/,
};
const TEST_FILE = /(?:[-.]test|\.spec|\.stories)\.[cm]?[jt]sx?$/;

/** No test, no private path and no secret in the files of an unpacked archive. */
function assertPublicContents(name, directory, privatePaths = []) {
  for (const { path: file } of fileInventory(directory)) {
    assert(!TEST_FILE.test(file), `${name} ships a test: ${file}`);
    const text = fs.readFileSync(path.join(directory, file), 'latin1');
    for (const secret of privatePaths)
      assert(
        !text.includes(secret),
        `${name} ${file} holds a path of the machine that built it`,
      );
    for (const [what, pattern] of Object.entries(PRIVATE_TEXT))
      assert(!pattern.test(text), `${name} ${file} holds ${what}`);
  }
}

// Built before `npm pack`, so Git does not have them.
const BUILT = {
  [`${SCOPE}/compiler`]: /^lib\//,
  [`${SCOPE}/agent`]: /^lib\//,
};

/** Every packed file is in the commit, except what the build writes. */
function assertCommittedFiles(name, inventory, committed) {
  const extra = inventory
    .map(({ path: file }) => file)
    .filter((file) => !committed.has(file) && !BUILT[name]?.test(file));
  assert.deepEqual(extra, [], `${name} packs files that the commit has not`);
}

module.exports = {
  assertCommittedFiles,
  assertInstalledCandidate,
  assertPublicContents,
  assertRecordedArchives,
  candidateRecord,
  readRecord,
};

if (require.main === module) {
  const [mode, file, target, ...rest] = process.argv.slice(2);
  try {
    assert(
      ['archives', 'installed'].includes(mode) && target && rest.length === 0,
      'usage: candidate-record.js archives|installed <candidate.v1.json> <directory>',
    );
    const record = readRecord(file);
    const checked =
      mode === 'archives'
        ? (assertRecordedArchives(record, target), NAMES)
        : assertInstalledCandidate(record, target);
    process.stdout.write(
      `candidate ${record.version} of ${record.commit}: ${checked.join(', ')}\n`,
    );
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
