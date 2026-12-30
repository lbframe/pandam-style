/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a build of one project shows (CE-12.2): each published byte, and each
 * identity. The warm session and the cold process read it with this one file.
 *
 *   node incremental-observe.cjs <request.json> <answer.json>
 *
 * is the cold side: one process, one session, one build.
 */

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const COMPILER = path.resolve(
  __dirname,
  '../../../../.pms-test-support/compiler-inspection.cjs',
);
const OUT = 'out';
const STATE = `.${OUT}.pms-state.json`;
const REPORTS = ['build-report.json', 'coverage.json'];

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');

/**
 * A definition is plain data, but for the references to its tokens, and for the
 * address of a package: a project has it from its own place.
 */
function decode(value, token, rootDir) {
  const inside = (item) => decode(item, token, rootDir);
  if (Array.isArray(value)) return value.map(inside);
  if (!isRecord(value)) return value;
  if (Object.hasOwn(value, '$token')) return token(value.$token);
  if (Object.hasOwn(value, '$url'))
    return pathToFileURL(path.join(rootDir, value.$url)).href;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, inside(item)]),
  );
}

/** A diagnostic without the name of the revision that it belongs to. */
function withoutRevision(value) {
  if (Array.isArray(value)) return value.map(withoutRevision);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'revision')
      .map(([key, item]) => [key, withoutRevision(item)]),
  );
}

/** The files of a directory, by their path in it, as latin1 text. */
function readTree(root, dir = root, out = {}) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) readTree(root, file, out);
    else
      out[path.relative(root, file).split(path.sep).join('/')] =
        fs.readFileSync(file, 'latin1');
  }
  return out;
}

/**
 * The published files. The two reports say how the generation was made, which
 * number it has and where the project is: a root is absolute, and a file has a
 * name from the directory of the process, or an absolute one outside of it.
 * Those are the stated exceptions, and nothing is taken from another file.
 */
function published(rootDir) {
  const tree = readTree(path.join(rootDir, OUT));
  for (const name of REPORTS) {
    if (tree[name] === undefined) continue;
    const {
      incremental: _incremental,
      revisionId: _revision,
      generationId: _generation,
      ...report
    } = JSON.parse(tree[name]);
    if (report.coverageReport != null) delete report.coverageReport.revisionId;
    tree[name] = JSON.stringify(report, null, 1)
      .replaceAll(`${rootDir}/`, '')
      .replaceAll(rootDir, '<root>');
  }
  return tree;
}

/** What the next process reads: the record of each file but the reports. */
function records(rootDir) {
  const file = path.join(rootDir, STATE);
  if (!fs.existsSync(file)) return null;
  const { files } = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((name) => {
        const { digest, size, owner, kind } = files[name];
        return [
          name,
          REPORTS.includes(name)
            ? { kind }
            : { digest, size, kind, owner: path.basename(owner) },
        ];
      }),
  );
}

/** Each byte below the output directory and beside it, for "nothing moved". */
const onDisk = (rootDir) => ({
  ...readTree(path.join(rootDir, OUT)),
  [STATE]: fs.existsSync(path.join(rootDir, STATE))
    ? fs.readFileSync(path.join(rootDir, STATE), 'utf8')
    : null,
});

/**
 * Validates and publishes the revision of `session`, and reads all that it
 * gives. `modules` are the pages, in the order in which a host asks for them.
 */
async function observe(session, { rootDir, revision, modules, audit = false }) {
  const checked = await session.validate(revision);
  const diagnostics = withoutRevision(checked.agentResult.diagnostics);
  const watches = await watched(session, rootDir);
  if (!checked.ok) return { ok: false, diagnostics, watches };
  if (audit) await session.requestFullAudit(revision);
  const {
    files,
    assets = [],
    ...set
  } = await session.readGeneratedArtifacts(revision);
  const identities = {
    ...set.designSystem,
    loads: set.loads ?? null,
    assets: assets.map(({ file, sha256: digest }) => [file, digest]),
    cssMap: files.find(({ kind }) => kind === 'css').sourceMap,
  };
  const sources = {};
  for (const module of modules) {
    try {
      const artifact = await session.readArtifact(revision, module);
      sources[module] = {
        sourceDigest: artifact.sourceDigest,
        javascript: artifact.javascript,
        sourceMap: artifact.sourceMap,
        cssMap: sha256(artifact.css[0].sourceMap),
        css: sha256(artifact.css[0].content),
        dependencies: artifact.dependencies,
        designSystem: artifact.designSystem,
      };
    } catch (error) {
      sources[module] = error.diagnostics?.[0].context.reason ?? String(error);
    }
  }
  const { designSystem, abiVersion } = await session.compile(revision);
  const tree = published(rootDir);
  // What a host serves is what the disk has.
  const served = Object.fromEntries(
    files.map(({ file, content }) => [file, content]),
  );
  return {
    ok: true,
    diagnostics,
    watches,
    identities,
    sources: Object.fromEntries(
      Object.keys(sources)
        .sort()
        .map((module) => [module, sources[module]]),
    ),
    receipt: { designSystem, abiVersion },
    published: tree,
    records: records(rootDir),
    served: Object.keys(served).filter(
      (file) =>
        Buffer.from(served[file], 'utf8').toString('latin1') !== tree[file],
    ),
  };
}

/** The paths where two observations differ, with a short text of each side. */
function differences(warm, cold, at = [], out = []) {
  if (Object.is(warm, cold)) return out;
  const walk =
    (isRecord(warm) && isRecord(cold)) ||
    (Array.isArray(warm) && Array.isArray(cold));
  if (walk)
    for (const key of new Set([...Object.keys(warm), ...Object.keys(cold)]))
      differences(warm[key], cold[key], [...at, key], out);
  else {
    const [a, b] = [warm, cold].map((side) => JSON.stringify(side) ?? 'absent');
    let from = 0;
    while (from < a.length && a[from] === b[from]) from += 1;
    const cut = (text) => text.slice(Math.max(0, from - 40), from + 80);
    out.push({ at: at.join(' > '), warm: cut(a), cold: cut(b) });
  }
  return out;
}

const loadCompiler = () => require(COMPILER);

/** The files that a host watches, by their path in the project. */
async function watched(session, rootDir) {
  const { files, changed, packageFiles } = await loadCompiler()
    .createHostBridge(session)
    .resourceFiles();
  const names = (list) =>
    list.map((file) => path.relative(rootDir, file)).sort();
  return { files: names(files), changed, packageFiles: names(packageFiles) };
}

function openSession({ rootDir, definition, config }) {
  const compiler = loadCompiler();
  return compiler.createPublicProjectSession({
    ...config,
    rootDir,
    outDir: OUT,
    definition: decode(definition, compiler.token, rootDir),
  });
}

async function cold(request) {
  const session = openSession(request);
  try {
    const { revision } = await session.initialize();
    return await observe(session, { ...request, revision });
  } catch (error) {
    return { ok: false, thrown: String(error?.stack ?? error) };
  } finally {
    await session.close();
  }
}

module.exports = {
  OUT,
  STATE,
  decode,
  differences,
  isRecord,
  observe,
  onDisk,
  openSession,
  published,
  readTree,
  sha256,
};

if (require.main === module) {
  const [, , from, to] = process.argv;
  cold(JSON.parse(fs.readFileSync(from, 'utf8'))).then((answer) =>
    fs.writeFileSync(to, JSON.stringify(answer)),
  );
}
