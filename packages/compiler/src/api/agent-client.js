/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { read } from 'node:fs';
import { promisify } from 'node:util';
import {
  createWorkspaceBinding as createBinding,
  MAX_REQUEST_BYTES,
} from '../agent/client-sdk.js';

export {
  AGENT_PROTOCOL,
  AGENT_PROTOCOL_VERSION,
  AUDIT_STEPS,
  MAX_REQUEST_BYTES,
  OPERATION_BINDINGS,
  OUTCOMES,
  PLANNED_OPERATIONS,
  REQUEST_FRAME_FIELDS,
  REVISION_OPERATIONS,
  WORKSPACE_OPERATIONS,
  prepareAuditStep,
  internalTransportError,
  invalidTransportRequest,
} from '../agent/client-sdk.js';

export function createWorkspaceBinding({ projectDir }) {
  return createBinding({ projectDir });
}

const readBytes = promisify(read);

export async function readBoundedStdin() {
  const input = Buffer.alloc(MAX_REQUEST_BYTES + 1);
  let bytes = 0;
  while (bytes < input.length) {
    const { bytesRead } = await readBytes(
      0,
      input,
      bytes,
      input.length - bytes,
      null,
    );
    if (bytesRead === 0) return input.toString('utf8', 0, bytes);
    bytes += bytesRead;
  }
  return null;
}
