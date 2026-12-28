/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Every diagnostic of an application, warnings and notes included: a Vite build
// prints the errors only.
//
//   node diagnostics.mjs <application> <target profile>

import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function main([root, profile]) {
  const load = (file) => import(pathToFileURL(path.join(root, file)).href);
  process.chdir(root);
  const { createProjectSession } = await load(
    'node_modules/@pandamstyle/compiler/lib/index.mjs',
  );
  const { default: definition } = await load('design.pandamstyle.config.js');
  const session = createProjectSession({
    rootDir: root,
    definition,
    roots: ['./src'],
    outDir: './.pandamstyle',
    targets: { profiles: [profile] },
  });
  try {
    const { revision } = await session.initialize();
    const { diagnostics } = await session.validate(revision);
    console.log(
      JSON.stringify(
        diagnostics.map(
          ({ severity, code, message }) => `${severity} ${code}: ${message}`,
        ),
      ),
    );
  } finally {
    await session.close();
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.stack);
  process.exit(1);
});
