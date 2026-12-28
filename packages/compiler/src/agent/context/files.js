/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { rejectRequest } from '../handlers/pages.js';

const fileIndex = (index) => ({ kind: 'file-index', index });
const none = () => ({ kind: 'none' });

export function contextImportOf(projection, usage, index) {
  const file = projection.files?.[index];
  const fact = projection.imports?.get(file);
  if (fact === undefined) return undefined;
  const { sourceDigest, edges, module } = fact;
  if (edges === undefined || !usage?.isObserved(file))
    return { file, sourceDigest, designSystem: { state: 'unknown' } };
  return {
    file,
    sourceDigest,
    designSystem:
      module === null
        ? { state: 'not-imported' }
        : { state: 'imported', module },
    edges,
  };
}

function classify(entries, select, indexOf) {
  const resolved = [];
  const unresolved = [];
  const ordinals = [];
  entries.forEach((entry, ordinal) => {
    const index = indexOf(select(entry));
    if (index === undefined) {
      unresolved.push(entry);
      ordinals.push(ordinal);
    } else {
      resolved.push({ entry, index });
    }
  });
  return {
    resolved,
    unresolved,
    counts: {
      given: entries.length,
      resolved: resolved.length,
      unresolved: ordinals,
    },
  };
}

function mergeRegions(regions) {
  regions.sort(
    (a, b) =>
      a.index - b.index ||
      a.entry.start.line - b.entry.start.line ||
      a.entry.end.line - b.entry.end.line,
  );
  const merged = [];
  for (const {
    index,
    entry: { start, end },
  } of regions) {
    const previous = merged.at(-1);
    if (previous?.file.index === index && start.line - previous.end.line <= 1) {
      if (end.line > previous.end.line) previous.end = end;
    } else {
      merged.push({ file: fileIndex(index), start, end });
    }
  }
  return merged;
}

/** The resolved files, whole or by line range, that a violation can be in. */
const scopeOf = (names, files, regions) => ({
  names,
  files: [...new Set(files.resolved.map(({ index }) => names[index]))].sort(),
  regions,
});

export function resolveFileScope(names, task) {
  const byName = new Map(names.map((name, index) => [name, index]));
  const indexOf = (selector) => {
    if (selector.kind === 'file-index') {
      if (selector.index >= names.length)
        throw rejectRequest('index-out-of-range');
      return selector.index;
    }
    return selector.kind === 'file' ? byName.get(selector.file) : undefined;
  };
  const files = classify(task.files ?? [], (file) => file, indexOf);
  const regions = classify(
    task.regions ?? [],
    (region) => region.file,
    indexOf,
  );
  const ranges = mergeRegions(regions.resolved);
  const canonical = { ...task };
  if (task.files !== undefined) {
    const indexes = [...new Set(files.resolved.map(({ index }) => index))].sort(
      (a, b) => a - b,
    );
    canonical.files = [
      ...indexes.map(fileIndex),
      ...files.unresolved.map(none),
    ];
  }
  if (task.regions !== undefined) {
    canonical.regions = [
      ...ranges,
      ...regions.unresolved.map(({ start, end }) => ({
        file: none(),
        start,
        end,
      })),
    ];
  }
  return {
    task: canonical,
    scope: scopeOf(names, files, ranges),
    indexes: [
      ...new Set(
        [...files.resolved, ...regions.resolved].map(({ index }) => index),
      ),
    ].sort((a, b) => a - b),
    inputs: {
      files: files.counts,
      regions: { ...regions.counts, grain: 'file' },
    },
  };
}
