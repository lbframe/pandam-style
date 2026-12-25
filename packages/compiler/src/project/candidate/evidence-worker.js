/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { parentPort, workerData } from 'node:worker_threads';
import { CandidateInputError } from './identity.js';
import { captureObserverIO } from './observer-io.js';
import { verifyCandidateEvidence } from './read-set.js';
import { sealWorkerFilesystem } from './seal-worker-fs.js';

const io = captureObserverIO();
const violated = sealWorkerFilesystem();
try {
  const { rootDir, evidence } = workerData;
  const result = verifyCandidateEvidence(rootDir, evidence, io);
  parentPort.postMessage(
    violated() ? { verified: false, reason: 'isolation-violation' } : result,
  );
} catch (error) {
  const reason = violated()
    ? 'isolation-violation'
    : error instanceof CandidateInputError
      ? error.reason
      : 'worker-crashed';
  parentPort.postMessage({ verified: false, reason });
}
