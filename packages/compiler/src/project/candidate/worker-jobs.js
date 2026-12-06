/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Worker } from 'node:worker_threads';
import { canonicalSize } from '../../design-system/semantics/snapshot.js';

const failed = (reason) => Object.freeze({ ok: false, reason });

// This table owns jobs independently of the records that consume their results.
// In particular, identity and evidence jobs need no candidate table entry.
export function createCandidateWorkerJobs({
  concurrency = 1,
  timeoutMs = 30_000,
  heapMb = 512,
  WorkerClass = Worker,
} = {}) {
  const jobs = new Set();
  let closed = false;
  const reject = (reason) => ({
    refused: reason,
    result: Promise.resolve(failed(reason)),
    cancel() {},
  });

  function start(entry, workerData, { eval: evaluate = false } = {}) {
    if (closed) return reject('session-closed');
    if (jobs.size >= concurrency) return reject('check-concurrency');
    let worker;
    try {
      worker = new WorkerClass(entry, {
        eval: evaluate,
        execArgv: [],
        env: {},
        workerData,
        resourceLimits: { maxOldGenerationSizeMb: heapMb },
        stdout: true,
        stderr: true,
      });
    } catch {
      return reject('worker-crashed');
    }

    let settle;
    const result = new Promise((resolve) => {
      settle = resolve;
    });
    let response;
    let stopping = false;
    let exited = false;
    let termination = Promise.resolve();
    const stop = (outcome, closing = false) => {
      if (closing || response === undefined) response = outcome;
      if (exited || stopping) return;
      stopping = true;
      // The exit listener also waits for this promise. Handling rejection
      // here keeps the listener attached until Node reports the real exit.
      termination = worker.terminate().catch(() => {
        response ??= failed('worker-crashed');
      });
    };
    const job = { result, close: () => stop(failed('session-closed'), true) };
    jobs.add(job);
    const deadline = setTimeout(() => stop(failed('time-limit')), timeoutMs);
    deadline.unref();
    worker.stdout.resume();
    worker.stderr.resume();
    worker.once('message', (value) => stop({ ok: true, value }));
    worker.once('messageerror', () => stop(failed('worker-crashed')));
    worker.once('error', (error) =>
      stop(
        failed(
          error.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? 'memory-limit'
            : 'worker-crashed',
        ),
      ),
    );
    worker.once('exit', async () => {
      exited = true;
      await termination;
      clearTimeout(deadline);
      jobs.delete(job);
      settle(response ?? failed('worker-crashed'));
    });
    return Object.freeze({
      result,
      cancel: () => stop(failed('cancelled')),
    });
  }

  async function close() {
    closed = true;
    const pending = [...jobs];
    for (const job of pending) job.close();
    await Promise.all(pending.map(({ result }) => result));
  }

  return Object.freeze({ start, close });
}

// The evidence adapter shares slots and teardown with any checks or identity
// jobs of the same owner. Only a verified value permits the caller to write.
export async function verifyEvidenceInWorker(jobs, entry, rootDir, evidence) {
  const data = { rootDir, evidence };
  if (
    Object.keys(evidence.facts).length + Object.keys(evidence.listings).length >
      20_000 ||
    canonicalSize(data) > 16 * 1024 * 1024
  ) {
    return { verified: false, reason: 'snapshot-limit' };
  }
  const job = jobs.start(entry, data);
  const outcome = await job.result;
  return outcome.ok
    ? outcome.value
    : { verified: false, reason: outcome.reason };
}
