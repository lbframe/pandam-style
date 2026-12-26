/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compilerRequestKey } from './compiler-identity.js';
import { CandidateInputError } from './identity.js';

const REASON = 'loader-hooks-unavailable';

// The owner asks this before it starts a worker. It says only that the API is
// there; `proveLoaderHooks` proves in the worker what the API does. No Node
// version is named: a version is supported when it passes both.
export function hasLoaderHooks() {
  return typeof module.registerHooks === 'function';
}

function unproven(detail) {
  const error = new CandidateInputError(REASON);
  error.detail = detail;
  return error;
}

// Node passes the conditions as an array or, on some older versions, as a Set.
export function requestKind(conditions) {
  const names = new Set(conditions);
  const required = names.has('require');
  if (required === names.has('import')) throw unproven('request-kind');
  return required ? 'require' : 'import';
}

// Node resolves an imported CommonJS file a second time when it runs, and
// recent versions no longer pass that request to the hooks: they ask the
// default resolver, which reads the disk. The request has no parent and is a
// file that a hook already resolved, so the file itself is the answer.
export function bindResolvedFiles(isResolved, otherwise) {
  const { Module } = module;
  const original = Module._resolveFilename;
  Module._resolveFilename = (request, parent, ...rest) =>
    parent == null &&
    path.isAbsolute(request) &&
    isResolved(pathToFileURL(request).href)
      ? request
      : (otherwise ?? original).call(Module, request, parent, ...rest);
  return () => {
    Module._resolveFilename = original;
  };
}

const at = (name) =>
  pathToFileURL(path.resolve('/pms-loader-proof', name)).href;
const ENTRY = at('entry.mjs');
const REQUIRED = at('required.js');
const NESTED = at('nested.cjs');
const DATA = at('data.json');
const IMPORTED = at('imported.mjs');
const ABSENT = 'PMS_LOADER_PROOF_ABSENT';

// These modules exist in memory only, one file of each replayable format.
const sources = {
  [ENTRY]: [
    'module',
    "import required from './required.js'; import { value } from './imported.mjs'; export const result = [...required, value].join();",
  ],
  [REQUIRED]: [
    'commonjs',
    "let absent; try { require('./absent'); } catch (error) { absent = error.code; } module.exports = [require('./nested'), require('./data.json').value, absent];",
  ],
  [NESTED]: ['commonjs', "module.exports = 'nested';"],
  [DATA]: ['json', '{"value":"data"}'],
  [IMPORTED]: ['module', "export const value = 'imported';"],
};
const RESULT = ['nested', 'data', ABSENT, 'imported'].join();
const requests = new Map([
  [compilerRequestKey(ENTRY, 'import', './required.js'), REQUIRED],
  [compilerRequestKey(ENTRY, 'import', './imported.mjs'), IMPORTED],
  [compilerRequestKey(REQUIRED, 'require', './nested'), NESTED],
  [compilerRequestKey(REQUIRED, 'require', './data.json'), DATA],
  [compilerRequestKey(REQUIRED, 'require', './absent'), null],
]);

// A route binds a compiler request only if the hook receives that request as
// its parent wrote it, and a digest binds the compiler bytes only if the source
// that the hook returns is the source that runs. Both depend on the Node
// version, so each worker proves them before it loads the compiler.
export function proveLoaderHooks() {
  if (!hasLoaderHooks()) throw unproven('absent');
  const seen = new Set();
  let failure;
  const refuse = (detail) => {
    failure ??= unproven(detail);
    throw failure;
  };
  const registration = module.registerHooks({
    resolve(request, { parentURL = null, conditions }) {
      let kind;
      try {
        kind = requestKind(conditions);
      } catch {
        refuse('request-kind');
      }
      // The entry comes from this file. Some versions also resolve an imported
      // CommonJS file a second time, with no parent.
      if (request === fileURLToPath(ENTRY))
        return { url: ENTRY, shortCircuit: true };
      if (parentURL === null && request === fileURLToPath(REQUIRED))
        return { url: REQUIRED, shortCircuit: true };
      const key = compilerRequestKey(parentURL, kind, request);
      if (!requests.has(key)) refuse('request-form');
      seen.add(key);
      const url = requests.get(key);
      if (url === null)
        throw Object.assign(new Error(ABSENT), { code: ABSENT });
      return { url, shortCircuit: true };
    },
    load(url) {
      if (!Object.hasOwn(sources, url)) refuse('request-form');
      const [format, source] = sources[url];
      return { format, source, shortCircuit: true };
    },
  });
  const release = bindResolvedFiles(
    (url) => Object.hasOwn(sources, url),
    () => refuse('resolution'),
  );
  let result;
  try {
    ({ result } = module.createRequire(ENTRY)(fileURLToPath(ENTRY)));
  } catch {
    failure ??= unproven('source');
  } finally {
    release();
    registration.deregister();
  }
  if (failure != null) throw failure;
  if (seen.size !== requests.size) throw unproven('request-form');
  if (result !== RESULT) throw unproven('source');
}
