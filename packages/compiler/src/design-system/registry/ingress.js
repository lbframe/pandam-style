/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - definition ingress (AG-03.1, design note §3.8.0).
 *
 * `snapshotDefinition` is the only copy of a definition that enters the
 * compiler through the public API. It accepts a closed set of shapes:
 * primitives, plain objects, arrays and `token()` marks. It reads own
 * property descriptors only, never performs `[[Get]]` on the source, and
 * builds fresh objects with this realm's prototypes. Once copied, nothing the
 * author wrote can run when a later stage reads, hashes or serializes the
 * definition (I6). Anything else is `PMS_INVALID_DEFINITION`, rule
 * `definition.shape`, with a closed `reason` and a `field` in which every
 * author-named segment is `{ index }`.
 *
 * The copy also records, by identity, that it is an ingress copy and whether
 * any object in it holds an own `meta` key (`isIngressCopy`, `isMetalessCopy`):
 * the semantics build skips a definition that declares no metadata and may
 * serialize an ingress copy without running author code (AG-03.1 perf).
 */

import { Codes, diagnostic, PmsError } from '../../protocol/diagnostics';
import { RESETS } from '../policy/global-domains';
import { approvedStylesheetsFault } from '../policy/stylesheets';
import { originsFault } from '../policy/url-domains';
import { isMarkerName } from '../policy/markers';
import { OPTIONAL_PATTERN_IDS, patternHint } from '../patterns/optional';

const TOKEN_REF = Symbol.for('pandamstyle.tokenRef');
const INDEX_KEY = /^(?:0|[1-9][0-9]*)$/;

// Keys shown by name in `field`, by context. Every other key is author-named.
const NAMED = {
  root: [
    'systemId',
    'tokens',
    'themes',
    'conditions',
    'markers',
    'patterns',
    'recipes',
    'resources',
    'reset',
    'enhancements',
    'propertyDomains',
    'packages',
    'overrides',
    'approvedResources',
    'approvedStylesheets',
    'meta',
  ],
  package: [
    'format',
    'url',
    'needs',
    'tokens',
    'themes',
    'conditions',
    'markers',
    'recipes',
    'resources',
  ],
  leaf: ['value', 'ref', 'visibility', 'meta'],
  theme: ['extends', 'tokens', 'meta'],
  condition: ['selector', 'atRule', 'all', 'marker', 'relation', 'meta'],
  recipe: [
    'base',
    'variants',
    'defaultVariants',
    'compoundVariants',
    'responsive',
    'slots',
    'visibility',
    'jsx',
    'meta',
  ],
  domain: ['values', 'tokens', 'range', 'meta'],
  range: ['min', 'max'],
  resource: ['kind', 'value', 'visibility'],
};

// The context of a child node. Contexts: root, categories (a token tree or a
// theme's overrides), node (a token group or leaf), themes, theme,
// conditions, condition, recipes, recipe, domains, domain, range, opaque.
const FROM_ROOT = {
  tokens: 'categories',
  themes: 'themes',
  conditions: 'conditions',
  recipes: 'recipes',
  resources: 'resources',
  propertyDomains: 'domains',
  packages: 'packages',
};
const COLLECTIONS = {
  packages: 'package',
  categories: 'node',
  themes: 'theme',
  conditions: 'condition',
  recipes: 'recipe',
  resources: 'resource',
  domains: 'domain',
};

function childContext(context, key, isLeaf) {
  // The tests are exclusive; a token node is the most frequent parent.
  if (context === 'node') return isLeaf ? 'opaque' : 'node';
  if (context === 'root' || context === 'package')
    return FROM_ROOT[key] ?? 'opaque';
  if (Object.hasOwn(COLLECTIONS, context)) return COLLECTIONS[context];
  if (context === 'theme' && key === 'tokens') return 'categories';
  if (context === 'domain' && key === 'range') return 'range';
  return 'opaque';
}

function namesOf(context, isLeaf) {
  if (context === 'node') return isLeaf ? NAMED.leaf : [];
  return Object.hasOwn(NAMED, context) ? NAMED[context] : [];
}

function isIntrinsicPrototype(proto, name) {
  if (proto === null) return false;
  if (
    name === 'Object' ? proto === Object.prototype : proto === Array.prototype
  )
    return true;
  const parent = Object.getPrototypeOf(proto);
  if (
    name === 'Object'
      ? parent !== null
      : !isIntrinsicPrototype(parent, 'Object')
  )
    return false;
  const constructor = Object.getOwnPropertyDescriptor(proto, 'constructor');
  if (constructor === undefined || !('value' in constructor)) return false;
  const fn = constructor.value;
  if (typeof fn !== 'function') return false;
  const prototype = Object.getOwnPropertyDescriptor(fn, 'prototype');
  if (prototype === undefined || prototype.value !== proto) return false;
  return (
    Function.prototype.toString.call(fn) ===
    `function ${name}() { [native code] }`
  );
}

// `field` starts at the node at fault and grows towards the root while the
// error unwinds (see `snapshotDefinition`).
class ShapeError extends Error {
  constructor(reason, field = []) {
    super(reason);
    this.reason = reason;
    this.field = field;
  }
}

const SHAPE_HINTS = {
  'stylesheet-list':
    " approvedStylesheets is a list of names, such as ['@acme/ui/styles.css'].",
  'stylesheet-name':
    " An approved stylesheet is the exact name of one file of an installed package, such as '@acme/ui/styles.css': no path, folder, pattern or query.",
  'module-namespace':
    ' Import the default export of the package: import brand from "<package>".',
};

function shapeDiagnostic(reason, field, hint = SHAPE_HINTS[reason] ?? '') {
  return diagnostic({
    code: Codes.INVALID_DEFINITION,
    phase: 'design-system',
    rule: 'definition.shape',
    message: `The design-system definition must be plain data (${reason}).${hint}`,
    source: 'design-system',
    context: { field, reason },
  });
}

/**
 * Refuses a collection, or a token category, that is there and holds nothing.
 * The builders read them with `Object.keys()`, and an absent one has a default.
 */
export function assertCollections(definition, packages = null) {
  for (const name of ['tokens', 'themes', 'conditions', 'recipes'])
    if (definition[name] === null)
      throw new PmsError([shapeDiagnostic('null-collection', [name])]);
  assertMarkers(definition.markers, packages);
  assertPatterns(definition.patterns);
  // CE-09.1: a reset is one of a finite list, and an absent field is none.
  if (definition.reset !== undefined && !RESETS.includes(definition.reset))
    throw new PmsError([shapeDiagnostic('reset-name', ['reset'])]);
  // CE-09.2: the exact origins that a resource can load from.
  if (
    definition.resourceOrigins !== undefined &&
    originsFault(definition.resourceOrigins)
  )
    throw new PmsError([
      shapeDiagnostic('resource-origins', ['resourceOrigins']),
    ]);
  // #580: the stylesheets of installed packages that a page can import.
  if (definition.approvedStylesheets !== undefined) {
    const fault = approvedStylesheetsFault(definition.approvedStylesheets);
    if (fault !== null)
      throw new PmsError([
        shapeDiagnostic(fault.reason, [
          'approvedStylesheets',
          ...(fault.index === undefined ? [] : [{ index: fault.index }]),
        ]),
      ]);
  }
  Object.values(definition.tokens ?? {}).forEach((category, index) => {
    if (category == null)
      throw new PmsError([
        shapeDiagnostic('null-collection', ['tokens', { index }]),
      ]);
  });
}

// CE-07.2: `markers` is a finite list of distinct names.
function assertMarkers(markers, packages) {
  if (markers === undefined) return;
  if (!Array.isArray(markers))
    throw new PmsError([shapeDiagnostic('marker-list', ['markers'])]);
  const seen = new Set();
  markers.forEach((name, index) => {
    const own = packages?.localName(name) ?? name;
    if (!isMarkerName(own) || seen.has(name))
      throw new PmsError([
        shapeDiagnostic(seen.has(name) ? 'marker-duplicate' : 'marker-name', [
          'markers',
          { index },
        ]),
      ]);
    seen.add(name);
  });
}

// CE-10.2: `patterns` is a finite list of distinct names of the compiler.
function assertPatterns(patterns) {
  if (patterns === undefined) return;
  if (!Array.isArray(patterns))
    throw new PmsError([shapeDiagnostic('pattern-list', ['patterns'])]);
  Array.from(patterns).forEach((name, index) => {
    const known = OPTIONAL_PATTERN_IDS.includes(name);
    if (known && patterns.indexOf(name) === index) return;
    throw new PmsError([
      shapeDiagnostic(
        known ? 'pattern-duplicate' : 'pattern-name',
        ['patterns', { index }],
        known
          ? ''
          : `${patternHint(name, true)} The list takes ${OPTIONAL_PATTERN_IDS.join(', ')}.`,
      ),
    ]);
  });
}

// Marks on the copies `snapshotDefinition` returns, by identity (AG-03.1
// perf). They describe the copy itself, which nothing mutates after ingress.
// Every copy: plain data with this realm's prototypes.
const INGRESS_COPIES = new WeakSet();
// The copies in which no object holds an own `meta` key. Every `meta`
// position the metadata reader looks at is such a key, so these copies give
// the semantics build nothing to read.
const METALESS_COPIES = new WeakSet();

/** True for an object returned by `snapshotDefinition`. */
export function isIngressCopy(definition) {
  return (
    definition !== null &&
    typeof definition === 'object' &&
    INGRESS_COPIES.has(definition)
  );
}

/** True for a `snapshotDefinition` copy that holds no `meta` key at all. */
export function isMetalessCopy(definition) {
  return (
    definition !== null &&
    typeof definition === 'object' &&
    METALESS_COPIES.has(definition)
  );
}

/** `made` holds only what the copy `source` holds (CE-10.3): same marks. */
export function adoptCopy(source, made) {
  for (const marks of [INGRESS_COPIES, METALESS_COPIES])
    if (marks.has(source)) marks.add(made);
}

const OBJECT_PROTOTYPE = Object.prototype;
const ARRAY_PROTOTYPE = Array.prototype;

/**
 * Creates the own, enumerable, writable, configurable data property `key` of
 * a fresh plain object (prototype `Object.prototype`). Plain assignment
 * creates exactly that property unless `Object.prototype` holds the name
 * (`__proto__`, or anything a realm added to it); then the property is
 * defined, so no setter runs and an own `__proto__` stays an own key.
 */
export function putOwn(target, key, value) {
  if (key in OBJECT_PROTOTYPE) defineOwn(target, key, value);
  else target[key] = value;
}

function defineOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * The plain-data copy of a definition, or a thrown `PmsError`. `undefined`
 * and `null` pass through.
 *
 * The reflective reads on each author object keep one fixed order: prototype,
 * own keys, array check, intrinsic check, then descriptors. An object's
 * descriptors are all read before any of its children; an array's elements
 * are read and copied one at a time. A refusal is raised at the node at
 * fault with an empty `field`, and each enclosing level prepends its segment
 * while the refusal unwinds, so an accepted definition costs its copy and
 * its descriptors and nothing per node for the path.
 *
 * `refuse` makes the diagnostic for data that is no definition: the styles of
 * a caller of `create` (CE-12.1).
 */
export function snapshotDefinition(definition, refuse = null) {
  const seen = new Map();
  // The copies whose children are still being read.
  const open = new Set();
  let hasMeta = false;
  let inMeta = false;
  const walk = (value, context) => {
    const type = typeof value;
    if (type !== 'object') {
      if (type === 'function') throw new ShapeError('function');
      if (type === 'symbol') throw new ShapeError('symbol-value');
      if (type === 'bigint') throw new ShapeError('bigint');
      return value;
    }
    if (value === null) return value;
    const prior = seen.get(value);
    if (prior !== undefined) {
      // The rules of `meta` name a cycle there (§3.8.2).
      if (!inMeta && open.has(prior)) throw new ShapeError('cycle');
      return prior;
    }
    // Every reflective operation on an author object is guarded: a trap that
    // throws or answers inconsistently (a key without a descriptor, a
    // prototype chain that throws) is the closed reason `unreadable`, and no
    // author error or text escapes (fix round 1, B5). The refusal is raised
    // outside each `try`, so only the guarded operation is ever caught.
    let proto;
    let keys;
    let array;
    let readable = true;
    try {
      proto = Object.getPrototypeOf(value);
      keys = Reflect.ownKeys(value);
      array = Array.isArray(value);
    } catch {
      readable = false;
    }
    if (!readable) throw new ShapeError('unreadable');
    if (array) return copyArray(value, proto, keys, { seen, open }, walk);
    // This realm's own intrinsic is recognized by identity; any other
    // prototype is inspected.
    if (proto !== null && proto !== OBJECT_PROTOTYPE)
      requireIntrinsic(proto, 'Object');
    const count = keys.length;
    if (count === 1 && keys[0] === TOKEN_REF) return copyTokenMark(value);
    // Every descriptor is read before any child is.
    const descriptors = new Array(count);
    let read = 0;
    try {
      for (; read < count; read++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, keys[read]);
        if (descriptor === undefined) break;
        descriptors[read] = descriptor;
      }
    } catch {
      read = -1;
    }
    if (read !== count) throw new ShapeError('unreadable');
    const out = {};
    seen.set(value, out);
    open.add(out);
    // Whether a token node is a leaf: needed for a child object or a refusal
    // only, so it is computed at most once, on demand.
    let leaf;
    for (let i = 0; i < count; i++) {
      const key = keys[i];
      const descriptor = descriptors[i];
      if (
        typeof key === 'symbol' ||
        !('value' in descriptor) ||
        !descriptor.enumerable
      )
        refuseKey(context, keys, descriptors, i);
      if (key === 'meta') hasMeta = true;
      let copied = descriptor.value;
      const childType = typeof copied;
      if (
        childType !== 'string' &&
        childType !== 'number' &&
        childType !== 'boolean' &&
        copied !== null &&
        copied !== undefined
      ) {
        const outer = inMeta;
        inMeta ||= key === 'meta';
        try {
          copied = walk(
            copied,
            context === 'opaque'
              ? 'opaque'
              : childContext(
                  context,
                  key,
                  (leaf ??= isLeafNode(context, keys, descriptors)),
                ),
          );
        } catch (error) {
          throw located(error, context, keys, descriptors, i);
        }
        inMeta = outer;
      }
      // `putOwn`, inlined.
      if (key in OBJECT_PROTOTYPE) defineOwn(out, key, copied);
      else out[key] = copied;
    }
    open.delete(out);
    return out;
  };
  let copy;
  try {
    copy = walk(definition, refuse == null ? 'root' : 'opaque');
  } catch (error) {
    if (error instanceof ShapeError)
      throw new PmsError([
        (refuse ?? shapeDiagnostic)(error.reason, error.field),
      ]);
    // Data that nests deeper than the stack has no place to name.
    if (error instanceof RangeError)
      throw new PmsError([(refuse ?? shapeDiagnostic)('depth', [])]);
    throw error;
  }
  if (copy !== null && typeof copy === 'object') {
    INGRESS_COPIES.add(copy);
    if (!hasMeta) METALESS_COPIES.add(copy);
  }
  return copy;
}

// An array: its elements are read and copied one at a time, in key order.
function copyArray(value, proto, keys, { seen, open }, walk) {
  if (proto !== ARRAY_PROTOTYPE) requireIntrinsic(proto, 'Array');
  const length = describe(value, 'length').value;
  const out = new Array(length);
  seen.set(value, out);
  open.add(out);
  for (const key of keys) {
    if (key === 'length') continue;
    if (
      typeof key !== 'string' ||
      !INDEX_KEY.test(key) ||
      Number(key) >= length
    )
      throw new ShapeError('array-shape');
    const descriptor = describe(value, key);
    if (!('value' in descriptor))
      throw new ShapeError('accessor', [Number(key)]);
    let copied;
    try {
      copied = walk(descriptor.value, 'opaque');
    } catch (error) {
      if (error instanceof ShapeError) error.field.unshift(Number(key));
      throw error;
    }
    // Holes stay holes: they hold no behaviour.
    defineOwn(out, key, copied);
  }
  open.delete(out);
  return out;
}

function copyTokenMark(value) {
  const descriptor = describe(value, TOKEN_REF);
  if (!('value' in descriptor) || typeof descriptor.value !== 'string')
    throw new ShapeError('token-mark');
  return Object.freeze({ [TOKEN_REF]: descriptor.value });
}

// One own property descriptor of an author object. A trap that throws, or a
// listed key without a descriptor, is `unreadable` at the object being read.
function describe(value, key) {
  let descriptor;
  let readable = true;
  try {
    descriptor = Object.getOwnPropertyDescriptor(value, key);
  } catch {
    readable = false;
  }
  if (!readable || descriptor === undefined) throw new ShapeError('unreadable');
  return descriptor;
}

function requireIntrinsic(proto, name) {
  let intrinsic = false;
  let readable = true;
  try {
    intrinsic = isIntrinsicPrototype(proto, name);
  } catch {
    readable = false;
  }
  if (!readable) throw new ShapeError('unreadable');
  if (!intrinsic) throw new ShapeError('prototype');
}

// Whether a token node is a leaf: an own `value` or `ref` data property of
// the leaf's type (the predicate of `flattenTokens`).
function isLeafNode(context, keys, descriptors) {
  if (context !== 'node') return false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const d = descriptors[i];
    if (
      (key === 'value' &&
        'value' in d &&
        (typeof d.value === 'string' || typeof d.value === 'number')) ||
      (key === 'ref' && 'value' in d && typeof d.value === 'string')
    )
      return true;
  }
  return false;
}

// The `field` segment of an object's key: its name when the schema names it,
// else its position among the object's own keys.
function segmentOf(context, keys, descriptors, i) {
  const key = keys[i];
  return namesOf(context, isLeafNode(context, keys, descriptors)).includes(key)
    ? key
    : { index: i };
}

// The refusal of an object's own key, in the order symbol, accessor,
// non-enumerable.
function refuseKey(context, keys, descriptors, i) {
  if (typeof keys[i] === 'symbol')
    throw new ShapeError(
      // `import * as brand` gives the module, not what it exports.
      context === 'package' && keys[i] === Symbol.toStringTag
        ? 'module-namespace'
        : 'symbol-key',
    );
  throw new ShapeError(
    'value' in descriptors[i] ? 'non-enumerable' : 'accessor',
    [segmentOf(context, keys, descriptors, i)],
  );
}

// A refusal raised below key `i` of an object, with that key's segment
// prepended. Any other error is returned as it is.
function located(error, context, keys, descriptors, i) {
  if (error instanceof ShapeError)
    error.field.unshift(segmentOf(context, keys, descriptors, i));
  return error;
}

/**
 * The own `definition` property of an input container (`config`,
 * `transaction`), copied by `snapshotDefinition`, without invoking an
 * accessor on the container's own `definition` property either.
 */
export function ownDefinitionOf(container) {
  if (container === null || typeof container !== 'object') return undefined;
  let descriptor;
  try {
    descriptor = Object.getOwnPropertyDescriptor(container, 'definition');
  } catch {
    throw new PmsError([shapeDiagnostic('unreadable', [])]);
  }
  if (descriptor === undefined) return undefined;
  if (!('value' in descriptor))
    throw new PmsError([shapeDiagnostic('accessor', [])]);
  return snapshotDefinition(descriptor.value);
}
