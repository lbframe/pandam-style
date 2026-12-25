/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

export async function collectOperationReference(dispatch, compilerVersion) {
  const records = [];
  let input = {};
  for (;;) {
    const response = await dispatch(input);
    if (response.outcome !== 'success' || response.withheld.length !== 0)
      throw new Error('The local operation catalog is incomplete.');

    const { protocol, protocolVersion, page } = response.result;
    const { stringLengthUnit, ...limits } = response.result.limits;
    const { truncated, nextOffset, offset, limit, total } = response.page;
    if (offset !== records.length)
      throw new Error('The local operation catalog skipped records.');
    records.push(...page.records);
    if (!truncated) {
      if (records.length !== total)
        throw new Error('The local operation catalog ended early.');
      return {
        compilerVersion,
        protocol,
        protocolVersion,
        stringLengthUnit,
        limits,
        operations: records
          .filter(({ status }) => status === 'implemented')
          .map(({ availability: _availability, ...operation }) => operation),
      };
    }
    if (nextOffset <= offset || nextOffset !== records.length)
      throw new Error('The local operation catalog did not advance correctly.');
    input = { page: { offset: nextOffset, limit } };
  }
}

export function referenceBytes(reference) {
  return Buffer.from(JSON.stringify(reference, null, 2) + '\n');
}
