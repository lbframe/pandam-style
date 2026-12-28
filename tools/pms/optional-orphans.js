/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Repository qualification only. Nothing in the compiler/runtime imports this.
//
// The production-tree gate of the package qualification: `npm ls` must report
// no problem in the external consumer.
//
// npm skips an optional package that does not match the platform, with the
// dependencies only that package needs. A dependency shared by several
// skipped packages stays on disk, and `npm ls` reports it `extraneous`. Which
// packages those are follows the hosts' transitive dependencies: on
// 2026-11-11 rolldown 1.2.19 (inside Vite's `rolldown` range) added a wasm32
// binding beside Rspack's, and `@tybys/wasm-util` joined them.
//
// The gate decides nothing about that graph itself. npm computes it: in the
// consumer's `package-lock.json`, `"optional": true` marks every package that
// is reachable only through optional edges, whatever cycle it is part of and
// whichever of `os`, `cpu` or `libc` made npm skip its parents. An extraneous
// package is an optional orphan only if all of these hold:
//
//   1. the lockfile has an entry at exactly its `node_modules/...` location;
//   2. the installed manifest's name and version are that entry's (an npm
//      alias carries the real name in the entry's `name`);
//   3. that entry has `"optional": true`.
//
// The gate applies the three conditions to every extraneous path `npm ls`
// reports, each on its own, before it deletes anything. It then removes an
// optional orphan from this disposable consumer only if every extraneous path
// inside its directory is an optional orphan too: deleting a directory never
// erases a package the conditions refuse. Every other extraneous package
// stays, and so stays a problem of the gate.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MODULES = 'node_modules';

/**
 * The package name the lockfile gives the entry at a location: the entry's
 * `name` for an alias, otherwise the name its path spells. Null when the
 * location is not a package path.
 *
 * The path is read from left to right, as npm nests packages: a
 * `node_modules` segment, then a package name, which is two segments when
 * the first starts with `@` and one otherwise; then the same again for a
 * package nested inside. A segment `node_modules` in the place of a scope or
 * of a name is part of the name: `node_modules/@node_modules/leaf` is
 * `@node_modules/leaf`, and `node_modules/@scope/node_modules` is
 * `@scope/node_modules`.
 */
function lockedName(location, entry) {
  if (entry.name != null) return entry.name;
  const segments = location.split('/');
  let name = null;
  for (let index = 0; index < segments.length; ) {
    if (segments[index] !== MODULES) return null;
    const length = segments[index + 1]?.startsWith('@') ? 2 : 1;
    const parts = segments.slice(index + 1, index + 1 + length);
    if (parts.length !== length || parts.includes('')) return null;
    name = parts.join('/');
    index += 1 + length;
  }
  return name;
}

/**
 * Why the package installed at a lockfile location is not an optional orphan,
 * or null when the three conditions hold.
 */
function optionalOrphanRefusal({ packages, location, manifest }) {
  if (location === '' || !Object.hasOwn(packages, location))
    return 'no lockfile entry at this location';
  const entry = packages[location];
  const name = lockedName(location, entry);
  if (name == null) return 'the lockfile location is not a package path';
  if (manifest?.name !== name || manifest?.version !== entry.version)
    return `installed ${manifest?.name}@${manifest?.version} is not the locked ${name}@${entry.version}`;
  if (entry.optional !== true) return 'the lockfile entry is not optional';
  return null;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
  );
}

function listPackages(tree) {
  const output = [];
  (function collect(node) {
    for (const [name, value] of Object.entries(node.dependencies ?? {})) {
      output.push({
        name,
        version: value.version ?? null,
        problems: value.problems ?? [],
      });
      collect(value);
    }
  })(tree);
  return output;
}

/**
 * Runs the gate on an installed consumer.
 *
 *   consumerDir  the consumer, with its `package-lock.json`
 *   reachable    realpaths of the installed production closure; a package in
 *                it is never removed
 *   npmLs        (extraArgs) => the parsed `npm ls --omit=dev --all --json`
 *
 * Returns the packages of the final tree, those with a problem, and a record
 * of each optional orphan removed.
 */
function qualifyProductionTree({ consumerDir, reachable, npmLs }) {
  const modulesDir = path.join(consumerDir, MODULES);
  const packages =
    readJson(path.join(consumerDir, 'package-lock.json')).packages ?? {};
  let tree = npmLs(['--long']);

  // Why one extraneous package is not an optional orphan, or null.
  function judge(item) {
    if (!inside(modulesDir, item.path))
      return { refusal: 'outside the consumer node_modules' };
    if (!item.problems?.every((problem) => problem.startsWith('extraneous: ')))
      return { refusal: 'npm reports another problem for it' };
    const manifestFile = path.join(item.path, 'package.json');
    if (!fs.existsSync(manifestFile)) return { refusal: 'no package.json' };
    const location = path
      .relative(consumerDir, item.path)
      .split(path.sep)
      .join('/');
    const manifestBytes = fs.readFileSync(manifestFile);
    const manifest = JSON.parse(manifestBytes);
    return {
      refusal: optionalOrphanRefusal({ packages, location, manifest }),
      location,
      version: manifest.version,
      manifestSha256: crypto
        .createHash('sha256')
        .update(manifestBytes)
        .digest('hex'),
    };
  }

  // 1. Every extraneous path npm reports, each judged on its own. Nothing is
  //    deleted yet. A path npm cannot locate blocks every removal.
  const judged = new Map();
  let unlocated = false;
  (function collect(node) {
    for (const [name, item] of Object.entries(node.dependencies ?? {})) {
      if (item.extraneous === true) {
        if (typeof item.path !== 'string' || item.path === '') unlocated = true;
        else if (judged.get(item.path)?.refusal == null)
          judged.set(item.path, { name, path: item.path, ...judge(item) });
      }
      collect(item);
    }
  })(tree);

  // 2. An optional orphan is removed only if no refused extraneous path lies
  //    inside its directory.
  const all = [...judged.values()];
  const refused = all.filter((item) => item.refusal != null);
  const removable = unlocated
    ? []
    : all.filter(
        (item) =>
          item.refusal == null &&
          !refused.some((other) => inside(item.path, other.path)),
      );
  const cleanup = removable.map((item) => {
    const real = fs.realpathSync(item.path);
    assert(
      !reachable.has(real),
      `refusing to remove reachable dependency ${item.name}`,
    );
    return {
      name: item.name,
      version: item.version,
      location: item.location,
      path: real,
      manifestSha256: item.manifestSha256,
      reason:
        'npm reported extraneous; the lockfile entry at this location has the installed name and version and is optional; so is every extraneous package inside its directory; absent from the full production dependency closure',
    };
  });
  for (const item of removable)
    fs.rmSync(item.path, { recursive: true, force: true });

  if (cleanup.length > 0) tree = npmLs([]);
  const listed = listPackages(tree);
  return {
    packages: listed,
    problems: listed.filter((item) => item.problems.length > 0),
    cleanup,
  };
}

module.exports = { lockedName, optionalOrphanRefusal, qualifyProductionTree };
