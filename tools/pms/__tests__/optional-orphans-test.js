/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// The production-tree gate of the package qualification, on trees installed
// by the real npm from local tarballs (offline, private cache).
//
// Accepted: an extraneous package npm left behind after skipping its optional
// parents, where the lockfile entry at its location has its name and version
// and npm marked it optional. Rejected: everything else `npm ls` reports.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  lockedName,
  optionalOrphanRefusal,
  qualifyProductionTree,
} = require('../optional-orphans.js');

jest.setTimeout(120000);

let scratch;
let tarballs;
let apps = 0;

function npm(cwd, args, { allowFailure = false } = {}) {
  // No inherited npm configuration: the registry is never contacted.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.toLowerCase().startsWith('npm_'),
    ),
  );
  const result = spawnSync('npm', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...env,
      npm_config_cache: path.join(scratch, 'npm-cache'),
      npm_config_offline: 'true',
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_update_notifier: 'false',
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFailure)
    throw new Error(
      `npm ${args.join(' ')} failed (${result.status}):\n${result.stderr}`,
    );
  return result;
}

function writePackage(directory, manifest) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify(manifest, null, 2),
  );
  fs.writeFileSync(path.join(directory, 'index.js'), 'module.exports = 1;\n');
}

const tarball = (name, version = '1.0.0') =>
  `file:${path.join(tarballs, `${name}-${version}.tgz`)}`;

function pack(manifest) {
  const source = path.join(scratch, 'src', manifest.name);
  writePackage(source, { version: '1.0.0', ...manifest });
  npm(source, ['pack', '--pack-destination', tarballs]);
}

/** Installs an app with the given root manifest fields; returns its path. */
function install(manifest, installArgs = [], { prune = true } = {}) {
  const app = path.join(scratch, `app-${apps++}`);
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(
    path.join(app, 'package.json'),
    JSON.stringify({
      name: 'app',
      version: '1.0.0',
      private: true,
      ...manifest,
    }),
  );
  npm(app, ['install', '--ignore-scripts', ...installArgs]);
  if (prune) npm(app, ['prune', '--omit=dev', ...installArgs]);
  return app;
}

const installed = (app) =>
  fs.existsSync(path.join(app, 'node_modules'))
    ? fs
        .readdirSync(path.join(app, 'node_modules'))
        .filter((name) => !name.startsWith('.'))
        .sort()
    : [];

const lock = (app) =>
  JSON.parse(fs.readFileSync(path.join(app, 'package-lock.json'), 'utf8'))
    .packages;

/** The gate, as the package qualification runs it. */
function gate(app, reachable = new Set()) {
  let listingFailed = false;
  const result = qualifyProductionTree({
    consumerDir: app,
    reachable,
    npmLs: (extra) => {
      const listing = npm(
        app,
        ['ls', '--omit=dev', '--all', '--json', ...extra],
        { allowFailure: true },
      );
      // The qualification requires `npm ls` to succeed.
      if (listing.status !== 0) listingFailed = true;
      return JSON.parse(listing.stdout);
    },
  });
  return {
    ...result,
    removed: result.cleanup.map((item) => item.name).sort(),
    passes: !listingFailed && result.problems.length === 0,
  };
}

// Two optional packages no machine installs, sharing one dependency.
const SKIPPED_PARENTS = {
  optionalDependencies: {
    'parent-a': null,
    'parent-b': null,
  },
};
const withTarballs = (manifest) =>
  Object.fromEntries(
    Object.entries(manifest).map(([group, dependencies]) => [
      group,
      Object.fromEntries(
        Object.keys(dependencies).map((name) => [name, tarball(name)]),
      ),
    ]),
  );

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-optional-orphans-'));
  tarballs = path.join(scratch, 'tarballs');
  fs.mkdirSync(tarballs, { recursive: true });
  pack({ name: 'leaf' });
  pack({ name: 'plain' });
  // `child` and `sibling` depend on each other.
  pack({ name: 'sibling', dependencies: { child: tarball('child') } });
  pack({ name: 'child', dependencies: { sibling: tarball('sibling') } });
  for (const name of ['parent-a', 'parent-b'])
    pack({ name, cpu: ['wasm32'], dependencies: { leaf: tarball('leaf') } });
  for (const name of ['cycle-a', 'cycle-b'])
    pack({ name, cpu: ['wasm32'], dependencies: { child: tarball('child') } });
  for (const name of ['glibc-a', 'glibc-b'])
    pack({ name, libc: ['glibc'], dependencies: { leaf: tarball('leaf') } });
});

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe('accepted: npm left an optional dependency of skipped packages', () => {
  test('a dependency shared by two platform-skipped packages', () => {
    const app = install(withTarballs(SKIPPED_PARENTS));
    // npm skipped both parents and kept what they share.
    expect(installed(app)).toEqual(['leaf']);
    expect(lock(app)['node_modules/leaf'].optional).toBe(true);
    const result = gate(app);
    expect(result.removed).toEqual(['leaf']);
    expect(result.cleanup[0]).toMatchObject({
      name: 'leaf',
      version: '1.0.0',
      location: 'node_modules/leaf',
    });
    expect(result.passes).toBe(true);
    expect(installed(app)).toEqual([]);
  });

  test('a dependency cycle under two platform-skipped packages', () => {
    const app = install(
      withTarballs({
        optionalDependencies: { 'cycle-a': null, 'cycle-b': null },
      }),
    );
    expect(installed(app)).toEqual(['child', 'sibling']);
    expect(lock(app)['node_modules/child'].optional).toBe(true);
    expect(lock(app)['node_modules/sibling'].optional).toBe(true);
    const result = gate(app);
    expect(result.removed).toEqual(['child', 'sibling']);
    expect(result.passes).toBe(true);
  });

  test('a dependency of two packages skipped for their libc', () => {
    // npm refuses a libc-restricted package where it finds no such libc. It
    // reads `libc` from the package, not from the lockfile it writes (npm
    // 10.9.4 records none), so the state is the one a fresh install leaves.
    const app = install(
      withTarballs({
        optionalDependencies: { 'glibc-a': null, 'glibc-b': null },
      }),
      ['--os=darwin', '--cpu=arm64'],
      { prune: false },
    );
    expect(installed(app)).toEqual(['leaf']);
    expect(lock(app)['node_modules/leaf'].optional).toBe(true);
    const result = gate(app);
    expect(result.removed).toEqual(['leaf']);
    expect(result.passes).toBe(true);
  });

  test('beside an installed production dependency', () => {
    const app = install(
      withTarballs({ ...SKIPPED_PARENTS, dependencies: { plain: null } }),
    );
    expect(installed(app)).toEqual(['leaf', 'plain']);
    const result = gate(app);
    expect(result.removed).toEqual(['leaf']);
    expect(result.passes).toBe(true);
    expect(installed(app)).toEqual(['plain']);
  });
});

describe('rejected: any other extraneous package', () => {
  test('another package installed at the orphan’s lockfile location', () => {
    const app = install(withTarballs(SKIPPED_PARENTS));
    const location = path.join(app, 'node_modules/leaf');
    fs.rmSync(location, { recursive: true });
    writePackage(location, { name: 'review-extra', version: '99.0.0' });
    const result = gate(app);
    expect(result.removed).toEqual([]);
    expect(result.passes).toBe(false);
    expect(installed(app)).toEqual(['leaf']);
  });

  test('another version installed at the orphan’s lockfile location', () => {
    const app = install(withTarballs(SKIPPED_PARENTS));
    const location = path.join(app, 'node_modules/leaf');
    fs.rmSync(location, { recursive: true });
    writePackage(location, { name: 'leaf', version: '1.0.1' });
    const result = gate(app);
    expect(result.removed).toEqual([]);
    expect(result.passes).toBe(false);
  });

  test('an extra package at a location of its own', () => {
    const app = install(withTarballs(SKIPPED_PARENTS));
    writePackage(path.join(app, 'node_modules/review-extra'), {
      name: 'review-extra',
      version: '99.0.0',
    });
    const result = gate(app);
    // The real orphan is still removed; the extra one stays a problem.
    expect(result.removed).toEqual(['leaf']);
    expect(result.problems.map((item) => item.name)).toEqual(['review-extra']);
    expect(result.passes).toBe(false);
    expect(installed(app)).toEqual(['review-extra']);
  });

  test('a locked package npm did not mark optional', () => {
    const app = install(withTarballs({ dependencies: { plain: null } }));
    // No longer declared, still locked and installed.
    fs.writeFileSync(
      path.join(app, 'package.json'),
      JSON.stringify({ name: 'app', version: '1.0.0', private: true }),
    );
    expect(lock(app)['node_modules/plain'].optional).toBeUndefined();
    const result = gate(app);
    expect(result.removed).toEqual([]);
    expect(result.problems.map((item) => item.name)).toEqual(['plain']);
    expect(result.passes).toBe(false);
  });

  test('an orphan the production closure reaches is never removed', () => {
    const app = install(withTarballs(SKIPPED_PARENTS));
    const reachable = new Set([
      fs.realpathSync(path.join(app, 'node_modules/leaf')),
    ]);
    expect(() => gate(app, reachable)).toThrow(
      'refusing to remove reachable dependency leaf',
    );
    expect(installed(app)).toEqual(['leaf']);
  });
});

describe('the three conditions', () => {
  const packages = {
    '': {},
    'node_modules/leaf': { version: '1.0.0', optional: true },
    // `kid` is an npm alias of `leaf`.
    'node_modules/kid': { name: 'leaf', version: '2.0.0', optional: true },
    'node_modules/a/node_modules/@scope/leaf': {
      version: '3.0.0',
      optional: true,
    },
    'node_modules/plain': { version: '1.0.0' },
    'node_modules/tool': { version: '1.0.0', dev: true, optional: true },
    'node_modules/either': { version: '1.0.0', devOptional: true },
  };
  const refusal = (location, name, version) =>
    optionalOrphanRefusal({ packages, location, manifest: { name, version } });

  test('an entry’s name is its location’s, or the alias target', () => {
    expect(lockedName('node_modules/leaf', {})).toBe('leaf');
    expect(lockedName('node_modules/a/node_modules/@scope/leaf', {})).toBe(
      '@scope/leaf',
    );
    expect(lockedName('node_modules/kid', { name: 'leaf' })).toBe('leaf');
  });

  test.each([
    ['node_modules/leaf', 'leaf', '1.0.0'],
    ['node_modules/kid', 'leaf', '2.0.0'],
    ['node_modules/a/node_modules/@scope/leaf', '@scope/leaf', '3.0.0'],
    ['node_modules/tool', 'tool', '1.0.0'],
  ])('%s holding %s@%s is an optional orphan', (location, name, version) => {
    expect(refusal(location, name, version)).toBe(null);
  });

  test.each([
    ['node_modules/absent', 'absent', '1.0.0', /no lockfile entry/],
    ['', 'app', '1.0.0', /no lockfile entry/],
    ['node_modules/leaf', 'review-extra', '99.0.0', /is not the locked/],
    ['node_modules/leaf', 'leaf', '1.0.1', /is not the locked/],
    ['node_modules/kid', 'kid', '2.0.0', /is not the locked leaf@2\.0\.0/],
    ['node_modules/leaf', undefined, undefined, /is not the locked/],
    ['node_modules/plain', 'plain', '1.0.0', /not optional/],
    ['node_modules/either', 'either', '1.0.0', /not optional/],
  ])('%j holding %s@%s is refused', (location, name, version, reason) => {
    expect(refusal(location, name, version)).toMatch(reason);
  });
});
