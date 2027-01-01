#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/*
 * Qualify the public packages as npm tarballs from an external consumer.
 * Every consumer command runs with NODE_PATH unset, and the repository's
 * packages/ tree is temporarily moved out of the way while imports, CLI, SDK,
 * types, and browser bundles are exercised.
 */
'use strict';

const assert = require('node:assert/strict');
const { parse } = require('@babel/parser');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { builtinModules } = require('node:module');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { qualifyProductionTree } = require('./optional-orphans.js');
const {
  fileInventory,
  hasOverlayMarker,
  inventoryRows,
  listFiles,
  observeViteClient,
  overlayFiles,
  recordViteSurfaces,
} = require('./packed-surface.js');
const {
  formatMatrix,
  readInventory,
  runRemovalGate,
} = require('./removal-gate.js');
const {
  assertCommittedFiles,
  assertInstalledCandidate,
  assertPublicContents,
  assertRecordedArchives,
  candidateRecord,
} = require('./candidate-record.js');

const REPO = path.resolve(__dirname, '../..');
const CORE_DIR = path.join(REPO, 'packages/core');
const COMPILER_DIR = path.join(REPO, 'packages/compiler');
const PACKAGE_VERSION = '0.1.0-alpha.3';
const EXPECTED = {
  '@pandamstyle/core': {
    directory: CORE_DIR,
    slug: 'core',
    allowedFiles:
      /^(?:package\.json|README\.md|LICENSE|ATTRIBUTIONS\.md|src\/[^/]+)$/,
    requiredFiles: ['README.md', 'src/index.js', 'src/types.ts'],
    exports: ['.', './package.json'],
  },
  '@pandamstyle/compiler': {
    directory: COMPILER_DIR,
    slug: 'compiler',
    allowedFiles:
      /^(?:package\.json|README\.md|LICENSE|ATTRIBUTIONS\.md|(?:lib|types|LICENSES)\/[^/]+|docs\/architecture\/phase-4-(?:derived-source-provenance|engine-absorption-map)\.md)$/,
    requiredFiles: [
      'README.md',
      'lib/index.mjs',
      'lib/config.mjs',
      'lib/host.mjs',
      'lib/agent.mjs',
      'lib/agent-client.mjs',
      'lib/candidate-compiler-load-worker.mjs',
      'lib/definition-worker.mjs',
      'lib/candidate-target-data-entry.mjs',
      'lib/compat-data.v1.json',
      'lib/recognized-properties.v1.json',
      'lib/target-browserslist-tables.cjs',
      'lib/target-browserslist.cjs',
      'lib/target-packages.v1.json',
      'types/index.d.ts',
      'types/config.d.ts',
      'types/host.d.ts',
      'types/agent.d.ts',
      'types/agent-client.d.ts',
      'types/agent-operations.d.ts',
    ],
    exports: [
      '.',
      './config',
      './host',
      './agent',
      './agent/client',
      './package.json',
    ],
  },
  '@pandamstyle/agent': {
    directory: path.join(REPO, 'packages/agent'),
    slug: 'agent',
    allowedFiles:
      /^(?:package\.json|README\.md|LICENSE|bin\/(?:pandamstyle-agent|pandamstyle-agent-mcp|streams)\.js|lib\/(?:transport-fallback\.js|mcp-sdk\.js|mcp-sdk\.LICENSES\.txt)|src\/(?:cli|invocation|run|stage)\.js|src\/mcp\/(?:call|discovery|launch|server)\.js|docs\/agent-(?:audit|benchmark|extend|install|migration|recover|repair|use)\.md|docs\/reference\/(?:README|agent-cli|compiler-api|component-packages|component-tests|definition-format|layout-patterns|packages|property-values|responsive-recipes|version-changes)\.md|reference\/(?:alpha1-reference|operations)\.json|skills\/pandamstyle\/SKILL\.md)$/,
    requiredFiles: [
      'README.md',
      'bin/pandamstyle-agent.js',
      'bin/pandamstyle-agent-mcp.js',
      'bin/streams.js',
      'lib/mcp-sdk.LICENSES.txt',
      'lib/mcp-sdk.js',
      'lib/transport-fallback.js',
      'src/cli.js',
      'src/invocation.js',
      'src/run.js',
      'src/stage.js',
      'src/mcp/call.js',
      'src/mcp/discovery.js',
      'src/mcp/launch.js',
      'src/mcp/server.js',
      'reference/alpha1-reference.json',
      'reference/operations.json',
      'skills/pandamstyle/SKILL.md',
      'docs/agent-audit.md',
      'docs/agent-benchmark.md',
      'docs/agent-extend.md',
      'docs/agent-install.md',
      'docs/agent-migration.md',
      'docs/agent-recover.md',
      'docs/agent-repair.md',
      'docs/agent-use.md',
      'docs/reference/README.md',
      'docs/reference/agent-cli.md',
      'docs/reference/compiler-api.md',
      'docs/reference/component-packages.md',
      'docs/reference/component-tests.md',
      'docs/reference/definition-format.md',
      'docs/reference/layout-patterns.md',
      'docs/reference/packages.md',
      'docs/reference/property-values.md',
      'docs/reference/responsive-recipes.md',
      'docs/reference/version-changes.md',
    ],
    exports: ['./package.json'],
  },
  '@pandamstyle/vite': {
    directory: path.join(REPO, 'packages/vite'),
    slug: 'vite',
    allowedFiles:
      /^(?:package\.json|README\.md|LICENSE|ATTRIBUTIONS\.md|src\/(?:definition-modules|index|project)\.js|types\/index\.d\.ts)$/,
    requiredFiles: [
      'README.md',
      'src/definition-modules.js',
      'src/index.js',
      'src/project.js',
      'types/index.d.ts',
    ],
    exports: ['.', './project', './package.json'],
  },
  '@pandamstyle/next': {
    directory: path.join(REPO, 'packages/next'),
    slug: 'next',
    allowedFiles:
      /^(?:package\.json|README\.md|LICENSE|ATTRIBUTIONS\.md|src\/(?:(?:index|state|adapter|agent-options|cli|coordinator|host-error|project|supervisor|transport-snapshot|turbopack-config|react-compiler-contract)\.js|(?:loader|format-loader|turbopack-loader|transport-client|transport-codec|source-map)\.cjs)|types\/index\.d\.ts)$/,
    requiredFiles: [
      'README.md',
      'src/index.js',
      'src/state.js',
      'src/react-compiler-contract.js',
      'src/adapter.js',
      'src/agent-options.js',
      'src/host-error.js',
      'src/project.js',
      'src/loader.cjs',
      'src/format-loader.cjs',
      'src/cli.js',
      'src/coordinator.js',
      'src/supervisor.js',
      'src/transport-snapshot.js',
      'src/transport-client.cjs',
      'src/transport-codec.cjs',
      'src/source-map.cjs',
      'src/turbopack-config.js',
      'src/turbopack-loader.cjs',
      'types/index.d.ts',
    ],
    exports: [
      '.',
      './project',
      './adapter',
      './loader',
      './turbopack-loader',
      './package.json',
    ],
  },
  '@pandamstyle/rsbuild': {
    directory: path.join(REPO, 'packages/rsbuild'),
    slug: 'rsbuild',
    allowedFiles:
      /^(?:package\.json|README\.md|LICENSE|ATTRIBUTIONS\.md|src\/(?:index|project)\.js|types\/index\.d\.ts)$/,
    requiredFiles: [
      'README.md',
      'src/index.js',
      'src/project.js',
      'types/index.d.ts',
    ],
    exports: ['.', './project', './package.json'],
  },
};
const TOOL_VERSIONS = {
  typescript: '5.9.3',
  rollup: '4.59.0',
  '@rollup/plugin-node-resolve': '15.3.0',
  node: '22.12.0',
  node24: 'npm:node@24.21.0',
  '@types/node': '22.19.15',
  '@types/react': '19.3.0',
  '@types/react-dom': '19.3.0',
};
const DONOR_RE = /^@(stylexjs|pandacss)\//;
const BUNDLE_FORBIDDEN_RE =
  /@pandamstyle\/(?:agent|compiler|vite|next|rsbuild)|@babel\/|@stylexjs\/|@pandacss\//;

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

function safeEnv(overrides = {}) {
  const env = { ...process.env, ...overrides };
  delete env.NODE_PATH;
  // The Git variables of the caller can name another repository.
  for (const name of Object.keys(env))
    if (/^GIT_/i.test(name)) delete env[name];
  return env;
}

function invoke(command, args, options = {}) {
  const started = performance.now();
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? REPO,
    env: safeEnv(options.env),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: options.timeout,
    windowsHide: true,
  });
  const durationMs = Number((performance.now() - started).toFixed(3));
  if (result.error) throw result.error;
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    durationMs,
  };
}

function requireSuccess(command, args, options = {}) {
  const result = invoke(command, args, options);
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed (${result.status ?? result.signal}):\n${(result.stderr || result.stdout).slice(-8000)}`,
    );
  }
  return result;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const CODE_FILE_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

function importsOf(source, closedRuntime = false) {
  const found = [];
  const ast = parse(source, {
    sourceType: 'unambiguous',
    plugins: ['jsx', 'typescript'],
  });
  // `/// <reference types="module" />` and the AMD directives load modules.
  assert(
    !closedRuntime ||
      !ast.comments.some(({ value }) =>
        /^\/\s*<(?:reference|amd-)/.test(value),
      ),
    'core has a TypeScript reference directive',
  );
  function visit(node) {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node == null || typeof node !== 'object') return;
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration') &&
      node.source?.type === 'StringLiteral'
    ) {
      found.push(node.source.value);
    } else if (
      node.type === 'ImportExpression' ||
      (node.type === 'CallExpression' && node.callee?.type === 'Import')
    ) {
      const target = node.source ?? node.arguments[0];
      if (target?.type === 'StringLiteral') found.push(target.value);
      else assert(!closedRuntime, 'core has a nonliteral dynamic import');
    } else if (node.type === 'TSExternalModuleReference') {
      // import name = require('module')
      found.push(node.expression.value);
    } else if (node.type === 'TSImportType') {
      // import('module').Name
      found.push((node.argument.literal ?? node.argument).value);
    } else if (
      node.type === 'TSModuleDeclaration' &&
      node.id.type === 'StringLiteral'
    ) {
      // declare module 'module' {}
      found.push(node.id.value);
    } else if (node.type?.startsWith('JSX')) {
      // JSX imports the runtime that the consumer or a comment selects.
      assert(!closedRuntime, 'core has JSX');
    } else if (node.type === 'Identifier' && node.name === 'require') {
      assert(!closedRuntime, 'core has a CommonJS require reference');
    }
    for (const [key, value] of Object.entries(node)) {
      if (
        key !== 'loc' &&
        key !== 'start' &&
        key !== 'end' &&
        key !== 'comments' &&
        key !== 'tokens'
      )
        visit(value);
    }
  }
  visit(ast.program);
  return found;
}

function isBuiltin(specifier) {
  const name = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
  return builtinModules.includes(specifier) || builtinModules.includes(name);
}

function barePackageName(specifier) {
  if (
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('#') ||
    isBuiltin(specifier)
  )
    return null;
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function collectTargets(value, result = []) {
  if (typeof value === 'string') result.push(value);
  else if (value != null && typeof value === 'object') {
    for (const item of Object.values(value)) collectTargets(item, result);
  }
  return result;
}

function packageManifestAudit(name, manifest, unpackedPackage) {
  const expected = EXPECTED[name];
  assert(expected, `unexpected packed package ${name}`);
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, PACKAGE_VERSION);
  assert.equal(manifest.private, false);
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.license, 'MIT');
  assert.deepEqual(
    Object.keys(manifest.exports).sort(),
    [...expected.exports].sort(),
  );
  assert.equal(manifest.repository?.type, 'git');
  assert.equal(
    manifest.repository?.url,
    'https://github.com/lbframe/pandam-style.git',
  );
  assert.equal(manifest.repository?.directory, `packages/${expected.slug}`);

  const assertTarget = (field, target) => {
    const absolute = path.resolve(unpackedPackage, target);
    assert(
      !path.isAbsolute(target) && inside(unpackedPackage, absolute),
      `${name} ${field} escapes package: ${target}`,
    );
    assert(
      fs.lstatSync(absolute, { throwIfNoEntry: false })?.isFile(),
      `${name} ${field} target is not a packed file: ${target}`,
    );
  };
  const targets = [];
  for (const [subpath, targetValue] of Object.entries(manifest.exports)) {
    for (const target of collectTargets(targetValue)) {
      assert(
        target.startsWith('./'),
        `${name} export ${subpath} target must start with ./: ${target}`,
      );
      assertTarget(`export ${subpath}`, target);
      targets.push({ subpath, target });
    }
  }
  if (manifest.types) assertTarget('types', manifest.types);
  if (manifest.module) assertTarget('module', manifest.module);
  for (const [binName, target] of Object.entries(manifest.bin ?? {}))
    assertTarget(`bin ${binName}`, target);
  assert.equal(
    manifest.exports['.']?.require,
    undefined,
    `${name} must remain ESM-only`,
  );

  const dependencies = manifest.dependencies ?? {};
  const peerDependencies = manifest.peerDependencies ?? {};
  const optionalDependencies = manifest.optionalDependencies ?? {};
  for (const field of ['bundleDependencies', 'bundledDependencies']) {
    assert(
      manifest[field] == null ||
        manifest[field] === false ||
        (Array.isArray(manifest[field]) && manifest[field].length === 0),
      `${name} must not bundle dependencies`,
    );
  }
  const allowedPandamStyle = {
    '@pandamstyle/core': [],
    '@pandamstyle/compiler': ['@pandamstyle/core'],
    '@pandamstyle/agent': ['@pandamstyle/compiler'],
    '@pandamstyle/vite': ['@pandamstyle/compiler'],
    '@pandamstyle/next': ['@pandamstyle/compiler'],
    '@pandamstyle/rsbuild': ['@pandamstyle/compiler'],
  }[name];
  for (const [kind, values] of Object.entries({
    dependencies,
    peerDependencies,
    optionalDependencies,
  })) {
    for (const [dependency, version] of Object.entries(values)) {
      if (dependency.startsWith('@pandamstyle/')) {
        assert(
          allowedPandamStyle.includes(dependency),
          `${name} has a forbidden/private edge to ${dependency}`,
        );
        assert.equal(
          kind,
          'dependencies',
          `${name} must declare ${dependency} in dependencies`,
        );
        assert.equal(
          version,
          manifest.version,
          `${name} must pin ${dependency} to the exact candidate version`,
        );
      }
      assert(
        !/^workspace:|^file:/i.test(version),
        `${name} ${kind} has a workspace/local reference: ${dependency}=${version}`,
      );
      assert(
        !DONOR_RE.test(dependency),
        `${name} ${kind} depends on donor package ${dependency}`,
      );
    }
  }
  if (name === '@pandamstyle/core') {
    assert.deepEqual(dependencies, {});
    assert.deepEqual(peerDependencies, {});
    assert.deepEqual(optionalDependencies, {});
    assert.equal(manifest.sideEffects, false);
    assert.equal(manifest.engines?.node, '^22.12.0 || ^24.0.0 || ^26.0.0');
    assert.equal(manifest.exports['.'].import, './src/index.js');
    assert.equal(manifest.exports['.'].types, './src/types.ts');
  } else if (name === '@pandamstyle/compiler') {
    assert.equal(manifest.engines?.node, '^22.12.0 || ^24.0.0 || ^26.0.0');
    assert.equal(manifest.dependencies['@pandamstyle/core'], PACKAGE_VERSION);
    assert.equal(manifest.exports['.'].import, './lib/index.mjs');
    assert.equal(manifest.exports['./config'].import, './lib/config.mjs');
    assert.equal(manifest.exports['./host'].import, './lib/host.mjs');
    assert.equal(manifest.exports['./agent'].import, './lib/agent.mjs');
    assert.equal(manifest.exports['./agent'].types, './types/agent.d.ts');
    assert.equal(
      manifest.exports['./agent/client'].import,
      './lib/agent-client.mjs',
    );
    assert.equal(
      manifest.exports['./agent/client'].types,
      './types/agent-client.d.ts',
    );
    assert.equal(manifest.bin, undefined, 'the compiler ships no command');
    assert(!Object.hasOwn(dependencies, '@pandamstyle/vite'));
    assert(!Object.hasOwn(dependencies, '@pandamstyle/next'));
    assert(!Object.hasOwn(dependencies, '@pandamstyle/rsbuild'));
  } else if (name === '@pandamstyle/agent') {
    assert.equal(manifest.engines?.node, '^22.12.0 || ^24.0.0 || ^26.0.0');
    assert.deepEqual(dependencies, {
      '@pandamstyle/compiler': PACKAGE_VERSION,
    });
    assert.deepEqual(peerDependencies, {});
    assert.deepEqual(optionalDependencies, {});
    assert.deepEqual(manifest.bin, {
      'pandamstyle-agent': './bin/pandamstyle-agent.js',
      'pandamstyle-agent-mcp': './bin/pandamstyle-agent-mcp.js',
    });
  } else if (name === '@pandamstyle/vite' || name === '@pandamstyle/rsbuild') {
    assert.equal(manifest.engines?.node, '^22.12.0 || ^24.0.0 || ^26.0.0');
    assert.equal(manifest.sideEffects, false);
    assert.deepEqual(dependencies, {
      '@pandamstyle/compiler': PACKAGE_VERSION,
    });
    assert.deepEqual(
      peerDependencies,
      name === '@pandamstyle/vite'
        ? { vite: '8.3.1' }
        : { '@rsbuild/core': '2.2.11' },
    );
    assert.deepEqual(optionalDependencies, {});
    assert.equal(manifest.exports['.'].import, './src/index.js');
    assert.equal(manifest.exports['.'].types, './types/index.d.ts');
  } else {
    assert.equal(manifest.engines?.node, '^22.12.0 || ^24.0.0 || ^26.0.0');
    assert.deepEqual(dependencies, {
      '@pandamstyle/compiler': PACKAGE_VERSION,
      '@jridgewell/sourcemap-codec': '^1.5.5',
    });
    assert.deepEqual(peerDependencies, { next: '16.3.8' });
    assert.deepEqual(optionalDependencies, {});
    assert.equal(manifest.exports['.'].import, './src/index.js');
    assert.equal(manifest.exports['.'].types, './types/index.d.ts');
    assert.equal(manifest.bin?.['pandamstyle-next'], './src/cli.js');
  }
  return {
    name,
    version: manifest.version,
    private: manifest.private,
    type: manifest.type,
    exports: manifest.exports,
    exportTargets: targets,
    types: manifest.types ?? null,
    bin: manifest.bin ?? null,
    files: manifest.files ?? null,
    sideEffects: manifest.sideEffects ?? null,
    dependencies,
    peerDependencies,
    optionalDependencies,
    engines: manifest.engines ?? null,
    license: manifest.license,
    repository: manifest.repository,
    description: manifest.description,
    keywords: manifest.keywords ?? [],
  };
}

function assertTarballContents(name, inventory) {
  const descriptor = EXPECTED[name];
  const allowed = (file) => descriptor.allowedFiles.test(file);
  const paths = inventory.map((item) => item.path);
  const accidental = paths.filter((file) => !allowed(file));
  assert.deepEqual(
    accidental,
    [],
    `${name} tarball has accidental files: ${accidental.join(', ')}`,
  );
  for (const pathName of paths) {
    assert(
      !/(^|\/)(?:__tests__|tests|benchmarks|evidence|fixtures|\.git|node_modules)(?:\/|$)/i.test(
        pathName,
      ),
      `${name} tarball contains excluded path ${pathName}`,
    );
    assert(
      !/(?:worktree|cmux-drop|\.log$)/i.test(pathName),
      `${name} tarball contains temporary material ${pathName}`,
    );
  }
  if (name === '@pandamstyle/compiler') {
    assert(
      !paths.some((file) => file.startsWith('src/')),
      'compiler source tree must not ship',
    );
    assert(
      paths.includes('lib/index.mjs') &&
        paths.includes('lib/config.mjs') &&
        paths.includes('lib/host.mjs'),
    );
    assert(
      paths.includes('types/index.d.ts') &&
        paths.includes('types/config.d.ts') &&
        paths.includes('types/host.d.ts'),
    );
  }
  for (const file of [
    'LICENSE',
    ...(name === '@pandamstyle/agent' ? [] : ['ATTRIBUTIONS.md']),
    ...descriptor.requiredFiles,
  ])
    assert(
      paths.includes(file),
      `${name} missing required packed file ${file}`,
    );
}

function readPackedArchive(name, archive, entry) {
  const bytes = fs.readFileSync(archive);
  const integrity = `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`;
  assert.equal(
    entry.name,
    name,
    `npm pack metadata identifies a different package for ${name}`,
  );
  assert.equal(
    entry.integrity,
    integrity,
    `${name} archive differs from npm pack integrity`,
  );
  return { bytes, archiveSha256: sha256(bytes) };
}

function packOne(
  name,
  destination,
  suffix,
  commandLog,
  directory = EXPECTED[name].directory,
) {
  fs.mkdirSync(destination, { recursive: true });
  const result = requireSuccess(
    'npm',
    ['pack', '--json', '--ignore-scripts', '--pack-destination', destination],
    { cwd: directory },
  );
  const metadata = JSON.parse(result.stdout);
  assert.equal(
    metadata.length,
    1,
    `npm pack produced an unexpected number of tarballs for ${name}`,
  );
  const entry = metadata[0];
  const archive = path.join(destination, entry.filename);
  const { archiveSha256 } = readPackedArchive(name, archive, entry);
  const unpacked = path.join(destination, 'unpacked');
  fs.mkdirSync(unpacked, { recursive: true });
  requireSuccess('tar', ['-xzf', archive, '-C', unpacked]);
  assert.equal(sha256(fs.readFileSync(archive)), archiveSha256);
  const packageDir = path.join(unpacked, 'package');
  const manifest = readJson(path.join(packageDir, 'package.json'));
  assert.equal(
    manifest.version,
    entry.version,
    `${name} archive differs from npm pack version`,
  );
  const inventory = fileInventory(packageDir);
  const inventoryDigest = sha256(Buffer.from(JSON.stringify(inventory)));
  const packReport = {
    ...entry,
    packageName: name,
    packDurationMs: result.durationMs,
    archivePath: archive,
    unpackedPackagePath: packageDir,
    contentInventoryDigest: inventoryDigest,
    unpackedFileCount: inventory.length,
    completeFileList: inventory,
  };
  writeJson(path.join(destination, `npm-pack-${suffix}.json`), metadata);
  commandLog.push({
    name: `npm-pack-${name}-${suffix}`,
    command: 'npm pack --json',
    exitCode: 0,
    durationMs: result.durationMs,
  });
  return {
    entry,
    archive,
    archiveSha256,
    packageDir,
    manifest,
    inventory,
    packReport,
  };
}

function comparePackContents(first, second, name) {
  const firstMap = new Map(
    first.inventory.map((item) => [item.path, item.sha256]),
  );
  const secondMap = new Map(
    second.inventory.map((item) => [item.path, item.sha256]),
  );
  const firstFiles = [...firstMap.keys()].sort();
  const secondFiles = [...secondMap.keys()].sort();
  assert.deepEqual(
    firstFiles,
    secondFiles,
    `${name} file list changed between npm pack runs`,
  );
  const differences = firstFiles.filter(
    (file) => firstMap.get(file) !== secondMap.get(file),
  );
  assert.deepEqual(
    differences,
    [],
    `${name} package content changed between npm pack runs`,
  );
  return {
    fileListStable: true,
    contentDigestsStable: true,
    archiveByteIdentical:
      sha256(fs.readFileSync(first.archive)) ===
      sha256(fs.readFileSync(second.archive)),
    archiveSha256: [
      sha256(fs.readFileSync(first.archive)),
      sha256(fs.readFileSync(second.archive)),
    ],
    contentInventoryDigest: first.packReport.contentInventoryDigest,
  };
}

function auditCandidatePackage(name, packed) {
  assertTarballContents(name, packed.inventory);
  const manifest = packageManifestAudit(
    name,
    packed.manifest,
    packed.packageDir,
  );
  for (const { path: file } of packed.inventory) {
    assert(
      fs.lstatSync(path.join(packed.packageDir, file)).isFile(),
      `${name} packed path is not a regular file: ${file}`,
    );
  }
  for (const target of Object.values(manifest.bin ?? {})) {
    const file = path.resolve(packed.packageDir, target);
    assert(
      fs.statSync(file).mode & 0o111,
      `${name} bin is not executable: ${target}`,
    );
    assert(
      fs.readFileSync(file, 'utf8').startsWith('#!/usr/bin/env node\n'),
      `${name} bin has an unexpected Node shebang: ${target}`,
    );
  }
  return manifest;
}

function assertInstalledArchives(consumerDir, packages, graph) {
  const lockPath = path.join(consumerDir, 'package-lock.json');
  const lockBytes = fs.readFileSync(lockPath);
  const lock = JSON.parse(lockBytes);
  const installed = graph.installedPandamStyleRealpaths;
  for (const { name, realpath } of graph.packages) {
    assert(
      inside(path.join(consumerDir, 'node_modules'), realpath),
      `${name} resolves outside the external consumer`,
    );
    if (name.startsWith('@pandamstyle/')) {
      assert.equal(
        realpath,
        installed[name],
        `${name} resolves outside the candidate set`,
      );
    }
  }
  for (const [name, { first }] of Object.entries(packages)) {
    const { archiveSha256 } = readPackedArchive(
      name,
      first.archive,
      first.entry,
    );
    assert.equal(
      archiveSha256,
      first.archiveSha256,
      `${name} archive changed during qualification`,
    );
    const lockEntry = lock.packages?.[`node_modules/${name}`];
    assert.equal(
      lockEntry?.version,
      first.manifest.version,
      `${name} lockfile version differs from the archive`,
    );
    assert.equal(
      lockEntry.integrity,
      first.entry.integrity,
      `${name} lockfile integrity differs from the archive`,
    );
    const installedFiles = fileInventory(installed[name]).filter(
      ({ path: file }) => !file.startsWith('node_modules/'),
    );
    assert.deepEqual(
      installedFiles,
      first.inventory,
      `${name} installed files differ from the archive`,
    );
  }
  return {
    packageLockSha256: sha256(lockBytes),
    archives: Object.fromEntries(
      Object.entries(packages).map(([name, { first }]) => [
        name,
        first.archiveSha256,
      ]),
    ),
  };
}

/** The removal gate (AG-13.3) on these archives. It throws while it is open. */
function closeRemovalGate(
  checked,
  { consumerDir, packages, output, testedCommit },
) {
  const report = runRemovalGate({
    packages: Object.fromEntries(
      Object.entries(packages).map(([name, { first }]) => [name, first]),
    ),
    consumerDir,
    output,
    testedCommit,
    checked,
  });
  for (const [name, { first }] of Object.entries(packages))
    assert.equal(
      report.archives[name].sha256,
      first.archiveSha256,
      `${name} archive changed during qualification`,
    );
  process.stdout.write(formatMatrix(report));
  const { gate, blocks, archives, counts, inventory } = report;
  return { gate, blocks, archives, counts, inventory };
}

// What each installed command answers when it runs without arguments.
const BARE_COMMANDS = {
  'pandamstyle-agent': { status: 20, output: /"outcome":"invalid-input"/ },
  // Its input ends at once, which stops the server without an answer.
  'pandamstyle-agent-mcp': { status: 0, output: /^$/ },
  'pandamstyle-next': {
    status: 40,
    output: /^\{.*"code":"PMS_UNSUPPORTED_FEATURE"/,
  },
};

/** One MCP tool call through the installed server, on the given Node. */
const mcpCallArgs = (consumerDir) => [
  path.join(REPO, 'tools/pms/mcp-packed-call.mjs'),
  path.join(
    consumerDir,
    'node_modules/@pandamstyle/agent/bin/pandamstyle-agent-mcp.js',
  ),
  consumerDir,
];

/** Imports every installed module export and starts every installed command. */
function assertEntryPointsRun(consumerDir, manifests) {
  const evidence = {};
  for (const [name, { exports, bin }] of Object.entries(manifests)) {
    const modules = Object.keys(exports)
      .filter((subpath) => !subpath.endsWith('.json'))
      .map((subpath) => `${name}${subpath.slice(1)}`);
    for (const specifier of modules) {
      const loaded = invoke(
        process.execPath,
        [
          '--input-type=module',
          '--eval',
          `if (Object.keys(await import(${JSON.stringify(specifier)})).length === 0) throw new Error('no export');`,
        ],
        { cwd: consumerDir },
      );
      assert.equal(
        loaded.status,
        0,
        `${specifier} does not load from the installed archive:\n${loaded.stderr}`,
      );
    }
    const commands = Object.keys(bin ?? {});
    for (const command of commands) {
      const expected = BARE_COMMANDS[command];
      assert(
        expected,
        `no expected answer for the command ${command}: add it to BARE_COMMANDS in tools/pms/package-qualification.js`,
      );
      const { status, stdout, stderr } = invoke(
        path.join(consumerDir, 'node_modules/.bin', command),
        [],
        { cwd: consumerDir },
      );
      assert(
        status === expected.status && expected.output.test(stdout || stderr),
        `installed command ${command} does not run (exit ${status}):\n${stderr || stdout}`,
      );
    }
    evidence[name] = { modules, commands };
  }
  return evidence;
}

function resolveInstalledPackage(parentDir, name) {
  let current = parentDir;
  while (true) {
    const candidate = path.join(current, 'node_modules', ...name.split('/'));
    if (fs.existsSync(path.join(candidate, 'package.json')))
      return fs.realpathSync(candidate);
    const next = path.dirname(current);
    if (next === current) return null;
    current = next;
  }
}

function installedDependencyGraph(consumerDir, roots) {
  const visited = new Map();
  const queue = roots.map((name) => ({
    name,
    dir: resolveInstalledPackage(consumerDir, name),
    requestedBy: 'consumer',
  }));
  const missing = [];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current.dir) {
      missing.push({ name: current.name, requestedBy: current.requestedBy });
      continue;
    }
    const real = fs.realpathSync(current.dir);
    if (visited.has(real)) continue;
    const manifest = readJson(path.join(real, 'package.json'));
    visited.set(real, {
      name: manifest.name ?? current.name,
      version: manifest.version ?? null,
      realpath: real,
      sizeBytes: fileInventory(real).reduce((n, f) => n + f.size, 0),
    });
    const dependencyGroups = [
      manifest.dependencies ?? {},
      manifest.optionalDependencies ?? {},
      manifest.peerDependencies ?? {},
    ];
    for (const dependencies of dependencyGroups) {
      for (const dependency of Object.keys(dependencies)) {
        const resolved = resolveInstalledPackage(real, dependency);
        if (resolved)
          queue.push({
            name: dependency,
            dir: resolved,
            requestedBy: manifest.name ?? current.name,
          });
        else if (
          Object.hasOwn(manifest.optionalDependencies ?? {}, dependency)
        ) {
          // An optional dependency may be absent on the current platform.
        } else if (
          Object.hasOwn(manifest.peerDependenciesMeta ?? {}, dependency) &&
          manifest.peerDependenciesMeta[dependency].optional === true
        ) {
          // Optional peer dependencies are not required for package closure.
        } else
          missing.push({
            name: dependency,
            requestedBy: manifest.name ?? current.name,
          });
      }
    }
  }
  const packages = [...visited.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
  return {
    packages,
    missing,
    totalInstalledBytes: packages.reduce((n, item) => n + item.sizeBytes, 0),
  };
}

function externalFixtureFiles(consumerDir) {
  const pkg = {
    name: 'pandamstyle-phase-9-external-consumer',
    private: true,
    type: 'module',
  };
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    `${JSON.stringify(pkg, null, 2)}\n`,
  );
  fs.writeFileSync(
    path.join(consumerDir, 'pandamstyle.config.mjs'),
    `export default {
  definition: './design-system.mjs',
  roots: ['./src'],
  outDir: './generated',
  designSystemFile: 'design.js',
};
`,
  );
  fs.writeFileSync(
    path.join(consumerDir, 'design-system.mjs'),
    String.raw`import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'phase-9-external@0.1',
  tokens: {
    spacing: {
      sm: { value: '8px', visibility: 'public' },
      md: { value: '16px', visibility: 'public' },
      lg: { value: '24px', visibility: 'public' },
    },
      colors: {
        brand: { value: '#2457d6', visibility: 'public' },
        ink: { value: '#172033', visibility: 'public' },
        onBrand: { value: '#ffffff', visibility: 'public' },
        quietSurface: { value: '#eef2ff', visibility: 'public' },
        warningText: { value: '#92400e', visibility: 'public' },
        hiddenInk: { value: '#991b1b', visibility: 'private' },
      },
    radii: {
      sm: { value: '4px', visibility: 'public' },
    },
  },
  themes: {
    light: { tokens: {} },
    dark: { tokens: { colors: { ink: { value: '#f8fafc' } } } },
  },
  conditions: {
    hover: ':hover',
    wide: '@media (min-width: 720px)',
  },
  recipes: {
    button: {
      base: { display: 'inline-flex', borderRadius: token('radii.sm') },
      variants: {
        tone: {
          brand: { backgroundColor: token('colors.brand'), color: token('colors.onBrand') },
          quiet: { backgroundColor: token('colors.quietSurface'), color: token('colors.ink') },
        },
        size: {
          sm: { padding: token('spacing.sm') },
          md: { padding: token('spacing.md') },
        },
      },
      defaultVariants: { tone: 'brand', size: 'md' },
    },
    notice: {
      base: { display: 'block', padding: token('spacing.sm') },
      variants: {
        kind: {
          info: { color: token('colors.ink') },
          warning: { color: token('colors.warningText') },
        },
      },
      defaultVariants: { kind: 'info' },
    },
  },
};
`,
  );
  fs.mkdirSync(path.join(consumerDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(consumerDir, 'src/app.tsx'),
    String.raw`import { create, token, themes, recipes, props } from '../generated/design.js';

const layout = create({
  root: {
    display: 'flex',
    gap: token('spacing.md'),
    padding: { base: token('spacing.sm'), wide: token('spacing.lg') },
  },
});

export function App() {
  return (
    <main {...props(themes.light, layout.root)}>
      <button {...props(recipes.button({ tone: 'brand', size: 'md' }))}>
        Continue
      </button>
    </main>
  );
}
`,
  );
  fs.writeFileSync(
    path.join(consumerDir, 'tsconfig.json'),
    `${JSON.stringify(
      {
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          jsx: 'preserve',
          skipLibCheck: false,
        },
        include: ['types-positive.ts', 'types-negative.ts'],
      },
      null,
      2,
    )}\n`,
  );
}

function createTypeFixtures(consumerDir) {
  fs.writeFileSync(
    path.join(consumerDir, 'types-positive.ts'),
    String.raw`import {
  ABI_VERSION,
  PmsSelectionError,
  assertAbi,
  defineRecipeSelector,
  props,
} from '@pandamstyle/core';
import type {
  CompositionInput,
  CompositionProps,
  PmsRuntimeDiagnostic,
  RecipeRef,
  RecipeSelection,
  RecipeSpec,
  StyleRef,
  ThemeRef,
  TokenRef as CoreTokenRef,
} from '@pandamstyle/core';
import { defineConfig, token } from '@pandamstyle/compiler/config';
import type {
  AcceptedArtifactResult,
  AcceptedSnapshotPin,
  AcceptedSnapshotRetentionStats,
  Definition,
  DiagnosticsResult,
  MutationTransaction,
  ProjectConfig,
  ProjectSession,
  PublicationReceipt,
  RevisionIdentity,
} from '@pandamstyle/compiler';
import { createHostBridge } from '@pandamstyle/compiler/host';
import type { ArtifactResult, HostBridge } from '@pandamstyle/compiler/host';
import type { CheckOutput as OwnerCheckOutput } from '@pandamstyle/compiler/agent';
import { AGENT_PROTOCOL_VERSION, createWorkspaceBinding } from '@pandamstyle/compiler/agent/client';
import type { CheckOutput } from '@pandamstyle/compiler/agent/client';
import type { GeneratedArtifactSet } from '@pandamstyle/compiler';
import { pandamstyle } from '@pandamstyle/vite';
import type { PandamStyleOptions } from '@pandamstyle/vite';
import type { Plugin } from 'vite';
import { pandamstyle as rsbuildPandamstyle } from '@pandamstyle/rsbuild';
import type { PandamStyleRsbuildOptions } from '@pandamstyle/rsbuild';
import type { RsbuildPlugin } from '@rsbuild/core';
import { create, recipes, themes, token as generatedToken } from './generated/design.js';

const style: StyleRef = {
  kind: 'pandamstyle-style-ref',
  abiVersion: ABI_VERSION,
  systemId: 'phase-9-external@0.1',
  entries: [['display', 'u-grid']],
};
const theme: ThemeRef = {
  kind: 'pandamstyle-theme-ref',
  abiVersion: 1,
  systemId: 'phase-9-external@0.1',
  themeId: 'light',
  entries: [],
};
const coreToken: CoreTokenRef<'spacing', 'spacing.md'> = null as unknown as CoreTokenRef<'spacing', 'spacing.md'>;
const coreRecipeSpec: RecipeSpec = {
  abiVersion: 1,
  systemId: 'phase-9-external@0.1',
  recipeId: 'typed-button',
  axisOrder: ['size'],
  variantMap: { size: ['sm', 'md'] },
  defaultVariants: { size: 'md' },
  base: style,
  branches: { size: { sm: style, md: style } },
};
const coreRecipe: RecipeRef = defineRecipeSelector(coreRecipeSpec);
const selection: RecipeSelection = { size: 'sm' };
const selected: StyleRef = coreRecipe(selection);
const composition: CompositionInput = [style, theme, selected];
const propsResult: CompositionProps = props(composition);
const runtimeDiagnostic: PmsRuntimeDiagnostic | null = null;
const runtimeError = new PmsSelectionError({ code: 'PMS_INVALID_VARIANT_VALUE' });
const abi: 1 = assertAbi(ABI_VERSION);

const definition: Definition = {
  systemId: 'phase-9-external@0.1',
  tokens: { spacing: { md: { value: '16px', visibility: 'public' } } },
};
const config: ProjectConfig = {
  rootDir: '.',
  definition,
  roots: ['./src'],
  auditPolicy: 'reference',
  acceptedSnapshotRetention: { maxSnapshots: 2, maxBytes: 1048576, maxPins: 4 },
};
declare const session: ProjectSession;
export const adoptCheck = (output: OwnerCheckOutput): CheckOutput => output;
const workspace = createWorkspaceBinding({ projectDir: '/external-consumer' });
const status = workspace.dispatch({ protocolVersion: AGENT_PROTOCOL_VERSION, operation: 'session.status' });
void status;
const revision: RevisionIdentity = { projectId: 'p', sessionId: 's', revisionId: 1 };
const mutation: MutationTransaction = {
  baseRevision: revision,
  mode: 'verified-explicit',
  changed: ['src/app.tsx'],
  added: [],
  removed: [],
  renamed: [],
  sourceOverlays: [{ file: 'src/app.tsx', source: 'export const x = 1;' }],
};
const diagnostics: Promise<DiagnosticsResult> = session.validate(revision);
const publication: Promise<PublicationReceipt> = session.compile(revision);
const read: Promise<ArtifactResult> = session.readArtifact(revision, 'src/app.tsx');
const host: HostBridge = createHostBridge(session);
const acceptedPin: Promise<AcceptedSnapshotPin> = host.pinAcceptedSnapshot(revision, { owner: 'typed-consumer' });
const acceptedArtifact: Promise<AcceptedArtifactResult> = acceptedPin.then(pin => host.readAcceptedArtifact(pin, 'src/app.tsx', '0'.repeat(64)));
const releasedPin: Promise<boolean> = acceptedPin.then(pin => host.releaseAcceptedSnapshot(pin));
const retentionStats: Promise<AcceptedSnapshotRetentionStats> = host.acceptedSnapshotRetentionStats();
const hostRead: Promise<ArtifactResult> = host.readArtifact(revision, 'src/app.tsx');
const generatedRead: Promise<GeneratedArtifactSet> = session.readGeneratedArtifacts(revision);
const hostGeneratedRead: Promise<GeneratedArtifactSet> = host.readGeneratedArtifacts(revision);
const sourceDigest: Promise<string> = read.then(artifact => artifact.sourceDigest);
const viteOptions: PandamStyleOptions = { definition, roots: ['./src'], outDir: './vite-generated' };
const vitePlugin: Plugin = pandamstyle(viteOptions);
const rsbuildOptions: PandamStyleRsbuildOptions = { definition, roots: ['./src'], onEvent(event) { const revision: RevisionIdentity | null = event.revision; void revision; } };
const rsbuildPlugin: RsbuildPlugin = rsbuildPandamstyle(rsbuildOptions);
const authored = defineConfig({ systemId: 'typed@1', token: token('spacing.md') });
const generatedStyle = create({ pad: { padding: generatedToken('spacing.md') } });
const generatedResponsiveStyle = create({ responsive: { padding: { base: generatedToken('spacing.md'), wide: generatedToken('spacing.lg') } } });
const generatedRecipe: StyleRef = recipes.button({ tone: 'brand', size: 'sm' });
const generatedTheme: ThemeRef = themes.light;

void [coreToken, runtimeDiagnostic, runtimeError, abi, config, mutation, diagnostics, publication, read, hostRead, generatedRead, hostGeneratedRead, sourceDigest, vitePlugin, rsbuildPlugin, authored, generatedStyle, generatedResponsiveStyle, generatedRecipe, generatedTheme, acceptedPin, acceptedArtifact, releasedPin, retentionStats];
`,
  );
  fs.writeFileSync(
    path.join(consumerDir, 'types-negative.ts'),
    String.raw`import { props } from '@pandamstyle/core';
import type { CompositionInput, StyleRef } from '@pandamstyle/core';
import { create, recipes, themes, token } from './generated/design.js';

// @ts-expect-error private token paths are absent from the generated type surface
token('colors.hiddenInk');
// @ts-expect-error token paths are finite and public
token('spacing.unknown');
// @ts-expect-error recipe axis values are finite
recipes.button({ tone: 'danger' });
// @ts-expect-error recipe axis values are finite
recipes.button({ size: 'xl' });
// @ts-expect-error generated condition names are finite
const invalidCondition = create({ responsive: { padding: { wideScreen: token('spacing.md') } } });
// @ts-expect-error generated theme names are finite
themes.sepia;
// @ts-expect-error arbitrary class objects are not CompositionInput
const invalidComposition: CompositionInput = { className: 'invented' };
// @ts-expect-error ABI version is fixed by the public runtime type
const invalidStyle: StyleRef = { kind: 'pandamstyle-style-ref', abiVersion: 2, systemId: 'x', entries: [] };
// @ts-expect-error props only accepts compiled references and omissions
props({ className: 'invented' });
// @ts-expect-error Vite options require covered source roots
import('@pandamstyle/vite').then(({ pandamstyle }) => pandamstyle({ definition: './design-system.mjs' }));
// @ts-expect-error Vite owns rootDir
import('@pandamstyle/vite').then(({ pandamstyle }) => pandamstyle({ definition: './design-system.mjs', roots: ['./src'], rootDir: '.' }));
// @ts-expect-error Rsbuild options require covered source roots
import('@pandamstyle/rsbuild').then(({ pandamstyle }) => pandamstyle({ definition: './design-system.mjs' }));
// @ts-expect-error Rsbuild owns rootDir
import('@pandamstyle/rsbuild').then(({ pandamstyle }) => pandamstyle({ definition: './design-system.mjs', roots: ['./src'], rootDir: '.' }));
// @ts-expect-error Vite does not expose compiler snapshot retention
import('@pandamstyle/vite').then(({ pandamstyle }) => pandamstyle({ definition: './design-system.mjs', roots: ['./src'], acceptedSnapshotRetention: {} }));
// @ts-expect-error Rsbuild does not expose compiler snapshot retention
import('@pandamstyle/rsbuild').then(({ pandamstyle }) => pandamstyle({ definition: './design-system.mjs', roots: ['./src'], acceptedSnapshotRetention: {} }));

void [invalidComposition, invalidStyle, invalidCondition];
`,
  );
}

function makeRuntimeSmoke(consumerDir) {
  fs.writeFileSync(
    path.join(consumerDir, 'runtime-smoke.mjs'),
    String.raw`import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as core from '@pandamstyle/core';
import * as compiler from '@pandamstyle/compiler';
import * as configApi from '@pandamstyle/compiler/config';
import { createHostBridge } from '@pandamstyle/compiler/host';
import * as agentApi from '@pandamstyle/compiler/agent';

const root = process.cwd();
const require = createRequire(import.meta.url);
assert.deepEqual(Object.keys(core).sort(), ['ABI_VERSION', 'PmsSelectionError', 'assertAbi', 'defineRecipeSelector', 'defineResponsiveRecipeSelector', 'props']);
assert.deepEqual(Object.keys(compiler).sort(), ['COMPILER_ABI_VERSION', 'Codes', 'DIAGNOSTICS_RESULT_KIND', 'DIAGNOSTICS_RESULT_SCHEMA_VERSION', 'PmsError', 'createProjectSession']);
assert.deepEqual(Object.keys(configApi).sort(), ['defineConfig', 'definePackage', 'patternStyles', 'token']);
assert.deepEqual(Object.keys(await import('@pandamstyle/compiler/host')).sort(), ['createDefinitionLoader', 'createHostBridge', 'sourceFormatRefusal', 'watchPackages']);
const agentExports = Object.keys(agentApi).sort();
assert.deepEqual(agentExports, ['createApplicationCheckCollector', 'declareApplicationChecks', 'restoreInterruptedSource', 'startOwnerBridge']);
assert.equal(compiler.COMPILER_ABI_VERSION, core.ABI_VERSION);

const resolved = {};
const packageJsonPaths = {
  '@pandamstyle/core': require.resolve('@pandamstyle/core/package.json'),
  '@pandamstyle/compiler': require.resolve('@pandamstyle/compiler/package.json'),
};
for (const [specifier, relativeTarget] of [
  ['@pandamstyle/core', 'src/index.js'],
  ['@pandamstyle/compiler', 'lib/index.mjs'],
  ['@pandamstyle/compiler/config', 'lib/config.mjs'],
  ['@pandamstyle/compiler/host', 'lib/host.mjs'],
  ['@pandamstyle/compiler/agent', 'lib/agent.mjs'],
  ['@pandamstyle/compiler/package.json', 'package.json'],
]) {
  const packageName = specifier === '@pandamstyle/core' ? '@pandamstyle/core' : '@pandamstyle/compiler';
  const real = fs.realpathSync(path.join(path.dirname(packageJsonPaths[packageName]), relativeTarget));
  assert(real.startsWith(path.join(root, 'node_modules') + path.sep), specifier + ' resolved outside the external install: ' + real);
  resolved[specifier] = real;
}
const privateSubpathsRejected = [];
for (const specifier of [
  '@pandamstyle/core/src/props.js',
  '@pandamstyle/compiler/lib/index.mjs',
  '@pandamstyle/compiler/private',
]) {
  await assert.rejects(import(specifier), (error) => error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED');
  privateSubpathsRejected.push(specifier);
}

const packageJson = JSON.parse(fs.readFileSync(resolved['@pandamstyle/compiler/package.json'], 'utf8'));
assert.equal(packageJson.type, 'module');
const { ABI_VERSION, PmsSelectionError, assertAbi, defineRecipeSelector, props } = core;
const ref = (entries) => ({ kind: 'pandamstyle-style-ref', abiVersion: ABI_VERSION, systemId: 'external-ui', entries });
const base = ref([['display', 'c-grid'], ['opacity', 'c-half']]);
const override = ref([['display', 'c-flex'], ['gap', 'c-gap']]);
const theme = { kind: 'pandamstyle-theme-ref', abiVersion: 1, systemId: 'external-ui', themeId: 'dark', entries: [['theme:colors', 'c-dark']] };
assert.equal(assertAbi(1), 1);
assert.deepEqual(props(), {});
assert.deepEqual(props(null, false, undefined), {});
assert.equal(props(base, override, theme).className, 'c-half c-flex c-gap c-dark');
const recipe = defineRecipeSelector({
  abiVersion: 1,
  systemId: 'external-ui',
  recipeId: 'button',
  axisOrder: ['size'],
  variantMap: { size: ['sm', 'md'] },
  defaultVariants: { size: 'md' },
  base,
  branches: { size: { sm: ref([['padding', 'c-small']]), md: ref([['padding', 'c-medium']]) } },
});
assert.deepEqual(recipe({ size: 'sm' }).entries, [...base.entries, ['padding', 'c-small']]);
assert.equal(props(recipe()).className, 'c-grid c-half c-medium');
assert.deepEqual(recipe.variantKeys, ['size']);
assert.equal(recipe.getVariantProps({ size: 'sm' }).size, 'sm');
assert.deepEqual(recipe.splitVariantProps({ size: 'sm', id: 'x' }), [{ size: 'sm' }, { id: 'x' }]);
assert.throws(() => recipe({ size: 'xl' }), (error) => error instanceof PmsSelectionError && error.code === 'PMS_INVALID_VARIANT_VALUE');
assert.throws(() => props({ className: 'invented' }), (error) => error instanceof PmsSelectionError && error.code === 'PMS_UNVERIFIED_PROPS_SOURCE');
assert.throws(() => assertAbi(2), (error) => error.code === 'PMS_ABI_MISMATCH');

const configValue = { systemId: 'external-config@1' };
assert.equal(configApi.defineConfig(configValue), configValue);
assert.equal(Object.getOwnPropertySymbols(configApi.token('spacing.md')).length, 1);
let hostCalls = 0;
const hostArguments = {};
const fakeProject = {
  marker: 4,
  async readArtifact() { hostCalls += this.marker; return 'read'; },
  async readGeneratedArtifacts() { hostCalls += this.marker; return 'generated'; },
  async preparePublication() { hostCalls += this.marker; return 'ticket'; },
  async commitPrepared() { hostCalls += this.marker; return 'committed'; },
  async abortPrepared() { hostCalls += this.marker; return true; },
  async pinAcceptedSnapshot(...args) { hostCalls += this.marker; hostArguments.pin = args; return 'pin'; },
  async readAcceptedArtifact(...args) { hostCalls += this.marker; hostArguments.read = args; return 'accepted-artifact'; },
  async releaseAcceptedSnapshot(...args) { hostCalls += this.marker; hostArguments.release = args; return true; },
  async acceptedSnapshotRetentionStats(...args) { hostCalls += this.marker; hostArguments.stats = args; return 'retention-stats'; },
};
const host = createHostBridge(fakeProject);
const legacyProject = Object.fromEntries(['readArtifact', 'readGeneratedArtifacts', 'preparePublication', 'commitPrepared', 'abortPrepared'].map(name => [name, async (...args) => ({ name, args })]));
const legacyBridge = createHostBridge(legacyProject);
assert.deepEqual(Object.keys(legacyBridge).sort(), Object.keys(legacyProject).sort());
for (const name of Object.keys(legacyProject)) assert.deepEqual(await legacyBridge[name]('legacy-input'), { name, args: ['legacy-input'] });
assert.equal(Object.isFrozen(host), true);
assert.equal(await host.readArtifact({}), 'read');
assert.equal(await host.readGeneratedArtifacts({}), 'generated');
assert.equal(await host.preparePublication({}), 'ticket');
assert.equal(await host.commitPrepared({}), 'committed');
assert.equal(await host.abortPrepared({}), true);
assert.equal(hostCalls, 20);
assert.equal(await host.pinAcceptedSnapshot({}, { owner: 'external-smoke' }), 'pin');
assert.equal(await host.readAcceptedArtifact({}, 'src/app.tsx', 'source-digest'), 'accepted-artifact');
assert.equal(await host.releaseAcceptedSnapshot({}), true);
assert.equal(await host.acceptedSnapshotRetentionStats(), 'retention-stats');
assert.equal(hostCalls, 36);
assert.deepEqual(hostArguments, {
  pin: [{}, { owner: 'external-smoke' }],
  read: [{}, 'src/app.tsx', 'source-digest'],
  release: [{}],
  stats: [],
});
assert.throws(() => createHostBridge({}), (error) => error.diagnostics?.[0].code === 'PMS_INVALID_REQUEST');

const outDir = path.join(root, 'generated');
const canonical = ['design.js', 'design.d.ts', 'manifest.json', 'styles.css', 'artifacts.json'];
for (const file of canonical) assert(fs.existsSync(path.join(outDir, file)), 'missing canonical generated artifact ' + file);
const text = Object.fromEntries(canonical.map((file) => [file, fs.readFileSync(path.join(outDir, file), 'utf8')]));
const metadata = JSON.parse(text['artifacts.json']);
const manifest = JSON.parse(text['manifest.json']);
const markerMatch = text['design.js'].match(/export const __pandamstyle = (\{[\s\S]*?\n\});/);
assert(markerMatch, 'generated JS identity marker missing');
const marker = JSON.parse(markerMatch[1]);
for (const key of ['systemId', 'registryDigest', 'abiVersion', 'compilerContractVersion', 'manifestSchemaVersion']) {
  assert.equal(metadata[key], manifest[key], key + ' differs between artifacts and manifest');
}
assert.equal(metadata.systemId, marker.designSystem.systemId);
assert.equal(metadata.registryDigest, marker.designSystem.registryDigest);
assert.equal(metadata.abiVersion, core.ABI_VERSION);
for (const [name, file] of [['designModule', 'design.js'], ['declarations', 'design.d.ts'], ['manifest', 'manifest.json'], ['css', 'styles.css']]) {
  const record = metadata.artifacts[name];
  assert.equal(record.file, file);
  assert.equal(record.bytes, Buffer.byteLength(text[file]));
  assert.equal(record.sha256, (await import('node:crypto')).createHash('sha256').update(text[file]).digest('hex'));
}
assert.equal(metadata.schemaVersion, 1);
assert(text['styles.css'].startsWith('/* pandamstyle-design-system '));
assert(!text['design.d.ts'].includes('colors.hiddenInk'), 'private token leaked into generated declarations');

console.log(JSON.stringify({ resolved, exports: { core: Object.keys(core).sort(), compiler: Object.keys(compiler).sort(), config: Object.keys(configApi).sort(), host: ['createHostBridge'], agent: agentExports }, privateSubpathsRejected, runtime: 'passed', abiMismatchCode: 'PMS_ABI_MISMATCH', artifactSet: metadata.artifactSetDigest, canonicalArtifacts: canonical }));
`,
  );
}

function makeSdkConsumer(consumerDir) {
  fs.writeFileSync(
    path.join(consumerDir, 'sdk-consumer.mjs'),
    String.raw`import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createProjectSession } from '@pandamstyle/compiler';
import { createHostBridge } from '@pandamstyle/compiler/host';
import { createApplicationCheckCollector } from '@pandamstyle/compiler/agent';
import { createHash } from 'node:crypto';
import definition from './design-system.mjs';

const rootDir = process.cwd();
const project = createProjectSession({
  projectId: 'phase-9-sdk-consumer',
  rootDir,
  definition,
  roots: [path.join(rootDir, 'src')],
  outDir: path.join(rootDir, 'generated'),
  designSystemFile: 'design.js',
  acceptedSnapshotRetention: {},
});
try {
  const initialized = await project.initialize();
  const changed = await project.applyChanges({
    baseRevision: initialized.revision,
    mode: 'verified-explicit',
    changed: ['src/app.tsx'],
    added: [],
    removed: [],
    renamed: [],
  });
  const validation = await project.validate(changed.revision);
  assert.equal(validation.ok, true, JSON.stringify(validation.diagnostics));
  const agent = await project.agentResult(validation.revision);
  assert(agent && agent.revision.revisionId === validation.revision.revisionId);
  const candidates = await project.candidateTokens({ revision: validation.revision, category: 'spacing', limit: 2 });
  assert.equal(candidates.total, 3);
  assert.equal(candidates.candidates.length, 2);
  const audit = await project.requestFullAudit(validation.revision);
  assert.equal(audit.revision.revisionId, validation.revision.revisionId);
  const artifact = await project.readArtifact(validation.revision, 'src/app.tsx');
  assert.equal(artifact.source, 'src/app.tsx');
  assert(artifact.javascript.includes('__pmsProps'));

  const cancelled = await project.preparePublication(validation.revision);
  assert.equal(cancelled.state, 'prepared');
  assert.equal(await project.abortPrepared(cancelled), true);
  const receipt = await project.compile(validation.revision);
  assert.equal(receipt.abiVersion, 1);
  assert.equal(receipt.designSystem.systemId, definition.systemId);
  assert.equal(receipt.revision.revisionId, validation.revision.revisionId);
  const digest = (text) => createHash('sha256').update(text).digest('hex');
  const observe = ({ snapshot }) => ({
    snapshotId: snapshot.snapshotId,
    inputDigest: digest('installed-consumer:compiled-css'),
    environment: { digest: digest(process.version), tools: [{ name: 'node', version: process.version }], browser: null },
  });
  const collector = createApplicationCheckCollector({
    session: project,
    checks: [{ id: 'compiled-css', kind: 'compilation' }],
    authorize: ({ check, revision }) => check.id === 'compiled-css' && revision.revisionId === receipt.revision.revisionId,
    executor: {
      observe,
      run(context) {
        assert.equal(context.snapshot.artifactDigest, receipt.artifactDigest);
        const css = context.snapshot.files.find(({ kind }) => kind === 'css');
        assert.equal(css.content, fs.readFileSync(path.join(rootDir, 'generated', css.file), 'utf8'));
        return { observation: observe(context), report: { status: 'completed', exitCode: 0, verdict: 'pass', limitations: [] } };
      },
    },
  });
  const check = await collector.collect({ checkId: 'compiled-css', revision: receipt.revision });
  assert.equal(check.status, 'collected', JSON.stringify(check));
  assert.deepEqual(check.assessment.measurement, { kind: 'compilation', verdict: 'pass' });
  assert.equal(check.evidence.binding.generation.generationId, receipt.generationId);
  const bridge = createHostBridge(project);
  const hostArtifact = await bridge.readArtifact(validation.revision, 'src/app.tsx');
  assert.equal(hostArtifact.source, artifact.source);
  const hostTicket = await bridge.preparePublication(validation.revision);
  const hostReceipt = await bridge.commitPrepared(hostTicket);
  assert.equal(hostReceipt.generationId, receipt.generationId);
  assert.equal((await project.current()).generation.generationId, hostReceipt.generationId);
  const appPath = path.join(rootDir, 'src/app.tsx');
  const source = fs.readFileSync(appPath, 'utf8');
  fs.writeFileSync(appPath, source.replace("token('spacing.md')", "token('spacing.lg')"));
  const edited = await project.applyChanges({ baseRevision: validation.revision, mode: 'verified-explicit', changed: ['src/app.tsx'], added: [], removed: [], renamed: [] });
  const editedValidation = await project.validate(edited.revision);
  assert.equal(editedValidation.ok, true, JSON.stringify(editedValidation.diagnostics));
  const editedTicket = await bridge.preparePublication(editedValidation.revision);
  const editedReceipt = await bridge.commitPrepared(editedTicket);
  assert(editedReceipt.generationId > hostReceipt.generationId);
  assert.equal((await project.current()).generation.generationId, editedReceipt.generationId);
  const diskSource = fs.readFileSync(appPath, 'utf8');
  const overlaySource = diskSource.replace("token('spacing.lg')", "token('spacing.sm')");
  assert.notEqual(overlaySource, diskSource);
  const overlay = await project.applyChanges({ baseRevision: editedValidation.revision, mode: 'verified-explicit', changed: ['src/app.tsx'], added: [], removed: [], renamed: [], sourceOverlays: [{ file: 'src/app.tsx', source: overlaySource }] });
  const overlayValidation = await project.validate(overlay.revision);
  assert.equal(overlayValidation.ok, true, JSON.stringify(overlayValidation.diagnostics));
  const overlayArtifact = await bridge.readArtifact(overlay.revision, 'src/app.tsx');
  assert.equal(overlayArtifact.sourceDigest, createHash('sha256').update(overlaySource).digest('hex'));
  assert.equal(fs.readFileSync(appPath, 'utf8'), diskSource);
  const canonical = await project.readGeneratedArtifacts(overlay.revision);
  assert.deepEqual(await bridge.readGeneratedArtifacts(overlay.revision), canonical);
  assert.equal(Object.isFrozen(canonical), true);
  assert.deepEqual(canonical.files.map(item => item.file).sort(), ['artifacts.json', 'design.d.ts', 'design.js', 'manifest.json', 'styles.css']);
  await project.compile(overlay.revision);
  for (const item of canonical.files) assert.equal(fs.readFileSync(path.join(rootDir, 'generated', item.file), 'utf8'), item.content);
  const restored = await project.applyChanges({ baseRevision: overlay.revision, mode: 'verified-explicit', changed: ['src/app.tsx'], added: [], removed: [], renamed: [] });
  await assert.rejects(project.readGeneratedArtifacts(overlay.revision), error => error.diagnostics?.some(item => item.code === 'PMS_STALE_REVISION'));
  assert.equal((await project.validate(restored.revision)).ok, true);
  assert.equal((await bridge.readArtifact(restored.revision, 'src/app.tsx')).sourceDigest, createHash('sha256').update(diskSource).digest('hex'));
  await project.compile(restored.revision);
  console.log(JSON.stringify({ initialize: 'passed', applyChanges: 'passed', validate: 'passed', compile: 'passed', current: 'passed', agentResult: 'passed', candidateTokens: 'passed', requestFullAudit: 'passed', prepareAbortCommit: 'passed', hostReadCommit: 'passed', sourceOverlays: 'passed', sourceDigest: 'passed', readGeneratedArtifacts: 'passed', staleGeneratedRead: 'rejected', sameContentGenerationReuse: 'passed', changedContentGenerationAdvance: 'passed', applicationCheck: check.assessment.measurement, revision: restored.revision, generationId: editedReceipt.generationId }));
} finally {
  await project.close();
}
`,
  );
  fs.mkdirSync(path.join(consumerDir, 'counterfeit', 'src'), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(consumerDir, 'counterfeit', 'src/page.js'),
    `import { create, token } from './counterfeit-design.js';
export const invalid = create({ root: { padding: token('spacing.md') } });
`,
  );
  fs.writeFileSync(
    path.join(consumerDir, 'counterfeit', 'counterfeit-consumer.mjs'),
    String.raw`import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createProjectSession } from '@pandamstyle/compiler';
import definition from '../design-system.mjs';
const rootDir = path.dirname(new URL(import.meta.url).pathname);
const generated = fs.readFileSync(path.join(path.dirname(rootDir), 'generated/design.js'), 'utf8');
fs.writeFileSync(path.join(rootDir, 'src/counterfeit-design.js'), generated);
const project = createProjectSession({ projectId: 'counterfeit-generated-artifact', rootDir, definition, roots: [path.join(rootDir, 'src')], outDir: path.join(rootDir, 'out'), designSystemFile: 'design.js' });
try {
  const initialized = await project.initialize();
  const result = await project.validate(initialized.revision);
  const codes = result.diagnostics.map((item) => item.code);
  assert(codes.includes('PMS_GENERATED_ARTIFACT_MISMATCH'), JSON.stringify(codes));
  console.log(JSON.stringify({ result: 'rejected', expectedCode: 'PMS_GENERATED_ARTIFACT_MISMATCH', codes }));
} finally { await project.close(); }
`,
  );
}

function makeBundleHarness(consumerDir) {
  const cases = {
    'props-only': `import { props } from '@pandamstyle/core';
const ref = { kind: 'pandamstyle-style-ref', abiVersion: 1, systemId: 'x', entries: [['display', 'u-grid']] };
export const value = props(ref).className;
`,
    'unused-core': `import { assertAbi } from '@pandamstyle/core';
`,
  };
  const entries = path.join(consumerDir, 'bundle-entries');
  const output = path.join(consumerDir, 'bundle-output');
  fs.mkdirSync(entries, { recursive: true });
  fs.mkdirSync(output, { recursive: true });
  for (const [name, source] of Object.entries(cases))
    fs.writeFileSync(path.join(entries, `${name}.mjs`), source);
  fs.writeFileSync(
    path.join(consumerDir, 'bundle-sources.mjs'),
    String.raw`import fs from 'node:fs';
import path from 'node:path';
import { createProjectSession } from '@pandamstyle/compiler';
import definition from './design-system.mjs';

const root = process.cwd();
const entries = path.join(root, 'bundle-entries');
const cases = {
  'one-recipe': ["import { recipes, props } from '../generated/design.js';", "export const value = props(recipes.button({ tone: 'brand', size: 'md' })).className;"].join(String.fromCharCode(10)),
  'one-theme': ["import { themes, props } from '../generated/design.js';", "export const value = props(themes.light).className;"].join(String.fromCharCode(10)),
  'multiple-recipes': ["import { recipes, props } from '../generated/design.js';", "export const value = [props(recipes.button({ tone: 'brand' })), props(recipes.notice({ kind: 'warning' }))];"].join(String.fromCharCode(10)),
  'dynamic-axis': ["import { recipes, props } from '../generated/design.js';", "export function choose(size) { return props(recipes.button({ tone: 'brand', size })).className; }"].join(String.fromCharCode(10)),
  'dynamic-namespace': ["import { recipes, props } from '../generated/design.js';", "const name = globalThis.__pmsRecipeName;", "export const value = props(recipes[name]({ tone: 'brand' })).className;"].join(String.fromCharCode(10)),
};
const results = {};
for (const [name, source] of Object.entries(cases)) {
  const caseRoot = path.join(root, 'tree-shaking', name);
  const sourceRoot = path.join(caseRoot, 'src');
  fs.mkdirSync(sourceRoot, { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, 'entry.js'), source);
  const project = createProjectSession({ projectId: 'package-qualification-' + name, rootDir: caseRoot, definition, roots: [sourceRoot], outDir: path.join(caseRoot, 'generated'), designSystemFile: 'design.js' });
  try {
    const initialized = await project.initialize();
    const validation = await project.validate(initialized.revision);
    const diagnostics = validation.diagnostics.map((item) => item.code);
    if (!validation.ok) {
      if (name === 'dynamic-axis' || name === 'dynamic-namespace') {
        results[name] = { supported: false, diagnostics };
        continue;
      }
      throw new Error(name + ' compiled application validation failed: ' + JSON.stringify(validation.diagnostics));
    }
    await project.requestFullAudit(validation.revision);
    await project.compile(validation.revision);
    const artifact = await project.readArtifact(validation.revision, 'src/entry.js');
    fs.writeFileSync(path.join(entries, name + '.mjs'), artifact.javascript);
    results[name] = { supported: true, diagnostics, javascriptBytes: Buffer.byteLength(artifact.javascript) };
  } finally { await project.close(); }
}
console.log(JSON.stringify(results));
`,
  );
  fs.writeFileSync(
    path.join(consumerDir, 'bundle.mjs'),
    String.raw`import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';

const root = process.cwd();
const reports = {};
const names = JSON.parse(fs.readFileSync(path.join(root, 'bundle-case-names.json'), 'utf8'));
for (const name of names) {
  const bundle = await rollup({
    input: path.join(root, 'bundle-entries', name + '.mjs'),
    treeshake: { propertyReadSideEffects: false },
    plugins: [nodeResolve({ browser: true, exportConditions: ['browser', 'import'] })],
  });
  try {
    const generated = await bundle.generate({ format: 'es' });
    const code = generated.output.filter((item) => item.type === 'chunk').map((item) => item.code).join('\n');
    fs.writeFileSync(path.join(root, 'bundle-output', name + '.mjs'), code);
    reports[name] = { bytes: Buffer.byteLength(code), gzipBytes: gzipSync(code).length, modules: generated.output.filter((item) => item.type === 'chunk').flatMap((item) => Object.keys(item.modules)) };
  } finally { await bundle.close(); }
}
console.log(JSON.stringify(reports));
`,
  );
  return { entries, output, cases: Object.keys(cases) };
}

function inspectBrowserArtifact(label, root) {
  const inspected = [];
  const closedRuntime = label === 'core-tarball';
  for (const file of listFiles(root)) {
    if (!CODE_FILE_RE.test(file)) continue;
    const source = fs.readFileSync(file, 'utf8');
    const imports = importsOf(source, closedRuntime);
    const forbiddenImports = imports.filter((item) => {
      if (!closedRuntime)
        return isBuiltin(item) || BUNDLE_FORBIDDEN_RE.test(item);
      const target = path.resolve(path.dirname(file), item);
      return (
        !item.startsWith('./') ||
        !inside(root, target) ||
        !fs.statSync(target, { throwIfNoEntry: false })?.isFile()
      );
    });
    const processReferences = [
      ...source.matchAll(/\bprocess\.(?:env|cwd|argv|versions)\b/g),
    ].map((match) => match[0]);
    assert.deepEqual(
      forbiddenImports,
      [],
      `${label} contains forbidden runtime imports in ${path.relative(root, file)}`,
    );
    assert.deepEqual(
      processReferences,
      [],
      `${label} contains Node process-dependent runtime code in ${path.relative(root, file)}`,
    );
    inspected.push({
      artifact: label,
      file: path.relative(root, file).split(path.sep).join('/'),
      imports,
      forbiddenImports,
      processReferences,
    });
  }
  return inspected;
}

function assertBrowserSafety(consumerDir, unpackedPackages) {
  const inspected = [
    ['core-tarball', unpackedPackages['@pandamstyle/core']],
    ['generated-runtime', path.join(consumerDir, 'generated')],
    ['browser-bundles', path.join(consumerDir, 'bundle-output')],
  ].flatMap(([label, root]) => inspectBrowserArtifact(label, root));
  return { pass: true, inspected };
}

function assertNoRepositoryLeak(
  consumerDir,
  repositoryRoot,
  roots = Object.keys(EXPECTED),
) {
  const packages = installedDependencyGraph(consumerDir, roots);
  assert.deepEqual(
    packages.missing,
    [],
    `installed production dependency closure is incomplete: ${JSON.stringify(packages.missing)}`,
  );
  const donorPackages = packages.packages.filter((item) =>
    DONOR_RE.test(item.name),
  );
  assert.deepEqual(donorPackages, [], 'donor packages are installed');
  const leakedPaths = packages.packages.filter((item) =>
    inside(repositoryRoot, item.realpath),
  );
  assert.deepEqual(
    leakedPaths,
    [],
    `installed packages resolve into the repository: ${JSON.stringify(leakedPaths)}`,
  );
  const workspaceSpecs = [];
  for (const item of packages.packages) {
    const manifest = readJson(path.join(item.realpath, 'package.json'));
    for (const group of [
      'dependencies',
      'optionalDependencies',
      'peerDependencies',
    ]) {
      for (const [dependency, range] of Object.entries(manifest[group] ?? {})) {
        if (/^(?:workspace:|file:)/i.test(range))
          workspaceSpecs.push({ package: item.name, group, dependency, range });
      }
    }
  }
  assert.deepEqual(
    workspaceSpecs,
    [],
    'installed production graph contains local/workspace dependency specs',
  );
  for (const name of roots) {
    const installed = resolveInstalledPackage(consumerDir, name);
    assert(installed, `${name} is not installed`);
    assert(
      inside(path.join(consumerDir, 'node_modules'), installed),
      `${name} is not installed under the external consumer`,
    );
  }
  return {
    complete: packages.missing.length === 0,
    packages: packages.packages,
    packageCount: packages.packages.length,
    installedProductionBytes: packages.totalInstalledBytes,
    donorPackages,
    workspaceFileReferences: workspaceSpecs,
    repositoryPathLeakage: leakedPaths,
    installedPandamStyleRealpaths: Object.fromEntries(
      roots.map((name) => [name, resolveInstalledPackage(consumerDir, name)]),
    ),
  };
}

function makeInvalidCliCases(consumerDir) {
  fs.writeFileSync(
    path.join(consumerDir, 'missing-definition.config.mjs'),
    `export default { definition: './absent-design-system.mjs', roots: ['./src'], outDir: './missing-output', designSystemFile: 'design.js' };
`,
  );
  fs.writeFileSync(
    path.join(consumerDir, 'invalid.config.mjs'),
    `export default null;
`,
  );
  fs.writeFileSync(
    path.join(consumerDir, 'src/invalid-source.js'),
    `import { create, token } from '../generated/design.js';
export const broken = create({ root: { padding: token('spacing.absent') } });
`,
  );
}

/**
 * The arguments of one operation of the installed `pandamstyle-agent` on a
 * project without a host. The standalone owner needs Linux.
 */
const agentArgs = (
  operation,
  consumerDir,
  config = 'pandamstyle.config.mjs',
) => [
  path.join(
    consumerDir,
    'node_modules/@pandamstyle/agent/bin/pandamstyle-agent.js',
  ),
  operation,
  '--owner',
  'standalone',
  '--rev',
  'session',
  '--session-input',
  JSON.stringify({ config, mode: 'standalone' }),
  ...(operation === 'publish' ? ['--grant', 'publish'] : []),
];

/**
 * Runs one operation through the installed command, or on the given Node, and
 * requires its status. Every answer is one line of JSON and nothing else.
 */
function agentCall(consumerDir, operation, status, { config, node } = {}) {
  const [script, ...args] = agentArgs(operation, consumerDir, config);
  const [command, prefix] = node
    ? [node, [script]]
    : [path.join(consumerDir, 'node_modules/.bin/pandamstyle-agent'), []];
  const result = invoke(command, [...prefix, ...args], { cwd: consumerDir });
  assert.equal(
    result.status,
    status,
    `installed pandamstyle-agent ${operation} failed:\n${result.stderr || result.stdout}`,
  );
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^[^\n]+\n$/);
  return JSON.parse(result.stdout);
}

function runCliMatrix(consumerDir, minimumNodePath) {
  const outDir = path.join(consumerDir, 'generated');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'stale-from-previous-build.txt'), 'stale');
  const canonicalNames = [
    'design.js',
    'design.d.ts',
    'manifest.json',
    'styles.css',
    'artifacts.json',
  ];
  const publish = (options) => {
    const envelope = agentCall(consumerDir, 'publish', 0, options);
    assert.equal(envelope.outcome, 'success');
    for (const name of canonicalNames)
      assert(fs.existsSync(path.join(outDir, name)), `publish omitted ${name}`);
    return {
      receipt: envelope.result,
      digests: Object.fromEntries(
        canonicalNames.map((name) => [
          name,
          sha256(fs.readFileSync(path.join(outDir, name))),
        ]),
      ),
    };
  };
  const first = publish();
  assert(
    !fs.existsSync(path.join(outDir, 'stale-from-previous-build.txt')),
    'publish did not clean stale output',
  );
  const second = publish();
  assert.deepEqual(
    second.digests,
    first.digests,
    'repeated publish changed canonical output bytes',
  );
  assert.equal(second.receipt.artifactDigest, first.receipt.artifactDigest);

  // What a refusal must leave as it was: the whole consumer, except packages.
  const written = () => [
    ...fileInventory(outDir),
    sha256(
      fs.readFileSync(path.join(consumerDir, '.generated.pms-state.json')),
    ),
    ...fs.readdirSync(consumerDir),
  ];
  makeInvalidCliCases(consumerDir);
  const before = written();
  const refuse = (operation, status, reason, config, node) => {
    const envelope = agentCall(consumerDir, operation, status, {
      config,
      node,
    });
    assert.notEqual(envelope.outcome, 'success');
    assert.equal(envelope.failure?.reason, reason);
    assert.deepEqual(written(), before, `a refused ${operation} wrote a file`);
    return envelope;
  };
  // The same refusals on the current Node and on the lowest supported one.
  const refusals = (node) => {
    const invalid = refuse('check', 21, 'validation-errors', undefined, node)
      .result.document;
    assert.equal(invalid.ok, false);
    assert.deepEqual(
      invalid.diagnostics.map(({ code, source }) => [code, source.file]),
      [['PMS_UNKNOWN_TOKEN', 'src/invalid-source.js']],
    );
    refuse('publish', 21, 'revision-invalid', undefined, node);
    for (const operation of ['check', 'publish']) {
      const missing = (config, pointer) => {
        const envelope = refuse(
          operation,
          20,
          'config-not-found',
          config,
          node,
        );
        assert(
          JSON.stringify(envelope).includes(pointer),
          `the refusal does not name ${pointer}`,
        );
      };
      missing('missing.config.mjs', 'config');
      missing('missing-definition.config.mjs', 'definition');
      refuse(operation, 21, 'config-not-object', 'invalid.config.mjs', node);
    }
    return invalid;
  };
  const invalid = refusals();
  refusals(minimumNodePath);

  fs.rmSync(path.join(consumerDir, 'src/invalid-source.js'), { force: true });
  assert.deepEqual(
    publish().digests,
    first.digests,
    'publish output differs after invalid source removal',
  );
  // The lowest Node writes the same bytes, from nothing.
  fs.rmSync(outDir, { recursive: true });
  fs.rmSync(path.join(consumerDir, '.generated.pms-state.json'));
  assert.deepEqual(
    publish({ node: minimumNodePath }).digests,
    first.digests,
    'publish on the minimum Node 22 writes other bytes',
  );
  const checked = agentCall(consumerDir, 'check', 0, {
    node: minimumNodePath,
  });
  assert.equal(checked.operation, 'check');
  assert.equal(checked.outcome, 'success');
  assert.deepEqual(
    checked.result.document.revision,
    checked.identities.revision,
  );
  return {
    binary: 'node_modules/.bin/pandamstyle-agent',
    successfulBuild: 'passed',
    repeatedBuildContentIdentical: true,
    invalidSourceExitCode: 21,
    invalidSourceDiagnosticCodes: [
      ...new Set(invalid.diagnostics.map((item) => item.code)),
    ].sort(),
    structuredDiagnostics: 'passed',
    missingConfigExitCode: 20,
    missingDefinitionExitCode: 20,
    invalidConfigExitCode: 21,
    refusalsWriteNothing: 'passed',
    cleanOutputAndRecovery: 'passed',
    minimumNodeAgentCli: 'passed',
    canonicalFiles: canonicalNames,
    canonicalDigests: first.digests,
  };
}

function runTypeChecks(consumerDir) {
  createTypeFixtures(consumerDir);
  const started = performance.now();
  const result = requireSuccess(
    process.execPath,
    [
      path.join(consumerDir, 'node_modules/typescript/bin/tsc'),
      '--project',
      path.join(consumerDir, 'tsconfig.json'),
    ],
    { cwd: consumerDir },
  );
  fs.writeFileSync(
    path.join(consumerDir, 'checkpoint-next-types.ts'),
    `import { withPandamStyle } from '@pandamstyle/next';
import type { PandamStyleNextOptions } from '@pandamstyle/next';
const webpack: PandamStyleNextOptions = { backend: 'webpack', publicationMode: 'strict', definition: { systemId: 'types' }, roots: ['src'] };
const turbopack: PandamStyleNextOptions = { backend: 'turbopack', publicationMode: 'semantic-dev', definition: { systemId: 'types' }, roots: ['src'], acceptedSnapshotRetention: { maxSnapshots: 2 } };
withPandamStyle(webpack)({});
withPandamStyle(turbopack)({});
// @ts-expect-error semantic-dev cannot select webpack
withPandamStyle({ ...webpack, publicationMode: 'semantic-dev' });
// @ts-expect-error explicit Turbopack publicationMode is required
withPandamStyle({ backend: 'turbopack', definition: { systemId: 'types' }, roots: ['src'] });
`,
  );
  writeJson(path.join(consumerDir, 'tsconfig-next-checkpoint.json'), {
    compilerOptions: {
      strict: true,
      noEmit: true,
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      target: 'ES2022',
      skipLibCheck: true,
    },
    files: ['checkpoint-next-types.ts'],
  });
  requireSuccess(
    process.execPath,
    [
      path.join(consumerDir, 'node_modules/typescript/bin/tsc'),
      '--project',
      path.join(consumerDir, 'tsconfig-next-checkpoint.json'),
    ],
    { cwd: consumerDir },
  );
  return {
    compiler: `typescript@${TOOL_VERSIONS.typescript}`,
    strictNoEmit: true,
    positiveCoreAndSdk: 'passed',
    positiveGeneratedDesignSystem: 'passed',
    negativeCases: 15,
    negativeCaseNames: [
      'private-token',
      'unknown-token',
      'invalid-recipe-axis-value',
      'invalid-recipe-size-value',
      'unknown-condition',
      'unknown-theme',
      'invalid-composition-object',
      'wrong-abi-version',
      'unverified-props-input',
      'vite-missing-roots',
      'vite-owned-root-dir',
      'rsbuild-missing-roots',
      'rsbuild-owned-root-dir',
      'vite-unavailable-snapshot-retention',
      'rsbuild-unavailable-snapshot-retention',
    ],
    viteOptions: 'passed',
    rsbuildOptions: 'passed',
    nextOptions: 'passed',
    nextPublicationModeNegativeCases: 2,
    nextUpstreamDeclarationCheck:
      'skipLibCheck matches qualified Phase 10 limitation; consumer code is strict no-emit',
    phase8SdkTypes: 'passed',
    negativeCasesRejected: true,
    elapsedMs: Number((performance.now() - started).toFixed(3)),
    commandDurationMs: result.durationMs,
    declarationBytes: fs.statSync(
      path.join(consumerDir, 'generated/design.d.ts'),
    ).size,
  };
}

function runTreeShaking(consumerDir) {
  const started = performance.now();
  const sourceResult = requireSuccess(
    process.execPath,
    [path.join(consumerDir, 'bundle-sources.mjs')],
    { cwd: consumerDir },
  );
  const sourceCases = JSON.parse(sourceResult.stdout);
  const caseNames = [
    'props-only',
    'one-recipe',
    'one-theme',
    'multiple-recipes',
    'unused-core',
    ...['dynamic-axis', 'dynamic-namespace'].filter(
      (name) => sourceCases[name]?.supported,
    ),
  ];
  writeJson(path.join(consumerDir, 'bundle-case-names.json'), caseNames);
  const result = requireSuccess(
    process.execPath,
    [path.join(consumerDir, 'bundle.mjs')],
    { cwd: consumerDir },
  );
  const reports = JSON.parse(result.stdout);
  const outputDir = path.join(consumerDir, 'bundle-output');
  const code = Object.fromEntries(
    Object.keys(reports).map((name) => [
      name,
      fs.readFileSync(path.join(outputDir, `${name}.mjs`), 'utf8'),
    ]),
  );
  assert(
    !code['one-recipe'].includes('notice'),
    'unused recipe vocabulary remained in one-recipe bundle',
  );
  assert(
    !code['one-theme'].includes('dark'),
    'unused theme vocabulary remained in one-theme bundle',
  );
  assert(
    reports['multiple-recipes'].bytes > reports['one-recipe'].bytes,
    'multiple-recipe bundle did not retain additional compiled recipe output',
  );
  if (sourceCases['dynamic-axis']?.supported) {
    assert(
      code['dynamic-axis'].includes('notice'),
      'dynamic-axis bundle did not retain the bounded recipe selector data',
    );
    assert(
      reports['dynamic-axis'].bytes >= reports['one-recipe'].bytes,
      'dynamic-axis bundle omitted its selected recipe',
    );
  }
  if (sourceCases['dynamic-namespace']?.supported) {
    assert(
      reports['dynamic-namespace'].bytes >= reports['multiple-recipes'].bytes,
      'dynamic namespace bundle did not retain the reachable recipe set',
    );
  }
  assert(
    reports['unused-core'].bytes <= 16,
    'unused core export was not removed by tree shaking',
  );
  return {
    bundler: `rollup@${TOOL_VERSIONS.rollup}`,
    elapsedMs: Number((performance.now() - started).toFixed(3)),
    compiledApplicationSources: sourceCases,
    cases: Object.fromEntries(
      Object.entries(reports).map(([name, item]) => [
        name,
        {
          bytes: item.bytes,
          gzipBytes: item.gzipBytes,
          moduleCount: item.modules.length,
        },
      ]),
    ),
    dynamicSelectionVocabulary: sourceCases['dynamic-axis']?.supported
      ? {
          selectedRecipe: 'button',
          unrelatedRecipeDataRetained:
            code['dynamic-axis'].includes('__pmsRecipe_notice'),
          unrelatedRecipeIds: code['dynamic-axis'].includes(
            '__pmsRecipe_notice',
          )
            ? ['notice']
            : [],
          unrelatedThemeDataRetained: code['dynamic-axis'].includes('dark'),
          reason:
            'runtime dynamic axis selection keeps the generated recipes aggregate reachable; Rollup retains its finite object members',
        }
      : { supported: false },
    assertions: {
      propsOnly: 'passed',
      oneRecipeDropsNoticeRecipe: 'passed',
      oneThemeDropsDarkTheme: 'passed',
      multipleRecipesRetainAdditionalCompiledOutput: 'passed',
      dynamicAxisRetainsBoundedSelectorData: sourceCases['dynamic-axis']
        ?.supported
        ? 'passed'
        : 'not-supported-by-compiler',
      dynamicNamespaceAccess: sourceCases['dynamic-namespace']?.supported
        ? 'compiled-and-bundled'
        : 'not-supported-by-compiler',
      unusedCoreExportRemoved: 'passed',
    },
    caseModules: Object.fromEntries(
      Object.entries(reports).map(([name, item]) => [
        name,
        item.modules.map((file) =>
          path.relative(consumerDir, file).split(path.sep).join('/'),
        ),
      ]),
    ),
  };
}

async function runSdkChecks(consumerDir, commandLog) {
  makeSdkConsumer(consumerDir);
  const start = performance.now();
  const result = requireSuccess(
    process.execPath,
    [path.join(consumerDir, 'sdk-consumer.mjs')],
    { cwd: consumerDir },
  );
  commandLog.push({
    name: 'external-sdk',
    command: 'node sdk-consumer.mjs',
    exitCode: 0,
    durationMs: result.durationMs,
  });
  const runtime = JSON.parse(result.stdout.trim().split('\n').at(-1));

  const counterfeit = invoke(
    process.execPath,
    [path.join(consumerDir, 'counterfeit/counterfeit-consumer.mjs')],
    { cwd: consumerDir },
  );
  assert.equal(
    counterfeit.status,
    0,
    `generated-artifact mismatch check failed:\n${counterfeit.stderr || counterfeit.stdout}`,
  );
  const mismatchReport = JSON.parse(
    counterfeit.stdout.trim().split('\n').at(-1),
  );
  return {
    ...runtime,
    elapsedMs: Number((performance.now() - start).toFixed(3)),
    generatedArtifactMismatch: mismatchReport,
  };
}

const MIGRATION_EXAMPLES =
  'packages/compiler/__tests__/pandamstyle/fixtures/version-changes';

/** The rows of docs/reference/version-changes.md, with the installed compiler. */
function runMigrationExamples(consumerDir, commandLog) {
  const examples = path.join(
    consumerDir,
    'migration',
    MIGRATION_EXAMPLES,
    'examples.json',
  );
  const { stdout, durationMs } = requireSuccess(
    process.execPath,
    [
      path.join(REPO, 'tools/policy/migration-examples.mjs'),
      '--examples',
      examples,
      '--candidate',
      consumerDir,
    ],
    { cwd: consumerDir },
  );
  const report = JSON.parse(stdout);
  assert.equal(report.candidate, 'installed archive');
  assert.equal(report.failed, 0);
  // Each row, and the component that was migrated in Alpha 1.
  assert.equal(report.examples, readJson(examples).examples.length + 1);
  for (const { id, checks } of report.results)
    assert(
      checks.some(({ step, ok }) => step.startsWith('now') && ok === true),
      `the installed compiler did not run ${id}`,
    );
  commandLog.push({
    name: 'external-migration-examples',
    command: 'node migration-examples.mjs --candidate <consumer>',
    exitCode: 0,
    durationMs,
  });
  return { examples: report.examples, passed: report.passed };
}

function nodeRuntimeMatrix(consumerDir, minimumNodePath, commandLog) {
  makeRuntimeSmoke(consumerDir);
  const runtimes = [
    { label: 'repository-node', binary: process.execPath },
    { label: 'minimum-node', binary: minimumNodePath },
    {
      label: 'node24',
      binary: path.join(consumerDir, 'node_modules/node24/bin/node'),
    },
  ];
  const matrix = [];
  for (const runtime of runtimes) {
    const version = requireSuccess(runtime.binary, ['--version'], {
      cwd: consumerDir,
    }).stdout.trim();
    const start = performance.now();
    const smoke = requireSuccess(
      runtime.binary,
      [path.join(consumerDir, 'runtime-smoke.mjs')],
      { cwd: consumerDir },
    );
    const cliStart = performance.now();
    const { result: receipt } = agentCall(consumerDir, 'publish', 0, {
      node: runtime.binary,
    });
    const mcp = requireSuccess(runtime.binary, mcpCallArgs(consumerDir), {
      cwd: consumerDir,
    });
    matrix.push({
      label: runtime.label,
      node: version,
      esmImportsRuntimeConfigHost: 'passed',
      agentExports: JSON.parse(smoke.stdout.trim().split('\n').at(-1)).exports
        .agent,
      externalRealpaths: 'passed',
      coreRuntimeAndAbiErrors: 'passed',
      canonicalArtifactIdentity: 'passed',
      esmSmokeElapsedMs: Number((performance.now() - start).toFixed(3)),
      cliBuild: 'passed',
      cliBuildElapsedMs: Number((performance.now() - cliStart).toFixed(3)),
      smoke: JSON.parse(smoke.stdout.trim().split('\n').at(-1)),
      cliReceipt: receipt,
      mcpToolCall: JSON.parse(mcp.stdout),
    });
    commandLog.push({
      name: `external-runtime-${runtime.label}`,
      command: `${version} runtime-smoke + pandamstyle-agent publish`,
      exitCode: 0,
      durationMs:
        matrix[matrix.length - 1].esmSmokeElapsedMs +
        matrix[matrix.length - 1].cliBuildElapsedMs,
    });
  }
  return matrix;
}

function runExperimentalNodeChecks(consumerDir, commandLog) {
  const report = {
    required: false,
    support: 'experimental',
    node: 'v26.10.0',
    checks: [],
  };
  try {
    const toolingRoot = path.join(consumerDir, '.experimental-node26');
    fs.mkdirSync(toolingRoot);
    writeJson(path.join(toolingRoot, 'package.json'), { private: true });
    const installed = requireSuccess(
      'npm',
      [
        'install',
        '--save-dev',
        '--save-exact',
        '--no-audit',
        '--no-fund',
        'node26@npm:node@26.10.0',
      ],
      { cwd: toolingRoot },
    );
    commandLog.push({
      name: 'external-install-experimental-node26',
      exitCode: 0,
      durationMs: installed.durationMs,
    });
    const binary = path.join(toolingRoot, 'node_modules/node26/bin/node');
    assert.equal(
      requireSuccess(binary, ['--version']).stdout.trim(),
      report.node,
    );
    report.install = 'passed';
    for (const [name, args] of [
      ['core-compiler-runtime', ['runtime-smoke.mjs']],
      ['agent-cli-publish', agentArgs('publish', consumerDir)],
      ['mcp-tool-call', mcpCallArgs(consumerDir)],
      ['vite-dev-production', ['vite-package-smoke.mjs']],
      ['rsbuild-dev-production', ['rsbuild-package-consumer.mjs']],
    ]) {
      try {
        const result = requireSuccess(binary, args, { cwd: consumerDir });
        report.checks.push({
          name,
          pass: true,
          durationMs: result.durationMs,
          output: result.stdout,
        });
      } catch (error) {
        report.checks.push({ name, pass: false, error: error.message });
      }
    }
  } catch (error) {
    report.install = 'failed';
    report.error = error.message;
  }
  report.pass =
    report.install === 'passed' &&
    report.checks.length === 5 &&
    report.checks.every((check) => check.pass);
  return report;
}

function licenseAndProvenanceReport(packages) {
  const rootLicense = fs.readFileSync(path.join(REPO, 'LICENSE'));
  const compilerAttributions = fs.readFileSync(
    path.join(REPO, 'ATTRIBUTIONS.md'),
  );
  const pandaLicense = fs.readFileSync(
    path.join(REPO, 'LICENSES/PANDA-MIT-LICENSE.md'),
  );
  for (const name of Object.keys(EXPECTED)) {
    const packageDir = packages[name].first.packageDir;
    assert.deepEqual(
      fs.readFileSync(path.join(packageDir, 'LICENSE')),
      rootLicense,
      `${name} LICENSE differs from repository notice`,
    );
  }
  const compilerDir = packages['@pandamstyle/compiler'].first.packageDir;
  assert.deepEqual(
    fs.readFileSync(path.join(compilerDir, 'ATTRIBUTIONS.md')),
    compilerAttributions,
  );
  assert.deepEqual(
    fs.readFileSync(path.join(compilerDir, 'LICENSES/PANDA-MIT-LICENSE.md')),
    pandaLicense,
  );
  assert.deepEqual(
    fs.readFileSync(
      path.join(
        compilerDir,
        'docs/architecture/phase-4-derived-source-provenance.md',
      ),
    ),
    fs.readFileSync(
      path.join(REPO, 'docs/architecture/phase-4-derived-source-provenance.md'),
    ),
  );
  assert.deepEqual(
    fs.readFileSync(
      path.join(
        compilerDir,
        'docs/architecture/phase-4-engine-absorption-map.md',
      ),
    ),
    fs.readFileSync(
      path.join(REPO, 'docs/architecture/phase-4-engine-absorption-map.md'),
    ),
  );
  const coreAttributions = fs
    .readFileSync(
      path.join(
        packages['@pandamstyle/core'].first.packageDir,
        'ATTRIBUTIONS.md',
      ),
      'utf8',
    )
    .replace(/\s+/g, ' ');
  assert(coreAttributions.includes('no third-party runtime dependency'));
  assert(coreAttributions.includes('no StyleX or Panda implementation'));
  const viteDir = packages['@pandamstyle/vite'].first.packageDir;
  assert.deepEqual(
    fs.readFileSync(path.join(viteDir, 'ATTRIBUTIONS.md')),
    fs.readFileSync(path.join(REPO, 'packages/vite/ATTRIBUTIONS.md')),
  );
  assert.deepEqual(
    fs.readFileSync(
      path.join(
        packages['@pandamstyle/next'].first.packageDir,
        'ATTRIBUTIONS.md',
      ),
    ),
    fs.readFileSync(path.join(REPO, 'packages/next/ATTRIBUTIONS.md')),
  );
  assert.deepEqual(
    fs.readFileSync(
      path.join(
        packages['@pandamstyle/rsbuild'].first.packageDir,
        'ATTRIBUTIONS.md',
      ),
    ),
    fs.readFileSync(path.join(REPO, 'packages/rsbuild/ATTRIBUTIONS.md')),
  );
  return {
    pass: true,
    core: {
      license: 'LICENSE is byte-identical to repository LICENSE',
      attribution: 'package-specific runtime provenance present',
      donorImplementation: 'none shipped',
    },
    compiler: {
      license: 'LICENSE is byte-identical to repository LICENSE',
      attributions: 'repository ATTRIBUTIONS.md byte-identical',
      pandaLicense: 'LICENSES/PANDA-MIT-LICENSE.md byte-identical',
      derivedSourceMapping: [
        'docs/architecture/phase-4-derived-source-provenance.md',
        'docs/architecture/phase-4-engine-absorption-map.md',
      ],
    },
    donorSourceTreesShipped: false,
    vite: {
      license: 'LICENSE is byte-identical to repository LICENSE',
      attribution: 'package-specific host provenance byte-identical',
      donorImplementation: 'none shipped',
    },
    rsbuild: {
      license: 'LICENSE is byte-identical to repository LICENSE',
      attribution: 'package-specific host provenance byte-identical',
      donorImplementation: 'none shipped',
    },
    next: {
      license: 'LICENSE is byte-identical to repository LICENSE',
      attribution: 'package-specific host provenance byte-identical',
      donorImplementation: 'none shipped',
    },
  };
}

function runVitePackageChecks(
  consumerDir,
  packages,
  commandLog,
  packedSurface = false,
) {
  const source = fs.readFileSync(
    path.join(packages['@pandamstyle/vite'].first.packageDir, 'src/index.js'),
    'utf8',
  );
  const imports = importsOf(source);
  const compilerImports = imports.filter((item) =>
    item.startsWith('@pandamstyle/compiler'),
  );
  const publicCompilerImports = [
    '@pandamstyle/compiler',
    '@pandamstyle/compiler/agent',
    '@pandamstyle/compiler/host',
  ];
  const privateCompilerImports = compilerImports.filter(
    (item) => !publicCompilerImports.includes(item),
  );
  assert.deepEqual(privateCompilerImports, []);
  assert.deepEqual([...new Set(compilerImports)].sort(), publicCompilerImports);
  const upstream = readJson(
    path.join(consumerDir, 'node_modules/vite/package.json'),
  );
  assert.equal(upstream.version, '8.3.1');
  assert.equal(upstream.engines.node, '^20.19.0 || >=22.12.0');
  const fixtureRoot = path.join(consumerDir, 'vite-app');
  fs.mkdirSync(path.join(fixtureRoot, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(fixtureRoot, 'index.html'),
    '<div id="app"></div><script type="module" src="/src/app.js"></script>',
  );
  fs.writeFileSync(
    path.join(fixtureRoot, 'src/app.js'),
    "import { create, token, props } from '../generated/design.js';\nconst styles = create({ root: { padding: token('spacing.md') } });\ndocument.querySelector('#app').className = props(styles.root).className;\n",
  );
  const script = path.join(consumerDir, 'vite-package-smoke.mjs');
  fs.writeFileSync(
    script,
    String.raw`import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as agent from '@pandamstyle/compiler/agent';
import * as adapter from '@pandamstyle/vite';
import definition from './design-system.mjs';
assert.deepEqual(Object.keys(adapter).sort(), ['default', 'pandamstyle']);
assert.equal(adapter.default, adapter.pandamstyle);
assert.deepEqual(Object.keys(agent), ['createApplicationCheckCollector', 'declareApplicationChecks', 'restoreInterruptedSource', 'startOwnerBridge']);
assert.equal(typeof agent.startOwnerBridge, 'function');
for (const specifier of ['@pandamstyle/compiler/lib/agent.mjs', '@pandamstyle/compiler/agent/internal']) {
  await assert.rejects(import(specifier), error => error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED');
}
const root = path.join(process.cwd(), 'vite-app');
const options = { definition, roots: ['./src'], outDir: './generated', designSystemFile: 'design.js' };
const plugin = adapter.pandamstyle(options);
assert.equal(typeof plugin, 'object');
await assert.rejects(import('@pandamstyle/vite/src/index.js'), error => error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED');
const require = createRequire(import.meta.url);
const realpath = fs.realpathSync(path.dirname(require.resolve('@pandamstyle/vite/package.json')));
let client;
{
  const { createServer, build } = await import('vite');
  const config = { root, configFile: false, logLevel: 'silent', plugins: [plugin], server: { port: 0, host: '127.0.0.1' }, build: { outDir: './dist' } };
  const server = await createServer(config);
  try {
    await server.listen();
    const transformed = await server.transformRequest('/src/app.js');
    assert(transformed?.code.includes('__pmsProps'));
    const address = server.httpServer.address();
    const response = await fetch('http://127.0.0.1:' + address.port, { headers: { Connection: 'close' } });
    assert.equal(response.status, 200);
    await response.text();
    await server.waitForRequestsIdle();
    if (process.argv.includes('--packed-surface')) {
      const id = plugin.resolveId('virtual:pandamstyle/client');
      assert(id, 'Vite client did not resolve');
      const source = await plugin.load(id);
      assert(typeof source === 'string' && source.length > 0, 'Vite client source is missing');
      client = { source };
    }
  } finally { await server.close(); }
  await build({ ...config, plugins: [adapter.pandamstyle(options)] });
  for (const file of ['design.js', 'design.d.ts', 'manifest.json', 'styles.css', 'artifacts.json']) assert(fs.existsSync(path.join(root, 'generated', file)));
  console.log(JSON.stringify({ node: process.version, import: 'passed', agentImport: 'passed', privateCompilerSubpaths: 'rejected', construction: 'passed', realpath, privateSubpath: 'rejected', integrationSupported: true, dev: 'passed', transform: 'passed', production: 'passed', canonicalSet: 'passed', client }));
}
`,
  );
  const runtimes = packedSurface
    ? [{ binary: process.execPath, expected: process.version }]
    : [
        {
          binary: path.join(consumerDir, 'node_modules/node/bin/node'),
          expected: 'v22.12.0',
        },
        {
          binary: path.join(consumerDir, 'node_modules/node24/bin/node'),
          expected: 'v24.21.0',
        },
        { binary: process.execPath, expected: 'v22.22.0' },
      ];
  const matrix = runtimes.map((runtime) => {
    assert.equal(
      requireSuccess(runtime.binary, ['--version']).stdout.trim(),
      runtime.expected,
    );
    const result = requireSuccess(
      runtime.binary,
      packedSurface ? [script, '--packed-surface'] : [script],
      { cwd: consumerDir },
    );
    commandLog.push({
      name: `external-vite-${runtime.expected}`,
      exitCode: 0,
      durationMs: result.durationMs,
    });
    return {
      ...JSON.parse(result.stdout.trim().split('\n').at(-1)),
      durationMs: result.durationMs,
    };
  });
  return {
    pass: true,
    peer: upstream.version,
    engines: upstream.engines,
    imports,
    privateCompilerImportCount: privateCompilerImports.length,
    matrix,
  };
}

function runRsbuildPackageChecks(consumerDir, packages, commandLog) {
  const source = fs.readFileSync(
    path.join(
      packages['@pandamstyle/rsbuild'].first.packageDir,
      'src/index.js',
    ),
    'utf8',
  );
  const imports = importsOf(source);
  const compilerImports = imports.filter((item) =>
    item.startsWith('@pandamstyle/compiler'),
  );
  assert.deepEqual([...new Set(compilerImports)].sort(), [
    '@pandamstyle/compiler',
    '@pandamstyle/compiler/agent',
    '@pandamstyle/compiler/host',
  ]);
  assert(!/__internal|@rspack\/core\/|@rsbuild\/core\//.test(source));
  const upstream = readJson(
    path.join(consumerDir, 'node_modules/@rsbuild/core/package.json'),
  );
  assert.equal(upstream.version, '2.2.11');
  const script = path.join(consumerDir, 'rsbuild-package-consumer.mjs');
  fs.copyFileSync(
    path.join(REPO, 'tools/pms/rsbuild-package-consumer.mjs'),
    script,
  );
  const runtimes = [
    [path.join(consumerDir, 'node_modules/node/bin/node'), 'v22.12.0'],
    [path.join(consumerDir, 'node_modules/node24/bin/node'), 'v24.21.0'],
    [process.execPath, 'v22.22.0'],
  ];
  const matrix = runtimes.map(([binary, expected]) => {
    assert.equal(requireSuccess(binary, ['--version']).stdout.trim(), expected);
    const result = requireSuccess(binary, [script], { cwd: consumerDir });
    commandLog.push({
      name: `external-rsbuild-${expected}`,
      exitCode: 0,
      durationMs: result.durationMs,
    });
    return {
      ...JSON.parse(result.stdout.trim().split('\n').at(-1)),
      durationMs: result.durationMs,
    };
  });
  return {
    pass: true,
    peer: upstream.version,
    engines: upstream.engines,
    rspack: upstream.dependencies['@rspack/core'],
    imports,
    privateCompilerImportCount: 0,
    privateHostImportCount: 0,
    matrix,
  };
}

function writeQualificationReports(output, report) {
  const external = report.externalConsumer;
  const checkpointConsumer = path.resolve(
    external.realpaths['@pandamstyle/core'],
    '../../..',
  );
  for (const file of [
    'checkpoint-host-compatibility.mjs',
    'checkpoint-rsbuild-observed-events.json',
    'checkpoint-next-host.log',
  ]) {
    fs.copyFileSync(
      path.join(checkpointConsumer, file),
      path.join(output, file),
    );
  }
  writeJson(
    path.join(output, 'external-install-report.json'),
    external.install,
  );
  writeJson(path.join(output, 'realpath-workspace-leakage.json'), {
    realpaths: external.realpaths,
    workspaceLeakage: external.workspaceLeakage,
    packageLockFileReferences: external.packageLockFileReferences,
  });
  writeJson(
    path.join(output, 'dependency-closure.json'),
    external.installedDependencyGraph,
  );
  writeJson(path.join(output, 'runtime-import-report.json'), {
    compilerRuntimeImports: external.compilerRuntimeImports,
    browserRuntimeImports: external.browserSafety,
  });
  writeJson(path.join(output, 'cli-report.json'), external.cli);
  writeJson(path.join(output, 'compiler-sdk-report.json'), external.sdk);
  writeJson(path.join(output, 'host-report.json'), {
    import: '@pandamstyle/compiler/host',
    operations: external.sdk.hostReadCommit,
    source: 'external compiler SDK session exercised through createHostBridge',
  });
  writeJson(path.join(output, 'typescript-report.json'), external.typeScript);
  writeJson(
    path.join(output, 'checkpoint-host-compatibility.json'),
    external.checkpoint,
  );
  for (const [file, value] of Object.entries({
    'compiler-sdk-compatibility.json':
      external.checkpoint.compilerSdkCompatibility,
    'snapshot-rsbuild-regression.json':
      external.checkpoint.snapshotRsbuildRegression,
    'cross-host-isolation.json': external.checkpoint.crossHostIsolation,
    'output-lease-conflict.json': external.checkpoint.outputLeaseConflict,
    'semantic-dev-scope.json': external.checkpoint.semanticDevScope,
  }))
    writeJson(path.join(output, file), value);
  writeJson(path.join(output, 'vite-package-report.json'), {
    ...external.vite,
    types: external.typeScript.viteOptions,
  });
  writeJson(path.join(output, 'rsbuild-package-report.json'), {
    ...external.rsbuild,
    types: external.typeScript.rsbuildOptions,
  });
  writeJson(path.join(output, 'generated-design-system-types.json'), {
    canonicalArtifacts: external.cli.canonicalFiles,
    declarationBytes: external.typeScript.declarationBytes,
    declarationTypecheck: external.typeScript.positiveGeneratedDesignSystem,
    negativeCases: external.typeScript.negativeCases,
    negativeCaseNames: external.typeScript.negativeCaseNames,
    negativeCasesRejected: external.typeScript.negativeCasesRejected,
  });
  writeJson(
    path.join(output, 'tree-shaking-report.json'),
    external.treeShaking,
  );
  writeJson(
    path.join(output, 'browser-runtime-scan.json'),
    external.browserSafety,
  );
  writeJson(path.join(output, 'node-compatibility-matrix.json'), {
    compilerCore: external.runtimeMatrix,
    vite: external.vite.matrix,
    rsbuild: external.rsbuild.matrix,
    compilerEngines: '^22.12.0 || ^24.0.0 || ^26.0.0',
    viteEngines: external.vite.engines,
    experimentalCompatibility: external.experimentalCompatibility,
  });
  writeJson(
    path.join(output, 'license-provenance-report.json'),
    report.licensesAndProvenance,
  );
  writeJson(path.join(output, 'package-footprint-and-performance.json'), {
    packages: Object.fromEntries(
      Object.entries(report.packages).map(([name, item]) => [
        name,
        {
          packedBytes: item.npmPack.first.size,
          unpackedBytes: item.npmPack.first.unpackedSize,
          fileCount: item.npmPack.first.unpackedFileCount,
          contentInventoryDigest: item.npmPack.first.contentInventoryDigest,
        },
      ]),
    ),
    productionDependencyCount: external.installedDependencyGraph.packageCount,
    installedProductionBytes:
      external.installedDependencyGraph.installedProductionBytes,
    browserBundles: external.treeShaking.cases,
    generatedDeclarationBytes: external.typeScript.declarationBytes,
    performance: external.performance,
  });
}

function runNextPackageChecks(consumerDir, packages, commandLog) {
  const directory = packages['@pandamstyle/next'].first.packageDir;
  const imports = listFiles(path.join(directory, 'src'))
    .filter((file) => CODE_FILE_RE.test(file))
    .flatMap((file) => importsOf(fs.readFileSync(file, 'utf8')));
  const privateCompilerImports = imports.filter(
    (specifier) =>
      specifier.startsWith('@pandamstyle/compiler/') &&
      specifier !== '@pandamstyle/compiler/host' &&
      specifier !== '@pandamstyle/compiler/agent',
  );
  assert.deepEqual(privateCompilerImports, []);
  assert(
    !imports.some(
      (specifier) =>
        specifier.startsWith('next/') && specifier !== 'next/package.json',
    ),
  );
  const smoke = path.join(consumerDir, 'next-package-smoke.mjs');
  fs.writeFileSync(
    smoke,
    `import assert from 'node:assert/strict';
import { withPandamStyle } from '@pandamstyle/next';
const options = { backend: 'webpack', roots: ['src'], definition: { systemId: 'smoke' } };
assert.equal(typeof withPandamStyle(options), 'function');
assert.throws(() => withPandamStyle({ ...options, backend: 'turbopack' }), error => error.code === 'PMS_UNSUPPORTED_FEATURE' && error.message.includes('TURBOPACK-DEV-SETTLEMENT'));
assert.throws(() => withPandamStyle({ ...options, backend: undefined }), error => error.code === 'PMS_UNSUPPORTED_FEATURE');
assert.throws(() => withPandamStyle({ ...options, publicationMode: 'semantic-dev' }), error => error.code === 'PMS_UNSUPPORTED_FEATURE');
const turbopack = { ...options, backend: 'turbopack', publicationMode: 'semantic-dev' };
assert.equal(typeof withPandamStyle({ ...turbopack, agent: { grants: ['consult'] } }), 'function');
assert.throws(() => withPandamStyle({ ...turbopack, agent: { grants: ['publish'] } }), error => error.code === 'PMS_UNSUPPORTED_FEATURE');
const config = await withPandamStyle(options)(async () => ({ images: { unoptimized: true }, reactCompiler: false }))('phase-production-server', {});
assert.equal(config.images.unoptimized, true);
assert.equal(config.reactCompiler, false);
assert.equal(typeof (await import('@pandamstyle/compiler/agent')).startOwnerBridge, 'function');
await assert.rejects(import('@pandamstyle/compiler/lib/agent.mjs'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
await import('@pandamstyle/next/loader');
await import('@pandamstyle/next/adapter');
assert.equal(typeof (await import('@pandamstyle/next/turbopack-loader')).default, 'function');
await assert.rejects(import('@pandamstyle/next/src/state.js'), error => error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED');
await assert.rejects(import('@pandamstyle/next/src/agent-options.js'), error => error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED');
`,
  );
  const result = requireSuccess(process.execPath, [smoke], {
    cwd: consumerDir,
  });
  commandLog.push({
    name: 'external-next-package',
    exitCode: 0,
    durationMs: result.durationMs,
  });
  return {
    pass: true,
    publicEntry: 'passed',
    exports: 'passed',
    configComposition: 'passed',
    unsupportedBackendRejection: 'passed',
    privateCompilerImportCount: 0,
    privateNextImportCount: 0,
    licenseAndAttribution: 'passed',
    imports,
    backendQualification:
      'separate required next-qualification step covers strict webpack, explicit Turbopack semantic-dev and strict Turbopack production',
  };
}

async function runExternalConsumer(
  consumerDir,
  minimumNodePath,
  packages,
  commandLog,
  closeGate,
) {
  externalFixtureFiles(consumerDir);
  const packageTarballs = Object.values(packages).map(
    (item) => item.first.archive,
  );
  const install = requireSuccess(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--save-exact',
      ...packageTarballs,
      'vite@8.3.1',
      'next@16.3.8',
      'react@19.3.0',
      'react-dom@19.3.0',
      '@rsbuild/core@2.2.11',
      '@rspack/core@2.2.8',
    ],
    { cwd: consumerDir },
  );
  commandLog.push({
    name: 'external-install-tarballs',
    command:
      'npm install <core.tgz> <compiler.tgz> <agent.tgz> <vite.tgz> <next.tgz> <rsbuild.tgz> vite@8.3.1 next@16.3.8 @rsbuild/core@2.2.11 @rspack/core@2.2.8 react@19.3.0 react-dom@19.3.0',
    exitCode: 0,
    durationMs: install.durationMs,
  });
  const tools = Object.entries(TOOL_VERSIONS).map(
    ([name, version]) => `${name}@${version}`,
  );
  const toolingInstall = requireSuccess(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--save-dev',
      '--save-exact',
      ...tools,
    ],
    { cwd: consumerDir },
  );
  commandLog.push({
    name: 'external-install-tooling',
    command: `npm install --save-dev ${tools.join(' ')}`,
    exitCode: 0,
    durationMs: toolingInstall.durationMs,
  });
  const minimumNodePathInstalled = path.join(
    consumerDir,
    'node_modules/node/bin/node',
  );
  assert(
    fs.existsSync(minimumNodePathInstalled),
    'Node 22 minimum boundary binary was not installed',
  );
  assert.equal(
    requireSuccess(minimumNodePathInstalled, ['--version'], {
      cwd: consumerDir,
    }).stdout.trim(),
    'v22.12.0',
  );
  const dependencyGraph = assertNoRepositoryLeak(consumerDir, REPO);
  const installedArchives = assertInstalledArchives(
    consumerDir,
    packages,
    dependencyGraph,
  );
  const removalGate = closeGate();

  const cli = runCliMatrix(consumerDir, minimumNodePathInstalled);
  const runtimeMatrix = nodeRuntimeMatrix(
    consumerDir,
    minimumNodePathInstalled,
    commandLog,
  );
  const sdk = await runSdkChecks(consumerDir, commandLog);
  const migration = runMigrationExamples(consumerDir, commandLog);
  const vite = runVitePackageChecks(consumerDir, packages, commandLog);
  const next = runNextPackageChecks(consumerDir, packages, commandLog);
  const rsbuild = runRsbuildPackageChecks(consumerDir, packages, commandLog);
  const typeScript = runTypeChecks(consumerDir);
  const checkpointScript = path.join(
    consumerDir,
    'checkpoint-host-compatibility.mjs',
  );
  fs.copyFileSync(
    path.join(REPO, 'tools/pms/checkpoint-host-compatibility.mjs'),
    checkpointScript,
  );
  const checkpointExecution = requireSuccess(
    process.execPath,
    [checkpointScript],
    { cwd: consumerDir },
  );
  const checkpoint = JSON.parse(
    checkpointExecution.stdout.trim().split('\n').at(-1),
  );
  assert.equal(checkpoint.pass, true);
  commandLog.push({
    name: 'external-cross-host-checkpoint',
    exitCode: 0,
    durationMs: checkpointExecution.durationMs,
  });
  const bundleSetup = makeBundleHarness(consumerDir);
  const treeShaking = runTreeShaking(consumerDir);
  const browserSafety = assertBrowserSafety(consumerDir, {
    '@pandamstyle/core': packages['@pandamstyle/core'].first.packageDir,
  });

  const experimentalCompatibility = runExperimentalNodeChecks(
    consumerDir,
    commandLog,
  );

  const productionPrune = requireSuccess(
    'npm',
    ['prune', '--omit=dev', '--no-audit', '--no-fund'],
    { cwd: consumerDir },
  );
  commandLog.push({
    name: 'external-prune-dev-dependencies',
    command: 'npm prune --omit=dev',
    exitCode: 0,
    durationMs: productionPrune.durationMs,
  });
  // The production tree must have no npm problem. The one accepted cleanup is
  // an optional orphan: an extraneous package whose lockfile entry, at its
  // exact location and with its exact name and version, npm marked optional
  // (optional-orphans.js). It is removed from this disposable consumer; any
  // other extraneous package stays a problem. A package reachable from the
  // installed production closure is never removed.
  const productionTree = qualifyProductionTree({
    consumerDir,
    reachable: new Set(dependencyGraph.packages.map((item) => item.realpath)),
    npmLs: (extra) =>
      JSON.parse(
        requireSuccess(
          'npm',
          ['ls', '--omit=dev', '--all', '--json', ...extra],
          {
            cwd: consumerDir,
          },
        ).stdout,
      ),
  });
  const optionalOrphanCleanup = productionTree.cleanup;
  if (optionalOrphanCleanup.length > 0)
    assertNoRepositoryLeak(consumerDir, REPO);
  const npmPackages = productionTree.packages;
  assert(!npmPackages.some((item) => DONOR_RE.test(item.name)));
  assert.deepEqual(productionTree.problems, []);

  const compilerPackage = packages['@pandamstyle/compiler'].first;
  const compiledImports = [
    ...new Set(
      // Code files only: lib also ships JSON data assets with no imports (the
      // CE-01.1 compat data and the CE-02.1 recognized property names).
      listFiles(path.join(compilerPackage.packageDir, 'lib'))
        .filter((file) => CODE_FILE_RE.test(file))
        .flatMap((file) => importsOf(fs.readFileSync(file, 'utf8'))),
    ),
  ].sort();
  const unresolvedExternalImports = compiledImports
    .map(barePackageName)
    .filter(Boolean)
    .filter(
      (name) =>
        !Object.hasOwn(compilerPackage.manifest.dependencies ?? {}, name),
    );
  assert.deepEqual(
    unresolvedExternalImports,
    [],
    `compiler bundle imports undeclared runtime dependencies: ${unresolvedExternalImports.join(', ')}`,
  );
  const browserBundles = fileInventory(bundleSetup.output);
  const packageRoot = JSON.parse(
    fs.readFileSync(path.join(consumerDir, 'package.json'), 'utf8'),
  );
  const packageLockText = fs.readFileSync(
    path.join(consumerDir, 'package-lock.json'),
    'utf8',
  );
  const repositoryPathStrings = [
    packageLockText,
    ...listFiles(path.join(consumerDir, 'node_modules/@pandamstyle')).map(
      (file) => fs.readFileSync(file, 'utf8'),
    ),
  ].filter((text) => text.includes(REPO)).length;
  assert.equal(
    repositoryPathStrings,
    0,
    'installed package or lockfile contains repository path leakage',
  );

  const timing = {
    coldCompilerImportMs: runtimeMatrix[0].esmSmokeElapsedMs,
    coldCliStartupMs: invoke(
      path.join(consumerDir, 'node_modules/.bin/pandamstyle-agent'),
      agentArgs('check', consumerDir, 'missing.config.mjs').slice(1),
      { cwd: consumerDir },
    ).durationMs,
    generatedTypecheckMs: typeScript.elapsedMs,
    npmInstallMs: install.durationMs + toolingInstall.durationMs,
  };
  return {
    packageManager: {
      name: 'npm',
      version: requireSuccess('npm', ['--version'], {
        cwd: consumerDir,
      }).stdout.trim(),
    },
    install: {
      command:
        'npm install <core.tgz> <compiler.tgz> <agent.tgz> <vite.tgz> <next.tgz> <rsbuild.tgz> vite@8.3.1 next@16.3.8 @rsbuild/core@2.2.11 @rspack/core@2.2.8 react@19.3.0 react-dom@19.3.0',
      status: 'passed',
      externalConsumer: consumerDir,
      packageJson: packageRoot,
      dependencyGraph: npmPackages,
      optionalOrphanCleanup,
      productionDependencyGraph: dependencyGraph,
    },
    realpaths: dependencyGraph.installedPandamStyleRealpaths,
    installedArchives,
    removalGate,
    cli,
    runtimeMatrix,
    experimentalCompatibility,
    sdk,
    migration,
    vite,
    next,
    rsbuild,
    checkpoint,
    typeScript,
    treeShaking,
    browserSafety,
    installedDependencyGraph: dependencyGraph,
    compilerRuntimeImports: {
      emittedImports: compiledImports,
      undeclaredImports: unresolvedExternalImports,
    },
    workspaceLeakage: {
      repositoryPathStrings,
      nodePathUsed: false,
      sourcesUnavailableDuringTests: true,
    },
    packageLockFileReferences:
      'local tarballs are in an external temporary directory; no package or lock reference points into the repository',
    performance: timing,
    bundleFiles: browserBundles,
  };
}

function buildCompiler(commandLog) {
  const result = requireSuccess(
    'yarn',
    ['workspace', '@pandamstyle/compiler', 'run', 'build'],
    { cwd: REPO },
  );
  commandLog.push({
    name: 'build-compiler',
    command: 'yarn workspace @pandamstyle/compiler run build',
    exitCode: 0,
    durationMs: result.durationMs,
  });
}

async function withPackageSourcesUnavailable(scratchRoot, callback) {
  const source = path.join(REPO, 'packages');
  assert(
    fs.existsSync(source),
    'repository packages directory is absent before isolation',
  );
  const localParkingRoot =
    fs.statSync(source).dev === fs.statSync(scratchRoot).dev
      ? null
      : fs.mkdtempSync(path.join(REPO, '.pms-package-source-parking-'));
  const parked = path.join(
    localParkingRoot ?? scratchRoot,
    'workspace-packages-unavailable',
  );
  let moved = false;
  try {
    fs.renameSync(source, parked);
    moved = true;
    return await callback(parked);
  } finally {
    if (moved && fs.existsSync(parked)) fs.renameSync(parked, source);
    if (localParkingRoot) fs.rmdirSync(localParkingRoot);
  }
}

async function qualifyPackedSurface(report, scratchRoot, consumerDir, output) {
  const inventoryPath = 'docs/architecture/ag-13.1-surface-inventory.v1.json';
  const inventoryBytes = fs.readFileSync(path.join(REPO, inventoryPath));
  report.inventory = { path: inventoryPath, sha256: sha256(inventoryBytes) };
  report.rows = inventoryRows(JSON.parse(inventoryBytes));

  buildCompiler(report.commandLog);
  const names = [
    '@pandamstyle/core',
    '@pandamstyle/compiler',
    '@pandamstyle/vite',
  ];
  const packages = {};
  for (const name of names) {
    const first = packOne(
      name,
      path.join(scratchRoot, 'tarballs', EXPECTED[name].slug),
      'first',
      report.commandLog,
    );
    packages[name] = { first };
    const evidence = {
      archiveSha256: sha256(fs.readFileSync(first.archive)),
      npmPack: first.packReport,
    };
    report.packages[name] = evidence;
    evidence.archive = path.posix.join(
      'archives',
      path.basename(first.archive),
    );
    fs.mkdirSync(path.join(output, 'archives'), { recursive: true });
    fs.copyFileSync(first.archive, path.join(output, evidence.archive));
    assertTarballContents(name, first.inventory);
    evidence.manifest = packageManifestAudit(
      name,
      first.manifest,
      first.packageDir,
    );
  }
  const viteName = '@pandamstyle/vite';
  const packedOverlayFiles = overlayFiles(packages[viteName].first);
  externalFixtureFiles(consumerDir);
  const archives = names.map((name) => packages[name].first.archive);
  const vite = await withPackageSourcesUnavailable(scratchRoot, () => {
    const install = requireSuccess(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...archives],
      { cwd: consumerDir },
    );
    report.commandLog.push({
      name: 'external-install-packed-surface',
      command:
        'npm install --ignore-scripts --no-audit --no-fund <core.tgz> <compiler.tgz> <vite.tgz>',
      exitCode: 0,
      durationMs: install.durationMs,
    });
    const graph = assertNoRepositoryLeak(consumerDir, REPO, names);
    for (const name of names) {
      const { first } = packages[name];
      assert.equal(
        sha256(fs.readFileSync(first.archive)),
        report.packages[name].archiveSha256,
        `${name} archive changed during qualification`,
      );
      const installedFiles = fileInventory(
        graph.installedPandamStyleRealpaths[name],
      ).filter(({ path: file }) => !file.startsWith('node_modules/'));
      assert.deepEqual(
        installedFiles,
        first.inventory,
        `${name} installed files differ from the archive`,
      );
      report.packages[name].installedInventoryDigest = sha256(
        JSON.stringify(installedFiles),
      );
    }
    report.installedDependencyGraph = graph;
    return runVitePackageChecks(consumerDir, packages, report.commandLog, true);
  });
  const { client, ...runtime } = vite.matrix[0];
  assert(client?.source, 'missing observation from the installed Vite client');
  const { source } = client;
  const clientSource = 'vite-client.js';
  fs.writeFileSync(path.join(output, clientSource), source);
  report.observations = {
    viteClient: {
      ...observeViteClient(source),
      clientSource,
      runtime,
      package: viteName,
      archiveSha256: report.packages[viteName].archiveSha256,
      clientSha256: sha256(source),
      packedOverlayFiles,
      clientOverlayMarker: hasOverlayMarker(source),
    },
  };
  recordViteSurfaces(report.rows, report.observations.viteClient);
}

/** The files of a package that the tested commit has. */
function committedFiles(name) {
  const prefix = `packages/${EXPECTED[name].slug}/`;
  const { stdout } = requireSuccess('git', [
    'ls-tree',
    '-r',
    '-z',
    '--name-only',
    'HEAD',
    prefix,
  ]);
  return new Set(
    stdout
      .split('\0')
      .filter(Boolean)
      .map((file) => file.slice(prefix.length)),
  );
}

/** A candidate comes from a commit: a changed or added file would hide in it. */
function assertCleanTree(cwd = REPO) {
  assert.equal(
    requireSuccess('git', ['status', '--porcelain'], { cwd }).stdout.trim(),
    '',
    'a candidate needs a clean tree: commit or remove these files',
  );
}

/** The types of each entry of `names`, as a strict project reads them. */
function assertEntryTypes(consumerDir, names, packages) {
  const specifiers = names.flatMap((name) =>
    Object.entries(packages[name].first.manifest.exports)
      .filter(([, target]) => target.types != null)
      .map(([subpath]) => `${name}${subpath.slice(1)}`),
  );
  const directory = path.join(consumerDir, 'entry-types');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'entries.ts'),
    specifiers
      .map(
        (specifier, i) =>
          `import * as e${i} from '${specifier}';\nexport const t${i}: Exclude<keyof typeof e${i}, never> extends never ? never : true = true;\n`,
      )
      .join(''),
  );
  writeJson(path.join(directory, 'tsconfig.json'), {
    compilerOptions: {
      strict: true,
      noEmit: true,
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      target: 'ES2022',
      types: [],
      // The declarations of the bundlers have errors of their own.
      skipLibCheck: true,
    },
    files: ['entries.ts'],
  });
  requireSuccess(
    process.execPath,
    [require.resolve('typescript/bin/tsc'), '--project', directory],
    { cwd: consumerDir },
  );
  return { entries: specifiers };
}

/** Maps, fonts and images, made by the installed compiler (CE-15.1). */
function assertDelivery(consumerDir) {
  const script = path.join(consumerDir, 'candidate-delivery.mjs');
  fs.copyFileSync(path.join(__dirname, 'candidate-delivery.mjs'), script);
  const { stdout } = requireSuccess(process.execPath, [script], {
    cwd: consumerDir,
  });
  return JSON.parse(stdout);
}

async function qualifyCandidateArchives(
  report,
  scratchRoot,
  consumerDir,
  output,
  { offline },
) {
  const surfaceInventory = readInventory();
  const names = Object.keys(EXPECTED);
  const packages = {};
  const core = '@pandamstyle/core';
  report.checks = {
    archiveContents: { status: 'not-run' },
    coreRuntimeImports: { status: 'not-run' },
    candidateRecord: { status: 'not-run' },
    installedClosure: { status: 'not-run' },
    entryPoints: { status: 'not-run' },
    entryTypes: { status: 'not-run' },
    delivery: { status: 'not-run' },
    removalGate: { status: 'not-run' },
  };
  report.notRun = [
    'SDK, CLI and MCP behavior',
    'Host mode, lifecycle and browser bundle checks',
    'Static CSS and CSP behavior',
    'Consumer migrations',
    'Final release qualification',
  ];
  report.publication = 'blocked';
  const check = async (name, inspect) => {
    try {
      report.checks[name] = { status: 'passed', ...(await inspect()) };
    } catch (error) {
      report.checks[name] = { status: 'failed', error: error.message };
      throw error;
    }
  };

  let record;
  await check('archiveContents', () => {
    assertCleanTree();
    buildCompiler(report.commandLog);
    assertCleanTree();
    fs.mkdirSync(output, { recursive: true });
    const retained = fs.mkdtempSync(path.join(output, 'archives-'));
    for (const name of names) {
      const first = packOne(
        name,
        path.join(scratchRoot, 'tarballs', EXPECTED[name].slug),
        'candidate',
        report.commandLog,
      );
      const manifest = auditCandidatePackage(name, first);
      assertCommittedFiles(name, first.inventory, committedFiles(name));
      assertPublicContents(name, first.packageDir, [
        REPO,
        scratchRoot,
        os.homedir(),
      ]);
      const { bytes, archiveSha256 } = readPackedArchive(
        name,
        first.archive,
        first.entry,
      );
      assert.equal(
        archiveSha256,
        first.archiveSha256,
        `${name} archive changed after unpacking`,
      );
      const retainedFile = path.join(retained, path.basename(first.archive));
      fs.writeFileSync(retainedFile, bytes);
      packages[name] = { first };
      report.packages[name] = {
        archive: path.relative(output, retainedFile),
        archiveSha256,
        npmIntegrity: first.entry.integrity,
        manifest,
        inventory: first.inventory,
      };
    }
    return { notices: licenseAndProvenanceReport(packages) };
  });
  await check('candidateRecord', () => {
    record = candidateRecord({
      commit: report.testedCommit,
      tree: report.testedTree,
      version: PACKAGE_VERSION,
      toolchain: {
        node: process.version,
        npm: report.toolchain.npm,
        // It compresses the archives.
        zlib: process.versions.zlib,
        yarnLockSha256: sha256(fs.readFileSync(path.join(REPO, 'yarn.lock'))),
      },
      packages: Object.fromEntries(
        names.map((name) => [name, packages[name].first]),
      ),
    });
    const file = path.join(output, 'candidate.v1.json');
    writeJson(file, record);
    return { sha256: sha256(fs.readFileSync(file)) };
  });
  await check('coreRuntimeImports', () => ({
    archiveSha256: packages[core].first.archiveSha256,
    inspected: inspectBrowserArtifact(
      'core-tarball',
      packages[core].first.packageDir,
    ),
  }));
  await withPackageSourcesUnavailable(scratchRoot, async () => {
    await check('installedClosure', () => {
      writeJson(path.join(consumerDir, 'package.json'), {
        name: 'pandamstyle-candidate-consumer',
        private: true,
      });
      const args = [
        'install',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        ...(offline ? ['--offline'] : []),
      ];
      const archives = names.map((name) => packages[name].first.archive);
      const install = requireSuccess('npm', [...args, ...archives], {
        cwd: consumerDir,
      });
      report.commandLog.push({
        name: 'external-install-candidate-archives',
        command: `npm ${args.join(' ')} ${archives.map((file) => path.basename(file)).join(' ')}`,
        exitCode: 0,
        durationMs: install.durationMs,
      });
      const graph = assertNoRepositoryLeak(consumerDir, REPO, names);
      const evidence = assertInstalledArchives(consumerDir, packages, graph);
      assert.deepEqual(
        assertInstalledCandidate(record, consumerDir),
        [...names].sort(),
      );
      fs.copyFileSync(
        path.join(consumerDir, 'package-lock.json'),
        path.join(output, 'package-lock.json'),
      );
      return { ...evidence, dependencyGraph: graph };
    });
    await check('entryPoints', () =>
      assertEntryPointsRun(
        consumerDir,
        Object.fromEntries(
          names.map((name) => [name, packages[name].first.manifest]),
        ),
      ),
    );
    await check('entryTypes', () =>
      assertEntryTypes(consumerDir, names, packages),
    );
    await check('delivery', () => assertDelivery(consumerDir));
    await check('removalGate', () =>
      closeRemovalGate(surfaceInventory, {
        consumerDir,
        packages,
        output,
        testedCommit: report.testedCommit,
      }),
    );
  });
  assertRecordedArchives(record, path.join(output, 'removal-gate-archives'));
}

async function main() {
  const offline = process.argv[3] === '--offline';
  if (offline) process.argv.splice(3, 1);
  const packedSurface = process.argv[2] === '--packed-surface';
  const candidateArchives = process.argv[2] === '--candidate-archives';
  assert(
    !offline || candidateArchives,
    '--offline is an option of --candidate-archives',
  );
  const output = path.resolve(
    process.argv[packedSurface || candidateArchives ? 3 : 2] ??
      (packedSurface ? 'out-pandamstyle/packed-surface' : undefined) ??
      (candidateArchives ? 'out-pandamstyle/candidate-archives' : undefined) ??
      process.env.PMS_PACKAGE_QUALIFICATION_OUT ??
      'evidence/phase-8-9-checkpoint/package-qualification',
  );
  const reportPath = path.join(output, 'report.json');
  const commandLog = [];
  const testedCommit = requireSuccess('git', ['rev-parse', 'HEAD'], {
    cwd: REPO,
  }).stdout.trim();
  const testedTree = requireSuccess('git', ['rev-parse', 'HEAD^{tree}'], {
    cwd: REPO,
  }).stdout.trim();
  const scratchRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), 'pandamstyle-phase-8-9-'),
  );
  const tarballsRoot = path.join(scratchRoot, 'tarballs');
  const consumerDir = path.join(scratchRoot, 'consumer');
  fs.mkdirSync(tarballsRoot, { recursive: true });
  fs.mkdirSync(consumerDir, { recursive: true });
  const report = {
    documentKind: packedSurface
      ? 'pandamstyle-packed-surface-slice-v1'
      : candidateArchives
        ? 'pandamstyle-candidate-archive-qualification-v1'
        : 'pandamstyle-standalone-package-qualification-v1',
    testedCommit,
    testedTree,
    startedAt: new Date().toISOString(),
    status: 'running',
    commandLog,
    toolchain: {
      node: process.version,
      npm: requireSuccess('npm', ['--version'], { cwd: REPO }).stdout.trim(),
      packageManager: 'npm',
    },
    packages: {},
  };
  try {
    assert(
      [22, 24, 26].includes(Number(process.versions.node.split('.')[0])) &&
        (Number(process.versions.node.split('.')[0]) !== 22 ||
          Number(process.versions.node.split('.')[1]) >= 12),
      `qualification tooling requires Node 22.12+, 24 or experimental 26 (found ${process.version})`,
    );
    if (packedSurface) {
      report.closure = 'open';
      report.publication = 'blocked';
      report.openInputs = [
        'Complete inventory coverage on the six archives: tools/pms/removal-gate.js',
        'Final release-candidate tarballs and qualification against their exact hashes',
      ];
      report.workspaceDirty = Boolean(
        requireSuccess('git', ['status', '--porcelain']).stdout.trim(),
      );
      await qualifyPackedSurface(report, scratchRoot, consumerDir, output);
      report.status = 'passed';
      report.completedAt = new Date().toISOString();
      writeJson(reportPath, report);
      process.stdout.write(
        'packed surface slice: PASS (AG-13.3 closure open)\n',
      );
      return;
    }
    if (candidateArchives) {
      report.workspaceDirty = Boolean(
        requireSuccess('git', ['status', '--porcelain']).stdout.trim(),
      );
      await qualifyCandidateArchives(report, scratchRoot, consumerDir, output, {
        offline,
      });
      report.status = 'passed';
      report.completedAt = new Date().toISOString();
      writeJson(reportPath, report);
      process.stdout.write(
        'candidate archive qualification: PASS (final qualification open)\n',
      );
      return;
    }
    const surfaceInventory = readInventory();
    buildCompiler(commandLog);

    const packages = {};
    for (const name of Object.keys(EXPECTED)) {
      const pack1 = packOne(
        name,
        path.join(tarballsRoot, `${EXPECTED[name].slug}-pack-1`),
        'first',
        commandLog,
      );
      const pack2 = packOne(
        name,
        path.join(tarballsRoot, `${EXPECTED[name].slug}-pack-2`),
        'second',
        commandLog,
      );
      const sourceManifest = readJson(
        path.join(EXPECTED[name].directory, 'package.json'),
      );
      const sourceAudit = packageManifestAudit(
        name,
        sourceManifest,
        pack1.packageDir,
      );
      const packedAudit = packageManifestAudit(
        name,
        pack1.manifest,
        pack1.packageDir,
      );
      assertTarballContents(name, pack1.inventory);
      assertTarballContents(name, pack2.inventory);
      const reproducibility = comparePackContents(pack1, pack2, name);
      packages[name] = {
        first: pack1,
        second: pack2,
        sourceAudit,
        packedAudit,
        reproducibility,
      };
      report.packages[name] = {
        manifest: packedAudit,
        npmPack: { first: pack1.packReport, second: pack2.packReport },
        tarballInventory: pack1.inventory,
        tarballContents: 'passed',
        reproducibility,
      };
    }

    const compilerFiles = packages['@pandamstyle/compiler'].first.inventory.map(
      (item) => item.path,
    );
    const coreFiles = packages['@pandamstyle/core'].first.inventory.map(
      (item) => item.path,
    );
    assert(
      !compilerFiles.some(
        (item) => item.startsWith('packages/') || item.startsWith('src/'),
      ),
    );
    assert(
      !coreFiles.some(
        (item) => item.startsWith('packages/') || item.startsWith('tests/'),
      ),
    );
    report.licensesAndProvenance = licenseAndProvenanceReport(packages);
    for (const [name, item] of Object.entries(packages)) {
      writeJson(path.join(output, `npm-pack-${EXPECTED[name].slug}.json`), {
        first: item.first.entry,
        second: item.second.entry,
      });
    }
    writeJson(
      path.join(output, 'tarball-inventories.json'),
      Object.fromEntries(
        Object.entries(packages).map(([name, item]) => [
          name,
          item.first.inventory,
        ]),
      ),
    );
    writeJson(
      path.join(output, 'reproducibility.json'),
      Object.fromEntries(
        Object.entries(packages).map(([name, item]) => [
          name,
          item.reproducibility,
        ]),
      ),
    );

    // The sources are away while the installed packages run.
    // The component of the examples is the pilot, at its place beside them.
    for (const directory of [MIGRATION_EXAMPLES, 'examples/pilots/vite-react'])
      fs.cpSync(
        path.join(REPO, directory),
        path.join(consumerDir, 'migration', directory),
        {
          recursive: true,
          filter: (file) => path.basename(file) !== 'node_modules',
        },
      );
    report.externalConsumer = await withPackageSourcesUnavailable(
      scratchRoot,
      async (parked) => {
        report.sourceParking = {
          parked,
          sourceFilesystem: fs.statSync(parked).dev,
          consumerFilesystem: fs.statSync(consumerDir).dev,
          sourceUnavailableDuringQualification: !fs.existsSync(
            path.join(REPO, 'packages'),
          ),
        };
        return runExternalConsumer(
          consumerDir,
          path.join(consumerDir, 'node_modules/node/bin/node'),
          packages,
          commandLog,
          () =>
            closeRemovalGate(surfaceInventory, {
              consumerDir,
              packages,
              output,
              testedCommit,
            }),
        );
      },
    );
    report.sourceParking.restoredAfterQualification =
      fs.existsSync(path.join(REPO, 'packages')) &&
      !fs.existsSync(report.sourceParking.parked);
    writeQualificationReports(output, report);
    report.status = 'passed';
    report.pass = true;
    report.completedAt = new Date().toISOString();
    report.scratchRoot = scratchRoot;
    writeJson(reportPath, report);
    process.stdout.write(
      `package qualification: PASS (${Object.keys(packages).length} packages, external consumer, ${report.externalConsumer.installedDependencyGraph.packageCount} production dependencies)\n`,
    );
  } catch (error) {
    report.status = 'failed';
    report.pass = false;
    report.completedAt = new Date().toISOString();
    report.error = { message: error.message, stack: error.stack };
    report.scratchRoot = scratchRoot;
    writeJson(reportPath, report);
    process.stderr.write(`package qualification: FAIL: ${error.message}\n`);
    process.exitCode = 1;
  } finally {
    if (process.env.PMS_KEEP_PACKAGE_QUALIFICATION_TMP !== '1') {
      fs.rmSync(scratchRoot, { recursive: true, force: true });
    }
  }
}

module.exports = {
  assertCleanTree,
  assertDelivery,
  assertEntryPointsRun,
  assertEntryTypes,
  assertInstalledArchives,
  assertNoRepositoryLeak,
  assertTarballContents,
  auditCandidatePackage,
  inspectBrowserArtifact,
  packOne,
  readPackedArchive,
  requireSuccess,
};

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
