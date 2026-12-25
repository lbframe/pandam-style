/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { once } from 'node:events';
import { build } from 'vite';
import { pandamstyle } from '../src/index.js';

async function main() {
  const [root, entry, stage, options] = process.argv.slice(2);
  let revision;
  await build({
    configFile: false,
    root,
    logLevel: 'silent',
    plugins: [
      pandamstyle(JSON.parse(options)),
      {
        name: 'hold-publication',
        enforce: 'post',
        moduleParsed(info) {
          if (info.id === entry) revision = info.meta.pandamstyle?.revision;
        },
        writeBundle: {
          order: stage,
          sequential: true,
          async handler() {
            const release = once(process, 'message');
            process.send({ stage, revision });
            await release;
          },
        },
      },
    ],
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
