/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { diagnostic } from '../../protocol/diagnostics';
import { addressKey, canonicalAddress } from '../semantics/schema';

const CYCLE_LIMIT = 16;
const ADDRESS_PART_LIMIT = 256;

/** Reuse the canonical address order, including declarations without metadata. */
export function definitionReferences(
  kind,
  declarations,
  visibilityOf,
  ambiguous,
) {
  let privateRanks;
  return (name) => {
    if (ambiguous?.has(name) || !Object.hasOwn(declarations, name)) return null;
    const address = { [kind]: name };
    if (visibilityOf(declarations[name]) !== 'private') {
      if (name.length === 0 || name.length > ADDRESS_PART_LIMIT) return null;
      // The address selector bounds JSON string bytes, excluding its quotes.
      const bytes = Buffer.byteLength(JSON.stringify(name), 'utf8') - 2;
      return bytes <= ADDRESS_PART_LIMIT ? canonicalAddress(address) : null;
    }
    if (privateRanks == null) {
      const privateKeys = Object.keys(declarations)
        .filter(
          (key) =>
            !ambiguous?.has(key) &&
            visibilityOf(declarations[key]) === 'private',
        )
        .map((key) => addressKey({ [kind]: key }))
        .sort();
      privateRanks = new Map(privateKeys.map((key, index) => [key, index]));
    }
    return {
      kind,
      visibility: 'private',
      ordinal: privateRanks.get(addressKey(address)),
    };
  };
}

/**
 * Producers supply fixed messages and field names, verified references and
 * indexes. Keep author values and untrusted paths out of the error itself:
 * bootstrap, the SDK and formatted output all carry this same record.
 */
export function definitionDiagnostic({
  code,
  rule,
  message,
  field,
  entity = null,
  reference,
  token,
  cycle,
  compoundIndex,
  earlierCompoundIndex,
}) {
  return {
    ...diagnostic({
      code,
      phase: 'registry',
      source: 'design-system',
      rule,
      message,
      context: {
        entity,
        field,
        ...(reference === undefined ? {} : { reference }),
        ...(token === undefined ? {} : { token }),
        ...(cycle == null
          ? {}
          : {
              cycle: cycle.names.slice(0, CYCLE_LIMIT).map(cycle.referenceOf),
              cycleLength: cycle.names.length,
            }),
        ...(compoundIndex === undefined ? {} : { compoundIndex }),
        ...(earlierCompoundIndex === undefined ? {} : { earlierCompoundIndex }),
      },
    }),
    repair: {
      kind: 'edit-design-system-definition',
      applicable: false,
      target: { entity, field },
      expected: null,
      reason: 'requires-design-system-role',
    },
  };
}
