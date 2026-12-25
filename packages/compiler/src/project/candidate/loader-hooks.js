/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as module from 'node:module';
import { CandidateInputError } from './identity.js';

// Keep the bracket synchronous and limited to the default loader step. A
// module's own top-level reads occur after this step and are not loader reads.
export function installCandidateLoaderHooks(ledger, capture) {
  if (typeof module.registerHooks !== 'function')
    throw new CandidateInputError('loader-hooks-unavailable');
  let depth = 0;
  let firstMismatch;
  const bind = (record) => {
    try {
      return record();
    } catch (error) {
      firstMismatch ??= error;
      throw error;
    }
  };
  const step = (next, request, context) => {
    depth++;
    try {
      return next(request, context);
    } finally {
      depth--;
    }
  };
  const registration = module.registerHooks({
    resolve(request, context, next) {
      const { parentURL = null, conditions } = context;
      const kind = conditions.includes('require') ? 'require' : 'import';
      let result;
      try {
        result = step(next, request, context);
      } catch (error) {
        bind(() => {
          ledger.resolution(parentURL, kind, request, {
            failed: error.code ?? null,
          });
          capture?.resolution(parentURL, kind, request, {
            failure: {
              name: error.name,
              code: error.code ?? null,
              message: error.message,
            },
          });
        });
        throw error;
      }
      bind(() => {
        ledger.resolution(parentURL, kind, request, result.url);
        if (!result.url.startsWith('file:') && !result.url.startsWith('node:'))
          throw new CandidateInputError('provider-unsupported');
        capture?.resolution(parentURL, kind, request, {
          url: result.url,
          format: result.format,
          importAttributes:
            result.importAttributes == null
              ? undefined
              : { ...result.importAttributes },
        });
      });
      return result;
    },
    load(url, context, next) {
      let result;
      try {
        result = step(next, url, context);
      } catch (error) {
        if (url.startsWith('file:')) bind(() => ledger.failedLoad(url));
        throw error;
      }
      if (url.startsWith('file:')) {
        bind(() => {
          if (result.source == null)
            throw new CandidateInputError('provider-unsupported');
          ledger.load(url, result.format, result.source);
          capture?.load(url, result.source);
        });
      }
      return result;
    },
  });
  return Object.freeze({
    inDefaultStep: () => depth > 0,
    assertIdentity() {
      if (firstMismatch != null) throw firstMismatch;
    },
    close: () => registration.deregister(),
  });
}
