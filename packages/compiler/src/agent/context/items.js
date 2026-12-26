/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { recordInfo } from '../../protocol/envelope.js';
import { queryVocabulary } from '../discovery/query.js';
import { rejectRequest } from '../handlers/pages.js';
import { CONTEXT_SECTIONS, CONTEXT_VIAS } from '../schemas.js';
import { contextImportOf } from './files.js';
import { violationsInScope } from './violations.js';

const OBJECTIVE_LIMIT = 8;
const STEPS = ['check', 'diagnostics.affected', 'audit.compute'];
const INTENT_STEP = new Map([
  ['repair', 1],
  ['audit', 2],
]);
const ESSENTIAL = new Set([
  'diagnostic-input',
  'scope',
  'entity-input',
  'parent',
]);
const DECLARED = new Set(['guidance', 'example']);

const selectionClass = (via) =>
  ESSENTIAL.has(via) ? 'essential' : 'supporting';

export function resolveEntities(projection, selectors) {
  const resolved = new Set();
  const unresolved = [];
  selectors.forEach((selector, ordinal) => {
    const { index, rejected } =
      selector.kind === 'none' ? {} : projection.select(selector);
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

function objectiveMatches(projection, terms) {
  if (terms.length === 0)
    return { entries: [], matches: 0, unmatchedTerms: [] };
  const { entries, summary } = queryVocabulary(projection, {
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

function contractBody(projection, record, entityIndex) {
  const { meta, digest, enforced, entity } = record;
  const replacement = meta?.deprecated?.replacement;
  const replacementIndex =
    replacement === undefined
      ? undefined
      : projection.select({ kind: 'address', address: replacement }).index;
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

export function contextItem(
  projection,
  registry,
  section,
  subject,
  via,
  fileBody,
) {
  const {
    diagnostic,
    entity: entityIndex,
    example: exampleIndex,
    step,
    file,
  } = subject;
  const record = projection.records[entityIndex];
  const kind =
    record === undefined ? undefined : projection.kindOfAddress(record.entity);
  const entityOnly =
    record !== undefined && exampleIndex === undefined && file === undefined;
  const declared = DECLARED.has(section);
  let body;
  switch (section) {
    case 'violation': {
      const stub = projection.violations?.[diagnostic];
      if (
        via === 'diagnostic-input' ||
        (via === 'scope' &&
          stub?.severity === 'error' &&
          stub.file !== undefined)
      )
        body = stub;
      break;
    }
    case 'contract':
      if (
        entityOnly &&
        (via === 'entity-input' ||
          via === 'file-usage' ||
          via === 'objective' ||
          (via === 'parent' && (kind === 'recipe' || kind === 'axis')))
      )
        body = contractBody(projection, record, entityIndex);
      break;
    case 'capability':
      if (entityOnly && kind === 'system' && via === 'always')
        body = record.enforced;
      break;
    case 'import':
      if (
        Object.keys(subject).length === 1 &&
        file !== undefined &&
        via === 'file-input'
      )
        body = fileBody;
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
    case 'convention':
      if (via === 'neighbours') body = fileBody;
      break;
    default:
      throw rejectRequest('index-out-of-range');
  }
  if (body === undefined) throw rejectRequest('index-out-of-range');
  return {
    kind: 'pandamstyle-context-item',
    schemaVersion: 1,
    section,
    basis:
      section === 'convention'
        ? 'inferred'
        : section === 'import'
          ? 'observed'
          : declared
            ? 'declared'
            : 'enforced',
    binding:
      section === 'violation' ||
      section === 'convention' ||
      section === 'import'
        ? 'revision'
        : section === 'verification'
          ? 'build'
          : 'discovery',
    subject:
      section === 'violation'
        ? { diagnostic }
        : section === 'import'
          ? { file }
          : file !== undefined
            ? { file, entity: entityIndex }
            : step !== undefined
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
  projection,
  registry,
  task,
  level,
  terms,
  usage,
  { indexes: fileIndexes, scope },
  entities,
) {
  const selected = new Map(
    entities.indexes.map((index) => [index, 'entity-input']),
  );
  const { records, kindOfAddress } = projection;
  const indexOf = (address) =>
    projection.select({ kind: 'address', address }).index;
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
  const add = (section, subject, via, weight = 0, fileBody) => {
    const item = contextItem(
      projection,
      registry,
      section,
      subject,
      via,
      fileBody,
    );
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
  const violations = violationsInScope(
    projection.violations,
    task.diagnostics ?? [],
    scope,
  );
  for (const [diagnostic, via] of violations)
    add('violation', { diagnostic }, via);
  const objective = objectiveMatches(projection, terms);
  const objectiveRanks = new Map();
  if (level !== 'summary') {
    for (const file of fileIndexes) {
      const body = contextImportOf(projection, usage, file);
      if (body !== undefined) add('import', { file }, 'file-input', 0, body);
    }
    if (usage !== null && fileIndexes.length !== 0) {
      const scopedNames = new Set(
        fileIndexes.map((file) => projection.files[file]),
      );
      records.forEach((_, entity) => {
        const using = usage.usingFiles(entity);
        if (
          !selected.has(entity) &&
          using.some((file) => scopedNames.has(file))
        )
          selected.set(entity, 'file-usage');
        if (level !== 'examples' || using.length === 0) return;
        for (const file of fileIndexes) {
          const subject = { file, entity };
          const body = usage.convention(subject);
          if (body !== undefined) {
            const { observed, using } = body.neighbours;
            add('convention', subject, 'neighbours', observed - using, body);
          }
        }
      });
    }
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
    objective: {
      unmatchedTerms: objective.unmatchedTerms,
      matches: objective.matches,
      taken: level === 'summary' ? 0 : objective.entries.length,
    },
  };
}
