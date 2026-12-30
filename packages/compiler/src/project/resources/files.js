/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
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

// ------------------------------------------------------------- packages ---

const PACKAGE_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
const PACKAGE_VERSION =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const MAX_MODULES = 512;
const TYPESCRIPT = new Set(['.ts', '.mts']);

/** The name and version of a `package.json`, null without a name. */
function identityOf(bytes) {
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    return { reason: 'package-json' };
  }
  if (value === null || typeof value !== 'object')
    return { reason: 'package-json' };
  // A `package.json` that only gives the type of its modules.
  if (!Object.hasOwn(value, 'name')) return null;
  const { name, version } = value;
  return typeof name === 'string' &&
    name.length <= 214 &&
    PACKAGE_NAME.test(name) &&
    typeof version === 'string' &&
    version.length <= 128 &&
    PACKAGE_VERSION.test(version)
    ? { name, version }
    : { reason: 'package-json' };
}

/** The files that a module imports by a relative path. */
function relativeImports(bytes, file) {
  if (path.extname(file) === '.json') return [];
  let body;
  try {
    ({ body } = parse(bytes.toString('utf8'), {
      sourceType: 'module',
      plugins: TYPESCRIPT.has(path.extname(file)) ? ['typescript'] : [],
    }).program);
  } catch {
    // The host refuses the module when it loads it.
    return [];
  }
  return body
    .map(({ source }) => source?.value)
    .filter((name) => typeof name === 'string' && /^\.\.?\//.test(name))
    .map((name) => path.resolve(path.dirname(file), name));
}

/**
 * `definitionFile` is the module of the definition, whose directory the paths
 * start from. `read` replaces the disk in an isolated check, `known` has the
 * facts of the packages there, and `previous` is the reader of the build before.
 */
export function createResourceFiles(
  { rootDir, outDir, definitionFile },
  { read = null, known = null, previous = null } = {},
) {
  const records = new Map();
  // CE-10.3: the packages by address, and the files that make each of them:
  // `package.json`, and the modules of one that is not installed.
  const packages = new Map();
  const parts = new Map();
  const facts = known ?? (read == null ? null : { packages: {}, files: {} });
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

  function load(file, place = null) {
    count('resource_file_reads');
    if (read == null) {
      realRoot ??= real(rootDir);
      realOut ??= real(outDir);
    }
    const found =
      read == null ? readFile(file, place?.root ?? realRoot) : read(file);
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

  const moved = (file, { state, settled, sha256, reason, place }) => {
    if (read != null) return false;
    if (settled && stateNow(file) === state) return false;
    const now = load(file, place);
    return now.sha256 !== sha256 || now.reason !== reason;
  };

  /** One file of a package itself: what is read of it, `facts`, and its state. */
  function part(file, root, role, factsOf) {
    const kept = earlier?.part(file);
    if (kept != null) {
      parts.set(file, kept);
      return kept;
    }
    count('package_file_reads');
    const found = readFile(file, root);
    const record = { file, root, role, reason: found.reason };
    if (found.reason === undefined) {
      const { bytes, state, settled } = found;
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      Object.assign(record, { state, settled, sha256 }, factsOf(bytes));
    }
    parts.set(file, record);
    return record;
  }

  const readManifest = (file, root) =>
    part(file, root, 'version', (bytes) => ({ identity: identityOf(bytes) }));

  function readPlace(url) {
    let file;
    try {
      if (typeof url !== 'string' || !url.startsWith('file:'))
        return { reason: 'package-url' };
      file = fs.realpathSync.native(fileURLToPath(url));
    } catch {
      return { reason: 'package-url' };
    }
    realRoot ??= real(rootDir);
    const directory = path.dirname(file);
    for (let root = directory; ; root = path.dirname(root)) {
      // The project is no package of its own, nor is what is above it.
      if (
        path.basename(root) === 'node_modules' ||
        root === path.dirname(root) ||
        inside(root, realRoot)
      )
        return { reason: 'package-json' };
      const manifest = path.join(root, 'package.json');
      if (!fs.existsSync(manifest)) continue;
      const { identity, reason } = readManifest(manifest, root);
      if (reason !== undefined) return { reason: 'package-json' };
      if (identity === null) continue;
      if (identity.reason !== undefined) return identity;
      const place = Object.freeze({ root, directory });
      followLink(identity.name, root);
      // An installed package changes with its version. Another one is a source.
      if (!root.split(path.sep).includes('node_modules'))
        followModules(file, root);
      return { ...identity, place };
    }
  }

  /**
   * The entry of `node_modules` that led to a package. An install can point it
   * at another directory, and leave this one as it is.
   */
  function followLink(name, root) {
    for (let from = base; ; from = path.dirname(from)) {
      const file = path.join(from, 'node_modules', name, 'package.json');
      if (fs.existsSync(file)) {
        if (real(path.dirname(file)) === root) readManifest(file, root);
        return;
      }
      if (from === path.dirname(from)) return;
    }
  }

  function followModules(entry, root) {
    const pending = [entry];
    for (let count = 0; pending.length > 0 && count < MAX_MODULES; ) {
      const file = pending.pop();
      if (parts.has(file) || !inside(root, file)) continue;
      count += 1;
      const { imports } = part(file, root, 'module', (bytes) => ({
        imports: relativeImports(bytes, file),
      }));
      pending.push(...(imports ?? []));
    }
  }

  const partMoved = ({ file, root, state, settled, sha256, reason }) => {
    if (settled && stateNow(file) === state) return false;
    const now = readFile(file, root);
    return (
      now.reason !== reason ||
      (reason === undefined &&
        createHash('sha256').update(now.bytes).digest('hex') !== sha256)
    );
  };
  /** Why the host loads the definition again: a version, an edit, or null. */
  const packageChange = () => {
    const roles = new Set(
      [...parts.values()].filter(partMoved).map(({ role }) => role),
    );
    return roles.has('version')
      ? 'version'
      : roles.has('module')
        ? 'module'
        : null;
  };

  return Object.freeze({
    /**
     * The facts of a file, by the path that the definition writes. `place` is
     * the one of the package that wrote it.
     */
    file(relative, place = null) {
      const file = path.resolve(place?.directory ?? base, relative);
      if (place !== null && facts !== null)
        return facts.files[file] ?? { reason: 'file-missing' };
      const key = place === null ? file : `${place.root}\0${file}`;
      if (!records.has(key))
        records.set(key, {
          ...(earlier?.kept(key) ?? load(file, place)),
          file,
          place,
        });
      return records.get(key);
    },
    /** The identity and the place of the package whose module is at `url`. */
    package(url) {
      if (facts !== null)
        return facts.packages[url] ?? { reason: 'package-url' };
      if (!packages.has(url)) packages.set(url, readPlace(url));
      return packages.get(url);
    },
    /** The facts of the packages, for a check that cannot read their files. */
    packageFacts: () =>
      packages.size === 0
        ? null
        : {
            packages: Object.fromEntries(packages),
            files: Object.fromEntries(
              [...records.values()]
                .filter(({ place }) => place != null)
                .map(({ file, reason, sha256, type, name, mime }) => [
                  file,
                  reason === undefined
                    ? { sha256, type, name, mime }
                    : { reason },
                ]),
            ),
          },
    part(file) {
      const record = parts.get(file);
      return record?.settled === true && stateNow(file) === record.state
        ? record
        : null;
    },
    /** The build of this reader has ended: it needs no reader before it. */
    done() {
      earlier = null;
    },
    /** The record of a file that has not moved, or null. */
    kept(key) {
      const record = records.get(key);
      return record?.settled === true && stateNow(record.file) === record.state
        ? record
        : null;
    },
    /** Whether a file is not the one that this build saw. */
    changed: () =>
      [...records.values()].some((record) => moved(record.file, record)) ||
      packageChange() !== null,
    packageChange,
    /** What the host watches to load the definition again. */
    packageFiles: () => [...parts.keys()],
    /** The files that this build named, found or not. */
    paths: () => [...new Set([...records.values()].map(({ file }) => file))],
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
