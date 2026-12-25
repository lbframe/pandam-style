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

export function candidateReferences(ctx, rev, record) {
  const query = record?.candidatesQuery;
  if (query?.method !== 'diagnostics.candidates') return [];
  return [
    {
      operation: 'diagnostics.candidates',
      view: ctx.view,
      input: {
        rev,
        domain: query.domain,
        page: { offset: 0, limit: ctx.viewLimits.pageLimit },
      },
    },
  ];
}

function nextReferences(ctx, operation, limit, packed, rev) {
  const references = [];
  if (packed.truncated)
    references.push(continuation(ctx, operation, packed.nextOffset, limit));
  for (const entry of packed.withheld)
    references.push(readReference(ctx.view, rev, entry));
  return references;
}

/**
 * `diagnostics.candidates`: one page of a category's public candidate domain,
 * from the current revision's own design system (§3.12). Withheld records are
 * addressed through the category enumeration, so no address depends on a
 * diagnostic or carries a category name (BV-1).
 */
export async function diagnosticsCandidates(ctx) {
  const { input, hooks } = ctx;
  const { offset, limit } = pageWindow(ctx);
  const { identities, value } = await hooks.candidates(
    input.rev,
    {
      selector: input.domain,
      offset,
      limit,
      candidateLimit: ctx.viewLimits.candidatesPerDiagnostic,
    },
    ctx.beforeStart,
  );
  if (value.rejected != null) throw rejectRequest(value.rejected);
  const domain =
    value.categoryIndex == null
      ? input.domain
      : { kind: 'category-index', index: value.categoryIndex };
  const packed = pack(ctx, {
    records: value.entries,
    offset,
    total: value.total,
    addressOf: (index) => ({ kind: 'candidate', domain, index }),
  });
  const rev = identities.revision;
  return {
    identities,
    result: {
      page: agentPage('candidates', offset, packed, value.total),
      categoriesTotal: value.categoriesTotal,
      categoryIndex: value.categoryIndex,
    },
    page: envelopePage(offset, limit, packed, value.total),
    withheld: packed.withheld,
    references: nextReferences(
      ctx,
      'diagnostics.candidates',
      limit,
      packed,
      rev,
    ),
  };
}

/** `diagnostics.affected`: the complete affected list, recomputed (§3.10). */
export async function diagnosticsAffected(ctx) {
  const { input, hooks } = ctx;
  const { offset, limit } = pageWindow(ctx);
  const { identities, value } = await hooks.affected(
    input.rev,
    { offset, limit },
    ctx.beforeStart,
  );
  const packed = pack(ctx, {
    records: value.entries,
    offset,
    total: value.total,
    addressOf: (index) => ({ kind: 'affected', index }),
  });
  const rev = identities.revision;
  return {
    identities,
    result: { page: agentPage('affected', offset, packed, value.total) },
    page: envelopePage(offset, limit, packed, value.total),
    withheld: packed.withheld,
    references: nextReferences(ctx, 'diagnostics.affected', limit, packed, rev),
  };
}

export async function diagnosticsCompare(ctx) {
  const { input, hooks } = ctx;
  const { offset, limit } = pageWindow(ctx);
  const { identities, value } = await hooks.compareDiagnostics(
    input.rev,
    input.baseline,
    ctx.beforeStart,
  );
  // Records carry at most eight fixed-width IDs and no baseline text. They
  // fit the minimum record ceiling, so only offset continuation is needed.
  const packed = pack(ctx, {
    records: value.slice(offset, offset + limit),
    offset,
    total: value.length,
  });
  return {
    identities,
    result: {
      page: agentPage('diagnostic-comparison', offset, packed, value.length),
      from: input.baseline.origin,
      to: identities.revision,
    },
    page: envelopePage(offset, limit, packed, value.length),
  };
}
