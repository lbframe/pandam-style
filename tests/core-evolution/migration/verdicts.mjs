/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The verdicts of the page comparison that the judge of the corpus leaves open:
// they compare a build with its reference (CE-14.2). Each one is a function of
// what was measured, so that check-record.mjs gives it again without a browser.

import {
  INDICATOR_MIN_PIXELS,
  TOLERANCE,
  expectedSubjects,
  judge,
  requiredResults,
} from '../reference-judge.mjs';

const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= TOLERANCE);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const BUILD_KINDS = {
  // The boundary of the element is painted, on both pages.
  forcedColorsVisible: ({ boundaryPixels: { reference, migrated } }) =>
    Math.min(reference, migrated) >= INDICATOR_MIN_PIXELS,
  // `served` is the page before its scripts, where it has some.
  sameBoxAsReference: ({ reference, migrated, served }) =>
    near(reference, migrated) && near(served ?? migrated, migrated),
  computedUnchanged: ({ reference, migrated, served }) =>
    same(reference, migrated) && same(served ?? migrated, migrated),
  accepted: ({ diagnostics }) => diagnostics.length === 0,
  withdrawnItemsNamed: (items) => items.every((i) => i.refused && i.named),
  // A negative row withdraws one item: the build must not be accepted.
  acceptedWithout: ({ refused }) => !refused,
  rejectedWithout: ({ refused, named, acceptedWith }) =>
    refused && named && acceptedWith,
  declarationsEquivalent: ({ different }) => different.length === 0,
  noExtraEffect: ({ extra }) => extra.length === 0,
  routeRulesOnlyInRoute: ({ onFirstDocument }) => onFirstDocument.length === 0,
};

/** The verdict of one result, or undefined for a kind that nobody knows. */
export function verdictOf(kind, target, measured, html) {
  if (BUILD_KINDS[kind] != null) return BUILD_KINDS[kind](measured);
  const wanted = new Map(requiredResults(target.expect));
  if (!wanted.has(kind)) return undefined;
  return judge(
    kind,
    wanted.get(kind),
    measured,
    expectedSubjects(kind, target, html),
  );
}

export const result = (kind, measured) => ({
  kind,
  ok: BUILD_KINDS[kind](measured),
  measured,
});

/** What a migrated page may leave different from its reference, by name. */
export const ALLOWED = [
  {
    id: 'drag-regions',
    why: 'the corpus wants the web build to refuse what only Electron has',
    // Chromium 159 computes `window-drag` for `-webkit-app-region`.
    styles: ({ page, profile, property }) =>
      page === 'app-shell' &&
      profile === 'web' &&
      /^(-webkit-app-region|app-region|window-drag)$/.test(property),
  },
  {
    id: 'user-select-prefix',
    why: 'WebKit reads only `-webkit-user-select`, which the compiler writes beside `user-select` and the reference does not have: there the migrated page does what both ask for',
    styles: ({ engine, property }) =>
      /^webkit/.test(engine) && property === '-webkit-user-select',
  },
  {
    id: 'mask-copy',
    why: 'the stylesheet names a copy of the image of the mask, made from its bytes, and the page shows the image itself: the same bytes have two addresses',
    loads: ({ page, count }) => page === 'svg-media' && count === 2,
  },
];

/** The rows of the computed styles that no entry of `ALLOWED` names. */
export const unexplainedStyles = (where, rows) =>
  rows.filter(
    ({ property }) => !ALLOWED.some((a) => a.styles?.({ ...where, property })),
  );

const KINDS = ['stylesheet', 'image', 'font'];

/**
 * What is wrong in the loads of one document: `reference` and `migrated` are
 * the answers that the browser got, `paint` the times of the migrated page.
 */
export function loadProblems(page, { reference, migrated, paint, steps }) {
  const problems = [];
  const asked = new Map();
  for (const { address, status, other } of migrated) {
    asked.set(address, (asked.get(address) ?? 0) + 1);
    if (status !== 200) problems.push(`${address}: ${status}`);
    if (other) problems.push(`${address}: another origin`);
  }
  for (const [address, count] of asked)
    if (count > 1) problems.push(`${address}: loaded ${count} times`);
  for (const kind of KINDS) {
    const bytes = (list) =>
      new Set(list.filter((r) => r.kind === kind).map((r) => r.sha256));
    const [want, got] = [bytes(reference), bytes(migrated)];
    if (kind === 'stylesheet') {
      if (got.size !== Math.min(1, want.size))
        problems.push(`${got.size} stylesheets`);
      continue;
    }
    for (const one of want)
      if (!got.has(one)) problems.push(`a ${kind} of the reference is missing`);
    for (const one of got)
      if (!want.has(one)) problems.push(`a ${kind} that the reference has not`);
    for (const one of got) {
      const count = new Set(
        migrated.filter((r) => r.sha256 === one).map((r) => r.address),
      ).size;
      if (count > 1 && !ALLOWED.some((a) => a.loads?.({ page, count })))
        problems.push(`the same ${kind} has ${count} addresses`);
    }
  }
  if (!(paint.styled <= paint.first))
    problems.push(
      `painted at ${paint.first} ms, before the stylesheet, at ${paint.styled} ms`,
    );
  if (paint.rules === 0) problems.push('the stylesheet has no rule');
  if (steps != null && !steps.every((one) => one.sameSheet))
    problems.push('the stylesheet is another one after a navigation');
  return problems;
}

/** What is wrong when React takes the page that the server rendered. */
export function hydrationProblems({ server, routes, console: messages }) {
  const problems = messages.map((text) => `console: ${text}`);
  if (!server.sameAsStatic)
    problems.push('the server does not give the document that was judged');
  for (const { document, elements, different } of routes) {
    if (elements === 0) problems.push(`${document}: no element`);
    for (const { element, before, after } of different)
      problems.push(
        `${document}: the class of ${element} was ${before}, is ${after}`,
      );
  }
  return problems;
}
