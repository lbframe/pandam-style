/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #564: both backends of Next follow each module of the definition. The owner of
 * webpack and the coordinator of Turbopack are real. The compiler is only its
 * hooks: as webpack does, it starts again when a file that it was given changes.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createCoordinator } from '../src/coordinator.js';
import { createOwner, transportSource, wireCompiler } from '../src/state.js';
import {
  followsALinkedPackage,
  followsEachModule,
  randomEdits,
} from '../../compiler/__tests__/pandamstyle/definition-modules-consumer.mjs';

const options = (backend) => ({
  backend,
  definition: './design/system.js',
  roots: ['src'],
  agent: false,
});

function stamp(file) {
  const { mtimeNs, size } =
    fs.statSync(file, { bigint: true, throwIfNoEntry: false }) ?? {};
  return `${mtimeNs}:${size}`;
}

export async function openWebpack(project) {
  const owner = createOwner(project.root, options('webpack'), true, '.next');
  const hooks = {};
  for (const hook of [
    'invalid',
    'beforeCompile',
    'thisCompilation',
    'done',
    'afterDone',
    'failed',
    'watchClose',
  ]) {
    const tap = (_name, call) => (hooks[hook].call = call);
    hooks[hook] = { tap, tapPromise: tap, call() {} };
  }
  let asked = true;
  wireCompiler(owner, {
    name: 'client',
    hooks,
    watching: { invalidate: () => (asked = true) },
  });
  const file = project.file(project.source);
  // The files of the last compilation, and what the page has now.
  let watched = new Map();
  let errors = [];
  let page = {};
  let accepted = {};
  // webpack keeps a page while no file that its loader named has changed.
  let cached = { files: new Map(), result: null };
  const moved = (files) =>
    [...files].some(([name, known]) => stamp(name) !== known);
  async function compile() {
    asked = false;
    hooks.invalid.call();
    errors = [];
    await hooks.beforeCompile.call();
    const fileDependencies = new Set([file]);
    hooks.thisCompilation.call({
      hooks: { finishModules: { tap() {} } },
      errors,
      contextDependencies: new Set(),
      fileDependencies,
    });
    if (cached.result === null || moved(cached.files)) {
      const files = new Map([[file, stamp(file)]]);
      cached = { files, result: null };
      try {
        cached.result = await transportSource({
          id: owner.id,
          kind: 'source',
          file,
          source: fs.readFileSync(file, 'utf8'),
          addDependency: (name) => files.set(name, stamp(name)),
          addContextDependency() {},
        });
      } catch (error) {
        errors.push(error);
      }
    }
    for (const name of cached.files.keys()) fileDependencies.add(name);
    watched = new Map([...fileDependencies].map((name) => [name, stamp(name)]));
    const compilation = { errors };
    await hooks.done.call({ hasErrors: () => errors.length > 0, compilation });
    hooks.afterDone.call();
    page =
      errors.length > 0
        ? { refusal: errors.map(({ message }) => message).join('\n') }
        : (accepted = {
            module: cached.result,
            css: fs.readFileSync(
              path.join(owner.transportDir, 'styles.css'),
              'utf8',
            ),
          });
  }
  let running = Promise.resolve();
  const timer = setInterval(() => {
    if (!asked && !moved(watched)) return;
    asked = false;
    watched = new Map();
    running = running.then(compile);
  }, 20);
  return {
    served: () => page,
    kept: () =>
      JSON.stringify([
        accepted,
        fs.readFileSync(project.file('.pandamstyle/styles.css'), 'utf8'),
      ]),
    async close() {
      clearInterval(timer);
      await running;
      hooks.watchClose.call();
      while (owner.state !== 'closed')
        await new Promise((resolve) => setTimeout(resolve, 5));
    },
  };
}

export async function openTurbopack(project) {
  const owner = await createCoordinator(project.root, {
    ...options('turbopack'),
    publicationMode: 'semantic-dev',
  });
  const source = project.file(project.source);
  const css = () =>
    fs.readFileSync(project.file('.pandamstyle/styles.css'), 'utf8');
  // Turbopack asks again only after a change of this file.
  const status = () => JSON.parse(fs.readFileSync(owner.statusFile, 'utf8'));
  let last = { at: null, answer: {} };
  return {
    async served() {
      const at = JSON.stringify([status(), stamp(source)]);
      if (last.at === at) return last.answer;
      let answer;
      try {
        const { artifact } = await owner.transform({
          projectId: owner.projectId,
          sessionId: owner.sessionId,
          file: source,
          sourceDigest: createHash('sha256')
            .update(fs.readFileSync(source))
            .digest('hex'),
          snapshotId: null,
        });
        answer = { module: artifact.javascript, css: css() };
      } catch (error) {
        answer = {
          refusal: `${error.message} ${error.details?.file ?? ''}`,
        };
      }
      last = { at, answer };
      return answer;
    },
    kept: css,
    close: () => owner.close(),
  };
}

for (const [name, open] of [
  ['webpack', openWebpack],
  ['Turbopack', openTurbopack],
]) {
  test(`a server with ${name} follows each module of the definition`, (t) =>
    followsEachModule(t, open));

  test(`a server with ${name} follows a linked package that goes and comes`, (t) =>
    followsALinkedPackage(t, open));

  test(`edits at random with ${name} give what a new server gives`, (t) =>
    randomEdits(t, open));
}
