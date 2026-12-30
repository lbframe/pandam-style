/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { isLogicalPath, logicalPath } from './base.js';
import {
  CandidateInputError,
  decodeCandidateData,
  digestCandidateData,
} from './identity.js';
import { createCandidateReadSet, verifyCandidateEvidence } from './read-set.js';

function missing(file) {
  const error = new Error(`No such file or directory: ${file}`);
  error.code = 'ENOENT';
  return error;
}

const kindOf = (kind) => ({
  isFile: () => kind === 'file',
  isDirectory: () => kind === 'directory',
  isSymbolicLink: () => kind === 'link',
});

export function createCandidateProjectView(base, changes, io) {
  const config = decodeCandidateData(base.config);
  if (digestCandidateData(config) !== base.configDigest)
    throw new CandidateInputError('compiler-identity-mismatch');
  const { rootDir } = config;
  const reads = createCandidateReadSet(base, io);
  const overlay = new Map(
    Object.entries({
      ...base.hostSourceOverlays,
      ...reads.preconditions(changes),
    }),
  );
  const pending = new Set(changes.map(({ path: file }) => file));
  const children = new Map();
  for (const [file, text] of overlay) {
    let child = file;
    let kind = text === null ? null : 'file';
    for (;;) {
      const parent = path.posix.dirname(child);
      if (!children.has(parent)) children.set(parent, new Map());
      const entries = children.get(parent);
      const name = path.posix.basename(child);
      if (!entries.has(name) || child === file) entries.set(name, kind);
      if (parent === '.' || kind === null) break;
      child = parent;
      kind = 'directory';
    }
  }
  let refusal;
  const checked =
    (operation) =>
    (...args) => {
      try {
        return operation(...args);
      } catch (error) {
        if (error instanceof CandidateInputError) refusal ??= error;
        throw error;
      }
    };
  const relative = (file) => {
    if (typeof file !== 'string')
      throw new CandidateInputError('provider-unsupported');
    const name = logicalPath(rootDir, path.resolve(file));
    if (name == null) throw new CandidateInputError('outside-root');
    return name;
  };
  const fact = (name) => {
    if (overlay.has(name)) {
      if (overlay.get(name) === null) pending.delete(name);
      return {
        kind: overlay.get(name) === null ? 'absent' : 'file',
        real: name,
      };
    }
    const observed = reads.observe(name);
    if (observed.kind === 'outside')
      throw new CandidateInputError('outside-root', [name]);
    if (
      observed.kind === 'absent' &&
      [...(children.get(name)?.values() ?? [])].some((kind) => kind != null)
    ) {
      return { kind: 'directory', real: name };
    }
    return observed;
  };
  const present = (file) => {
    const entry = fact(relative(file));
    if (entry.kind === 'absent') throw missing(file);
    return entry;
  };
  const realpathSync = checked((file) =>
    path.resolve(rootDir, present(file).real ?? relative(file)),
  );
  realpathSync.native = realpathSync;
  const readSource = checked((file) => {
    const name = relative(file);
    const entry = fact(name);
    if (entry.kind === 'absent') return null;
    if (entry.kind !== 'file')
      throw new CandidateInputError('provider-unsupported', [name]);
    pending.delete(name);
    return overlay.has(name) ? overlay.get(name) : reads.readSource(name);
  });
  const readFile = checked((file) => {
    const name = logicalPath(rootDir, path.resolve(file));
    if (!isLogicalPath(name)) return { reason: 'file-outside' };
    if (!overlay.has(name)) return reads.readFile(name);
    pending.delete(name);
    const text = overlay.get(name);
    return text === null
      ? { reason: 'file-missing' }
      : { real: path.resolve(rootDir, name), bytes: Buffer.from(text) };
  });
  // The text of one path before and after the changes. Null means no file.
  const versions = (name) => ({
    before: Object.hasOwn(base.sources, name) ? reads.readSource(name) : null,
    after: overlay.has(name) ? overlay.get(name) : reads.readSource(name),
  });
  return {
    readSource,
    readFile,
    versions,
    fs: {
      existsSync: checked((file) => fact(relative(file)).kind !== 'absent'),
      statSync: checked((file) => kindOf(present(file).kind)),
      realpathSync,
      readFileSync: checked((file, encoding) => {
        if (encoding !== 'utf8')
          throw new CandidateInputError('provider-unsupported');
        const text = readSource(file);
        if (text === null) throw missing(file);
        return text;
      }),
      readdirSync: checked((file, options) => {
        const name = relative(file);
        if (present(file).kind !== 'directory') throw missing(file);
        const entries = new Map(Object.entries(reads.list(name) ?? {}));
        for (const [child, kind] of children.get(name) ?? []) {
          if (kind === null) {
            entries.delete(child);
            pending.delete(name === '.' ? child : `${name}/${child}`);
          } else if (kind !== 'directory' || !entries.has(child))
            entries.set(child, kind);
        }
        return [...entries].map(([child, kind]) =>
          options?.withFileTypes ? { name: child, ...kindOf(kind) } : child,
        );
      }),
    },
    verifiedEvidence() {
      if (refusal != null) throw refusal;
      const result = reads.evidence();
      const final = verifyCandidateEvidence(rootDir, result.evidence, io);
      if (!final.verified)
        throw new CandidateInputError(final.reason, final.paths);
      return { ...result, unconsumedChanges: [...pending].sort() };
    },
  };
}
