/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { applyCandidateEdits, isLogicalPath, logicalPath } from './base.js';
import {
  CandidateInputError,
  digestCandidateData,
  decodeCandidateData,
  hashCandidateBytes,
  sortedRecord,
} from './identity.js';

function missing(error) {
  return error?.code === 'ENOENT' || error?.code === 'ENOTDIR';
}

function entryKind(entry) {
  if (entry.isFile()) return 'file';
  if (entry.isDirectory()) return 'directory';
  if (entry.isSymbolicLink()) return 'link';
  return 'other';
}

function sameFact(left, right) {
  return (
    left.kind === right.kind &&
    left.real === right.real &&
    left.sha256 === right.sha256
  );
}

// `io` is the worker's private original read-only filesystem interface.
// Recording and re-verification share this observer.
function observer(rootDir, io) {
  const absolute = (name) => {
    if (name !== '.' && !isLogicalPath(name))
      throw new CandidateInputError('outside-root', [name]);
    return path.resolve(rootDir, name);
  };
  function observe(name) {
    const file = absolute(name);
    try {
      const realFile = io.realpathSync.native(file);
      const real = logicalPath(rootDir, realFile);
      if (real === null) return { kind: 'outside' };
      const kind = entryKind(io.statSync(realFile));
      return kind === 'file' || kind === 'directory'
        ? { kind, real }
        : { kind };
    } catch (error) {
      if (missing(error)) return { kind: 'absent' };
      throw new CandidateInputError('provider-unsupported', [name]);
    }
  }
  function read(name, fact) {
    const file = absolute(fact.real);
    let fd;
    try {
      const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = io.constants;
      fd = io.openSync(file, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
      const opened = io.fstatSync(fd, { bigint: true });
      if (!opened.isFile())
        throw new CandidateInputError('base-diverged', [name]);
      if (
        process.platform === 'linux' &&
        io.realpathSync.native(`/proc/self/fd/${fd}`) !== file
      ) {
        throw new CandidateInputError('base-diverged', [name]);
      }
      if (!sameFact(fact, observe(name)))
        throw new CandidateInputError('base-diverged', [name]);
      const current = io.statSync(file, { bigint: true });
      if (opened.dev !== current.dev || opened.ino !== current.ino)
        throw new CandidateInputError('base-diverged', [name]);
      const bytes = io.readFileSync(fd);
      return { bytes, fact: { ...fact, sha256: hashCandidateBytes(bytes) } };
    } catch (error) {
      if (error instanceof CandidateInputError) throw error;
      if (missing(error) || error?.code === 'ELOOP')
        throw new CandidateInputError('base-diverged', [name]);
      throw new CandidateInputError('provider-unsupported', [name]);
    } finally {
      if (fd !== undefined) io.closeSync(fd);
    }
  }
  function list(name, fact) {
    try {
      const entries = io
        .readdirSync(absolute(fact.real), { withFileTypes: true })
        .map((entry) => [entry.name, entryKind(entry)]);
      if (!sameFact(fact, observe(name)))
        throw new CandidateInputError('base-diverged', [name]);
      return sortedRecord(entries);
    } catch (error) {
      if (error instanceof CandidateInputError) throw error;
      if (missing(error))
        throw new CandidateInputError('base-diverged', [name]);
      throw new CandidateInputError('provider-unsupported', [name]);
    }
  }
  return { observe, read, list };
}

function requiredEntries(base) {
  const directories = new Map();
  for (const file of Object.keys(base.sources)) {
    if (Object.hasOwn(base.hostSourceOverlays, file)) continue;
    const parts = file.split('/');
    let parent = '.';
    for (const [index, name] of parts.entries()) {
      if (!directories.has(parent)) directories.set(parent, new Map());
      const entries = directories.get(parent);
      if (!entries.has(name)) {
        entries.set(name, {
          kind: index === parts.length - 1 ? 'file' : 'directory',
          witness: file,
        });
      }
      parent = parent === '.' ? name : `${parent}/${name}`;
    }
  }
  return directories;
}

export function createCandidateReadSet(base, io) {
  const { rootDir, outDir } = decodeCandidateData(base.config);
  const disk = observer(rootDir, io);
  const required = requiredEntries(base);
  const facts = new Map();
  const listings = new Map();
  const texts = new Map();
  function checkFactLimit() {
    if (facts.size + listings.size >= 20_000)
      throw new CandidateInputError('snapshot-limit');
  }
  const insideOutput = (real) =>
    logicalPath(outDir, path.resolve(rootDir, real)) !== null;
  const diskSource = (name) =>
    Object.hasOwn(base.sources, name) &&
    !Object.hasOwn(base.hostSourceOverlays, name);
  const diverged = (name) => {
    throw new CandidateInputError('base-diverged', [name]);
  };
  const observe = (name) => {
    if (!facts.has(name)) {
      checkFactLimit();
      const fact = disk.observe(name);
      if (diskSource(name) && (fact.kind !== 'file' || insideOutput(fact.real)))
        diverged(name);
      if (required.has(name) && fact.kind !== 'directory') {
        diverged(required.get(name).values().next().value.witness);
      }
      facts.set(name, Object.freeze(fact));
    }
    return facts.get(name);
  };
  function readSource(name) {
    if (Object.hasOwn(base.hostSourceOverlays, name))
      return base.hostSourceOverlays[name];
    if (texts.has(name)) return texts.get(name);
    const fact = observe(name);
    if (fact.kind === 'outside')
      throw new CandidateInputError('outside-root', [name]);
    if (!diskSource(name)) {
      throw new CandidateInputError('undeclared', [name]);
    }
    const { bytes, fact: observed } = disk.read(name, fact);
    if (observed.sha256 !== base.sources[name]) diverged(name);
    const text = bytes.toString('utf8');
    facts.set(name, Object.freeze(observed));
    texts.set(name, text);
    return text;
  }
  // CE-09.2: a file that the definition names. It is no source: its bytes are
  // read once and join the evidence, so the owner checks them again.
  function readFile(name) {
    const fact = observe(name);
    if (fact.kind === 'outside') return { reason: 'file-outside' };
    if (fact.kind === 'absent') return { reason: 'file-missing' };
    if (fact.kind !== 'file') return { reason: 'file-regular' };
    const { bytes, fact: observed } = disk.read(name, fact);
    facts.set(name, Object.freeze(observed));
    return { real: path.resolve(rootDir, fact.real), bytes };
  }
  function list(name) {
    if (listings.has(name)) return listings.get(name);
    const fact = observe(name);
    if (fact.kind === 'outside')
      throw new CandidateInputError('outside-root', [name]);
    if (fact.kind !== 'directory') return null;
    const entries = disk.list(name, fact);
    for (const [entry, { kind, witness }] of required.get(name) ?? []) {
      if (!Object.hasOwn(entries, entry)) diverged(witness);
      const observed =
        entries[entry] === 'link'
          ? observe(name === '.' ? entry : `${name}/${entry}`).kind
          : entries[entry];
      if (observed !== kind) diverged(witness);
    }
    checkFactLimit();
    listings.set(name, entries);
    return entries;
  }
  function preconditions(changes) {
    const overlay = new Map();
    for (const change of changes) {
      const name = change.path;
      if (change.kind === 'create') {
        for (
          let parent = path.posix.dirname(name);
          ;
          parent = path.posix.dirname(parent)
        ) {
          const fact = observe(parent);
          if (
            fact.kind !== 'absent' &&
            (fact.kind !== 'directory' || insideOutput(fact.real))
          )
            diverged(name);
          if (parent === '.') break;
        }
        if (observe(name).kind !== 'absent') diverged(name);
        overlay.set(name, change.text);
      } else {
        const text = readSource(name);
        overlay.set(
          name,
          change.kind === 'delete' ? null : applyCandidateEdits(text, change),
        );
      }
    }
    return sortedRecord(overlay);
  }
  function evidence() {
    const record = Object.freeze({
      facts: sortedRecord(facts),
      listings: sortedRecord(
        [...listings].map(([name, entries]) => [
          name,
          digestCandidateData(entries),
        ]),
      ),
    });
    return Object.freeze({
      evidence: record,
      evidenceDigest: digestCandidateData(record),
    });
  }
  return Object.freeze({
    observe,
    list,
    readSource,
    readFile,
    preconditions,
    evidence,
  });
}

// Used after the run. Callers must discard a verdict on either divergence or
// an observation error. An absent path is compared like any positive fact.
export function verifyCandidateEvidence(rootDir, evidence, io) {
  const disk = observer(rootDir, io);
  const paths = new Set();
  const verify = (name, check) => {
    try {
      if (!check()) paths.add(name);
    } catch (error) {
      if (error.reason !== 'base-diverged') throw error;
      paths.add(name);
    }
  };
  for (const [name, expected] of Object.entries(evidence.facts)) {
    verify(name, () => {
      const current = disk.observe(name);
      const { sha256: digest, ...stat } = expected;
      if (!sameFact(stat, current)) return false;
      return (
        digest === undefined || disk.read(name, current).fact.sha256 === digest
      );
    });
  }
  for (const [name, expected] of Object.entries(evidence.listings)) {
    verify(name, () => {
      const current = disk.observe(name);
      return (
        current.kind === 'directory' &&
        sameFact(evidence.facts[name], current) &&
        digestCandidateData(disk.list(name, current)) === expected
      );
    });
  }
  return paths.size === 0
    ? Object.freeze({ verified: true })
    : Object.freeze({
        verified: false,
        reason: 'base-diverged',
        paths: Object.freeze([...paths].sort()),
      });
}
