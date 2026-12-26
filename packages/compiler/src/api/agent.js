/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { startOwnerBridge as startBridge } from '../agent/bridge/server.js';

export { createApplicationCheckCollector } from '../agent/checks.js';
export { declareApplicationChecks } from '../agent/application-checks/declaration.js';

export function startOwnerBridge({
  session,
  host,
  grants,
  candidateLimits,
  watchRoots,
  applySources,
  checks,
  onCheckEvidence,
} = {}) {
  return startBridge({
    session,
    host,
    grants,
    candidateLimits,
    watchRoots,
    applySources,
    checks,
    onCheckEvidence,
  });
}
