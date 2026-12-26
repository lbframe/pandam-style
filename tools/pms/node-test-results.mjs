/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';

/**
 * A `node --test` reporter: one JSON line `[suite, [...blocks, test], status]`
 * for each test without subtests. See `test-results.js`.
 */
export default async function* results(source) {
  const open = new Map();
  for await (const { type, data } of source) {
    if (!['test:start', 'test:pass', 'test:fail'].includes(type)) continue;
    const { file, name, nesting } = data;
    if (file === undefined) continue;
    const titles = open.get(file) ?? [];
    open.set(file, titles);
    if (type === 'test:start') {
      titles.length = nesting;
      titles.push(name);
      continue;
    }
    const status =
      type === 'test:fail'
        ? 'failed'
        : data.skip !== undefined
          ? 'skipped'
          : data.todo !== undefined
            ? 'todo'
            : 'passed';
    const suite = path.relative(process.cwd(), file).split(path.sep).join('/');
    yield JSON.stringify([suite, [...titles.slice(0, nesting), name], status]) +
      '\n';
  }
}
