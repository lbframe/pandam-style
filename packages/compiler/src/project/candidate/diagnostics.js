/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { protocolDiagnostic } from '../../protocol/diagnostics-result-v1.js';

export function logicalCandidateDiagnostics(
  diagnostics,
  rootDir,
  realRoot,
  lookupPaths = [],
) {
  const prefixes = [...new Set([rootDir, realRoot, ...lookupPaths])].sort(
    (left, right) => right.length - left.length,
  );
  const replacements = new Map(
    prefixes.map((prefix) => [
      prefix,
      prefix === rootDir || prefix === realRoot
        ? '.'
        : path.relative(rootDir, prefix).split(path.sep).join('/'),
    ]),
  );
  const quoted = prefixes
    .filter((prefix) => path.parse(prefix).root !== prefix)
    .map((prefix) => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const names = new RegExp(
    `(${quoted.join('|')})(?:([/\\\\])|(?=$|[\\s'"\u0060():,;\\]}]))`,
    'g',
  );
  function rewrite(value) {
    if (typeof value === 'string') {
      if (replacements.has(value)) return replacements.get(value);
      if (quoted.length === 0) return value;
      return value.replace(names, (_, name, slash) => {
        const replacement = replacements.get(name);
        return slash === undefined
          ? replacement
          : replacement === '.'
            ? ''
            : `${replacement}/`;
      });
    }
    if (Array.isArray(value)) return value.map(rewrite);
    if (value !== null && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [key, rewrite(child)]),
      );
    return value;
  }
  return diagnostics.map((diagnostic) => {
    const result = protocolDiagnostic(diagnostic, null, { rootDir });
    delete result.candidatesQuery;
    // Session failures carry the worker's own counter even with revision: null.
    delete result.context.revisionId;
    return rewrite(result);
  });
}
