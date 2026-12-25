/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { startOwnerBridge as start } from '@pandamstyle/compiler/agent';

export function startOwnerBridge(options) {
  const session = Object.create(options.session);
  const key = Object.getOwnPropertySymbols(options.session).find(
    (symbol) => symbol.description === 'pandamstyle.agentSessionHooks',
  );
  const hooks = options.session[key];
  if (typeof hooks?.status !== 'function')
    throw new Error('The held-request fixture needs the real status hook.');
  Object.defineProperty(session, key, {
    value: {
      ...hooks,
      async status(beforeStart) {
        if (fs.existsSync('hold-agent-request')) {
          fs.appendFileSync(
            process.env.PMS_FIXTURE_EVENTS,
            JSON.stringify({ type: 'agent-request-held', pid: process.pid }) +
              '\n',
          );
          // Hold before the Project Service queue so publication can proceed.
          await new Promise(() => {});
        }
        return hooks.status(beforeStart);
      },
    },
  });
  return start({ ...options, session });
}
