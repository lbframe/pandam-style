/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { host, waitFor } from './owner-fixture.mjs';

async function main() {
  const [root] = process.argv.slice(2);
  const run = await host({ root }, 'development');
  const { server } = await run.instance.startDevServer();
  try {
    const compiled = await waitFor(
      () => run.events.find(({ kind }) => kind === 'settled'),
      'the first dev compilation',
    );
    process.send(compiled.revision);
  } catch (error) {
    await server.close();
    throw error;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
