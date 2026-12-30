/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { types } from 'node:util';
import { Worker } from 'node:worker_threads';
import { PmsError } from '../../protocol/diagnostics.js';
import { decodeCandidateData } from '../candidate/identity.js';

/**
 * PandamStyle - the definition of a host whose packages change (CE-10.3).
 *
 * A host imports its definition as before. When that one names packages, their
 * modules can be older than their files, so it is loaded once more in a worker.
 * A definition without packages has no worker, no watcher and no other cost.
 */

/** Whether a value names packages. It runs no code of a definition. */
const namesPackages = (definition) =>
  definition !== null &&
  typeof definition === 'object' &&
  !types.isProxy(definition) &&
  Object.getOwnPropertyDescriptor(definition, 'packages')?.value !== undefined;

function stampOf(file) {
  try {
    const { dev, ino, size, mtimeNs, ctimeNs, ctimeMs } = fs.statSync(file, {
      bigint: true,
    });
    return {
      id: [dev, ino, size, mtimeNs, ctimeNs].join(':'),
      changed: Number(ctimeMs),
    };
  } catch {
    return { id: null, changed: 0 };
  }
}

// The clock of a file system goes in steps.
const TICK_MS = 20;
const MOVED = Symbol('moved');

function loadInWorker(url) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL('./definition-worker.mjs', import.meta.url),
      // The first load of the host has said what the module prints.
      { workerData: { url }, stdout: true, stderr: true },
    );
    let answer = null;
    worker.once('message', (message) => {
      answer = message;
      void worker.terminate();
    });
    worker.once('error', reject);
    worker.once('exit', () => {
      if (answer?.definition !== undefined)
        resolve(decodeCandidateData(answer.definition));
      else if (answer?.diagnostics !== undefined)
        reject(new PmsError(answer.diagnostics));
      else
        reject(
          new Error(answer?.message ?? 'The module of the definition ended.'),
        );
    });
  });
}

/** One loader belongs to one owner of a session. `file` is the definition. */
export function createDefinitionLoader(file) {
  const seen = new Map();
  let started = 0;
  return Object.freeze({
    /** `definition` as the host loaded it, with its packages as they are now. */
    async fresh(definition) {
      if (!namesPackages(definition)) return definition;
      // Before the load: an edit in between is a move after it.
      started = Date.now();
      for (const known of seen.keys()) seen.set(known, stampOf(known).id);
      return loadInWorker(pathToFileURL(path.resolve(file)).href);
    },
    /** Whether one of `packageFiles` is not the file of the last load. */
    moved(packageFiles) {
      let result = false;
      for (const name of packageFiles) {
        const { id, changed } = stampOf(name);
        // One that changed since the load began is moved until the next load.
        if (!seen.has(name))
          seen.set(name, changed >= started - TICK_MS ? MOVED : id);
        if (seen.get(name) !== id) result = true;
      }
      return result;
    },
  });
}

/**
 * Calls `onChange` after a change of the files of packages. Bundlers do not
 * watch `node_modules`, and an install replaces a directory, so the directory
 * above the one of each file is watched as well.
 */
export function watchPackages(onChange, { delayMs = 60 } = {}) {
  const watchers = new Map();
  let timer = null;
  let closed = false;
  const changed = () => {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(onChange, delayMs);
    timer.unref?.();
  };
  const close = (directory) => {
    watchers.get(directory)?.close();
    watchers.delete(directory);
  };
  return Object.freeze({
    follow(packageFiles) {
      if (closed) return;
      const wanted = new Set();
      for (const file of packageFiles) {
        const directory = path.dirname(file);
        wanted.add(directory);
        if (path.basename(file) === 'package.json')
          wanted.add(path.dirname(directory));
      }
      for (const directory of [...watchers.keys()])
        if (!wanted.has(directory)) close(directory);
      for (const directory of wanted) {
        // A directory that an install replaced has a watcher of the old one.
        const { id } = stampOf(directory);
        const inode = id?.split(':', 2).join(':') ?? null;
        if (watchers.get(directory)?.inode === inode) continue;
        close(directory);
        if (inode === null) continue;
        try {
          const watcher = fs.watch(directory, { persistent: false }, changed);
          watcher.on('error', () => close(directory));
          watchers.set(directory, { inode, close: () => watcher.close() });
        } catch {
          // The next revision asks for the state of the files anyway.
        }
      }
    },
    close() {
      closed = true;
      clearTimeout(timer);
      for (const directory of [...watchers.keys()]) close(directory);
    },
  });
}
