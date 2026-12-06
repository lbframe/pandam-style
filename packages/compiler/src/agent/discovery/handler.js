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
} from '../handlers/pages.js';
import { queryTerms, queryVocabulary } from './query.js';

async function compute(ctx, input, offset, limit, operation) {
  const { rejected, terms } = queryTerms(input);
  if (rejected !== undefined) throw rejectRequest(rejected);
  const { identities, value } = await ctx.hooks.discoverySnapshot(
    ctx.input.rev,
    operation,
    ctx.beforeStart,
  );
  return {
    identities,
    ...queryVocabulary(value.scope, value.snapshot, {
      terms,
      filter: input.filter,
      offset,
      limit,
    }),
  };
}

export async function query(ctx) {
  const { offset, limit } = pageWindow(ctx);
  const { text, filter } = ctx.input;
  const selectors = {
    ...(text === undefined ? {} : { text }),
    ...(filter === undefined ? {} : { filter }),
  };
  const { identities, entries, total, summary } = await compute(
    ctx,
    selectors,
    offset,
    limit,
    'query',
  );
  const packed = pack(ctx, {
    records: entries,
    offset,
    total,
    addressOf: (index) => ({ kind: 'match', ...selectors, index }),
  });
  const references = packed.withheld.map((record) =>
    readReference(ctx.view, identities.revision, record),
  );
  if (packed.truncated)
    references.unshift(continuation(ctx, 'query', packed.nextOffset, limit));
  return {
    identities,
    result: { page: agentPage('matches', offset, packed, total), summary },
    page: envelopePage(offset, limit, packed, total),
    withheld: packed.withheld,
    references,
  };
}

export async function readMatch(ctx, address) {
  const { identities, entries } = await compute(
    ctx,
    address,
    address.index,
    1,
    'records.read',
  );
  if (entries.length === 0) throw rejectRequest('index-out-of-range');
  return { identities, record: entries[0] };
}
