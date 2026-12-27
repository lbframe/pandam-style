/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const SIGNAL = /^SIG[A-Z0-9]+$/;

// The parent sends a signal as soon as it reads the ready line.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      late:
        'The parent may send {{signal}} as soon as it reads the output above. ' +
        'Install the signal handlers before the process says that it is ready.',
    },
  },
  create(context) {
    const said = new Map();
    const blockOf = (node) => {
      let at = node;
      while (at.parent && !/^(?:Program|BlockStatement)$/.test(at.parent.type))
        at = at.parent;
      return at.parent;
    };
    return {
      "CallExpression[callee.property.name='write'][callee.object.object.name='process'][callee.object.property.name='stdout'], CallExpression[callee.object.name='process'][callee.property.name='send'], CallExpression[callee.object.name='console'][callee.property.name='log']"(
        node,
      ) {
        if (
          /ready|listening|started/i.test(context.getSourceCode().getText(node))
        )
          said.set(blockOf(node), true);
      },
      "CallExpression[callee.object.name='process'][callee.property.name=/^(on|once)$/]"(
        node,
      ) {
        const signal = node.arguments[0]?.value;
        if (SIGNAL.test(signal ?? '') && said.has(blockOf(node)))
          context.report({ node, messageId: 'late', data: { signal } });
      },
    };
  },
};
