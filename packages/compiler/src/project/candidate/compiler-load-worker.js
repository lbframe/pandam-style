/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
import { createCompilerLoadLedger } from './compiler-identity.js';
import { installCandidateLoaderHooks } from './loader-hooks.js';
import { sealWorkerFilesystem } from './seal-worker-fs.js';

const loaderReads = new Set([
  'accessSync',
  'closeSync',
  'existsSync',
  'fstatSync',
  'lstatSync',
  'readSync',
  'readlinkSync',
  'realpathSync',
  'statSync',
]);
const readFlags = new Set([
  undefined,
  'r',
  'rs',
  'sr',
  fs.constants.O_RDONLY,
  fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
]);

let hooks;
let violated = () => false;
try {
  const ledger = createCompilerLoadLedger({ declared: workerData.declared });
  const loadEntry = createRequire(import.meta.url);
  hooks = installCandidateLoaderHooks(ledger);
  violated = sealWorkerFilesystem((method, [, options]) => {
    if (!hooks.inDefaultStep()) return false;
    if (method === 'openSync') return readFlags.has(options);
    if (method === 'readFileSync') return readFlags.has(options?.flag);
    return loaderReads.has(method);
  });
  try {
    // The entry is supplied by the compiler's private worker owner.
    loadEntry(workerData.entry);
  } finally {
    // An optional dependency may have caught a hook failure.
    hooks.assertIdentity();
  }
  if (violated()) throw new Error('isolation-violation');
  parentPort.postMessage({ ok: true, ...ledger.identity() });
} catch (error) {
  parentPort.postMessage({
    ok: false,
    reason: violated()
      ? 'isolation-violation'
      : (error.reason ?? 'worker-crashed'),
    detail: error.detail,
  });
} finally {
  hooks?.close();
}
