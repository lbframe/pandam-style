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

// A failed validation is a verdict too, and an invalid project can be audited.
const recordsVerdict = ({ outcome, result }) =>
  outcome === 'success' ||
  (outcome === 'constraint-violation' && result?.document?.ok === false);

// The SDK can cancel a request that has left. A command does not: it waits for
// the answer of what it started, so its signal counts at the dispatch only.
const atDispatch = (signal) =>
  signal.aborted ? signal : new AbortController().signal;

/**
 * Run one invocation. `stop` is an optional AbortSignal for a caller that can
 * abandon a request: it closes the workspace and its connection at once.
 */
export async function runInvocation(
  invocation,
  { signal, stop, envelope, log },
) {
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
    const input = await readInput(invocation.input, invocation.inputPath);
    if (input.failure != null) return input.failure;
    workspace = createWorkspaceBinding({ projectDir: invocation.projectDir });
    stop?.addEventListener('abort', dispose);
    /** @type {import('@pandamstyle/compiler/agent/client').AgentGrant[]} */
    const grants = ['consult'];
    if (invocation.standalone)
      grants.push('load-config', ...invocation.standaloneGrants);
    if (invocation.install) grants.push('mutate-sources');
    const capability = workspace.mintCapability({ grants });
    const frame = { ...invocation.frame, input: input.value };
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
      if (
        isObject(frame.input) &&
        (invocation.bindRevision ||
          (invocation.defaultRevision && !Object.hasOwn(frame.input, 'rev')))
      )
        frame.input = { ...frame.input, rev: step.identities.revision };
    }
    let requestedSignal = atDispatch(await signal());
    if (invocation.deadline != null)
      deadline = setTimeout(dispose, invocation.deadline);
    if (invocation.check != null) {
      // The audit frame keeps this revision, and its owner checks it again.
      const rev = frame.input?.rev;
      const checked = await workspace.dispatch(
        { ...invocation.check, input: rev == null ? {} : { rev } },
        { capability, signal: requestedSignal },
      );
      if (!recordsVerdict(checked)) return checked;
      requestedSignal = atDispatch(await signal());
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
    stop?.removeEventListener('abort', dispose);
    if (workspace != null) {
      const event = await disposeWithin(dispose);
      if (event != null) await log(event);
    }
  }
}
