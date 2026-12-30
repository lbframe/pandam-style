/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Shared helpers for the PandamStyle build tests.
 *
 * `runBuild` spawns a real child process and returns its true exit status,
 * stdout and stderr. No test in this directory may fabricate an exit code: the
 * brief requires the observed status of a real build process.
 */

'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FIXTURES = path.resolve(__dirname, 'fixtures');
// __dirname is packages/compiler/__tests__/pandamstyle
const COMPILER_PKG = path.resolve(__dirname, '../..');
const REPO = path.resolve(COMPILER_PKG, '../..');
const BUILD_PROJECT = path.join(REPO, 'tests/support/build-project.mjs');
const AGENT_BIN = path.join(REPO, 'packages/agent/bin/pandamstyle-agent.js');

/**
 * The temp root for this PROCESS, created on first use and removed when the
 * process ends.
 *
 * ONE root per process rather than one per call, for an operational reason that
 * cost two benchmark campaigns: a full run of this suite makes thousands of
 * fixture copies, nothing removed them, and the volume filled. A campaign
 * running at the time died with a full disk, which looks exactly like a harness
 * failure and is not one. With one root, a worker that is SIGTERMed without
 * running its exit handler leaks one directory instead of dozens.
 *
 * The per-call subdirectory is what preserves isolation: every `freshCopyOf`
 * still gets its own pristine copy, and two tests cannot see each other's edits.
 */
let processTempRoot = null;

function tempRoot() {
  if (processTempRoot != null) return processTempRoot;
  processTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-fixtures-'));
  const remove = () => {
    try {
      fs.rmSync(processTempRoot, { recursive: true, force: true });
    } catch {
      /* a temp directory that will not delete is not a test failure */
    }
  };
  process.on('exit', remove);
  return processTempRoot;
}

/**
 * Copies the whole fixtures tree to a temp directory and returns the requested
 * project inside it, so shared inputs (the design system definition) and any
 * mutation made by a test stay isolated from the repository.
 */
function freshCopyOf(projectName) {
  const tmp = fs.mkdtempSync(path.join(tempRoot(), 'copy-'));
  fs.cpSync(FIXTURES, tmp, {
    recursive: true,
    filter: (src) =>
      !src.includes(`${path.sep}generated`) &&
      !/^\.generated\.pms-state(?:\.pending)?\.json$/.test(path.basename(src)),
  });
  // The design system definition requires '@pandamstyle/compiler' the way a
  // real application would. Link it into the temp root so Node resolution
  // behaves as it does in an installed app instead of reaching into the
  // monorepo sources.
  const scope = path.join(tmp, 'node_modules', '@pandamstyle');
  fs.mkdirSync(scope, { recursive: true });
  fs.symlinkSync(COMPILER_PKG, path.join(scope, 'compiler'), 'dir');
  return path.join(tmp, projectName);
}

/**
 * Builds a project through the public SDK, in a process of its own. Status 0 is
 * a published generation, 1 a refusal with its record, 2 an internal error.
 * `failPublication` stops the write of the generation half way.
 */
function runBuild(projectDir, { failPublication = false } = {}) {
  const result = spawnSync(
    process.execPath,
    [BUILD_PROJECT, ...(failPublication ? ['--fail-publication'] : [])],
    { cwd: projectDir, encoding: 'utf8', env: { ...process.env } },
  );
  const record = result.stdout === '' ? {} : JSON.parse(result.stdout);
  const diagnostics = record.diagnostics ?? [];
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
    generationId: record.generationId ?? null,
    code: record.code ?? null,
    diagnostics,
    codes: [...new Set(diagnostics.map((d) => d.code))],
  };
}

/**
 * Runs one operation of the command `pandamstyle-agent` on a project
 * without a host, and returns its streams, its status and its envelope.
 */
function runAgent(projectDir, operation, args = []) {
  const runtime = fs.mkdtempSync(path.join(tempRoot(), 'runtime-'));
  const result = spawnSync(
    process.execPath,
    [
      AGENT_BIN,
      operation,
      '--owner',
      'standalone',
      '--rev',
      'session',
      '--session-input',
      '{"config":"pandamstyle.config.js","mode":"standalone"}',
      ...args,
    ],
    {
      cwd: projectDir,
      encoding: 'utf8',
      env: { ...process.env, XDG_RUNTIME_DIR: runtime },
    },
  );
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    envelope: JSON.parse(result.stdout),
  };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** The shared design system definition that sits next to a copied project. */
function sharedDefinitionOf(projectDir) {
  return path.join(
    path.dirname(projectDir),
    '_shared',
    'design.pms.config.mjs',
  );
}

/** Evaluate a design-system ESM file synchronously from its current bytes. */
function evaluateDefinitionText(
  filePath,
  source = fs.readFileSync(filePath, 'utf8'),
) {
  const babel = require('@babel/core');
  const moduleTransform = require('@babel/plugin-transform-modules-commonjs');
  const transformed = babel.transformSync(source, {
    filename: filePath,
    babelrc: false,
    configFile: false,
    plugins: [moduleTransform],
  });
  const module_ = { exports: {} };
  const nodeRequire = require('module').createRequire(filePath);
  const localRequire = (specifier) => {
    if (specifier === '@pandamstyle/compiler/config') {
      const compiler = require(
        path.resolve(
          __dirname,
          '../../../../.pms-test-support/compiler-inspection.cjs',
        ),
      );
      return { token: compiler.token, defineConfig: (config) => config };
    }
    return nodeRequire(specifier);
  };
  // eslint-disable-next-line no-new-func
  const fn = new Function('require', 'module', 'exports', transformed.code);
  fn(localRequire, module_, module_.exports);
  const value = module_.exports;
  return value != null && value.default != null ? value.default : value;
}

const UNCHECKED_FIELDS = [
  'type CheckedConditionMap<Value, Branch> = { [Key in keyof Branch]: Key extends ConditionKey ? Branch[Key] extends Value ? Branch[Key] : CheckedConditionMap<Value, Branch[Key]> : never };',
  'type CheckedRule<Rule> = { [Key in keyof Rule]: Key extends StyleProperty ? Rule[Key] extends PropertyValue<Key> ? Rule[Key] : CheckedConditionMap<PropertyValue<Key>, Rule[Key]> : Key extends ConditionBlock ? CheckedRule<Rule[Key]> : never };',
];
/**
 * The JSON text of declarations as it was before CE-12.1, where the types check
 * the fields of a record. No other line of the declarations changed, so a
 * digest of an older commit still compares the rest.
 */
const withUncheckedFields = (text) =>
  text.replace(
    /type Fields<.*?type CheckedRule<.*?;\\n/g,
    () => `${UNCHECKED_FIELDS.join('\\n')}\\n`,
  );

module.exports = {
  withUncheckedFields,
  FIXTURES,
  sharedDefinitionOf,
  evaluateDefinitionText,
  BUILD_PROJECT,
  COMPILER_PKG,
  freshCopyOf,
  runAgent,
  runBuild,
  readJson,
};
