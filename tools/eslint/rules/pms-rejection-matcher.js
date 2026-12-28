/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// A refusal test without a matcher passes on any error, also on a TypeError of
// the test itself or on an older refusal.
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      matcher:
        'Any error satisfies this. Name the refusal that you expect, for ' +
        'example `{ code: Codes.X }` or a function that checks its fields.',
    },
  },
  create: (context) => ({
    "CallExpression[callee.object.name='assert'][callee.property.name=/^(rejects|throws)$/][arguments.length<2]":
      (node) => context.report({ node, messageId: 'matcher' }),
    "CallExpression[arguments.length=0][callee.property.name=/^toThrow(Error)?$/]:not([callee.object.property.name='not'])":
      (node) => context.report({ node, messageId: 'matcher' }),
  }),
};
