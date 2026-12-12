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
import {
  COMPILER_GRAPH_NODE,
  captureCompilerGraph,
  installCompilerGraph,
} from './compiler-graph.js';
import { CandidateInputError } from './identity.js';
import { installCandidateLoaderHooks } from './loader-hooks.js';
import { captureObserverIO } from './observer-io.js';
import { createCandidateProjectView } from './project-view.js';
import { sealWorkerFilesystem } from './seal-worker-fs.js';
import { canonicalSize } from '../../design-system/semantics/snapshot.js';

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
  const { entry, declared, captureGraph, graph, expectedDigest } = workerData;
  if (
    (captureGraph || graph != null) &&
    process.version !== COMPILER_GRAPH_NODE
  )
    throw new CandidateInputError('compiler-graph-runtime-unqualified');
  const ledger = graph == null ? createCompilerLoadLedger({ declared }) : null;
  const capture = captureGraph ? captureCompilerGraph() : null;
  const loadEntry = createRequire(import.meta.url);
  const probe = workerData.probe;
  if (
    probe != null &&
    graph == null &&
    (capture == null || probe.mode === 'project')
  )
    throw new CandidateInputError('compiler-identity-mismatch');
  const project =
    probe?.mode === 'project'
      ? createCandidateProjectView(
          probe.base,
          probe.changes,
          captureObserverIO(),
        )
      : null;
  if (graph == null) {
    hooks = installCandidateLoaderHooks(ledger, capture);
    violated = sealWorkerFilesystem((method, [, options]) => {
      if (!hooks.inDefaultStep()) return false;
      if (method === 'openSync') return readFlags.has(options);
      if (method === 'readFileSync') return readFlags.has(options?.flag);
      return loaderReads.has(method);
    });
  } else {
    hooks = installCompilerGraph(graph, expectedDigest);
    violated = sealWorkerFilesystem(undefined, project?.fs);
  }
  let probeResult;
  try {
    // The entry is supplied by the compiler's private worker owner.
    const loaded = loadEntry(entry);
    if (capture != null && workerData.declare === true) loaded.declare();
    if (probe !== undefined)
      probeResult = loaded.qualify(
        probe,
        project?.readSource,
        workerData.resultBytes,
      );
  } finally {
    // An optional dependency may have caught a hook failure.
    hooks.assertIdentity();
  }
  if (violated()) throw new Error('isolation-violation');
  const projectEvidence = project?.verifiedEvidence();
  if (graph != null) {
    const message = {
      ok: true,
      graphDigest: expectedDigest,
      loadedFiles: hooks.loadedFiles(),
      ...(probe === undefined ? {} : { probeResult, projectEvidence }),
    };
    if (
      workerData.resultBytes != null &&
      canonicalSize(message) > workerData.resultBytes
    ) {
      delete probeResult?.artifactContents;
      if (canonicalSize(message) > workerData.resultBytes)
        throw new CandidateInputError('result-limit');
    }
    parentPort.postMessage(message);
  } else if (capture != null) {
    parentPort.postMessage({
      ok: true,
      graph: capture.snapshot(ledger),
    });
  } else {
    parentPort.postMessage({ ok: true, ...ledger.identity() });
  }
} catch (error) {
  parentPort.postMessage({
    ok: false,
    reason: violated()
      ? 'isolation-violation'
      : (error.reason ?? 'worker-crashed'),
    detail: error.detail,
    ...(error.paths?.length ? { paths: error.paths.slice(0, 64) } : {}),
  });
} finally {
  hooks?.close();
}
