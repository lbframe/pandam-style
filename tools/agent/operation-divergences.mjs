/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** One mutation per class of fact the reference states. */
export const DIVERGENCES = {
  'a missing operation': ({ operations }) => operations.pop(),
  'an extra operation': ({ operations }) =>
    operations.push({ ...operations[0], name: 'absent.operation' }),
  'a schema limit': ({ operations }) => {
    const { input } = operations.find(
      ({ name }) => name === 'protocol.operations',
    );
    input.properties.names.maxItems += 1;
  },
  'an error reason': ({ operations }) =>
    operations[0].errors[0].reasons.push('absent-reason'),
  'a workflow step': ({ workflows }) => workflows[0].sequence.pop(),
  'a request limit': ({ limits }) => {
    limits.request.maxRequestBytes += 1;
  },
  'a compact view limit': ({ limits }) => {
    limits.compact.pageLimit += 1;
  },
  'a detail view limit': ({ limits }) => {
    limits.detail.maxResponseBytes += 1;
  },
};
