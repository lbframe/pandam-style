/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// `fs.promises.writeFile` empties the file, then writes it in a later turn. A
// host in the same process can read the empty page in between.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      half:
        'The host of this test can read the file while it is empty. Use ' +
        '`writeFileSync` from node:fs.',
    },
  },
  create(context) {
    // A fault-injection wrapper has to call the method that it replaces.
    const wraps = (node) =>
      context
        .getAncestors(node)
        .some(
          ({ type, key }) => type === 'Property' && key.name === 'writeFile',
        );
    return {
      "CallExpression[callee.type='MemberExpression'][callee.property.name='writeFile']"(
        node,
      ) {
        if (!wraps(node)) context.report({ node, messageId: 'half' });
      },
    };
  },
};
