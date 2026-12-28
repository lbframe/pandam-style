/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Issue #480: what a full compile loads and prints decides its peak memory.
// These tests check the causes, never a number of bytes.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { createRequire, isBuiltin } = require('module');
const {
  COMPILER_PKG,
  freshCopyOf,
  sharedDefinitionOf,
} = require('./pms-helpers');

const LIB = path.join(COMPILER_PKG, 'lib');
const compilerRequire = createRequire(path.join(LIB, 'index.mjs'));
// The compiler loads these two in a worker of its own, not in the process of
// a consumer.
const WORKER_BUNDLE = /^candidate-/;

/** Runs an ES module in a fresh Node process and returns its JSON output. */
function runModule(source, ...args) {
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', source, ...args],
    { encoding: 'utf8' },
  );
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

// Node loads its lexer of CommonJS exports when an ES module first imports a
// CommonJS package. The last import proves that this is still how it shows.
const FULL_COMPILE = `
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [entry, definitionFile, rootDir, commonjs] = process.argv.slice(1);
const lexer = () =>
  process.moduleLoadList.some((name) => name.includes('cjs-module-lexer'));
const { createProjectSession } = await import(pathToFileURL(entry).href);
const definition = (await import(pathToFileURL(definitionFile).href)).default;
const session = createProjectSession({
  rootDir,
  definition,
  roots: ['src'],
  outDir: path.join(rootDir, 'generated'),
  designSystemFile: 'design.pandamstyle.js',
});
const { revision } = await session.initialize();
const { ok } = await session.validate(revision);
await session.compile(revision);
await session.close();
const compiled = lexer();
await import(pathToFileURL(commonjs).href);
console.log(JSON.stringify({ ok, compiled, control: lexer() }));
`;

describe('what a full compile loads (#480)', () => {
  test('a full compile never starts the lexer of CommonJS exports', () => {
    const project = freshCopyOf('valid');
    expect(
      runModule(
        FULL_COMPILE,
        path.join(LIB, 'index.mjs'),
        sharedDefinitionOf(project),
        project,
        compilerRequire.resolve('@babel/parser'),
      ),
    ).toEqual({ ok: true, compiled: false, control: true });
  });

  test('no public bundle imports a CommonJS package', () => {
    const imported = new Set();
    for (const file of fs.readdirSync(LIB)) {
      if (!file.endsWith('.mjs') || WORKER_BUNDLE.test(file)) continue;
      const source = fs.readFileSync(path.join(LIB, file), 'utf8');
      for (const [, name] of source.matchAll(
        /^(?:import|export)\b[^'"\n]*['"]([^'"]+)['"];$/gm,
      ))
        if (!name.startsWith('.') && !isBuiltin(name)) imported.add(name);
    }
    // Both are ES modules. A new name here must be one too; a CommonJS
    // package goes to COMMONJS_DEPENDENCIES of rollup.config.mjs.
    expect([...imported].sort()).toEqual([
      '@csstools/css-tokenizer',
      '@pandamstyle/core',
    ]);
  });

  test('a missing or corrupt dependency still fails the import and is named', () => {
    const root = path.dirname(freshCopyOf('valid'));
    const modules = path.join(root, 'broken', 'node_modules');
    const installed = path.join(modules, '@pandamstyle/compiler');
    fs.mkdirSync(installed, { recursive: true });
    fs.cpSync(LIB, path.join(installed, 'lib'), { recursive: true });
    fs.copyFileSync(
      path.join(COMPILER_PKG, 'package.json'),
      path.join(installed, 'package.json'),
    );
    const workspace = path.resolve(COMPILER_PKG, '../../node_modules');
    fs.symlinkSync(
      path.join(workspace, '@pandamstyle/core'),
      path.join(modules, '@pandamstyle/core'),
    );
    fs.symlinkSync(
      path.join(workspace, '@csstools'),
      path.join(modules, '@csstools'),
    );
    const load = () =>
      runModule(
        `import { pathToFileURL } from 'node:url';
         const failure = await import(pathToFileURL(process.argv[1]).href).then(
           () => null,
           ({ name, code, message }) => ({ name, code, message }),
         );
         console.log(JSON.stringify(failure));`,
        path.join(installed, 'lib/index.mjs'),
      );

    const missing = load();
    expect(missing.code).toBe('MODULE_NOT_FOUND');
    expect(missing.message).toContain("'postcss-value-parser'");

    const corrupt = path.join(modules, 'postcss-value-parser');
    fs.mkdirSync(corrupt);
    fs.writeFileSync(path.join(corrupt, 'index.js'), 'let broken = ;');
    expect(load()).toMatchObject({ name: 'SyntaxError' });
  });
});

describe('what a full compile prints (#480)', () => {
  afterEach(() => {
    jest.dontMock('@babel/generator');
    jest.resetModules();
  });

  test('Babel prints a file once, after the second pass', () => {
    const printed = [];
    jest.resetModules();
    jest.doMock('@babel/generator', () => {
      const actual = jest.requireActual('@babel/generator');
      return {
        ...actual,
        __esModule: true,
        default: (ast, options, code) => {
          printed.push(options.filename);
          return actual.default(ast, options, code);
        },
      };
    });
    const { openProject } = require('./session-helpers');
    const fixture = openProject('valid');
    try {
      printed.length = 0;
      const file = path.join(fixture.project, 'src/business-data.ts');
      const output = fixture.compiler.compileFile(
        fs.readFileSync(file, 'utf8'),
        file,
        null,
        {},
        fixture.project,
      );
      // The second pass reads the file under a .jsx name.
      expect(printed).toEqual([file.replace(/\.ts$/, '.jsx')]);
      expect(output.code).not.toBe('');
      expect(JSON.parse(output.sourceMap).sources).toEqual([
        'src/business-data.ts',
      ]);
    } finally {
      fixture.session.close();
    }
  });
});
