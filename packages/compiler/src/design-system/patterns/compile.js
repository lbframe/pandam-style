/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  Codes,
  diagnostic,
  PmsError,
  compositeModeMessage,
} from '../../protocol/diagnostics';
import { tokenPathOf } from '../tokens/ref';

const ALIGN = {
  start: 'flex-start',
  end: 'flex-end',
  center: 'center',
  stretch: 'stretch',
  baseline: 'baseline',
};
const JUSTIFY = {
  start: 'flex-start',
  end: 'flex-end',
  center: 'center',
  between: 'space-between',
  around: 'space-around',
};

// Each parameter controls one semantic dimension. There is no CSS escape hatch.
const SCHEMAS = {
  stack: { gap: 'spacing', align: ALIGN, justify: JUSTIFY },
  inline: { gap: 'spacing', align: ALIGN, justify: JUSTIFY },
  center: { inline: 'boolean' },
  grid: { columns: 'columns', gap: 'spacing', align: ALIGN },
  box: {
    padding: 'spacing',
    paddingInline: 'spacing',
    paddingBlock: 'spacing',
  },
};

export const PATTERN_IDS = Object.freeze(Object.keys(SCHEMAS));
export const PATTERN_CATALOG = Object.freeze(
  Object.fromEntries(
    PATTERN_IDS.map((patternId) => [
      patternId,
      Object.freeze({
        patternId,
        parameters: Object.freeze(
          Object.fromEntries(
            Object.entries(SCHEMAS[patternId]).map(([parameter, domain]) => [
              parameter,
              Object.freeze({
                responsive: domain !== 'boolean',
                ...(domain === 'spacing'
                  ? { category: 'spacing', token: true }
                  : {
                      values: Object.freeze(
                        domain === 'boolean'
                          ? [false, true]
                          : domain === 'columns'
                            ? [1, 2, 3, 4, 5, 6]
                            : Object.keys(domain),
                      ),
                    }),
              }),
            ]),
          ),
        ),
      }),
    ]),
  ),
);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function patternDiagnostic({
  problem,
  message,
  patternId,
  parameter = null,
  condition = null,
  source,
  phase = 'patterns',
}) {
  const pattern =
    typeof patternId === 'string' && Object.hasOwn(PATTERN_CATALOG, patternId)
      ? PATTERN_CATALOG[patternId]
      : null;
  const domain =
    pattern != null && Object.hasOwn(pattern.parameters, parameter)
      ? pattern.parameters[parameter]
      : null;
  return diagnostic({
    code:
      problem === 'unknown-pattern'
        ? Codes.UNKNOWN_PATTERN
        : Codes.INVALID_PATTERN_PARAMETER,
    phase,
    message,
    source,
    rule: 'patterns.constrained-domain',
    context: {
      problem,
      patternId: pattern?.patternId ?? null,
      parameter: domain == null ? null : parameter,
      condition,
      ...(domain?.category == null ? {} : { category: domain.category }),
    },
  });
}

/**
 * The sole pattern IR: a validated name, bounded parameters and ordinary
 * declarations. The existing policy and atomic engine own token checks and CSS.
 * `registry` adds named-condition validation for consumer compilation.
 */
export function createPatternIR(patternId, parameters = {}, options = {}) {
  const { registry, source = 'design-system:patterns', locate } = options;
  const diagnostics = [];
  const schema = Object.hasOwn(SCHEMAS, patternId) ? SCHEMAS[patternId] : null;
  const fail = (problem, message, parameter = null, condition = null) => {
    diagnostics.push(
      patternDiagnostic({
        problem,
        message,
        patternId,
        parameter,
        condition:
          condition === 'base' ||
          condition === 'default' ||
          (registry != null && Object.hasOwn(registry.conditions, condition))
            ? condition
            : null,
        source: locate?.(parameter, condition, problem) ?? source,
      }),
    );
  };
  if (schema == null) {
    fail(
      'unknown-pattern',
      `Unknown pattern. Inspect the declared patterns: ${PATTERN_IDS.join(', ')}.`,
    );
  } else if (!isRecord(parameters)) {
    fail(
      'parameter-object',
      `patterns.${patternId}() expects one static parameter object.`,
    );
  }
  if (diagnostics.length) throw new PmsError(diagnostics);

  const scalar = (parameter, value, condition) => {
    const domain = schema[parameter];
    if (domain === 'spacing') {
      if (Array.isArray(value)) {
        const { styleResolution } = options;
        const message = compositeModeMessage(styleResolution);
        if (message != null) {
          diagnostics.push(
            diagnostic({
              code: Codes.UNSUPPORTED_PROPERTY_FORM,
              phase: 'patterns',
              rule: 'supported-properties.composite-mode',
              source: locate?.(parameter, condition) ?? source,
              message,
              context: {
                property: parameter,
                patternId,
                condition,
                styleResolution,
              },
            }),
          );
          return undefined;
        }
      }
      // Category, visibility and existence are checked by compileStyles.
      if (tokenPathOf(value, options.refKind ?? 'author') != null) return value;
      fail(
        'spacing-reference',
        `patterns.${patternId}.${parameter} requires a spacing token reference; use token('spacing.<name>').`,
        parameter,
        condition,
      );
    } else if (domain === 'columns') {
      if (Number.isInteger(value) && value >= 1 && value <= 6) {
        return `repeat(${value}, minmax(0, 1fr))`;
      }
      fail(
        'parameter-value',
        'patterns.grid.columns requires an integer from 1 through 6.',
        parameter,
        condition,
      );
    } else if (domain === 'boolean') {
      if (typeof value === 'boolean') return value;
      fail(
        'parameter-value',
        `patterns.${patternId}.${parameter} requires a static boolean; responsive maps are not supported.`,
        parameter,
        condition,
      );
    } else if (typeof value === 'string' && Object.hasOwn(domain, value)) {
      return domain[value];
    } else {
      fail(
        'parameter-value',
        `Invalid patterns.${patternId}.${parameter} value. Choose ${Object.keys(domain).join(', ')}.`,
        parameter,
        condition,
      );
    }
    return undefined;
  };
  const mapped = {};
  for (const parameter of Object.keys(parameters).sort()) {
    if (!Object.hasOwn(schema, parameter)) {
      fail(
        'unknown-parameter',
        `Unknown parameter on patterns.${patternId}. Allowed parameters: ${Object.keys(schema).join(', ')}.`,
        parameter,
      );
      continue;
    }
    const value = parameters[parameter];
    if (
      schema[parameter] !== 'boolean' &&
      isRecord(value) &&
      tokenPathOf(value, options.refKind ?? 'author') == null
    ) {
      const conditions = Object.keys(value).sort();
      if (conditions.length === 0) {
        fail(
          'empty-condition-map',
          `patterns.${patternId}.${parameter} requires a value or a non-empty named-condition map.`,
          parameter,
        );
      }
      if (conditions.includes('base') && conditions.includes('default')) {
        fail(
          'conflicting-base-entries',
          `patterns.${patternId}.${parameter} cannot specify both base and default. Choose one base value.`,
          parameter,
        );
      }
      mapped[parameter] = {};
      for (const condition of conditions) {
        if (
          registry != null &&
          condition !== 'base' &&
          condition !== 'default' &&
          !Object.hasOwn(registry.conditions, condition)
        ) {
          diagnostics.push(
            diagnostic({
              code: Codes.UNKNOWN_CONDITION,
              phase: 'patterns',
              message: `Unknown condition "${condition}" on patterns.${patternId}.${parameter}. Use a registered condition.`,
              source: locate?.(parameter, condition) ?? source,
              rule: 'patterns.constrained-domain',
              context: {
                patternId,
                parameter,
                condition,
                admitted: Object.keys(registry.conditions),
                ...(schema[parameter] === 'spacing'
                  ? { category: 'spacing' }
                  : {}),
              },
            }),
          );
          continue;
        }
        mapped[parameter][condition] = scalar(
          parameter,
          value[condition],
          condition,
        );
      }
    } else {
      mapped[parameter] = scalar(parameter, value, null);
    }
  }
  if (diagnostics.length) throw new PmsError(diagnostics);

  const withDefault = (value, fallback) => {
    if (value == null) return fallback;
    if (
      isRecord(value) &&
      !Object.hasOwn(value, 'base') &&
      !Object.hasOwn(value, 'default')
    ) {
      return { base: fallback, ...value };
    }
    return value;
  };
  let declarations;
  if (patternId === 'stack' || patternId === 'inline') {
    declarations = {
      display: 'flex',
      flexDirection: patternId === 'stack' ? 'column' : 'row',
      alignItems: withDefault(
        mapped.align,
        patternId === 'stack' ? 'stretch' : 'center',
      ),
      justifyContent: withDefault(mapped.justify, 'flex-start'),
      ...(mapped.gap == null ? {} : { gap: mapped.gap }),
    };
  } else if (patternId === 'grid') {
    declarations = {
      display: 'grid',
      gridTemplateColumns: withDefault(
        mapped.columns,
        'repeat(1, minmax(0, 1fr))',
      ),
      alignItems: withDefault(mapped.align, 'stretch'),
      ...(mapped.gap == null ? {} : { gap: mapped.gap }),
    };
  } else if (patternId === 'center') {
    declarations = {
      display: mapped.inline === true ? 'inline-flex' : 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    };
  } else {
    declarations = { boxSizing: 'border-box', ...mapped };
  }
  return { patternId, parameters, declarations };
}

/** Author-side recipe/base composition; CSS still passes through system policy. */
export function patternStyles(patternId, parameters = {}) {
  return createPatternIR(patternId, parameters).declarations;
}

let emissionsMemo = null;

/**
 * Every literal value and token category each pattern can emit, by property:
 * `{ [patternId]: { [property]: { values, tokens } } }`. Enumerated through
 * `createPatternIR` over the defaults and every finite parameter value, so it
 * cannot drift from the pattern lowering. A spacing parameter emits its own
 * property with a `spacing` token.
 */
export function patternEmissions() {
  if (emissionsMemo != null) return emissionsMemo;
  const out = {};
  for (const patternId of PATTERN_IDS) {
    const schema = SCHEMAS[patternId];
    const byProperty = {};
    const add = (property, kind, value) => {
      byProperty[property] ??= { values: [], tokens: [] };
      if (!byProperty[property][kind].includes(value)) {
        byProperty[property][kind].push(value);
      }
    };
    const record = (parameters) => {
      const { declarations } = createPatternIR(patternId, parameters);
      for (const [property, value] of Object.entries(declarations)) {
        if (typeof value === 'string' || typeof value === 'number') {
          add(property, 'values', value);
        }
      }
    };
    record({});
    for (const [parameter, domain] of Object.entries(schema)) {
      if (domain === 'spacing') add(parameter, 'tokens', 'spacing');
      else if (domain === 'boolean') {
        for (const value of [false, true]) record({ [parameter]: value });
      } else if (domain === 'columns') {
        for (const value of [1, 2, 3, 4, 5, 6]) record({ [parameter]: value });
      } else {
        for (const value of Object.keys(domain)) record({ [parameter]: value });
      }
    }
    out[patternId] = byProperty;
  }
  emissionsMemo = Object.freeze(out);
  return emissionsMemo;
}
