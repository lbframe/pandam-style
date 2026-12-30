/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import {
  CandidateInputError,
  digestCandidateData,
  decodeCandidateData,
  encodeCandidateData,
  hashCandidateBytes,
  sortedRecord,
} from './identity.js';

export function logicalPath(rootDir, file) {
  const relative = path.relative(rootDir, file);
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return null;
  }
  return relative.split(path.sep).join('/') || '.';
}

export function isLogicalPath(file) {
  return (
    typeof file === 'string' &&
    !file.includes('\0') &&
    (path.sep !== '\\' || (!file.includes('\\') && !file.includes(':'))) &&
    file
      .split('/')
      .every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

// Called only from the owner's queue, with the current validated state. No
// source bytes are retained here, except those already supplied by the host.
export function captureCandidateBase({
  revision,
  designSystem,
  discovery,
  config,
  definition,
  definitionVersion,
  targetsDigest,
  targetResolution,
  babelTargets,
  packageFacts = null,
  sourceHashes,
  hostSourceOverlays,
}) {
  if (definitionVersion == null)
    throw new CandidateInputError('definition-not-serializable');
  const sources = [];
  const overlays = [];
  for (const [file, hash] of sourceHashes) {
    const name = logicalPath(config.rootDir, file);
    if (!isLogicalPath(name))
      throw new CandidateInputError('unsupported-source-path');
    sources.push([name, hash]);
    if (hostSourceOverlays.has(file)) {
      const text = hostSourceOverlays.get(file);
      if (hashCandidateBytes(text) !== hash)
        throw new CandidateInputError('base-diverged', [name]);
      overlays.push([name, text]);
    }
  }
  const encodedConfig = encodeCandidateData(config);
  const sourceRecord = sortedRecord(sources);
  const overlayRecord = sortedRecord(overlays);
  return Object.freeze({
    revision: Object.freeze({ ...revision }),
    designSystem: Object.freeze({ ...designSystem }),
    discovery: Object.freeze({ ...discovery }),
    config: encodedConfig,
    configDigest: digestCandidateData(config),
    definition: encodeCandidateData(definition, { definition: true }),
    definitionVersion,
    targetsDigest,
    targetResolution: encodeCandidateData(targetResolution),
    targetResolutionDigest: digestCandidateData(targetResolution),
    babelTargets,
    babelTargetsDigest: digestCandidateData(babelTargets),
    // CE-10.3: a package can be outside the root, where a check reads nothing.
    ...(packageFacts === null
      ? {}
      : {
          packageFacts: encodeCandidateData(packageFacts),
          packageFactsDigest: digestCandidateData(packageFacts),
        }),
    sources: sourceRecord,
    hostSourceOverlays: overlayRecord,
    sourcesDigest: digestCandidateData([sourceRecord, overlayRecord]),
  });
}

/**
 * The base of a definition candidate (AG-07.1 §3.13): the file that the host
 * names as the definition joins the declared sources. From there its digest is
 * in the evidence and in every check before a write, like that of any source.
 */
export function withDefinitionSource(base, definitionSource) {
  if (definitionSource == null) return base;
  const { path: file, sha256 } = definitionSource;
  if (Object.hasOwn(base.sources, file) && base.sources[file] !== sha256)
    throw new CandidateInputError('base-diverged', [file]);
  const sources = sortedRecord(
    Object.entries({ ...base.sources, [file]: sha256 }),
  );
  return Object.freeze({
    ...base,
    sources,
    sourcesDigest: digestCandidateData([sources, base.hostSourceOverlays]),
    definitionSource: Object.freeze({ path: file, sha256 }),
  });
}

// AG-07.1 §3.4 binds the compiler to the base, before any changes. Only the
// declared identities belong to the digest, not the private storage shape.
export function digestCandidateBase(base, compilerDigest) {
  return digestCandidateData([
    compilerDigest,
    base.revision,
    base.configDigest,
    base.definitionVersion,
    base.targetsDigest,
    base.babelTargetsDigest,
    base.sourcesDigest,
    ...(base.packageFacts === undefined ? [] : [base.packageFactsDigest]),
  ]);
}

// Input is the private, schema-checked operation data. The live base and the
// change list never share a mutable object with the caller.
export function prepareCandidateChanges(base, changes) {
  const { rootDir, outDir } = decodeCandidateData(base.config);
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > 64)
    throw new CandidateInputError('invalid-changes');

  const seen = new Set();
  const prepared = Array.from(changes, (change) => {
    const { kind, path: file, expectedSha256, text, edits } = change ?? {};
    if (
      !isLogicalPath(file) ||
      seen.has(file) ||
      logicalPath(outDir, path.resolve(rootDir, file)) !== null
    ) {
      throw new CandidateInputError('invalid-change-path');
    }
    seen.add(file);
    const exists = Object.hasOwn(base.sources, file);
    if (kind === 'create' && typeof text === 'string') {
      if (exists) throw new CandidateInputError('base-diverged', [file]);
      if (!text.isWellFormed())
        throw new CandidateInputError('invalid-changes', [file]);
      return Object.freeze({ kind, path: file, text });
    }
    if (kind !== 'edit' && kind !== 'delete')
      throw new CandidateInputError('invalid-changes', [file]);
    if (!exists || base.sources[file] !== expectedSha256)
      throw new CandidateInputError('base-diverged', [file]);
    if (kind === 'delete')
      return Object.freeze({ kind, path: file, expectedSha256 });

    if (!Array.isArray(edits) || edits.length === 0)
      throw new CandidateInputError('invalid-edits', [file]);
    let previousEnd = 0;
    const ranges = Array.from(edits, (edit) => {
      const { start, end, text: replacement } = edit ?? {};
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < previousEnd ||
        end < start ||
        typeof replacement !== 'string'
      ) {
        throw new CandidateInputError('invalid-edits', [file]);
      }
      previousEnd = end;
      return Object.freeze({ start, end, text: replacement });
    });
    return Object.freeze({
      kind,
      path: file,
      expectedSha256,
      edits: Object.freeze(ranges),
    });
  });
  return Object.freeze({
    changes: Object.freeze(prepared),
    changeHash: digestCandidateData(prepared),
  });
}

// A source is UTF-8 on disk, so a text with a lone surrogate would be checked
// as one text and written as another. Only the result can tell: edits may
// split a pair that a later edit completes.
export function applyCandidateEdits(source, change) {
  let end = 0;
  let result = '';
  for (const edit of change.edits) {
    if (edit.end > source.length)
      throw new CandidateInputError('invalid-edits', [change.path]);
    result += source.slice(end, edit.start) + edit.text;
    end = edit.end;
  }
  result += source.slice(end);
  if (!result.isWellFormed())
    throw new CandidateInputError('invalid-edits', [change.path]);
  return result;
}
