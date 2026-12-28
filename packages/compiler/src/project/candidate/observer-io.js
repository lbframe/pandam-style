/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { CandidateInputError } from './identity.js';

const READ_LIMIT = 64 * 1024 * 1024;

// Capture the original handles once, before the worker seals ambient I/O.
// The observer can only open read-only descriptors.
export function captureObserverIO() {
  const { openSync, readSync } = fs;
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const constants = Object.freeze({ O_RDONLY, O_NOFOLLOW, O_NONBLOCK });
  const readFlags =
    constants.O_RDONLY |
    (constants.O_NOFOLLOW ?? 0) |
    (constants.O_NONBLOCK ?? 0);
  let totalRead = 0;
  return Object.freeze({
    constants,
    openSync(file, flags) {
      if (flags !== readFlags)
        throw new CandidateInputError('isolation-violation');
      return openSync(file, flags);
    },
    closeSync: fs.closeSync,
    readFileSync(fd) {
      const chunks = [];
      for (;;) {
        const buffer = Buffer.allocUnsafe(64 * 1024);
        const count = readSync(fd, buffer, 0, buffer.length, null);
        if (count === 0) return Buffer.concat(chunks);
        totalRead += count;
        if (totalRead > READ_LIMIT)
          throw new CandidateInputError('snapshot-limit');
        chunks.push(buffer.subarray(0, count));
      }
    },
    realpathSync: fs.realpathSync,
    readdirSync: fs.readdirSync,
    fstatSync: fs.fstatSync,
    statSync: fs.statSync,
  });
}
