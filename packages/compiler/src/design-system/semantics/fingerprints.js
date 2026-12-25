/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { count } from '../../observability/metrics';
import { collectMetaInputs } from './snapshot';

const TOKEN_REF = Symbol.for('pandamstyle.tokenRef');
const UNKNOWN = Symbol('unknown definition encoding');
const INDEX = /^(0|[1-9][0-9]*)$/;

/** Encode the ordered, typed graph without invoking any author property. */
function encode(definition, omitMeta = null) {
  const seen = new Map();
  const parts = [];
  let shared = false;
  let hasMeta = false;
  const string = (tag, value) =>
    parts.push(tag, String(value.length), ':', value);
  const data = (object, key) => {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value'))
      throw UNKNOWN;
    return descriptor.value;
  };
  const visit = (value) => {
    if (value === null) {
      parts.push('N');
      return;
    }
    switch (typeof value) {
      case 'undefined':
        parts.push('U');
        return;
      case 'boolean':
        parts.push(value ? 'T' : 'F');
        return;
      case 'string':
        string('S', value);
        return;
      case 'number':
        string('D', Object.is(value, -0) ? '-0' : String(value));
        return;
      case 'object':
        break;
      default:
        throw UNKNOWN;
    }
    if (types.isProxy(value)) throw UNKNOWN;
    const prior = seen.get(value);
    if (prior !== undefined) {
      shared = true;
      string('R', String(prior));
      return;
    }
    seen.set(value, seen.size);
    const prototype = Object.getPrototypeOf(value);
    const keys = Reflect.ownKeys(value);
    if (Array.isArray(value)) {
      if (prototype !== Array.prototype) throw UNKNOWN;
      // Length plus explicit index tags encodes sparse arrays without
      // visiting the holes. Own length is the only non-enumerable exception.
      const length = Object.getOwnPropertyDescriptor(value, 'length').value;
      string('A', String(length));
      for (const key of keys) {
        if (key === 'length') continue;
        if (
          typeof key !== 'string' ||
          !INDEX.test(key) ||
          Number(key) >= length
        )
          throw UNKNOWN;
        string('I', key);
        visit(data(value, key));
      }
    } else {
      if (prototype !== Object.prototype && prototype !== null) throw UNKNOWN;
      parts.push(prototype === null ? 'Z' : 'O');
      if (keys.length === 1 && keys[0] === TOKEN_REF) {
        const path = data(value, TOKEN_REF);
        if (typeof path !== 'string') throw UNKNOWN;
        string('K', path);
      } else {
        for (const key of keys) {
          if (typeof key !== 'string') throw UNKNOWN;
          if (key === 'meta') {
            if (omitMeta?.has(value)) continue;
            hasMeta = true;
          }
          string('P', key);
          visit(data(value, key));
        }
      }
    }
    parts.push('E');
  };
  try {
    visit(definition);
    const digest = createHash('sha256')
      .update(parts.join(''), 'utf16le')
      .digest('hex');
    return { digest, shared, hasMeta };
  } catch (error) {
    if (error === UNKNOWN || error instanceof RangeError) return null;
    throw error;
  }
}

/** Hash the complete typed data without deriving compilation fingerprints. */
export function digestTypedData(value) {
  return encode(value)?.digest ?? null;
}

export function definitionFingerprints(definition) {
  const encoded = encode(definition);
  if (encoded == null) {
    count('definition_version_unknown');
    return { version: null, compilation: null };
  }
  const version = encoded.digest;
  if (encoded.shared) {
    count('compilation_fingerprint_shared');
    return { version, compilation: null };
  }
  if (!encoded.hasMeta) return { version, compilation: version };
  const metadataParents = new WeakSet();
  const inputs = collectMetaInputs(definition, (parent) =>
    metadataParents.add(parent),
  );
  if (inputs.unreadable) {
    count('compilation_fingerprint_unreadable');
    return { version, compilation: null };
  }
  const compilation =
    inputs.entities.length === 0
      ? version
      : (encode(definition, metadataParents)?.digest ?? null);
  return { version, compilation, inputs };
}
