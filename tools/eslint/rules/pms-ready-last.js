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
    const said = new Set();
    const source = context.getSourceCode();
    const WRITES = /process\.(?:stdout\.write|send)\??\.?\(|console\.log\(/;
    const blockOf = (node) => {
      let at = node;
      while (at.parent && !/^(?:Program|BlockStatement)$/.test(at.parent.type))
        at = at.parent;
      return at.parent;
    };
    // `const print = (value) => process.stdout.write(...)` says it too.
    const isPrinter = ({ callee }) => {
      if (callee.type !== 'Identifier') return false;
      for (let scope = context.getScope(); scope; scope = scope.upper) {
        const definition = scope.set.get(callee.name)?.defs[0]?.node;
        if (definition != null)
          return WRITES.test(source.getText(definition).slice(0, 200));
      }
      return false;
    };
    return {
      CallExpression(node) {
        const { callee } = node;
        const signal =
          callee.type === 'MemberExpression' &&
          callee.object.name === 'process' &&
          /^(?:on|once)$/.test(callee.property.name) &&
          SIGNAL.test(node.arguments[0]?.value ?? '')
            ? node.arguments[0].value
            : null;
        if (signal != null) {
          if (said.has(blockOf(node)))
            context.report({ node, messageId: 'late', data: { signal } });
        } else if (
          WRITES.test(`${source.getText(callee)}(`) ||
          isPrinter(node)
        ) {
          said.add(blockOf(node));
        }
      },
    };
  },
};
