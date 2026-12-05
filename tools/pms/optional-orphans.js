/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Repository qualification only. Nothing in the compiler/runtime imports this.
//
// npm skips an optional package whose `os`, `cpu` or `libc` does not match the
// machine, together with the dependencies only that package needs. A
// dependency shared by two or more such skipped packages is in neither
// package's exclusive set, so npm leaves it on disk, and `npm ls` then reports
// it `extraneous`: nothing installed depends on it.
//
// That is a property of the dependency graph, not of a package name or
// version. The class changes whenever a host's transitive dependencies move:
// `@tybys/wasm-util` joined it on 2026-11-11, when rolldown 1.2.19 (through
// Vite's `rolldown` range) added a second wasm32 binding beside Rspack's.
//
// This module proves membership from the consumer's `package-lock.json`:
//
//   - a *skipped* package is optional, absent from disk, and either does not
//     match the platform itself or is needed only by skipped packages;
//   - an *orphan* is optional, present on disk, and needed only by skipped
//     packages or by other orphans.
//
// Both sets are least fixed points, so a package enters only through a chain
// that ends at a platform mismatch. Anything else `npm ls` calls extraneous
// (not optional, required by an installed package or by the root, absent
// from the lockfile, or absent for an unproven reason) is not an orphan and
// stays a failure of the qualification.

const GROUPS = [
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
  'devDependencies',
];

/** npm's `os`/`cpu`/`libc` list semantics (npm-install-checks). */
function matchesPlatformList(list, value) {
  if (list == null) return true;
  const entries = typeof list === 'string' ? [list] : list;
  if (entries.length === 1 && entries[0] === 'any') return true;
  let negated = 0;
  let match = false;
  for (const entry of entries) {
    if (entry.startsWith('!')) {
      negated++;
      if (entry.slice(1) === value) return false;
    } else if (entry === value) match = true;
  }
  return match || negated === entries.length;
}

/** The mismatching field of a lockfile entry, or null when it matches. */
function platformMismatch(entry, platform) {
  if (!matchesPlatformList(entry.os, platform.os))
    return { field: 'os', required: entry.os, found: platform.os };
  if (!matchesPlatformList(entry.cpu, platform.cpu))
    return { field: 'cpu', required: entry.cpu, found: platform.cpu };
  // npm applies `libc` on Linux only.
  if (
    platform.os === 'linux' &&
    !matchesPlatformList(entry.libc, platform.libc)
  )
    return { field: 'libc', required: entry.libc, found: platform.libc };
  return null;
}

/** The lockfile location a dependency of `from` resolves to, or null. */
function resolveLocation(packages, from, name) {
  let base = from;
  for (;;) {
    const candidate = `${base === '' ? '' : `${base}/`}node_modules/${name}`;
    if (Object.hasOwn(packages, candidate)) return candidate;
    if (base === '') return null;
    const index = base.lastIndexOf('/node_modules/');
    base = index === -1 ? '' : base.slice(0, index);
  }
}

/**
 * Classifies the lockfile's packages.
 *
 *   packages     `package-lock.json#packages` (lockfileVersion 2 or 3)
 *   isInstalled  (location) => whether the package is on disk
 *   platform     { os, cpu, libc } of the machine
 *
 * Returns `skipped` and `orphans`, two maps from a lockfile location to its
 * proof: the platform mismatch, or the dependents that are all skipped
 * packages or orphans.
 */
function classifyOptionalOrphans({ packages, isInstalled, platform }) {
  const locations = Object.keys(packages);
  const dependents = new Map(locations.map((location) => [location, []]));
  for (const from of locations) {
    const names = new Set(
      GROUPS.flatMap((group) => Object.keys(packages[from][group] ?? {})),
    );
    for (const name of names) {
      const target = resolveLocation(packages, from, name);
      if (target != null && target !== from) dependents.get(target).push(from);
    }
  }
  const installed = new Map(
    locations.map((location) => [
      location,
      location === '' || isInstalled(location),
    ]),
  );
  const optional = (location) =>
    location !== '' && packages[location].optional === true;

  const skipped = new Map();
  for (const location of locations) {
    if (!optional(location) || installed.get(location)) continue;
    const mismatch = platformMismatch(packages[location], platform);
    if (mismatch != null) skipped.set(location, { platform: mismatch });
  }
  const grow = (set, candidate, accepted) => {
    for (let changed = true; changed; ) {
      changed = false;
      for (const location of locations) {
        if (set.has(location) || !candidate(location)) continue;
        const needs = dependents.get(location);
        if (needs.length === 0 || !needs.every(accepted)) continue;
        set.set(location, { dependents: [...needs].sort() });
        changed = true;
      }
    }
  };
  grow(
    skipped,
    (location) => optional(location) && !installed.get(location),
    (dependent) => skipped.has(dependent),
  );
  const orphans = new Map();
  grow(
    orphans,
    (location) => optional(location) && installed.get(location),
    (dependent) => skipped.has(dependent) || orphans.has(dependent),
  );
  return { skipped, orphans };
}

/** The machine's libc family, as npm determines it. */
function currentLibc(report = process.report?.getReport()) {
  if (process.platform !== 'linux') return undefined;
  if (report?.header?.glibcVersionRuntime) return 'glibc';
  if (
    report?.sharedObjects?.some(
      (file) => file.includes('libc.musl-') || file.includes('ld-musl-'),
    )
  )
    return 'musl';
  return undefined;
}

function currentPlatform() {
  return { os: process.platform, cpu: process.arch, libc: currentLibc() };
}

module.exports = {
  classifyOptionalOrphans,
  currentPlatform,
  matchesPlatformList,
  platformMismatch,
  resolveLocation,
};
