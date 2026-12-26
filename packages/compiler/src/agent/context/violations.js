/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Counts of the diagnostics located in a page file. A diagnostic of the
 * definition has no page, and its presence can depend on a private token, so
 * it is not counted: `check` reports it under its own rules (§3.10, rule 7).
 */
export function violationCounts(stubs, items) {
  if (stubs === null) return { state: 'not-validated' };
  const located = stubs.filter(({ file }) => file !== undefined);
  return {
    state: 'listed',
    total: located.length,
    errors: located.filter(({ severity }) => severity === 'error').length,
    inScope: items.filter(({ section }) => section === 'violation').length,
  };
}

/** The violations of a task, by diagnostic index, with how each was reached. */
export function violationsInScope(stubs, diagnostics, scope) {
  const selected = new Map();
  if (stubs === null) return selected;
  const whole = new Set(scope.files);
  for (const { index, severity, file, line } of stubs) {
    if (severity !== 'error' || file === undefined) continue;
    const inRegion = ({ file: region, start, end }) =>
      scope.names[region.index] === file &&
      (line === undefined || (start.line <= line && line <= end.line));
    if (whole.has(file) || scope.regions.some(inRegion))
      selected.set(index, 'scope');
  }
  for (const { index } of diagnostics) selected.set(index, 'diagnostic-input');
  return selected;
}
