/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { recordInfo } from '../../protocol/canonical-json.js';
import { CONTEXT_EFFECTS, CONTEXT_SECTIONS } from '../schemas.js';

/**
 * A delta compares two lists of context items, item by item. What is retained
 * of the earlier list is one row of digests per item, in order: no address, no
 * text and no value, so an entity that is private or gone now cannot be read
 * back from it.
 */

const DECLARED = new Set(['guidance', 'example']);
const digestOf = (value) => recordInfo(value).sha256.slice(0, 32);
const vocabularies = new WeakMap();

// Everything enforced in the consumer vocabulary. Metadata is outside it.
function vocabularyDigest({ records }) {
  if (!vocabularies.has(records))
    vocabularies.set(
      records,
      digestOf(records.map(({ entity, enforced }) => [entity, enforced])),
    );
  return vocabularies.get(records);
}

/** What decides which entities an objective selects, metadata excluded. */
export const selectionBasis = (projection, level, terms) =>
  digestOf([level, terms, vocabularyDigest(projection)]);

/** An item without the indexes that are only valid at its revision. */
function contentOf(projection, { section, body }) {
  const { entityIndex, ...rest } = body;
  void entityIndex;
  if (section === 'violation') {
    const { index, ...stub } = rest;
    void index;
    return stub;
  }
  const replacement = body.declared?.replacement;
  return replacement === undefined
    ? rest
    : {
        ...rest,
        declared: {
          ...body.declared,
          replacement: projection.records[replacement.entityIndex].entity,
        },
      };
}

/** What an item names, by address and file, never by index. */
function nameOf(projection, item, content) {
  const { section, subject, body } = item;
  if (section === 'violation') return [section, content];
  return [
    section,
    subject.entity === undefined
      ? null
      : projection.records[subject.entity].entity,
    body.file ?? null,
    subject.example ?? null,
    body.operation ?? null,
  ];
}

/** The part of an item that a metadata edit alone cannot change. */
function behaviourOf({ section, selection, body }, content) {
  if (DECLARED.has(section)) return null;
  if (section === 'contract')
    return [body.enforced, selection.via === 'objective' ? null : selection];
  const { entityDigest, ...rest } = content;
  void entityDigest;
  return [selection, rest];
}

/** The rows a store keeps for a list of items. */
export function rowsOf(projection, items) {
  const seen = new Map();
  return items.map((item) => {
    const { section, selection } = item;
    const content = contentOf(projection, item);
    const name = digestOf(nameOf(projection, item, content));
    // Two diagnostics can have one position and severity.
    const repeat = seen.get(name) ?? 0;
    seen.set(name, repeat + 1);
    return [
      `${name}#${repeat}`,
      digestOf(item),
      digestOf([selection, content]),
      digestOf(behaviourOf(item, content)),
      CONTEXT_SECTIONS.indexOf(section),
      Number(selection.via === 'objective'),
    ];
  });
}

const changeRecord = (fields) => ({
  kind: 'pandamstyle-context-change',
  schemaVersion: 1,
  ...fields,
});

/**
 * The changes that turn the held list into `items`. A held item that no change
 * names is kept, with equal bytes and in the held order; each other item states
 * its index in the new list. Placing the changes and filling the free indexes
 * with the kept items therefore rebuilds the new list exactly.
 */
export function contextChanges(held, projection, items, basis) {
  const rows = rowsOf(projection, items);
  const ordinals = new Map(held.rows.map(([name], base) => [name, base]));
  const sameBasis = held.basis === basis;
  // An entity can enter or leave an objective through its metadata alone.
  const membershipEffect = ([, , , , section, lexical]) =>
    DECLARED.has(CONTEXT_SECTIONS[section]) || (lexical === 1 && sameBasis)
      ? 'metadata'
      : 'behaviour';
  const found = new Set();
  const records = [];
  let lastKept = -1;
  rows.forEach((row, index) => {
    const [name, exact, content, behaviour] = row;
    const item = items[index];
    const base = ordinals.get(name);
    if (base === undefined) {
      const effect = membershipEffect(row);
      records.push(changeRecord({ change: 'added', effect, index, item }));
      return;
    }
    found.add(base);
    const [, heldExact, heldContent, heldBehaviour] = held.rows[base];
    if (exact === heldExact && base > lastKept) {
      lastKept = base;
      return;
    }
    const [change, effect] =
      content === heldContent
        ? ['invalidated', 'references']
        : ['updated', behaviour === heldBehaviour ? 'metadata' : 'behaviour'];
    records.push(changeRecord({ change, effect, index, base, item }));
  });
  // A removal is no constraint to receive, so removals end the list. The
  // changes before them follow the new list, essential items first.
  held.rows.forEach((row, base) => {
    if (!found.has(base))
      records.push(
        changeRecord({
          change: 'removed',
          effect: membershipEffect(row),
          base,
        }),
      );
  });
  const count = (change) =>
    records.filter((record) => record.change === change).length;
  return {
    records,
    summary: {
      effect:
        CONTEXT_EFFECTS.findLast((effect) =>
          records.some((record) => record.effect === effect),
        ) ?? 'none',
      held: held.rows.length,
      total: items.length,
      kept: items.length - (records.length - count('removed')),
      added: count('added'),
      updated: count('updated'),
      invalidated: count('invalidated'),
      removed: count('removed'),
    },
  };
}

/** One change rebuilt from its address. */
export const changeOf = ({ change, effect, index, base }, item) =>
  changeRecord({
    change,
    effect,
    index,
    ...(base === undefined ? {} : { base }),
    item,
  });
