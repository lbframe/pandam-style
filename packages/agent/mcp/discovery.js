/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  AGENT_PROTOCOL_VERSION,
  createWorkspaceBinding,
} from '@pandamstyle/compiler/agent/client';

function assertCompatibleLengths(schema) {
  // The compiler counts JSON UTF-8 bytes. A JSON Schema character minimum
  // above one could reject an input the compiler accepts before it reaches us.
  if (schema.minLength > 1)
    throw new TypeError(
      'An MCP input schema requires a byte length projection.',
    );
  for (const child of Object.values(schema.properties ?? {}))
    assertCompatibleLengths(child);
  for (const child of schema.oneOf ?? []) assertCompatibleLengths(child);
  if (schema.items != null) assertCompatibleLengths(schema.items);
}

function describeTool(operation) {
  const { name, summary, requires, preconditions, effects, retry, input } =
    operation;
  assertCompatibleLengths(input);
  const declaredEffects = effects.map(({ kind, detail, grant }) => {
    const effect = detail == null ? kind : `${kind}:${detail}`;
    return grant == null ? effect : `${effect} (grant ${grant})`;
  });
  return {
    name,
    description: [
      summary,
      `Requires grant ${requires.grant ?? 'none'}, binding ${requires.binding}, revision ${requires.revision}.`,
      ...(preconditions.length === 0
        ? []
        : [
            `Preconditions are ${preconditions.map(({ id }) => id).join(', ')}.`,
          ]),
      `Effects are ${declaredEffects.join(', ')}.`,
      `Retry policy is ${retry.policy}, with idempotent=${retry.idempotent}.`,
      `Cancellation is ${operation.cancellation}.`,
      `Views are ${operation.views.join(', ')}.`,
    ].join(' '),
    inputSchema: input,
    annotations: {
      readOnlyHint:
        (requires.grant == null || requires.grant === 'consult') &&
        // Even a consult operation can declare conditional lifecycle effects.
        !effects.some(({ grant }) => grant != null),
      idempotentHint: retry.idempotent,
      openWorldHint: false,
    },
  };
}

/**
 * Project tool definitions from a fresh local SDK binding. Nothing attaches
 * this binding, so owner answers and project content cannot shape the list.
 * The schema describes operation input. Transport frame fields belong to the
 * later call adapter.
 */
export async function loadMcpTools(projectDir) {
  const binding = createWorkspaceBinding({ projectDir });
  try {
    const tools = [];
    let input = {};
    for (;;) {
      const response = await binding.dispatch({
        operation: 'protocol.operations',
        protocolVersion: AGENT_PROTOCOL_VERSION,
        view: 'detail',
        input,
      });
      if (response.outcome !== 'success' || response.withheld.length !== 0)
        throw new Error('The local operation catalog is incomplete.');
      for (const operation of response.result.page.records) {
        if (
          operation.status === 'implemented' &&
          !operation.effects.some(({ kind }) => kind === 'executes-config')
        )
          tools.push(describeTool(operation));
      }
      if (!response.page.truncated) return tools;
      const { nextOffset, offset, limit } = response.page;
      if (nextOffset <= offset)
        throw new Error('The local operation catalog did not advance.');
      input = { page: { offset: nextOffset, limit } };
    }
  } finally {
    await binding.dispose();
  }
}
