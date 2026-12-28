/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { parse } from '@babel/parser';
import babelTraverse from '@babel/traverse';
import { isValidIdentifier } from '@babel/types';
import { sameRevisionIdentity } from '../../protocol/identities.js';
import {
  applyCandidateEdits,
  isLogicalPath,
  prepareCandidateChanges,
} from '../../project/candidate/base.js';
import {
  CandidateInputError,
  hashCandidateBytes,
} from '../../project/candidate/identity.js';

const traverse = babelTraverse?.default ?? babelTraverse;
export const MAX_REPAIR_SOURCE_BYTES = 256 * 1024;
const MAX_REQUESTS = 32;
const MAX_VALUE_LENGTH = 1024;
const siteKinds = new Map([
  ['replace-with-value', 'declaration-value'],
  ['use-pattern-parameter-domain', 'pattern-argument'],
  ['use-declared-variant-value', 'variant-value'],
  ['replace-condition', 'condition-key'],
  ['use-declared-condition', 'condition-key'],
  ['use-declared-variant', 'variant-key'],
  ['use-declared-token', 'token-path'],
  ['use-token-of-category', 'token-path'],
  ['use-declared-slot', 'slot-name'],
  ['use-forwarded-binding', 'import-specifier'],
  ['remove-the-import', 'import-declaration'],
]);

/** The kind of node that a fix edits, or undefined for a fix without edit. */
export const siteKindOf = (fixKind) => siteKinds.get(fixKind);

const nextSteps = {
  'source-changed': 'refresh-diagnostics',
  'revision-mismatch': 'refresh-diagnostics',
  'choice-required': 'choose-candidate',
  'unvalidated-choice': 'inspect-diagnostic',
  'role-denied': 'request-extension',
};

function refused(reason) {
  return {
    status: 'refused',
    reason,
    next: [{ step: nextSteps[reason] ?? 'inspect-source' }],
  };
}

function rangeKey({ start, end, type }) {
  return `${start}:${end}:${type}`;
}

function readAst(source) {
  const tree = parse(source, {
    sourceType: 'module',
    plugins: ['jsx', 'typescript'],
  });
  const byRange = new Map();
  const identifiers = new Map();
  let quote = null;
  traverse(tree, {
    enter(path) {
      const { node } = path;
      const key = rangeKey(node);
      byRange.set(key, byRange.has(key) ? null : path);
      if (quote == null && path.isStringLiteral()) quote = source[node.start];
      if (path.isIdentifier() || path.isJSXIdentifier()) {
        const offsets = identifiers.get(node.name) ?? [];
        offsets.push(node.start);
        identifiers.set(node.name, offsets);
      }
    },
  });
  // An edit that adds quotes writes them as the file does.
  return { tree, byRange, identifiers, quote: quote ?? "'" };
}

function nameOf(node) {
  if (node?.type === 'Identifier') return node.name;
  if (node?.type === 'StringLiteral') return node.value;
}

function literalValue(node) {
  if (node?.type === 'NullLiteral') return null;
  if (
    node?.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument.type === 'NumericLiteral'
  ) {
    return -node.argument.value;
  }
  if (
    node?.type === 'StringLiteral' ||
    node?.type === 'NumericLiteral' ||
    node?.type === 'BooleanLiteral'
  ) {
    return node.value;
  }
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0)
    return node.quasis[0].value.cooked;
}

function literalText(value, quote) {
  if (typeof value === 'string') {
    const body = JSON.stringify(value).slice(1, -1);
    return quote === "'" ? `'${body.replaceAll("'", "\\'")}'` : `"${body}"`;
  }
  if (Object.is(value, -0)) return '-0';
  return String(value);
}

const quoteAt = (source, node, ast) =>
  ['"', "'"].includes(source[node.start]) ? source[node.start] : ast.quote;

// `as const` states nothing about the value that it follows.
function propertyValue(path) {
  const { parentPath } = path;
  const annotation =
    path.key === 'expression' && parentPath.isTSAsExpression()
      ? parentPath.node.typeAnnotation
      : null;
  return objectProperty(
    annotation?.type === 'TSTypeReference' &&
      annotation.typeName.name === 'const'
      ? parentPath
      : path,
    'value',
  );
}

function objectProperty(path, field) {
  return (
    path.key === field &&
    path.parentPath?.isObjectProperty({ computed: false, shorthand: false }) &&
    path.parentPath.parentPath.isObjectExpression()
  );
}

function tokenBinding(path) {
  if (!path.isStringLiteral() || !path.parentPath.isCallExpression())
    return null;
  const { arguments: args, callee } = path.parent;
  if (args.length !== 1 || args[0] !== path.node) return null;
  const namespace =
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    nameOf(callee.property) === 'token';
  const name = namespace
    ? callee.object.name
    : callee.type === 'Identifier'
      ? callee.name
      : null;
  if (name == null) return null;
  const bindingPath = path.scope.getBinding(name)?.path;
  if (
    bindingPath == null ||
    !bindingPath.parentPath?.isImportDeclaration() ||
    bindingPath.parent.importKind === 'type' ||
    bindingPath.node.importKind === 'type'
  ) {
    return null;
  }
  const matches = namespace
    ? bindingPath.isImportNamespaceSpecifier()
    : bindingPath.isImportSpecifier() &&
      nameOf(bindingPath.node.imported) === 'token';
  return matches ? bindingPath : null;
}

function replacement(path, text, type, verify) {
  return { start: path.node.start, end: path.node.end, text, type, verify };
}

function literalEdit(path, value, source, ast) {
  const previous = literalValue(path.node);
  if (
    previous === undefined ||
    !(
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'string' ||
      Number.isFinite(value)
    )
  ) {
    return 'unsupported-site';
  }
  if (Object.is(previous, value)) return 'no-change';
  const text = literalText(value, quoteAt(source, path.node, ast));
  const type =
    value === null
      ? 'NullLiteral'
      : typeof value === 'string'
        ? 'StringLiteral'
        : typeof value === 'boolean'
          ? 'BooleanLiteral'
          : text.startsWith('-')
            ? 'UnaryExpression'
            : 'NumericLiteral';
  return replacement(path, text, type, (result) =>
    Object.is(literalValue(result.node), value),
  );
}

function keyEdit(path, value, source, ast) {
  if (!objectProperty(path, 'key') || typeof value !== 'string')
    return 'unsupported-site';
  if (nameOf(path.node) === value) return 'no-change';
  if (value === '__proto__') return 'ambiguous-key';
  const uniqueKey = (key) =>
    key.parentPath.parent.properties.every(
      (property) =>
        property === key.parent ||
        (!property.computed &&
          nameOf(property.key) !== undefined &&
          nameOf(property.key) !== value),
    );
  if (!uniqueKey(path)) return 'ambiguous-key';
  // A name that is no identifier needs quotes that the key did not have.
  if (
    path.isStringLiteral() ||
    (path.isIdentifier() && !isValidIdentifier(value, false))
  )
    return replacement(
      path,
      literalText(value, quoteAt(source, path.node, ast)),
      'StringLiteral',
      (key) =>
        objectProperty(key, 'key') &&
        nameOf(key.node) === value &&
        uniqueKey(key),
    );
  if (!path.isIdentifier()) return 'unsupported-site';
  return replacement(
    path,
    value,
    'Identifier',
    (key) =>
      objectProperty(key, 'key') &&
      nameOf(key.node) === value &&
      uniqueKey(key),
  );
}

// Fix domains hold bare condition names. A block spells its name with a leading
// underscore, while a condition map uses the name itself. The producer states
// which one it read: the authored value cannot tell.
function conditionEdit(path, name, source, ast, form) {
  if (
    typeof name !== 'string' ||
    !objectProperty(path, 'key') ||
    form === 'map' ||
    (form == null && !nameOf(path.node)?.startsWith('_'))
  )
    return keyEdit(path, name, source, ast);
  return form !== 'block' ||
    name.startsWith('_') ||
    !nameOf(path.node)?.startsWith('_')
    ? 'ambiguous-key'
    : keyEdit(path, `_${name}`, source, ast);
}

function importEdit(path, value) {
  if (
    !path.isImportSpecifier() ||
    path.parent.importKind === 'type' ||
    path.node.importKind === 'type' ||
    typeof value !== 'string' ||
    !isValidIdentifier(value, false)
  ) {
    return 'unsupported-site';
  }
  const { imported, local } = path.node;
  if (nameOf(imported) === value) return 'no-change';
  const text =
    imported.start === local.start ? `${value} as ${local.name}` : value;
  return {
    ...replacement(
      path.get('imported'),
      text,
      'Identifier',
      (result) =>
        result.key === 'imported' &&
        result.parentPath.isImportSpecifier() &&
        result.node.name === value &&
        result.parent.local.name === local.name,
    ),
    width: value.length,
  };
}

function removeImport(path, ast) {
  if (!path.isImportDeclaration()) return 'unsupported-site';
  // Restrict deletion to the import prefix where removing a statement cannot
  // join the expressions on either side through automatic semicolon insertion.
  if (
    ast.tree.program.body
      .slice(0, path.key)
      .some((node) => node.type !== 'ImportDeclaration')
  )
    return 'unsupported-site';
  const { start, end, specifiers } = path.node;
  if (
    specifiers.some(({ local }) =>
      ast.identifiers
        .get(local.name)
        ?.some((offset) => offset < start || offset >= end),
    )
  ) {
    return 'binding-in-use';
  }
  return replacement(path, '', null, null);
}

function operation(request, node, source, ast) {
  const { value, site } = request;
  switch (site.kind) {
    case 'declaration-value':
    case 'pattern-argument':
    case 'variant-value':
      return propertyValue(node)
        ? literalEdit(node, value, source, ast)
        : 'unsupported-site';
    case 'condition-key':
      return conditionEdit(node, value, source, ast, site.form);
    case 'variant-key':
      return keyEdit(node, value, source, ast);
    case 'token-path': {
      const binding = tokenBinding(node);
      if (
        typeof value !== 'string' ||
        binding == null ||
        site.helper == null ||
        ast.byRange.get(rangeKey(site.helper)) !== binding
      )
        return 'unsupported-token-binding';
      const edit = literalEdit(node, value, source, ast);
      if (typeof edit === 'string') return edit;
      return {
        ...edit,
        verify: (result) =>
          edit.verify(result) &&
          tokenBinding(result)?.parent.source.value ===
            binding.parent.source.value,
      };
    }
    case 'slot-name':
      return node.isIdentifier() &&
        node.key === 'property' &&
        node.parentPath.isMemberExpression({ computed: false }) &&
        typeof value === 'string' &&
        isValidIdentifier(value, false)
        ? replacement(
            node,
            value,
            'Identifier',
            (result) =>
              result.key === 'property' &&
              result.parentPath.isMemberExpression({ computed: false }),
          )
        : 'unsupported-site';
    case 'import-specifier':
      return importEdit(node, value);
    case 'import-declaration':
      return request.applicability === 'equivalent'
        ? removeImport(node, ast)
        : 'unvalidated-choice';
    default:
      return 'unsupported-operation';
  }
}

/**
 * The owner-side adapter must resolve coverage and page role, attest the AST
 * site and helper binding, and supply applicability from the same revision.
 * It must resolve the selected value from the validated fix domain or provide
 * a declared equivalent. Diagnostic positions and discovery lists are insufficient.
 */
export function prepareRepairEdits(base, { file, source, role, requests }) {
  if (role !== 'page') return refused('role-denied');
  if (!isLogicalPath(file) || !Object.hasOwn(base.sources, file))
    return refused('not-a-covered-source');
  if (Object.hasOwn(base.hostSourceOverlays, file))
    return refused('host-overlay');
  if (
    typeof source !== 'string' ||
    Buffer.byteLength(source) > MAX_REPAIR_SOURCE_BYTES
  )
    return refused('invalid-source-size');
  if (source !== Buffer.from(source).toString('utf8'))
    return refused('invalid-source-encoding');
  const digest = base.sources[file];
  if (digest !== hashCandidateBytes(source)) return refused('source-changed');
  if (
    !Array.isArray(requests) ||
    requests.length === 0 ||
    requests.length > MAX_REQUESTS
  )
    return refused('invalid-request-count');

  let ast;
  try {
    ast = readAst(source);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof RangeError)
      return refused('source-not-parseable');
    throw error;
  }
  const ordered = [];
  let needsChoice = false;
  for (const request of requests) {
    const { site, kind, revision, applicability, value } = request ?? {};
    if (site == null) return refused('site-not-recorded');
    if (!sameRevisionIdentity(base.revision, revision))
      return refused('revision-mismatch');
    if (site.file !== file) return refused('site-guard-failed');
    if (site.sourceDigest !== digest) return refused('source-changed');
    if (site.via !== 'direct') return refused('indirect-site');
    if (applicability !== 'valid-choice' && applicability !== 'equivalent')
      return refused('unvalidated-choice');
    if (applicability === 'valid-choice' && value === undefined)
      return refused('choice-required');
    if (typeof value === 'string' && value.length > MAX_VALUE_LENGTH)
      return refused('value-too-large');
    if (!siteKinds.has(kind)) return refused('unsupported-operation');
    if (siteKinds.get(kind) !== site.kind) return refused('site-guard-failed');
    const node = ast.byRange.get(rangeKey(site.node ?? {}));
    if (node == null) return refused('site-guard-failed');
    const edit = operation(request, node, source, ast);
    if (typeof edit === 'string') return refused(edit);
    if (
      ast.tree.comments.some(
        (comment) => comment.start < edit.end && edit.start < comment.end,
      )
    )
      return refused('comment-in-region');
    if (source.slice(edit.start, edit.end) === edit.text)
      return refused('no-change');
    ordered.push(edit);
    needsChoice ||= applicability === 'valid-choice';
  }

  ordered.sort((a, b) => a.start - b.start || a.end - b.end);
  // Equal edits from repeated diagnostics share one change. Competing edits
  // must be separated into alternatives before preparing a candidate.
  const edits = [];
  for (const edit of ordered) {
    const last = edits[edits.length - 1];
    if (last != null && edit.start < last.end) {
      if (
        edit.start === last.start &&
        edit.end === last.end &&
        edit.text === last.text
      )
        continue;
      return refused('overlapping-edits');
    }
    edits.push(edit);
  }
  try {
    const prepared = prepareCandidateChanges(base, [
      { kind: 'edit', path: file, expectedSha256: digest, edits },
    ]);
    const revised = readAst(applyCandidateEdits(source, prepared.changes[0]));
    const removals = edits.filter((edit) => edit.type == null).length;
    if (
      revised.tree.program.body.length !==
        ast.tree.program.body.length - removals ||
      revised.tree.program.directives.length !==
        ast.tree.program.directives.length
    ) {
      return refused('replacement-guard-failed');
    }
    let shift = 0;
    for (const edit of edits) {
      const { start, end, text, type, verify, width = text.length } = edit;
      if (verify != null) {
        const node = revised.byRange.get(
          rangeKey({
            start: start + shift,
            end: start + shift + width,
            type,
          }),
        );
        if (node == null || !verify(node))
          return refused('replacement-guard-failed');
      }
      shift += text.length - (end - start);
    }
    return {
      status: 'prepared',
      revision: base.revision,
      definitionVersion: base.definitionVersion,
      designSystem: base.designSystem,
      discovery: base.discovery,
      decision: needsChoice ? 'caller' : 'none',
      regions: edits.map(({ start, end }) => ({
        file,
        start,
        end,
        sourceDigest: digest,
      })),
      ...prepared,
    };
  } catch (error) {
    if (error instanceof CandidateInputError) return refused(error.reason);
    if (error instanceof SyntaxError || error instanceof RangeError)
      return refused('replacement-guard-failed');
    throw error;
  }
}
