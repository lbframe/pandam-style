/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { startOwnerBridge as start } from '@pandamstyle/compiler/agent';

// Hold the real result after all entries exist and before the adapter commits.
export function startOwnerBridge(options) {
  const registration = start(options);
  if (process.env.PMS_FIXTURE_K4 !== '1') return registration;
  const held = registration.then((result) => {
    if (!result.started)
      throw new Error('The K4 fixture did not start a bridge.');
    fs.appendFileSync(
      process.env.PMS_FIXTURE_EVENTS,
      JSON.stringify({ type: 'k4', pid: process.pid, name: result.name }) +
        '\n',
    );
    return new Promise(() => {});
  });
  held.withdraw = () => registration.withdraw();
  return held;
}
