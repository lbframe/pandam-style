/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { host } from './owner-fixture.mjs';

async function main() {
  const [root, stage] = process.argv.slice(2);
  const run = await host({ root }, 'production', {
    setup(api) {
      api.onAfterBuild({
        order: stage,
        async handler() {
          const revision = run.events.find(
            ({ kind }) => kind === 'transform',
          ).revision;
          process.send({ stage, revision });
          await new Promise(() => {});
        },
      });
    },
  });
  await run.instance.build();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
