/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// A timer that nothing clears keeps the process alive after its work.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      interval:
        'This interval keeps the process alive. Keep the timer in a variable ' +
        'and call `clearInterval` in a `finally`, or `unref()` it.',
    },
  },
  create(context) {
    const pending = [];
    const released = new Set();
    return {
      "CallExpression[callee.name='setInterval']"(node) {
        const { parent } = node;
        if (
          parent.type === 'MemberExpression' &&
          parent.property.name === 'unref'
        )
          return;
        const target =
          parent.type === 'VariableDeclarator'
            ? parent.id
            : parent.type === 'AssignmentExpression'
              ? parent.left
              : null;
        pending.push({
          node,
          name: target && context.getSourceCode().getText(target),
        });
      },
      "CallExpression[callee.name='clearInterval']"(node) {
        if (node.arguments[0])
          released.add(context.getSourceCode().getText(node.arguments[0]));
      },
      "MemberExpression[property.name='unref']"(node) {
        released.add(context.getSourceCode().getText(node.object));
      },
      'Program:exit'() {
        for (const { node, name } of pending)
          if (name == null || !released.has(name))
            context.report({ node, messageId: 'interval' });
      },
    };
  },
};
