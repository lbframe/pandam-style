/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/** #564: a development server follows each module of the definition. */

import test from 'node:test';
import { createRsbuild } from '@rsbuild/core';
import { pandamstyle } from '../src/index.js';
import {
  followsALinkedPackage,
  followsEachModule,
  randomEdits,
} from '../../compiler/__tests__/pandamstyle/definition-modules-consumer.mjs';

export async function open(project) {
  // What Rspack prints and sends to the page.
  let errors = [];
  const instance = await createRsbuild({
    cwd: project.root,
    rsbuildConfig: {
      mode: 'development',
      logLevel: 'silent',
      source: { entry: { index: `./${project.source}` } },
      server: { port: 0, host: '127.0.0.1' },
      dev: { lazyCompilation: false },
      plugins: [
        pandamstyle({
          definition: 'design/system.js',
          roots: ['src'],
          designSystemFile: 'design.js',
          agent: false,
        }),
        {
          name: 'errors',
          setup: (api) =>
            api.onAfterDevCompile(({ stats }) => {
              ({ errors } = stats.toJson({ all: false, errors: true }));
            }),
        },
      ],
    },
  });
  const { server, port } = await instance.startDevServer();
  const get = async (name) =>
    (await fetch(`http://127.0.0.1:${port}/${name}`)).text();
  const files = async () => {
    const bundle = await get('static/js/index.js');
    return {
      // The rest has a token, the port and the hash of the compilation.
      module: bundle.match(/^"\.\/src\/[^]*?^},$/gm)?.join('\n'),
      css: await get('pandamstyle/styles.css'),
    };
  };
  return {
    served: async () =>
      errors.length > 0
        ? { refusal: errors.map(({ message }) => message).join('\n') }
        : files(),
    kept: async () => JSON.stringify(await files()),
    close: () => server.close(),
  };
}

test('a server follows each module of the definition', (t) =>
  followsEachModule(t, open));

test('a server follows a linked package that goes and comes', (t) =>
  followsALinkedPackage(t, open));

test('edits at random give what a new server gives', (t) =>
  randomEdits(t, open));
