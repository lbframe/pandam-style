/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { AgentCodes, AgentError } from '../../protocol/envelope.js';

/**
 * `session.close` (AG-10.1). Only a workspace binding serves it: it ends a
 * standalone session that this workspace opened, and no session of a host.
 */
export async function sessionClose(ctx) {
  if (ctx.workspace == null)
    throw new AgentError({
      outcome: 'unsupported-capability',
      code: AgentCodes.OPERATION_UNSUPPORTED,
      reason: 'binding',
      stage: 'request',
      capability: 'binding:workspace',
    });
  ctx.beforeStart?.();
  return ctx.workspace.close(ctx.input);
}
