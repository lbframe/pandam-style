/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - what a refusal names (#497).
 *
 * `refused` is the name or the short value that was refused, and `path` its
 * place in a declaration. A diagnostic carries both in its context, and its
 * message repeats them. What a private declaration holds is never named: its
 * keys become `{ index }`, and a private reference says only that it is one.
 */

import { isResourceReference } from '../policy/composite-forms';
import { isTokenLeaf } from '../tokens/leaf';
import { tokenPathOf } from '../tokens/ref';

// ---------------------------------------------------------------- privacy ---
//
// What is private is read from the raw definition, before anything of it is
// described: a malformed declaration never reaches the registry, and it can be
// private all the same. A declaration that does not say so clearly is private.

const isObject = (value) => value !== null && typeof value === 'object';

/** Whether two words differ by `limit` typing errors at most. */
function isNear(text, word, limit) {
  const a = String(text).trim().toLowerCase();
  if (Math.abs(a.length - word.length) > limit) return false;
  let row = Array.from({ length: word.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= word.length; j++)
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === word[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[word.length] <= limit;
}
const saysPrivate = (value) =>
  typeof value === 'string' && isNear(value, 'private', 2);
const isVisibilityKey = (key) => isNear(key, 'visibility', 3);
const holdsLeaf = (value) =>
  isObject(value) &&
  (isTokenLeaf(value) || Object.values(value).some(holdsLeaf));

/** Whether the own keys of a declaration say, or may say, that it is private. */
function marksPrivate(value) {
  return (
    isObject(value) &&
    Object.entries(value).some(([key, own]) => {
      // A group can hold a token or a group of any name.
      if (own === undefined) return false;
      if (holdsLeaf(own)) return isVisibilityKey(key) && saysPrivate(own.value);
      if (isVisibilityKey(key)) return own !== 'public';
      return (
        saysPrivate(own) ||
        (saysPrivate(key) && !isObject(own) && own !== false)
      );
    })
  );
}

/** Whether something inside a declaration says so, at any depth. */
const holdsMark = (value, isMark) =>
  isObject(value) &&
  (isMark(value) || Object.values(value).some((own) => holdsMark(own, isMark)));

// A style can set the CSS property `visibility`: only the word counts there.
const holdsPrivateWord = (value) =>
  Object.entries(value).some(
    ([key, own]) =>
      saysPrivate(own) && (Array.isArray(value) || isVisibilityKey(key)),
  );

/** The same for a whole declaration, with a mark at a wrong depth. */
function isPrivateDeclaration(value, isMark = holdsPrivateWord) {
  return (
    saysPrivate(value) ||
    marksPrivate(value) ||
    (Array.isArray(value) && value.some((own) => isPrivateDeclaration(own))) ||
    (value?.visibility !== 'public' && holdsMark(value, isMark))
  );
}

function privateTokens(trees) {
  const roots = new Set();
  const visit = (node, id) => {
    if (marksPrivate(node)) roots.add(id);
    else if (Object.hasOwn(node, 'value') || Object.hasOwn(node, 'ref')) {
      if (isPrivateDeclaration(node, marksPrivate)) roots.add(id);
      // A malformed declaration is read as a group: its keys are tokens.
      else if (!isTokenLeaf(node)) visitAll(node, id);
    } else visitAll(node, id);
  };
  const visitAll = (node, id) => {
    for (const [key, child] of Object.entries(node))
      if (isObject(child)) visit(child, id === '' ? key : `${id}.${key}`);
  };
  for (const tree of trees) if (isObject(tree)) visitAll(tree, '');
  return roots;
}

/**
 * Which declarations of a raw definition are private, by address. A token is
 * private with its group, and with each of its declarations: in the base or in
 * a theme, whatever they hold. Nothing is read before the first refusal.
 */
export function privacyOf(definition) {
  let roots = null;
  const own = (collection, name) =>
    isObject(definition[collection]) &&
    Object.hasOwn(definition[collection], name)
      ? definition[collection][name]
      : undefined;
  return {
    token(id) {
      roots ??= privateTokens([
        definition.tokens,
        ...Object.values(definition.themes ?? {}).map((theme) => theme?.tokens),
      ]);
      if (roots.size === 0) return false;
      for (
        let end = id.indexOf('.');
        end !== -1;
        end = id.indexOf('.', end + 1)
      )
        if (roots.has(id.slice(0, end))) return true;
      return roots.has(id);
    },
    theme(name) {
      const theme = own('themes', name);
      return (
        marksPrivate(theme) ||
        (!isObject(theme?.tokens) && isPrivateDeclaration(theme))
      );
    },
    resource: (name) => isPrivateDeclaration(own('resources', name)),
    recipe: (name) => isPrivateDeclaration(own('recipes', name)),
  };
}

/** The same for one recipe, without its definition. */
export const privacyOfRecipe = (id, config) =>
  privacyOf({ recipes: { [id]: config } });

const privacies = new WeakMap();
export const keepPrivacy = (registry, privacy) =>
  privacies.set(registry, privacy);

/** Whether a name of a built registry is private: `isPrivate(kind, name)`. */
export const privacyIn = (registry) => (kind, name) => {
  const privacy = privacies.get(registry);
  if (privacy?.[kind](name)) return true;
  const declared =
    kind === 'token' ? registry.tokens : registry.resourceGraph?.nodes;
  return (
    kind !== 'recipe' &&
    declared != null &&
    Object.hasOwn(declared, name) &&
    declared[name].visibility === 'private'
  );
};

// ------------------------------------------------------------------ names ---

const TEXT_LIMIT = 120;
const IDENTIFIER = /^[\w$.-]+$/;

export const cut = (text) =>
  text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}...` : text;

/** A named token, resource, condition or theme. `isPrivate` hides its name. */
export function refusedName(kind, name, isPrivate = false) {
  return isPrivate
    ? { kind, visibility: 'private' }
    : { [kind]: cut(String(name)) };
}

/** A refused value. `isPrivate(kind, name)` tells which references to hide. */
export function refusedValue(value, isPrivate = () => false) {
  const token = tokenPathOf(value, 'author');
  if (token != null)
    return refusedName('token', token, isPrivate('token', token));
  if (
    isResourceReference(value) &&
    value.length === 2 &&
    typeof value[1] === 'string'
  )
    return refusedName('resource', value[1], isPrivate('resource', value[1]));
  if (Array.isArray(value)) return { value: 'a list' };
  if (value !== null && typeof value === 'object')
    return { value: 'an object' };
  return {
    value: cut(
      typeof value === 'string' ? JSON.stringify(value) : String(value),
    ),
  };
}

/** The steps of a path into `root`, each authored key by its position. */
export function hiddenPath(root, path, named = 0) {
  let node = root;
  return path.map((step, depth) => {
    const parent = node;
    // A step that is hidden already is a position.
    node = isObject(step)
      ? Object.values(parent ?? {})[step.index]
      : parent?.[step];
    if (depth < named || typeof step !== 'string' || Array.isArray(parent))
      return step;
    const index =
      parent !== null && typeof parent === 'object'
        ? Object.keys(parent).indexOf(step)
        : -1;
    return { index: index === -1 ? null : index };
  });
}

/** The same path with its names, each of a bounded length. */
export const shownPath = (path) =>
  path.map((step) => (typeof step === 'string' ? cut(step) : step));

function renderPath(path) {
  return path
    .map((step, index) =>
      typeof step === 'number' || /^\d+$/.test(step)
        ? `[${step}]`
        : typeof step === 'object'
          ? `[${step.index ?? '?'}]`
          : IDENTIFIER.test(step)
            ? `${index === 0 ? '' : '.'}${step}`
            : `[${JSON.stringify(step)}]`,
    )
    .join('');
}

function renderName(name) {
  if (name.visibility === 'private') return `a private ${name.kind}`;
  const [[kind, text]] = Object.entries(name);
  return kind === 'value' ? text : `${kind} ${JSON.stringify(cut(text))}`;
}

/** `message`, then what was refused and where, as far as they are known. */
export function namedMessage(message, { refused, path = [], owner } = {}) {
  const place = [
    path.length === 0 ? null : renderPath(path),
    owner == null ? null : renderName(owner),
  ].filter((part) => part != null);
  const facts = [
    refused == null ? null : renderName(refused),
    place.length === 0 ? null : `at ${place.join(' of ')}`,
  ].filter((part) => part != null);
  return facts.length === 0
    ? message
    : `${message} ${refused == null ? 'Found' : 'Refused:'} ${facts.join(', ')}.`;
}
