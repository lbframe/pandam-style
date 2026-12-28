/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Codes, diagnostic, PmsError } from '../protocol/diagnostics.js';

const BOOLEAN = [true, false];

/** The accepted values of each option, or their form and a test for it. */
const ENGINE_OPTIONS = Object.freeze({
  classNamePrefix: {
    form: 'a letter or `_`, then letters, digits, `_` or `-`',
    test: (value) =>
      typeof value === 'string' && /^[A-Za-z_][\w-]*$/.test(value),
  },
  enableFontSizePxToRem: BOOLEAN,
  enableLegacyValueFlipping: BOOLEAN,
  enableLogicalStylesPolyfill: BOOLEAN,
  enableMediaQueryOrder: BOOLEAN,
  maxRelayDepth: {
    form: 'an integer, 0 or more',
    test: (value) => Number.isSafeInteger(value) && value >= 0,
  },
  propertyValidationMode: ['throw', 'silent'],
  styleResolution: [
    'application-order',
    'property-specificity',
    'legacy-expand-shorthands',
  ],
});

/** Options of an earlier version. They have no replacement. */
const REMOVED_OPTIONS = Object.freeze([
  'debug',
  'enableLTRRTLComments',
  'enableMinifiedKeys',
  'legacyDisableLayers',
  'useLegacyClassnamesSort',
]);

function refusal(option, reason, admitted, acceptedForm = null) {
  return diagnostic({
    code: Codes.UNSUPPORTED_FEATURE,
    phase: 'configuration',
    rule: 'project.engine-options',
    message:
      option == null
        ? '`engineOptions` must be an object.'
        : `Engine option ${option} is refused: ${reason}.` +
          (acceptedForm == null ? '' : ` It accepts ${acceptedForm}.`),
    context: {
      reason,
      field: 'engineOptions',
      option,
      admitted,
      ...(acceptedForm == null ? {} : { acceptedForm }),
    },
  });
}

/** Throws one diagnostic for each option that the engine does not accept. */
export function checkEngineOptions(options) {
  if (options == null || typeof options !== 'object' || Array.isArray(options))
    throw new PmsError([refusal(null, 'not-an-object', null)]);
  const refused = [];
  for (const key of Reflect.ownKeys(options)) {
    const name = String(key);
    const value = options[key];
    if (typeof key === 'symbol' || !Object.hasOwn(ENGINE_OPTIONS, key)) {
      refused.push(
        refusal(
          name,
          REMOVED_OPTIONS.includes(name) ? 'removed' : 'unknown',
          Object.keys(ENGINE_OPTIONS),
        ),
      );
      continue;
    }
    const admitted = ENGINE_OPTIONS[key];
    if (value === undefined) continue;
    if (Array.isArray(admitted)) {
      if (!admitted.includes(value))
        refused.push(refusal(name, 'invalid-value', [...admitted]));
    } else if (!admitted.test(value))
      refused.push(refusal(name, 'invalid-value', null, admitted.form));
  }
  if (refused.length > 0) throw new PmsError(refused);
  return options;
}

/** The refused option of a session configuration, if it has a known name. */
export function refusedEngineOption(error) {
  if (!(error instanceof PmsError)) return null;
  const option = error.diagnostics.find(
    ({ rule }) => rule === 'project.engine-options',
  )?.context.option;
  return Object.hasOwn(ENGINE_OPTIONS, option) ||
    REMOVED_OPTIONS.includes(option)
    ? option
    : null;
}
