/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  agentPage,
  continuation,
  envelopePage,
  pack,
  pageWindow,
  readReference,
  rejectRequest,
} from './pages.js';

export async function describe(ctx) {
  const { offset, limit } = pageWindow(ctx);
  const { identities, value } = await ctx.hooks.describe(
    ctx.input.rev,
    { selector: ctx.input.entity, offset, limit },
    ctx.beforeStart,
  );
  if (value.rejected != null) throw rejectRequest(value.rejected);
  const { entries, indexes, index, entitiesTotal, total } = value;
  const packed = pack(ctx, {
    records: entries,
    offset,
    total,
    addressOf: (position) => ({
      kind: 'entity',
      index: indexes[position - offset],
    }),
  });
  const rev = identities.revision;
  const references = packed.withheld.map((record) =>
    readReference(ctx.view, rev, record),
  );
  if (packed.truncated) {
    references.unshift(
      continuation(
        { ...ctx, input: { rev, entity: { kind: 'index', index } } },
        'describe',
        packed.nextOffset,
        limit,
      ),
    );
  }
  return {
    identities,
    result: {
      page: agentPage('entities', offset, packed, total),
      entityIndex: index,
      entitiesTotal,
    },
    page: envelopePage(offset, limit, packed, total),
    withheld: packed.withheld,
    references,
  };
}
