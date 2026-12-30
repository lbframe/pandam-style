/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - one load of a definition in a process part of its own
 * (CE-10.3). Node keeps every ES module that the definition imports, so a
 * package that changed is only read again where nothing was imported before.
 */

import { parentPort, workerData } from 'node:worker_threads';
import { snapshotDefinition } from '../../design-system/registry/ingress.js';
import { PmsError } from '../../protocol/diagnostics.js';
import { encodeCandidateData } from '../candidate/identity.js';

async function load(url) {
  try {
    const loaded = await import(url);
    let value = loaded.default ?? loaded;
    if (typeof value === 'function') value = await value();
    return {
      definition: encodeCandidateData(snapshotDefinition(value), {
        definition: true,
      }),
    };
  } catch (error) {
    return error instanceof PmsError
      ? { diagnostics: error.diagnostics }
      : { message: String(error?.message ?? error) };
  }
}

void load(workerData.url).then((answer) => parentPort.postMessage(answer));
