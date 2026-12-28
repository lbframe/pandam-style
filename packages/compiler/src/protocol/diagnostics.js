/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - structured diagnostics (ARC-16).
 * Stable PMS_* codes; every error points back to the author/consumer source.
 * No autofix in P0 (D-10): `autofix` stays null.
 *
 * A diagnostic carries two distinct locators:
 *  - `source`   : the responsible module (file path, or phase label);
 *  - `location` : the exact position inside the page (file, line, column).
 * `source` accepts a string (back-compat) or a location object.
 */

export const DIAG_SCHEMA_VERSION = 1;

// `replaced` names a property that the mode would replace by a physical one.
export function compositeModeMessage(styleResolution, replaced = null) {
  if (
    styleResolution !== 'application-order' &&
    styleResolution !== 'legacy-expand-shorthands'
  )
    return null;
  if (replaced != null)
    return `${replaced} is unavailable in ${styleResolution}, which replaces it by a physical property. Use that property, or set engineOptions.styleResolution to "property-specificity".`;
  return `Composite values are unavailable in ${styleResolution}. Use admitted longhands or a native value, or set engineOptions.styleResolution to "property-specificity".`;
}

function normalizeLocation(source) {
  if (source == null) return { source: null, location: null };
  if (typeof source === 'string') {
    return { source, location: null };
  }
  if (typeof source === 'object') {
    const { file = null, line = null, column = null, role = null } = source;
    if (file == null && line == null) {
      return { source: null, location: null };
    }
    return {
      source: role != null ? `${file} (${role})` : file,
      location: { file, line, column, role },
    };
  }
  return { source: null, location: null };
}

function renderLocation(diag) {
  if (diag.location == null) return '';
  const { file, line, column } = diag.location;
  if (file == null) return '';
  if (line == null) return ` (${file})`;
  if (column == null) return ` (${file}:${line})`;
  return ` (${file}:${line}:${column})`;
}

// An author can write a name or a value of any length, and a message repeats
// it. The context keeps the whole name: the compiler finds the site with it.
const TEXT_LIMIT = 1024;

export function clip(text) {
  return typeof text === 'string' && text.length > TEXT_LIMIT
    ? `${text.slice(0, TEXT_LIMIT)}...`
    : text;
}

/**
 * @typedef {{
 *   file?: string | null,
 *   line?: number | null,
 *   column?: number | null,
 *   role?: string | null,
 * }} SourceLocation
 */

/**
 * `rule` names what the author has to satisfy, so an agent can act on it.
 *
 * @param {{
 *   code: (typeof Codes)[keyof typeof Codes],
 *   severity?: string,
 *   phase: string,
 *   message: string,
 *   source?: SourceLocation | string | null,
 *   location?: SourceLocation | null,
 *   rule: string,
 *   context?: { [key: string]: unknown },
 *   anchorPath?: unknown,
 *   validatedValues?: unknown,
 *   valueKeys?: unknown,
 *   site?: unknown,
 * }} fields
 */
export function diagnostic({
  code,
  severity = 'error',
  phase,
  message,
  source = null,
  location = null,
  rule = null,
  context = {},
  anchorPath,
  validatedValues,
  valueKeys,
  site,
}) {
  // An explicit `location` wins over a `source` object.
  const normalizedSource = normalizeLocation(source);
  let normalizedLocation = normalizedSource.location;
  let normalizedLabel = normalizedSource.source;
  if (location != null) {
    const n = normalizeLocation(location);
    normalizedLocation = n.location ?? normalizedLocation;
    normalizedLabel = n.source ?? normalizedLabel;
  }
  return {
    schemaVersion: DIAG_SCHEMA_VERSION,
    code,
    severity,
    phase,
    message: clip(message),
    source: normalizedLabel,
    location: normalizedLocation,
    rule,
    context,
    ...(anchorPath == null ? {} : { anchorPath }),
    ...(validatedValues == null ? {} : { validatedValues }),
    // Internal: the evaluated key path, then the authored node that a repair
    // can edit. The agent projection drops both.
    ...(valueKeys == null ? {} : { valueKeys }),
    ...(site == null ? {} : { site }),
    autofix: null,
  };
}

export class PmsError extends Error {
  constructor(diagnostics) {
    super(
      diagnostics
        .map((d) => `${d.code}: ${d.message}${renderLocation(d)}`)
        .join('\n'),
    );
    this.name = 'PmsError';
    this.diagnostics = diagnostics;
  }
}

// Frozen, so that a type can name each code.
export const Codes = Object.freeze({
  UNKNOWN_PATTERN: 'PMS_UNKNOWN_PATTERN',
  INVALID_PATTERN_PARAMETER: 'PMS_INVALID_PATTERN_PARAMETER',
  UNKNOWN_TOKEN: 'PMS_UNKNOWN_TOKEN',
  TOKEN_CYCLE: 'PMS_TOKEN_CYCLE',
  INVALID_RESOURCE: 'PMS_INVALID_RESOURCE',
  MISSING_RESOURCE: 'PMS_MISSING_RESOURCE',
  RESOURCE_KIND: 'PMS_RESOURCE_KIND',
  RESOURCE_CYCLE: 'PMS_RESOURCE_CYCLE',
  PRIVATE_RESOURCE: 'PMS_PRIVATE_RESOURCE',
  DUPLICATE_TOKEN: 'PMS_DUPLICATE_TOKEN',
  INVALID_TOKEN_CATEGORY: 'PMS_INVALID_TOKEN_CATEGORY',
  TOKEN_NOT_PUBLIC: 'PMS_TOKEN_NOT_PUBLIC',
  UNKNOWN_THEME: 'PMS_UNKNOWN_THEME',
  INVALID_THEME: 'PMS_INVALID_THEME',
  THEME_CYCLE: 'PMS_THEME_CYCLE',
  THEME_TOKEN_CYCLE: 'PMS_THEME_TOKEN_CYCLE',
  FORBIDDEN_VALUE: 'PMS_FORBIDDEN_VALUE',
  UNSUPPORTED_PROPERTY: 'PMS_UNSUPPORTED_PROPERTY',
  UNSUPPORTED_PROPERTY_FORM: 'PMS_UNSUPPORTED_PROPERTY_FORM',
  UNKNOWN_CONDITION: 'PMS_UNKNOWN_CONDITION',
  // A warning: two widths of one value, in `px` and in `rem` or `em`.
  MIXED_WIDTH_UNITS: 'PMS_MIXED_WIDTH_UNITS',
  INVALID_VARIANT_KEY: 'PMS_INVALID_VARIANT_KEY',
  INVALID_VARIANT_VALUE: 'PMS_INVALID_VARIANT_VALUE',
  INVALID_RECIPE: 'PMS_INVALID_RECIPE',
  INVALID_RECIPE_SLOT: 'PMS_INVALID_RECIPE_SLOT',
  AMBIGUOUS_RECIPE_COMPOUND: 'PMS_AMBIGUOUS_RECIPE_COMPOUND',
  UNSUPPORTED_FEATURE: 'PMS_UNSUPPORTED_FEATURE',
  // Codes added by this batch (build boundaries and non-static values).
  NON_STATIC_VALUE: 'PMS_NON_STATIC_VALUE',
  FORBIDDEN_IMPORT: 'PMS_FORBIDDEN_IMPORT',
  FORBIDDEN_STYLE_CHANNEL: 'PMS_FORBIDDEN_STYLE_CHANNEL',
  UNVERIFIED_JSX_SPREAD: 'PMS_UNVERIFIED_JSX_SPREAD',
  ROLE_VIOLATION: 'PMS_ROLE_VIOLATION',
  COVERAGE_GAP: 'PMS_COVERAGE_GAP',
  // Codes added by the consolidation batch.
  //
  // A `props()` argument whose provenance is not demonstrated. Separate from
  // PMS_UNVERIFIED_JSX_SPREAD on purpose: the spread may be a recognized
  // props() result whose ARGUMENT is raw, and the two need different fixes.
  UNVERIFIED_PROPS_SOURCE: 'PMS_UNVERIFIED_PROPS_SOURCE',
  // A value that was proven and can then still be written to or escaped into
  // an unrecognized call, so its provenance is not durable.
  UNVERIFIED_PROVENANCE: 'PMS_UNVERIFIED_PROVENANCE',
  STALE_REVISION: 'PMS_STALE_REVISION',
  SUPERSEDED_REVISION: 'PMS_SUPERSEDED_REVISION',
  INVALID_REVISION: 'PMS_INVALID_REVISION',
  SESSION_CLOSED: 'PMS_SESSION_CLOSED',
  ABI_MISMATCH: 'PMS_ABI_MISMATCH',
  GENERATED_ARTIFACT_MISMATCH: 'PMS_GENERATED_ARTIFACT_MISMATCH',
  // CE-01.1 browser targets and capability outcomes (phase `targets`).
  INVALID_TARGET_CONFIG: 'PMS_INVALID_TARGET_CONFIG',
  INCOMPATIBLE_TARGET_ENGINE: 'PMS_INCOMPATIBLE_TARGET_ENGINE',
  TARGET_CAPABILITY_INCOMPATIBLE: 'PMS_TARGET_CAPABILITY_INCOMPATIBLE',
  TARGET_CAPABILITY_UNKNOWN: 'PMS_TARGET_CAPABILITY_UNKNOWN',
  TARGET_ENHANCEMENT_DEGRADED: 'PMS_TARGET_ENHANCEMENT_DEGRADED',
  TARGET_ENHANCEMENT_INEFFECTIVE: 'PMS_TARGET_ENHANCEMENT_INEFFECTIVE',
  INVALID_ENHANCEMENT_POLICY: 'PMS_INVALID_ENHANCEMENT_POLICY',
  // AG-01.1: a definition field that cannot identify a design system.
  INVALID_DEFINITION: 'PMS_INVALID_DEFINITION',
  // CE-02.1: a design-system `propertyDomains` entry the compiler refuses.
  INVALID_PROPERTY_DOMAIN: 'PMS_INVALID_PROPERTY_DOMAIN',
  // AG-03.1: design-system `meta` the compiler refuses (rules `metadata.*`).
  INVALID_METADATA: 'PMS_INVALID_METADATA',
  // AG-13.2: expected failures of the raw SDK. `context.reason` is closed.
  // A session configuration the compiler refuses.
  INVALID_CONFIG: 'PMS_INVALID_CONFIG',
  // An argument outside the form of its method. The agent boundary uses the
  // same code for a request that does not match its schema.
  INVALID_REQUEST: 'PMS_INVALID_REQUEST',
  // The output directory or its publication state cannot be used.
  INVALID_OUTPUT: 'PMS_INVALID_OUTPUT',
  // A development host did not take a change, or did not serve it. It is no
  // failure of a call: `session.status` reports it. The Next coordinator refuses with it.
  WATCHER_UNAVAILABLE: 'PMS_WATCHER_UNAVAILABLE',
  // AG-01.2: an audit document was not written, because its directory or file
  // is not the one the session pinned, or the write failed.
  UNSAFE_AUDIT_PATH: 'PMS_UNSAFE_AUDIT_PATH',
});

const refusal = (code, rule, message, context) =>
  new PmsError([
    diagnostic({ code, phase: 'lifecycle', rule, message, context }),
  ]);

/**
 * Expected refusals of the raw SDK (AG-13.2). They name the field, and its
 * index in a list, but never repeat the refused value: it can be a path.
 */
export const configRefusal = (field, reason, message, context = {}) =>
  refusal(Codes.INVALID_CONFIG, 'sdk.configuration', message, {
    reason,
    field,
    ...context,
  });

export const requestRefusal = (
  operation,
  field,
  reason,
  message,
  context = {},
) =>
  refusal(Codes.INVALID_REQUEST, 'sdk.request', message, {
    reason,
    operation,
    field,
    ...context,
  });

export const outputRefusal = (reason, message, context = {}) =>
  refusal(Codes.INVALID_OUTPUT, 'publication.output', message, {
    reason,
    ...context,
  });
