/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  Codes,
  diagnostic,
  compositeModeMessage,
} from '../../protocol/diagnostics';
import { PROPERTY_SPECIFICITY_ONLY } from '../policy/layout-domains';
import { conditionHint } from '../policy/condition-names';
import { resourceHint } from '../policy/composite-forms';
import { propertyNote } from '../policy/domains';
import { addressKey, canonicalAddress } from '../semantics/schema';
import { namedMessage, refusedName } from './refusals';
import { resourceMessage } from './resources';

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
    if (visibilityOf(declarations[name], name) !== 'private') {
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
            visibilityOf(declarations[key], key) === 'private',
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

/** The declaration that a record is about, for its message. */
function ownerOf(entity) {
  if (entity == null) return null;
  if (entity.visibility === 'private')
    return refusedName(entity.kind, null, true);
  return entity;
}

/**
 * Producers supply fixed messages and field names, verified references and
 * indexes. `refused` and `path` name what a public declaration wrote, in the
 * bounded form of `refusals.js`; what a private one holds stays out of the
 * error itself: bootstrap, the SDK and formatted output all carry this record.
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
  reason,
  offset,
  property,
  styleResolution,
  shorthand,
  componentPath,
  conditionPath,
  replacement,
  refused,
  path,
}) {
  return {
    ...diagnostic({
      code,
      phase: 'registry',
      source: 'design-system',
      rule,
      message: namedMessage(message, {
        refused,
        path,
        owner: ownerOf(entity),
      }),
      context: {
        entity,
        field,
        ...(refused === undefined ? {} : { refused }),
        ...(path === undefined ? {} : { path }),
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
        ...(reason === undefined ? {} : { reason }),
        ...(offset === undefined ? {} : { offset }),
        ...(property === undefined ? {} : { property }),
        ...(styleResolution === undefined ? {} : { styleResolution }),
        ...(shorthand === undefined ? {} : { shorthand }),
        ...(componentPath === undefined ? {} : { componentPath }),
        ...(conditionPath === undefined ? {} : { conditionPath }),
        ...(replacement === undefined ? {} : { replacement }),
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

// CE-02.2 S1: an author text that fails the safety predicate never reaches
// the emitted CSS (policy/value-safety.js).
export function valueSafetyDiagnostic(code, unsafe, message, site) {
  return definitionDiagnostic({
    code,
    message,
    rule: `value-safety.${unsafe.reason}`,
    reason: unsafe.reason,
    offset: unsafe.offset,
    ...site,
  });
}

// Keep these templates independent of authored CSS, names and domain members.
// The rule tells the author which constraint to check without proposing a
// substitution whose validity has not been tested at the declaration.
const RECIPE_STYLE_MESSAGES = {
  [Codes.UNKNOWN_CONDITION]: {
    'conditions.named-only':
      'A recipe style uses an undeclared condition. Check the named conditions in the design system.',
    'conditions.raw-key':
      'A recipe style uses a raw condition key. Use a declared condition or request one.',
    'conditions.intersection':
      'A recipe style uses an invalid condition intersection.',
  },
  [Codes.UNKNOWN_TOKEN]: {
    'registry.tokens':
      'A recipe style references an undeclared token. Check its reference against the token declarations.',
  },
  [Codes.INVALID_TOKEN_CATEGORY]: {
    'category-strict':
      'A recipe style references a token from a category the property does not admit. Check the token categories admitted by the property.',
  },
  [Codes.FORBIDDEN_VALUE]: {
    'category-strict':
      'A recipe style requires a declared token from a category admitted by the property.',
    'structural-domain':
      'A recipe style requires a structural keyword or number admitted by the property.',
    'property-domain':
      'A recipe style requires a literal or declared token admitted by the property.',
  },
  [Codes.UNSUPPORTED_PROPERTY_FORM]: {
    'supported-properties.composite-forms':
      'A recipe style uses a refused composite form. Check which longhand properties the profile admits.',
  },
  [Codes.UNSUPPORTED_PROPERTY]: {
    'supported-properties.not-admitted':
      'A recipe style uses a property outside the supported profile. Check the admitted properties.',
    'supported-properties.alias':
      'A recipe style uses a property alias. Check whether the canonical property and its domain are admitted.',
    'supported-properties.deprecated':
      'A recipe style uses a deprecated or experimental property. Check the admitted properties.',
    'supported-properties.platform-extension':
      'A recipe style uses a platform extension without an admitted domain. Check the property policy.',
    'supported-properties.unrecognized':
      'A recipe style uses an unrecognized property. Check the property spelling and the supported profile.',
    'supported-properties.custom-property':
      'A recipe style declares a custom property. Only the compiler can declare custom properties.',
    'supported-properties.vendor-extension':
      'A recipe style uses an unsupported vendor property.',
  },
};

// Codes whose refusal can name the supported way of a property (#520).
const NOTED_CODES = new Set([
  Codes.UNSUPPORTED_PROPERTY,
  Codes.FORBIDDEN_VALUE,
]);

export function recipeStyleDiagnostic(code, policyRule, site, facts) {
  const unsafeCondition =
    code === Codes.UNKNOWN_CONDITION && policyRule.startsWith('value-safety.');
  const message = unsafeCondition
    ? 'A recipe condition cannot be serialized as safe CSS.'
    : policyRule === 'supported-properties.composite-mode'
      ? compositeModeMessage(
          facts.styleResolution,
          PROPERTY_SPECIFICITY_ONLY.has(facts.property) ? facts.property : null,
        )
      : (resourceMessage(code) ?? RECIPE_STYLE_MESSAGES[code]?.[policyRule]);
  if (message === undefined)
    throw new Error('Unregistered recipe style diagnostic.');
  return definitionDiagnostic({
    code,
    rule: `definition.recipes.css.${policyRule}`,
    message:
      policyRule === 'conditions.raw-key' && facts?.replacement != null
        ? `${message} Use ${facts.replacement} here.`
        : policyRule === 'conditions.intersection'
          ? (message + ' ' + conditionHint(facts?.reason)).trim()
          : policyRule === 'supported-properties.not-admitted' &&
              resourceHint(site.property) != null
            ? `${message} ${resourceHint(site.property)}`
            : NOTED_CODES.has(code) && site.property != null
              ? `${message}${propertyNote(site.property)}`
              : message,
    ...site,
    ...facts,
    ...(code === Codes.UNKNOWN_TOKEN ? { token: null } : {}),
  });
}
