/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import path from 'node:path';
import { parse } from '@babel/parser';
import { isTokenRef, token } from '../../design-system/tokens/ref.js';
import { CandidateInputError } from './identity.js';

const TOKEN_MODULE = '@pandamstyle/compiler/config';
const TYPESCRIPT = new Set(['.ts', '.mts']);

const refuse = () => {
  throw new CandidateInputError('definition-not-static');
};
const isRecord = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  !(value instanceof Imported) &&
  !isTokenRef(value);

function define(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

/** What a module imports by default: a package, of which nothing is read. */
class Imported {
  constructor(specifier) {
    this.specifier = specifier;
  }
}

/**
 * Puts the packages of `definition` in the place of their imports. An import
 * has no other place: its value is not in the text. The host runs each module
 * that the text imports, so an import whose package has no place in the
 * definition is refused as well.
 */
function placePackages(definition, packageOf, imports) {
  const { packages } = definition;
  const unplaced = new Set(imports);
  if (isRecord(packages)) {
    const placed = {};
    for (const [prefix, value] of Object.entries(packages)) {
      const isImport = value instanceof Imported;
      define(
        placed,
        prefix,
        isImport ? (packageOf(value.specifier, prefix) ?? refuse()) : value,
      );
      if (isImport) unplaced.delete(value);
    }
    define(definition, 'packages', placed);
  }
  if (unplaced.size > 0) refuse();
  const seen = new Set();
  const check = (value) => {
    if (value instanceof Imported) refuse();
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    Object.values(value).forEach(check);
  };
  check(definition);
  return definition;
}

function evaluate(node, names) {
  const read = (child) => evaluate(child, names);
  const textOf = (value) =>
    typeof value === 'string' || typeof value === 'number'
      ? String(value)
      : refuse();
  switch (node?.type) {
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
      return node.value;
    case 'NullLiteral':
      return null;
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
      return read(node.expression);
    case 'TemplateLiteral':
      return node.quasis
        .map(({ value }, index) =>
          index === 0
            ? value.cooked
            : textOf(read(node.expressions[index - 1])) + value.cooked,
        )
        .join('');
    case 'UnaryExpression': {
      const value = read(node.argument);
      return node.operator === '-' && typeof value === 'number'
        ? -value
        : refuse();
    }
    case 'Identifier':
      return names.values.has(node.name)
        ? names.values.get(node.name)
        : refuse();
    case 'CallExpression': {
      const { callee, arguments: args } = node;
      if (
        callee.type !== 'Identifier' ||
        !names.tokens.has(callee.name) ||
        args.length !== 1
      )
        return refuse();
      const value = read(args[0]);
      return typeof value === 'string' && value !== ''
        ? token(value)
        : refuse();
    }
    case 'ArrayExpression':
      return node.elements.flatMap((element) => {
        if (element?.type !== 'SpreadElement') return [read(element)];
        const value = read(element.argument);
        return Array.isArray(value) ? value : refuse();
      });
    case 'ObjectExpression': {
      const result = {};
      for (const property of node.properties) {
        if (property.type === 'SpreadElement') {
          const value = read(property.argument);
          if (!isRecord(value)) refuse();
          for (const [key, item] of Object.entries(value))
            define(result, key, item);
          continue;
        }
        if (property.type !== 'ObjectProperty') refuse();
        const { computed, key, shorthand } = property;
        const name =
          !computed && key.type === 'Identifier' ? key.name : textOf(read(key));
        // Without brackets this name sets the prototype.
        if (name === '__proto__' && !computed && !shorthand) refuse();
        define(result, name, read(property.value));
      }
      return result;
    }
    default:
      return refuse();
  }
}

function declare(statement, names) {
  if (statement.kind !== 'const' || statement.declare === true) refuse();
  for (const { id, init } of statement.declarations) {
    if (id.type !== 'Identifier') refuse();
    names.values.set(id.name, evaluate(init, names));
  }
}

function moduleValue({ body }, packageOf) {
  const names = { tokens: new Set(), values: new Map() };
  const imports = [];
  let result;
  for (const statement of body) {
    if (statement.importKind === 'type' || statement.exportKind === 'type')
      continue;
    switch (statement.type) {
      case 'TSTypeAliasDeclaration':
      case 'TSInterfaceDeclaration':
        break;
      case 'ImportDeclaration':
        if (statement.attributes?.length > 0) refuse();
        if (statement.source.value !== TOKEN_MODULE) {
          const [{ type, local } = {}, ...others] = statement.specifiers;
          if (type !== 'ImportDefaultSpecifier' || others.length > 0) refuse();
          const value = new Imported(statement.source.value);
          imports.push(value);
          names.values.set(local.name, value);
          break;
        }
        for (const {
          type,
          imported,
          local,
          importKind,
        } of statement.specifiers) {
          if (importKind === 'type') continue;
          if (
            type !== 'ImportSpecifier' ||
            (imported.name ?? imported.value) !== 'token'
          )
            refuse();
          names.tokens.add(local.name);
        }
        break;
      case 'VariableDeclaration':
        declare(statement, names);
        break;
      case 'ExportNamedDeclaration':
        if (statement.declaration?.type !== 'VariableDeclaration') refuse();
        declare(statement.declaration, names);
        break;
      case 'ExportDefaultDeclaration':
        result = evaluate(statement.declaration, names);
        break;
      default:
        refuse();
    }
  }
  return isRecord(result)
    ? placePackages(result, packageOf, imports)
    : refuse();
}

/**
 * The value of a definition module, from its text. Nothing of the module runs:
 * a construct whose value is not plain in the text is refused, never guessed.
 * The caller compares the value of the current text with the definition that
 * the host loaded, which shows that both read the file in the same way.
 * `packageOf(specifier, prefix)` gives the package that the text imports.
 */
export function readDefinitionModule(source, file, packageOf = () => null) {
  try {
    const { program } = parse(source, {
      sourceType: 'module',
      plugins: TYPESCRIPT.has(path.extname(file)) ? ['typescript'] : [],
    });
    return moduleValue(program, packageOf);
  } catch (error) {
    // The message of the parser can quote the text.
    if (error instanceof SyntaxError || error instanceof RangeError) refuse();
    throw error;
  }
}
