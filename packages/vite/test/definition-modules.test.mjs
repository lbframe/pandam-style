/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** #564: `vite build --watch` follows each module of the definition. */

import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { build, createServer } from 'vite';
import { pandamstyle } from '../src/index.js';
import {
  followsALinkedPackage,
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

async function openServer(project) {
  const server = await createServer({
    root: project.root,
    configFile: false,
    logLevel: 'silent',
    cacheDir: path.join(project.root, 'generated'),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      pandamstyle({
        definition: './design/system.js',
        roots: ['src'],
        designSystemFile: 'design.js',
        agent: false,
      }),
    ],
  });
  await server.listen();
  const css = () =>
    fs.readFileSync(project.file('.pandamstyle/styles.css'), 'utf8');
  return {
    async served() {
      try {
        const { code } = await server.transformRequest(`/${project.source}`);
        // The rest is the map, and the times of the edits.
        const module = code.replace(/\?t=\d+|\n\/\/# source[^]*$/g, '');
        return { module, css: css() };
      } catch ({ message }) {
        return { refusal: message };
      }
    },
    kept: css,
    close: () => server.close(),
  };
}

test('a watch build follows each module of the definition', (t) =>
  followsEachModule(t, open));

test('a watch build follows a linked package that goes and comes', (t) =>
  followsALinkedPackage(t, open));

test('a server follows a linked package that goes and comes', (t) =>
  followsALinkedPackage(t, openServer));

test('edits at random give what a new build gives', (t) =>
  randomEdits(t, open));
