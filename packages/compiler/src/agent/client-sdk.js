/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { classifyError } from '../protocol/envelope.js';
import { createDispatchCore, requestError } from './dispatch.js';
import { AUDIT_STEPS, REGISTRY, REQUEST_FAILURE_REASONS } from './registry.js';
import { snapshotRequest } from './snapshot.js';

export {
  AGENT_PROTOCOL,
  AGENT_PROTOCOL_VERSION,
  OUTCOMES,
} from '../protocol/envelope.js';
export { REQUEST_FRAME_FIELDS } from './dispatch.js';
export { WORKSPACE_OPERATIONS } from './registry.js';
export { AUDIT_STEPS };
export { createWorkspaceBinding } from './workspace.js';

/** Routing data for local invocation setup. Attached owners validate requests. */
export const OPERATION_BINDINGS = Object.freeze(
  Object.assign(
    Object.create(null),
    Object.fromEntries(
      REGISTRY.names.map((name) => [
        name,
        REGISTRY.byName[name].requires.binding,
      ]),
    ),
  ),
);

export const PLANNED_OPERATIONS = Object.freeze(
  REGISTRY.entries
    .filter(({ status }) => status === 'planned')
    .map(({ name }) => name),
);
/** The operations whose input requires `rev`, the revision they answer for. */
export const REVISION_OPERATIONS = Object.freeze(
  REGISTRY.entries
    .filter(({ input }) => input?.required?.includes('rev'))
    .map(({ name }) => name),
);
export const MAX_REQUEST_BYTES = REGISTRY.request.maxRequestBytes;

/** Check the selected revision and return the frozen audit request for explicit dispatch. */
export async function prepareAuditStep(workspace, request, options) {
  const snapshot = snapshotRequest(request, REGISTRY.request);
  if (!snapshot.ok)
    return {
      envelope: finishTransportFailure(
        requestError(snapshot.reason, { depth: snapshot.depth }),
      ),
      next: null,
    };
  const frame = snapshot.value;
  if (!AUDIT_STEPS.includes(frame?.operation))
    return {
      envelope: invalidTransportRequest('schema-enum', ['operation']),
      next: null,
    };

  const { input, ...headers } = frame;
  const rev = input?.rev;
  const check = await workspace.dispatch(
    { ...headers, operation: 'check', input: rev == null ? {} : { rev } },
    options,
  );
  const invalidVerdict =
    check.outcome === 'constraint-violation' &&
    check.result?.document?.ok === false;
  return {
    envelope: check,
    next: check.outcome === 'success' || invalidVerdict ? frame : null,
  };
}

const transport = createDispatchCore({
  staticIdentities: Object.freeze({}),
  kind: 'workspace',
});

function finishTransportFailure(error) {
  return transport.finish({
    entry: null,
    requestId: null,
    view: 'compact',
    classified: classifyError(error),
  });
}

/** A transport refusal before dispatch. The path names transport fields. */
export function invalidTransportRequest(reason, path = []) {
  if (!REQUEST_FAILURE_REASONS.includes(reason))
    throw new TypeError('Expected a registered request failure reason.');
  return finishTransportFailure(requestError(reason, { path }));
}

/** An unexpected transport fault. Transport exceptions are untrusted data. */
export function internalTransportError() {
  return finishTransportFailure(undefined);
}
