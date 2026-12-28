/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - semantic metadata input (AG-03.1, design note §3.2, §3.8.1).
 *
 * `collectMetaInputs` is the single reader of `meta` positions in a
 * definition: the registry, the ordinals of private entities and
 * `resolvePrivateEntity` all use it, so a position cannot be read in one place
 * and missed in another. `readPlainData` is the single reading of a value:
 * prototypes, own keys and own property descriptors, so the compiler never
 * invokes an author accessor (I6) and never reads through a prototype.
 * `snapshotMetadata` (the validator's frozen copy) and the reuse key of
 * build.js are two folds of that one reading.
 */

import { PATTERN_IDS } from '../patterns/compile';

/**
 * Caps. Identifier lengths in addresses belong to CE #134, which is open: the
 * caps below are the design note's provisional defaults (§3.3, §3.8.2) and
 * must not go below #134's identifier limits once they land.
 */
export const META_CAPS = Object.freeze({
  entityBytes: 4096,
  totalBytes: 1024 * 1024,
  depth: 12,
  semanticRole: 64,
  description: 512,
  listText: 256,
  listItems: 8,
  terms: 16,
  termBytes: 48,
  relations: 16,
  examples: 4,
  reason: 256,
  componentModule: 256,
  componentExport: 128,
});

/**
 * `undefined` when no own `meta` key, else `{ value }`, `{ accessor: true }`
 * or `{ unreadable: true }` when inspecting the record throws (B5).
 */
export function metaSlotOf(record) {
  if (record === null || typeof record !== 'object') return undefined;
  let descriptor;
  try {
    descriptor = Object.getOwnPropertyDescriptor(record, 'meta');
  } catch {
    return { unreadable: true };
  }
  if (descriptor === undefined) return undefined;
  return Object.hasOwn(descriptor, 'value')
    ? { value: descriptor.value }
    : { accessor: true };
}

/** The token leaf predicate shared with `flattenTokens`. */
export function isTokenLeaf(entry) {
  return (
    entry !== null &&
    typeof entry === 'object' &&
    (typeof entry.value === 'string' ||
      typeof entry.value === 'number' ||
      typeof entry.ref === 'string')
  );
}

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// Collections (token categories and groups, themes, conditions, recipes) are
// read by the compiler with `Object.keys` on any object, arrays included, so
// the metadata traversal reads exactly the same shapes (fix round 1, B4).
const isCollection = (value) => value !== null && typeof value === 'object';

/**
 * Every `meta` slot of a definition, and every unsupported `meta` position.
 * `entities` are in definition order: `{ kind, address, visibility, slot }`.
 * `positions` are `{ reason, field }`, `field` in index form (§3.9).
 */
export function collectMetaInputs(definition, onOccurrence) {
  // Public input is plain data (ingress, §3.8.0). For an internal caller, a
  // traversal that throws is reported as unreadable, never as a raw error
  // (fix round 1, B5).
  try {
    return collectMetaInputsUnguarded(definition, onOccurrence);
  } catch {
    return { entities: [], positions: [], unreadable: true };
  }
}

// `unreadable` is an own property of every result, so a reader of it never
// reaches `Object.prototype`.

function collectMetaInputsUnguarded(definition, onOccurrence) {
  const entities = [];
  const positions = [];
  if (!isCollection(definition))
    return { entities, positions, unreadable: false };
  const own = (record, key) =>
    isCollection(record) && Object.hasOwn(record, key)
      ? record[key]
      : undefined;

  const systemSlot = metaSlotOf(definition);
  if (systemSlot !== undefined) {
    onOccurrence?.(definition);
    entities.push({
      kind: 'system',
      address: { system: true },
      visibility: 'public',
      slot: systemSlot,
    });
  }

  const tokens = own(definition, 'tokens');
  const seenTokens = new Set();
  const walkTokens = (node, category, prefix, field, override) => {
    if (!isCollection(node)) return;
    const keys = Object.keys(node);
    keys.forEach((key, index) => {
      if (key === '') return;
      const entry = node[key];
      if (key === 'meta') {
        positions.push({
          reason: 'token-group',
          field: [...field, 'meta'],
        });
        return;
      }
      const path = prefix === '' ? key : `${prefix}.${key}`;
      const at = [...field, { index }];
      if (isTokenLeaf(entry)) {
        const slot = metaSlotOf(entry);
        if (slot === undefined) return;
        if (override) {
          positions.push({
            reason: 'theme-override-leaf',
            field: [...at, 'meta'],
          });
          return;
        }
        const tokenId = `${category}.${path}`;
        if (seenTokens.has(tokenId)) return;
        seenTokens.add(tokenId);
        onOccurrence?.(entry);
        entities.push({
          kind: 'token',
          address: { token: tokenId },
          visibility: entry.visibility === 'private' ? 'private' : 'public',
          slot,
        });
      } else if (isCollection(entry)) {
        walkTokens(entry, category, path, at, override);
      }
    });
  };
  const walkCategories = (root, field, override) => {
    if (!isCollection(root)) return;
    Object.keys(root).forEach((category, index) => {
      if (category === 'meta') {
        positions.push({ reason: 'token-category', field: [...field, 'meta'] });
        return;
      }
      walkTokens(root[category], category, '', [...field, { index }], override);
    });
  };
  walkCategories(tokens, ['tokens'], false);

  const themes = own(definition, 'themes');
  if (isCollection(themes)) {
    Object.keys(themes).forEach((name, index) => {
      const theme = themes[name];
      const slot = metaSlotOf(theme);
      if (slot !== undefined) {
        onOccurrence?.(theme);
        entities.push({
          kind: 'theme',
          address: { theme: name },
          visibility: 'public',
          slot,
        });
      }
      walkCategories(
        own(theme, 'tokens'),
        ['themes', { index }, 'tokens'],
        true,
      );
    });
  }

  const conditions = own(definition, 'conditions');
  if (isCollection(conditions)) {
    for (const name of Object.keys(conditions)) {
      const slot = metaSlotOf(conditions[name]);
      if (slot === undefined) continue;
      onOccurrence?.(conditions[name]);
      entities.push({
        kind: 'condition',
        address: { condition: name },
        visibility: 'public',
        slot,
      });
    }
  }

  const recipes = own(definition, 'recipes');
  if (isCollection(recipes)) {
    for (const recipeId of Object.keys(recipes)) {
      const recipe = recipes[recipeId];
      const slot = metaSlotOf(recipe);
      if (slot === undefined) continue;
      onOccurrence?.(recipe);
      entities.push({
        kind: 'recipe',
        address: { recipe: recipeId },
        visibility:
          isRecord(recipe) && recipe.visibility === 'private'
            ? 'private'
            : 'public',
        slot,
      });
    }
  }

  const domains = own(definition, 'propertyDomains');
  if (isRecord(domains)) {
    for (const property of Object.keys(domains)) {
      const slot = metaSlotOf(domains[property]);
      if (slot === undefined) continue;
      onOccurrence?.(domains[property]);
      entities.push({
        kind: 'property',
        address: { property },
        visibility: 'public',
        slot,
      });
    }
  }
  return { entities, positions, unreadable: false };
}

/** The pattern ids a system `meta.patterns` map may name. */
export const PATTERN_ID_SET = new Set(PATTERN_IDS);

class MetaIssue extends Error {
  constructor(detail) {
    super(detail.reason);
    this.detail = detail;
  }
}

const INDEX_KEY = /^(?:0|[1-9][0-9]*)$/;

/**
 * The single reading of a value as plain data. The validator's copy
 * (`snapshotMetadata`) and the reuse key (build.js `reuseKeyOf`) are folds of
 * this one walk, so neither can read something the other does not.
 *
 * It reads prototypes, own keys and own property descriptors, and takes a
 * value from a data descriptor only. It performs no `[[Get]]`, so no accessor,
 * no inherited property and no serializer hook takes part. Every reflective
 * operation is guarded: a throwing or lying Proxy trap becomes the closed
 * reason `unreadable`, never a raw error carrying author text (fix round 1,
 * B5).
 *
 * `fold` builds the result from the leaves up:
 *
 *   leaf(value)          a string, a boolean, null, a finite number but `-0`
 *   array(items)         the results of the elements, in index order
 *   object(keys, items)  the own keys in order, and the results of their values
 *   admit(count)         optional: false refuses a container of `count`
 *                        entries before any entry is read (for an array,
 *                        before its keys are listed)
 *   again(result)        optional: with it, an object is read once, and each
 *                        later occurrence is given the result of the first
 *
 * A step that returns `undefined`, or an `admit` that returns false, ends the
 * reading with the reason `refused`.
 *
 * Returns `{ value }` or `{ issue: { reason, field } }`, `field` in index
 * form (§3.9). An object below `maxDepth` levels is the issue `depth`, with
 * or without `again`.
 */
export function readPlainData(input, fold, maxDepth) {
  // The position being read: an index for an array element, `~index` for the
  // key of an object at that rank.
  const path = [];
  const fail = (reason) => {
    throw new MetaIssue({
      reason,
      field: path.map((step) => (step < 0 ? { index: ~step } : step)),
    });
  };
  const kept = (result) => (result === undefined ? fail('refused') : result);
  // The optional steps, taken once and as own properties: a step the fold
  // does not define is absent, whatever `Object.prototype` holds, so every
  // fold is given exactly the steps it names.
  const admit = Object.hasOwn(fold, 'admit') ? fold.admit : undefined;
  const again = Object.hasOwn(fold, 'again') ? fold.again : undefined;
  const onPath = new Set();
  // With `again`: the result of each object read, and the levels of objects
  // it spans, so a later occurrence is refused at the depth where reading it
  // again would be.
  const read = again === undefined ? null : new Map();
  let height = 0; // of the value `walk` has just returned
  const walk = (value, level) => {
    const type = typeof value;
    if (type === 'number') {
      if (!Number.isFinite(value)) fail('non-finite');
      if (Object.is(value, -0)) fail('negative-zero');
    } else if (type === 'object') {
      if (value !== null) return walkObject(value, level);
    } else if (type !== 'string' && type !== 'boolean') {
      fail(type); // undefined, function, symbol, bigint
    }
    height = 0;
    return kept(fold.leaf(value));
  };
  const descriptorOf = (value, key) => {
    try {
      return Object.getOwnPropertyDescriptor(value, key);
    } catch {
      return fail('unreadable');
    }
  };
  const walkObject = (value, level) => {
    if (level > maxDepth) fail('depth');
    if (onPath.has(value)) fail('cycle');
    if (read !== null) {
      const first = read.get(value);
      if (first !== undefined) {
        if (level + first.height - 1 > maxDepth) fail('depth');
        height = first.height;
        return kept(again(first.result));
      }
    }
    let proto;
    let array;
    try {
      proto = Object.getPrototypeOf(value);
      array = Array.isArray(value);
    } catch {
      fail('unreadable');
    }
    if (
      array
        ? proto !== Array.prototype
        : proto !== Object.prototype && proto !== null
    )
      fail('prototype');
    onPath.add(value);
    // An array gives its entry count without listing its keys.
    const lengthSlot = array ? descriptorOf(value, 'length') : null;
    if (array && lengthSlot === undefined) fail('unreadable');
    const length = array ? lengthSlot.value : 0;
    if (array && admit !== undefined && !admit(length)) fail('refused');
    let keys;
    try {
      keys = Reflect.ownKeys(value);
    } catch {
      fail('unreadable');
    }
    const items = [];
    let tall = 0;
    if (array) {
      for (const key of keys) {
        if (key === 'length') continue;
        if (
          typeof key !== 'string' ||
          !INDEX_KEY.test(key) ||
          Number(key) >= length
        )
          fail('array-shape');
      }
      for (let index = 0; index < length; index++) {
        path.push(index);
        const descriptor = descriptorOf(value, index);
        if (descriptor === undefined) fail('hole');
        if (!Object.hasOwn(descriptor, 'value')) fail('accessor');
        items.push(walk(descriptor.value, level + 1));
        if (height > tall) tall = height;
        path.pop();
      }
    } else {
      if (admit !== undefined && !admit(keys.length)) fail('refused');
      for (let index = 0; index < keys.length; index++) {
        const key = keys[index];
        if (typeof key === 'symbol') fail('symbol-key');
        path.push(~index);
        const descriptor = descriptorOf(value, key);
        if (descriptor === undefined) fail('unreadable');
        if (!Object.hasOwn(descriptor, 'value')) fail('accessor');
        if (!descriptor.enumerable) fail('non-enumerable');
        items.push(walk(descriptor.value, level + 1));
        if (height > tall) tall = height;
        path.pop();
      }
    }
    onPath.delete(value);
    const result = kept(array ? fold.array(items) : fold.object(keys, items));
    height = tall + 1;
    if (read !== null) read.set(value, { result, height });
    return result;
  };
  try {
    return { value: walk(input, 1) };
  } catch (error) {
    if (error instanceof MetaIssue) return { issue: error.detail };
    throw error;
  }
}

// The validator's fold: a frozen copy. Strings are kept by reference: nothing
// is measured or copied twice.
const FROZEN_COPY = {
  leaf: (value) => value,
  array: (items) => Object.freeze(items),
  object(keys, items) {
    const out = {};
    for (let index = 0; index < keys.length; index++) {
      Object.defineProperty(out, keys[index], {
        value: items[index],
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return Object.freeze(out);
  },
};

/**
 * Copies one `meta` value into frozen plain data, or reports why it cannot:
 * `readPlainData` with the copy as its fold. Returns `{ value }` or
 * `{ issue: { reason, field } }`.
 */
export function snapshotMetadata(input, caps = META_CAPS) {
  return readPlainData(input, FROZEN_COPY, caps.depth);
}

/**
 * The text `JSON.stringify(value)` gives for plain data, built without the
 * two things that function reads beyond the data: it looks up no `toJSON`,
 * and it reads own properties only (`Object.keys`, own indexes). So an
 * inherited serializer hook or an inherited property changes neither an
 * address key nor a size. `JSON.stringify` is applied to strings alone, where
 * it consults nothing. `undefined` for a value JSON has no text for.
 */
export function plainJson(value) {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
      return Number.isFinite(value) ? String(value) : 'null';
    case 'boolean':
      return value ? 'true' : 'false';
    case 'object':
      break;
    default:
      return undefined;
  }
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    let text = '[';
    for (let index = 0; index < value.length; index++) {
      const item = Object.hasOwn(value, index)
        ? plainJson(value[index])
        : undefined;
      text += (index === 0 ? '' : ',') + (item ?? 'null');
    }
    return `${text}]`;
  }
  let text = '';
  for (const key of Object.keys(value)) {
    const item = plainJson(value[key]);
    if (item === undefined) continue;
    text += `${text === '' ? '' : ','}${JSON.stringify(key)}:${item}`;
  }
  return `{${text}}`;
}

// Built at run time: the bundle must stay one-byte source.
const PROTOCOL_ESCAPED = new RegExp('[\\u007f-\\uffff]', 'g');

/**
 * Size in bytes of the AG-01.1 protocol serialization (`canonicalJson` in
 * protocol/envelope.js): `JSON.stringify`, then every UTF-16 unit in
 * U+007F..U+FFFF replaced by the six ASCII bytes of its `\\uXXXX` escape.
 * It is computed from the same text (`plainJson`, the `JSON.stringify` text
 * of the own data) and the same character class, so it equals that
 * serializer's byte count exactly (fix round 1, B6); a differential test
 * holds the two together. Key order does not change it.
 */
export function canonicalSize(value) {
  const json = plainJson(value);
  if (json === undefined) return 0;
  const escaped = json.match(PROTOCOL_ESCAPED);
  return json.length + 5 * (escaped === null ? 0 : escaped.length);
}
