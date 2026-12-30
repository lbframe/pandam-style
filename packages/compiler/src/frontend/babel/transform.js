/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - transformation of recognized usages (ARC-05 steps 3 to 7).
 *
 * CSS comes only from the fork engine (`styleXCreateSet`, and for the design
 * system `styleXDefineVars` / `styleXCreateTheme`). The emitted JS keeps only
 * what composition and finite selection need: class literals, theme objects and
 * compiled recipe branch references. No registry, no CSS object interpreted at
 * runtime.
 */

import * as t from '@babel/types';
import {
  compileStyles,
  lookupStyleToken,
  occupiedStyleConditions,
} from '../../engine/lowering/styles';
import {
  createPatternIR,
  patternCatalogOf,
  patternDiagnostic,
} from '../../design-system/patterns/compile';
import { selectorOf } from '../../design-system/recipes/compile';
import { repairDomainOf } from '../../design-system/registry/snapshot';
import { mintTokenRef } from '../../design-system/tokens/ref';
import { evaluateTargets } from '../../targets/evaluate';
import { pageTargetSources } from '../../targets/project';
import { diagnostic, Codes } from '../../protocol/diagnostics';
import {
  toRecipeSpec,
  toRuntimeRefs,
  toThemeRef,
} from '../../artifacts/javascript/refs';
import {
  FAIL,
  addSemanticUnit,
  assignOwn,
  evaluateValue,
  isCreateCall,
  isPropsCall,
  isTokenHelperCall,
  locateOrigin,
  moduleCallBinding,
  resolveDesignAccess,
  resolvePmsAccess,
  setOwnKey,
  staticKeyName,
} from './evaluate';
import { isPrototypeName } from '../../design-system/policy/domains';
import {
  conditionKey,
  equivalentConditions,
  parseCondition,
} from '../../design-system/policy/conditions';
import { pageWidthWarning } from '../../design-system/policy/width-units';
import { markerRef } from '../../design-system/policy/markers';
import { isAdmitted, provenanceOf } from '../../semantics/provenance/index';
// Benchmark-only measurement hooks (Spike 1).
import { phase as perfPhase } from '../../observability/metrics';

const CORE_PROPS_LOCAL = '__pmsProps';
const CREATE_REF_KIND = 'compiler';

function lineOnly(ctx, nodePath) {
  return {
    file: ctx.filename,
    line: nodePath?.node?.loc?.start.line ?? null,
    column: null,
    role: ctx.role,
  };
}

function fullLoc(ctx, nodePath) {
  const loc = nodePath?.node?.loc;
  return {
    file: ctx.filename,
    line: loc?.start.line ?? null,
    column: loc ? loc.start.column + 1 : null,
    role: ctx.role,
  };
}

function addNamedImport(programPath, source, imported, local) {
  for (const stmt of programPath.get('body')) {
    if (!stmt.isImportDeclaration() || stmt.node.source.value !== source)
      continue;
    for (const spec of stmt.node.specifiers) {
      if (spec.type === 'ImportSpecifier' && spec.local.name === local)
        return local;
    }
    stmt.node.specifiers.push(
      t.importSpecifier(t.identifier(local), t.identifier(imported)),
    );
    return local;
  }
  programPath.unshiftContainer(
    'body',
    t.importDeclaration(
      [t.importSpecifier(t.identifier(local), t.identifier(imported))],
      t.stringLiteral(source),
    ),
  );
  return local;
}

function literalOf(value) {
  if (Array.isArray(value)) {
    return t.arrayExpression(value.map((item) => literalOf(item)));
  }
  if (typeof value === 'string') return t.stringLiteral(value);
  if (typeof value === 'number') return t.numericLiteral(value);
  if (typeof value === 'boolean') return t.booleanLiteral(value);
  if (value === null) return t.nullLiteral();
  if (value === undefined) return t.identifier('undefined');
  return t.objectExpression(
    Object.entries(value).map(([key, item]) =>
      t.objectProperty(
        t.isValidIdentifier(key, false)
          ? t.identifier(key)
          : t.stringLiteral(key),
        literalOf(item),
      ),
    ),
  );
}

/** Records the rules emitted by the engine in the file metadata. */
function registerRules(pluginPass, injected, callPath) {
  const file = pluginPass.file;
  file.metadata.pandamstyle = file.metadata.pandamstyle ?? [];
  file.metadata.pandamstyleRuleOrigins =
    file.metadata.pandamstyleRuleOrigins ?? [];
  for (const [key, { priority, ...rest }] of Object.entries(injected)) {
    file.metadata.pandamstyle.push([key, rest, priority ?? 0]);
    const start = callPath.node.loc?.start;
    if (start != null)
      file.metadata.pandamstyleRuleOrigins.push({
        className: key,
        line: start.line,
        column: start.column,
      });
  }
}

/** Records the pairs of widths of a call that a warning reports. */
function registerWidthWarnings(pluginPass, mixedWidths) {
  const { metadata } = pluginPass.file;
  metadata.pandamstyleWarnings = metadata.pandamstyleWarnings ?? [];
  // One place in a file is enough, and finding it walks the source.
  for (const { property, pair, source } of mixedWidths)
    if (!metadata.pandamstyleWarnings.some(({ key }) => key === pair.key))
      metadata.pandamstyleWarnings.push(
        pageWidthWarning(pair, property, source()),
      );
}

/**
 * Compiles an already-evaluated `create({...})` object.
 * Provenance locates each diagnostic inside the page.
 */
function compileNamespaces(namespaces, ctx, ds, source, locate) {
  return compileStyles({
    registry: ds.registry,
    varsByToken: ds.varsByToken,
    namespaces,
    role: 'consumer',
    allowPrivateTokens: false,
    source,
    refKind: CREATE_REF_KIND,
    locate,
    onResource:
      ds.registry.resourceGraph == null
        ? null
        : (id, scope = 'resource') => addSemanticUnit(ctx, `${scope}:${id}`),
    options: ctx.options.engineOptions ?? {},
  });
}

// A direct key must name one occurrence in the evaluated value. Spreads,
// computed keys and duplicate keys can obscure which source edit did that.
function conditionKeyPath(object, keys) {
  for (const [index, key] of keys.entries()) {
    if (!object?.isObjectExpression()) return null;
    const properties = object.get('properties');
    if (
      properties.some(
        (property) =>
          !property.isObjectProperty() ||
          property.node.computed ||
          !['Identifier', 'StringLiteral', 'NumericLiteral'].includes(
            property.node.key.type,
          ),
      )
    )
      return null;
    const matches = properties.filter(
      ({ node }) => String(node.key.name ?? node.key.value) === key,
    );
    if (matches.length !== 1 || matches[0].node.shorthand) return null;
    object = matches[0];
    if (index < keys.length - 1) object = object.get('value');
  }
  return object.get('key');
}

function authoredValuePath(argument, keys) {
  let value = argument;
  for (const key of keys) {
    value =
      value?.isArrayExpression() && /^(?:0|[1-9]\d*)$/.test(key)
        ? value.get('elements')[Number(key)]
        : conditionKeyPath(value, [key])?.parentPath.get('value');
    if (value?.node == null) return null;
  }
  return value;
}

function nodeOf({ node }) {
  return { start: node.start, end: node.end, type: node.type };
}

/** The literal that writes a value. `as const` states nothing about it. */
function authoredLiteral(valuePath) {
  let path = valuePath;
  if (
    path?.isTSAsExpression() &&
    path.node.typeAnnotation.type === 'TSTypeReference' &&
    path.node.typeAnnotation.typeName.name === 'const'
  )
    path = path.get('expression');
  if (path == null) return null;
  const { node } = path;
  return path.isStringLiteral() ||
    path.isNumericLiteral() ||
    path.isBooleanLiteral() ||
    path.isNullLiteral() ||
    (path.isTemplateLiteral() && node.expressions.length === 0) ||
    (path.isUnaryExpression({ operator: '-' }) &&
      node.argument.type === 'NumericLiteral')
    ? path
    : null;
}

/** The path literal of a `token()` call that an import names directly. */
function authoredTokenSite(callPath, ctx) {
  if (callPath == null || !isTokenHelperCall(callPath, ctx)) return null;
  const callee = callPath.get('callee');
  const args = callPath.get('arguments');
  const namespace = callee.isMemberExpression({ computed: false });
  const root = namespace ? callee.get('object') : callee;
  if (!root.isIdentifier() || !args[0].isStringLiteral()) return null;
  const helper = root.scope.getBinding(root.node.name)?.path;
  return (
    namespace
      ? helper?.isImportNamespaceSpecifier()
      : helper?.isImportSpecifier()
  )
    ? {
        kind: 'token-path',
        node: nodeOf(args[0]),
        via: 'direct',
        helper: nodeOf(helper),
      }
    : null;
}

const TOKEN_CODES = new Set([
  Codes.UNKNOWN_TOKEN,
  Codes.INVALID_TOKEN_CATEGORY,
]);

/**
 * Records where a refused declaration value is written, and which values the
 * validator of that declaration accepts there. A value behind a constant, a
 * spread or a computed key keeps its diagnostic without either.
 */
function valueDiagnostics(errors, ctx, ds, callPath, scope, source) {
  const binding = moduleCallBinding(callPath);
  const argument = callPath.get('arguments')[0];
  const accepted = new Map();
  return errors.map(({ valueKeys, ...diagnostic }) => {
    let entry = diagnostic;
    const byToken =
      TOKEN_CODES.has(entry.code) ||
      (entry.code === Codes.FORBIDDEN_VALUE && entry.context?.tokenId != null);
    // A pattern maps its parameters to other values, except its tokens.
    if (
      valueKeys == null ||
      ds.snapshot == null ||
      (scope === 'pattern' && !byToken)
    )
      return entry;
    const keys = scope === 'pattern' ? valueKeys.slice(1) : valueKeys;
    const value = authoredValuePath(argument, keys);
    const literal = byToken ? null : authoredLiteral(value);
    const site = byToken
      ? authoredTokenSite(value, ctx)
      : literal && {
          kind: 'declaration-value',
          node: nodeOf(literal),
          via: 'direct',
        };
    if (site == null) return entry;
    if (entry.code === Codes.FORBIDDEN_VALUE) {
      entry = { ...entry, location: fullLoc(ctx, literal ?? value) };
    }

    const { property } = entry.context;
    // The place decides which values are accepted, not the refused one.
    const place = JSON.stringify([byToken, ...valueKeys.slice(1)]);
    if (!accepted.has(place)) {
      const domain = repairDomainOf(ds.snapshot, {
        kind: 'property',
        property,
      });
      const choices = byToken
        ? domain?.tokens.flatMap(
            (category) =>
              repairDomainOf(ds.snapshot, {
                kind: 'token',
                category,
                property,
              }) ?? [],
          )
        : domain?.values;
      accepted.set(
        place,
        siteChoices(ctx, ds, choices, (choice) =>
          compileNamespaces(
            valueKeys.reduceRight(
              (inner, key) => ({ [key]: inner }),
              byToken ? mintTokenRef(choice) : choice,
            ),
            ctx,
            ds,
            source,
          ),
        ),
      );
    }
    const validatedValues = accepted.get(place);
    if (validatedValues == null || validatedValues.length === 0) return entry;
    return {
      ...entry,
      ...(binding == null ? {} : { anchorPath: [scope, binding, ...keys] }),
      validatedValues,
      site,
    };
  });
}

function isNamedCondition(name) {
  return name !== 'base' && name !== 'default';
}

// A responsive pattern parameter lowers its entries by CSS definition.
function occupiedPatternConditions({ conditions }, values) {
  const occupied = new Set();
  for (const name of Object.keys(values)) {
    if (isNamedCondition(name) && Object.hasOwn(conditions, name)) {
      occupied.add(conditionKey(conditions[name].tree));
    }
  }
  return occupied;
}

function siteChoices(ctx, ds, values, compile) {
  const resolution = ds.snapshot?.targets;
  if (ctx.role !== 'page' || resolution == null || values == null) return null;
  const accepted = [];
  for (const value of values) {
    try {
      const result = compile(value);
      if (result == null) continue;
      const targets = evaluateTargets({
        resolution,
        enhancements: ds.registry.enhancements,
        sources: pageTargetSources(
          ctx.filename,
          Object.entries(result.injected),
        ),
      });
      if (!targets.errors.some((entry) => entry.location?.role === ctx.role))
        accepted.push(value);
    } catch (error) {
      // Rejection by the site validator is evidence against this candidate.
      // A failure to run the validator leaves the original diagnostic intact.
      if (!Array.isArray(error?.diagnostics)) return null;
    }
  }
  return accepted;
}

function conditionChoices(ctx, ds, compile, occupied) {
  const conditions =
    ds.snapshot == null
      ? null
      : repairDomainOf(ds.snapshot, { kind: 'condition' });
  return siteChoices(ctx, ds, conditions, (name) =>
    occupied.has(conditionKey(ds.registry.conditions[name].tree))
      ? null
      : compile(name),
  );
}

function conditionDiagnostics(errors, ctx, ds, callPath, scope, rule, siteOf) {
  const binding = moduleCallBinding(callPath);
  const argument = callPath.get('arguments')[0];
  return errors.map((entry) => {
    if (entry.code !== Codes.UNKNOWN_CONDITION || entry.rule !== rule)
      return entry;
    if ((entry.context.conditionPath?.length ?? 0) > 1) return entry;
    const { keys, form, compile, occupied } = siteOf(entry.context);
    const key = conditionKeyPath(argument, keys);
    return {
      ...entry,
      location: fullLoc(ctx, key ?? callPath),
      ...(key == null
        ? {}
        : {
            anchorPath: binding == null ? null : [scope, binding, ...keys],
            validatedValues: conditionChoices(ctx, ds, compile, occupied),
            site: {
              kind: 'condition-key',
              form,
              node: nodeOf(key),
              via: 'direct',
            },
          }),
    };
  });
}

function createConditionSite(namespaces, ctx, ds, source, context) {
  const { namespace, property, condition } = context;
  const block = property == null;
  const keys = block
    ? [namespace, `_${condition}`]
    : [namespace, property, condition];
  const styles = namespaces[namespace];
  const properties = new Set(
    block ? Object.keys(styles[`_${condition}`]) : [property],
  );
  return {
    keys,
    form: block ? 'block' : 'map',
    occupied: occupiedStyleConditions(
      ds.registry,
      styles,
      properties,
      CREATE_REF_KIND,
    ),
    compile(name) {
      if (!block) {
        const values = styles[property];
        if (!isNamedCondition(name) || Object.hasOwn(values, name)) return null;
        return compileNamespaces(
          { [namespace]: { [property]: { [name]: values[condition] } } },
          ctx,
          ds,
          source,
        );
      }
      const key = `_${name}`;
      if (Object.hasOwn(styles, key)) return null;
      return compileNamespaces(
        { [namespace]: { [key]: styles[`_${condition}`] } },
        ctx,
        ds,
        source,
      );
    },
  };
}

function reject(ctx, code, message, nodePath, rule, context = {}) {
  ctx.diags.push(
    diagnostic({
      code,
      phase: 'transform',
      message,
      source: fullLoc(ctx, nodePath),
      rule,
      context,
    }),
  );
}

function transformCreateCall(callPath, ctx, ds) {
  const args = callPath.get('arguments');
  if (args.length !== 1) {
    reject(
      ctx,
      Codes.NON_STATIC_VALUE,
      'create() expects a single static declaration object.',
      callPath,
      'static-resolution',
      { problem: 'argument-count' },
    );
    return;
  }

  const namespaces = {};
  const argPath = args[0];

  if (argPath.isObjectExpression()) {
    for (const prop of argPath.get('properties')) {
      if (prop.isObjectMethod()) {
        reject(
          ctx,
          Codes.NON_STATIC_VALUE,
          'Unresolvable style namespace (object method).',
          prop,
          'static-resolution',
          { problem: 'object-method' },
        );
        continue;
      }
      if (prop.isSpreadElement()) {
        const v = evaluateValue(prop.get('argument'), ctx, null);
        if (v === FAIL) return;
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
          assignOwn(namespaces, v);
        }
        continue;
      }
      if (!prop.isObjectProperty()) continue;
      const { ok, name: nsName } = staticKeyName(prop, ctx);
      if (!ok) {
        reject(
          ctx,
          Codes.NON_STATIC_VALUE,
          'Unresolvable style namespace (computed key).',
          prop.get('key'),
          'static-resolution',
          { problem: 'computed-key' },
        );
        continue;
      }
      if (nsName === '') continue;
      const prev = ctx.currentNs;
      ctx.currentNs = nsName;
      const v = evaluateValue(prop.get('value'), ctx, null, 'declaration');
      ctx.currentNs = prev;
      if (v === FAIL) return;
      setOwnKey(namespaces, nsName, v);
    }
  } else {
    // An object built outside a literal is not resolvable in P0.
    const v = evaluateValue(argPath, ctx, null);
    if (v === FAIL) return;
    if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      reject(
        ctx,
        Codes.NON_STATIC_VALUE,
        "create()'s argument must be a declaration object.",
        argPath,
        'static-resolution',
        { problem: 'argument-type' },
      );
      return;
    }
    assignOwn(namespaces, v);
  }

  // Report this call's own verdict even if an earlier one already failed, so a
  // single build lists every distinct violation in the file.
  const priorCount = ctx.diags.length;

  // A namespace named after an Object.prototype member would be emitted as a
  // `__proto__`-style key of the generated object: refused, never dropped.
  for (const nsName of Object.keys(namespaces)) {
    if (isPrototypeName(nsName)) {
      reject(
        ctx,
        Codes.UNSUPPORTED_FEATURE,
        `A style namespace cannot be named "${nsName}" (an Object.prototype member).`,
        argPath,
        'static-resolution.prototype-name',
        { namespace: nsName },
      );
      return;
    }
  }

  // The verdict of every declaration depends on the effective property
  // domains, whether it passes or fails: recorded before compiling.
  addSemanticUnit(ctx, 'property-domains');
  addSemanticUnit(ctx, 'conditions');
  const source = fullLoc(ctx, callPath);
  let result;
  try {
    result = perfPhase('policy_ms', () =>
      compileNamespaces(
        namespaces,
        ctx,
        ds,
        source,
        (ns, prop, cond, child, atKey) => {
          if (prop == null)
            return fullLoc(ctx, authoredValuePath(argPath, [ns]) ?? callPath);
          if (atKey) {
            const key = conditionKeyPath(argPath, [ns, prop, ...(child ?? [])]);
            if (key != null) return fullLoc(ctx, key);
          }
          if (child != null) {
            for (let length = child.length; length >= 0; length--) {
              const node = authoredValuePath(argPath, [
                ns,
                prop,
                ...child.slice(0, length),
              ]);
              if (node != null) return fullLoc(ctx, node);
            }
          }
          const origin = locateOrigin(ctx, ns, prop, cond);
          if (origin.line != null) return origin;
          // A value without an origin, as a list with a hole.
          return fullLoc(
            ctx,
            authoredValuePath(argPath, [ns, prop]) ??
              authoredValuePath(argPath, [ns]) ??
              callPath,
          );
        },
      ),
    );
  } catch (err) {
    if (err != null && Array.isArray(err.diagnostics)) {
      ctx.diags.push(
        ...conditionDiagnostics(
          valueDiagnostics(
            err.diagnostics,
            ctx,
            ds,
            callPath,
            'create',
            source,
          ),
          ctx,
          ds,
          callPath,
          'create',
          'conditions.named-only',
          (context) =>
            createConditionSite(namespaces, ctx, ds, source, context),
        ),
      );
      return;
    }
    throw err;
  }
  if (ctx.diags.length > priorCount) return;
  addSemanticUnit(ctx, 'runtime-identity');
  registerRules(ctx.pluginPass, result.injected, callPath);
  registerWidthWarnings(ctx.pluginPass, result.mixedWidths);
  callPath.replaceWith(
    literalOf(toRuntimeRefs(result.compiled, ds.registry.systemId)),
  );
  ctx.used = true;
}

/** Record parameters must keep their static value until extraction. */
function checkPatternInputs(argumentPath, ctx) {
  const checked = new Set();
  const active = new Set();
  const isRecordBinding = (binding, seen = new Set()) => {
    if (
      binding == null ||
      seen.has(binding) ||
      !binding.path?.isVariableDeclarator()
    )
      return false;
    seen.add(binding);
    let init = binding.path.get('init');
    while (
      init?.isTSAsExpression() ||
      init?.isTSSatisfiesExpression?.() ||
      init?.isParenthesizedExpression()
    )
      init = init.get('expression');
    if (init?.isIdentifier())
      return isRecordBinding(init.scope.getBinding(init.node.name), seen);
    return init?.isObjectExpression() || init?.isArrayExpression();
  };
  let valid = true;
  const rejectInput = (path, reason) => {
    valid = false;
    reject(
      ctx,
      Codes.NON_STATIC_VALUE,
      `Pattern parameters must be static constants (${reason}). Use an immutable literal or local constant.`,
      path,
      'patterns.static-input',
      { problem: 'mutable-input' },
    );
  };
  const inspectBinding = (binding) => {
    if (binding == null || !binding.path?.isVariableDeclarator()) return;
    if (active.has(binding)) {
      rejectInput(binding.path, 'cyclic constant dependency');
      return;
    }
    if (checked.has(binding)) return;
    active.add(binding);
    const init = binding.path.get('init');
    inspectExpression(init);
    active.delete(binding);
    checked.add(binding);
    for (const ref of binding.referencePaths) {
      let target = ref;
      while (
        (target.parentPath?.isMemberExpression() ||
          target.parentPath?.isOptionalMemberExpression?.()) &&
        target.parentPath.get('object').node === target.node
      ) {
        target = target.parentPath;
      }
      const parent = target.parentPath;
      if (
        (parent?.isAssignmentExpression() &&
          parent.get('left').node === target.node) ||
        parent?.isUpdateExpression() ||
        parent?.isUnaryExpression({ operator: 'delete' })
      ) {
        rejectInput(target, `"${binding.identifier.name}" is mutated`);
      } else if (
        parent?.isCallExpression() &&
        (parent.get('arguments').some((arg) => arg.node === target.node) ||
          parent.get('callee').node === target.node) &&
        resolvePmsAccess(parent.get('callee'), ctx) == null
      ) {
        // Unknown calls may mutate a record, including nested responsive maps.
        // Primitive constant arguments do not share mutable state.
        if (isRecordBinding(binding) || target !== ref) {
          rejectInput(
            target,
            `"${binding.identifier.name}" escapes to an unrecognized function`,
          );
        }
      } else if (
        parent?.isVariableDeclarator() &&
        parent.get('init').node === target.node
      ) {
        inspectBinding(parent.scope.getBinding(parent.node.id.name));
      } else if (
        parent?.isAssignmentExpression() &&
        parent.get('right').node === target.node &&
        isRecordBinding(binding)
      ) {
        rejectInput(
          target,
          `"${binding.identifier.name}" escapes through an assignment`,
        );
      }
    }
  };
  const inspectExpression = (expression) => {
    if (expression?.isIdentifier())
      inspectBinding(expression.scope.getBinding(expression.node.name));
    expression?.traverse({
      ReferencedIdentifier(path) {
        inspectBinding(path.scope.getBinding(path.node.name));
      },
    });
  };
  inspectExpression(argumentPath);
  return valid;
}

function compilePattern(
  patternId,
  parameters,
  ctx,
  ds,
  source,
  { locate, condition } = {},
) {
  const ir = createPatternIR(patternId, parameters, {
    styleResolution: ctx.options.engineOptions?.styleResolution,
    registry: ds.registry,
    aliasesOf: (text) =>
      equivalentConditions(ds.registry.conditions, parseCondition(text)),
    refKind: 'compiler',
    source,
    locate,
  });
  let declarations = ir.declarations;
  if (condition != null) {
    // The probe supplies one responsive entry. Only its emitted branch
    // belongs to the site, even when the pattern also supplies defaults.
    declarations = {};
    for (const [property, values] of Object.entries(ir.declarations)) {
      if (
        values != null &&
        typeof values === 'object' &&
        Object.hasOwn(values, condition)
      )
        declarations[property] = { [condition]: values[condition] };
    }
    if (Object.keys(declarations).length === 0) return null;
  }
  const parameterFor = ir.parameterOf ?? {
    alignItems: 'align',
    justifyContent: 'justify',
    gridTemplateColumns: 'columns',
  };
  const compile = (pattern) =>
    compileNamespaces(
      { pattern },
      ctx,
      ds,
      source,
      locate &&
        ((_namespace, property, condition, child, atKey) =>
          locate(
            parameterFor[property] ?? property,
            child ?? condition,
            atKey ? 'condition-key' : null,
          )),
    );
  // CE-10.2: a parameter that this call does not use is checked, not emitted.
  if (ir.unused != null && Object.keys(ir.unused).length > 0)
    compile(ir.unused);
  return compile(declarations);
}

function patternParameterDiagnostics(
  errors,
  ctx,
  ds,
  callPath,
  parameters,
  source,
) {
  const binding = moduleCallBinding(callPath);
  const argument = callPath.get('arguments')[0];
  // Substituting one scalar cannot make the whole call pass another IR error.
  if (errors.length !== 1) return errors;
  return errors.map((entry) => {
    if (
      entry.code !== Codes.INVALID_PATTERN_PARAMETER ||
      entry.context.problem !== 'parameter-value' ||
      (entry.context.conditionPath?.length ?? 0) > 1
    ) {
      return entry;
    }
    const { patternId, parameter, condition } = entry.context;
    const keys = condition == null ? [parameter] : [parameter, condition];
    const key = conditionKeyPath(argument, keys);
    const value = authoredLiteral(key?.parentPath.get('value'));
    if (value == null) return entry;
    const alternatives =
      ds.snapshot == null
        ? null
        : repairDomainOf(ds.snapshot, { kind: 'pattern', patternId })
            ?.parameters[parameter]?.values;
    const named = condition != null && isNamedCondition(condition);
    const original = parameters[parameter];
    if (named) {
      const other = { ...original };
      delete other[condition];
      if (
        occupiedPatternConditions(ds.registry, other).has(
          conditionKey(ds.registry.conditions[condition].tree),
        )
      ) {
        return entry;
      }
    }
    const validatedValues = siteChoices(ctx, ds, alternatives, (choice) =>
      compilePattern(
        patternId,
        {
          ...parameters,
          [parameter]:
            condition == null ? choice : { ...original, [condition]: choice },
        },
        ctx,
        ds,
        source,
      ),
    );
    return {
      ...entry,
      location: fullLoc(ctx, value),
      ...(binding == null ? {} : { anchorPath: ['pattern', binding, ...keys] }),
      validatedValues,
      site: { kind: 'pattern-argument', node: nodeOf(value), via: 'direct' },
    };
  });
}

/** Patterns become the same StyleRef ABI as a compiled create() namespace. */
function transformPatternCall(callPath, ctx, ds) {
  const access = resolveDesignAccess(callPath.get('callee'), ctx, 'patterns');
  const patternId =
    access?.length === 2 ? access[1] : (access?.slice(1).join('.') ?? '?');
  const args = callPath.get('arguments');
  if (args.length > 1 || args[0]?.isSpreadElement()) {
    ctx.diags.push(
      patternDiagnostic({
        problem: args.length > 1 ? 'argument-count' : 'spread-argument',
        message: 'A pattern call accepts at most one static object argument.',
        patternId,
        source: fullLoc(ctx, callPath),
        phase: 'transform',
        catalog: patternCatalogOf(ds.registry),
      }),
    );
    return;
  }
  if (args.length !== 0 && !checkPatternInputs(args[0], ctx)) return;
  const parameters = args.length === 0 ? {} : evaluateValue(args[0], ctx);
  if (parameters === FAIL) return;
  addSemanticUnit(ctx, `pattern:${patternId}`, callPath);
  addSemanticUnit(ctx, 'runtime-identity');
  addSemanticUnit(ctx, 'conditions');
  // Pattern declarations pass through the same property policy.
  addSemanticUnit(ctx, 'property-domains');
  // Locate parameter/token failures at their authored value, including conditions.
  const locateParameter = (parameter, condition, problem) => {
    if (problem === 'unknown-pattern')
      return fullLoc(ctx, callPath.get('callee'));
    if (problem === 'unknown-parameter') {
      const key = conditionKeyPath(args[0], [parameter]);
      return fullLoc(ctx, key ?? args[0] ?? callPath);
    }
    if (Array.isArray(condition)) {
      const path = [parameter, ...condition];
      const node =
        problem === 'condition-key'
          ? conditionKeyPath(args[0], path)
          : authoredValuePath(args[0], path);
      return fullLoc(ctx, node ?? args[0] ?? callPath);
    }
    let valuePath = args[0];
    for (const key of [parameter, condition]) {
      if (key == null || !valuePath?.isObjectExpression()) continue;
      const property = valuePath
        .get('properties')
        .find(
          (p) =>
            p.isObjectProperty() &&
            (p.node.key.name ?? p.node.key.value) === key,
        );
      if (property != null) valuePath = property.get('value');
    }
    return fullLoc(ctx, valuePath ?? callPath);
  };
  const source = fullLoc(ctx, callPath);
  try {
    const result = compilePattern(patternId, parameters, ctx, ds, source, {
      locate: locateParameter,
    });
    registerRules(ctx.pluginPass, result.injected, callPath);
    registerWidthWarnings(ctx.pluginPass, result.mixedWidths);
    callPath.replaceWith(
      literalOf(toRuntimeRefs(result.compiled.pattern, ds.registry.systemId)),
    );
    ctx.used = true;
  } catch (err) {
    if (Array.isArray(err?.diagnostics)) {
      ctx.diags.push(
        ...conditionDiagnostics(
          patternParameterDiagnostics(
            valueDiagnostics(
              err.diagnostics,
              ctx,
              ds,
              callPath,
              'pattern',
              source,
            ),
            ctx,
            ds,
            callPath,
            parameters,
            source,
          ),
          ctx,
          ds,
          callPath,
          'pattern',
          'patterns.constrained-domain',
          ({ parameter, condition }) => ({
            keys: [parameter, condition],
            form: 'map',
            occupied: occupiedPatternConditions(
              ds.registry,
              parameters[parameter],
            ),
            compile(name) {
              const values = parameters[parameter];
              if (!isNamedCondition(name) || Object.hasOwn(values, name))
                return null;
              return compilePattern(
                patternId,
                { [parameter]: { [name]: values[condition] } },
                ctx,
                ds,
                source,
                { condition: name },
              );
            },
          }),
        ),
      );
      return;
    }
    throw err;
  }
}

function recipeAxisAnchor(callPath, axis) {
  const binding = moduleCallBinding(callPath);
  return binding == null || typeof axis !== 'string'
    ? null
    : ['recipe', binding, axis];
}

function selectionAlternatives(select, selection, error) {
  if (
    error.code !== Codes.INVALID_VARIANT_VALUE ||
    typeof error.context?.axis !== 'string' ||
    !Array.isArray(error.context.admitted)
  )
    return null;
  const { axis, admitted } = error.context;
  const own = selection[axis];
  // In a map, only the refused value changes.
  const replaced = (value) =>
    own === null || typeof own !== 'object'
      ? value
      : Object.fromEntries(
          Object.entries(own).map(([condition, chosen]) => [
            condition,
            String(chosen) === error.context.value ? value : chosen,
          ]),
        );
  return admitted.filter((value) => {
    try {
      select({ ...selection, [axis]: replaced(value) });
      return true;
    } catch (failure) {
      if (typeof failure?.code !== 'string') throw failure;
      return false;
    }
  });
}

/** The name of a key in a selection, null for a computed key without a constant. */
function selectionKey(prop, ctx) {
  const { computed, key } = prop.node;
  if (computed) return staticKeyName(prop, ctx).name ?? null;
  return key.type === 'Identifier' ? key.name : String(key.value ?? '');
}

/** The entry of a map that a refusal is about, else the whole selection. */
function selectionPlace(argPath, { axis, condition, value } = {}, ctx) {
  const entryOf = (path, matches) =>
    path?.isObjectExpression()
      ? path
          .get('properties')
          .find((entry) => matches(selectionKey(entry, ctx), entry.node.value))
      : undefined;
  const map = entryOf(argPath, (name) => name === axis)?.get('value');
  if (!map?.isObjectExpression()) return argPath;
  const entry = entryOf(map, (name, node) =>
    condition == null
      ? value !== undefined && String(node?.value) === value
      : name === condition,
  );
  return entry ?? map;
}

/**
 * Validate literal selections and emit precompiled refs. Props-dependent
 * selections continue through the bounded runtime guard.
 */
function transformRecipeCall(callPath, ctx, ds) {
  const access = resolveDesignAccess(callPath.get('callee'), ctx, 'recipes');
  const recipeId = access != null && access.length === 2 ? access[1] : null;
  const recipeDefinition =
    recipeId == null ? null : ds.registry.recipes[recipeId];
  const recipe =
    recipeDefinition?.visibility === 'public' ? ds.recipes[recipeId] : null;

  if (recipe == null) {
    reject(
      ctx,
      Codes.UNSUPPORTED_FEATURE,
      `Unknown recipe: ${recipeId ?? access?.slice(1).join('.') ?? '?'}.`,
      callPath,
      'registry.recipes',
      { recipeId, admitted: ds.snapshot.vocabulary.publicRecipeIds },
    );
    return;
  }

  addSemanticUnit(ctx, `recipe:${recipeId}`, callPath);
  addSemanticUnit(ctx, 'runtime-identity');

  const args = callPath.get('arguments');
  if (args.length > 1) {
    reject(
      ctx,
      Codes.NON_STATIC_VALUE,
      'A recipe selector takes at most one selection object.',
      callPath,
      'static-resolution',
      { problem: 'argument-count', recipeId },
    );
    return;
  }

  // No argument, or a selection we cannot fold: the bounded runtime guard.
  if (args.length === 0) {
    ctx.used = true;
    return;
  }
  const unresolved = [];
  const staticSelection = tryStaticSelection(args[0], ctx, unresolved);
  if (staticSelection === null) {
    ctx.used = true;
    return;
  }
  if (unresolved.length > 0) {
    for (const key of unresolved)
      reject(
        ctx,
        Codes.NON_STATIC_VALUE,
        'A computed key of a recipe selection must be a constant.',
        key,
        'static-resolution',
        { problem: 'computed-key', recipeId },
      );
    return;
  }

  let selected;
  let select;
  try {
    selected = perfPhase('recipe_ms', () => {
      select = selectorOf(toRecipeSpec(recipe, ds.registry.systemId));
      return select(staticSelection);
    });
  } catch (err) {
    if (err != null && Array.isArray(err.diagnostics)) {
      for (const d of err.diagnostics) {
        ctx.diags.push({
          ...d,
          phase: 'build-selection',
          location: fullLoc(ctx, args[0]),
        });
      }
      return;
    }
    if (err != null && typeof err.code === 'string') {
      ctx.diags.push(
        diagnostic({
          code: err.code,
          phase: 'build-selection',
          message: err.message,
          source: fullLoc(ctx, selectionPlace(args[0], err.context, ctx)),
          rule: err.rule ?? 'recipe.bounded-domain',
          context: err.context ?? {},
          anchorPath: recipeAxisAnchor(callPath, err.context?.axis),
          validatedValues:
            select == null
              ? null
              : selectionAlternatives(select, staticSelection, err),
        }),
      );
      return;
    }
    throw err;
  }
  callPath.replaceWith(literalOf(selected));
  ctx.used = true;
}

/**
 * Returns the selection object when statically resolvable, else null. A computed
 * key without a constant goes to `unresolved`: the selection cannot be used then.
 */
function tryStaticSelection(argPath, ctx, unresolved) {
  if (argPath == null || argPath.node == null) return null;
  if (argPath.isIdentifier()) {
    // A selection coming from props is not resolvable here.
    const binding = argPath.scope?.getBinding(argPath.node.name);
    if (binding == null) return null;
    const bp = binding.path;
    if (
      bp != null &&
      bp.isVariableDeclarator() &&
      bp.node.id.type === 'Identifier' &&
      binding.constantViolations.length === 0
    ) {
      return tryStaticSelection(bp.get('init'), ctx, unresolved);
    }
    return null;
  }
  if (argPath.isTSAsExpression() || argPath.isTSSatisfiesExpression?.()) {
    return tryStaticSelection(argPath.get('expression'), ctx, unresolved);
  }
  if (!argPath.isObjectExpression()) return null;
  const out = {};
  for (const prop of argPath.get('properties')) {
    if (!prop.isObjectProperty()) return null;
    const name = selectionKey(prop, ctx);
    if (name === '') return null;
    if (name === null) unresolved.push(prop.get('key'));
    const valuePath = prop.get('value');
    if (valuePath.isIdentifier()) return null; // depends on props
    // A map of conditions: one value of the props leaves all of it to the guard.
    if (valuePath.isObjectExpression()) {
      const map = tryStaticSelection(valuePath, ctx, unresolved);
      if (map === null) return null;
      setOwnKey(out, name, map);
      continue;
    }
    const v = evaluateValue(valuePath, ctx, null);
    if (v === FAIL) return null;
    setOwnKey(out, name, v);
  }
  return out;
}

/** `themes.light` -> compiled theme object (shared varGroup class). */
function transformThemeAccess(memberPath, ctx, ds) {
  const access = resolveDesignAccess(memberPath, ctx, 'themes');
  if (access == null || access.length !== 2) return false;
  const themeName = access[1];
  const theme = ds.themes[themeName];
  if (theme == null) {
    reject(
      ctx,
      Codes.UNKNOWN_CONDITION,
      `Unknown theme: ${themeName}.`,
      memberPath,
      'registry.themes',
      { themeName, admitted: Object.keys(ds.themes) },
    );
    return true;
  }
  addSemanticUnit(ctx, `theme:${themeName}`, memberPath);
  addSemanticUnit(ctx, 'runtime-identity');
  memberPath.replaceWith(
    literalOf(toThemeRef(themeName, theme, ds.registry.systemId, ds.themes)),
  );
  ctx.used = true;
  return true;
}

/** `markers.card` -> the marker's compiled reference (CE-07.2). */
function transformMarkerAccess(memberPath, ctx, ds) {
  const access = resolveDesignAccess(memberPath, ctx, 'markers');
  if (access == null || access.length !== 2) return false;
  const name = access[1];
  const { systemId, markers } = ds.registry;
  if (!markers.includes(name)) {
    reject(
      ctx,
      Codes.UNKNOWN_CONDITION,
      `Unknown marker: ${name}.`,
      memberPath,
      'registry.markers',
      { markerName: name, admitted: [...markers] },
    );
    return true;
  }
  addSemanticUnit(ctx, `marker:${name}`, memberPath);
  addSemanticUnit(ctx, 'runtime-identity');
  memberPath.replaceWith(literalOf(markerRef(systemId, name)));
  ctx.used = true;
  return true;
}

/**
 * `props(...)` becomes the call to core's composition runtime.
 *
 * The rewrite happens ONLY for an argument whose provenance was already proven
 * (pandamstyle/provenance.js, run as a pre-pass in the plugin). The re-check
 * here is deliberate: the compiler must reject unproven values even though
 * core independently validates the runtime ref shape.
 */
function transformPropsCall(callPath, ctx, programPath) {
  const args = callPath.get('arguments');
  for (const arg of args) {
    if (arg == null || arg.node == null) continue;
    if (arg.isSpreadElement?.()) continue;
    const prov = provenanceOf(arg, ctx);
    if (isAdmitted(prov.kind)) continue;
    reject(
      ctx,
      Codes.UNVERIFIED_PROPS_SOURCE,
      'props() argument has no demonstrated PandamStyle provenance ' +
        `(${prov.reason ?? 'unknown origin'}); it was not rewritten to the ` +
        'composition runtime.',
      arg,
      'provenance.props-argument',
      { kind: prov.kind },
    );
    return;
  }

  const local = addNamedImport(
    programPath,
    '@pandamstyle/core',
    'props',
    CORE_PROPS_LOCAL,
  );
  callPath.node.callee = t.identifier(local);
  ctx.used = true;
}

/**
 * Lowers a `token(...)` call that survived the first pass (a reference hoisted
 * into a module-level constant).
 *
 * It becomes the compiled variable reference, exactly like the lowering applied
 * inside `create()`. No `token()` call is ever left for the runtime, so the
 * generated module's throwing `token()` can never be reached.
 */
function lowerHoistedTokenCall(callPath, ctx, ds) {
  const args = callPath.get('arguments');
  if (args.length !== 1) {
    reject(
      ctx,
      Codes.NON_STATIC_VALUE,
      'token() takes exactly one argument.',
      callPath,
      'token.usage',
      { problem: 'argument-count' },
    );
    return;
  }
  const evaluated = evaluateValue(args[0], ctx, null);
  if (evaluated === FAIL) return;
  if (typeof evaluated !== 'string') {
    reject(
      ctx,
      Codes.NON_STATIC_VALUE,
      'token() expects a static token path.',
      callPath,
      'token.usage',
      { problem: 'argument-type' },
    );
    return;
  }
  const tokenId = evaluated;
  const entry = lookupStyleToken(ds.registry, tokenId, 'consumer');
  const varRef = entry == null ? null : ds.varsByToken[tokenId];
  if (varRef == null) {
    reject(
      ctx,
      Codes.UNKNOWN_TOKEN,
      `Unknown token: ${tokenId}.`,
      callPath,
      'registry.tokens',
      { tokenId, systemId: ds.registry.systemId },
    );
    return;
  }
  addSemanticUnit(ctx, `token:${tokenId}`, callPath);
  addSemanticUnit(ctx, 'runtime-identity');
  callPath.replaceWith(t.stringLiteral(varRef));
  ctx.used = true;
}

export function transformUsage({ path, ctx, ds, programPath }) {
  if (
    (path.isMemberExpression() || path.isOptionalMemberExpression?.()) &&
    (transformThemeAccess(path, ctx, ds) ||
      transformMarkerAccess(path, ctx, ds))
  ) {
    return;
  }
  if (!path.isCallExpression()) return;

  if (isCreateCall(path, ctx)) {
    transformCreateCall(path, ctx, ds);
    return;
  }
  if (resolveDesignAccess(path.get('callee'), ctx, 'patterns') != null) {
    transformPatternCall(path, ctx, ds);
    return;
  }
  const callee = path.get('callee');
  if (
    (callee.isMemberExpression() || callee.isOptionalMemberExpression?.()) &&
    resolveDesignAccess(callee.get('object'), ctx, 'patterns') != null
  ) {
    reject(
      ctx,
      Codes.NON_STATIC_VALUE,
      `A pattern name must be static. Choose ${Object.keys(
        patternCatalogOf(ds.registry),
      )
        .join(', ')
        .replace(/, (?=\w+$)/, ' or ')}.`,
      callee,
      'patterns.static-name',
      { problem: 'dynamic-name' },
    );
    return;
  }
  if (resolveDesignAccess(path.get('callee'), ctx, 'recipes') != null) {
    transformRecipeCall(path, ctx, ds);
    return;
  }
  if (isPropsCall(path, ctx)) {
    transformPropsCall(path, ctx, programPath);
  }
}

/** Second pass: no `token()` call may survive into the emitted JS. */
export function transformResidualTokens({ path, ctx, ds }) {
  if (ctx.diags.length > 0) return;
  if (isTokenHelperCall(path, ctx)) {
    lowerHoistedTokenCall(path, ctx, ds);
  }
}

export { lineOnly };
