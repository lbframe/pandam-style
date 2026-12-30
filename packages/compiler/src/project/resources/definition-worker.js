/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - one load of a definition in a process part of its own
 * (CE-10.3). Node keeps every ES module that the definition imports, so a
 * module that changed is only read again where nothing was imported before.
 *
 * It also tells which files the load asked for, a missing one too (#564).
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  MessageChannel,
  parentPort,
  receiveMessageOnPort,
  workerData,
} from 'node:worker_threads';
import { snapshotDefinition } from '../../design-system/registry/ingress.js';
import { PmsError } from '../../protocol/diagnostics.js';
import { encodeCandidateData } from '../candidate/identity.js';
import { digestOf } from './digest.js';

// Each file with the digest that it had before Node read it.
const files = new Map();
const started = Date.now();

function asked(url, late = false) {
  if (typeof url !== 'string' || !url.startsWith('file:')) return;
  const file = fileURLToPath(url);
  if (files.has(file)) return;
  // Node can have read a file that was saved since: no file has this digest.
  const saved = late && fs.statSync(file, { throwIfNoEntry: false })?.ctimeMs;
  files.set(file, saved >= started - 20 ? 'late' : digestOf(file));
}

// The names that `require` tries for one that has no file.
function missing(specifier, parent) {
  if (!/^(?:\.{0,2}\/|file:)/.test(specifier) || !parent) return;
  const { href } = new URL(specifier, parent);
  for (const end of ['', '.js', '.json', '/index.js']) asked(href + end);
}

// Node 22.12 to 22.14 have no `registerHooks`: another thread names the files
// of `import`, and the cache of `require` has the others.
const EARLIER_HOOKS = `
let port;
export const initialize = (given) => { port = given; };
export async function resolve(specifier, context, next) {
  try {
    const found = await next(specifier, context);
    port.postMessage(found.url);
    return found;
  } catch (error) {
    port.postMessage(error.url);
    throw error;
  }
}`;

/** Follows what the process part loads. The answer completes the list. */
function follow() {
  if (typeof Module.registerHooks === 'function') {
    Module.registerHooks({
      resolve(specifier, context, next) {
        try {
          const found = next(specifier, context);
          asked(found.url);
          return found;
        } catch (error) {
          if (error.url) asked(error.url);
          else missing(specifier, context.parentURL);
          throw error;
        }
      },
    });
    return () => {};
  }
  const { port1, port2 } = new MessageChannel();
  Module.register(`data:text/javascript,${encodeURIComponent(EARLIER_HOOKS)}`, {
    data: port2,
    transferList: [port2],
  });
  return (error) => {
    for (let item; (item = receiveMessageOnPort(port1)); )
      asked(item.message, true);
    for (const file of Object.keys(createRequire(import.meta.url).cache))
      asked(pathToFileURL(file).href, true);
    // `require` forgets a module that failed.
    const [by] = error?.requireStack ?? [];
    for (const file of error?.requireStack ?? [])
      asked(pathToFileURL(file).href, true);
    const [, name] = /^Cannot find module '(.*)'/.exec(error?.message) ?? [];
    if (by && name) missing(name, pathToFileURL(by).href);
  };
}

const isInstalled = (file) => file.split(path.sep).includes('node_modules');

// Node does not say in which file it found a fault of syntax.
const faultOfSyntax = (file) =>
  new Promise((resolve) =>
    execFile(process.execPath, ['--check', file], (error, _out, text) =>
      resolve(error == null ? null : { file, line: lineOf(text, file) }),
    ),
  );

function lineOf(text, file) {
  for (const name of [pathToFileURL(file).href, file]) {
    const at = text.indexOf(`${name}:`);
    const line = at < 0 ? null : /^\d+/.exec(text.slice(at + name.length + 1));
    if (line) return Number(line[0]);
  }
  return null;
}

/** The file of the project that holds the fault, and its line. */
async function placeOf(error) {
  const own = [...files.keys()].filter((file) => !isInstalled(file));
  const message = String(error?.message ?? error);
  if (own.some((file) => message.includes(file))) return null;
  for (const text of String(error?.stack ?? '').split('\n'))
    for (const file of own) {
      const line = lineOf(text, file);
      if (line !== null) return { file, line };
    }
  if (!(error instanceof SyntaxError)) return null;
  const scripts = own.filter((file) => /\.[cm]?js$/.test(file));
  return (await Promise.all(scripts.map(faultOfSyntax))).find(Boolean) ?? null;
}

async function load(url) {
  try {
    const loaded = await import(url);
    let value = loaded.default ?? loaded;
    if (typeof value === 'function') value = await value();
    return {
      definition: encodeCandidateData(snapshotDefinition(value), {
        definition: true,
      }),
    };
  } catch (error) {
    complete(error);
    if (error instanceof PmsError) return { diagnostics: error.diagnostics };
    return {
      message: String(error?.message ?? error),
      place: await placeOf(error),
    };
  }
}

const written = (stream) => new Promise((resolve) => stream.write('', resolve));

const complete = workerData.follow ? follow() : () => {};
const answerWith = (answer) => {
  complete();
  parentPort.postMessage({ ...answer, files: [...files] });
};
// The host has printed the warnings of Node, such as the one for TypeScript.
if (!workerData.first) process.removeAllListeners('warning');
const ended = () => answerWith({});
process.once('exit', ended);
void load(workerData.url).then(async (answer) => {
  // The host ends this process part with the answer.
  await Promise.all([written(process.stdout), written(process.stderr)]);
  process.off('exit', ended);
  answerWith(answer);
});
