/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { subscribe } from 'node:diagnostics_channel';
import { closeSync, openSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import './owner-dev-child.mjs';

// The dev host, still reading one file when it says it is ready. The read ends
// shortly after, and at the latest when a client connects: that is the moment
// at which a baseline that counts it is wrong.
const send = process.send;
process.send = function (...args) {
  let fd = openSync(fileURLToPath(import.meta.url), 'r');
  const end = () => {
    if (fd !== null) closeSync(fd);
    fd = null;
  };
  subscribe('net.server.socket', end);
  setTimeout(end, 100);
  return send.apply(this, args);
};
