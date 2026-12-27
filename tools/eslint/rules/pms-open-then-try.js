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

/** The variable of `const fd = open()`, also when a `try` only opens it. */
function openedBy(statement) {
  if (statement.type === 'VariableDeclaration')
    return statement.declarations.find(({ init }) => opens(init))?.id.name;
  if (statement.type === 'ExpressionStatement')
    return statement.expression.type === 'AssignmentExpression' &&
      opens(statement.expression.right)
      ? statement.expression.left.name
      : null;
  return statement.type === 'TryStatement' &&
    statement.finalizer == null &&
    statement.block.body.length === 1
    ? openedBy(statement.block.body[0])
    : null;
}

function isClosedOutside(node) {
  for (let at = node; at != null && !/Function/.test(at.type); at = at.parent)
    if (at.parent?.type === 'TryStatement' && at.parent.finalizer != null)
      return at.parent.finalizer !== at;
  return false;
}

// A call on the file between the open and the `try` that closes it leaks the
// file, and what the open created, when it throws.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      gap:
        'An error here leaves the file open, and its staging file on the ' +
        'disk. Move this into the `try` that closes the file.',
    },
  },
  create(context) {
    const source = context.getSourceCode();
    return {
      'BlockStatement, Program'(block) {
        block.body.forEach((statement, index) => {
          const name = openedBy(statement);
          const rest = block.body.slice(index + 1);
          const closing = rest.findIndex(({ finalizer }) => finalizer != null);
          if (name == null || closing < 1 || isClosedOutside(block)) return;
          const uses = new RegExp(`\\w\\(\\s*${name}\\b`);
          for (const between of rest.slice(0, closing))
            if (uses.test(source.getText(between)))
              context.report({ node: between, messageId: 'gap' });
        });
      },
    };
  },
};
