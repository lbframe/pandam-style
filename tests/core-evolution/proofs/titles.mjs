/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.2 (#84): the tests that a suite declares, read from its syntax tree.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const RUNNERS = new Set(['test', 'it', 'describe', 'suite']);
const NOT_RUN = new Set(['skip', 'todo', 'only', 'failing', 'skipIf', 'runIf']);

/** `test.each(rows)` -> `['test', 'each']`; null for any other callee. */
function chain(callee) {
  if (callee.type === 'Identifier') return [callee.name];
  if (callee.type === 'MemberExpression' && !callee.computed) {
    const object = chain(callee.object);
    return object && [...object, callee.property.name];
  }
  if (callee.type === 'CallExpression') return chain(callee.callee);
  if (callee.type === 'TaggedTemplateExpression') return chain(callee.tag);
  return null;
}

/** The title as it stands in the source: `${…}` keeps its expression. */
function titleOf(node, source) {
  if (node?.type === 'StringLiteral') return node.value;
  if (node?.type !== 'TemplateLiteral') return null;
  return node.quasis
    .map(({ value }, index) => {
      const hole = node.expressions[index];
      return (
        value.cooked + (hole ? `\${${source.slice(hole.start, hole.end)}}` : '')
      );
    })
    .join('');
}

const optionNames = (node) =>
  node?.type === 'ObjectExpression'
    ? node.properties
        .filter(
          ({ value }) => !(value?.type === 'BooleanLiteral' && !value.value),
        )
        .map(({ key }) => key?.name ?? key?.value)
    : [];

/**
 * `Map<title, reason>`: each test with the titles of its groups before it,
 * joined by ` > `. The reason says why the runner leaves the test out, and is
 * null for a test that runs. `duplicates` are titles that two tests have.
 */
export function declaredTests(source) {
  const { parse } = require('@babel/parser');
  const { default: traverse } = require('@babel/traverse');
  const tests = new Map();
  const duplicates = new Set();
  const groups = [];
  const read = ({ node }) => {
    const names = chain(node.callee);
    if (names == null) return null;
    // `t.test('…')` is a step of a test of `node:test`.
    const at = names.length > 1 && names[0] === 't' ? 1 : 0;
    if (!RUNNERS.has(names[at])) return null;
    const title = titleOf(node.arguments[0], source);
    if (title == null || node.arguments.length < 2) return null;
    const left =
      names.slice(at + 1).find((name) => NOT_RUN.has(name)) ??
      optionNames(node.arguments[1]).find((name) => NOT_RUN.has(name)) ??
      null;
    return { isGroup: /^(describe|suite)$/.test(names[at]), title, left };
  };
  traverse(
    parse(source, { sourceType: 'unambiguous', plugins: ['jsx', 'flow'] }),
    {
      CallExpression: {
        enter(path) {
          const found = read(path);
          if (found == null) return;
          const left =
            found.left ?? groups.find((group) => group.left)?.left ?? null;
          if (!found.isGroup) {
            const title = [
              ...groups.map((group) => group.title),
              found.title,
            ].join(' > ');
            if (tests.has(title)) duplicates.add(title);
            tests.set(title, left);
          }
          groups.push({ ...found, left, node: path.node });
        },
        exit(path) {
          if (groups.at(-1)?.node === path.node) groups.pop();
        },
      },
    },
  );
  return { tests, duplicates };
}
