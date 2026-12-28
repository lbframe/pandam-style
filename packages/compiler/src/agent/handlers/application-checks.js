/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Codes } from '../../protocol/diagnostics.js';
import {
  AgentCodes,
  AgentError,
  classifyError,
} from '../../protocol/envelope.js';

// reason -> [outcome, step]. A reason that is not here is about the tool.
const answers = {
  'check-not-declared': ['invalid-input', 'list-checks'],
  'checks-not-configured': ['unsupported-capability', 'report'],
  'check-busy': ['limit-exceeded', 'retry-later'],
  'check-deadline': ['limit-exceeded', 'report'],
  'stale-revision': ['stale-revision', 'check-revision'],
  'stale-generation': ['stale-revision', 'run-again'],
  'stale-inputs': ['stale-revision', 'run-again'],
  'stale-environment': ['stale-revision', 'run-again'],
  'accepted-snapshot-unavailable': ['constraint-violation', 'check-revision'],
  'check-inputs-unverified': ['constraint-violation', 'check-revision'],
  'check-failed': ['constraint-violation', 'edit-source'],
  cancelled: ['cancelled', 'retry-later'],
  revoked: ['denied-access', 'attach-again'],
};
const codes = {
  'invalid-input': AgentCodes.INVALID_REQUEST,
  'unsupported-capability': AgentCodes.OPERATION_UNSUPPORTED,
  'limit-exceeded': AgentCodes.LIMIT_EXCEEDED,
  'stale-revision': Codes.STALE_REVISION,
  'constraint-violation': AgentCodes.CHECK_NOT_PASSED,
  cancelled: AgentCodes.CANCELLED,
  'denied-access': AgentCodes.ACCESS_DENIED,
};

const listed = (ctx) => ctx.binding.declaredChecks.list();

/** `checks.list`: the IDs and kinds that the project declares. */
export async function checksList(ctx) {
  const { identities } = await ctx.hooks.status(ctx.beforeStart);
  const { kind } = ctx.input;
  return {
    identities,
    result: {
      checks: listed(ctx).filter(
        (check) => kind === undefined || check.kind === kind,
      ),
    },
  };
}

/**
 * `checks.run`: one declared check on the current revision. The envelope is a
 * success only for the verdict `pass`, so a consumer that reads the outcome or
 * the exit status alone never takes another answer for one.
 */
export async function checksRun(ctx) {
  const { rev, checkId } = ctx.input;
  await ctx.hooks.applicationCheck(rev, ctx.beforeStart);
  const result = await ctx.binding.declaredChecks.run(
    { checkId, revision: rev },
    { capability: ctx.capability, signal: ctx.signal },
  );
  const { identities } = await ctx.hooks.candidateFinish(() => null);
  const { reason } = result;
  if (reason == null)
    return { identities, result: { ...result, next: [{ step: 'continue' }] } };
  // Any other reason is about the tool or its report, which the project owns.
  const [outcome, step] = Object.hasOwn(answers, reason)
    ? answers[reason]
    : ['constraint-violation', 'report'];
  return {
    identities,
    classified: classifyError(
      new AgentError({
        outcome,
        code: codes[outcome],
        reason,
        stage: 'execution',
        capability: outcome === 'denied-access' ? 'grant:run-checks' : null,
      }),
    ),
    result: { ...result, next: [{ step }] },
  };
}
