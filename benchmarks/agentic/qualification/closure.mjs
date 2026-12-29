/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Closures of the two arms (POLICY.v2.md section 6). A product brings its own
// dependencies, so its lock entries are more than `@pandamstyle/*`: they are
// every entry that only a `@pandamstyle/*` package leads to. Everything a
// fixture reaches without the product is shared, and must be the same package
// at the same place in both arms.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { digestJson, readJson } from '../runner/src/util.mjs';

const SCOPE = '@pandamstyle/';
const AGENT = '@pandamstyle/agent';
const isProduct = (location) => location.includes(`node_modules/${SCOPE}`);
const refuse = (message) =>
  Object.assign(new Error(message), { code: 'closure' });

/** The exact version of each package that a candidate publishes, by name. */
export const versionsOf = (packages) =>
  Object.fromEntries(packages.map((p) => [p.name, p.version]));

/**
 * The package.json of a candidate project, from the control's: a project that
 * depends on PandamStyle asks for the exact versions of the candidate, and also
 * has its agent package, as a direct dev dependency (docs/agent-install.md, step
 * 2). When that changes nothing, the bytes of the control stay.
 */
export function projectManifest(controlText, versions) {
  const manifest = JSON.parse(controlText);
  let product = false;
  let changed = false;
  for (const deps of [manifest.dependencies, manifest.devDependencies])
    for (const name of Object.keys(deps ?? {}))
      if (name.startsWith(SCOPE)) {
        product = true;
        const version = versions[name] ?? deps[name];
        changed ||= version !== deps[name];
        deps[name] = version;
      }
  if (product && versions[AGENT] != null) {
    changed = true;
    // In the order npm writes them.
    manifest.devDependencies = Object.fromEntries(
      Object.entries({
        ...manifest.devDependencies,
        [AGENT]: versions[AGENT],
      }).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  }
  if (!changed) return controlText;
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** Where Node resolves `name` from `location` in a v2 or v3 lockfile. */
function resolve(packages, location, name) {
  for (let at = location; ; ) {
    const found = `${at === '' ? '' : `${at}/`}node_modules/${name}`;
    if (found in packages) return found;
    if (at === '') return null;
    const cut = at.lastIndexOf('node_modules/');
    at = cut <= 0 ? '' : at.slice(0, cut - 1);
  }
}

/**
 * Splits a lockfile: `shared` holds the root (without its product
 * dependencies) and every entry reached without the product; `product` lists
 * the entries only the product leads to; `unreached` lists the others.
 */
export function splitLock(lock) {
  const packages = lock.packages ?? {};
  if (packages[''] == null)
    throw refuse(
      'package-lock.json without a root package (lockfileVersion 2 or 3)',
    );
  const walk = (starts, enter) => {
    const seen = new Set();
    const queue = [...starts];
    while (queue.length > 0) {
      const [from, name] = queue.pop();
      const at = resolve(packages, from, name);
      if (at == null || seen.has(at) || !enter(at)) continue;
      seen.add(at);
      const p = packages[at];
      for (const d of Object.keys({
        ...p.dependencies,
        ...p.optionalDependencies,
        ...p.peerDependencies,
      }))
        queue.push([at, d]);
    }
    return seen;
  };
  const root = packages[''];
  const names = Object.keys({
    ...root.dependencies,
    ...root.devDependencies,
    ...root.optionalDependencies,
    ...root.peerDependencies,
  });
  const from = (list) => list.map((n) => ['', n]);
  const sharedAt = walk(
    from(names.filter((n) => !n.startsWith(SCOPE))),
    (at) => !isProduct(at),
  );
  const productAt = walk(
    from(names.filter((n) => n.startsWith(SCOPE))),
    (at) => !sharedAt.has(at),
  );
  const plain = (deps) =>
    Object.fromEntries(
      Object.entries(deps ?? {}).filter(([n]) => !n.startsWith(SCOPE)),
    );
  const shared = {
    '': {
      dependencies: plain(root.dependencies),
      devDependencies: plain(root.devDependencies),
      optionalDependencies: plain(root.optionalDependencies),
      peerDependencies: plain(root.peerDependencies),
    },
  };
  for (const at of [...sharedAt].sort()) {
    // How npm labels an entry depends on who else needs it, not on what it is.
    const {
      dev: _dev,
      peer: _peer,
      optional: _optional,
      devOptional: _devOptional,
      ...entry
    } = packages[at];
    shared[at] = entry;
  }
  return {
    lockfileVersion: lock.lockfileVersion ?? null,
    shared,
    product: [...productAt].sort(),
    unreached: Object.keys(packages)
      .filter((at) => at !== '' && !sharedAt.has(at) && !productAt.has(at))
      .sort(),
  };
}

/** Digest of what a closure shares with any product (see `splitLock`). */
export function sharedLockDigest(lockPath) {
  const { lockfileVersion, shared, unreached } = splitLock(readJson(lockPath));
  return digestJson({ lockfileVersion, shared, unreached });
}

/**
 * What the two arms have to agree on in one closure; empty when they do.
 * `versions`: the packages of the candidate (see `projectManifest`).
 */
export function closureDifferences(
  controlDir,
  candidateDir,
  { exact = true, versions = {} } = {},
) {
  const out = [];
  const files = [controlDir, candidateDir].map((d) => ({
    manifest: path.join(d, 'package.json'),
    lock: path.join(d, 'package-lock.json'),
  }));
  for (const f of files)
    for (const p of Object.values(f))
      if (!fs.existsSync(p))
        out.push(`${path.basename(path.dirname(p))}: no ${path.basename(p)}`);
  if (out.length > 0) return out;
  // The agent reads this file: only the versions of the product and the agent
  // package may differ. A grading tree lists every package of its product, so
  // only its own dependencies are compared.
  if (
    exact &&
    projectManifest(fs.readFileSync(files[0].manifest, 'utf8'), versions) !==
      fs.readFileSync(files[1].manifest, 'utf8')
  )
    out.push('package.json differs');
  const [a, b] = files.map((f) => splitLock(readJson(f.lock)));
  if (a.lockfileVersion !== b.lockfileVersion)
    out.push('lockfileVersion differs');
  for (const at of new Set([
    ...Object.keys(a.shared),
    ...Object.keys(b.shared),
  ]))
    if (digestJson(a.shared[at] ?? null) !== digestJson(b.shared[at] ?? null))
      out.push(
        at === ''
          ? 'the dependencies of the project differ outside the product'
          : `${at} differs and does not come from the product`,
      );
  for (const at of new Set([...a.unreached, ...b.unreached]))
    if (a.unreached.includes(at) !== b.unreached.includes(at))
      out.push(`${at} belongs to one arm and nothing leads to it`);
  return out;
}

function npm(args, cwd) {
  const r = spawnSync('npm', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, npm_config_update_notifier: 'false' },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0)
    throw refuse(`npm ${args[0]} failed: ${(r.stderr || '').slice(-800)}`);
}

/**
 * Makes the candidate's closure from the control's: its package.json with the
 * versions of the candidate (`projectManifest`) and the same shared entries,
 * with the candidate's packages and what they bring.
 * npm resolves (it needs the registry), then the archives and every other
 * package are put in `cacheDir`, and an offline `npm ci` proves the result.
 *
 * `everyPackage`: the grading tree, which installs all the product's packages.
 */
export function deriveClosure({
  controlDir,
  binding,
  storeDir,
  dest,
  cacheDir,
  everyPackage = false,
}) {
  if (fs.existsSync(dest)) throw refuse(`${dest} exists`);
  const archives = Object.fromEntries(binding.packages.map((p) => [p.name, p]));
  // A grading tree lists the agent package with the others, below.
  const versions = versionsOf(
    everyPackage
      ? binding.packages.filter((p) => p.name !== AGENT)
      : binding.packages,
  );
  const manifestText = projectManifest(
    fs.readFileSync(path.join(controlDir, 'package.json'), 'utf8'),
    versions,
  );
  const manifest = JSON.parse(manifestText);
  if (everyPackage)
    for (const p of binding.packages)
      (manifest.dependencies ??= {})[p.name] ??= p.version;
  const lock = readJson(path.join(controlDir, 'package-lock.json'));
  const kept = splitLock(lock);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-closure-'));
  try {
    const file = (name) =>
      `file:${path.join(path.resolve(storeDir), archives[name].file)}`;
    const work = structuredClone(manifest);
    const direct = new Set();
    for (const deps of [work.dependencies, work.devDependencies])
      for (const name of Object.keys(deps ?? {}))
        if (name.startsWith(SCOPE)) {
          if (archives[name] == null)
            throw refuse(`${name} is not in the candidate`);
          deps[name] = file(name);
          direct.add(name);
        }
    // The packages depend on each other by version, and the registry has
    // another build of that version: every one of them is the archive.
    work.overrides = {
      ...work.overrides,
      ...Object.fromEntries(
        Object.keys(archives).map((n) => [
          n,
          direct.has(n) ? `$${n}` : file(n),
        ]),
      ),
    };
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify(work));
    const seed = { ...lock, packages: { '': work } };
    delete seed.dependencies;
    for (const at of [...Object.keys(kept.shared), ...kept.unreached])
      if (at !== '') seed.packages[at] = lock.packages[at];
    fs.writeFileSync(path.join(tmp, 'package-lock.json'), JSON.stringify(seed));
    const cache = ['--cache', path.resolve(cacheDir)];
    const quiet = ['--ignore-scripts', '--no-audit', '--no-fund', ...cache];
    npm(['install', '--package-lock-only', ...quiet], tmp);

    const result = readJson(path.join(tmp, 'package-lock.json'));
    const rootEntry = { ...lock.packages[''] };
    for (const k of ['dependencies', 'devDependencies'])
      if (manifest[k] != null) rootEntry[k] = manifest[k];
    result.packages[''] = rootEntry;
    for (const k of ['name', 'version'])
      if (lock[k] != null) result[k] = lock[k];
    // npm versions describe the same package with other fields (`libc`).
    for (const at of [...Object.keys(kept.shared), ...kept.unreached])
      if (
        at !== '' &&
        result.packages[at] != null &&
        result.packages[at].version === lock.packages[at].version &&
        result.packages[at].integrity === lock.packages[at].integrity
      )
        result.packages[at] = lock.packages[at];
    for (const [at, entry] of Object.entries(result.packages)) {
      const pkg = at.slice(at.lastIndexOf('node_modules/') + 13);
      if (at === '' || archives[pkg] == null) continue;
      const base = pkg.slice(SCOPE.length);
      entry.resolved = `https://registry.npmjs.org/${pkg}/-/${base}-${entry.version}.tgz`;
      entry.integrity = archives[pkg].integrity;
    }
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(
      path.join(dest, 'package.json'),
      everyPackage ? `${JSON.stringify(manifest, null, 2)}\n` : manifestText,
    );
    fs.writeFileSync(
      path.join(dest, 'package-lock.json'),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    for (const p of binding.packages)
      npm(
        ['cache', 'add', path.join(path.resolve(storeDir), p.file), ...cache],
        tmp,
      );
    for (const extra of [[], ['--offline']]) {
      const at = fs.mkdtempSync(path.join(tmp, 'ci-'));
      for (const f of ['package.json', 'package-lock.json'])
        fs.copyFileSync(path.join(dest, f), path.join(at, f));
      npm(['ci', ...extra, ...quiet], at);
    }
  } catch (error) {
    fs.rmSync(dest, { recursive: true, force: true });
    throw error;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const differences = closureDifferences(controlDir, dest, {
    exact: !everyPackage,
    versions,
  });
  return { dest, differences };
}
