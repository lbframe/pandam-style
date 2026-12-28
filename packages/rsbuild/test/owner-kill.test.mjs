/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import test from 'node:test';
import { KILLS, qualifyKill } from '../../../tools/pms/dev-kill.mjs';

// AG-10.1: a real Rsbuild server, killed during an apply and started again.
for (const kill of KILLS)
  test(
    `the owner is killed ${kill.name}: the next one answers for it`,
    { skip: process.platform !== 'linux', timeout: 60000 },
    (t) => qualifyKill(t, 'rsbuild', kill),
  );
