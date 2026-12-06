/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  AGENT_PROTOCOL_VERSION,
  createWorkspaceBinding,
  internalTransportError,
  prepareAuditStep,
} from '@pandamstyle/compiler/agent/client';
import { isObject, readInput } from './invocation.js';

export const DISPOSAL_MS = 5000;

async function disposeWithin(dispose) {
  let timer;
  try {
    return await Promise.race([
      dispose(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve('dispose-timeout'), DISPOSAL_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function runInvocation(invocation, { signal, envelope, log }) {
  let workspace;
  let disposal;
  let deadline;
  const dispose = () =>
    (disposal ??= Promise.resolve()
      .then(() => workspace.dispose())
      .then(
        () => null,
        () => 'dispose-failed',
      ));

  async function dispatch() {
    const input = await readInput(invocation.input);
    if (input.failure != null) return input.failure;
    workspace = createWorkspaceBinding({ projectDir: invocation.projectDir });
    const grants = ['consult'];
    if (invocation.standalone) grants.push('load-config');
    if (invocation.standalone && invocation.materialize)
      grants.push('materialize-audit');
    if (invocation.install) grants.push('mutate-sources');
    const capability = workspace.mintCapability({ grants });
    let frame = { ...invocation.frame, input: input.value };
    if (invocation.step != null) {
      const step = await workspace.dispatch(
        {
          operation: invocation.step,
          protocolVersion: AGENT_PROTOCOL_VERSION,
          input: invocation.sessionInput,
        },
        { capability },
      );
      if (step.outcome !== 'success') return step;
      if (invocation.bindRevision && isObject(frame.input))
        frame.input = { ...frame.input, rev: step.identities.revision };
    }
    let requestedSignal = await signal();
    if (invocation.deadline != null)
      deadline = setTimeout(dispose, invocation.deadline);
    if (invocation.check) {
      const prepared = await prepareAuditStep(workspace, frame, {
        capability,
        signal: requestedSignal,
      });
      if (prepared.next == null) return prepared.envelope;
      frame = prepared.next;
      requestedSignal = await signal();
    }
    return workspace.dispatch(frame, { capability, signal: requestedSignal });
  }

  try {
    let result;
    try {
      result = await dispatch();
    } catch {
      result = internalTransportError();
      await log('internal-error');
    } finally {
      clearTimeout(deadline);
    }
    await envelope(JSON.stringify(result));
  } finally {
    if (workspace != null) {
      const event = await disposeWithin(dispose);
      if (event != null) await log(event);
    }
  }
}
