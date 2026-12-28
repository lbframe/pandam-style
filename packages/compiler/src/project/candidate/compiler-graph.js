/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as module from 'node:module';
import { compilerRequestKey } from './compiler-identity.js';
import { canonicalSize } from '../../design-system/semantics/snapshot.js';
import {
  CandidateInputError,
  digestCandidateData,
  hashCandidateBytes,
  sortedRecord,
} from './identity.js';
import { bindResolvedFiles, requestKind } from './loader-proof.js';

const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const MAX_GRAPH_ENTRIES = 20_000;
const REPLAYABLE_FORMATS = new Set([undefined, 'module', 'commonjs', 'json']);

export function captureCompilerGraph() {
  const resolutions = new Map();
  const sources = new Map();
  let bytes = 0;
  return {
    resolution(parent, kind, request, result) {
      const key = compilerRequestKey(parent, kind, request);
      if (resolutions.has(key)) {
        if (
          digestCandidateData(resolutions.get(key)) !==
          digestCandidateData(result)
        )
          throw new CandidateInputError('request-retargeted');
        return;
      }
      if (resolutions.size >= MAX_GRAPH_ENTRIES)
        throw new CandidateInputError('snapshot-limit');
      resolutions.set(key, result);
    },
    load(url, source) {
      if (sources.has(url)) return;
      bytes +=
        typeof source === 'string'
          ? Buffer.byteLength(source)
          : source.byteLength;
      if (bytes > MAX_SOURCE_BYTES || sources.size >= MAX_GRAPH_ENTRIES)
        throw new CandidateInputError('snapshot-limit');
      // Copy the loader's buffer before it can be reused. Structured clone
      // carries this private copy to a subsequent replay worker.
      if (typeof source === 'string') {
        sources.set(url, source);
      } else {
        const binary = ArrayBuffer.isView(source)
          ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
          : new Uint8Array(source);
        sources.set(url, Uint8Array.from(binary));
      }
    },
    snapshot(ledger) {
      const { record } = ledger.identity();
      const routes = sortedRecord(resolutions);
      if (bytes + canonicalSize({ record, routes }) > MAX_SOURCE_BYTES)
        throw new CandidateInputError('snapshot-limit');
      return {
        record,
        routes,
        sources: sortedRecord(sources),
        graphDigest: digestCandidateData({ record, routes }),
      };
    },
  };
}

// The expected digest is retained independently by the job owner. Replay
// never delegates a project-dependent request to the native resolver/loader.
export function installCompilerGraph(graph, expectedDigest) {
  const { record, routes, sources } = graph;
  if (
    record.node !== process.version ||
    digestCandidateData({ record, routes }) !== expectedDigest
  ) {
    throw new CandidateInputError('compiler-identity-mismatch');
  }
  let firstMismatch;
  let loadedFiles = 0;
  function reject(detail) {
    const error = new CandidateInputError('compiler-identity-mismatch');
    error.detail = detail;
    firstMismatch ??= error;
    throw error;
  }
  const registration = module.registerHooks({
    resolve(request, { parentURL = null, conditions }) {
      const kind = requestKind(conditions);
      const key = compilerRequestKey(parentURL, kind, request);
      if (!Object.hasOwn(routes, key)) reject('undeclared-load');
      const route = routes[key];
      if (route.failure != null) {
        const { message, code, name } = route.failure;
        const error = new Error(message);
        error.name = name;
        if (code != null) error.code = code;
        throw error;
      }
      return { ...route, shortCircuit: true };
    },
    load(url) {
      if (url.startsWith('node:'))
        return { format: 'builtin', source: null, shortCircuit: true };
      if (!Object.hasOwn(record.files, url) || !Object.hasOwn(sources, url))
        reject('undeclared-load');
      const source = sources[url];
      const { sha256, format } = record.files[url];
      if (!REPLAYABLE_FORMATS.has(format)) reject('unsupported-format');
      if (
        typeof source !== 'string' &&
        (!(source instanceof Uint8Array) ||
          source.buffer instanceof SharedArrayBuffer)
      ) {
        reject('file-changed');
      }
      if (hashCandidateBytes(source) !== sha256) reject('file-changed');
      loadedFiles++;
      return { format, source, shortCircuit: true };
    },
  });
  const release = bindResolvedFiles(
    (url) => Object.hasOwn(record.files, url),
    () => reject('undeclared-load'),
  );
  return Object.freeze({
    assertIdentity() {
      if (firstMismatch != null) throw firstMismatch;
    },
    loadedFiles: () => loadedFiles,
    close() {
      release();
      registration.deregister();
    },
  });
}
