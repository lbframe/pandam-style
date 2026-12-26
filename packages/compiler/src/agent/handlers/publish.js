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

/**
 * The write itself failed, and the publisher put the last generation back. The
 * message of a system error can name a private path, so only its code leaves.
 * The project is valid: the refusal of an output (`PMS_INVALID_OUTPUT`) is not a
 * validation error here, and its closed reason leaves as `outputReason`.
 */
function publicationFailed(error) {
  const refusal = error?.diagnostics?.[0]?.context;
  const code = refusal == null ? error?.code : refusal.filesystemCode;
  return new AgentError({
    outcome: 'internal-error',
    code: AgentCodes.INTERNAL,
    reason: 'publication-failed',
    stage: 'execution',
    context: {
      outputReason: refusal?.reason ?? null,
      filesystemCode: /^E[A-Z0-9]{1,31}$/.test(code) ? code : null,
    },
  });
}

/**
 * `publish` (AG-02.5 §5.8): the one-shot build of a project without a host.
 * The dispatch path refuses a session that a host owns before this runs.
 */
export async function publish(ctx) {
  const { input, view, hooks } = ctx;
  let step;
  try {
    step = await hooks.publish(input.rev, ctx.beforeStart);
  } catch (error) {
    const classified = classifyError(error);
    if (classified.reason !== 'revision-invalid') throw error;
    return {
      classified: { ...classified, precondition: 'revision-valid' },
      references: [{ operation: 'check', view, input: { rev: input.rev } }],
    };
  }
  const { identities, value } = step;
  if (value.failure != null) {
    // A fault that has a contract of its own keeps it.
    throw value.failure.diagnostics?.[0]?.code === Codes.INVALID_OUTPUT ||
      classifyError(value.failure).reason === 'unclassified'
      ? publicationFailed(value.failure)
      : value.failure;
  }
  return {
    identities,
    result: {
      generationId: value.receipt.generationId,
      artifactDigest: value.receipt.artifactDigest,
      identities: {
        revision: identities.revision,
        designSystem: identities.designSystem,
      },
    },
  };
}
