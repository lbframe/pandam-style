#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/*
 * The removal gate (AG-13.3): compares the six packed archives with the surface
 * inventory, in both directions. package-qualification.js calls it on the
 * archives that it packed and installed. As a command, it judges a report again
 * from the archives beside it:
 *
 *     node tools/pms/removal-gate.js <output-dir>/removal-gate.json
 *
 * A surface is one line of text, which the inventory gives to one entry:
 *
 *     file <package> <path>            export <package> <subpath> <name>
 *     bin <package> <name>             dependency|peer <package> <name>
 *     output <package> <path> <callee> <number of sites>
 */
'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const REPO = path.resolve(__dirname, '../..');
const INVENTORY = 'docs/architecture/ag-13.1-surface-inventory.v1.json';
const PACKAGES = ['agent', 'compiler', 'core', 'next', 'rsbuild', 'vite'].map(
  (slug) => `@pandamstyle/${slug}`,
);
const DECISIONS = ['retain', 'remove', 'replace', 'not-applicable'];
const CHECKS = ['archive', 'test', 'not-observable'];
const CODE_RE = /\.[cm]?js$/;
const TEXT_RE = /\.(?:[cm]?js|ts)$/;
// The hosts give the logger of their bundler; the MCP library has its own.
const LOGGER_RE = /\blogger\??\.(?:debug|error|info|log|success|warn)$/;
const OUTPUT_RE =
  /^(?:globalThis\.)?(?:console\.\w+|process\.(?:stdout|stderr))$/;
// The text that draws: none is in the packages, and a page overlay needs one.
const DOM_RE =
  /\.(?:attachShadow|createElement(?:NS)?|innerHTML|insertAdjacentHTML|outerHTML)$/;
// eslint-disable-next-line no-control-regex
const COLOR_RE = /\u001b\[|#(?:[0-9a-f]{6}|[0-9a-f]{8})\b/i;
// Where a document may name what is gone.
const MIGRATION_SECTIONS = {
  'docs/reference/agent-cli.md': ['Build without a host'],
  'docs/reference/compiler-api.md': [
    'Migrating from removed surfaces',
    'Migration from alpha 1',
  ],
};

const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const oneLine = (text) => text.replace(/\s+/g, ' ');

function filesIn(root, directory = '') {
  return fs
    .readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap((entry) => {
      const file = path.posix.join(directory, entry.name);
      return entry.isDirectory() ? filesIn(root, file) : [file];
    })
    .sort();
}

/** The build names a shared chunk with a hash of its content. */
const surfaceFile = (file) =>
  file.replace(/^(lib\/.*)-[\w-]{8}\.mjs$/, '$1-*.mjs');

/** The strings of a file, and the calls that write a text for a reader. */
function readCode(text, hosted) {
  const strings = [];
  const outputs = {};
  traverse.cheap(
    parse(text, { sourceType: 'unambiguous', errorRecovery: true }),
    (node) => {
      if (node.type === 'StringLiteral') strings.push(node.value);
      else if (node.type === 'TemplateElement')
        strings.push(node.value.cooked ?? node.value.raw);
      else if (
        node.type === 'MemberExpression' ||
        node.type === 'OptionalMemberExpression'
      ) {
        const callee = text.slice(node.start, node.end).replace(/\s+/g, '');
        if (
          OUTPUT_RE.test(callee) ||
          DOM_RE.test(callee) ||
          (hosted && LOGGER_RE.test(callee))
        )
          outputs[callee] = (outputs[callee] ?? 0) + 1;
      }
    },
  );
  return { strings, outputs };
}

/** The sections of a page, by heading, with their text on one line. */
function sectionsOf(text) {
  const sections = [];
  let current = { heading: null, lines: [] };
  for (const line of text.split('\n')) {
    const heading = /^#+ (.*)$/.exec(line)?.[1];
    if (heading !== undefined) {
      sections.push(current);
      current = { heading, lines: [] };
    } else current.lines.push(line);
  }
  sections.push(current);
  return sections.map(({ heading, lines }) => ({
    heading,
    text: oneLine(lines.join('\n')),
  }));
}

/** What one unpacked archive holds. */
function observePackage(name, directory) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(directory, 'package.json'), 'utf8'),
  );
  const paths = filesIn(directory);
  const surfaces = [
    ...paths.map((file) => `file ${name} ${surfaceFile(file)}`),
    ...Object.keys(manifest.bin ?? {}).map((bin) => `bin ${name} ${bin}`),
    ...Object.keys({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
    }).map((dependency) => `dependency ${name} ${dependency}`),
    ...Object.keys(manifest.peerDependencies ?? {}).map(
      (dependency) => `peer ${name} ${dependency}`,
    ),
  ];
  const strings = [];
  const colors = [];
  const texts = [];
  const pages = [];
  const migration = {};
  for (const file of paths) {
    if (!TEXT_RE.test(file) && !file.endsWith('.md')) continue;
    const text = fs.readFileSync(path.join(directory, file), 'utf8');
    if (file.endsWith('.md')) {
      const sections = sectionsOf(text);
      const moved = MIGRATION_SECTIONS[file] ?? [];
      const inMigration = ({ heading }) =>
        name === '@pandamstyle/agent' && moved.includes(heading);
      pages.push({
        file,
        text: sections
          .filter((section) => !inMigration(section))
          .map((section) => `${section.heading ?? ''} ${section.text}`)
          .join(' '),
      });
      if (moved.length > 0 && name === '@pandamstyle/agent')
        migration[file] = sections
          .filter(inMigration)
          .map((section) => section.text)
          .join(' ');
      continue;
    }
    texts.push({ file, text });
    if (!CODE_RE.test(file)) continue;
    const code = readCode(text, /\/(?:next|rsbuild|vite)$/.test(name));
    strings.push(...code.strings);
    if (code.strings.some((value) => COLOR_RE.test(value))) colors.push(file);
    for (const [callee, count] of Object.entries(code.outputs))
      surfaces.push(`output ${name} ${surfaceFile(file)} ${callee} ${count}`);
  }
  return {
    surfaces,
    colors,
    texts,
    pages,
    migration,
    subpaths: Object.keys(manifest.exports ?? {}).filter(
      (subpath) => !subpath.endsWith('.json'),
    ),
    dataExports: Object.keys(manifest.exports ?? {})
      .filter((subpath) => subpath.endsWith('.json'))
      .map((subpath) => `export ${name} ${subpath} default`),
    unusedDependencies: Object.keys(manifest.dependencies ?? {}).filter(
      (dependency) =>
        !strings.some(
          (value) => value === dependency || value.startsWith(`${dependency}/`),
        ),
    ),
  };
}

/** Every package that an install of the six packages brings, without peers. */
function installedClosure(consumerDir) {
  const seen = new Map();
  const queue = PACKAGES.map((name) => [consumerDir, name, true]);
  while (queue.length > 0) {
    const [from, name, required] = queue.pop();
    let parent = from;
    let found = null;
    while (found === null) {
      const candidate = path.join(parent, 'node_modules', name);
      if (fs.existsSync(path.join(candidate, 'package.json')))
        found = fs.realpathSync(candidate);
      else if (path.dirname(parent) === parent) break;
      else parent = path.dirname(parent);
    }
    assert(
      found !== null || !required,
      `the installed closure has no ${name}, which ${from} needs`,
    );
    if (found === null || seen.has(found)) continue;
    seen.set(found, name);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(found, 'package.json'), 'utf8'),
    );
    for (const dependency of Object.keys(manifest.dependencies ?? {}))
      queue.push([
        found,
        dependency,
        !Object.hasOwn(manifest.optionalDependencies ?? {}, dependency),
      ]);
    for (const dependency of Object.keys(manifest.optionalDependencies ?? {}))
      queue.push([found, dependency, false]);
  }
  return [...new Set(seen.values())].sort();
}

/** What the installed archives answer. `subpaths` has the entries of each. */
function observeInstalled(consumerDir, inventory, subpaths) {
  const probe = path.join(consumerDir, 'removal-probe.mjs');
  fs.copyFileSync(path.join(__dirname, 'removal-probe.mjs'), probe);
  const env = { ...process.env };
  delete env.NODE_PATH;
  const request = {
    specifiers: PACKAGES.flatMap((name) =>
      subpaths[name].map((subpath) => `${name}${subpath.slice(1)}`),
    ),
    options: inventory.entries.flatMap(({ refused }) => refused ?? []),
  };
  const result = spawnSync(process.execPath, [probe, JSON.stringify(request)], {
    cwd: consumerDir,
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });
  assert(
    result.status === 0,
    `the installed packages did not answer the removal gate:\n${(result.stderr || String(result.error)).slice(-4000)}`,
  );
  return {
    ...JSON.parse(result.stdout.trim().split('\n').at(-1)),
    closure: installedClosure(consumerDir),
  };
}

/**
 * The entries, each with one kind of check and one owner for each surface. It
 * reads the named tests, so it runs before the qualification moves `packages/`.
 */
function readInventory(bytes = fs.readFileSync(path.join(REPO, INVENTORY))) {
  const inventory = JSON.parse(bytes);
  assert.equal(inventory.documentKind, 'pandamstyle-surface-inventory');
  const ids = new Set();
  const owners = new Map();
  for (const entry of inventory.entries) {
    const { id, decision, check } = entry;
    assert(id && !ids.has(id), `missing or repeated entry: ${id}`);
    ids.add(id);
    assert(DECISIONS.includes(decision), `${id} has no decision: ${decision}`);
    assert(CHECKS.includes(check?.by), `${id} states no way to check it`);
    if (decision === 'retain')
      assert(entry.workflow && entry.evidence, `${id} is not justified`);
    if (decision === 'not-applicable')
      assert(entry.reason && !entry.ships, `${id} has no reason`);
    if (check.by === 'test') {
      assert(check.tests?.length > 0, `${id} names no test`);
      for (const { file, text } of check.tests)
        assert(
          text &&
            fs.existsSync(path.join(REPO, file)) &&
            fs.readFileSync(path.join(REPO, file), 'utf8').includes(text),
          `${id} names a test that is not in the repository: ${file}: ${text}`,
        );
    } else if (check.by === 'not-observable')
      assert(check.reason, `${id} does not say why an archive cannot show it`);
    else
      assert(
        [entry.ships, entry.covers, entry.absent, entry.refused].some(
          (list) => list?.length > 0,
        ),
        `${id} names nothing to look for in an archive`,
      );
    if (decision === 'remove' || decision === 'replace') {
      assert.equal(entry.removal?.status, 'closed', `${id} is not closed`);
      assert(!entry.ships, `${id} is removed and claims a packed surface`);
      assert(
        entry.migration?.lines?.length > 0 || entry.migration?.none,
        `${id} has no migration line and no reason for that`,
      );
    }
    for (const surface of entry.ships ?? []) {
      assert(
        !owners.has(surface),
        `${id} and ${owners.get(surface)} claim ${surface}`,
      );
      owners.set(surface, id);
    }
  }
  return { inventory, owners, sha256: sha256(bytes) };
}

/** The problems of one entry, each with the name of the surface. */
function entryProblems(entry, { packages, shipped, installed }) {
  const problems = [];
  const all = (field) =>
    Object.entries(packages).flatMap(([name, observed]) =>
      observed[field].map((item) => ({ name, ...item })),
    );
  for (const surface of entry.ships ?? [])
    if (!shipped.has(surface)) problems.push(`missing: ${surface}`);
  for (const { surface, code, page } of entry.absent ?? []) {
    if (surface && shipped.has(surface))
      problems.push(`removed surface is packed: ${surface}`);
    for (const [pattern, field] of [
      [code, 'texts'],
      [page, 'pages'],
    ]) {
      if (!pattern) continue;
      const expression = new RegExp(pattern);
      for (const { name, file, text } of all(field))
        if (expression.test(text))
          problems.push(
            `removed text is packed: ${name} ${file} (${entry.id}: ${pattern})`,
          );
    }
  }
  for (const { option, value } of entry.refused ?? []) {
    const answer = installed.options.find(
      (item) =>
        item.option === option &&
        JSON.stringify(item.value) === JSON.stringify(value),
    );
    if (answer?.refused !== option.split('.')[1])
      problems.push(`removed option is accepted: ${option}`);
  }
  for (const { operation, surface } of entry.provides ?? []) {
    if (operation && !installed.operations.includes(operation))
      problems.push(`replacement is missing: operation ${operation}`);
    if (surface && !shipped.has(surface))
      problems.push(`replacement is missing: ${surface}`);
  }
  const migration = packages['@pandamstyle/agent'].migration;
  for (const { page, text } of entry.migration?.lines ?? [])
    if (!migration[page]?.includes(oneLine(text)))
      problems.push(`migration line is missing: ${page}: ${text}`);
  return problems;
}

/** One row for each entry, and what the archives ship without one. */
function judge({ inventory, owners }, packages, installed) {
  assert.deepEqual(
    Object.keys(packages).sort(),
    PACKAGES,
    'the removal gate did not observe each package',
  );
  const shipped = new Set(
    PACKAGES.flatMap((name) => [
      ...packages[name].surfaces,
      ...packages[name].dataExports,
      ...packages[name].subpaths.flatMap((subpath) => {
        const names = installed.names[`${name}${subpath.slice(1)}`];
        assert(names?.length > 0, `no answer of ${name} ${subpath}`);
        return names.map((item) => `export ${name} ${subpath} ${item}`);
      }),
    ]),
  );
  const covered = new Set(
    inventory.entries
      .filter(({ decision }) => decision === 'retain')
      .flatMap(({ covers }) => covers ?? []),
  );
  const context = { packages, shipped, installed };
  const rows = inventory.entries.map((entry) => {
    const problems = entryProblems(entry, context);
    const { by, tests, reason } = entry.check;
    return {
      id: entry.id,
      decision: entry.decision,
      observedBy: by,
      ...(tests ? { tests } : {}),
      ...(reason ? { reason } : {}),
      // A test that this command names is not a test that it ran.
      result:
        problems.length > 0
          ? 'failed'
          : ({ archive: 'passed', test: 'named-test' }[by] ?? by),
      problems,
    };
  });
  const failures = rows.flatMap(({ id, problems }) =>
    problems.map((problem) => `${id}: ${problem}`),
  );
  for (const surface of shipped)
    if (!owners.has(surface))
      failures.push(`no entry of the inventory: ${surface}`);
  for (const name of PACKAGES) {
    for (const file of packages[name].colors)
      failures.push(`color code: ${name} ${file}`);
    for (const dependency of packages[name].unusedDependencies)
      failures.push(`dead dependency: ${name} ${dependency}`);
  }
  for (const name of installed.closure)
    if (!covered.has(name))
      failures.push(`no entry of the inventory: installed package ${name}`);
  return { rows, failures, surfaces: [...shipped].sort() };
}

function countBy(rows, field) {
  const counts = {};
  for (const row of rows) counts[row[field]] = (counts[row[field]] ?? 0) + 1;
  return counts;
}

/**
 * Judges the packed and installed packages, and keeps the archives and the
 * report in `output`. `packages` is { name: { archive, packageDir } }, and
 * `checked` is the answer of readInventory().
 */
function runRemovalGate({
  packages,
  consumerDir,
  output,
  testedCommit,
  checked,
}) {
  assert.deepEqual(
    Object.keys(packages).sort(),
    PACKAGES,
    'the removal gate needs each package',
  );
  const directory = path.join(output, 'removal-gate-archives');
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
  const archives = {};
  const observed = {};
  for (const name of PACKAGES) {
    const { archive, packageDir } = packages[name];
    const bytes = fs.readFileSync(archive);
    const file = path.basename(archive);
    fs.writeFileSync(path.join(directory, file), bytes);
    archives[name] = {
      archive: path.posix.join('removal-gate-archives', file),
      sha256: sha256(bytes),
    };
    observed[name] = observePackage(name, packageDir);
  }
  const installed = observeInstalled(
    consumerDir,
    checked.inventory,
    Object.fromEntries(PACKAGES.map((name) => [name, observed[name].subpaths])),
  );
  const { rows, failures, surfaces } = judge(checked, observed, installed);
  const report = {
    documentKind: 'pandamstyle-removal-gate-v1',
    testedCommit,
    node: process.version,
    inventory: { path: INVENTORY, sha256: checked.sha256 },
    gate: failures.length === 0 ? 'closed' : 'open',
    blocks: failures.length === 0 ? [] : ['AG-12'],
    archives,
    counts: {
      entries: rows.length,
      surfaces: surfaces.length,
      byDecision: countBy(rows, 'decision'),
      byObservation: countBy(rows, 'observedBy'),
      byResult: countBy(rows, 'result'),
    },
    failures,
    rows,
    installed,
    surfaces,
  };
  fs.writeFileSync(
    path.join(output, 'removal-gate.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  assertClosed(report);
  return report;
}

function assertClosed({ failures, gate }) {
  assert(
    gate === 'closed' && failures.length === 0,
    `removal gate: OPEN, AG-12 blocked:\n- ${failures.join('\n- ')}`,
  );
}

/** Judges a report again, from the archives beside it. */
function checkRemovalGate(
  reportFile,
  { testedCommit, checked = readInventory() },
) {
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  assert.equal(report.documentKind, 'pandamstyle-removal-gate-v1');
  assert.equal(report.testedCommit, testedCommit, 'report of another commit');
  assert.equal(
    report.inventory?.sha256,
    checked.sha256,
    'report of another inventory',
  );
  assertClosed(report);
  assert.deepEqual(
    Object.keys(report.archives).sort(),
    PACKAGES,
    'the report does not hold each archive',
  );
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-removal-gate-'));
  try {
    const observed = {};
    for (const name of PACKAGES) {
      const { archive, sha256: digest } = report.archives[name];
      const file = path.join(path.dirname(reportFile), archive);
      assert.equal(
        sha256(fs.readFileSync(file)),
        digest,
        `archive changed after the report: ${name}`,
      );
      const directory = path.join(scratch, path.basename(name));
      fs.mkdirSync(directory);
      const unpacked = spawnSync('tar', ['-xzf', file, '-C', directory]);
      assert.equal(unpacked.status, 0, `unreadable archive: ${name}`);
      observed[name] = observePackage(name, path.join(directory, 'package'));
    }
    const { rows, failures, surfaces } = judge(
      checked,
      observed,
      report.installed,
    );
    assert.deepEqual(
      {
        rows: report.rows,
        failures: report.failures,
        surfaces: report.surfaces,
      },
      { rows, failures, surfaces },
      'the report disagrees with its archives',
    );
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return report;
}

/** The matrix as text: one line for each entry, then the six digests. */
function formatMatrix({ rows, archives, counts, gate, blocks }) {
  return [
    ...rows.map(({ id, decision, observedBy, result, tests, reason }) =>
      [
        id,
        decision,
        observedBy,
        result,
        tests?.map(({ file }) => file).join(' ') ?? reason ?? '',
      ]
        .join('\t')
        .trimEnd(),
    ),
    ...PACKAGES.map((name) => `${name}\t${archives[name].sha256}`),
    `removal gate: ${gate.toUpperCase()}, ${counts.entries} entries, ${counts.surfaces} packed surfaces, AG-12 ${blocks.length > 0 ? 'blocked' : 'not blocked by this gate'}`,
    '',
  ].join('\n');
}

module.exports = {
  INVENTORY,
  PACKAGES,
  checkRemovalGate,
  formatMatrix,
  judge,
  observePackage,
  readInventory,
  runRemovalGate,
};

if (require.main === module) {
  assert.equal(process.argv.length, 3, 'usage: removal-gate.js <report.json>');
  const head = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: REPO,
    encoding: 'utf8',
  });
  assert.equal(head.status, 0, head.stderr);
  try {
    process.stdout.write(
      formatMatrix(
        checkRemovalGate(path.resolve(process.argv[2]), {
          testedCommit: head.stdout.trim(),
        }),
      ),
    );
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
