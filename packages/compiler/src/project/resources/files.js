/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_FILE_BYTES,
  MIME,
  typeOfBytes,
} from '../../design-system/policy/url-domains';
import { withoutStrings } from '../../engine/ordering/rule-text';
import { count } from '../../observability/metrics';

/**
 * PandamStyle - the files that a definition names (CE-09.2).
 *
 * One reader belongs to one build of the design system. It keeps the bytes that
 * the build saw, so a publication never reads a file again, and the state of
 * each file, so the next revision knows whether one moved. Nothing is read
 * before a resource names a file.
 */

const inside = (parent, target) => {
  const relative = path.relative(parent, target);
  return (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
};

// A file changed this shortly before its read can change again within one tick
// of the clock of the file system, with the same size.
const SETTLED_MS = 2000;

const stateOf = (stat) =>
  [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');

/** `{ real, bytes, state, settled }` of a file of the project, or `{ reason }`. */
function readFile(file, realRoot) {
  let fd;
  try {
    const real = fs.realpathSync.native(file);
    if (!inside(realRoot, real)) return { reason: 'file-outside' };
    // A pipe would block the open.
    if (!fs.statSync(real).isFile()) return { reason: 'file-regular' };
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
    fd = fs.openSync(real, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
    const stat = fs.fstatSync(fd, { bigint: true });
    if (!stat.isFile()) return { reason: 'file-regular' };
    // The descriptor is the authority: a directory of the path can have become
    // a link since.
    const opened =
      process.platform === 'linux'
        ? fs.realpathSync.native(`/proc/self/fd/${fd}`)
        : fs.realpathSync.native(file);
    if (!inside(realRoot, opened)) return { reason: 'file-outside' };
    if (stat.size > BigInt(MAX_FILE_BYTES)) return { reason: 'file-size' };
    const bytes = fs.readFileSync(fd);
    return {
      real: opened,
      bytes,
      state: stateOf(stat),
      settled: Date.now() - Number(stat.ctimeMs) > SETTLED_MS,
    };
  } catch (error) {
    return {
      reason: ['ENOENT', 'ENOTDIR'].includes(error?.code)
        ? 'file-missing'
        : 'file-unreadable',
    };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function stateNow(file) {
  try {
    return stateOf(fs.statSync(file, { bigint: true }));
  } catch {
    return null;
  }
}

/**
 * `definitionFile` is the module of the definition, whose directory the paths
 * start from. `read` replaces the disk in an isolated check, and `previous` is
 * the reader of the build before.
 */
export function createResourceFiles(
  { rootDir, outDir, definitionFile },
  { read = null, previous = null } = {},
) {
  const records = new Map();
  // The build of `previous` has ended, accepted or not: no chain of readers.
  previous?.done();
  let earlier = previous;
  let realRoot = null;
  let realOut = null;
  const real = (directory) => {
    try {
      return fs.realpathSync.native(directory);
    } catch {
      return path.resolve(directory);
    }
  };
  const base =
    definitionFile == null
      ? path.resolve(rootDir)
      : path.dirname(path.resolve(rootDir, definitionFile));

  function load(file) {
    count('resource_file_reads');
    if (read == null) {
      realRoot ??= real(rootDir);
      realOut ??= real(outDir);
    }
    const found = read == null ? readFile(file, realRoot) : read(file);
    if (found.reason !== undefined) return found;
    if (inside(realOut ?? path.resolve(outDir), found.real))
      return { reason: 'file-output' };
    const { bytes, state, settled } = found;
    if (bytes.length > MAX_FILE_BYTES) return { reason: 'file-size' };
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const type = typeOfBytes(bytes);
    return {
      state,
      settled,
      sha256,
      type,
      name: `assets/${sha256.slice(0, 20)}.${type}`,
      bytes,
      mime: MIME[type],
    };
  }

  const moved = (file, { state, settled, sha256, reason }) => {
    if (read != null) return false;
    if (settled && stateNow(file) === state) return false;
    const now = load(file);
    return now.sha256 !== sha256 || now.reason !== reason;
  };

  return Object.freeze({
    /** The facts of a file, by the path that the definition writes. */
    file(relative) {
      const file = path.resolve(base, relative);
      if (!records.has(file))
        records.set(file, earlier?.kept(file) ?? load(file));
      return records.get(file);
    },
    /** The build of this reader has ended: it needs no reader before it. */
    done() {
      earlier = null;
    },
    /** The record of a file that has not moved, or null. */
    kept(file) {
      const record = records.get(file);
      return record?.settled === true && stateNow(file) === record.state
        ? record
        : null;
    },
    /** Whether a file is not the one that this build saw. */
    changed: () => [...records].some(([file, record]) => moved(file, record)),
    /** The files that this build named, found or not. */
    paths: () => [...records.keys()],
    /** The files with these names, for a stylesheet or a host. */
    named(names) {
      const byName = new Map();
      for (const record of records.values())
        if (names.has(record.name)) byName.set(record.name, record);
      return [...byName.values()]
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map(({ name, sha256, type, mime, bytes }) => ({
          file: name,
          type,
          mime,
          sha256,
          content: bytes,
        }));
    },
  });
}

const FACE = '@font-face{';

/** The font faces of a stylesheet, and the text around them. */
function facesOf(css) {
  const marks = withoutStrings(css);
  const places = { font: '', image: '' };
  let from = 0;
  for (let at; (at = marks.indexOf(FACE, from)) >= 0; ) {
    const end = marks.indexOf('}', at) + 1;
    places.image += css.slice(from, at);
    places.font += css.slice(at, end);
    from = end;
  }
  places.image += css.slice(from);
  return places;
}

/** What the stylesheet `css` loads of the sources of the design system. */
export function sheetLoads(designSystem, css) {
  const { sources = [], files } = designSystem;
  if (sources.length === 0) return null;
  // An address without a type can be a font and an image: its place says which.
  const isShared = ({ text, family }) =>
    sources.some((other) => other.text === text && other.family !== family);
  let places = null;
  const used = sources.filter((source) => {
    if (!css.includes(source.text)) return false;
    if (source.name !== null || !isShared(source)) return true;
    places ??= facesOf(css);
    return places[source.family].includes(source.text);
  });
  if (used.length === 0) return null;
  const loads = {};
  for (const family of ['font', 'image']) {
    const own = used.filter((source) => source.family === family);
    if (own.length === 0) continue;
    const origins = own.map(({ origin }) => origin).filter((origin) => origin);
    loads[family] = {
      self: own.some(({ origin }) => origin === null),
      origins: [...new Set(origins)].sort(),
    };
  }
  const names = new Set(used.flatMap(({ name }) => name ?? []));
  return { loads, assets: names.size === 0 ? [] : files.named(names) };
}
