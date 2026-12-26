/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { CHECK_KINDS } from '../evidence.js';

const FIELDS = ['id', 'kind', 'command', 'inputs', 'timeoutMs', 'env'];
const MAX_CHECKS = 64;
const MAX_ARGUMENTS = 64;
const MAX_ARGUMENT_LENGTH = 4096;
const MAX_INPUTS = 64;
const MAX_VARIABLES = 32;
export const DEFAULT_CHECK_TIMEOUT_MS = 30_000;
export const MAX_CHECK_TIMEOUT_MS = 120_000;

export const validCheckId = (id) =>
  typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id);

const texts = (value, max, valid) =>
  Array.isArray(value) &&
  value.length <= max &&
  [...value].every((text) => typeof text === 'string' && valid(text));

const isArgument = (text) =>
  text.length <= MAX_ARGUMENT_LENGTH && !text.includes('\0');

const isInput = (text) =>
  text !== '' &&
  isArgument(text) &&
  !path.isAbsolute(text) &&
  !text.includes('\\') &&
  !text.split('/').includes('..');

const isVariable = (text) =>
  /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(text) &&
  !text.startsWith('PANDAMSTYLE_CHECK_');

function refuse(index, detail) {
  // The position and the rule only: a command can hold a private value.
  throw new TypeError(`Application check ${index} ${detail}.`);
}

function declare(check, index, seen) {
  if (check == null || typeof check !== 'object' || Array.isArray(check))
    refuse(index, 'is not an object');
  if (Reflect.ownKeys(check).some((key) => !FIELDS.includes(key)))
    refuse(index, `has a field other than ${FIELDS.join(', ')}`);
  const {
    id,
    kind,
    command,
    inputs,
    timeoutMs = DEFAULT_CHECK_TIMEOUT_MS,
    env = [],
  } = check;
  if (!validCheckId(id) || seen.has(id))
    refuse(index, 'needs a unique id of letters, digits, dots, _ and -');
  if (!CHECK_KINDS.includes(kind))
    refuse(index, `needs one kind of ${CHECK_KINDS.join(', ')}`);
  if (
    !texts(command, MAX_ARGUMENTS, isArgument) ||
    command.length === 0 ||
    command[0] === ''
  )
    refuse(index, 'needs a command as an array of a program and its arguments');
  if (!texts(inputs, MAX_INPUTS, isInput))
    refuse(index, 'needs inputs as an array of paths inside the project');
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_CHECK_TIMEOUT_MS
  )
    refuse(index, `needs a timeoutMs from 1 to ${MAX_CHECK_TIMEOUT_MS}`);
  if (!texts(env, MAX_VARIABLES, isVariable))
    refuse(index, 'needs env as an array of variable names');
  seen.add(id);
  return Object.freeze({
    id,
    kind,
    command: Object.freeze([...command]),
    inputs: Object.freeze([...new Set(inputs)]),
    timeoutMs,
    env: Object.freeze([...new Set(env)].sort()),
  });
}

/** Reads the checks that a project declares, or throws a `TypeError`. */
export function declareApplicationChecks(checks = []) {
  if (!Array.isArray(checks) || checks.length > MAX_CHECKS)
    throw new TypeError(
      `Application checks are an array of at most ${MAX_CHECKS}.`,
    );
  const seen = new Set();
  return Object.freeze(
    [...checks].map((check, index) => declare(check, index, seen)),
  );
}
