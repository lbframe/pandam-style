/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { AgentCodes, AgentError } from '../../protocol/envelope.js';

/**
 * `session.open` (AG-02.1 §3.10). Only a workspace binding serves it; the
 * dispatch core refuses it on a host binding before this runs. The workspace
 * loads the standalone module itself, so this handler imports no session
 * code (I9).
 */
export async function sessionOpen(ctx) {
  if (ctx.workspace == null)
    throw new AgentError({
      outcome: 'unsupported-capability',
      code: AgentCodes.OPERATION_UNSUPPORTED,
      reason: 'binding',
      stage: 'request',
      capability: 'binding:workspace',
    });
  ctx.beforeStart?.();
  return ctx.workspace.open(ctx.input, {
    view: ctx.view,
    grants: ctx.grants,
    // The request's own ceiling: the budget is what remains above the frame.
    maxResponseBytes: ctx.budget.remaining + ctx.viewLimits.frameMax,
  });
}
