/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  basisOfRelation,
  DECLARED_RELATIONS,
  hitsFor,
  LEXICAL_VERSION,
  RELATIONS,
  tableOf,
  termsOf,
} from './index.js';

const COMPATIBILITY = {
  unconstrained: 0,
  compatible: 0,
  'not-applicable': 1,
  incompatible: 2,
};
const RANK_KEYS = [
  'compatibility',
  'class',
  'whole',
  'unmatched',
  'cost',
  'deprecated',
];

export function compareMatches(left, right) {
  for (const key of RANK_KEYS) {
    const delta = left.rank[key] - right.rank[key];
    if (delta !== 0) return delta;
  }
  return left.entityIndex - right.entityIndex;
}

export function queryTerms({ text = '', filter }) {
  if (!text.isWellFormed()) return { rejected: 'ill-formed-text' };
  if (text !== text.normalize('NFC'))
    return { rejected: 'text-not-normalized' };
  const terms = termsOf(text);
  if (terms.length > 16) return { rejected: 'too-many-terms' };
  const kinds = filter?.kinds;
  if (
    kinds !== undefined &&
    (kinds.length === 0 || new Set(kinds).size !== kinds.length)
  )
    return { rejected: 'invalid-kinds' };
  return { terms };
}

function resolveFilters(table, select, filter) {
  const resolution = {};
  const resolve = (key, known) => {
    resolution[key] = known ? 'known' : 'unknown';
  };
  const result = { resolution };
  if (filter.category !== undefined) {
    result.category =
      filter.category.kind === 'category-index'
        ? table.categoryOrder[filter.category.index]
        : filter.category.category;
    resolve('category', table.categories.has(result.category));
  }
  if (filter.property !== undefined) {
    result.property = table.properties.get(filter.property.key);
    resolve('property', result.property !== undefined);
  }
  if (filter.role !== undefined) resolve('role', table.roles.has(filter.role));
  if (filter.relatedTo !== undefined) {
    result.relatedTo = select(filter.relatedTo).index;
    resolve('relatedTo', result.relatedTo !== undefined);
  }
  if (filter.component !== undefined) {
    const { module, export: name } = filter.component;
    result.components = new Set();
    for (const row of table.rows.values()) {
      if (
        row.components.some(
          (target) =>
            target.module === module &&
            (name === undefined || name === target.export),
        )
      )
        result.components.add(row.index);
    }
    resolve('component', result.components.size !== 0);
  }
  return result;
}

function propertyMatch(row, filter, resolved, tokenRefusal) {
  if (filter.property === undefined) return { state: 'unconstrained' };
  if (row.kind !== 'token') return { state: 'not-applicable' };
  if (resolved.property?.has(row.record.enforced.category) !== true) {
    return { state: 'incompatible' };
  }
  const reason = tokenRefusal(filter.property.key, row.record.entity.token);
  return reason == null
    ? { state: 'compatible' }
    : { state: 'incompatible', reason };
}

function relationTo(row, target, table) {
  if (target === undefined) return undefined;
  if (row.index === target) return 'self';
  const reverse = table.edges.get(target);
  return RELATIONS.find(
    (relation) =>
      row.edges.get(relation)?.has(target) ||
      reverse.get(relation)?.has(row.index),
  );
}

function testFilters(candidate, table, filter, resolved, excluded, observed) {
  const { row, compatibility, propertyReason, rank } = candidate;
  const {
    kind,
    record: { enforced, meta },
  } = row;
  const why = [];
  let keep = true;
  const check = (filterName, counter, passes, basis, details) => {
    if (passes) why.push({ via: `filter.${filterName}`, basis, ...details });
    else {
      keep = false;
      if (rank.class === 0) excluded[counter]++;
    }
  };
  if (filter.kinds !== undefined)
    check('kinds', 'kind', filter.kinds.includes(kind), 'enforced', { kind });
  if (filter.category !== undefined)
    check(
      'category',
      'category',
      kind === 'token' && enforced.category === resolved.category,
      'enforced',
      { category: enforced.category },
    );
  if (filter.property !== undefined) {
    const token = kind === 'token';
    const passes =
      resolved.property !== undefined &&
      (compatibility === 'compatible' || filter.property.show === 'all');
    check(
      'property',
      token ? 'incompatible' : 'notApplicable',
      passes,
      'enforced',
      {
        property: filter.property.key,
        ...(token ? { category: enforced.category } : {}),
        state: compatibility,
        ...(propertyReason === undefined ? {} : { reason: propertyReason }),
      },
    );
  }
  if (filter.role !== undefined)
    check('role', 'role', meta?.semanticRole === filter.role, 'declared', {
      role: filter.role,
    });
  if (filter.relatedTo !== undefined) {
    const relation = relationTo(row, resolved.relatedTo, table);
    check(
      'relatedTo',
      'relation',
      relation !== undefined,
      basisOfRelation(relation),
      {
        relation,
        from: { entityIndex: resolved.relatedTo },
      },
    );
  }
  if (filter.component !== undefined)
    check(
      'component',
      'component',
      resolved.components.has(row.index),
      'declared',
      {
        relation: 'implemented-by',
        verified: false,
      },
    );
  if (filter.deprecation !== undefined) {
    const deprecated = rank.deprecated === 1;
    check(
      'deprecation',
      'deprecated',
      filter.deprecation === 'include' ||
        (filter.deprecation === 'only') === deprecated,
      'declared',
      { deprecated },
    );
  }
  if (observed !== undefined) {
    check('usage', 'usage', observed.state === filter.usage.state, 'observed', {
      files: observed.files,
    });
    if (rank.class === 0 && observed.state === 'unknown')
      excluded.usageUnknown++;
  }
  return keep ? why : null;
}

function candidateOf(row, terms, hits, property, suggestion) {
  const { state: compatibility, reason: propertyReason } = property;
  return {
    row,
    entityIndex: row.index,
    compatibility,
    propertyReason,
    hits,
    suggestion,
    rank: {
      compatibility: COMPATIBILITY[compatibility],
      class: Number(suggestion !== undefined),
      whole: Number(
        terms.length === 0 ||
          terms.length !== row.name.length ||
          terms.some((term, i) => term !== row.name[i]),
      ),
      unmatched: terms.length - hits.length,
      cost: hits.reduce((sum, hit) => sum + hit.cost, 0),
      deprecated: Number(row.record.meta?.deprecated !== undefined),
    },
  };
}

function matchRecord(candidate, filterReasons, observed) {
  const { row, rank, hits, suggestion, compatibility } = candidate;
  const [replacement] = row.edges.get('replacement') ?? [];
  return {
    kind: 'pandamstyle-match',
    schemaVersion: 1,
    entity: row.record.entity,
    entityIndex: row.index,
    entityDigest: row.record.digest,
    class: suggestion === undefined ? 'match' : 'suggestion',
    status: {
      compatibility,
      deprecated: rank.deprecated === 1,
      ...(replacement === undefined
        ? {}
        : { replacement: { entityIndex: replacement } }),
    },
    ...(observed === undefined ? {} : { usage: { files: observed.files } }),
    rank,
    why: [
      ...hits,
      ...filterReasons,
      ...(suggestion === undefined ? [] : [suggestion]),
    ],
  };
}

/** Search a current consumer projection. The caller owns revision validation and packing. */
export function queryVocabulary(
  projection,
  { terms, filter = {}, offset, limit, usage },
) {
  const table = tableOf(projection);
  const resolved = resolveFilters(table, projection.select, filter);
  const matchProperty = (row) =>
    propertyMatch(row, filter, resolved, projection.tokenRefusal);
  const excluded = {
    kind: 0,
    category: 0,
    incompatible: 0,
    notApplicable: 0,
    role: 0,
    relation: 0,
    component: 0,
    deprecated: 0,
    usage: 0,
    usageUnknown: 0,
  };
  const unmatchedTerms = [];
  const hitsByIndex = new Map();
  terms.forEach((term, position) => {
    const hits = hitsFor(table, term);
    if (hits.size === 0) unmatchedTerms.push(position);
    for (const [index, hit] of hits) {
      if (!hitsByIndex.has(index)) hitsByIndex.set(index, []);
      hitsByIndex.get(index).push(hit);
    }
  });
  const seeds = new Map();
  const indexes = terms.length === 0 ? table.rows.keys() : hitsByIndex.keys();
  for (const index of indexes) {
    const row = table.rows.get(index);
    seeds.set(
      index,
      candidateOf(row, terms, hitsByIndex.get(index) ?? [], matchProperty(row)),
    );
  }
  const seedOrder = [...seeds.values()].sort(compareMatches);
  const suggestions = new Map();
  if (terms.length !== 0) {
    // Visit seeds in rank order, including those later excluded by filters.
    for (const seed of seedOrder) {
      for (const relation of DECLARED_RELATIONS) {
        for (const index of seed.row.edges.get(relation) ?? []) {
          const row = table.rows.get(index);
          if (row === undefined || seeds.has(index) || suggestions.has(index))
            continue;
          suggestions.set(
            index,
            candidateOf(row, terms, [], matchProperty(row), {
              via: 'suggestion',
              basis: 'declared',
              relation,
              from: { entityIndex: seed.entityIndex },
            }),
          );
        }
      }
    }
  }
  const accepted = [];
  const counts = { matches: 0, suggestions: 0 };
  for (const candidate of [...seedOrder, ...suggestions.values()]) {
    const observed = usage?.forEntity(candidate.entityIndex);
    const why = testFilters(
      candidate,
      table,
      filter,
      resolved,
      excluded,
      observed,
    );
    if (why === null) continue;
    counts[candidate.suggestion === undefined ? 'matches' : 'suggestions']++;
    accepted.push({ candidate, why, observed });
  }
  accepted.sort((a, b) => compareMatches(a.candidate, b.candidate));
  return {
    entries: accepted
      .slice(offset, offset + limit)
      .map(({ candidate, why, observed }) =>
        matchRecord(candidate, why, observed),
      ),
    total: accepted.length,
    summary: {
      lexicalVersion: LEXICAL_VERSION,
      terms,
      unmatchedTerms,
      counts,
      excluded,
      resolution: resolved.resolution,
      usage: usage?.summary ?? { state: 'not-requested' },
    },
  };
}
