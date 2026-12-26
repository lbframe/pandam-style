#!/usr/bin/env node
/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Prints "guarded" when a change needs an independent review, else "fast",
// from .github/guarded-paths.json.
// Usage: node tools/policy/delivery-lane.mjs [base-ref]   (default: origin/main)
//        node tools/policy/delivery-lane.mjs --files a b c
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const { guarded } = JSON.parse(
  readFileSync(
    new URL('../../.github/guarded-paths.json', import.meta.url),
    'utf8',
  ),
);

/** `**` crosses folders, `*` does not. */
const toRegExp = (glob) =>
  new RegExp(
    `^${glob
      .split('**')
      .map((part) =>
        part.replace(/[.+^${}()|[\]\\?]/g, '\\$&').replace(/\*/g, '[^/]*'),
      )
      .join('.*')}$`,
  );

const args = process.argv.slice(2);
const files =
  args[0] === '--files'
    ? args.slice(1)
    : execFileSync(
        'git',
        // Without renames, moving a guarded file still names its old path.
        [
          'diff',
          '--name-only',
          '--no-renames',
          '-z',
          `${args[0] ?? 'origin/main'}...HEAD`,
        ],
        { encoding: 'utf8' },
      )
        .split('\0')
        .filter(Boolean);

const hits = Object.entries(guarded).flatMap(([reason, globs]) => {
  const patterns = globs.map(toRegExp);
  return files
    .filter((file) => patterns.some((pattern) => pattern.test(file)))
    .map((file) => `  ${file}  (${reason})`);
});
console.log([hits.length > 0 ? 'guarded' : 'fast', ...hits].join('\n'));
