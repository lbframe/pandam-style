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

export async function impact(ctx) {
  const { offset, limit } = pageWindow(ctx);
  const scope = ctx.input.scope ?? 'direct-compiler-sites';
  const shared = scope === 'shared-definition';
  const { identities, value } = await ctx.hooks.impact(
    ctx.input.rev,
    { selector: ctx.input.entity, scope, offset, limit },
    ctx.beforeStart,
  );
  if (value.rejected != null) throw rejectRequest(value.rejected);
  const {
    entries,
    total,
    entityIndex,
    entityDigest,
    origin,
    completeness,
    limitations,
  } = value;
  const packed = pack(ctx, {
    records: entries,
    offset,
    total,
    addressOf: (index) => ({
      kind: shared ? 'impact-record' : 'usage-site',
      entityIndex,
      index,
    }),
  });
  const rev = identities.revision;
  const references = packed.withheld.map((record) =>
    readReference(ctx.view, rev, record),
  );
  if (packed.truncated) {
    references.unshift(
      continuation(
        {
          ...ctx,
          input: {
            rev,
            entity: { kind: 'index', index: entityIndex },
            ...(shared ? { scope } : {}),
          },
        },
        'impact',
        packed.nextOffset,
        limit,
      ),
    );
  }
  return {
    identities,
    result: {
      page: agentPage(
        shared ? 'shared-definition-impact' : 'usage-sites',
        offset,
        packed,
        total,
      ),
      entityIndex,
      entityDigest,
      origin,
      scope,
      completeness,
      limitations,
    },
    page: envelopePage(offset, limit, packed, total),
    withheld: packed.withheld,
    references,
  };
}
