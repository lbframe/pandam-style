/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// `..cache/a.js` is a file below the root, and its relative path starts with
// `..` too. A containment check has to compare the first segment.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      prefix:
        "`startsWith('..')` also matches a name such as `..cache`. Test the " +
        "segment: `rel === '..' || rel.startsWith('..' + path.sep)`, with " +
        '`path.isAbsolute(rel)` for another drive.',
    },
  },
  create: (context) => ({
    "CallExpression[callee.property.name='startsWith'] > Literal[value='..'].arguments":
      (node) => context.report({ node, messageId: 'prefix' }),
  }),
};
