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
import { tokenPathOf } from '../tokens/ref';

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
    node = parent?.[step];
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
