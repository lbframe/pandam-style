/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** #564: the heap of a host after 200 edits of a module of the definition. */

import fs from 'node:fs';
import path from 'node:path';
import { createDefinitionLoader } from '@pandamstyle/compiler/host';

const directory = process.argv[2];
const write = (index) =>
  fs.writeFileSync(
    path.join(directory, 'scale.js'),
    `export const gap = ${index};\n// ${String(index).padEnd(100_000, '-')}\n`,
  );
const loader = createDefinitionLoader(path.join(directory, 'system.js'));
const used = () => {
  globalThis.gc();
  return process.memoryUsage().heapUsed;
};
async function main() {
  write(0);
  await loader.update();
  const before = used();
  for (let index = 1; index <= 200; index += 1) {
    write(index);
    if ((await loader.update())?.gap !== index)
      throw new Error(`edit ${index}`);
  }
  console.log(
    JSON.stringify({
      heap: used() - before,
      evaluations: fs.readFileSync(path.join(directory, 'count'), 'utf8')
        .length,
    }),
  );
}

void main();
