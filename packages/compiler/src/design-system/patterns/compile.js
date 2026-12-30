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
import { mintTokenRef, token, tokenPathOf } from '../tokens/ref';
import {
  isBaseCondition,
  MAX_CONDITIONS,
  rawConditionKey,
} from '../policy/condition-names';
import {
  OPTIONAL_PATTERNS,
  OPTIONAL_PATTERN_IDS,
  patternHint,
} from './optional';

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

// `@container card (min-width: 20rem)`: the name that the condition queries.
const CONTAINER_NAME = /^@container\s+(?!not[\s(])([^\s()]+)(?:\s|$)/;

function namesIn(registry, kind) {
  if (kind === 'conditions') return [...registry.conditionOrder];
  const found = registry.conditionOrder.flatMap((name) =>
    registry.conditions[name].tree.children.flatMap(
      ({ css }) => CONTAINER_NAME.exec(css)?.[1] ?? [],
    ),
  );
  return [...new Set(found)];
}

const catalogs = new WeakMap();

/**
 * The patterns of one definition: the five, the same object for every project
 * that names no other, then the ones of its `patterns` in the order of the
 * compiler. Without a registry, every pattern: `patternStyles` runs before the
 * definition exists. A parameter whose names the definition lacks is absent.
 */
export function patternCatalogOf(registry) {
  if (registry != null && registry.patterns === undefined)
    return PATTERN_CATALOG;
  const key = registry ?? PATTERN_CATALOG;
  let catalog = catalogs.get(key);
  if (catalog == null) {
    catalog = { ...PATTERN_CATALOG };
    for (const patternId of registry?.patterns ?? OPTIONAL_PATTERN_IDS) {
      const parameters = {};
      for (const [name, { names, ...entry }] of Object.entries(
        OPTIONAL_PATTERNS[patternId].parameters,
      )) {
        if (names === undefined || registry == null) {
          parameters[name] = Object.freeze(entry);
          continue;
        }
        const values = namesIn(registry, names);
        if (values.length > 0)
          parameters[name] = Object.freeze({
            ...entry,
            values: Object.freeze(values),
          });
      }
      catalog[patternId] = Object.freeze({
        patternId,
        parameters: Object.freeze(parameters),
      });
    }
    catalogs.set(key, Object.freeze(catalog));
  }
  return catalog;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function patternDiagnostic({
  problem,
  message,
  patternId,
  parameter = null,
  condition = null,
  conditionPath = [],
  source,
  phase = 'patterns',
  catalog = PATTERN_CATALOG,
}) {
  const pattern =
    typeof patternId === 'string' && Object.hasOwn(catalog, patternId)
      ? catalog[patternId]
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
      ...(conditionPath.length > 1 ? { conditionPath } : {}),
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
  const {
    registry,
    source = 'design-system:patterns',
    locate,
    aliasesOf,
  } = options;
  const diagnostics = [];
  const catalog = patternCatalogOf(registry);
  const optional =
    Object.hasOwn(OPTIONAL_PATTERNS, patternId) &&
    Object.hasOwn(catalog, patternId)
      ? OPTIONAL_PATTERNS[patternId]
      : null;
  const schema = Object.hasOwn(SCHEMAS, patternId)
    ? SCHEMAS[patternId]
    : optional && catalog[patternId].parameters;
  const fail = (
    problem,
    message,
    parameter = null,
    condition = null,
    conditionPath = [],
  ) => {
    diagnostics.push(
      patternDiagnostic({
        problem,
        message,
        patternId,
        parameter,
        catalog,
        condition:
          condition === 'base' ||
          condition === 'default' ||
          (registry != null && Object.hasOwn(registry.conditions, condition))
            ? condition
            : null,
        conditionPath,
        source:
          locate?.(
            parameter,
            conditionPath.length > 1 ? conditionPath : condition,
            problem,
          ) ?? source,
      }),
    );
  };
  if (schema == null) {
    fail(
      'unknown-pattern',
      `Unknown pattern.${patternHint(patternId)} Inspect the declared patterns: ${Object.keys(catalog).join(', ')}.`,
    );
  } else if (!isRecord(parameters)) {
    fail(
      'parameter-object',
      `patterns.${patternId}() expects one static parameter object.`,
    );
  }
  if (diagnostics.length) throw new PmsError(diagnostics);

  const scalar = (parameter, value, condition, conditionPath) => {
    const domain = schema[parameter];
    const category = optional == null ? domain : domain.category;
    if (category === 'spacing' || (optional != null && category != null)) {
      if (Array.isArray(value)) {
        const { styleResolution } = options;
        const message = compositeModeMessage(styleResolution);
        if (message != null) {
          diagnostics.push(
            diagnostic({
              code: Codes.UNSUPPORTED_PROPERTY_FORM,
              phase: 'patterns',
              rule: 'supported-properties.composite-mode',
              source:
                locate?.(
                  parameter,
                  conditionPath.length > 1 ? conditionPath : condition,
                ) ?? source,
              message,
              context: {
                property: parameter,
                conditionPath,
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
        category === 'spacing' ? 'spacing-reference' : 'token-reference',
        `patterns.${patternId}.${parameter} requires a ${category} token reference; use token('${category}.<name>').`,
        parameter,
        condition,
        conditionPath,
      );
    } else if (optional != null) {
      // Without a registry the names are unknown: the policy reads them.
      if (
        domain.values?.includes(value) ??
        (typeof value === 'string' && !isBaseCondition(value))
      )
        return value;
      fail(
        'parameter-value',
        domain.responsive || !isRecord(value)
          ? `Invalid patterns.${patternId}.${parameter} value. Choose ${domain.values?.join(', ') ?? 'a declared name'}.`
          : `patterns.${patternId}.${parameter} takes one value, never a map of conditions.`,
        parameter,
        condition,
        conditionPath,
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
        conditionPath,
      );
    } else if (domain === 'boolean') {
      if (typeof value === 'boolean') return value;
      fail(
        'parameter-value',
        `patterns.${patternId}.${parameter} requires a static boolean; responsive maps are not supported.`,
        parameter,
        condition,
        conditionPath,
      );
    } else if (typeof value === 'string' && Object.hasOwn(domain, value)) {
      return domain[value];
    } else {
      fail(
        'parameter-value',
        `Invalid patterns.${patternId}.${parameter} value. Choose ${Object.keys(domain).join(', ')}.`,
        parameter,
        condition,
        conditionPath,
      );
    }
    return undefined;
  };
  function mapValue(parameter, value, path) {
    const condition = path[path.length - 1] ?? null;
    if (
      schema[parameter] === 'boolean' ||
      schema[parameter].responsive === false ||
      !isRecord(value) ||
      tokenPathOf(value, options.refKind ?? 'author') != null
    ) {
      return scalar(parameter, value, condition, path);
    }
    const names = Object.keys(value).sort();
    const previous = diagnostics.length;
    if (names.length === 0 || path.length >= MAX_CONDITIONS) {
      fail(
        names.length === 0 ? 'empty-condition-map' : 'condition-depth',
        `patterns.${patternId}.${parameter} requires a finite, nonempty named-condition map.`,
        parameter,
        condition,
        path,
      );
    }
    if (names.includes('base') && names.includes('default')) {
      fail(
        'conflicting-base-entries',
        `patterns.${patternId}.${parameter} cannot specify both base and default. Choose one base value.`,
        parameter,
        condition,
        path,
      );
    }
    if (diagnostics.length !== previous) return undefined;
    const entries = [];
    for (const name of names) {
      const next = [...path, name];
      const raw = rawConditionKey(name);
      if (
        raw ||
        (registry != null &&
          !isBaseCondition(name) &&
          !Object.hasOwn(registry.conditions, name))
      ) {
        const equivalent = raw ? (aliasesOf?.(name) ?? []) : [];
        const hint =
          equivalent.length === 0
            ? 'Use a declared condition or request one with extend.request.'
            : `Use ${equivalent.join(' or ')}.`;
        diagnostics.push(
          diagnostic({
            code: Codes.UNKNOWN_CONDITION,
            phase: 'patterns',
            message: `${raw ? 'Raw condition key' : 'Unknown condition'} ${JSON.stringify(name)} on patterns.${patternId}.${parameter}. ${hint}`,
            source: locate?.(parameter, next, 'condition-key') ?? source,
            rule: raw
              ? 'patterns.raw-condition-key'
              : 'patterns.constrained-domain',
            context: {
              patternId,
              parameter,
              condition: name,
              ...(next.length > 1 ? { conditionPath: next } : {}),
              admitted: raw ? equivalent : Object.keys(registry.conditions),
              ...(catalog[patternId].parameters[parameter].category == null
                ? {}
                : {
                    category: catalog[patternId].parameters[parameter].category,
                  }),
            },
          }),
        );
      } else {
        entries.push([name, mapValue(parameter, value[name], next)]);
      }
    }
    return Object.fromEntries(entries);
  }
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
    mapped[parameter] = mapValue(parameter, parameters[parameter], []);
  }
  if (diagnostics.length) throw new PmsError(diagnostics);

  const withDefault = (value, fallback) => {
    if (value == null) return fallback;
    // A token reference is an object too, and one value: never a map.
    if (
      isRecord(value) &&
      tokenPathOf(value, 'author') == null &&
      !Object.hasOwn(value, 'base') &&
      !Object.hasOwn(value, 'default')
    ) {
      return { base: fallback, ...value };
    }
    return value;
  };
  if (optional != null) {
    for (const [name, value] of Object.entries(optional.defaults ?? {}))
      mapped[name] = withDefault(mapped[name], value);
    const { parameterOf = {}, unused } = optional;
    return {
      patternId,
      parameters,
      declarations: optional.declare(
        mapped,
        options.refKind === 'compiler' ? mintTokenRef : token,
      ),
      parameterOf,
      unused: unused?.(mapped) ?? {},
    };
  }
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
