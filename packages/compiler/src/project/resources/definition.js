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
import { Codes, PmsError } from '../../protocol/diagnostics.js';
import { decodeCandidateData } from '../candidate/identity.js';
import { digestOf } from './digest.js';

/**
 * PandamStyle - the definition of a host whose files change (CE-10.3, #564).
 *
 * The definition is all the files that its evaluation loaded. Node keeps each
 * module that a process imported, so a host that follows edits has it loaded in
 * a worker, whose memory goes with it: `update`.
 *
 * A host that loads once imports its definition as before. When that one names
 * packages, their modules can be older than their files, so it is loaded once
 * more in a worker: `fresh`. Without packages there is no other cost.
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

// No worker starts with the option of a host that runs as `node --eval`.
const SCRIPT_OPTIONS = process.execArgv.some((option) =>
  option.startsWith('--input-type'),
)
  ? { execArgv: [] }
  : {};

/** What the worker answers: the definition or its fault, and the files. */
function askWorker(workerData) {
  return new Promise((resolve) => {
    // The first load of a host says what the module prints.
    const quiet = !workerData.follow;
    const worker = new Worker(
      new URL('./definition-worker.mjs', import.meta.url),
      { workerData, stdout: quiet, stderr: quiet, ...SCRIPT_OPTIONS },
    );
    const answer = {};
    worker.once('message', (message) => {
      Object.assign(answer, message);
      void worker.terminate();
    });
    // What the module threw later than its evaluation.
    worker.once('error', (error) => {
      answer.message = String(error?.message ?? error);
    });
    worker.once('exit', () => resolve(answer));
  });
}

/** The definition of an answer. A fault names the file that holds it. */
function definitionOf({ definition, diagnostics, message, place }) {
  if (definition !== undefined) return decodeCandidateData(definition);
  if (diagnostics !== undefined) throw new PmsError(diagnostics);
  const error = new Error(
    (message ?? 'The module of the definition ended.') +
      (place == null
        ? ''
        : ` (${[place.file, ...(place.line == null ? [] : [place.line])].join(':')})`),
  );
  if (place != null) error.file = place.file;
  throw error;
}

/** One loader belongs to one owner of a session. `file` is the definition. */
export function createDefinitionLoader(file) {
  const entry = path.resolve(file);
  const url = pathToFileURL(entry).href;
  const seen = new Map();
  let started = 0;
  // Of the last `update`: each file, and the refusal. Before one, nothing.
  let own = new Map();
  let state = null;

  function begin() {
    // Before the load: an edit in between is a move after it.
    started = Date.now();
    for (const known of seen.keys()) seen.set(known, stampOf(known).id);
  }

  function packageMoved(name) {
    const { id, changed } = stampOf(name);
    // One that changed since the load began is moved until the next load.
    if (!seen.has(name))
      seen.set(name, changed >= started - TICK_MS ? MOVED : id);
    return seen.get(name) !== id;
  }

  function ownMoved(name, record) {
    const { id, changed } = stampOf(name);
    if (id !== null && id === record.verified && record.digest !== undefined)
      return false;
    if (digestOf(name) !== record.digest) return true;
    // What repairs a refusal can be outside of these files, such as an
    // installation, so each save of one of them asks again.
    if (state?.error != null && id !== record.id) return true;
    // A write in the same step of the clock would leave the same stamp.
    if (changed < Date.now() - TICK_MS) record.verified = id;
    return false;
  }

  function moved(packageFiles) {
    let result = false;
    // The list of the last `update` has the digest of what was loaded.
    for (const name of packageFiles)
      if (!own.has(name) && packageMoved(name)) result = true;
    for (const [name, record] of own) if (ownMoved(name, record)) result = true;
    return result;
  }

  function take(files) {
    const next = new Map([[entry, digestOf(entry)]]);
    for (const [name, digest] of files)
      if (name === entry || !name.split(path.sep).includes('node_modules'))
        next.set(name, digest);
    own = new Map(
      [...next].map(([name, digest]) => [
        name,
        { digest, id: stampOf(name).id, verified: null },
      ]),
    );
  }

  return Object.freeze({
    /** `definition` as the host loaded it, with its packages as they are now. */
    async fresh(definition) {
      // Also without packages: the ones of an earlier load can still be asked for.
      begin();
      if (!namesPackages(definition)) return definition;
      return definitionOf(await askWorker({ url, follow: false }));
    },
    /**
     * The definition when one of its files moved since the last call, and at the
     * first call. Otherwise undefined, or the refusal that stands.
     */
    async update(packageFiles = []) {
      if (state !== null && !moved(packageFiles)) {
        if (state.error != null) throw state.error;
        return undefined;
      }
      const first = state === null;
      begin();
      state = null;
      try {
        const answer = await askWorker({ url, follow: true, first });
        take(
          answer.files ?? [...own.keys()].map((name) => [name, digestOf(name)]),
        );
        const definition = definitionOf(answer);
        state = { error: null };
        return definition;
      } catch (error) {
        state = { error };
        throw error;
      }
    },
    /** The session refused the definition of the last `update`. */
    refused(error) {
      const stale = error?.diagnostics?.some(
        ({ code }) => code === Codes.STALE_REVISION,
      );
      state = { error };
      // Another revision came first, and the session has not judged this one.
      if (stale) for (const record of own.values()) record.digest = undefined;
    },
    /** The files of the last `update`, the definition first, missing ones too. */
    files: () => [...own.keys()],
    /** Whether a file is not the one of the last load. */
    moved,
  });
}

/**
 * Calls `onChange` after a change of the files of a definition: its modules and
 * the ones of its packages, missing ones too. Bundlers do not watch
 * `node_modules`, and an install replaces a directory, so the directory above
 * the one of each package is watched as well.
 */
export function watchPackages(onChange, { delayMs = 60 } = {}) {
  const watchers = new Map();
  let followed = [];
  let timer = null;
  let closed = false;
  const changed = () => {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      // A directory that came back has no watcher yet. A file that it got
      // before this one is a change that `onChange` finds.
      follow(followed);
      onChange();
    }, delayMs);
    timer.unref?.();
  };
  const close = (directory) => {
    watchers.get(directory)?.close();
    watchers.delete(directory);
  };
  // The names that matter in each directory: other files of it change too.
  function namesIn(files) {
    const wanted = new Map();
    const want = (entry) => {
      const directory = path.dirname(entry);
      if (directory === entry) return;
      if (!wanted.has(directory))
        // The system reports the end of a directory with its own name.
        wanted.set(directory, new Set([path.basename(directory)]));
      wanted.get(directory).add(path.basename(entry));
      // One that is not there comes with a change of the one above.
      if (stampOf(directory).id === null) want(directory);
    };
    for (const file of files) {
      want(file);
      if (path.basename(file) === 'package.json') want(path.dirname(file));
    }
    return wanted;
  }
  function follow(files) {
    if (closed) return;
    followed = [...files];
    const wanted = namesIn(followed);
    for (const directory of [...watchers.keys()])
      if (!wanted.has(directory)) close(directory);
    for (const [directory, names] of wanted) {
      // A directory that an install replaced has a watcher of the old one.
      const { id } = stampOf(directory);
      const inode = id?.split(':', 2).join(':') ?? null;
      const known = watchers.get(directory);
      if (known?.inode === inode) {
        if (known) known.names = names;
        continue;
      }
      close(directory);
      if (inode === null) continue;
      try {
        const entry = { inode, names, close: () => watcher.close() };
        const watcher = fs.watch(
          directory,
          { persistent: false },
          (_event, name) => {
            if (name == null || entry.names.has(String(name))) changed();
          },
        );
        watcher.on('error', () => close(directory));
        watchers.set(directory, entry);
      } catch {
        // The next revision asks for the state of the files anyway.
      }
    }
  }
  return Object.freeze({
    follow,
    close() {
      closed = true;
      clearTimeout(timer);
      for (const directory of [...watchers.keys()]) close(directory);
    },
  });
}
