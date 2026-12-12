/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { CandidateInputError } from './identity.js';
import { verifyCandidateEvidence } from './read-set.js';
import { sealWorkerFilesystem } from './seal-worker-fs.js';

// Expose only the disk observer's reads. In particular openSync cannot open a
// file for writing, even if a future observer accidentally requests that.
const openSync = fs.openSync;
const readSync = fs.readSync;
const READ_LIMIT = 64 * 1024 * 1024;
let totalRead = 0;
const io = Object.freeze({
  constants: Object.freeze({
    O_RDONLY: fs.constants.O_RDONLY,
    O_NOFOLLOW: fs.constants.O_NOFOLLOW,
    O_NONBLOCK: fs.constants.O_NONBLOCK,
  }),
  openSync(file, flags) {
    const readFlags =
      fs.constants.O_RDONLY |
      (fs.constants.O_NOFOLLOW ?? 0) |
      (fs.constants.O_NONBLOCK ?? 0);
    if (flags !== readFlags)
      throw new CandidateInputError('isolation-violation');
    return openSync(file, flags);
  },
  closeSync: fs.closeSync,
  readFileSync(fd) {
    const chunks = [];
    for (;;) {
      const buffer = Buffer.allocUnsafe(64 * 1024);
      const size = readSync(fd, buffer, 0, buffer.length, null);
      if (size === 0) return Buffer.concat(chunks);
      totalRead += size;
      if (totalRead > READ_LIMIT)
        throw new CandidateInputError('snapshot-limit');
      chunks.push(buffer.subarray(0, size));
    }
  },
  realpathSync: fs.realpathSync,
  readdirSync: fs.readdirSync,
  fstatSync: fs.fstatSync,
  statSync: fs.statSync,
});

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
