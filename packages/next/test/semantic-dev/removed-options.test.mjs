/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { withPandamStyle } from '../../src/index.js';

for (const [backend, publicationMode] of [
  ['webpack', 'strict'],
  ['turbopack', 'semantic-dev'],
])
  test(`${backend} refuses the removed onDiagnostics option and names it`, () => {
    let calls = 0;
    const configure = (options) =>
      withPandamStyle({
        backend,
        publicationMode,
        definition: { systemId: 'removed@1' },
        roots: ['src'],
        ...options,
      });
    assert.throws(
      () => configure({ onDiagnostics: () => (calls += 1) }),
      (error) => {
        assert.equal(error.code, 'PMS_UNSUPPORTED_FEATURE');
        assert.equal(error.diagnostics.length, 1);
        const [diagnostic] = error.diagnostics;
        assert.equal(diagnostic.code, 'PMS_UNSUPPORTED_FEATURE');
        assert.equal(diagnostic.rule, 'next.host-contract');
        assert.deepEqual(diagnostic.context, {
          option: 'onDiagnostics',
          replacement: 'check',
        });
        return true;
      },
    );
    assert.equal(calls, 0);
  });
