/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { canonicalJson } from '../../protocol/canonical-json.js';
import {
  digestCandidateData,
  hashCandidateBytes,
  sortedRecord,
} from './identity.js';

class CompilerIdentityError extends Error {
  constructor(detail, key) {
    super('compiler-identity-mismatch');
    this.reason = 'compiler-identity-mismatch';
    this.detail = detail;
    this.key = key;
  }
}

export function compilerRequestKey(parent, kind, request) {
  return canonicalJson([parent, kind, request]);
}

// The worker will supply the answers of the default loader steps, including
// failed resolutions, and the actual source returned by the load step.
export function createCompilerLoadLedger({
  node = process.version,
  declared,
} = {}) {
  if (declared != null && declared.node !== node)
    throw new CompilerIdentityError('file-changed', 'node');

  const requests = new Map();
  const files = new Map();
  function bind(key, result, observed, expected, difference, equal) {
    if (expected != null && !Object.hasOwn(expected, key))
      throw new CompilerIdentityError('undeclared-load', key);
    const previous = expected == null ? observed.get(key) : expected[key];
    if (previous !== undefined && !equal(previous, result))
      throw new CompilerIdentityError(difference, key);
    if (expected == null) observed.set(key, result);
  }
  function resolution(parent, kind, request, result) {
    const key = compilerRequestKey(parent, kind, request);
    bind(
      key,
      typeof result === 'string'
        ? result
        : Object.freeze({ failed: result.failed }),
      requests,
      declared?.requests,
      'request-retargeted',
      (left, right) =>
        typeof left === 'string' || typeof right === 'string'
          ? left === right
          : left.failed === right.failed,
    );
  }
  function load(target, format, source) {
    const result = Object.freeze({
      format,
      sha256: hashCandidateBytes(source),
    });
    bind(
      target,
      result,
      files,
      declared?.files,
      'file-changed',
      (left, right) =>
        left.format === right.format && left.sha256 === right.sha256,
    );
  }
  function failedLoad(target) {
    throw new CompilerIdentityError(
      declared != null && !Object.hasOwn(declared.files, target)
        ? 'undeclared-load'
        : 'file-changed',
      target,
    );
  }
  function identity() {
    const record =
      declared ??
      Object.freeze({
        node,
        requests: sortedRecord(requests),
        files: sortedRecord(files),
      });
    return Object.freeze({
      record,
      compilerDigest: digestCandidateData(record),
    });
  }
  return Object.freeze({ resolution, load, failedLoad, identity });
}
