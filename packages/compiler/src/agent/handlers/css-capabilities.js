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
} from './pages.js';

export async function cssCapabilities(ctx) {
  const { offset, limit } = pageWindow(ctx);
  const { identities, value } = await ctx.hooks.cssCapabilities(
    ctx.input.rev,
    { feature: ctx.input.feature, offset, limit },
    ctx.beforeStart,
  );
  const { entries, indexes, total, ...summary } = value;
  const packed = pack(ctx, {
    records: entries,
    offset,
    total,
    addressOf: (index) => ({
      kind: 'css-capability',
      index: indexes == null ? index : indexes[index - offset],
    }),
  });
  const references = packed.withheld.map((record) =>
    readReference(ctx.view, identities.revision, record),
  );
  if (packed.truncated)
    references.unshift(
      continuation(ctx, 'css.capabilities', packed.nextOffset, limit),
    );
  return {
    identities,
    result: {
      ...summary,
      page: agentPage('css-capabilities', offset, packed, total),
    },
    page: envelopePage(offset, limit, packed, total),
    withheld: packed.withheld,
    references,
  };
}
