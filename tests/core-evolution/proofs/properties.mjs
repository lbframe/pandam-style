/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.2 (#84): each property that an accepted profile requires, what the
// catalogue does with it, and the browser proof that has its name.
//
//   node tests/core-evolution/proofs/properties.mjs
//
// writes `properties.v1.json`. Its `browser` part is measured and stays as it
// is; everything else is derived from it, the registry and the catalogue.
//
//   browser.cases   an engine case (tools/pms/engine-cases.mjs) whose rule
//                   declares the property and changes its computed value, or the
//                   one of a longhand. The CI compares each case with plain CSS.
//   browser.suites  the browser tests that `browser.tests` names.
//   browser.tests   a test that fails when the compiler loses the declaration:
//                   each one was seen to fail that way.

import fs from 'node:fs';
import path from 'node:path';

import { isMain } from '../../../tools/pms/is-main.mjs';
import { admissions, readJson, REGISTRY, REPO } from './catalogue.mjs';

export const PROPERTIES = 'properties.v1.json';

export function deriveProperties(browser, registry = readJson(REGISTRY)) {
  const rows = admissions(registry);
  const own = (name) => {
    if (browser.cases[name] != null) return { case: browser.cases[name] };
    if (browser.tests[name] != null) return { test: browser.tests[name] };
    return null;
  };
  const entries = rows.map(({ name, capability, admission, longhands }) => {
    // A shorthand without a row is written as its longhands, and only so.
    const split = admission.length === 1 && admission[0] === 'longhands';
    const proof =
      own(name) ??
      (split && longhands.every((one) => own(one) != null)
        ? { longhands }
        : null);
    return { name, capability, admission, proof };
  });
  const names = (test) =>
    entries.filter(test).map(({ name, capability }) => ({ name, capability }));
  return {
    entries,
    notAdmitted: names(({ admission }) => admission.length === 0),
    withoutBrowserProof: names(
      ({ admission, proof }) => admission.length > 0 && proof == null,
    ),
  };
}

export function writeProperties(browser) {
  const file = path.join(REPO, 'tests/core-evolution/proofs', PROPERTIES);
  fs.writeFileSync(
    file,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        kind: 'core-evolution-required-properties',
        browser,
        ...deriveProperties(browser),
      },
      null,
      2,
    )}\n`,
  );
}

if (isMain(import.meta.url))
  writeProperties(
    readJson(`tests/core-evolution/proofs/${PROPERTIES}`).browser,
  );
