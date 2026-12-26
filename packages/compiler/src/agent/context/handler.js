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
import { changeOf, contextChanges, rowsOf, selectionBasis } from './delta.js';
import { contextCursorOf, contextIdentityOf } from './identity.js';
import { buildContext, contextItem, resolveEntities } from './items.js';
import { contextImportOf, resolveFileScope } from './files.js';
import { CONTEXT_VERSION } from './schema.js';
import { contextUsageOf } from './usage.js';
import { violationCounts } from './violations.js';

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

/** The item a record of either list holds. A removal holds none. */
const itemOf = (record) =>
  record.kind === 'pandamstyle-context-change' ? record.item : record;

function coverage(records, level, offset, packed, usage, value) {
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
  sections.violation =
    value.violations === null
      ? { state: 'unavailable', reason: 'not-validated' }
      : { state: 'listed', ...emptyCounts() };
  if (level !== 'summary')
    sections.import = fileSection(usage, value.imports === null);
  if (level === 'examples')
    sections.convention = fileSection(usage, usage.state === 'unavailable');
  const essential = { ...emptyCounts(), largest: 0 };
  const returnedEnd = offset + packed.returned;
  const coveredEnd = returnedEnd + packed.withheld.length;
  records.forEach((record, index) => {
    // `delta.removed` counts the removals.
    const item = itemOf(record);
    if (item === undefined) return;
    const bucket =
      index < offset
        ? 'before'
        : index < returnedEnd
          ? 'returned'
          : index < coveredEnd
            ? 'withheld'
            : 'after';
    const { bytes } = recordInfo(record);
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
  const { task, level = 'contract', budget, since } = ctx.input;
  const withFiles = Boolean(task.files?.length || task.regions?.length);
  const named = task.diagnostics ?? [];
  const observeUsage = withFiles && level !== 'summary';
  const text = task.objective?.text;
  if (
    !withFiles &&
    named.length === 0 &&
    !task.entities?.length &&
    text === undefined
  )
    throw rejectRequest('empty-task');
  const { terms, rejected } = queryTerms({ text });
  if (rejected !== undefined) throw rejectRequest(rejected);
  if (task.regions?.some(({ start, end }) => start.line > end.line))
    throw rejectRequest('invalid-region');
  const snapshot = await ctx.hooks.discoverySnapshot(
    ctx.input.rev,
    'context',
    ctx.beforeStart,
    {
      withFiles,
      observeUsage,
      observeImports: observeUsage,
      withDiagnostics: true,
      observeDiagnostics: named.length > 0,
      withCompilation: true,
    },
  );
  const { identities, value } = snapshot;
  if (named.some(({ index }) => index >= value.violations.length))
    throw rejectRequest('index-out-of-range');
  const fileScope = resolveFileScope(value.files ?? [], task);
  const entities = resolveEntities(value, task.entities ?? []);
  const canonicalTask = {
    ...fileScope.task,
    ...(task.entities === undefined ? {} : { entities: entities.selectors }),
  };

  // The rest of this function is synchronous, so the retention stays bound to
  // the snapshot it reads.
  const retention = ctx.binding.contextRetention(contextIdentityOf(snapshot));
  const cursor = contextCursorOf(identities, {
    level,
    files: fileScope.scope.files,
    regions: fileScope.scope.regions,
    diagnostics: [...new Set(named.map(({ index }) => index))].sort(
      (a, b) => a - b,
    ),
    entities: entities.indexes,
    intent: task.objective?.intent,
    terms,
  });
  const usage = contextUsageOf(value);
  let built = retention.get(cursor);
  if (built === undefined) {
    built = buildContext(
      value,
      ctx.registry,
      canonicalTask,
      level,
      terms,
      usage,
      fileScope,
      entities,
    );
    retention.put(cursor, built);
  }
  const { items } = built;
  const basis = selectionBasis(value, level, terms);
  const held = since === undefined ? undefined : retention.held(since);
  const changes =
    held === undefined ? null : contextChanges(held, value, items, basis);
  const records = changes === null ? items : changes.records;
  // Without the earlier list there is nothing to compare: the answer is the
  // whole list from its start, and its continuations no longer name a base.
  const restarted = since !== undefined && changes === null;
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
  const window = pageWindow(ctx);
  const offset = restarted ? 0 : window.offset;
  const requestedItems = budget.items ?? 256;
  const limit = Math.min(requestedItems, window.limit);
  const bytes = Math.min(budget.bytes, ctx.budget.remaining);
  const ceiling = Math.min(ctx.viewLimits.recordCeiling, bytes);
  const packed = packRecords({
    records: records.slice(offset, offset + limit),
    offset,
    total: records.length,
    ceiling,
    budget: bytes,
    addressOf(index) {
      const record = records[index];
      const { section, subject, selection } = itemOf(record);
      const address = { section, subject, selection };
      if (changes === null) return { kind: 'context-item', ...address };
      const { change, effect, index: position, base } = record;
      return {
        kind: 'context-change',
        change,
        effect,
        index: position,
        ...(base === undefined ? {} : { base }),
        ...address,
      };
    },
  });
  ctx.budget.remaining -= packed.used;

  const references = [];
  if (packed.truncated) {
    const input = { ...ctx.input, task: canonicalTask };
    if (restarted) delete input.since;
    references.push(
      continuation(
        { view: ctx.view, input },
        'context',
        packed.nextOffset,
        limit,
      ),
    );
  }
  for (const record of packed.withheld) {
    const reference = readReference(ctx.view, identities.revision, record);
    reference.input.page.limit = Math.min(reference.input.page.limit, bytes);
    references.push(reference);
  }
  // Only the page that ends a list names it, so that a caller which stopped
  // early has no name for constraints it never received.
  const retained =
    !packed.truncated &&
    retention.retain(cursor, { basis, rows: rowsOf(value, items) });
  const summary = {
    contextVersion: CONTEXT_VERSION,
    level,
    inputs: {
      ...fileScope.inputs,
      diagnostics: { given: named.length },
      entities: entities.counts,
      objective: { terms: terms.length, ...built.objective },
    },
    usage: usageSummary,
    ...coverage(records, level, offset, packed, usageSummary, value),
    violations: violationCounts(value.violations, items),
    cursor: retained ? cursor : null,
    delta:
      since === undefined
        ? { state: 'not-requested' }
        : changes === null
          ? { state: 'fresh', reason: 'base-unavailable' }
          : { state: 'delta', base: since, ...changes.summary },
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
      page: agentPage(
        changes === null ? 'context' : 'context-changes',
        offset,
        packed,
        records.length,
      ),
      summary,
    },
    page: envelopePage(offset, limit, packed, records.length),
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
    {
      withFiles,
      observeUsage,
      observeImports,
      observeDiagnostics: section === 'violation',
    },
  );
  const usage = contextUsageOf(value);
  if (
    selection.via === 'file-usage' &&
    !usage?.usingFiles(subject.entity).length
  )
    throw rejectRequest('index-out-of-range');
  const item = contextItem(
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
  if (item.selection.class !== selection.class)
    throw rejectRequest('index-out-of-range');
  return {
    identities,
    record: address.kind === 'context-change' ? changeOf(address, item) : item,
  };
}
