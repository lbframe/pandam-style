/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const CLOCKS = new Set(['now', 'hrtime', 'bigint']);
const DURATION = /(?:elapsed|duration|_ms|Ms)$/;
const UPPER = new Set(['toBeLessThan', 'toBeLessThanOrEqual']);

const nameOf = (node) =>
  node.type === 'Identifier'
    ? node.name
    : node.type === 'MemberExpression' && !node.computed
      ? node.property.name
      : null;

// An upper bound on a measured time fails on a loaded machine and proves
// nothing on a fast one.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      elapsed:
        'An upper bound on elapsed time fails on a loaded machine. Assert the ' +
        'fact itself: count the work done, use fake timers, or order two ' +
        'events. A limit that only stops a hang belongs to the wait helper.',
    },
  },
  create(context) {
    const source = context.getSourceCode();
    const clock = (node) =>
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      ['Date', 'performance', 'process', 'hrtime'].includes(
        nameOf(node.callee.object),
      ) &&
      CLOCKS.has(nameOf(node.callee));
    // A difference that contains a clock call, directly or through a constant.
    function measured(node, depth = 0) {
      if (node == null || depth > 4) return false;
      if (node.type === 'BinaryExpression' && node.operator === '-')
        return reads(node.left);
      if (node.type === 'CallExpression' && node.callee.name === 'Number')
        return measured(node.arguments[0], depth + 1);
      if (node.type === 'BinaryExpression' && /[*/]/.test(node.operator))
        return measured(node.left, depth + 1);
      if (node.type === 'Identifier')
        return measured(initOf(node), depth + 1) || DURATION.test(node.name);
      return DURATION.test(nameOf(node) ?? '');
    }
    function reads(node) {
      return (
        clock(node) || (node.type === 'Identifier' && clock(initOf(node) ?? {}))
      );
    }
    function initOf(node) {
      let scope = context.getScope();
      while (scope != null) {
        const variable = scope.set.get(node.name);
        if (variable != null) {
          const definition = variable.defs[0]?.node;
          return definition?.type === 'VariableDeclarator' &&
            definition.parent.kind === 'const'
            ? definition.init
            : null;
        }
        scope = scope.upper;
      }
      return null;
    }
    const report = (node) => context.report({ node, messageId: 'elapsed' });
    return {
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type === 'MemberExpression' &&
          UPPER.has(nameOf(callee)) &&
          callee.object.type === 'CallExpression' &&
          callee.object.callee.name === 'expect' &&
          measured(callee.object.arguments[0])
        )
          report(node);
        if (/^assert(?:\.ok)?$/.test(source.getText(callee))) {
          const test = node.arguments[0];
          if (
            test?.type === 'BinaryExpression' &&
            ((/^<=?$/.test(test.operator) && measured(test.left)) ||
              (/^>=?$/.test(test.operator) && measured(test.right)))
          )
            report(node);
        }
      },
    };
  },
};
