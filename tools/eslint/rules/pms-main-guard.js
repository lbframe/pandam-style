/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// `import.meta.url === ...argv[1]` is false when the tool is started through a
// symbolic link or from a path with a space: nothing runs and the exit is 0.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      guard:
        'This guard is false behind a symbolic link or a path with a space, ' +
        'and the tool then exits 0 without running. Use `isMain(import.meta.url)` ' +
        'from tools/pms/is-main.mjs.',
    },
  },
  create: (context) => ({
    "BinaryExpression[operator=/^[!=]==?$/] > MemberExpression[object.type='MetaProperty'][property.name='url'], BinaryExpression[operator=/^[!=]==?$/] > CallExpression[callee.name='fileURLToPath']":
      (node) => {
        if (/argv/.test(context.getSourceCode().getText(node.parent)))
          context.report({ node, messageId: 'guard' });
      },
  }),
};
