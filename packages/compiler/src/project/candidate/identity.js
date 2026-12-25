/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { token } from '../../design-system/tokens/ref.js';
import { digestTypedData } from '../../design-system/semantics/fingerprints.js';

const TOKEN_REF = Symbol.for('pandamstyle.tokenRef');

export function hashCandidateBytes(bytes) {
  const data = types.isAnyArrayBuffer(bytes) ? Buffer.from(bytes) : bytes;
  return createHash('sha256').update(data).digest('hex');
}

export class CandidateInputError extends Error {
  constructor(reason, paths = []) {
    super(reason);
    this.reason = reason;
    this.paths = Object.freeze([...paths]);
  }
}

// Private transport codec. Keep order, sharing and holes, and distinguish an
// author token mark from every ordinary object. This is separate from the
// design-system version computed by the semantic snapshot.
export function encodeCandidateData(input, { definition = false } = {}) {
  const seen = new Map();
  const reject = () => {
    throw new CandidateInputError(
      definition ? 'definition-not-serializable' : 'config-not-serializable',
    );
  };
  function encode(value) {
    if (value === null) return null;
    switch (typeof value) {
      case 'boolean':
      case 'string':
        return value;
      case 'undefined':
        return Object.freeze(['undefined']);
      case 'number':
        return Object.freeze([
          'number',
          Object.is(value, -0) ? '-0' : String(value),
        ]);
      case 'object':
        break;
      default:
        return reject();
    }
    if (types.isProxy(value)) reject();
    if (seen.has(value)) return Object.freeze(['ref', seen.get(value)]);
    seen.set(value, seen.size);
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (
      array
        ? prototype !== Array.prototype
        : prototype !== null && prototype !== Object.prototype
    ) {
      reject();
    }
    const keys = Reflect.ownKeys(value);
    if (definition && !array && keys.length === 1 && keys[0] === TOKEN_REF) {
      const mark = Object.getOwnPropertyDescriptor(value, TOKEN_REF);
      if (typeof mark.value !== 'string' || mark.value === '') reject();
      return Object.freeze(['token', mark.value]);
    }
    const entries = [];
    for (const key of keys) {
      if (array && key === 'length') continue;
      if (
        typeof key !== 'string' ||
        (array &&
          (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length))
      ) {
        reject();
      }
      const slot = Object.getOwnPropertyDescriptor(value, key);
      if (!slot.enumerable || !Object.hasOwn(slot, 'value')) reject();
      entries.push(Object.freeze([key, encode(slot.value)]));
    }
    return Object.freeze([
      array ? 'array' : 'record',
      array ? value.length : prototype === null,
      Object.freeze(entries),
    ]);
  }
  return encode(input);
}

// Only called with the codec's output, including after structured clone across
// a worker boundary. The reconstructed token is an author reference.
export function decodeCandidateData(encoded) {
  const seen = [];
  function decode(value) {
    if (!Array.isArray(value)) return value;
    const [tag, data, entries] = value;
    switch (tag) {
      case 'undefined':
        return undefined;
      case 'number':
        return Number(data);
      case 'ref':
        return seen[data];
      case 'token': {
        const mark = token(data);
        seen.push(mark);
        return mark;
      }
      case 'array':
      case 'record': {
        const result =
          tag === 'array'
            ? new Array(data)
            : Object.create(data ? null : Object.prototype);
        seen.push(result);
        for (const [key, item] of entries) {
          Object.defineProperty(result, key, {
            value: decode(item),
            enumerable: true,
            configurable: true,
            writable: true,
          });
        }
        return result;
      }
      default:
        throw new TypeError('Unknown candidate data tag.');
    }
  }
  return decode(encoded);
}

export function digestCandidateData(value) {
  const digest = digestTypedData(value);
  if (digest === null)
    throw new CandidateInputError('candidate-data-not-serializable');
  return digest;
}

export function sortedRecord(entries) {
  return Object.freeze(
    Object.fromEntries(
      [...entries].sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0,
      ),
    ),
  );
}
