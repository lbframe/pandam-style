/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - recognition and static evaluation of usages (ARC-06, D-02).
 *
 * Principle: a call is recognized only when its *binding* and its *module* are
 * truthful. A textual name is never compared. A local helper named `token`, a
 * `var(--...)` string, or an object imitating an internal reference therefore
 * gains no trust.
 *
 * Evaluation is static (D-02): literals, local constants, spreads, statically
 * computable property keys, and TypeScript forms (`as any`, `satisfies`, `!`)
 * are folded. Everything else yields `PMS_NON_STATIC_VALUE` - never a silent
 * acceptance.
 */

import path from 'node:path';
import { evaluateStaticExpression } from './static-evaluator';
import { diagnostic, Codes } from '../../protocol/diagnostics';
import { isPackageStylesheet } from '../../design-system/policy/stylesheets';
import { mintTokenRef } from '../../design-system/tokens/ref';
import {
  isStylesheetRequest,
  MAX_BEYOND_PATH,
  MAX_RELAY_DEPTH,
  packageFault,
  resolveDesignSystemModule,
  resolveRelativeFile,
  relayExportMap,
  STYLESHEET_LANGUAGES,
} from '../../project/graph/resolution';

/** Export names the generated design-system module must provide. */
export const REQUIRED_HELPERS = [
  'create',
  'token',
  'recipes',
  'themes',
  'props',
  'patterns',
];

// Exports a generated module has only when its definition asks for them.
const OPTIONAL_HELPERS = ['markers'];

// The entity kinds each design-system export gives access to. `create` and
// `props` name none. The compiler resolves no read of the manifest.
const ENTITY_KINDS = ['token', 'recipe', 'theme', 'pattern'];
const ENTITY_KINDS_OF_EXPORT = new Map([
  ['token', ['token']],
  ['recipes', ['recipe']],
  ['themes', ['theme']],
  ['patterns', ['pattern']],
  ['manifest', ENTITY_KINDS],
]);

const FORBIDDEN_IMPORT_PATTERNS = [
  { test: (s) => s === '@stylexjs/stylex', reason: 'upstream-stylex-entry' },
  {
    test: (s) => s.startsWith('@stylexjs/stylex/'),
    reason: 'stylex-private-subpath',
  },
  { test: (s) => s === '@stylexjs/atoms', reason: 'stylex-atoms-entry' },
  {
    test: (s) =>
      s === '@stylexjs/babel-plugin' || s.startsWith('@stylexjs/babel-plugin/'),
    reason: 'compiler-entry',
  },
  {
    test: (s) => s === '@pandacss/dev-runtime' || s.startsWith('@pandacss/'),
    reason: 'panda-engine',
  },
  {
    test: (s) => /(^|\/)pandamstyle\/(token|policy|registry|compiler)$/.test(s),
    reason: 'pandamstyle-private-subpath',
  },
];

// A query can also ask another file for its styles: `./x.vue?type=style&lang=scss`.
const STYLE_QUERY_RE = new RegExp(`\\?.*\\b(?:${STYLESHEET_LANGUAGES})\\b`);
const isStyleRequest = (request) =>
  isStylesheetRequest(request) || STYLE_QUERY_RE.test(request);

export const FAIL = Symbol('pandamstyle.evalFail');

export function originKey(ns, prop, cond) {
  return JSON.stringify([ns, prop, cond ?? null]);
}

function locationOf(nodePath, ctx) {
  const node = nodePath?.node;
  if (node?.loc == null) {
    return {
      file: ctx.filename,
      line: null,
      column: null,
      role: ctx.role,
    };
  }
  return {
    file: ctx.filename,
    line: node.loc.start.line,
    column: node.loc.start.column + 1,
    role: ctx.role,
  };
}

function importedNameOf(specifier) {
  const imported = specifier.imported;
  if (imported == null) return null;
  return imported.type === 'Identifier' ? imported.name : imported.value;
}

/**
 * Builds the context of one covered file: role, recognized helpers
 * (BINDING -> design-system export), and boundary violations.
 *
 * Every map is keyed by a Babel `Binding`, never by a name. A name-keyed map
 * cannot tell a module-level import from a parameter that shadows it, and it
 * cannot tell a `const` from a `let` that is later reassigned.
 */
export function createUsageContext({
  state,
  pluginPass,
  filename,
  options = {},
  role = 'page',
}) {
  return {
    // `state` is a per-pass PandamStyle context for source identity;
    // `pluginPass` is the Babel PluginPass used for file metadata.
    state,
    pluginPass,
    filename,
    options,
    role,
    // Binding -> { exportName } for a named import of the design system, or
    // { namespace: true } for `import * as ds`.
    helperBindings: new Map(),
    // Binding -> entity kinds, for an import that is no helper but may still
    // give access to entities.
    unresolvedBindings: new Map(),
    pmsModule: null,
    pmsModulePath: null,
    diags: [],
    origins: new Map(),
    used: false,
    // Binding -> provenance descriptor, computed in pandamstyle/provenance.js.
    provenance: new Map(),
    // Binding -> true for a local constant whose value is a `props(...)` result.
    // Used by the JSX channel checks, so a spread of a renamed or shadowed
    // identifier is resolved through the binding and not through its spelling.
    propsResults: new Set(),
    // Binding -> 'create' for a local constant whose value is a `create()` result.
    createResults: new Set(),
    // Local dependency requests that could not be resolved statically.
    dynamicGaps: [],
    // The project session uses these semantic unit keys to invalidate only
    // compiled files whose transformed output or diagnostics can change.
    // They are populated by the same binding-resolved transform that consumes
    // the design system, so no host or parallel parser invents dependencies.
    semanticUnits: new Set(),
    semanticUseSites: new Map(),
    // Identifier nodes through which a semantic unit was resolved.
    resolvedReferences: new Set(),
    // Entity kinds this file can reach through a reference the compiler
    // accepted without resolving it to an entity.
    unresolvedKinds: new Set(),
  };
}

/**
 * Defines `key` as an own, enumerable data property. Plain assignment into an
 * object literal is not equivalent: `obj['__proto__'] = v` replaces the
 * prototype and drops the key, so a declaration named after an
 * `Object.prototype` member would vanish before validation.
 */
export function setOwnKey(target, key, value) {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
  return target;
}

/** `Object.assign` without its setter semantics: own keys only, each defined. */
export function assignOwn(target, source) {
  for (const key of Object.keys(source)) setOwnKey(target, key, source[key]);
  return target;
}

export function addSemanticUnit(ctx, unit, nodePath) {
  ctx.semanticUnits?.add(unit);
  if (nodePath != null) {
    const access = resolvePmsAccess(
      nodePath.isCallExpression() ? nodePath.get('callee') : nodePath,
      ctx,
    );
    if (access != null) ctx.resolvedReferences.add(access.reference);
  }
  const { start, end } = nodePath?.node ?? {};
  if (!Number.isInteger(start) || !Number.isInteger(end)) return;
  let sites = ctx.semanticUseSites.get(unit);
  if (sites == null) {
    sites = new Map();
    ctx.semanticUseSites.set(unit, sites);
  }
  // The evaluator may resolve the same authored token through several uses
  // of a local constant. Preserve its authored site once.
  sites.set(start, { start, end });
}

function pushDiag(ctx, diag) {
  ctx.diags.push(diag);
}

function importAnchor(stmt) {
  if (stmt.node.importKind === 'type' || stmt.node.importKind === 'typeof')
    return null;
  const bindings = stmt.node.specifiers
    .filter(
      (spec) => spec.importKind !== 'type' && spec.importKind !== 'typeof',
    )
    .map((spec) => spec.local.name);
  return bindings.length === 0 ? null : ['import', ...bindings];
}

/**
 * For a namespace, `members` holds the helpers. `otherKinds` holds the entity
 * kinds behind every other known name, and `unknownKinds` those behind any name
 * the relay may forward unseen.
 */
function helperOf(binding, namespaceChain = []) {
  if (binding?.kind === 'namespace') {
    const members = new Map();
    const otherKinds = new Map();
    const unknownKinds = new Set();
    for (const member of binding.members ?? []) {
      const helper = helperOf(member, [
        ...namespaceChain,
        ...(binding.chain ?? []),
      ]);
      if (helper != null) members.set(member.exported, helper);
      else
        otherKinds.set(
          member.exported,
          member.designSystem ? kindsOfExport(member.imported) : [],
        );
    }
    for (const { exported, designExports } of binding.unknown ?? []) {
      const kinds = designExports?.flatMap(kindsOfExport) ?? ENTITY_KINDS;
      if (exported == null) for (const kind of kinds) unknownKinds.add(kind);
      else
        otherKinds.set(exported, [
          ...(otherKinds.get(exported) ?? []),
          ...kinds,
        ]);
    }
    const helper = { namespace: true, members, otherKinds, unknownKinds };
    return members.size === 0 && entityKindsOf(helper).length === 0
      ? null
      : helper;
  }
  return binding?.designSystem === true &&
    (REQUIRED_HELPERS.includes(binding.imported) ||
      OPTIONAL_HELPERS.includes(binding.imported))
    ? {
        exportName: binding.imported,
        provenance: {
          ...binding,
          chain: [...new Set([...namespaceChain, ...binding.chain])],
        },
      }
    : null;
}

/**
 * The paths that the program reads from a binding, such as `['ds', 'create']`
 * for `ui.ds.create`, also through a destructuring or another name for it.
 */
function pathsReadFrom(binding, seen = new Set()) {
  if (binding == null || seen.has(binding)) return [];
  seen.add(binding);
  const nameOf = (key, computed) =>
    key?.type === 'StringLiteral' ? key.value : computed ? null : key?.name;
  const below = (pattern, scope) => {
    if (pattern?.type === 'AssignmentPattern') pattern = pattern.left;
    if (pattern?.type === 'Identifier')
      return [[], ...pathsReadFrom(scope.getBinding(pattern.name), seen)];
    if (pattern?.type !== 'ObjectPattern') return [[]];
    return pattern.properties.flatMap(({ key, computed, value }) => {
      const name = nameOf(key, computed);
      return name == null
        ? []
        : below(value, scope).map((rest) => [name, ...rest]);
    });
  };
  return binding.referencePaths.flatMap((reference) => {
    const names = [];
    let at = reference;
    for (; ; at = at.parentPath) {
      const { node, parent } = at;
      if (parent.type.startsWith('TS') && parent.expression === node) continue;
      if (!/^(Optional)?MemberExpression$/.test(parent.type)) break;
      if (parent.object !== node) break;
      const name = nameOf(parent.property, parent.computed);
      if (name == null) break;
      names.push(name);
    }
    const { node, parent, scope } = at;
    const rest =
      parent.type === 'VariableDeclarator' && parent.init === node
        ? below(parent.id, scope)
        : [[]];
    return rest.map((path_) => [...names, ...path_]);
  });
}

/**
 * What the page reads and `maxRelayDepth` hides: the shortest path that the
 * relay does not have, with the modules on its way to the design system.
 */
function readBeyondDepth(resolved, paths) {
  const found = new Map();
  for (const read of paths) {
    let members = resolved.exportsOfRelay ?? [];
    const known = read.findIndex((name) => {
      const member = members?.find(({ exported }) => exported === name);
      if (member == null) return members != null;
      members = member.kind === 'namespace' ? member.members : null;
      return false;
    });
    if (known === -1) continue;
    const missing = read.slice(0, known + 1);
    const startsWith = (one, other) =>
      other.every((name, index) => one[index] === name);
    const entry = (resolved.beyondDepth ?? []).find(
      ({ path: far }) =>
        startsWith(far, missing) ||
        (far.length === MAX_BEYOND_PATH && startsWith(missing, far)),
    );
    if (entry != null)
      found.set(missing.join('.'), { ...entry, exported: missing.join('.') });
  }
  return [...found.values()];
}

/**
 * A helper behind more modules than `maxRelayDepth` lets the compiler read
 * (#558): its calls would stay in the page and throw when it runs.
 */
function refuseBeyondDepth(stmt, { exported, chain }, local, ctx) {
  const source = stmt.node.source.value;
  const limit = ctx.options.engineOptions?.maxRelayDepth ?? MAX_RELAY_DEPTH;
  const names = chain.map((module) => {
    const name = path
      .relative(path.dirname(ctx.filename), module)
      .split(path.sep)
      .join('/');
    return name.startsWith('.') ? name : `./${name}`;
  });
  const distance = chain.length - 1;
  const shown =
    names.length > 4 ? [...names.slice(0, 2), '...', names.at(-1)] : names;
  pushDiag(
    ctx,
    diagnostic({
      code: Codes.COVERAGE_GAP,
      phase: 'imports',
      message:
        `"${exported}" of "${source}" comes from the design system, ${distance} modules further ` +
        `(${shown.join(' -> ')}). ` +
        (distance > limit
          ? `The compiler follows \`engineOptions.maxRelayDepth\` (${limit})`
          : `An \`export *\` on this way has a chain longer than \`engineOptions.maxRelayDepth\` (${limit}), ` +
            'and it could give the same name') +
        ', so the styles would not be compiled. Import it from a nearer module, ' +
        `or set the option to at least ${Math.max(distance, limit + 1)}.`,
      source: locationOf(stmt, ctx),
      rule: 'coverage.relay-depth',
      anchorPath: importAnchor(stmt),
      context: { source, exported, local, maxRelayDepth: limit, chain: names },
    }),
  );
}

/** The module object of a resolved request, as a forwarded namespace. */
function namespaceOf(resolved) {
  return {
    kind: 'namespace',
    members: [...relayExportMap(resolved).values()],
    unknown: resolved?.unknownExports,
  };
}

/** Reads the program imports and classifies every source. */
export function readModuleFacts(programPath, ctx) {
  readStaticModuleFacts(programPath, ctx);
  readDynamicModuleFacts(programPath, ctx);
}

/**
 * #580: an import for its effect of a stylesheet that the definition names, from
 * another package (#622).
 */
function isApproved(source, stmt, ctx) {
  if (!isPackageStylesheet(source)) return false;
  addSemanticUnit(ctx, 'stylesheets');
  return (
    stmt.node.specifiers.length === 0 &&
    ctx.options.designSystem?.registry?.approvedStylesheets?.includes(
      source,
    ) === true &&
    packageFault(ctx.filename, source) === null
  );
}

/** What a page does about the stylesheet of a package, in the words of its fault. */
const PACKAGE_STYLESHEET = {
  own: (name) =>
    `"${name}" is a stylesheet of the project itself, and \`approvedStylesheets\` ` +
    'admits only those of other packages. Write the styles with `create`, or ' +
    'import it in a file outside the roots.',
  missing: (name) =>
    `"${name}" is no stylesheet of an installed package: no \`node_modules\` of ` +
    'the page or above it has the package. `approvedStylesheets` admits no alias ' +
    'of the bundler. Install the package, or import the file outside the roots.',
  unapproved: (name) =>
    `Unapproved stylesheet of a package: "${name}". If the project ` +
    'accepts it, the author of the definition adds the name to ' +
    '`approvedStylesheets`, and the page writes ' +
    `\`import '${name}';\` without a binding.`,
};

function refuseStylesheet(stmt, source, form, anchorPath, ctx) {
  const message = isPackageStylesheet(source)
    ? PACKAGE_STYLESHEET[packageFault(ctx.filename, source) ?? 'unapproved'](
        source,
      )
    : `Unapproved local stylesheet: "${source}". PandamStyle CSS is ` +
      'static and extracted by the build.';
  pushDiag(
    ctx,
    diagnostic({
      code: Codes.FORBIDDEN_STYLE_CHANNEL,
      phase: 'imports',
      message,
      source: locationOf(stmt, ctx),
      rule: 'profile.closed.style-channel',
      anchorPath,
      context: { source, form },
    }),
  );
}

/** Engine entries and style libraries, forbidden in the closed profile. */
function refuseForbiddenModule(stmt, source, anchorPath, ctx) {
  const pattern = FORBIDDEN_IMPORT_PATTERNS.find(({ test }) => test(source));
  if (pattern == null) return;
  pushDiag(
    ctx,
    diagnostic({
      code: Codes.FORBIDDEN_IMPORT,
      phase: 'imports',
      message:
        `Import forbidden in the closed profile: "${source}" ` +
        `(${pattern.reason}). Styles must go through the PandamStyle exports.`,
      source: locationOf(stmt, ctx),
      rule: 'profile.closed.imports',
      anchorPath,
      context: { source, reason: pattern.reason },
    }),
  );
}

/**
 * `export ... from` loads its module too, so it takes no stylesheet (#620) and
 * no style library (#625).
 */
function readReexport(stmt, ctx) {
  const { source, exportKind } = stmt.node;
  if (source == null || exportKind === 'type') return;
  refuseForbiddenModule(stmt, source.value, null, ctx);
  if (isStyleRequest(source.value))
    refuseStylesheet(stmt, source.value, 'export', null, ctx);
}

/** Reads the static requests without walking the AST for dynamic ones. */
export function readStaticModuleFacts(programPath, ctx) {
  for (const stmt of programPath.get('body')) {
    if (!stmt.isImportDeclaration()) {
      readReexport(stmt, ctx);
      continue;
    }
    const source = stmt.node.source.value;

    if (stmt.node.importKind === 'type' || stmt.node.importKind === 'typeof') {
      continue;
    }

    // 1. Design system, directly or through an intermediate re-export.
    const resolved = resolveDesignSystemModule(ctx.filename, source, {
      maxDepth: ctx.options.engineOptions?.maxRelayDepth,
    });
    if (resolved?.artifactMismatch?.length > 0) {
      pushDiag(
        ctx,
        diagnostic({
          code: Codes.GENERATED_ARTIFACT_MISMATCH,
          phase: 'imports',
          message:
            `Generated design-system metadata in "${source}" is not owned by this compiler session. ` +
            'Import the generated artifact from the configured design-system output.',
          source: locationOf(stmt, ctx),
          rule: 'provenance.generated-artifact',
          context: {
            source,
            modules: resolved.artifactMismatch.map(
              (artifact) => artifact.modulePath,
            ),
          },
        }),
      );
      continue;
    }
    if (resolved != null) {
      const reached = resolved.modulePath != null;
      if (reached) {
        ctx.pmsModule = resolved;
        ctx.pmsModulePath = resolved.modulePath;
      }
      const forwarded = namespaceOf(resolved);
      const relay = relayExportMap(resolved);
      for (const spec of stmt.node.specifiers) {
        if (spec.importKind === 'type' || spec.importKind === 'typeof')
          continue;
        const exported =
          spec.type === 'ImportDefaultSpecifier'
            ? 'default'
            : importedNameOf(spec);
        const descriptor =
          spec.type === 'ImportNamespaceSpecifier'
            ? forwarded
            : relay.get(exported);
        const helper = helperOf(descriptor);
        const binding = stmt.scope?.getBinding(spec.local.name) ?? null;
        if (binding != null && helper != null)
          ctx.helperBindings.set(binding, helper);
        else if (binding != null && exported != null)
          ctx.unresolvedBindings.set(
            binding,
            kindsOfOtherName(helperOf(forwarded), exported),
          );
        const isNamespace = spec.type === 'ImportNamespaceSpecifier';
        const read =
          resolved.beyondDepth?.length > 0 ? pathsReadFrom(binding) : [];
        const beyond = readBeyondDepth(
          resolved,
          isNamespace ? read : [[], ...read].map((rest) => [exported, ...rest]),
        );
        for (const entry of beyond)
          refuseBeyondDepth(stmt, entry, spec.local.name, ctx);
        if (
          reached &&
          descriptor == null &&
          exported != null &&
          beyond.length === 0
        ) {
          pushDiag(
            ctx,
            diagnostic({
              code: Codes.FORBIDDEN_IMPORT,
              phase: 'imports',
              message: `No unambiguous export "${exported}" is forwarded by "${source}".`,
              source: locationOf(stmt, ctx),
              rule: 'module.forwarding',
              anchorPath: importAnchor(stmt),
              context: {
                source,
                exported,
                local: spec.local.name,
                reason: 'missing-or-ambiguous-export',
                forwardingIssues: resolved.issues,
                repairShape:
                  'Import an explicitly forwarded binding or repair the relay export.',
              },
            }),
          );
        }
      }
      if (reached) continue;
    }

    // 2. Engine entries and style channels forbidden in the closed profile.
    refuseForbiddenModule(stmt, source, importAnchor(stmt), ctx);
    if (isStyleRequest(source) && !isApproved(source, stmt, ctx))
      refuseStylesheet(stmt, source, 'import', importAnchor(stmt), ctx);

    // 3. A local import from a covered root must resolve, or it is a gap.
    //    Stylesheets were already reported above as a style channel.
    if (source.startsWith('.') && !isStyleRequest(source)) {
      const target = resolveRelativeFile(ctx.filename, source);
      if (target == null) {
        pushDiag(
          ctx,
          diagnostic({
            code: Codes.COVERAGE_GAP,
            phase: 'imports',
            message: `Unresolved local import from a covered root: "${source}".`,
            source: locationOf(stmt, ctx),
            rule: 'coverage.local-imports',
            context: { source },
          }),
        );
      }
    }
  }
}

/**
 * The P0 decision about `import(...)` and `require(...)`, stated explicitly so
 * a dynamic edge is never ignored silently.
 *
 * P0 is a closed profile with a static module graph, so:
 *
 *  - a dynamic request with a LITERAL local specifier is a normal local edge:
 *    the coverage graph follows it and the target is analysed;
 *  - a dynamic request with a NON-static specifier cannot be resolved, so the
 *    module it will load is unknown. That is a coverage gap, not a detail: it
 *    fails with PMS_COVERAGE_GAP rather than being dropped;
 *  - a dynamic request for a PACKAGE is not a local edge, so it is not part of
 *    the local coverage contract. A literal one is still checked against the
 *    forbidden-import table, so `await import('@pandamstyle/dev-runtime')`
 *    cannot reach the engine by the back door.
 */
export function readDynamicModuleFacts(
  programPath,
  ctx,
  additionalVisitors = {},
) {
  programPath.traverse({
    ...additionalVisitors,
    // @babel/parser models a dynamic import as CallExpression with an `Import`
    // callee; ESTree uses ImportExpression. Both are visited, because a shape
    // this pass does not recognise is a dynamic edge nobody checked.
    ImportExpression(nodePath) {
      checkDynamicRequest(nodePath, nodePath.get('source'), 'import()', ctx);
    },
    CallExpression(nodePath) {
      const calleeNode = nodePath.node.callee;
      if (calleeNode != null && calleeNode.type === 'Import') {
        const arg = nodePath.get('arguments')[0] ?? null;
        checkDynamicRequest(nodePath, arg, 'import()', ctx);
        return;
      }
      if (isGlobOfVite(calleeNode)) {
        refuseGlobOfStylesheets(nodePath, ctx);
        return;
      }
      const callee = nodePath.get('callee');
      if (!callee.isIdentifier?.() || callee.node.name !== 'require') return;
      // Only a global, unbound `require` is the CommonJS form; a local
      // `require` binding is ordinary application code.
      if (nodePath.scope.getBinding('require') != null) return;
      const args = nodePath.get('arguments');
      checkDynamicRequest(nodePath, args[0] ?? null, 'require()', ctx);
    },
  });
}

// `import.meta` and `new.target` are the only two meta properties.
const isGlobOfVite = (callee) =>
  callee?.type === 'MemberExpression' &&
  callee.object.type === 'MetaProperty' &&
  callee.object.property.name === 'meta' &&
  (callee.property.name ?? callee.property.value) === 'glob';

// `{a,b}`, `@(a|b)` and `[ab]`, without another group in them.
const GLOB_GROUP = /\{([^{}]*)\}|[@+?*]\(([^()]*)\)|\[([^\][!^-][^\][-]*)\]/g;
// Text with a dot or a slash that no open group holds: it has the extension.
const GLOB_END = /^[^{}()[\]|,]*[./][^{}()[\]|,]*$/;
const MAX_GLOB_FORMS = 1000;

/**
 * Whether the text of a pattern says that it takes stylesheets: `*.s[ac]ss`. The
 * end decides, so the last group is opened first, and none before the extension.
 * A pattern with more forms than the limit is taken for one of stylesheets,
 * because nothing says that it is not (#631).
 */
function takesStylesheets(pattern) {
  const forms = [pattern];
  for (let seen = 1; forms.length > 0; ) {
    const form = forms.pop();
    const group = [...form.matchAll(GLOB_GROUP)].at(-1);
    const rest = group && form.slice(group.index + group[0].length);
    if (group == null || GLOB_END.test(rest)) {
      if (isStylesheetRequest(form)) return true;
      continue;
    }
    const [, braces, list, letters] = group;
    for (const choice of braces?.split(',') ?? list?.split('|') ?? letters) {
      seen += 1;
      if (seen > MAX_GLOB_FORMS) return true;
      forms.push(form.slice(0, group.index) + choice + rest);
    }
  }
  return false;
}

/**
 * `import.meta.glob('./*.css')` loads each stylesheet that it finds (#625). A
 * pattern without an extension, such as `./themes/*`, says nothing of styles.
 */
function refuseGlobOfStylesheets(nodePath, ctx) {
  const argument = nodePath.node.arguments[0];
  const patterns =
    argument?.type === 'ArrayExpression' ? argument.elements : [argument];
  for (const pattern of patterns) {
    const source =
      pattern?.type === 'StringLiteral'
        ? pattern.value
        : pattern?.type === 'TemplateLiteral' && pattern.quasis.length === 1
          ? pattern.quasis[0].value.cooked
          : null;
    if (source == null || source.startsWith('!') || !takesStylesheets(source))
      continue;
    pushDiag(
      ctx,
      diagnostic({
        code: Codes.FORBIDDEN_STYLE_CHANNEL,
        phase: 'imports',
        message: `Unapproved stylesheets: "${source}", reached through import.meta.glob().`,
        source: locationOf(nodePath, ctx),
        rule: 'profile.closed.style-channel',
        context: { source, form: 'import.meta.glob()' },
      }),
    );
    return;
  }
}

function checkDynamicRequest(nodePath, argPath, form, ctx) {
  if (argPath == null || argPath.node == null) {
    pushDiag(
      ctx,
      diagnostic({
        code: Codes.COVERAGE_GAP,
        phase: 'imports',
        message: `${form} without a request: the module it will load is unknown.`,
        source: locationOf(nodePath, ctx),
        rule: 'coverage.dynamic-modules',
        context: { form },
      }),
    );
    return;
  }

  const literal = staticStringLiteral(argPath);
  if (literal == null) {
    if (
      argPath.isTemplateLiteral?.() &&
      argPath.node.expressions.length === 0
    ) {
      // A quasi-static template is still resolvable.
      const value = argPath.node.quasis[0]?.value?.cooked;
      if (typeof value === 'string') {
        checkDynamicLiteral(nodePath, value, form, ctx);
        return;
      }
    }
    const gap = { form, file: ctx.filename, request: '<computed>' };
    ctx.dynamicGaps.push(gap);
    pushDiag(
      ctx,
      diagnostic({
        code: Codes.COVERAGE_GAP,
        phase: 'imports',
        message:
          `${form} with a request that is not a static string. P0 supports a ` +
          'static module graph only, so a computed request would load an ' +
          'unknown, unanalysed module.',
        source: locationOf(argPath, ctx),
        rule: 'coverage.dynamic-modules',
        context: { form },
      }),
    );
    return;
  }
  checkDynamicLiteral(nodePath, literal, form, ctx);
}

function checkDynamicLiteral(nodePath, request, form, ctx) {
  // The module object stays a runtime value, so no use of it is resolved.
  const resolved = resolveDesignSystemModule(ctx.filename, request, {
    maxDepth: ctx.options.engineOptions?.maxRelayDepth,
  });
  const helper = helperOf(namespaceOf(resolved));
  for (const kind of entityKindsOf(helper)) ctx.unresolvedKinds.add(kind);

  // The same closed-profile rules as a static import apply to a literal
  // dynamic request: the back door is the problem, not the syntax.
  for (const pattern of FORBIDDEN_IMPORT_PATTERNS) {
    if (pattern.test(request)) {
      pushDiag(
        ctx,
        diagnostic({
          code: Codes.FORBIDDEN_IMPORT,
          phase: 'imports',
          message:
            `Import forbidden in the closed profile: "${request}" ` +
            `(${pattern.reason}), reached through ${form}. Styles must go ` +
            'through the PandamStyle exports.',
          source: locationOf(nodePath, ctx),
          rule: 'profile.closed.imports',
          context: { source: request, reason: pattern.reason, form },
        }),
      );
      return;
    }
  }
  if (isStyleRequest(request)) {
    pushDiag(
      ctx,
      diagnostic({
        code: Codes.FORBIDDEN_STYLE_CHANNEL,
        phase: 'imports',
        message: `Unapproved local stylesheet: "${request}", reached through ${form}.`,
        source: locationOf(nodePath, ctx),
        rule: 'profile.closed.style-channel',
        context: { source: request, form },
      }),
    );
    return;
  }
  if (
    request.startsWith('.') &&
    resolveRelativeFile(ctx.filename, request) == null
  ) {
    pushDiag(
      ctx,
      diagnostic({
        code: Codes.COVERAGE_GAP,
        phase: 'imports',
        message: `Unresolved local ${form} from a covered root: "${request}".`,
        source: locationOf(nodePath, ctx),
        rule: 'coverage.dynamic-modules',
        context: { request, form },
      }),
    );
  }
}

function staticStringLiteral(nodePath) {
  if (nodePath.isStringLiteral?.()) return nodePath.node.value;
  return null;
}

/** Does this covered file reach the design system (directly or via a relay)? */
export function usesDesignSystem(ctx) {
  return ctx.pmsModule != null;
}

function staticPropertyName(nodePath) {
  const node = nodePath.node;
  if (node.computed) {
    const key = node.property;
    if (key.type === 'StringLiteral') return key.value;
    if (key.type === 'NumericLiteral') return String(key.value);
    return null;
  }
  const prop = node.property;
  if (prop == null) return null;
  if (prop.type === 'Identifier') return prop.name;
  if (prop.type === 'StringLiteral') return prop.value;
  return null;
}

/**
 * Resolves an expression to an export path of the design system.
 * `recipes.button` -> { exportPath: ['recipes','button'] }
 *
 * A bare identifier is only recognized when its BINDING is a recognized import.
 * A parameter, a function parameter shadowing the import, or a local variable
 * with the same spelling resolves to a different Binding and is therefore not
 * recognized: a name never confers trust.
 *
 * `reference` is the identifier node the expression starts from. For an alias
 * it is the use of the alias, not the import it leads to.
 */
export function resolvePmsAccess(nodePath, ctx, seenAliases = new Set()) {
  if (nodePath == null) return null;
  if (nodePath.isIdentifier()) {
    const binding = nodePath.scope?.getBinding(nodePath.node.name) ?? null;
    if (binding == null) return null;
    const helper = ctx.helperBindings.get(binding);
    if (helper == null) {
      // A const alias keeps the authority of the authenticated binding it
      // directly names. Resolve by Babel Binding identity and initializer; a
      // matching spelling, mutable `let`, or reassigned alias proves nothing.
      if (
        binding.kind !== 'const' ||
        binding.constantViolations.length > 0 ||
        seenAliases.has(binding)
      ) {
        return null;
      }
      const bindingPath = binding.path;
      if (
        bindingPath == null ||
        !bindingPath.isVariableDeclarator() ||
        bindingPath.node.id.type !== 'Identifier'
      ) {
        return null;
      }
      const init = bindingPath.get('init');
      if (init == null || init.node == null) return null;
      seenAliases.add(binding);
      const alias = resolvePmsAccess(init, ctx, seenAliases);
      seenAliases.delete(binding);
      if (alias == null) return null;
      return { ...alias, binding, reference: nodePath.node };
    }
    const reference = nodePath.node;
    if (helper.namespace === true)
      return { exportPath: [], binding, namespace: helper, reference };
    return { exportPath: [helper.exportName], binding, reference };
  }
  if (
    nodePath.isTSAsExpression() ||
    nodePath.isTSSatisfiesExpression?.() ||
    nodePath.isTSNonNullExpression?.() ||
    nodePath.isTypeCastExpression?.()
  ) {
    return resolvePmsAccess(nodePath.get('expression'), ctx, seenAliases);
  }
  if (
    nodePath.isMemberExpression() ||
    nodePath.isOptionalMemberExpression?.()
  ) {
    const objectAccess = resolvePmsAccess(
      nodePath.get('object'),
      ctx,
      seenAliases,
    );
    if (objectAccess == null) return null;
    const prop = staticPropertyName(nodePath);
    if (prop == null) return null;
    const { reference } = objectAccess;
    if (objectAccess.exportPath.length === 0) {
      const helper = objectAccess.namespace?.members.get(prop);
      if (helper == null) return null;
      return helper.namespace
        ? { exportPath: [], namespace: helper, reference }
        : { exportPath: [helper.exportName], reference };
    }
    return { exportPath: [...objectAccess.exportPath, prop], reference };
  }
  return null;
}

function kindsOfExport(name) {
  return ENTITY_KINDS_OF_EXPORT.get(name) ?? [];
}

/** Entity kinds reachable from a helper, or from every name of a namespace. */
function entityKindsOf(helper) {
  if (helper == null) return [];
  if (helper.members == null) return kindsOfExport(helper.exportName);
  return [
    ...[...helper.members.values()].flatMap(entityKindsOf),
    ...[...helper.otherKinds.values()].flat(),
    ...helper.unknownKinds,
  ];
}

/** Entity kinds behind one name of a namespace that is no helper. */
function kindsOfOtherName(namespace, name) {
  return (
    namespace?.otherKinds.get(name) ?? [...(namespace?.unknownKinds ?? [])]
  );
}

/** `typeof recipes.button` in a type and `export type` are erased. */
function isTypeOnlyReference(ref) {
  let parent = ref.parentPath;
  while (parent?.isTSQualifiedName()) parent = parent.parentPath;
  return (
    parent?.isTSTypeQuery() === true ||
    (parent?.isExportSpecifier() === true &&
      (parent.node.exportKind === 'type' ||
        parent.parent.exportKind === 'type'))
  );
}

/**
 * Lists every reference to a design-system binding. It must run before the
 * transform, which replaces the nodes it resolves.
 */
export function collectDesignReferences(ctx) {
  const referencesOf = (binding, bindingKinds) =>
    binding.referencePaths
      .filter((ref) => !isTypeOnlyReference(ref))
      .map((ref) => {
        // Follow the longest access the resolver recognizes from here.
        let access = resolvePmsAccess(ref, ctx);
        let kinds = bindingKinds;
        let top = ref;
        for (;;) {
          if (access != null)
            kinds = entityKindsOf(
              access.namespace ?? { exportName: access.exportPath[0] },
            );
          const next = resolvePmsAccess(top.parentPath, ctx);
          if (next == null || next.reference !== ref.node) break;
          access = next;
          top = top.parentPath;
        }
        const parent = top.parentPath;
        if (
          access?.namespace != null &&
          (parent.isMemberExpression() ||
            parent.isOptionalMemberExpression()) &&
          staticPropertyName(parent) != null
        ) {
          // A static name outside the helpers, such as `ds.manifest`.
          kinds = kindsOfOtherName(
            access.namespace,
            staticPropertyName(parent),
          );
        }
        let uses = null;
        if (parent.isVariableDeclarator() && parent.node.init === top.node) {
          const id = parent.get('id');
          // The resolver decides whether this declaration is an alias.
          if (id.isIdentifier() && resolvePmsAccess(id, ctx) != null)
            uses = referencesOf(id.scope.getBinding(id.node.name), kinds);
        }
        return { node: ref.node, kinds, uses };
      });
  return [
    ...[...ctx.helperBindings].flatMap(([binding, helper]) =>
      referencesOf(binding, entityKindsOf(helper)),
    ),
    ...[...ctx.unresolvedBindings].flatMap(([binding, kinds]) =>
      referencesOf(binding, kinds),
    ),
  ];
}

/**
 * Records the kinds of the references that the finished transform did not
 * resolve. An alias is as resolved as its uses; an unused one is not.
 */
export function recordUnresolvedReferences(references, ctx) {
  for (const { node, kinds, uses } of references) {
    if (ctx.resolvedReferences.has(node)) continue;
    if (uses?.length > 0) recordUnresolvedReferences(uses, ctx);
    else for (const kind of kinds) ctx.unresolvedKinds.add(kind);
  }
}

/**
 * A `token(...)` call is recognized by binding and module, whether the helper
 * was imported by name (`token`, or renamed) or reached through a namespace
 * import (`pms.token`).
 */
export function isTokenHelperCall(nodePath, ctx) {
  if (!nodePath.isCallExpression()) return false;
  const access = resolvePmsAccess(nodePath.get('callee'), ctx);
  return (
    access != null &&
    access.exportPath.length === 1 &&
    access.exportPath[0] === 'token'
  );
}

/** The top-level `const` or `let` whose whole value is this call. */
export function moduleCallBinding(callPath) {
  const declaration = callPath.parentPath;
  if (
    !declaration.isVariableDeclarator() ||
    declaration.node.init !== callPath.node ||
    !declaration.get('id').isIdentifier() ||
    !declaration.scope.path.isProgram() ||
    !['const', 'let'].includes(declaration.parentPath.node.kind)
  )
    return null;
  return declaration.node.id.name;
}

export function isCreateCall(nodePath, ctx) {
  if (!nodePath.isCallExpression()) return false;
  const access = resolvePmsAccess(nodePath.get('callee'), ctx);
  return (
    access != null &&
    access.exportPath.length === 1 &&
    access.exportPath[0] === 'create'
  );
}

export function isPropsCall(nodePath, ctx) {
  if (!nodePath.isCallExpression()) return false;
  const access = resolvePmsAccess(nodePath.get('callee'), ctx);
  return (
    access != null &&
    access.exportPath.length === 1 &&
    access.exportPath[0] === 'props'
  );
}

/** `recipes.button(...)` -> ['recipes','button']; `themes.light` -> ['themes','light'] */
export function resolveDesignAccess(nodePath, ctx, root) {
  const access = resolvePmsAccess(nodePath, ctx);
  if (access == null) return null;
  if (access.exportPath.length >= 1 && access.exportPath[0] === root) {
    return access.exportPath;
  }
  return null;
}

/** Folding delegated to the PandamStyle-owned static evaluator. */
function forkEvaluate(nodePath, ctx) {
  return evaluateStaticExpression(nodePath, ctx.state);
}

/** `problem` is the closed class of `reason`, which is prose. */
function nonStatic(ctx, nodePath, problem, reason) {
  pushDiag(
    ctx,
    diagnostic({
      code: Codes.NON_STATIC_VALUE,
      phase: 'evaluation',
      message:
        `Value not statically resolvable${reason ? ` (${reason})` : ''}. ` +
        'P0 does not evaluate arbitrary JavaScript: declare a literal, a local ' +
        'constant, or a token reference.',
      source: locationOf(nodePath, ctx),
      rule: 'static-resolution',
      context: { problem, reason: reason ?? null },
    }),
  );
  return FAIL;
}

/**
 * Statically evaluates a declaration value.
 * Returns the value, or `FAIL` after pushing a diagnostic.
 */
export function evaluateValue(nodePath, ctx, origin = null, mode = 'value') {
  if (nodePath == null || nodePath.node == null) {
    return nonStatic(ctx, ctx.state.file.path, 'missing-value', 'missing');
  }

  // `x as any`, `x satisfies T`, `x!`, `(x)`: transparent folding.
  if (
    nodePath.isTSAsExpression() ||
    nodePath.isTSSatisfiesExpression?.() ||
    nodePath.isTypeCastExpression?.() ||
    nodePath.isTSNonNullExpression?.() ||
    nodePath.isTSInstantiationExpression?.() ||
    nodePath.isParenthesizedExpression()
  ) {
    return evaluateValue(nodePath.get('expression'), ctx, origin);
  }

  if (isTokenHelperCall(nodePath, ctx)) {
    const args = nodePath.get('arguments');
    if (args.length !== 1) {
      return nonStatic(
        ctx,
        nodePath,
        'argument-count',
        'token() takes exactly one argument',
      );
    }
    const argRes = forkEvaluate(args[0], ctx);
    if (
      !argRes.confident ||
      typeof argRes.value !== 'string' ||
      argRes.value === ''
    ) {
      return nonStatic(
        ctx,
        args[0],
        'token-path-not-static',
        'token() expects a static token path',
      );
    }
    if (origin != null) ctx.origins.set(origin, locationOf(args[0], ctx));
    addSemanticUnit(ctx, `token:${argRes.value}`, nodePath);
    addSemanticUnit(ctx, 'runtime-identity');
    return mintTokenRef(argRes.value);
  }

  // Member access over a statically resolvable local constant, e.g.
  // `SPACING.md` where `const SPACING = { md: token('spacing.md') }`.
  // Resolved here because the fork's evaluator cannot fold a token() call.
  if (
    nodePath.isMemberExpression() ||
    nodePath.isOptionalMemberExpression?.()
  ) {
    const objectValue = evaluateValue(
      nodePath.get('object'),
      ctx,
      null,
      'value',
    );
    if (objectValue === FAIL) return FAIL;
    const prop = staticPropertyName(nodePath);
    if (prop == null) {
      return nonStatic(
        ctx,
        nodePath,
        'computed-member',
        'computed member key is not resolvable',
      );
    }
    if (
      objectValue === null ||
      typeof objectValue !== 'object' ||
      Array.isArray(objectValue)
    ) {
      return nonStatic(
        ctx,
        nodePath,
        'member-of-non-object',
        'member access on a non-object value',
      );
    }
    if (!Object.prototype.hasOwnProperty.call(objectValue, prop)) {
      return nonStatic(
        ctx,
        nodePath,
        'undefined-property',
        `property "${prop}" is not defined`,
      );
    }
    if (origin != null) ctx.origins.set(origin, locationOf(nodePath, ctx));
    return objectValue[prop];
  }

  if (nodePath.isObjectExpression()) {
    return evaluateObject(nodePath, ctx, origin, mode);
  }

  if (nodePath.isArrayExpression()) {
    const out = [];
    const elems = nodePath.get('elements');
    for (let i = 0; i < elems.length; i++) {
      const el = elems[i];
      if (el == null || el.node == null) {
        out.push(null);
        continue;
      }
      const v = evaluateValue(el, ctx, null);
      if (v === FAIL) return FAIL;
      out.push(v);
    }
    return out;
  }

  // Local constant: fold to its initializer, which lets
  // `const SPACING = token('spacing.md')` work.
  if (nodePath.isIdentifier()) {
    const name = nodePath.node.name;
    const binding = nodePath.scope?.getBinding(name);
    if (binding != null) {
      if (binding.constantViolations.length > 0) {
        return nonStatic(
          ctx,
          nodePath,
          'reassigned-binding',
          `binding "${name}" is reassigned`,
        );
      }
      const bp = binding.path;
      if (
        bp != null &&
        bp.isVariableDeclarator() &&
        bp.node.id.type === 'Identifier'
      ) {
        const init = bp.get('init');
        if (init == null || init.node == null) {
          return nonStatic(
            ctx,
            nodePath,
            'uninitialized-binding',
            `"${name}" is not initialized`,
          );
        }
        return evaluateValue(init, ctx, origin, 'value');
      }
    }
  }

  const res = forkEvaluate(nodePath, ctx);
  if (!res.confident) {
    return nonStatic(
      ctx,
      nodePath,
      'unsupported-expression',
      res.reason ?? 'expression is not constant',
    );
  }
  if (origin != null) ctx.origins.set(origin, locationOf(nodePath, ctx));
  return res.value;
}

/** Reads a property key from an ObjectProperty path (handles computed keys). */
export function staticKeyName(propPath, ctx) {
  if (propPath.node == null) return { ok: false };
  if (!propPath.node.computed) {
    const k = propPath.node.key;
    if (k == null) return { ok: false };
    if (k.type === 'Identifier') return { ok: true, name: k.name };
    if (k.type === 'StringLiteral') return { ok: true, name: k.value };
    if (k.type === 'NumericLiteral') return { ok: true, name: String(k.value) };
    return { ok: false };
  }
  const res = forkEvaluate(propPath.get('key'), ctx);
  if (!res.confident) return { ok: false };
  const v = res.value;
  if (typeof v === 'string' || typeof v === 'number') {
    return { ok: true, name: String(v) };
  }
  return { ok: false };
}

/**
 * Evaluates a declaration object, recording provenance per
 * `namespace / property / condition` path.
 */
function evaluateObject(nodePath, ctx, origin, mode = 'declaration') {
  const isDeclaration = mode === 'declaration';
  const out = {};
  for (const prop of nodePath.get('properties')) {
    if (prop.isObjectMethod() || prop.isClassMethod?.()) {
      return nonStatic(
        ctx,
        prop,
        'object-method',
        'object methods are not accepted in a declaration',
      );
    }
    if (prop.isSpreadElement()) {
      const v = evaluateValue(prop.get('argument'), ctx, null, 'value');
      if (v === FAIL) return FAIL;
      if (v === null || typeof v !== 'object' || Array.isArray(v)) {
        return nonStatic(
          ctx,
          prop,
          'spread-not-object',
          'the spread does not produce a declaration object',
        );
      }
      // The spread is folded: every value it carries passes through policy
      // again, so an alias or a spread never launders a value.
      assignOwn(out, v);
      continue;
    }
    if (!prop.isObjectProperty()) {
      return nonStatic(ctx, prop, 'property-form', 'unsupported property form');
    }
    const key = staticKeyName(prop, ctx);
    if (!key.ok) {
      if (isDeclaration) {
        return nonStatic(
          ctx,
          prop.get('key'),
          'computed-key',
          'property key is not resolvable',
        );
      }
      // In a VALUE position the object is opaque data, not a declaration. It
      // is kept as-is so the policy judges it: an object imitating an internal
      // reference carries no proof and is rejected as a raw value.
      const raw = evaluateValue(prop.get('value'), ctx, null, 'value');
      if (raw === FAIL) return FAIL;
      const keyNode = prop.node.key;
      if (keyNode.type === 'Identifier' && !prop.node.computed) {
        setOwnKey(out, keyNode.name, raw);
      } else {
        const evaluatedKey = forkEvaluate(prop.get('key'), ctx);
        if (evaluatedKey.confident) {
          setOwnKey(out, String(evaluatedKey.value), raw);
        } else {
          const sym = prop.node.key;
          if (sym.type === 'Identifier') setOwnKey(out, sym.name, raw);
        }
      }
      continue;
    }
    const nsName = ctx.currentNs ?? '';
    const value = evaluateValue(
      prop.get('value'),
      ctx,
      originKey(nsName, key.name, null),
      'value',
    );
    if (value === FAIL) return FAIL;
    setOwnKey(out, key.name, value);
  }
  if (origin != null) ctx.origins.set(origin, locationOf(nodePath, ctx));
  return out;
}

/**
 * Provenance of a declaration value, falling back to the closest known path.
 */
export function locateOrigin(ctx, ns, prop, cond) {
  const exact = ctx.origins.get(originKey(ns, prop, cond));
  if (exact != null) return exact;
  const byProp = ctx.origins.get(originKey(ns, prop, null));
  if (byProp != null) return byProp;
  return { file: ctx.filename, line: null, column: null, role: ctx.role };
}
