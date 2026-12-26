/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const MAX_FILES = 10_000;
const MAX_BYTES = 256 * 1024 * 1024;

/** The bytes of a file and what the disk says about their last change. */
async function readFile(file, budget, signal) {
  const handle = await fsp.open(
    file,
    // A pipe or a device must not block the host.
    fs.constants.O_RDONLY | fs.constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) throw new Error('Expected a file.');
    budget.files += 1;
    const hash = createHash('sha256');
    const chunk = Buffer.allocUnsafe(65536);
    for (;;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      budget.bytes += bytesRead;
      if (budget.files > MAX_FILES || budget.bytes > MAX_BYTES)
        throw new Error('The inputs exceed their bounds.');
      hash.update(chunk.subarray(0, bytesRead));
    }
    return {
      digest: hash.digest('hex'),
      stamp: [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'),
    };
  } finally {
    await handle.close();
  }
}

const missing = (error) => ['ENOENT', 'ENOTDIR'].includes(error?.code);

/** Sorted, recursive, and without following a link. */
async function walk(root, relative, entries, context) {
  context.signal.throwIfAborted();
  const absolute = path.join(root, relative);
  const stat = await fsp.lstat(absolute);
  if (stat.isDirectory()) {
    const names = (await fsp.readdir(absolute)).sort();
    entries.push([relative, 'directory', String(names.length)]);
    if (entries.length + names.length > 2 * MAX_FILES)
      throw new Error('The inputs exceed their bounds.');
    for (const name of names)
      await walk(root, path.join(relative, name), entries, context);
  } else if (stat.isFile()) {
    const { digest, stamp } = await readFile(
      absolute,
      context.budget,
      context.signal,
    );
    entries.push([relative, 'file', digest, stamp]);
  } else throw new Error('An input is neither a file nor a directory.');
}

/**
 * Reads what a result depends on: the PandamStyle sources of an accepted
 * snapshot, then the declared inputs. `current` is false when a source differs
 * from its revision or an input is absent. `stamp` also changes when the same
 * bytes are written again.
 */
export async function readCheckInputs({ rootDir, sources, inputs, signal }) {
  const budget = { files: 0, bytes: 0 };
  const entries = [];
  let current = true;
  for (const { source, sourceDigest } of sources) {
    try {
      const { digest, stamp } = await readFile(
        path.join(rootDir, source),
        budget,
        signal,
      );
      entries.push([source, 'source', digest, stamp]);
      if (digest !== sourceDigest) current = false;
    } catch (error) {
      if (!missing(error)) throw error;
      entries.push([source, 'missing']);
      current = false;
    }
  }
  for (const input of inputs) {
    try {
      await walk(rootDir, path.normalize(input), entries, { budget, signal });
    } catch (error) {
      if (!missing(error)) throw error;
      entries.push([input, 'missing']);
      current = false;
    }
  }
  return {
    current,
    content: JSON.stringify(entries.map((entry) => entry.slice(0, 3))),
    stamp: JSON.stringify(entries),
  };
}

const programs = new Map();

/** The program that a command starts, and the digest of its file. */
export async function readProgram(command, { rootDir, searchPath, signal }) {
  const candidates = command.includes('/')
    ? [path.resolve(rootDir, command)]
    : searchPath
        .split(path.delimiter)
        .filter((directory) => directory !== '')
        .map((directory) => path.resolve(rootDir, directory, command));
  for (const candidate of candidates) {
    let file;
    try {
      await fsp.access(candidate, fs.constants.X_OK);
      file = await fsp.realpath(candidate);
      if (!(await fsp.stat(file)).isFile()) continue;
    } catch {
      continue;
    }
    const { ino, size, mtimeNs, ctimeNs } = await fsp.stat(file, {
      bigint: true,
    });
    const stamp = [ino, size, mtimeNs, ctimeNs].join(':');
    // A runtime can be a hundred megabytes: read each version of it once.
    let known = programs.get(file);
    if (known?.stamp !== stamp) {
      const budget = { files: 0, bytes: 0 };
      known = await readFile(file, budget, signal);
      programs.set(file, known);
    }
    return { file: candidate, digest: known.digest };
  }
  return null;
}
