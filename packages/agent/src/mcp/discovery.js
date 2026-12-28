/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  AGENT_PROTOCOL_VERSION,
  AUDIT_STEPS,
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
 * Whether the owner mode of a server can ever serve this operation. A
 * standalone session lasts one call, so its revision is validated only when
 * `--check` does it, before an audit step.
 */
const isReachable = ({ name, requires, preconditions }, { owner, check }) =>
  requires.binding !== 'session' ||
  owner === 'attach' ||
  (owner === 'standalone' &&
    (preconditions.every(({ id }) => id !== 'revision-validated') ||
      (check && AUDIT_STEPS.includes(name))));

/**
 * Whether a server that holds `grants` may offer this operation. A planned
 * operation is not offered. Neither is one that executes a configuration named
 * by its caller: only a launch option names a configuration.
 */
const isOffered = (operation, grants, mode) =>
  operation.status === 'implemented' &&
  (operation.requires.grant == null ||
    grants.includes(operation.requires.grant)) &&
  // An owner transition depends on the state of the owner. Any other effect
  // with a grant of its own always happens.
  operation.effects.every(
    ({ kind, grant }) =>
      grant == null || kind === 'session-lifecycle' || grants.includes(grant),
  ) &&
  !operation.effects.some(({ kind }) => kind === 'executes-config') &&
  isReachable(operation, mode);

/**
 * Project tool definitions from a fresh local SDK binding. Nothing attaches
 * this binding, so owner answers and project content cannot shape the list.
 * The schema describes operation input. Frame fields travel in `_meta`.
 */
export async function loadMcpTools(
  projectDir,
  grants,
  { owner = 'attach', check = false } = {},
) {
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
      for (const operation of response.result.page.records)
        if (isOffered(operation, grants, { owner, check }))
          tools.push(describeTool(operation));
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
