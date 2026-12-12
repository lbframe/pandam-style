/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { packRecords, recordInfo } from '../../protocol/envelope.js';
import { queryTerms } from '../discovery/query.js';
import {
  agentPage,
  continuation,
  envelopePage,
  pageWindow,
  readReference,
  rejectRequest,
} from '../handlers/pages.js';
import { CONTEXT_SECTIONS } from '../schemas.js';
import { buildContext, contextItem } from './items.js';
import { contextImportOf, resolveFileScope } from './files.js';
import { CONTEXT_VERSION } from './schema.js';
import { contextUsageOf } from './usage.js';

const emptyCounts = () => ({
  total: 0,
  bytes: 0,
  before: 0,
  returned: 0,
  withheld: 0,
  after: 0,
});

const usageUnavailable = { state: 'unavailable', reason: 'usage-unavailable' };

function fileSection(usage, unavailable) {
  if (usage.state === 'not-requested')
    return { state: 'unavailable', reason: 'no-file-input' };
  return unavailable ? usageUnavailable : { state: 'listed', ...emptyCounts() };
}

function coverage(items, level, offset, packed, usage, imports) {
  const sections = Object.fromEntries(
    CONTEXT_SECTIONS.map((section) => [section, { state: 'not-requested' }]),
  );
  const listed =
    level === 'summary'
      ? ['contract']
      : level === 'contract'
        ? ['contract', 'capability', 'verification']
        : ['contract', 'capability', 'verification', 'guidance', 'example'];
  for (const section of listed)
    sections[section] = { state: 'listed', ...emptyCounts() };
  if (level !== 'summary')
    sections.import = fileSection(usage, imports === null);
  if (level === 'examples')
    sections.convention = fileSection(usage, usage.state === 'unavailable');
  const essential = { ...emptyCounts(), largest: 0 };
  const returnedEnd = offset + packed.returned;
  const coveredEnd = returnedEnd + packed.withheld.length;
  items.forEach((item, index) => {
    const bucket =
      index < offset
        ? 'before'
        : index < returnedEnd
          ? 'returned'
          : index < coveredEnd
            ? 'withheld'
            : 'after';
    const { bytes } = recordInfo(item);
    const section = sections[item.section];
    section.total++;
    section.bytes += bytes;
    section[bucket]++;
    if (item.selection.class === 'essential') {
      essential.total++;
      essential.bytes += bytes;
      essential.largest = Math.max(essential.largest, bytes);
      essential[bucket]++;
    }
  });
  essential.bytes += Math.max(essential.total - 1, 0);
  return {
    essential: {
      ...essential,
      state: essential.returned === essential.total ? 'complete' : 'split',
    },
    sections,
  };
}

export async function context(ctx) {
  const { task, level = 'contract', budget } = ctx.input;
  const withFiles = Boolean(task.files?.length || task.regions?.length);
  const observeUsage = withFiles && level !== 'summary';
  const text = task.objective?.text;
  if (!withFiles && !task.entities?.length && text === undefined)
    throw rejectRequest('empty-task');
  const { terms, rejected } = queryTerms({ text });
  if (rejected !== undefined) throw rejectRequest(rejected);
  if (task.regions?.some(({ start, end }) => start.line > end.line))
    throw rejectRequest('invalid-region');
  const { identities, value } = await ctx.hooks.discoverySnapshot(
    ctx.input.rev,
    'context',
    ctx.beforeStart,
    { withFiles, observeUsage, observeImports: observeUsage },
  );
  const fileScope = resolveFileScope(value.files ?? [], task);
  const usage = contextUsageOf(value);
  const built = buildContext(
    value,
    ctx.registry,
    fileScope.task,
    level,
    terms,
    usage,
    fileScope.indexes,
  );
  const usageSummary = !observeUsage
    ? { state: 'not-requested' }
    : usage === null
      ? usageUnavailable
      : {
          state: 'observed',
          files: fileScope.indexes.length,
          observed: fileScope.indexes.filter((index) =>
            usage.isObserved(value.files[index]),
          ).length,
        };
  const { items } = built;
  const { offset, limit: pageLimit } = pageWindow(ctx);
  const requestedItems = budget.items ?? 256;
  const limit = Math.min(requestedItems, pageLimit);
  const bytes = Math.min(budget.bytes, ctx.budget.remaining);
  const ceiling = Math.min(ctx.viewLimits.recordCeiling, bytes);
  const packed = packRecords({
    records: items.slice(offset, offset + limit),
    offset,
    total: items.length,
    ceiling,
    budget: bytes,
    addressOf(index) {
      const { section, subject, selection } = items[index];
      return { kind: 'context-item', section, subject, selection };
    },
  });
  ctx.budget.remaining -= packed.used;

  const references = [];
  if (packed.truncated)
    references.push(
      continuation(
        { view: ctx.view, input: { ...ctx.input, task: built.task } },
        'context',
        packed.nextOffset,
        limit,
      ),
    );
  for (const record of packed.withheld) {
    const reference = readReference(ctx.view, identities.revision, record);
    reference.input.page.limit = Math.min(reference.input.page.limit, bytes);
    references.push(reference);
  }
  const summary = {
    contextVersion: CONTEXT_VERSION,
    level,
    inputs: { ...fileScope.inputs, ...built.inputs },
    usage: usageSummary,
    ...coverage(items, level, offset, packed, usageSummary, value.imports),
    budget: {
      unit: 'record-bytes',
      bytes: { requested: budget.bytes, limit: bytes, used: packed.used },
      items: { requested: requestedItems, limit, used: packed.returned },
      ceiling,
    },
    next:
      packed.withheld.length > 0
        ? 'read-withheld'
        : packed.truncated
          ? 'continue'
          : 'none',
  };
  return {
    identities,
    result: {
      page: agentPage('context', offset, packed, items.length),
      summary,
    },
    page: envelopePage(offset, limit, packed, items.length),
    withheld: packed.withheld,
    references,
  };
}

export async function readContextItem(ctx, address) {
  const { section, subject, selection } = address;
  const observeImports = section === 'import';
  const withFiles = section === 'convention' || observeImports;
  const observeUsage = withFiles || selection.via === 'file-usage';
  const { identities, value } = await ctx.hooks.discoverySnapshot(
    ctx.input.rev,
    'records.read',
    ctx.beforeStart,
    { withFiles, observeUsage, observeImports },
  );
  const usage = contextUsageOf(value);
  if (
    selection.via === 'file-usage' &&
    !usage?.usingFiles(subject.entity).length
  )
    throw rejectRequest('index-out-of-range');
  const record = contextItem(
    value,
    ctx.registry,
    section,
    subject,
    selection.via,
    observeImports
      ? contextImportOf(value, usage, subject.file)
      : withFiles
        ? usage?.convention(subject)
        : undefined,
  );
  if (record.selection.class !== selection.class)
    throw rejectRequest('index-out-of-range');
  return { identities, record };
}
