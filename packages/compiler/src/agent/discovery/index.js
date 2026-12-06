/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  discoveryOf,
  entityRecordsOf,
} from '../../design-system/semantics/projections.js';
import {
  addressKey,
  kindOfAddress,
} from '../../design-system/semantics/schema.js';

export const LEXICAL_VERSION = 1;
const tables = new WeakMap();

export function termsOf(text) {
  const pieces = text
    .normalize('NFC')
    .replace(/(?![A-Za-z0-9])\p{ASCII}|\p{White_Space}/gu, ' ')
    .replace(
      /([a-z])(?=[A-Z])|([A-Z])(?=[A-Z][a-z])|([A-Za-z])(?=[0-9])|([0-9])(?=[A-Za-z])/g,
      '$& ',
    )
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase())
    .split(' ')
    .filter(Boolean);
  return [...new Set(pieces)];
}

export const RELATIONS = [
  'child-of',
  'alias-of',
  'theme-override',
  'theme-extends',
  'related',
  'pairs-with',
  'alternative',
  'replacement',
];
export const DECLARED_RELATIONS = RELATIONS.slice(4);
export const basisOfRelation = (relation) =>
  DECLARED_RELATIONS.includes(relation) ? 'declared' : 'enforced';

export const FIELDS = [
  'name',
  'terms',
  'role',
  'parent',
  'description',
  'usage',
];

function termFields(record, kind) {
  const { entity, enforced, meta } = record;
  const name = entity[kind];
  const parent =
    kind === 'token'
      ? [enforced.category]
      : [
          kind !== 'recipe' ? entity.recipe : undefined,
          kind === 'value' ? entity.variant : undefined,
        ];
  return [
    [name],
    meta?.terms ?? [],
    [meta?.semanticRole],
    parent,
    [meta?.description],
    meta?.usage ?? [],
  ].map((values) => [
    ...new Set(values.filter((value) => value !== undefined).flatMap(termsOf)),
  ]);
}

function indexEdges(row, indexes) {
  const {
    record: { entity, enforced, meta },
    kind,
  } = row;
  const edges = new Map();
  const add = (relation, address) => {
    const index = indexes.get(addressKey(address));
    if (index === undefined) return;
    if (!edges.has(relation)) edges.set(relation, new Set());
    edges.get(relation).add(index);
  };
  if (entity.recipe !== undefined && kind !== 'recipe') {
    add('child-of', { recipe: entity.recipe });
    if (kind === 'value')
      add('child-of', { recipe: entity.recipe, variant: entity.variant });
  }
  if (kind === 'token' && enforced.ref !== undefined)
    add('alias-of', { token: enforced.ref });
  if (kind === 'theme') {
    if (enforced.extends !== undefined)
      add('theme-extends', { theme: enforced.extends });
    for (const token of enforced.overrides ?? [])
      add('theme-override', { token });
    for (const token of Object.keys(enforced.remaps ?? {}))
      add('theme-override', { token });
  }
  for (const { relation, target } of meta?.relations ?? []) {
    if (relation !== 'implemented-by') add(relation, target);
  }
  if (meta?.deprecated?.replacement !== undefined)
    add('replacement', meta.deprecated.replacement);
  return edges;
}

function buildTable(snapshot) {
  const records = entityRecordsOf(snapshot);
  const indexes = new Map(
    records.map(({ entity }, index) => [addressKey(entity), index]),
  );
  const rows = new Map();
  const roles = new Set();
  const properties = new Map(
    Object.entries(snapshot.tooling.manifest.properties.byProperty).map(
      ([property, { tokens }]) => [property, new Set(tokens)],
    ),
  );
  const edges = new Map();
  const categories = new Set();
  const postings = new Map();
  records.forEach((record, index) => {
    const kind = kindOfAddress(record.entity);
    const row = { index, record, kind: kind === 'axis' ? 'variant' : kind };
    row.edges = indexEdges(row, indexes);
    edges.set(index, row.edges);
    if (kind === 'system' || kind === 'property') return;
    const fields = termFields(record, row.kind);
    row.name = fields[0];
    row.components = (record.meta?.relations ?? [])
      .filter(({ relation }) => relation === 'implemented-by')
      .map(({ target }) => target.component);
    fields.forEach((terms, field) => {
      terms.forEach((term) => {
        if (!postings.has(term)) postings.set(term, []);
        postings.get(term).push({ index, field });
      });
    });
    if (record.meta?.semanticRole !== undefined)
      roles.add(record.meta.semanticRole);
    if (row.kind === 'token') categories.add(record.enforced.category);
    rows.set(index, row);
  });
  return {
    rows,
    edges,
    roles,
    properties,
    categories,
    categoryOrder: [...categories].sort(),
    postings,
    vocabulary: [...postings.keys()].sort(),
  };
}

export function tableOf(scope, snapshot) {
  const { schemaVersion, digest } = discoveryOf(snapshot);
  const key = JSON.stringify([
    snapshot.identity.systemId,
    schemaVersion,
    digest,
    LEXICAL_VERSION,
  ]);
  const cached = tables.get(scope);
  if (cached?.key === key) return cached.table;
  tables.delete(scope);
  const table = buildTable(snapshot);
  tables.set(scope, { key, table });
  return table;
}

function lowerBound(sorted, term) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (sorted[mid] < term) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Best hit per entity. Sorted terms break equal-cost ties by code unit. */
export function hitsFor(table, term) {
  const best = new Map();
  for (
    let i = lowerBound(table.vocabulary, term);
    i < table.vocabulary.length;
    i++
  ) {
    const matched = table.vocabulary[i];
    const exact = matched === term;
    if (!exact && (term.length < 2 || !matched.startsWith(term))) break;
    for (const { index, field } of table.postings.get(matched)) {
      const cost = 2 * field + Number(!exact);
      if (best.has(index) && best.get(index).cost <= cost) continue;
      best.set(index, {
        via: 'text',
        basis: field === 0 || field === 3 ? 'enforced' : 'declared',
        field: FIELDS[field],
        term,
        hit: exact ? 'exact' : 'prefix',
        matched,
        cost,
      });
    }
  }
  return best;
}
