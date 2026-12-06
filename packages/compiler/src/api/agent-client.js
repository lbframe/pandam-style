/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createWorkspaceBinding as createBinding } from '../agent/client-sdk.js';

export {
  AGENT_PROTOCOL,
  AGENT_PROTOCOL_VERSION,
  AUDIT_STEPS,
  MAX_REQUEST_BYTES,
  OPERATION_BINDINGS,
  OUTCOMES,
  PLANNED_OPERATIONS,
  REQUEST_FRAME_FIELDS,
  WORKSPACE_OPERATIONS,
  prepareAuditStep,
  internalTransportError,
  invalidTransportRequest,
} from '../agent/client-sdk.js';

export function createWorkspaceBinding({ projectDir }) {
  return createBinding({ projectDir });
}
