/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - design-system packages (CE-10.3).
 *
 * `composeDefinition` makes one ordinary definition of a project and the
 * packages that it names, before the registry reads it. The registry, the
 * policy, the engine and the generated files know the result alone. What they
 * need of a package afterwards is in `packagesOf`.
 *
 * A package writes its own names. Each token, theme, recipe, resource and marker
 * gets the prefix that the project chose, so a reference of a package cannot
 * leave it. The project writes full names, and a private one is no name for it.
 * Conditions keep their names: they are one vocabulary for the whole system.
 *
 * Input is the plain data of `snapshotDefinition`: nothing here runs author code.
 */

import { isDeepStrictEqual } from 'node:util';
import { Codes, PmsError } from '../../protocol/diagnostics';
import {
  isResourceReference,
  RESOURCE_MARKER,
  resourceKinds,
} from '../policy/composite-forms';
import { isMarkerName } from '../policy/markers';
import { isFilePath } from '../policy/url-domains';
import { resolvePrivateEntity } from '../semantics/diagnostics';
import { digestTypedData } from '../semantics/fingerprints';
import { addressKey } from '../semantics/schema';
import { describedAs, withoutMeta } from '../semantics/snapshot';
import { isDefinitionRecord, isTokenLeaf } from '../tokens/leaf';
import { token, tokenPathOf } from '../tokens/ref';
import { definitionDiagnostic } from './diagnostics';
import { adoptCopy, putOwn } from './ingress';
import { cut, hiddenPath, privacyOf, refusedName, shownPath } from './refusals';

/** The integer that a package writes in `format`: what this compiler reads. */
export const PACKAGE_FORMAT = 1;
export const MAX_PACKAGES = 32;
// Objects of one package. A system of ten thousand tokens has a tenth of it.
const MAX_OBJECTS = 100_000;
const SHOWN = 12;

const PREFIX = /^[A-Za-z][\w-]{0,31}$/;
const ENTITY = /^[A-Za-z_][\w-]*(?:\.[\w-]+)*$/;
const MAX_NAME = 128;
const RESERVED = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  'base',
  'default',
  'meta',
  'private',
  'prototype',
  'ref',
  'value',
  'visibility',
]);
const RECORDS = ['tokens', 'themes', 'conditions', 'recipes', 'resources'];
const FIELDS = new Set(['format', 'url', 'needs', 'markers', ...RECORDS]);
const PROJECT_FIELDS = {
  approvedStylesheets: 'The project approves each stylesheet itself.',
  enhancements: 'The project writes it, with the full name of the token.',
  meta: 'Describe the tokens, themes, conditions and recipes instead.',
  packages:
    'A package cannot bring another one: the project adds both, and gives the values of one to the tokens of the other in `overrides`.',
  patterns: 'The project adds it.',
  propertyDomains: 'Write what the package needs in `needs.propertyDomains`.',
  reset: "Write `needs: { reset: 'base' }`.",
  resourceOrigins: 'The project adds the origin.',
  systemId: 'Only the project has one: export the result of definePackage().',
};
// By kind: the collection of the definition, and whether `overrides` has it.
const COLLECTION = {
  token: 'tokens',
  theme: 'themes',
  recipe: 'recipes',
  resource: 'resources',
  marker: 'markers',
};
const OVERRIDABLE = ['tokens', 'conditions', 'resources'];

const own = (record, key) =>
  record != null && Object.hasOwn(record, key) ? record[key] : undefined;
const list = (names) =>
  names.length <= SHOWN
    ? names.join(', ')
    : `${names.slice(0, SHOWN).join(', ')} and ${names.length - SHOWN} more`;
const quoted = (names) => `[${names.map((name) => `'${name}'`).join(', ')}]`;

function refusal(reason, message, path, refused, code) {
  return definitionDiagnostic({
    code: code ?? Codes.INVALID_DEFINITION,
    rule: 'definition.packages',
    message,
    field: String(path[0]),
    path: shownPath(path),
    reason,
    ...(refused === undefined ? {} : { refused }),
  });
}
const refuse = (...facts) => {
  throw new PmsError([refusal(...facts)]);
};

// ------------------------------------------------------------------ walk ---

/**
 * A copy of the parts of a definition, with each reference as `names` gives it:
 * `names[kind](name, path)`. An object that occurs twice is copied once.
 */
function rewriter(names) {
  const value = (node, path, seen) => {
    if (node === null || typeof node !== 'object') return node;
    const prior = seen.get(node);
    if (prior !== undefined) return prior;
    const tokenId = tokenPathOf(node, 'author');
    if (tokenId != null) {
      const out = token(names.token(tokenId, path));
      seen.set(node, out);
      return out;
    }
    const isList = Array.isArray(node);
    const out = isList ? new Array(node.length) : {};
    seen.set(node, out);
    const isReference =
      isResourceReference(node) &&
      node.length === 2 &&
      typeof node[1] === 'string';
    if (isReference) {
      out[0] = RESOURCE_MARKER;
      out[1] = names.resource(node[1], path);
      return out;
    }
    for (const key of Object.keys(node))
      putOwn(
        out,
        key,
        value(node[key], [...path, isList ? Number(key) : key], seen),
      );
    return out;
  };
  // Metadata names an entity by a record: `{ token }`, `{ recipe, slot }`. The
  // keys of `select` are the axes of a recipe.
  const meta = (node, path, seen) => {
    if (node === null || typeof node !== 'object') return node;
    const prior = seen.get(node);
    if (prior !== undefined) return prior;
    const out = Array.isArray(node) ? new Array(node.length) : {};
    seen.set(node, out);
    for (const key of Object.keys(node)) {
      const child = node[key];
      const isName =
        typeof child === 'string' &&
        !Array.isArray(node) &&
        ['token', 'theme', 'recipe'].includes(key);
      putOwn(
        out,
        key,
        isName
          ? names[key](child, [...path, key])
          : key === 'select'
            ? child
            : meta(child, [...path, key], seen),
      );
    }
    return out;
  };
  const values = new Map();
  const metas = new Map();
  /** A record whose `meta` is metadata and whose other members are values. */
  const record = (node, path, special = {}) => {
    if (node === null || typeof node !== 'object' || Array.isArray(node))
      return value(node, path, values);
    const out = {};
    for (const key of Object.keys(node)) {
      const at = [...path, key];
      putOwn(
        out,
        key,
        key === 'meta'
          ? meta(node[key], at, metas)
          : Object.hasOwn(special, key)
            ? special[key](node[key], at)
            : value(node[key], at, values),
      );
    }
    return out;
  };
  const named = (kind) => (name, path) =>
    typeof name === 'string' ? names[kind](name, path) : name;
  /** A tree of tokens. `leaf(id, copy, path)` gives what takes its place. */
  const tokens = (node, id, path, leaf = (_id, copy) => copy) => {
    if (node === null || typeof node !== 'object' || Array.isArray(node))
      return node;
    const out = {};
    for (const key of Object.keys(node)) {
      const child = node[key];
      const at = [...path, key];
      const name = `${id}.${key}`;
      putOwn(
        out,
        key,
        key === 'meta'
          ? child
          : isTokenLeaf(child)
            ? leaf(name, record(child, at, { ref: named('token') }), at)
            : tokens(child, name, at, leaf),
      );
    }
    return out;
  };
  return {
    tokens,
    recipe: (node, path) => record(node, path),
    resource: (node, path) => record(node, path),
    condition: (node, path) => record(node, path, { marker: named('marker') }),
    theme: (node, path, trees) =>
      record(node, path, {
        extends: (parent, at) =>
          parent === 'base' ? parent : named('theme')(parent, at),
        tokens: trees,
      }),
  };
}

/** `[id, node]` of each token of the trees of a definition. */
function* tokensOf(trees) {
  function* visit(node, id) {
    if (node === null || typeof node !== 'object') return;
    for (const key of Object.keys(node)) {
      if (key === 'meta') continue;
      const name = `${id}.${key}`;
      if (isTokenLeaf(node[key])) yield [name, node[key]];
      else yield* visit(node[key], name);
    }
  }
  for (const category of Object.keys(trees ?? {}))
    if (category !== 'meta') yield* visit(trees[category], category);
}

// -------------------------------------------------------------- packages ---

/** Counts each place of an object, so that shared ones cannot multiply. */
function checkSize(prefix, input) {
  const pending = [input];
  for (let count = 0; pending.length > 0; count++) {
    if (count > MAX_OBJECTS)
      refuse(
        'package-size',
        `A package has at most ${MAX_OBJECTS} objects, and none that holds itself.`,
        ['packages', prefix],
      );
    for (const child of Object.values(pending.pop()))
      if (child !== null && typeof child === 'object') pending.push(child);
  }
}

/** The package of the entry `prefix`, checked as far as its own fields go. */
function readPackage(prefix, input, files) {
  const at = (...rest) => ['packages', prefix, ...rest];
  if (!PREFIX.test(prefix) || RESERVED.has(prefix))
    refuse(
      'package-prefix',
      'The prefix of a package is a letter, then up to 31 letters, digits, "_" or "-", and no word of the definition format.',
      ['packages'],
      { value: cut(JSON.stringify(prefix)) },
    );
  if (input == null)
    refuse(
      'package-missing',
      'The package gives nothing. Import its default export and write it here.',
      at(),
    );
  if (!isDefinitionRecord(input) || !Object.hasOwn(input, 'format'))
    refuse(
      'package-form',
      'This is no design-system package. A package exports the result of definePackage({ format: 1, url: import.meta.url, ... }).',
      at(),
    );
  if (input.format !== PACKAGE_FORMAT) {
    const isNewer =
      Number.isSafeInteger(input.format) && input.format > PACKAGE_FORMAT;
    refuse(
      'package-format',
      isNewer
        ? `The package needs the definition format ${input.format} and this compiler reads ${PACKAGE_FORMAT}: install a newer @pandamstyle/compiler, or an older version of the package.`
        : `The definition format of a package is the integer ${PACKAGE_FORMAT}.`,
      at('format'),
    );
  }
  for (const field of Object.keys(input)) {
    if (FIELDS.has(field)) continue;
    refuse(
      'package-field',
      Object.hasOwn(PROJECT_FIELDS, field)
        ? `A package has no ${field}. ${PROJECT_FIELDS[field]}`
        : `A package has the fields ${[...FIELDS].join(', ')}.`,
      at(),
      { value: cut(JSON.stringify(field)) },
    );
  }
  for (const field of RECORDS)
    if (input[field] !== undefined && !isDefinitionRecord(input[field]))
      refuse(
        'package-shape',
        `The ${field} of a package form an object.`,
        at(field),
      );
  checkSize(prefix, input);
  // The registry checks the names of tokens, resources and markers. A package
  // is not the text of the project, so these three have a plain form as well.
  for (const field of ['themes', 'conditions', 'recipes'])
    for (const [index, name] of Object.keys(input[field] ?? {}).entries())
      if (
        name.length > MAX_NAME ||
        !ENTITY.test(name) ||
        Object.hasOwn(Object.prototype, name)
      )
        refuse(
          'package-entity',
          `The names of the ${field} of a package have letters, digits, "_", "-" and ".", and at most ${MAX_NAME} characters.`,
          at(field, { index }),
        );
  const { markers = [], needs = {} } = input;
  if (
    !Array.isArray(markers) ||
    Object.keys(markers).length !== markers.length ||
    !markers.every(isMarkerName) ||
    new Set(markers).size !== markers.length
  )
    refuse(
      'package-shape',
      'The markers of a package are a list of distinct names.',
      at('markers'),
    );
  if (
    !isDefinitionRecord(needs) ||
    Object.keys(needs).some(
      (key) => !['propertyDomains', 'reset'].includes(key),
    )
  )
    refuse(
      'package-needs',
      'The needs of a package are propertyDomains and reset.',
      at('needs'),
    );
  const found = files.package(input.url);
  if (found.reason !== undefined)
    refuse(found.reason, PLACE_MESSAGES[found.reason], at('url'));
  const { url: _url, ...data } = input;
  return {
    prefix,
    input,
    markers,
    needs,
    place: found.place,
    identity: {
      prefix,
      name: found.name,
      version: found.version,
      digest: digestTypedData(data),
    },
    privacy: privacyOf(input),
  };
}

const PLACE_MESSAGES = {
  'package-url':
    'The url of a package is `import.meta.url`, the address of the module that calls definePackage().',
  'package-json':
    'No package.json above the module of the package has a valid name and version.',
  'file-context':
    'A package needs a project: this build of the definition reads no file.',
};

/** What the project can name of a package, by kind. */
function publicNames({ prefix, input, markers, privacy }) {
  const full = (kind, names) =>
    names.filter((name) => !privacy[kind](name)).map((n) => `${prefix}.${n}`);
  return {
    token: new Set(
      [...tokensOf(input.tokens)]
        .filter(([id]) => !privacy.token(id))
        .map(([id]) => prefixed(prefix, id)),
    ),
    theme: new Set(full('theme', Object.keys(input.themes ?? {}))),
    recipe: new Set(full('recipe', Object.keys(input.recipes ?? {}))),
    resource: new Set(full('resource', Object.keys(input.resources ?? {}))),
    marker: new Set(markers.map((name) => `${prefix}.${name}`)),
  };
}

/** A token of a package: its category stays first. */
function prefixed(prefix, id) {
  const dot = id.indexOf('.');
  return dot === -1 ? id : `${id.slice(0, dot)}.${prefix}${id.slice(dot)}`;
}

/** The prefix that a full name starts with, or null. */
function prefixOf(prefixes, kind, name) {
  const start = kind === 'token' ? name.indexOf('.') + 1 : 0;
  if (kind === 'token' && start === 0) return null;
  const dot = name.indexOf('.', start);
  const first = dot === -1 ? name.slice(start) : name.slice(start, dot);
  return prefixes.has(first) && (dot !== -1 || kind === 'token') ? first : null;
}

// ------------------------------------------------------------ conditions ---

const conditionText = (value) =>
  typeof value === 'string' ? value : (value?.selector ?? value?.atRule);
/** What a condition says, without its metadata and in one form. */
function conditionMeaning(value) {
  if (!isDefinitionRecord(value)) return value;
  const rest = withoutMeta(value);
  return Object.keys(rest).length === 1 && conditionText(rest) !== undefined
    ? conditionText(rest)
    : rest;
}
/** The kind that an override keeps: the at-rule, or what the condition asks. */
function conditionKind(value) {
  if (value?.all !== undefined) return 'an intersection';
  if (value?.marker !== undefined) return 'a marker condition';
  const text = String(conditionText(value)).trim();
  return /^@[a-z-]+/i.exec(text)?.[0].toLowerCase() ?? 'a selector';
}

function mergeConditions(packages, project, overrides, scoped) {
  const merged = {};
  const owners = new Map();
  for (const [name, value] of Object.entries(project)) {
    putOwn(merged, name, value);
    owners.set(name, null);
  }
  const conflicts = [];
  for (const { prefix, input } of packages) {
    for (const name of Object.keys(input.conditions ?? {})) {
      const value = scoped(prefix).condition(input.conditions[name], [
        'packages',
        prefix,
        'conditions',
        name,
      ]);
      if (own(overrides, name) !== undefined) {
        putOwn(merged, name, overrides[name]);
      } else if (!owners.has(name)) {
        putOwn(merged, name, value);
        owners.set(name, prefix);
      } else if (
        !isDeepStrictEqual(
          conditionMeaning(merged[name]),
          conditionMeaning(value),
        )
      ) {
        const other = owners.get(name);
        const isRelation = [merged[name], value].some(
          (condition) => condition?.marker !== undefined,
        );
        conflicts.push(
          refusal(
            'condition-conflict',
            `${other === null ? 'The project' : `The package ${JSON.stringify(other)}`} and the package ${JSON.stringify(prefix)} give two meanings to one condition. ${
              isRelation
                ? 'A condition on a marker belongs to one component: one of the two must take another name.'
                : `Write the one meaning in \`overrides.conditions\`, as ${JSON.stringify(name)}: ${cut(JSON.stringify(conditionMeaning(other === null ? merged[name] : value)))}${other === null ? ', and remove it from `conditions`' : ''}.`
            }`,
            ['packages', prefix, 'conditions', name],
            refusedName('condition', name),
            Codes.UNKNOWN_CONDITION,
          ),
        );
      }
    }
  }
  if (conflicts.length > 0) throw new PmsError(conflicts);
  return merged;
}

// ------------------------------------------------------------- overrides ---

/** The overrides of the project, each checked against what it replaces. */
function readOverrides(input, packages, project, names) {
  const out = { tokens: {}, conditions: {}, resources: {} };
  if (input === undefined) return out;
  if (
    !isDefinitionRecord(input) ||
    Object.keys(input).some((key) => !OVERRIDABLE.includes(key)) ||
    Object.values(input).some((entries) => !isDefinitionRecord(entries))
  )
    refuse(
      'override-shape',
      'The overrides are tokens, conditions and resources, each by the full name of what it replaces. For a recipe or a theme of a package, write another one: a theme can extend it.',
      ['overrides'],
    );
  const prefixes = new Map(packages.map((entry) => [entry.prefix, entry]));
  const fail = (reason, message, collection, id) =>
    refuse(
      reason,
      message,
      ['overrides', collection, id],
      refusedName(collection.slice(0, -1), id),
    );
  const missing = (collection, id) =>
    fail(
      'override-missing',
      `An override replaces a public ${collection.slice(0, -1)} of a package, by its full name, and no package gives this one.`,
      collection,
      id,
    );
  const only = (value, fields, collection, id) => {
    if (
      !isDefinitionRecord(value) ||
      Object.keys(value).some((key) => !fields.includes(key))
    )
      fail(
        'override-shape',
        `The override of a ${collection.slice(0, -1)} has the fields ${fields.join(', ')}.`,
        collection,
        id,
      );
  };
  for (const [id, value] of Object.entries(input.tokens ?? {})) {
    const owner = prefixOf(prefixes, 'token', id);
    const known = names.get(owner)?.token;
    if (known?.has(id) !== true) {
      const group = [...(known ?? [])].filter((name) =>
        name.startsWith(`${id}.`),
      );
      if (group.length > 0)
        fail(
          'override-group',
          `An override replaces one token, and this is a group. Replace each token by its name: ${list(group)}.`,
          'tokens',
          id,
        );
      missing('tokens', id);
    }
    only(value, ['value', 'ref', 'meta'], 'tokens', id);
    if (!isTokenLeaf(value))
      fail(
        'override-shape',
        'The override of a token has a value or a ref.',
        'tokens',
        id,
      );
    putOwn(out.tokens, id, value);
  }
  for (const [id, value] of Object.entries(input.resources ?? {})) {
    const owner = prefixOf(prefixes, 'resource', id);
    if (names.get(owner)?.resource.has(id) !== true) missing('resources', id);
    only(value, ['kind', 'value'], 'resources', id);
    const { kind } =
      prefixes.get(owner).input.resources[id.slice(owner.length + 1)] ?? {};
    if (value.kind !== kind)
      fail(
        'override-kind',
        `The override of a resource keeps its kind, ${JSON.stringify(kind)}.`,
        'resources',
        id,
      );
    putOwn(out.resources, id, value);
  }
  for (const [id, value] of Object.entries(input.conditions ?? {})) {
    const replaced = packages
      .map((entry) => own(entry.input.conditions, id))
      .filter((condition) => condition !== undefined);
    if (replaced.length === 0) missing('conditions', id);
    if (own(project.conditions, id) !== undefined)
      fail(
        'override-twice',
        'The project declares this condition and overrides it. Keep the override alone.',
        'conditions',
        id,
      );
    const kinds = [...new Set(replaced.map(conditionKind))];
    if (value == null || !kinds.includes(conditionKind(value)))
      fail(
        'override-kind',
        `The override of a condition keeps its kind: ${kinds.join(' or ')}.`,
        'conditions',
        id,
      );
    putOwn(out.conditions, id, value);
  }
  return out;
}

// ------------------------------------------------------------- approvals ---

/** Whether a resource puts a file or a global rule in the output. */
function needsApproval({ kind, value } = {}) {
  if (typeof kind !== 'string' || !Object.hasOwn(resourceKinds, kind))
    return false;
  const { elements, ownName, files } = resourceKinds[kind];
  if (elements === true) return true;
  // Another name for a resource writes nothing: that one is approved itself.
  if (ownName === true && !isResourceReference(value)) return true;
  return (
    files !== undefined &&
    value !== null &&
    typeof value === 'object' &&
    files(value).some(isFilePath)
  );
}

function checkApprovals(approved, packages, names, overrides) {
  const at = ['approvedResources'];
  if (
    approved !== undefined &&
    (!Array.isArray(approved) ||
      !Array.from(approved).every((name) => typeof name === 'string') ||
      new Set(approved).size !== approved.length)
  )
    refuse(
      'approval-list',
      'The approved resources are a list of distinct full names, such as "brand.inter".',
      at,
    );
  const given = approved ?? [];
  const known = [...names.values()].flatMap(({ resource }) => [...resource]);
  const wanted = [];
  for (const { prefix, input, privacy } of packages) {
    const { resources = {} } = input;
    for (const [index, name] of Object.keys(resources).entries()) {
      if (!needsApproval(resources[name])) continue;
      if (privacy.resource(name))
        refuse(
          'approval-private',
          'A resource of a package that has a file or a global rule must be public: the project approves it by its name.',
          ['packages', prefix, 'resources', { index }],
        );
      const id = `${prefix}.${name}`;
      if (own(overrides.resources, id) === undefined) wanted.push(id);
    }
  }
  const stale = given.findIndex((name) => !known.includes(name));
  if (stale !== -1)
    refuse(
      'approval-unknown',
      'No package gives a public resource of this name. Remove it from approvedResources.',
      [...at, stale],
      refusedName('resource', given[stale]),
    );
  const missing = wanted.filter((name) => !given.includes(name));
  if (missing.length === 0) return;
  // The whole list, so that one edit is enough.
  refuse(
    'approval-missing',
    `These resources of packages publish a file or write a global rule: ${missing.join(', ')}. If the project accepts them, write approvedResources: ${quoted([...given, ...missing])}.`,
    at,
  );
}

// --------------------------------------------------------------- compose ---

const compositions = new WeakMap();

/** The facts of the packages of a composed definition, or null. */
export const packagesOf = (definition) =>
  (definition !== null &&
    typeof definition === 'object' &&
    compositions.get(definition)) ||
  null;

/** The names of the project itself, which stay out of every prefix. */
function refuseOwnNames(project, prefixes) {
  const claim = (collection, kind, name) => {
    const prefix = prefixOf(prefixes, kind, name);
    if (prefix === null) return;
    const replaces =
      kind === 'token' || kind === 'resource'
        ? `replace one of its ${collection} in \`overrides.${collection}\``
        : `give another name to this ${kind}`;
    refuse(
      'package-name',
      `This name belongs to the package ${JSON.stringify(prefix)}. Write the ${kind} elsewhere, or ${replaces}.`,
      [collection],
      refusedName(kind, name),
    );
  };
  for (const category of Object.keys(project.tokens ?? {})) {
    const tree = project.tokens[category];
    if (isDefinitionRecord(tree))
      for (const key of Object.keys(tree))
        claim('tokens', 'token', `${category}.${key}`);
  }
  for (const kind of ['theme', 'recipe', 'resource'])
    for (const name of Object.keys(project[COLLECTION[kind]] ?? {}))
      claim(COLLECTION[kind], kind, name);
  for (const name of Array.isArray(project.markers) ? project.markers : [])
    if (typeof name === 'string') claim('markers', 'marker', name);
}

/** Two groups of one level: the ones of the project come first. */
function append(target, entries) {
  for (const [key, value] of entries) putOwn(target, key, value);
  return target;
}

/**
 * The one definition of a project with its packages. A definition without
 * `packages` is returned as it is. `files.package(url)` gives the identity and
 * the place of a package.
 */
export function composeDefinition(definition, files) {
  if (!isDefinitionRecord(definition) || packagesOf(definition) !== null)
    return definition;
  const {
    packages: input,
    overrides,
    approvedResources,
    ...project
  } = definition;
  if (input === undefined) {
    for (const field of ['overrides', 'approvedResources'])
      if (definition[field] !== undefined)
        refuse(
          'package-missing',
          `The field ${field} speaks of the resources and values of packages, and the definition has no \`packages\`.`,
          [field],
        );
    return definition;
  }
  if (!isDefinitionRecord(input) || Object.keys(input).length > MAX_PACKAGES)
    refuse(
      'package-list',
      `The packages are an object of at most ${MAX_PACKAGES} entries: the prefix that the project chooses, and the package.`,
      ['packages'],
    );
  const packages = Object.keys(input).map((prefix) =>
    readPackage(prefix, input[prefix], files),
  );
  const byName = new Map();
  for (const entry of packages) {
    const { name, version } = entry.identity;
    const other = byName.get(name);
    if (other !== undefined)
      refuse(
        'package-twice',
        `The package ${JSON.stringify(name)} is here twice, ${other.version === version ? `in version ${version}` : `in the versions ${other.version} and ${version}`}. Keep one of them: the other prefix is ${JSON.stringify(other.prefix)}.`,
        ['packages', entry.prefix],
      );
    byName.set(name, entry.identity);
  }
  const prefixes = new Set(packages.map(({ prefix }) => prefix));
  const names = new Map(
    packages.map((entry) => [entry.prefix, publicNames(entry)]),
  );
  refuseOwnNames(project, prefixes);
  const privacy = privacyOf(project);
  const fullName = (kind) => (name, path) => {
    const owner = prefixOf(prefixes, kind, name);
    if (owner === null || names.get(owner)[kind].has(name)) return name;
    const [collection, id] = path;
    const isPrivate =
      collection === 'tokens'
        ? privacy.token(path.slice(1).join('.'))
        : ['themes', 'recipes', 'resources'].includes(collection) &&
          privacy[collection.slice(0, -1)](id);
    return refuse(
      'package-reference',
      `The package ${JSON.stringify(owner)} gives no public ${kind} of this name.`,
      isPrivate ? hiddenPath(definition, path, 1) : path,
      isPrivate ? undefined : refusedName(kind, name),
      kind === 'resource' ? Codes.MISSING_RESOURCE : Codes.UNKNOWN_TOKEN,
    );
  };
  const kinds = Object.keys(COLLECTION);
  const full = rewriter(
    Object.fromEntries(kinds.map((kind) => [kind, fullName(kind)])),
  );
  const replaced = readOverrides(overrides, packages, project, names);
  checkApprovals(approvedResources, packages, names, replaced);

  const scopes = new Map(
    packages.map(({ prefix }) => [
      prefix,
      rewriter(
        Object.fromEntries(
          kinds.map((kind) => [
            kind,
            kind === 'token'
              ? (id) => prefixed(prefix, id)
              : (name) => `${prefix}.${name}`,
          ]),
        ),
      ),
    ]),
  );
  const scoped = (prefix) => scopes.get(prefix);

  // A theme of the project can change the public tokens of a package.
  const themeTokens = (trees, path) =>
    !isDefinitionRecord(trees)
      ? trees
      : append(
          {},
          Object.keys(trees).map((category) => [
            category,
            full.tokens(
              trees[category],
              category,
              [...path, category],
              (id, copy, at) => {
                fullName('token')(id, at);
                return copy;
              },
            ),
          ]),
        );
  const each = (collection, copy) =>
    isDefinitionRecord(project[collection])
      ? append(
          {},
          Object.entries(project[collection]).map(([name, value]) => [
            name,
            copy(value, [collection, name]),
          ]),
        )
      : project[collection];
  for (const [collection, copy] of [
    ['tokens', (tree, path) => full.tokens(tree, path[1], path)],
    ['themes', (theme, path) => full.theme(theme, path, themeTokens)],
    ['conditions', full.condition],
    ['recipes', full.recipe],
    ['resources', full.resource],
  ])
    if (Object.hasOwn(project, collection))
      project[collection] = each(collection, copy);
  const written = {
    tokens: append(
      {},
      Object.entries(replaced.tokens).map(([id, value]) => [
        id,
        full.tokens({ [id]: value }, 'overrides', ['overrides', 'tokens'])[id],
      ]),
    ),
    conditions: append(
      {},
      Object.entries(replaced.conditions).map(([id, value]) => [
        id,
        full.condition(value, ['overrides', 'conditions', id]),
      ]),
    ),
    resources: append(
      {},
      Object.entries(replaced.resources).map(([id, value]) => [
        id,
        full.resource(value, ['overrides', 'resources', id]),
      ]),
    ),
  };

  // A category of a package below the one of the project: `colors.brand`.
  const underPrefix = (target, trees, scope, path, leaf) => {
    for (const category of Object.keys(trees)) {
      const { prefix } = scope;
      const tree = scoped(prefix).tokens(
        trees[category],
        `${category}.${prefix}`,
        [...path, category],
        leaf,
      );
      if (!Object.hasOwn(target, category)) putOwn(target, category, {});
      if (!isDefinitionRecord(target[category]))
        refuse('package-shape', 'A token category is an object of tokens.', [
          'tokens',
          category,
        ]);
      putOwn(target[category], prefix, tree);
    }
    return target;
  };
  const collections = { tokens: {}, themes: {}, recipes: {}, resources: {} };
  for (const key of Object.keys(collections))
    if (project[key] !== undefined) collections[key] = project[key];
  const owned = new Map();
  for (const entry of packages) {
    const { prefix, input: part } = entry;
    const at = ['packages', prefix];
    if (part.tokens !== undefined && isDefinitionRecord(collections.tokens))
      underPrefix(
        collections.tokens,
        part.tokens,
        entry,
        [...at, 'tokens'],
        (id, copy) => {
          const value = own(written.tokens, id);
          if (value === undefined) return copy;
          // What the token is for does not change with its value.
          return describedAs(copy, value);
        },
      );
    for (const [name, theme] of Object.entries(part.themes ?? {}))
      if (isDefinitionRecord(collections.themes))
        putOwn(
          collections.themes,
          name === 'base' ? name : `${prefix}.${name}`,
          scoped(prefix).theme(theme, [...at, 'themes', name], (trees, path) =>
            isDefinitionRecord(trees)
              ? underPrefix({}, trees, entry, path)
              : trees,
          ),
        );
    for (const [name, recipe] of Object.entries(part.recipes ?? {}))
      if (isDefinitionRecord(collections.recipes))
        putOwn(
          collections.recipes,
          `${prefix}.${name}`,
          scoped(prefix).recipe(recipe, [...at, 'recipes', name]),
        );
    for (const [name, resource] of Object.entries(part.resources ?? {})) {
      const id = `${prefix}.${name}`;
      const value = own(written.resources, id);
      if (value === undefined) owned.set(id, entry.place);
      if (isDefinitionRecord(collections.resources))
        putOwn(
          collections.resources,
          id,
          value ??
            scoped(prefix).resource(resource, [...at, 'resources', name]),
        );
    }
  }
  const markers = packages.flatMap(({ prefix, markers: listed }) =>
    listed.map((name) => `${prefix}.${name}`),
  );
  const conditions = isDefinitionRecord(project.conditions ?? {})
    ? mergeConditions(
        packages,
        project.conditions ?? {},
        written.conditions,
        scoped,
      )
    : project.conditions;
  const composed = {
    ...project,
    conditions,
    ...(markers.length === 0
      ? {}
      : {
          markers: Array.isArray(project.markers ?? [])
            ? [...(project.markers ?? []), ...markers]
            : project.markers,
        }),
  };
  for (const key of Object.keys(collections))
    if (project[key] !== undefined || packages.some((p) => p.input[key]))
      composed[key] = collections[key];
  adoptCopy(definition, composed);
  compositions.set(
    composed,
    Object.freeze({
      prefixes,
      /** The name in its package of a full name. Any other one is itself. */
      localName(name) {
        const dot = typeof name === 'string' ? name.indexOf('.') : -1;
        return dot !== -1 && prefixes.has(name.slice(0, dot))
          ? name.slice(dot + 1)
          : name;
      },
      identities: Object.freeze(
        packages.map(({ identity }) => Object.freeze(identity)),
      ),
      needs: packages.map(({ prefix, needs }) => ({ prefix, needs })),
      /** The place of the files of a resource, or null for the project. */
      placeOf: (id) => owned.get(id) ?? null,
    }),
  );
  return composed;
}

// ----------------------------------------------------------- diagnostics ---

/** The name behind the ordinal of a private entity, or null. */
function privateName(definition, { code }, { kind, ordinal }) {
  // Metadata counts the entities that it describes.
  if (code === Codes.INVALID_METADATA)
    return resolvePrivateEntity(definition, {
      kind,
      ordinal,
      visibility: 'private',
    })?.[kind];
  if (!Object.hasOwn(COLLECTION, kind) || kind === 'marker') return null;
  const names =
    kind === 'token'
      ? [...tokensOf(definition.tokens)].map(([id]) => id)
      : Object.keys(definition[COLLECTION[kind]] ?? {});
  const privacy = privacyOf(definition);
  // The order of `definitionReferences`.
  return names
    .filter((name) => privacy[kind](name))
    .map((name) => [addressKey({ [kind]: name }), name])
    .sort(([left], [right]) => (left < right ? -1 : 1))[ordinal]?.[1];
}

// The names that a diagnostic of the definition is about, the first one first.
function subjectsOf(definition, item) {
  const { entity, resource } = item.context;
  const subjects = ['token', 'theme', 'recipe'].flatMap((kind) =>
    typeof entity?.[kind] === 'string' ? [[kind, entity[kind]]] : [],
  );
  if (entity?.visibility === 'private')
    subjects.push([entity.kind, privateName(definition, item, entity)]);
  if (typeof resource === 'string') subjects.push(['resource', resource]);
  if (typeof resource?.index === 'number')
    subjects.push([
      'resource',
      Object.keys(definition.resources ?? {})[resource.index],
    ]);
  return subjects.filter(([, name]) => name != null);
}

/**
 * The diagnostics of a composed definition, each with the package that it is
 * about. Its own names stay as they are; a private one is not named.
 */
export function locateInPackages(definition, diagnostics) {
  const facts = packagesOf(definition);
  if (facts === null) return diagnostics;
  return diagnostics.map((item) => {
    if (item?.context == null || item.context.package !== undefined)
      return item;
    const prefix = subjectsOf(definition, item)
      .map(([kind, name]) => prefixOf(facts.prefixes, kind, name))
      .find((found) => found !== null);
    const identity = facts.identities.find((entry) => entry.prefix === prefix);
    if (identity === undefined) return item;
    const { name, version } = identity;
    return {
      ...item,
      message: `${item.message} It is in the package ${JSON.stringify(name)} ${version}, under the prefix ${JSON.stringify(prefix)}: the project cannot edit it.`,
      context: { ...item.context, package: { prefix, name, version } },
    };
  });
}
