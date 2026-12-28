/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkTypes } from '../check-types.mjs';

// Each fault is put back into the file that had it, or that has its class now.
const FAULTS = [
  {
    title: 'a name that nothing declares',
    file: 'packages/vite/src/index.js',
    from: 'export function pandamstyle(options = {}) {',
    to: 'export function pandamstyle(options = {}) {\n  invalidateProjectModules();',
    rule: 'TS2304',
    says: 'invalidateProjectModules',
  },
  {
    title: 'a diagnostic without the rule that the author has to satisfy',
    file: 'packages/compiler/src/design-system/registry/index.js',
    from: 'export function ',
    to: "diagnostic({ code: Codes.UNKNOWN_TOKEN, phase: 'x', message: 'x' });\nexport function ",
    rule: 'TS2345',
    says: "Property 'rule' is missing",
  },
  {
    title: 'a code that is not in the public table',
    file: 'packages/compiler/src/design-system/registry/index.js',
    from: 'export function ',
    to: "diagnostic({ code: 'PMS_NOT_LISTED', phase: 'x', message: 'x', rule: 'x' });\nexport function ",
    rule: 'TS2322',
    says: 'PMS_NOT_LISTED',
  },
  {
    title: 'a release that nobody awaits',
    file: 'packages/compiler/src/agent/bridge/server.js',
    from: 'await binding.dispose();',
    to: 'binding.dispose();',
    rule: 'floating-promise',
    says: 'rejection',
  },
];

const read = (file) =>
  readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
const files = [...new Set(FAULTS.map(({ file }) => file))];
const overlay = new Map(files.map((file) => [file, read(file)]));
for (const { file, from, to } of FAULTS) {
  const text = overlay.get(file);
  assert(text.includes(from), `${file} no longer contains ${from}`);
  // The last one, so that two faults of one file do not meet.
  const at = text.lastIndexOf(from);
  overlay.set(file, text.slice(0, at) + to + text.slice(at + from.length));
}

test('the sources have no finding', () => {
  assert.deepEqual(checkTypes({ files }), []);
});

const found = checkTypes({ files, overlay });
for (const { title, file, rule, says } of FAULTS)
  test(`${title} is reported`, () => {
    assert(
      found.some(
        (finding) =>
          finding.file === file &&
          finding.rule === rule &&
          finding.message.includes(says),
      ),
      JSON.stringify(found, null, 2),
    );
  });
