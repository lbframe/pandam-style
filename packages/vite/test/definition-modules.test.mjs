/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** #564: `vite build --watch` follows each module of the definition. */

import fs from 'node:fs';
import test from 'node:test';
import { build } from 'vite';
import { pandamstyle } from '../src/index.js';
import {
  followsEachModule,
  randomEdits,
} from '../../compiler/__tests__/pandamstyle/definition-modules-consumer.mjs';

export async function open(project) {
  const watcher = await build({
    root: project.root,
    configFile: false,
    logLevel: 'silent',
    build: {
      watch: {},
      minify: false,
      rollupOptions: {
        input: project.file(project.source),
        output: { entryFileNames: 'page.js' },
      },
    },
    plugins: [
      pandamstyle({
        definition: './design/system.js',
        roots: ['src'],
        designSystemFile: 'design.js',
        agent: false,
      }),
    ],
  });
  let refusal;
  let ended = false;
  watcher.on('event', ({ code, error }) => {
    if (code === 'START') refusal = undefined;
    if (code === 'ERROR') refusal = error.message;
    ended = code === 'END';
  });
  const files = () => ({
    module: fs.readFileSync(project.file('dist/page.js'), 'utf8'),
    css: fs.readFileSync(project.file('dist/pandamstyle/styles.css'), 'utf8'),
  });
  return {
    served: () => (!ended ? {} : refusal === undefined ? files() : { refusal }),
    kept: () => JSON.stringify(files()),
    close: () => watcher.close(),
  };
}

test('a watch build follows each module of the definition', (t) =>
  followsEachModule(t, open));

test('edits at random give what a new build gives', (t) =>
  randomEdits(t, open));
