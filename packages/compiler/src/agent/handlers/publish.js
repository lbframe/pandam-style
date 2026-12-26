/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  AgentCodes,
  AgentError,
  classifyError,
} from '../../protocol/envelope.js';

/**
 * The write itself failed, and the publisher put the last generation back. The
 * message of the error can name a private path, so only a system code leaves.
 */
const publicationFailed = (error) =>
  new AgentError({
    outcome: 'internal-error',
    code: AgentCodes.INTERNAL,
    reason: 'publication-failed',
    stage: 'execution',
    context: {
      filesystemCode: /^E[A-Z0-9]{1,31}$/.test(error?.code) ? error.code : null,
    },
  });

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
    throw classifyError(value.failure).reason === 'unclassified'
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
