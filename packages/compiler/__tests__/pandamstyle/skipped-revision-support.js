/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One long Project Service session, and the cold build it must agree with.
 *
 * A revision can be validated, prepared, aborted, refused or superseded and
 * never reach the output directory. The helpers here drive such sequences
 * through the public lifecycle, then compare what the session published with
 * what a session that has never seen another revision publishes for the same
 * inputs. The cold session works on a COPY of the project: building into the
 * same output directory would repair the very bytes under test.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { evaluateDefinitionText, freshCopyOf } = require('./pms-helpers');
const { loadCompiler } = require('./session-helpers');

const OUT = 'generated';
/** Names the revision and the generation, so it differs by construction. */
const REVISION_BOUND = new Set(['build-report.json']);

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** A module with one class per declaration, so every declaration is a rule. */
const moduleOf = (...declarations) =>
  "import { create, token, props } from '../generated/design.pandamstyle';\n" +
  'const s = create({\n' +
  declarations.map((d, i) => `  c${i}: { ${d} },\n`).join('') +
  '});\n' +
  declarations.map((d, i) => `export const p${i} = props(s.c${i});\n`).join('');

function readTree(dir, base = dir, out = {}) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) readTree(abs, base, out);
    else out[path.relative(base, abs)] = fs.readFileSync(abs, 'utf8');
  }
  return out;
}

/** The generation record the publisher keeps beside the output directory. */
function recordOf(project) {
  const record = JSON.parse(
    fs.readFileSync(path.join(project, `.${OUT}.pms-state.json`), 'utf8'),
  );
  return Object.fromEntries(
    Object.entries(record.files).map(([file, { digest }]) => [file, digest]),
  );
}

/** The receipt's own digest formula, over the digests of the bytes on disk. */
function artifactDigestOf(digests) {
  return sha256(
    Object.keys(digests)
      .sort()
      .map((file) => `${file}\0${digests[file]}\0`)
      .join(''),
  );
}

function evidenceOf(project, receipt, stylesheet) {
  const tree = readTree(path.join(project, OUT));
  const digests = Object.fromEntries(
    Object.entries(tree).map(([file, text]) => [file, sha256(text)]),
  );
  const comparable = (values) =>
    Object.fromEntries(
      Object.entries(values)
        .filter(([file]) => !REVISION_BOUND.has(file))
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  const report = JSON.parse(tree['build-report.json']);
  return {
    css: tree['styles.css'],
    files: comparable(digests),
    recorded: comparable(recordOf(project)),
    // The receipt attests the bytes on disk, build report included.
    receiptMatchesDisk: receipt.artifactDigest === artifactDigestOf(digests),
    registryDigest: receipt.designSystem.registryDigest,
    ruleCount: report.ruleCount,
    cssBytes: report.cssBytes,
    stylesheet,
  };
}

const transactionOf = (baseRevision, extra = {}) => ({
  baseRevision,
  mode: 'full-discovery',
  changed: [],
  added: [],
  removed: [],
  renamed: [],
  ...extra,
});

/** What a publication says about the work its stylesheet took. */
const cssCostOf = (project) =>
  JSON.parse(
    fs.readFileSync(path.join(project, OUT, 'build-report.json'), 'utf8'),
  ).incremental.css;

/** The served stylesheet and its source map, for the current revision. */
async function servedStylesheet(session, revision, file) {
  const artifact = await session.readArtifact(revision, file);
  const [{ content, sourceMap }] = artifact.css;
  return { content, sourceMap };
}

/**
 * @param files     project-relative source file -> text
 * @param config    build options for the session and for the cold build
 * @param mode      the dirty-input mode of every transaction
 * @param roots     project-relative covered roots
 */
async function openRig({
  files,
  config = {},
  mode = 'full-discovery',
  roots = ['src'],
}) {
  const project = freshCopyOf('valid');
  fs.rmSync(path.join(project, 'src'), { recursive: true });
  fs.mkdirSync(path.join(project, 'src'));
  const definitionFile = path.resolve(
    project,
    require(path.join(project, 'pandamstyle.config.js')).definition,
  );
  const newDefinition = () => ({
    ...evaluateDefinitionText(definitionFile),
    propertyDomains: {
      opacity: {
        // Distinct values identify the revisions that supplied their rules.
        values: [
          0.1, 0.2, 0.3, 0.31, 0.32, 0.33, 0.34, 0.37, 0.41, 0.42, 0.43, 0.51,
          0.52, 0.53, 0.54, 0.55, 0.56, 0.57, 0.61, 0.71, 0.9,
        ],
      },
    },
  });
  let definition = newDefinition();
  let options = { ...config };
  /** absolute path -> whether it existed when the last revision was opened. */
  const touched = new Map();
  /** absolute path before -> absolute path after, since the last revision. */
  const moved = new Map();
  const arm = { point: null, fired: 0 };

  const argsFor = (root) => ({
    definition,
    projectId: 'skipped-revision',
    rootDir: root,
    roots: roots.map((name) => path.join(root, name)),
    outDir: path.join(root, OUT),
    ...options,
  });

  const write = (file, text) => {
    const abs = path.join(project, file);
    if (!touched.has(abs)) touched.set(abs, fs.existsSync(abs));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text, 'utf8');
  };
  const remove = (file) => {
    const abs = path.join(project, file);
    if (!touched.has(abs)) touched.set(abs, true);
    fs.rmSync(abs);
  };
  const rename = (from, to) => {
    const text = fs.readFileSync(path.join(project, from), 'utf8');
    remove(from);
    write(to, text);
    moved.set(path.join(project, from), path.join(project, to));
  };
  for (const [file, text] of Object.entries(files)) write(file, text);
  touched.clear();

  /** What moved since the last revision, as a host would declare it. */
  const declaredMutation = () => {
    const declared = { changed: [], added: [], removed: [], renamed: [] };
    const paired = new Set();
    for (const [from, to] of moved) {
      // Later edits can undo a rename. Then it is not one any more.
      if (touched.get(from) !== true || fs.existsSync(from)) continue;
      if (touched.get(to) !== false || !fs.existsSync(to)) continue;
      declared.renamed.push({ from, to });
      paired.add(from).add(to);
    }
    moved.clear();
    for (const [file, existed] of touched) {
      if (paired.has(file)) continue;
      const exists = fs.existsSync(file);
      if (exists) declared[existed ? 'changed' : 'added'].push(file);
      else if (existed) declared.removed.push(file);
    }
    touched.clear();
    return declared;
  };

  const compiler = loadCompiler();
  const session = compiler.createPublicProjectSession({
    ...argsFor(project),
    publishFailAt: (point) => {
      if (arm.point !== '*' && arm.point !== point) return;
      arm.fired += 1;
      throw new Error(`injected at ${point}`);
    },
  });
  let revision = (await session.initialize()).revision;
  let direct = null;
  const anySource = () =>
    `src/${fs.readdirSync(path.join(project, 'src')).sort()[0]}`;

  return {
    exists: (file) => fs.existsSync(path.join(project, file)),
    newDefinition,
    write,
    remove,
    rename,

    /** Opens the next revision over the edits made since the last one. */
    async apply({ nextDefinition, nextConfig, transaction = {} } = {}) {
      if (nextDefinition != null) definition = nextDefinition;
      if (nextConfig != null) options = { ...options, ...nextConfig };
      const declared = declaredMutation();
      const applied = await session.applyChanges(
        transactionOf(revision, {
          mode,
          ...(mode === 'full-discovery' ? {} : declared),
          ...(nextDefinition == null ? {} : { definition: nextDefinition }),
          ...(nextConfig == null ? {} : { config: nextConfig }),
          ...transaction,
        }),
      );
      revision = applied.revision;
      return revision;
    },

    validate: () => session.validate(revision),
    prepare: () => session.preparePublication(revision),
    abort: (ticket) => session.abortPrepared(ticket),

    /**
     * Prepares and commits, with the publication refused at `point`, where `*`
     * is the first point the publisher reaches.
     */
    async failCommit(point = '*') {
      const ticket = await session.preparePublication(revision);
      const before = arm.fired;
      arm.point = point;
      try {
        await session.commitPrepared(ticket);
      } catch (error) {
        if (arm.fired === before) throw error;
        return error;
      } finally {
        arm.point = null;
      }
      throw new Error(`the commit survived a failure injected at ${point}`);
    },

    /** Publishes the current revision and returns what it published. */
    async commit() {
      const receipt = await session.commitPrepared(
        await session.preparePublication(revision),
      );
      return evidenceOf(
        project,
        receipt,
        await servedStylesheet(session, revision, anySource()),
      );
    },

    /** The same inputs, built by a session with no history. */
    async cold() {
      const copy = path.join(path.dirname(project), 'cold');
      fs.rmSync(copy, { recursive: true, force: true });
      fs.mkdirSync(copy);
      for (const name of new Set([...roots, 'lib']))
        if (fs.existsSync(path.join(project, name)))
          fs.cpSync(path.join(project, name), path.join(copy, name), {
            recursive: true,
          });
      const fresh = compiler.createPublicProjectSession(argsFor(copy));
      try {
        const opened = await fresh.initialize();
        const receipt = await fresh.compile(opened.revision);
        return evidenceOf(
          copy,
          receipt,
          await servedStylesheet(fresh, opened.revision, anySource()),
        );
      } finally {
        await fresh.close();
      }
    },

    /** What the last publication says about its stylesheet. */
    cssCost: () => cssCostOf(project),

    /**
     * The same report from an uninterrupted session: one that opens a revision
     * only where this one published, and never skips, retries or refuses any.
     * Call it once after every commit.
     */
    async uninterruptedCssCost() {
      const copy = path.join(path.dirname(project), 'uninterrupted');
      const names = [...new Set([...roots, 'lib'])];
      const sources = (root) =>
        Object.assign(
          {},
          ...names
            .filter((name) => fs.existsSync(path.join(root, name)))
            .map((name) => readTree(path.join(root, name), root)),
        );
      const before = direct == null ? {} : sources(copy);
      const after = sources(project);
      for (const file of Object.keys(before))
        if (!(file in after)) fs.rmSync(path.join(copy, file));
      for (const [file, text] of Object.entries(after)) {
        if (before[file] === text) continue;
        fs.mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
        fs.writeFileSync(path.join(copy, file), text, 'utf8');
      }
      if (direct == null) {
        const opened = compiler.createPublicProjectSession(argsFor(copy));
        direct = { session: opened, ...(await opened.initialize()) };
      } else {
        direct = {
          ...direct,
          ...(await direct.session.applyChanges(
            transactionOf(direct.revision, { definition, config: options }),
          )),
        };
      }
      await direct.session.compile(direct.revision);
      return cssCostOf(copy);
    },

    /** The text of one published artifact. */
    published: (file) => fs.readFileSync(path.join(project, OUT, file), 'utf8'),

    /** Why the coverage of `operation` was derived again from the start. */
    async fallbackReasons(operation) {
      const prefix = 'closure_full_fallback_reason_';
      const reasons = [];
      const teardown = compiler.installPerfCollector({
        addDuration() {},
        addCount(name) {
          if (name.startsWith(prefix)) reasons.push(name.slice(prefix.length));
        },
        addParse() {},
        sampleMemory() {},
        reset() {},
        snapshot: () => ({}),
      });
      try {
        await operation();
      } finally {
        teardown();
      }
      return reasons;
    },

    /** How many times `operation` ignored its declared set and rescanned. */
    async discoveries(operation) {
      let forced = 0;
      const teardown = compiler.installPerfCollector({
        addDuration() {},
        addCount(name, value) {
          if (name === 'full_discovery_fallback') forced += value;
        },
        addParse() {},
        sampleMemory() {},
        reset() {},
        snapshot: () => ({}),
      });
      try {
        await operation();
      } finally {
        teardown();
      }
      return forced;
    },

    async close() {
      await direct?.session.close();
      await session.close();
    },
  };
}

module.exports = { moduleOf, openRig };
