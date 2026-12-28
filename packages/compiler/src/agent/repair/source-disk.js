/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  digestCandidateData,
  hashCandidateBytes,
} from '../../project/candidate/identity.js';
import { createSourceWriteAdapter } from './source-write-adapter.js';

const digestOf = (file) => hashCandidateBytes(fs.readFileSync(file));

function has(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

// Gives a file its name back, unless the name was taken in the meantime. A
// link never replaces: what a program saved there since is newer. When the
// system refuses the link, a rename does it: a source must not stay without its
// name.
function giveBack(place, target) {
  try {
    fs.linkSync(place, target);
  } catch (error) {
    if (error.code !== 'EEXIST' && !has(target)) {
      fs.renameSync(place, target);
      return;
    }
  }
  fs.unlinkSync(place);
}

// Renames whatever `target` is at this instant, and only then looks at it. A
// check before the rename would leave a moment for a save to be lost.
function take(target, place, expected) {
  fs.renameSync(target, place);
  if (digestOf(place) === expected) return true;
  giveBack(place, target);
  return false;
}

/** The private directory of one project's source transactions. */
export function sourceStoreDirectory(outDir) {
  return path.join(
    path.dirname(outDir),
    `.${path.basename(outDir)}.pms-source`,
  );
}

/**
 * The disk store of a development host, where editors take no lease. The
 * replaced file is renamed away before it is checked, and the new one gets its
 * name through a link, which fails on an existing name. So no save made
 * before, between or after the steps is overwritten.
 *
 * Every step is synchronous, so only the death of the process can cut it. The
 * path is then missing and its file is `held`, in the store directory.
 * restoreSource puts it back, and the journal calls it before it observes. When
 * the name is taken by then, the held file stays there as `kept-<id>`.
 *
 * Returns null when `create` is false and no transaction was ever recorded.
 */
export function openSourceDisk({ rootDir, outDir }, { create }) {
  const directory = sourceStoreDirectory(outDir);
  if (create) fs.mkdirSync(directory, { mode: 0o700, recursive: true });
  else if (!has(directory)) return null;
  const store = fs.lstatSync(directory);
  if (!store.isDirectory())
    throw new Error('pandamstyle: unqualified source write adapter');
  const next = path.join(directory, 'next');
  const held = path.join(directory, 'held');
  const late = path.join(directory, 'late');
  const probe = path.join(directory, 'probe');

  const resolve = (name) => {
    const target = path.join(rootDir, ...name.split('/'));
    // The parent stays when the file itself is gone.
    const parent = path.dirname(target);
    if (fs.realpathSync.native(parent) !== parent)
      throw new Error('pandamstyle: a source path resolves elsewhere');
    return target;
  };

  // Some filesystems, such as exFAT, have no hard links. That must be known
  // before a source moves.
  function canLink() {
    fs.rmSync(next, { force: true });
    fs.rmSync(probe, { force: true });
    fs.writeFileSync(next, '', { flag: 'wx', mode: 0o600 });
    try {
      fs.linkSync(next, probe);
      return true;
    } catch {
      return false;
    } finally {
      fs.rmSync(next, { force: true });
      fs.rmSync(probe, { force: true });
    }
  }

  // Ends a replacement: true when the new file has the name. A program that had
  // the old file open can have written into it after the check. Its text wins.
  function settle(target, before, after) {
    const installed = digestOf(held) === before;
    if (!installed && take(target, late, after)) {
      fs.unlinkSync(late);
      giveBack(held, target);
    } else {
      fs.unlinkSync(held);
    }
    return installed;
  }

  return createSourceWriteAdapter({
    file: path.join(directory, 'journal.json'),
    scope: digestCandidateData(['pandamstyle-source', rootDir]),
    writerCoverage: 'compare-and-swap',
    readDigest(name) {
      try {
        return digestOf(resolve(name));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    identifySource(name) {
      // A file held by an earlier transaction would be lost. Only a removed
      // journal can leave one here.
      if (has(held)) throw new Error('pandamstyle: a source file is held');
      const entry = fs.lstatSync(resolve(name), {
        bigint: true,
        throwIfNoEntry: false,
      });
      // A second name of the file would keep the old text, and a file of
      // another filesystem cannot be renamed into the store.
      return entry?.isFile() &&
        entry.nlink === 1n &&
        entry.dev === BigInt(store.dev) &&
        canLink()
        ? `${entry.dev}:${entry.ino}`
        : null;
    },
    replaceSource(name, content, before) {
      const target = resolve(name);
      const { mode } = fs.lstatSync(target);
      fs.rmSync(next, { force: true });
      fs.writeFileSync(next, content, { flag: 'wx', mode: 0o600 });
      fs.chmodSync(next, mode & 0o777);
      try {
        if (!take(target, held, before)) return 'conflict';
        try {
          fs.linkSync(next, target);
        } catch (error) {
          giveBack(held, target);
          if (error.code !== 'EEXIST') throw error;
          return 'conflict';
        }
        return settle(target, before, hashCandidateBytes(content))
          ? undefined
          : 'conflict';
      } finally {
        fs.rmSync(next, { force: true });
      }
    },
    restoreSource(name, before, after) {
      if (has(held)) {
        const target = resolve(name);
        if (!has(target)) giveBack(held, target);
        else if (digestOf(target) === after) settle(target, before, after);
        else if (digestOf(target) === digestOf(held)) fs.unlinkSync(held);
        // Another text took the name since. What is held may exist nowhere else.
        else fs.renameSync(held, path.join(directory, `kept-${randomUUID()}`));
      }
      fs.rmSync(next, { force: true });
    },
  });
}
