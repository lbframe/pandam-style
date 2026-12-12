/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import babel from '@babel/core';
import fs from 'node:fs';
import path from 'node:path';
import presetTypeScript from '@babel/preset-typescript';
import presetReact from '@babel/preset-react';
import { pandamstyleBabelPlugin } from './plugin';
import { normalizeEngineOptions } from '../../engine/index';
import {
  count,
  perfNow,
  recordParse,
  recordDuration,
  withParseOwner,
} from '../../observability/metrics';

// Babel presets ship as CommonJS; normalize the interop shape once.
const tsPreset = presetTypeScript?.default ?? presetTypeScript;
const reactPreset = presetReact?.default ?? presetReact;

// Babel's implicit root is cwd, including for files from another project.
// Resolve with Babel's own option loader and keep failures until the first
// transform so coverage failures and empty revisions keep their verdict.
export function resolveBabelTargets() {
  const cwd = process.cwd();
  try {
    const { targets } = babel.loadOptions({
      cwd,
      babelrc: false,
      configFile: false,
    });
    return Object.freeze({ targets: Object.freeze({ ...targets }) });
  } catch (error) {
    const lookupPaths = new Set();
    const addPath = (file) => {
      lookupPaths.add(file);
      try {
        lookupPaths.add(fs.realpathSync.native(file));
      } catch {
        // A missing candidate path can appear in the error too.
      }
    };
    if (process.env.BROWSERSLIST_CONFIG) {
      addPath(path.resolve(cwd, process.env.BROWSERSLIST_CONFIG));
    }
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      addPath(dir);
      for (const name of ['package.json', '.browserslistrc', 'browserslist']) {
        addPath(path.join(dir, name));
      }
      if (dir === path.dirname(dir)) break;
    }
    return Object.freeze({
      failure: Object.freeze({
        message: error.message,
        name: error.name,
        lookupPaths: Object.freeze([...lookupPaths]),
      }),
    });
  }
}

/** Runs both Babel passes for one source module. */
export function compileFile(
  code,
  filename,
  designSystem,
  engineOptions = {},
  rootDir = path.dirname(filename),
  babelTargets,
  observeTargets,
) {
  const ownedEngineOptions = normalizeEngineOptions(engineOptions);
  const sourceFileName = path
    .relative(rootDir, filename)
    .split(path.sep)
    .join('/');
  // Pass 1 parses the original source with TS and JSX intact so policy and
  // provenance checks see the syntax the author wrote.
  if (babelTargets?.failure != null) {
    const error = new Error(babelTargets.failure.message);
    error.name = babelTargets.failure.name;
    throw error;
  }
  const targetOptions =
    babelTargets == null
      ? {}
      : { targets: babelTargets.targets, browserslistConfigFile: false };
  const observers = (pass) =>
    observeTargets == null
      ? []
      : [() => ({ pre: (file) => observeTargets(pass, file.opts.targets) })];
  const pass1Start = perfNow();
  const pass1 = withParseOwner('babel:pass1', () =>
    babel.transformSync(code, {
      filename,
      ast: true,
      sourceMaps: true,
      sourceFileName,
      babelrc: false,
      configFile: false,
      ...targetOptions,
      sourceType: 'module',
      parserOpts: { plugins: ['jsx', 'typescript'] },
      plugins: [
        [
          pandamstyleBabelPlugin,
          { designSystem, role: 'page', engineOptions: ownedEngineOptions },
        ],
        ...observers(1),
      ],
    }),
  );
  recordParse(filename, 'babel:pass1', perfNow() - pass1Start);
  count('parse_calls');
  count('parsed_files');
  if (pass1 == null) throw new Error(`No output for ${filename}`);
  count('pass1_calls');

  // Pass 2 lowers TS and JSX only after the policy plugin has checked the
  // original tree.
  const pass2Start = perfNow();
  // Pass 1 has already parsed the authored tree, and the policy plugin has
  // lowered its PandamStyle calls in place. Feed that AST into the TypeScript
  // and JSX presets so Babel core does not parse the generated pass-1 text a
  // second time. The nodes retain authored locations; using the original code
  // as generator input maps pass 2 directly to the source file.
  const pass2 = withParseOwner('babel:pass2', () =>
    babel.transformFromAstSync(pass1.ast, code, {
      filename: filename.replace(/\.tsx?$/, '.jsx'),
      sourceMaps: true,
      sourceFileName,
      babelrc: false,
      configFile: false,
      ...targetOptions,
      sourceType: 'module',
      plugins: observers(2),
      presets: [
        [tsPreset, { allExtensions: true, isTSX: true }],
        [reactPreset, { runtime: 'automatic', development: false }],
      ],
    }),
  );
  recordDuration('babel_pass2_ast_ms', perfNow() - pass2Start);
  count('pass2_ast_calls');
  count('pass2_calls');
  const out = pass2 ?? pass1;
  return {
    code: out.code,
    sourceMap: JSON.stringify(out.map),
    metadata: { ...out.metadata, ...pass1.metadata },
  };
}
