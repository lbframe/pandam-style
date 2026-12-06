/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  entityRecordsOf,
  selectEntity,
} from '../../design-system/semantics/projections.js';
import { kindOfAddress } from '../../design-system/semantics/schema.js';
import { recordInfo } from '../../protocol/envelope.js';
import { queryVocabulary } from '../discovery/query.js';
import { rejectRequest } from '../handlers/pages.js';
import { CONTEXT_SECTIONS, CONTEXT_VIAS } from '../schemas.js';

const OBJECTIVE_LIMIT = 8;
const STEPS = ['check', 'diagnostics.affected', 'audit.compute'];
const INTENT_STEP = new Map([
  ['repair', 1],
  ['audit', 2],
]);
const ESSENTIAL = new Set(['entity-input', 'parent']);
const DECLARED = new Set(['guidance', 'example']);

const selectionClass = (via) =>
  ESSENTIAL.has(via) ? 'essential' : 'supporting';

function resolveEntities(snapshot, selectors) {
  const resolved = new Set();
  const unresolved = [];
  selectors.forEach((selector, ordinal) => {
    const { index, rejected } =
      selector.kind === 'none' ? {} : selectEntity(snapshot, selector);
    if (rejected === 'index-out-of-range') throw rejectRequest(rejected);
    if (index === undefined) unresolved.push(ordinal);
    else resolved.add(index);
  });
  const indexes = [...resolved].sort((a, b) => a - b);
  return {
    indexes,
    selectors: [
      ...indexes.map((index) => ({ kind: 'index', index })),
      ...unresolved.map(() => ({ kind: 'none' })),
    ],
    counts: {
      given: selectors.length,
      resolved: selectors.length - unresolved.length,
      unresolved,
    },
  };
}

function objectiveMatches(scope, snapshot, terms) {
  if (terms.length === 0)
    return { entries: [], matches: 0, unmatchedTerms: [] };
  const { entries, summary } = queryVocabulary(scope, snapshot, {
    terms,
    offset: 0,
    limit: OBJECTIVE_LIMIT,
  });
  return {
    entries: entries.filter((entry) => entry.class === 'match'),
    matches: summary.counts.matches,
    unmatchedTerms: summary.unmatchedTerms,
  };
}

function contractBody(snapshot, record, entityIndex) {
  const { meta, digest, enforced, entity } = record;
  const replacement = meta?.deprecated?.replacement;
  const replacementIndex =
    replacement === undefined
      ? undefined
      : selectEntity(snapshot, { kind: 'address', address: replacement }).index;
  return {
    entity,
    entityIndex,
    entityDigest: digest,
    enforced,
    declared: {
      meta: meta !== undefined,
      examples: meta?.examples?.length ?? 0,
      deprecated: meta?.deprecated !== undefined,
      ...(replacementIndex === undefined
        ? {}
        : { replacement: { entityIndex: replacementIndex } }),
    },
  };
}

export function contextItem(snapshot, registry, section, subject, via) {
  const { entity: entityIndex, example: exampleIndex, step } = subject;
  const record = entityRecordsOf(snapshot)[entityIndex];
  const kind = record === undefined ? undefined : kindOfAddress(record.entity);
  const entityOnly = record !== undefined && exampleIndex === undefined;
  const declared = DECLARED.has(section);
  let body;
  switch (section) {
    case 'contract':
      if (
        entityOnly &&
        (via === 'entity-input' ||
          via === 'objective' ||
          (via === 'parent' && (kind === 'recipe' || kind === 'axis')))
      )
        body = contractBody(snapshot, record, entityIndex);
      break;
    case 'capability':
      if (entityOnly && kind === 'system' && via === 'always')
        body = record.enforced;
      break;
    case 'verification': {
      const operation = STEPS[step];
      if (operation !== undefined && via === 'always')
        body = {
          step,
          operation,
          status: registry.byName[operation].status,
          when: 'after-edit',
        };
      break;
    }
    case 'guidance':
      if (entityOnly && record.meta !== undefined && via === 'of-selected') {
        const { examples, ...meta } = record.meta;
        void examples;
        body = { entityIndex, entityDigest: record.digest, meta };
      }
      break;
    case 'example': {
      const example = record?.meta?.examples?.[exampleIndex];
      if (example !== undefined && via === 'of-selected')
        body = {
          entityIndex,
          entityDigest: record.digest,
          index: exampleIndex,
          example,
          verified: 'at-design-system-build',
        };
      break;
    }
    default:
      throw rejectRequest('index-out-of-range');
  }
  if (body === undefined) throw rejectRequest('index-out-of-range');
  return {
    kind: 'pandamstyle-context-item',
    schemaVersion: 1,
    section,
    basis: declared ? 'declared' : 'enforced',
    binding: section === 'verification' ? 'build' : 'discovery',
    subject:
      step !== undefined
        ? { step }
        : exampleIndex !== undefined
          ? { entity: entityIndex, example: exampleIndex }
          : { entity: entityIndex },
    selection: { class: selectionClass(via), via },
    digest: recordInfo(body).sha256,
    body,
  };
}

function compareTuple(a, b) {
  for (let i = 0; i < a.length; i++) {
    const delta = a[i] - b[i];
    if (delta !== 0) return delta;
  }
  return 0;
}

export function buildContext(
  { scope, snapshot },
  registry,
  task,
  level,
  terms,
) {
  const entities = resolveEntities(snapshot, task.entities ?? []);
  const selected = new Map(
    entities.indexes.map((index) => [index, 'entity-input']),
  );
  const records = entityRecordsOf(snapshot);
  const indexOf = (address) =>
    selectEntity(snapshot, { kind: 'address', address }).index;
  const addParent = (address) => {
    const index = indexOf(address);
    if (index !== undefined && !selected.has(index))
      selected.set(index, 'parent');
  };
  for (const index of entities.indexes) {
    const { entity } = records[index];
    const kind = kindOfAddress(entity);
    if (entity.recipe !== undefined && kind !== 'recipe') {
      addParent({ recipe: entity.recipe });
      if (kind === 'value')
        addParent({ recipe: entity.recipe, variant: entity.variant });
    }
  }

  const ordered = [];
  const add = (section, subject, via, weight = 0) => {
    const item = contextItem(snapshot, registry, section, subject, via);
    ordered.push({
      item,
      order: [
        Number(item.selection.class !== 'essential'),
        CONTEXT_SECTIONS.indexOf(section),
        CONTEXT_VIAS.indexOf(via),
        weight,
        ...Object.values(subject),
      ],
    });
  };
  const objective = objectiveMatches(scope, snapshot, terms);
  const objectiveRanks = new Map();
  if (level !== 'summary') {
    objective.entries.forEach(({ entityIndex }, rank) => {
      objectiveRanks.set(entityIndex, rank);
      if (!selected.has(entityIndex)) selected.set(entityIndex, 'objective');
    });
    add('capability', { entity: indexOf({ system: true }) }, 'always');
    add('verification', { step: 0 }, 'always');
    const extraStep = INTENT_STEP.get(task.objective?.intent);
    if (extraStep !== undefined)
      add('verification', { step: extraStep }, 'always');
  }
  for (const [entity, via] of selected) {
    add(
      'contract',
      { entity },
      via,
      via === 'objective' ? objectiveRanks.get(entity) : 0,
    );
    if (level !== 'examples') continue;
    const { meta } = records[entity];
    if (meta === undefined) continue;
    add('guidance', { entity }, 'of-selected');
    meta.examples?.forEach((_, example) => {
      add('example', { entity, example }, 'of-selected');
    });
  }
  ordered.sort((a, b) => compareTuple(a.order, b.order));
  return {
    items: ordered.map(({ item }) => item),
    task: {
      ...task,
      ...(task.entities === undefined ? {} : { entities: entities.selectors }),
    },
    inputs: {
      entities: entities.counts,
      objective: {
        terms: terms.length,
        unmatchedTerms: objective.unmatchedTerms,
        matches: objective.matches,
        taken: level === 'summary' ? 0 : objective.entries.length,
      },
    },
  };
}
