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
// package is removed from this disposable consumer only if all of these hold:
//
//   1. the lockfile has an entry at exactly its `node_modules/...` location;
//   2. the installed manifest's name and version are that entry's (an npm
//      alias carries the real name in the entry's `name`);
//   3. that entry has `"optional": true`.
//
// Every other extraneous package stays, and so stays a problem of the gate.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MODULES = 'node_modules/';

/** The package name the lockfile gives the entry at a location. */
function lockedName(location, entry) {
  return (
    entry.name ?? location.slice(location.lastIndexOf(MODULES) + MODULES.length)
  );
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
    relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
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
  const modulesDir = path.join(consumerDir, 'node_modules');
  const packages =
    readJson(path.join(consumerDir, 'package-lock.json')).packages ?? {};
  const cleanup = [];
  let tree = npmLs(['--long']);
  (function clean(node) {
    for (const [name, item] of Object.entries(node.dependencies ?? {})) {
      const manifestFile =
        item.extraneous === true &&
        item.problems?.every((problem) => problem.startsWith('extraneous: ')) &&
        item.path &&
        inside(modulesDir, item.path)
          ? path.join(item.path, 'package.json')
          : null;
      if (manifestFile == null || !fs.existsSync(manifestFile)) {
        clean(item);
        continue;
      }
      const location = path
        .relative(consumerDir, item.path)
        .split(path.sep)
        .join('/');
      const manifestBytes = fs.readFileSync(manifestFile);
      const manifest = JSON.parse(manifestBytes);
      if (optionalOrphanRefusal({ packages, location, manifest }) != null) {
        clean(item);
        continue;
      }
      const real = fs.realpathSync(item.path);
      assert(
        !reachable.has(real),
        `refusing to remove reachable dependency ${name}`,
      );
      cleanup.push({
        name,
        version: manifest.version,
        location,
        path: real,
        manifestSha256: crypto
          .createHash('sha256')
          .update(manifestBytes)
          .digest('hex'),
        reason:
          'npm reported extraneous; the lockfile entry at this location has the installed name and version and is optional; absent from the full production dependency closure',
      });
      fs.rmSync(item.path, { recursive: true, force: true });
    }
  })(tree);
  if (cleanup.length > 0) tree = npmLs([]);
  const listed = listPackages(tree);
  return {
    packages: listed,
    problems: listed.filter((item) => item.problems.length > 0),
    cleanup,
  };
}

module.exports = { lockedName, optionalOrphanRefusal, qualifyProductionTree };
