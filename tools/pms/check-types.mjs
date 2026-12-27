/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Types of the JavaScript sources: `node tools/pms/check-types.mjs`.
 *
 * TypeScript reads the tracked JavaScript of the packages. Two sorts of errors are reported, so that no file has to be converted
 * first and no exception list is kept:
 *
 * - FACTS: errors that need no declaration, such as a name that does not exist
 *   or an argument that the function cannot take;
 * - an argument that contradicts a type that somebody STATED in JSDoc or in a
 *   `.d.ts` of a package. A type that TypeScript only guessed, from a default
 *   value for example, is not a contract, and is not enforced.
 *
 * To enforce more, state a type on the function. Files with `@flow` are checked
 * by Flow; their annotations are removed here so that their callers are seen.
 */

import babel from '@babel/core';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isMain } from './is-main.mjs';

const require = createRequire(import.meta.url);
const REPO = fileURLToPath(new URL('../../', import.meta.url));

/** Errors that do not depend on a stated type, with what to do about them. */
export const FACTS = new Map([
  [2300, 'The same name is declared twice; remove or rename one.'],
  [2304, 'Nothing declares this name; import it or correct it.'],
  [2552, 'Nothing declares this name; import it or correct it.'],
  [2554, 'The function does not take this many arguments.'],
  [2367, 'The two sides can never be equal; compare values of one type.'],
  [2801, 'This condition tests a promise, which is always true; await it.'],
]);

/** Errors that count only against a stated type. */
const STATED = new Set([2322, 2345, 2353, 2561, 2739, 2740, 2741, 2820]);

const FLOATING = 'floating-promise';

const isFlow = (text) => /@flow\b/.test(text.slice(0, 1000));

const OPTIONS = {
  allowJs: true,
  checkJs: true,
  lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  maxNodeModuleJsDepth: 0,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noEmit: true,
  skipLibCheck: true,
  strict: false,
  target: ts.ScriptTarget.ESNext,
  typeRoots: [join(REPO, 'node_modules/@types')],
  types: ['node', 'jest'],
};

/** The JavaScript that this check covers, from the root of the repository. */
export function coveredFiles(root = REPO) {
  return execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 },
  )
    .split('\0')
    .filter(
      (file) =>
        /^packages\/[^/]+\/(?:src|bin)\/.*\.[mc]?js$/.test(file) &&
        existsSync(join(root, file)),
    );
}

/** Whether somebody wrote the types of this function down. */
function isStated(declaration) {
  if (declaration == null) return false;
  const source = declaration.getSourceFile();
  if (source.isDeclarationFile)
    return !/\/node_modules\//.test(source.fileName);
  return (
    ts.getJSDocTypeTag(declaration) != null ||
    (declaration.parameters ?? []).some((parameter) =>
      ts.getJSDocParameterTags(parameter).some((tag) => tag.typeExpression),
    )
  );
}

/** `(happens = () => true)`: the default takes less than a caller may give. */
function isDefaultValue(declaration) {
  let at = declaration;
  while (at != null && !ts.isStatement(at)) {
    if (
      (ts.isParameter(at.parent) || ts.isBindingElement(at.parent)) &&
      at.parent.initializer === at
    )
      return true;
    at = at.parent;
  }
  return false;
}

function callAround(source, position) {
  let found = null;
  const visit = (node) => {
    if (position < node.getStart(source) || position >= node.getEnd()) return;
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) found = node;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** `.catch(f)` or `.then(f, g)`, anywhere in the chain. */
function recordsFailure(call) {
  for (
    let at = call;
    ts.isCallExpression(at) && ts.isPropertyAccessExpression(at.expression);
    at = at.expression.expression
  ) {
    const name = at.expression.name.text;
    if (name === 'catch' || (name === 'then' && at.arguments.length > 1))
      return true;
  }
  return false;
}

/** Promises that a statement drops: their rejection reaches nobody. */
function floatingPromises(checker, source) {
  const found = [];
  const visit = (node) => {
    if (
      ts.isExpressionStatement(node) &&
      ts.isCallExpression(node.expression) &&
      !recordsFailure(node.expression) &&
      checker.getTypeAtLocation(node.expression).symbol?.name === 'Promise'
    )
      found.push(node.expression);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * The findings in `files`. `overlay` replaces the text of a file, which the
 * tests use to put a corrected fault back.
 */
export function checkTypes({
  files = coveredFiles(),
  overlay = new Map(),
  root = REPO,
} = {}) {
  const host = ts.createCompilerHost(OPTIONS);
  const textOf = (file) =>
    overlay.get(relative(root, file).split(sep).join('/')) ??
    ts.sys.readFile(file);
  host.readFile = textOf;
  host.getSourceFile = (file, language) => {
    let text = textOf(file);
    if (text === undefined) return undefined;
    if (
      /\.[mc]?js$/.test(file) &&
      !file.includes('/node_modules/') &&
      isFlow(text)
    )
      text = babel.transformSync(text, {
        babelrc: false,
        configFile: false,
        filename: file,
        plugins: [require.resolve('babel-plugin-syntax-hermes-parser')],
        presets: [[require.resolve('@babel/preset-flow'), { all: true }]],
        retainLines: true,
      }).code;
    return ts.createSourceFile(file, text, language, true);
  };
  const covered = files
    .map((file) => join(root, file))
    .filter((file) => !isFlow(textOf(file)));
  const program = ts.createProgram(covered, OPTIONS, host);
  const checker = program.getTypeChecker();
  const findings = [];
  for (const file of covered) {
    const source = program.getSourceFile(file);
    const add = (position, rule, message) =>
      findings.push({
        file: relative(root, file).split(sep).join('/'),
        line: source.getLineAndCharacterOfPosition(position).line + 1,
        rule,
        message,
      });
    for (const error of [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
    ]) {
      const text = ts.flattenDiagnosticMessageText(error.messageText, ' ');
      const call = callAround(source, error.start);
      const declaration =
        call && checker.getResolvedSignature(call)?.declaration;
      if (FACTS.has(error.code)) {
        if (error.code === 2554 && declaration && isDefaultValue(declaration))
          continue;
        add(error.start, `TS${error.code}`, `${text} ${FACTS.get(error.code)}`);
      } else if (STATED.has(error.code)) {
        if (isStated(declaration)) add(error.start, `TS${error.code}`, text);
      }
    }
    for (const call of floatingPromises(checker, source))
      add(
        call.getStart(source),
        FLOATING,
        'Nobody sees a rejection of this promise. Await it, return it, or ' +
          'end it with a `.catch()` that records the failure.',
      );
  }
  return findings;
}

if (isMain(import.meta.url)) {
  const findings = checkTypes();
  for (const { file, line, rule, message } of findings)
    console.error(`${file}:${line} ${rule} ${message}`);
  console.log(`types: ${findings.length} finding(s)`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}
