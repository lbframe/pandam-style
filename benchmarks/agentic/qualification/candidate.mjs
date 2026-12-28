/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The candidate as an evaluated product (POLICY.v2.md section 6): the archives
// that `tools/pms/package-qualification.js --candidate-archives` packed from a
// clean commit, and the source archive of that commit, in one directory with a
// manifest. The binding checks every digest again and ties both to the commit.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { treeDigest } from '../src/fs-tree.mjs';
import {
  AGENT_DOC_PATHS,
  BINDING_SCHEMA,
  extractAgentDocs,
} from '../runner/src/store.mjs';
import {
  digestJson,
  fileSha256,
  readJson,
  sha256,
  writeJson,
} from '../runner/src/util.mjs';

export const CANDIDATE_KIND = 'pandamstyle-candidate-manifest';
const REPORT_KIND = 'pandamstyle-candidate-archive-qualification-v1';

const refuse = (message) =>
  Object.assign(new Error(message), { code: 'candidate' });

function run(command, args, options = {}) {
  const r = spawnSync(command, args, {
    maxBuffer: 512 * 1024 * 1024,
    ...options,
  });
  if (r.status !== 0)
    throw refuse(
      `${command} ${args[0]} failed: ${String(r.stderr).slice(-400)}`,
    );
  return r.stdout;
}

const integrityOf = (file) =>
  `sha512-${crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64')}`;

/** Commit that `git archive` wrote in the archive's header. */
function commitOfArchive(file) {
  const tar = run('gzip', ['-dc', file]);
  return run('git', ['get-tar-commit-id'], { input: tar }).toString().trim();
}

const readFromArchive = (file, member) =>
  run('tar', ['-xzOf', file, member]).toString('utf8');

/** Names and versions of the packages the commit publishes. */
function publishedPackages(archive) {
  const members = run('tar', ['-tzf', archive]).toString('utf8').split('\n');
  return members
    .filter((m) => /^[^/]+\/packages\/[^/]+\/package\.json$/.test(m))
    .map((m) => JSON.parse(readFromArchive(archive, m)))
    .filter((p) => p.private !== true)
    .map(({ name, version }) => ({ name, version }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/**
 * Makes the candidate store from the output of the packing command: copies its
 * archives, archives the commit they were packed from and writes
 * `candidate.v1.json`. `dest` must not exist.
 */
export function packCandidate({ archivesDir, dest, repo, epoch }) {
  const reportFile = path.join(archivesDir, 'report.json');
  const report = readJson(reportFile);
  if (report.documentKind !== REPORT_KIND || report.status !== 'passed')
    throw refuse(`${reportFile} is not a passed ${REPORT_KIND}`);
  if (report.workspaceDirty !== false)
    throw refuse('the candidate was packed from a modified checkout');
  if (fs.existsSync(dest)) throw refuse(`${dest} exists`);
  const commit = report.testedCommit;
  fs.mkdirSync(path.join(dest, 'packages'), { recursive: true });
  fs.mkdirSync(path.join(dest, 'source'));
  const packages = Object.entries(report.packages).map(([name, p]) => {
    const file = `packages/${path.basename(p.archive)}`;
    fs.copyFileSync(path.join(archivesDir, p.archive), path.join(dest, file));
    return {
      name,
      version: p.manifest.version,
      registry: { file, sha256: p.archiveSha256, integrity: p.npmIntegrity },
    };
  });
  const short = commit.slice(0, 7);
  const file = `source/pandamstyle-${short}.tar.gz`;
  // From the top of the checkout: `git archive` archives its own directory.
  const top = run('git', ['rev-parse', '--show-toplevel'], { cwd: repo })
    .toString()
    .trim();
  const tar = run(
    'git',
    ['archive', '--format=tar', `--prefix=pandamstyle-${short}/`, commit],
    { cwd: top },
  );
  fs.writeFileSync(
    path.join(dest, file),
    run('gzip', ['-n', '-9'], { input: tar }),
  );
  const manifest = {
    schemaVersion: 1,
    kind: CANDIDATE_KIND,
    // The epoch it is evaluated under, not one it defines.
    epoch,
    source: {
      commit,
      tree: report.testedTree,
      archive: { file, sha256: fileSha256(path.join(dest, file)) },
    },
    packages,
    packing: {
      reportSha256: fileSha256(reportFile),
      toolchain: report.toolchain,
    },
  };
  writeJson(path.join(dest, 'candidate.v1.json'), manifest);
  return manifest;
}

/**
 * Binds a candidate store: every archive matches its digest, the source
 * archive is the one of the commit, and the packages are those the commit
 * publishes. `node` is the control's: the runtime is not the product's.
 */
export function bindCandidate({
  storeDir,
  node,
  expectedManifestSha256 = null,
}) {
  const manifestPath = path.join(storeDir, 'candidate.v1.json');
  const bytes = fs.readFileSync(manifestPath);
  const manifestSha256 = sha256(bytes);
  if (
    expectedManifestSha256 != null &&
    manifestSha256 !== expectedManifestSha256
  )
    throw refuse(
      `candidate manifest sha256 ${manifestSha256} is not the configured ${expectedManifestSha256}`,
    );
  const manifest = JSON.parse(bytes.toString('utf8'));
  if (manifest.kind !== CANDIDATE_KIND)
    throw refuse(`${manifestPath}: kind ${manifest.kind}`);
  const verified = [];
  const check = (rel, expected) => {
    const file = path.resolve(storeDir, rel);
    if (!file.startsWith(path.resolve(storeDir) + path.sep))
      throw refuse(`archive outside the candidate store: ${rel}`);
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile())
      throw refuse(`missing archive ${rel}`);
    const got = fileSha256(file);
    if (got !== expected)
      throw refuse(`archive ${rel} does not match its digest`);
    verified.push({ file: rel, sha256: got });
    return file;
  };
  const { commit, tree, archive } = manifest.source;
  const source = check(archive.file, archive.sha256);
  if (commitOfArchive(source) !== commit)
    throw refuse(`the source archive is not the one of commit ${commit}`);
  const packages = manifest.packages
    .map((p) => {
      const file = check(p.registry.file, p.registry.sha256);
      if (integrityOf(file) !== p.registry.integrity)
        throw refuse(`archive ${p.registry.file} does not match its integrity`);
      const own = JSON.parse(readFromArchive(file, 'package/package.json'));
      if (own.name !== p.name || own.version !== p.version)
        throw refuse(
          `archive ${p.registry.file} holds ${own.name}@${own.version}`,
        );
      return {
        name: p.name,
        version: p.version,
        file: p.registry.file,
        sha256: p.registry.sha256,
        integrity: p.registry.integrity,
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const published = publishedPackages(source);
  if (
    digestJson(published) !==
    digestJson(packages.map(({ name, version }) => ({ name, version })))
  )
    throw refuse(
      `the archives are not the packages of commit ${commit}: ${published.map((p) => `${p.name}@${p.version}`).join(', ')}`,
    );
  const agentDocsDir = extractAgentDocs({ storeCopy: storeDir, manifest });
  const binding = {
    schema: BINDING_SCHEMA,
    epoch: manifest.epoch,
    source: {
      commit,
      tree,
      archiveFile: archive.file,
      archiveSha256: archive.sha256,
      version: packages[0].version,
    },
    packages,
    node,
    agentDocs: {
      from: 'source-archive',
      paths: AGENT_DOC_PATHS,
      treeDigest: treeDigest(agentDocsDir),
    },
    provenance: {
      kind: 'candidate-manifest',
      manifestSha256,
      manifestSource: 'candidate.v1.json',
    },
    storeCopy: {
      path: path.basename(path.resolve(storeDir)),
      verifiedArtifacts: verified,
      archiveVerify: null,
    },
  };
  binding.digest = digestJson(binding);
  return { binding, agentDocsDir };
}

// A command in a document: what `npx` runs, what is run from
// `node_modules/.bin/`, or a name of the product at the start of a code span or
// of a line of an example.
const COMMAND =
  /(?:\bnpx(?:\s+--?[\w-]+)*\s+|\bnode_modules\/\.bin\/)([\w@][\w@./-]*)|(?<=^|`)(pandamstyle-[a-z-]+)(?=[\s`])/gm;

/** The commands that the agent documents of a product tell an agent to run. */
export function documentedCommands(agentDocsDir) {
  const names = new Set();
  for (const file of fs.readdirSync(agentDocsDir, { recursive: true }))
    if (file.endsWith('.md'))
      for (const m of fs
        .readFileSync(path.join(agentDocsDir, file), 'utf8')
        .matchAll(COMMAND))
        names.add(m[1] ?? m[2]);
  return [...names].sort();
}

/**
 * Documented commands that no closure (`{ dir }`) installs. npm links the
 * commands of the packages at the top of `node_modules`, and only those.
 */
export function missingCommands({ agentDocsDir, closures }) {
  const installed = new Set();
  for (const { dir } of closures) {
    const lock = readJson(path.join(path.resolve(dir), 'package-lock.json'));
    for (const [at, entry] of Object.entries(lock.packages))
      if (at.lastIndexOf('node_modules/') === 0)
        for (const name of Object.keys(entry.bin ?? {})) installed.add(name);
  }
  return documentedCommands(agentDocsDir).filter((n) => !installed.has(n));
}
