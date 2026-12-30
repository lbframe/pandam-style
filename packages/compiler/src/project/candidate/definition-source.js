/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { parse } from '@babel/parser';
import { traverseFast } from '@babel/types';

const COMPILER_PACKAGE = '@pandamstyle/compiler';
const definitionFields = new Set([
  'conditions',
  'markers',
  'patterns',
  'propertyDomains',
  'recipes',
  'resources',
  'themes',
  'tokens',
]);

const stringOf = (node) =>
  node?.type === 'StringLiteral'
    ? node.value
    : node?.type === 'TemplateLiteral' && node.expressions.length === 0
      ? node.quasis[0].value.cooked
      : null;
const keyOf = ({ key, computed }) =>
  key?.type === 'Identifier' && !computed ? key.name : stringOf(key);

function importsCompiler(node) {
  let source = null;
  if (node.type === 'CallExpression') {
    const { callee } = node;
    if (
      callee.type === 'Import' ||
      (callee.type === 'Identifier' && callee.name === 'require')
    )
      source = node.arguments[0];
  } else source = node.source;
  const name = stringOf(source);
  return name === COMPILER_PACKAGE || name?.startsWith(`${COMPILER_PACKAGE}/`);
}

function isDefinition(node, systemId) {
  if (node.type !== 'ObjectExpression') return false;
  const names = node.properties.map(keyOf);
  const index = names.indexOf('systemId');
  return (
    index >= 0 &&
    (stringOf(node.properties[index].value) === systemId ||
      names.some((name) => definitionFields.has(name)))
  );
}

/**
 * Whether a module authors the design system: it imports the compiler package,
 * as only authoring code does, or it writes a definition object. The session
 * receives the definition as data and never learns which files it came from,
 * so only the text can tell.
 */
export function authorsDesignSystem(source, systemId) {
  if (!/pandamstyle|systemId/.test(source)) return false;
  let tree;
  try {
    tree = parse(source, {
      sourceType: 'module',
      plugins: ['jsx', 'typescript'],
    });
  } catch (error) {
    // No host could have loaded a definition from this text.
    if (error instanceof SyntaxError || error instanceof RangeError)
      return false;
    throw error;
  }
  let found = false;
  traverseFast(tree.program, (node) => {
    found ||= importsCompiler(node) || isDefinition(node, systemId);
  });
  return found;
}
