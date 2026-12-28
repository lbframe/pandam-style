/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { internalTransportError } from '@pandamstyle/compiler/agent/client';
import { parseEnvelope } from '../../bin/streams.js';
import { runStage } from '../cli.js';
import { DISPOSAL_MS, runInvocation } from '../run.js';
import { invocationOf } from './launch.js';

// An owner accepts 32 connections. A standalone session holds the output lease,
// so two of them cannot run at once.
const ATTACHED_CALLS = 8;

/** Frame fields that a call may set in `_meta`. No other key is read. */
const META_FIELDS = Object.freeze({
  'pandamstyle/requestId': 'requestId',
  'pandamstyle/view': 'view',
  'pandamstyle/maxResponseBytes': 'maxResponseBytes',
});

function createSlots(size) {
  const waiting = [];
  let free = size;
  return async (run) => {
    if (free > 0) free -= 1;
    else await new Promise((resolve) => waiting.push(resolve));
    try {
      return await run();
    } finally {
      const next = waiting.shift();
      if (next == null) free += 1;
      else next();
    }
  };
}

async function runStandalone(invocation, io, signal) {
  let stage = null;
  let timer;
  // The stage sees the signal before it dispatches, then closes its session.
  // Project code that does not return is ended after the disposal bound.
  const bound = () => {
    timer = setTimeout(() => stage?.kill('SIGKILL'), DISPOSAL_MS);
  };
  signal.addEventListener('abort', bound);
  try {
    // The input travels over IPC. Process arguments are public.
    await runStage([], invocation, {
      ...io,
      stdin: false,
      onStage: (child) => {
        stage = child;
      },
      failStage: () => io.log('stage-failed'),
    });
  } finally {
    signal.removeEventListener('abort', bound);
    clearTimeout(timer);
  }
}

/**
 * Run tool calls through the CLI's session step and runner. A call resolves to
 * its envelope line once its connection or its process is released.
 */
export function createCaller({ settings, tools, log }) {
  const offered = new Map(
    tools.map(({ name, inputSchema }) => [name, inputSchema.properties ?? {}]),
  );
  const inSlot = createSlots(
    settings.owner === 'standalone' ? 1 : ATTACHED_CALLS,
  );

  async function run({ name, arguments: input, _meta: meta }, signal) {
    const invocation = invocationOf(settings, name, offered.get(name));
    if (invocation.failure != null) return JSON.stringify(invocation.failure);
    for (const [key, field] of Object.entries(META_FIELDS))
      if (meta != null && Object.hasOwn(meta, key))
        invocation.frame[field] = meta[key];
    if (input !== undefined) invocation.input = JSON.stringify(input);
    invocation.inputPath = ['params', 'arguments'];
    let line = null;
    const io = {
      signal: () => signal,
      stop: signal,
      log,
      envelope(answer) {
        if (line != null || parseEnvelope(answer) == null) return false;
        line = answer;
        return true;
      },
    };
    if (invocation.standalone) await runStandalone(invocation, io, signal);
    else await runInvocation(invocation, io);
    return line ?? JSON.stringify(internalTransportError());
  }

  return (params, signal) =>
    inSlot(async () => {
      // Nobody reads the answer of a call that was cancelled in the queue.
      if (signal.aborted) return JSON.stringify(internalTransportError());
      try {
        return await run(params, signal);
      } catch {
        log('internal-error');
        return JSON.stringify(internalTransportError());
      }
    });
}
