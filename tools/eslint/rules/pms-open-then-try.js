/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const OPEN = /^open(?:Sync)?$/;

function opens(node) {
  const call = node?.type === 'AwaitExpression' ? node.argument : node;
  return (
    call?.type === 'CallExpression' &&
    call.callee.type === 'MemberExpression' &&
    OPEN.test(call.callee.property.name) &&
    /^(?:fs|fsp|fsPromises)$/.test(call.callee.object.name ?? '')
  );
}

// A statement between the open and the `try` that closes it leaks the file, and
// what it created, when it throws.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      gap:
        'An error here leaves the file open, and its staging file on the ' +
        'disk. Make the `try` that closes it the statement after the open.',
    },
  },
  create: (context) => ({
    'BlockStatement, Program'(block) {
      block.body.forEach((statement, index) => {
        if (
          statement.type !== 'VariableDeclaration' ||
          !statement.declarations.some(({ init }) => opens(init))
        )
          return;
        const next = block.body[index + 1];
        const laterTry = block.body
          .slice(index + 2)
          .some(({ type }) => type === 'TryStatement');
        if (next != null && next.type !== 'TryStatement' && laterTry)
          context.report({ node: next, messageId: 'gap' });
      });
    },
  }),
};
