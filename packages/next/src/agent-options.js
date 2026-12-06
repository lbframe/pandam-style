/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import transport from './transport-client.cjs';

export function validateTurbopackAgent(agent) {
  if (agent === undefined || agent === false) return;
  if (
    agent != null &&
    typeof agent === 'object' &&
    Reflect.ownKeys(agent).length === 1 &&
    Object.hasOwn(agent, 'grants') &&
    Array.isArray(agent.grants) &&
    agent.grants.length === 1 &&
    agent.grants[0] === 'consult'
  )
    return;
  throw transport.transportError(
    'PMS_UNSUPPORTED_FEATURE',
    "Turbopack agent must be false or { grants: ['consult'] }.",
  );
}
