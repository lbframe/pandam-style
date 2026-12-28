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
import { observedUsage } from './usage.js';

async function compute(ctx, input, offset, limit, operation) {
  const { rejected, terms } = queryTerms(input);
  if (rejected !== undefined) throw rejectRequest(rejected);
  const usageFilter = input.filter?.usage;
  const { identities, value } = await ctx.hooks.discoverySnapshot(
    ctx.input.rev,
    operation,
    ctx.beforeStart,
    { observeUsage: usageFilter !== undefined },
  );
  return {
    identities,
    ...queryVocabulary(value, {
      terms,
      filter: input.filter,
      offset,
      limit,
      usage:
        usageFilter === undefined
          ? undefined
          : observedUsage(value).filter(usageFilter.file),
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

async function usageAt(ctx, selector, operation) {
  const { identities, value } = await ctx.hooks.discoverySnapshot(
    ctx.input.rev,
    operation,
    ctx.beforeStart,
    { observeUsage: true },
  );
  const usage = observedUsage(value);
  const entityIndex = value.select(selector).index;
  if (entityIndex === undefined)
    throw rejectRequest(
      operation === 'records.read' ? 'index-out-of-range' : 'unknown-entity',
    );
  return {
    identities,
    entityIndex,
    coverage: usage.coverage,
    ...usage.forEntity(entityIndex),
  };
}

export async function queryUsages(ctx) {
  const { offset, limit } = pageWindow(ctx);
  const { identities, entityIndex, coverage, support, state, files } =
    await usageAt(ctx, ctx.input.entity, 'query.usages');
  const total = files.length;
  const packed = pack(ctx, {
    records: files.slice(offset, offset + limit).map((file) => ({ file })),
    offset,
    total,
    addressOf: (index) => ({ kind: 'usage', entity: entityIndex, index }),
  });
  const references = packed.withheld.map((record) =>
    readReference(ctx.view, identities.revision, record),
  );
  if (packed.truncated)
    references.unshift(
      continuation(ctx, 'query.usages', packed.nextOffset, limit),
    );
  return {
    identities,
    result: {
      page: agentPage('usages', offset, packed, total),
      entityIndex,
      support,
      state,
      coverage,
    },
    page: envelopePage(offset, limit, packed, total),
    withheld: packed.withheld,
    references,
  };
}

export async function readUsage(ctx, address) {
  const { identities, files } = await usageAt(
    ctx,
    { kind: 'index', index: address.entity },
    'records.read',
  );
  const file = files[address.index];
  if (file === undefined) throw rejectRequest('index-out-of-range');
  return { identities, record: { file } };
}
