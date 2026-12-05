/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the canonical metadata side table (AG-03.1, design note §3.1).
 *
 * `buildSemantics` validates every `meta` of a definition against the
 * registry's declared vocabulary and returns `registry.semantics`: the
 * verbatim, validated `meta` values keyed by entity, in null-prototype maps,
 * deep-frozen. Compiled records never hold metadata, so no compilation hash,
 * semantic unit or generated artifact can see it (I2). Every issue is
 * reported, in safe form (§3.9.1); an entity whose `meta` fails its snapshot
 * or schema gets no further check (no cascades).
 *
 * Two shortcuts change no result (AG-03.1 perf): a definition known at
 * ingress to hold no `meta` key is not read at all, and a side table that
 * validated without any issue is reused while the inputs it was built from
 * stay the same (see `buildSemantics`).
 */

import {
  canonicalSize,
  collectMetaInputs,
  META_CAPS,
  snapshotMetadata,
} from './snapshot';
import { CHILD_KEYS, defineOwn, ownValue, validateEntityMeta } from './schema';
import {
  addressKey,
  childAddress,
  createMetadataReporter,
  privateEntityOrder,
} from './diagnostics';
import {
  checkPrivateNames,
  checkReferences,
  privateNameMatcher,
  replacementCycles,
  resolveAddress,
  vocabularyFromShape,
} from './references';
import { isIngressCopy, isMetalessCopy } from '../registry/ingress';
import { count } from '../../observability/metrics';

const nullRecord = () => Object.create(null);

/** Whether an address names a private entity, by the vocabulary. */
export const isPrivateIn = (vocabulary) => (address) =>
  resolveAddress(vocabulary, address)?.visibility === 'private';

// The side table of a definition without metadata: one shared frozen value,
// so the common case allocates nothing on the session path.
const EMPTY_SEMANTICS = deepFreezeTable({
  tokens: nullRecord(),
  themes: nullRecord(),
  conditions: nullRecord(),
  recipes: nullRecord(),
  propertyDomains: nullRecord(),
});

/** Whether a side table holds no metadata at all. */
export function isEmptySemantics(semantics) {
  return (
    semantics === EMPTY_SEMANTICS ||
    (semantics.system === undefined &&
      ['tokens', 'themes', 'conditions', 'recipes', 'propertyDomains'].every(
        (table) => Object.keys(semantics[table]).length === 0,
      ))
  );
}

// Side tables that validated without any issue, by `reuseKeyOf` key, most
// recently used last. The index holds each table weakly: the design system
// built from a table owns it, so the index keeps no table alive, and at most
// `REUSABLE_LIMIT` keys. A failed validation is never entered, so invalid
// metadata is validated and reported again on every build.
const REUSABLE = new Map();
const REUSABLE_LIMIT = 8;

function reusableTable(key) {
  const table = REUSABLE.get(key)?.deref();
  // Most recently used last; an entry whose table is gone is dropped.
  REUSABLE.delete(key);
  if (table !== undefined) REUSABLE.set(key, new WeakRef(table));
  return table;
}

function rememberTable(key, table) {
  for (const [other, ref] of REUSABLE)
    if (other === key || ref.deref() === undefined) REUSABLE.delete(other);
  if (REUSABLE.size >= REUSABLE_LIMIT)
    REUSABLE.delete(REUSABLE.keys().next().value);
  REUSABLE.set(key, new WeakRef(table));
}

// The levels of the keyed record down to the deepest object a clean
// validation reads: the record, the inputs, an entity and its slot, then
// `META_CAPS.depth` levels of `meta`. A deeper value is refused, so a cycle
// runs out of levels.
const KEY_DEPTH = META_CAPS.depth + 4;

// The longest key, in UTF-16 units. A longer one is not built: the metadata
// is validated on every build. The bound also limits the work spent on a key,
// since every value visited adds at least one unit, so a small graph that
// names the same child many times cannot expand without limit.
const KEY_LIMIT = 4 * META_CAPS.totalBytes;

const OBJECT_PROTOTYPE = Object.prototype;
const ARRAY_PROTOTYPE = Array.prototype;

/**
 * The key of one validation: everything `validateMetadata` is given (the
 * metadata inputs, the unsupported positions, the vocabulary shape), encoded
 * as it stands. Null when no faithful key exists within the bounds: then the
 * metadata is validated and not remembered.
 *
 * The encoding reads what validation reads and nothing else: prototypes, own
 * keys and own property descriptors. It performs no `[[Get]]` and calls no
 * serializer, so no inherited value, accessor or `toJSON` hook can take part.
 * Each value is written with its type, and a string with its length, so every
 * encoding is self-delimiting and two different values never share one:
 *
 *   string  `s<length>:<units>`     true `t`, false `f`, null `z`
 *   number  `n<digits>;`            (not `-0`)
 *   array   `[` elements `]`        (every index an own data property)
 *   object  `{` (key, value)* `}`   (own keys in order, keys as strings)
 *
 * Refused, because validation would see it and the encoding would not, or
 * because validation refuses it anyway: `undefined`, a function, a symbol, a
 * bigint, `-0`; an object whose prototype is not this realm's
 * `Object.prototype`, an array whose prototype is not its `Array.prototype`;
 * a symbol key (a `token()` mark), an accessor, a non-enumerable property; an
 * array hole or an array key that is not one of its indexes; more than
 * `KEY_DEPTH` levels; more than `KEY_LIMIT` units.
 *
 * Only called for a `snapshotDefinition` copy.
 */
function reuseKeyOf(inputs, positions, vocabularyShape) {
  let key = '';
  // Appends `text` unless the key would pass the bound.
  const put = (text) => {
    if (text.length > KEY_LIMIT - key.length) return false;
    key += text;
    return true;
  };
  const encode = (value, depth) => {
    const type = typeof value;
    if (type === 'string') return put(`s${value.length}:`) && put(value);
    if (type === 'boolean') return put(value ? 't' : 'f');
    // Number to string is exact for every number but `-0`, written as `0`.
    if (type === 'number') return !Object.is(value, -0) && put(`n${value};`);
    if (type !== 'object') return false;
    if (value === null) return put('z');
    if (depth === 0) return false;
    const keys = Reflect.ownKeys(value);
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== ARRAY_PROTOTYPE) return false;
      const length = Object.getOwnPropertyDescriptor(value, 'length').value;
      // `length` and one key per index: with every index present below, the
      // array has no hole and no other key.
      if (keys.length !== length + 1 || !put('[')) return false;
      for (let index = 0; index < length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (
          descriptor === undefined ||
          !('value' in descriptor) ||
          !encode(descriptor.value, depth - 1)
        )
          return false;
      }
      return put(']');
    }
    if (Object.getPrototypeOf(value) !== OBJECT_PROTOTYPE || !put('{'))
      return false;
    for (const name of keys) {
      if (typeof name !== 'string') return false;
      const descriptor = Object.getOwnPropertyDescriptor(value, name);
      if (
        descriptor === undefined ||
        !('value' in descriptor) ||
        !descriptor.enumerable ||
        !put(`s${name.length}:`) ||
        !put(name) ||
        !encode(descriptor.value, depth - 1)
      )
        return false;
    }
    return put('}');
  };
  return encode([inputs, positions, vocabularyShape], KEY_DEPTH) ? key : null;
}

/**
 * `{ semantics, diagnostics }` for `definition`. `vocabularyShape()` returns
 * the shape of the registry's vocabulary (references.js `vocabularyShapeOf`);
 * it is called only when the definition declares metadata.
 *
 * - A `snapshotDefinition` copy that holds no `meta` key is not read: every
 *   position this build reads is an own `meta` key.
 * - Validation (`validateMetadata`) is given the metadata inputs, the
 *   unsupported positions and the vocabulary built from the shape, and reads
 *   nothing else. For an ingress copy, a table that validated without any
 *   issue is reused when the key of those three inputs is the same: an edit
 *   that changes no `meta` value and no vocabulary fact (a token value)
 *   validates nothing, and any change to either validates again.
 * - Issues become diagnostics here, in safe form; that step reads the
 *   definition again for private ordinals and runs only when there are
 *   issues, which are never remembered.
 */
export function buildSemantics(definition, vocabularyShape) {
  if (isMetalessCopy(definition)) {
    count('metadata_skips');
    return { semantics: EMPTY_SEMANTICS, diagnostics: [] };
  }
  count('metadata_reads');
  const {
    entities: inputs,
    positions,
    unreadable,
  } = collectMetaInputs(definition);
  if (unreadable) {
    const diagnose = createMetadataReporter({
      order: new Map(),
      isPrivate: () => false,
    });
    return {
      semantics: EMPTY_SEMANTICS,
      diagnostics: [
        diagnose('metadata.malformed', null, [], { reason: 'unreadable' }),
      ],
    };
  }
  if (inputs.length === 0 && positions.length === 0)
    return { semantics: EMPTY_SEMANTICS, diagnostics: [] };
  const shape = vocabularyShape();
  const key = isIngressCopy(definition)
    ? reuseKeyOf(inputs, positions, shape)
    : null;
  if (key !== null) {
    const reused = reusableTable(key);
    if (reused !== undefined) {
      count('metadata_reuses');
      return { semantics: reused, diagnostics: [] };
    }
  }
  count('metadata_validations');
  const vocabulary = vocabularyFromShape(shape);
  const { semantics, issues } = validateMetadata(inputs, positions, vocabulary);
  if (issues.length === 0) {
    if (key !== null) rememberTable(key, semantics);
    return { semantics, diagnostics: [] };
  }
  const diagnose = createMetadataReporter({
    order: privateEntityOrder(definition),
    isPrivate: isPrivateIn(vocabulary),
  });
  return {
    semantics,
    diagnostics: issues.map(([rule, address, field, extra]) =>
      diagnose(rule, address, field, extra),
    ),
  };
}

/**
 * `{ semantics, issues }` of the metadata inputs of a definition
 * (`collectMetaInputs`) against a vocabulary. An issue is `[rule, address,
 * field, extra]`, in report order. A function of its three arguments only.
 */
function validateMetadata(inputs, positions, vocabulary) {
  const issues = [];
  for (const { reason, field } of positions) {
    issues.push(['metadata.unsupported-position', null, field, { reason }]);
  }

  const semantics = {
    tokens: nullRecord(),
    themes: nullRecord(),
    conditions: nullRecord(),
    recipes: nullRecord(),
    propertyDomains: nullRecord(),
  };
  const TABLE = {
    token: ['tokens', 'token'],
    theme: ['themes', 'theme'],
    condition: ['conditions', 'condition'],
    recipe: ['recipes', 'recipe'],
    property: ['propertyDomains', 'property'],
  };
  const valid = []; // entities whose meta passed snapshot and schema
  let total = 0;
  for (const input of inputs) {
    const { kind, address, visibility, slot } = input;
    // Only declared entities: an invalid property-domain entry is reported by
    // CE-02.1, not here.
    if (resolveAddress(vocabulary, address) == null) continue;
    const report = (rule, field, extra) =>
      issues.push([rule, address, field, extra]);
    if (slot.accessor || slot.unreadable) {
      report('metadata.malformed', [], {
        reason: slot.accessor ? 'accessor' : 'unreadable',
      });
      continue;
    }
    const snapshot = snapshotMetadata(slot.value);
    if (snapshot.issue != null) {
      report('metadata.malformed', snapshot.issue.field, {
        reason: snapshot.issue.reason,
      });
      continue;
    }
    const recipe =
      kind === 'recipe' ? vocabulary.recipes.get(address.recipe) : null;
    let before = issues.length;
    const checked = validateEntityMeta(kind, snapshot.value, report, recipe);
    if (checked == null) continue;
    const family = [
      {
        kind,
        address,
        visibility,
        own: checked.own,
        ok: issues.length === before,
      },
    ];
    for (const child of checked.children) {
      const childAddr = childAddress(address, child);
      const childReport = (rule, field, extra) =>
        issues.push([rule, childAddr, field, extra]);
      before = issues.length;
      const result = validateEntityMeta(child.kind, child.value, childReport);
      if (result != null)
        family.push({
          kind: child.kind,
          address: childAddr,
          visibility,
          own: result.own,
          ok: issues.length === before,
        });
    }
    for (const member of family) {
      const size = canonicalSize(member.own);
      total += size;
      if (size > META_CAPS.entityBytes) {
        issues.push([
          'metadata.too-large',
          member.address,
          [],
          { bytes: size, limit: META_CAPS.entityBytes },
        ]);
      }
    }
    if (kind === 'system') semantics.system = snapshot.value;
    else semantics[TABLE[kind][0]][address[TABLE[kind][1]]] = snapshot.value;
    for (const { ok, ...member } of family) if (ok) valid.push(member);
  }
  if (total > META_CAPS.totalBytes) {
    issues.push([
      'metadata.total-too-large',
      null,
      [],
      { bytes: total, limit: META_CAPS.totalBytes },
    ]);
  }

  const matcher = privateNameMatcher(vocabulary);
  const edges = [];
  for (const entity of valid) {
    const report = (rule, field, extra) =>
      issues.push([rule, entity.address, field, extra]);
    const edge = checkReferences(entity, vocabulary, report);
    if (edge != null) edges.push(edge);
    if (entity.visibility === 'public')
      checkPrivateNames(entity.own, matcher, report);
  }
  for (const cycle of replacementCycles(edges)) {
    const addresses = cycle.map((key) => JSON.parse(key));
    issues.push([
      'metadata.replacement-cycle',
      addresses[0],
      ['deprecated', 'replacement'],
      { cycleLength: cycle.length, cycle: addresses.slice(0, 16) },
    ]);
  }
  return { semantics: deepFreezeTable(semantics), issues };
}

function deepFreezeTable(table) {
  for (const key of Object.keys(table)) {
    if (key !== 'system') Object.freeze(table[key]);
  }
  return Object.freeze(table);
}

/**
 * The entities of a built side table with their own fields, for the example
 * stage and the views: `{ kind, address, visibility, own }`. Children follow
 * their parent; the order is canonical by address.
 */
export function semanticEntities(semantics, vocabulary) {
  const out = [];
  const push = (kind, address, meta) => {
    out.push({
      kind,
      address,
      visibility: resolveAddress(vocabulary, address)?.visibility ?? 'public',
      own: ownFields(kind, meta),
    });
  };
  if (semantics.system !== undefined) {
    push('system', { system: true }, semantics.system);
    for (const [name, meta] of Object.entries(
      ownValue(semantics.system, 'patterns') ?? {},
    ))
      push('pattern', { pattern: name }, meta);
  }
  for (const [id, meta] of Object.entries(semantics.tokens))
    push('token', { token: id }, meta);
  for (const [name, meta] of Object.entries(semantics.themes))
    push('theme', { theme: name }, meta);
  for (const [name, meta] of Object.entries(semantics.conditions))
    push('condition', { condition: name }, meta);
  for (const [property, meta] of Object.entries(semantics.propertyDomains))
    push('property', { property }, meta);
  for (const [recipeId, meta] of Object.entries(semantics.recipes)) {
    push('recipe', { recipe: recipeId }, meta);
    for (const [slot, child] of Object.entries(ownValue(meta, 'slots') ?? {}))
      push('slot', { recipe: recipeId, slot }, child);
    for (const [axis, entry] of Object.entries(
      ownValue(meta, 'variants') ?? {},
    )) {
      if (Object.hasOwn(entry, 'meta'))
        push(
          'axis',
          { recipe: recipeId, variant: axis },
          ownValue(entry, 'meta'),
        );
      for (const [value, child] of Object.entries(
        ownValue(entry, 'values') ?? {},
      ))
        push('value', { recipe: recipeId, variant: axis, value }, child);
    }
  }
  return out.sort((a, b) => {
    const x = addressKey(a.address);
    const y = addressKey(b.address);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

// Whether a side table declares an example, by table: a table built here is
// deep-frozen, and one that is reused across rebuilds is asked once.
const DECLARES_EXAMPLES = new WeakMap();
const NO_VOCABULARY = vocabularyFromShape({
  tokens: [],
  themes: [],
  conditions: [],
  recipes: [],
  patterns: [],
  properties: [],
});

/**
 * Whether any entity of a side table declares `examples`. A function of the
 * table only: the vocabulary gives `semanticEntities` each entity's
 * visibility, which this answer does not read.
 */
export function declaresExamples(semantics) {
  let declares = DECLARES_EXAMPLES.get(semantics);
  if (declares === undefined) {
    declares =
      !isEmptySemantics(semantics) &&
      semanticEntities(semantics, NO_VOCABULARY).some(
        (entity) => entity.own.examples !== undefined,
      );
    if (Object.isFrozen(semantics)) DECLARES_EXAMPLES.set(semantics, declares);
  }
  return declares;
}

/** An entity's own fields: its `meta` without child containers. */
export function ownFields(kind, meta) {
  const children = CHILD_KEYS[kind];
  if (children === undefined) return meta;
  const own = {};
  for (const key of Object.keys(meta))
    if (!children.includes(key)) defineOwn(own, key, meta[key]);
  return own;
}
