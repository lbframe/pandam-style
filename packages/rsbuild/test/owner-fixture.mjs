/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createRsbuild } from '@rsbuild/core';
import { createWorkspaceBinding } from '../../compiler/src/agent/workspace.js';
import { pandamstyle } from '../src/index.js';

export const definition = {
  systemId: 'rsbuild-owner@1',
  tokens: {},
  themes: {},
  recipes: {},
  conditions: {},
};

export function source(display = 'flex') {
  return `import { create, props } from '../.pandamstyle/design.pandamstyle.js';
const styles = create({ box: { display: '${display}' } });
document.body.className = props(styles.box).className;
`;
}

export async function makeFixture(t, { watchProjectRoot = false } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-rs-owner-'));
  const cleanups = [];
  t.after(async () => {
    try {
      for (const cleanup of cleanups.reverse()) await cleanup();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
  const root = path.join(dir, 'project');
  const runtime = path.join(dir, 'runtime');
  const runtimeDir = path.join(runtime, 'pandamstyle');
  const sourceFile = path.join(root, 'src/index.js');
  const dependencies = path.join(root, 'node_modules');
  await fs.mkdir(runtime, { mode: 0o700 });
  await fs.mkdir(path.dirname(sourceFile), { recursive: true });
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    dependencies,
    'dir',
  );
  writeFileSync(sourceFile, source());
  // Model existing inputs so Watchpack's initial scan does not report fixture
  // setup as a possible edit during the first compile.
  const initialSourceTime = new Date('2000-01-01T00:00:00Z');
  await fs.utimes(sourceFile, initialSourceTime, initialSourceTime);
  await fs.lutimes(dependencies, initialSourceTime, initialSourceTime);
  if (watchProjectRoot) {
    // Watchpack's initial scan uses subdirectory birth times and can add
    // up to 2 s for filesystem timestamp precision. Age src before starting
    // the host so the scan sees an existing input. utimes cannot set birth time.
    const { birthtimeMs } = await fs.stat(path.dirname(sourceFile));
    const remaining = Math.floor(birthtimeMs + 2000 - Date.now()) + 1;
    if (remaining > 0) await delay(remaining);
  }
  const oldRuntime = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  t.after(() => {
    if (oldRuntime === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = oldRuntime;
  });
  return { dir, root, runtime, runtimeDir, sourceFile, cleanups };
}

export function workspace(
  t,
  fixture,
  runtimeDir = fixture.runtimeDir,
  grants = ['consult'],
) {
  const binding = createWorkspaceBinding({
    projectDir: fixture.root,
    runtimeDir,
  });
  t.after(() => binding.dispose());
  const capability = binding.mintCapability({ grants });
  const dispatch = (operation, input = {}, extra = {}) =>
    binding.dispatch(
      { protocolVersion: 1, operation, input, ...extra },
      { capability },
    );
  return {
    dispatch,
    attach: () => dispatch('session.attach', { protocolVersions: [1] }),
  };
}

export function outcome(envelope, expected, reason) {
  assert.equal(envelope.outcome, expected, JSON.stringify(envelope));
  if (reason)
    assert.equal(envelope.failure?.reason, reason, JSON.stringify(envelope));
  return envelope;
}

export async function files(dir) {
  try {
    return (await fs.readdir(dir)).sort();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return [];
  }
}

export async function leaseCount({ root }) {
  const key = createHash('sha256')
    .update(path.join(root, '.pandamstyle'))
    .digest('hex');
  return (await fs.readFile('/proc/net/unix', 'utf8'))
    .split('\n')
    .filter((line) => line.endsWith(`@pandamstyle-output-${key}`)).length;
}

export async function waitFor(read, description, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await read();
    if (result) return result;
    await delay(20);
  }
  assert.fail(`Timed out waiting for ${description}`);
}

export async function host(
  fixture,
  mode,
  { options, config, setup, onCloseEntered, wrapClose, wrapHooks } = {},
) {
  let compiler;
  const events = [];
  const failures = [];
  const warnings = [];
  const signals = [];
  const signalNames = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  const observe = {
    name: 'observe-rsbuild-owner',
    enforce: 'post',
    setup(api) {
      api.onAfterCreateCompiler(({ compiler: actual }) => {
        compiler = actual;
        for (const item of compiler.compilers ?? [compiler])
          item.hooks.failed.tap('owner-observer', (error) =>
            failures.push(error),
          );
      });
      setup?.(api);
    },
  };
  // Attribute registrations to the adapter even when they happen in both
  // runs. A listener-count comparison alone misses an unconditional addition.
  const original = {};
  for (const method of ['on', 'addListener', 'prependListener']) {
    original[method] = process[method];
    process[method] = function (event, listener) {
      if (signalNames.includes(event)) {
        const origin = new Error().stack
          .split('\n')
          .slice(2)
          .find((line) => !line.includes('node:events'));
        if (origin?.includes('/packages/rsbuild/src/')) signals.push(event);
      }
      return original[method].call(this, event, listener);
    };
  }
  const restoreSignals = () => Object.assign(process, original);
  try {
    const adapter = pandamstyle({
      definition,
      roots: ['src'],
      onEvent: (event) => events.push(event),
      ...options,
    });
    if (wrapHooks) {
      // The handler that the adapter gives to a hook of Rsbuild, replaced.
      const setupAdapter = adapter.setup;
      adapter.setup = (api) => setupAdapter({ ...api, ...wrapHooks(api) });
    }
    if (onCloseEntered || wrapClose) {
      const setupAdapter = adapter.setup;
      adapter.setup = (api) => {
        const observed = { ...api };
        for (const hook of ['onCloseDevServer', 'onCloseBuild', 'onExit']) {
          if (!wrapClose && hook !== 'onCloseDevServer') continue;
          observed[hook] = (close) =>
            api[hook](async () => {
              if (hook === 'onCloseDevServer') onCloseEntered?.();
              await (wrapClose ? wrapClose(hook, close) : close)();
            });
        }
        return setupAdapter(observed);
      };
    }
    const instance = await createRsbuild({
      cwd: fixture.root,
      rsbuildConfig: {
        mode,
        logLevel: 'error',
        source: { entry: { index: './src/index.js' } },
        server: { host: '127.0.0.1', port: 0 },
        ...config,
        plugins: [adapter, observe],
      },
    });
    const warn = instance.logger.warn;
    instance.logger.warn = (...args) => {
      warnings.push(args[0]);
      return warn.apply(instance.logger, args);
    };
    return {
      instance,
      events,
      failures,
      warnings,
      signals,
      restoreSignals,
      get compiler() {
        return compiler;
      },
    };
  } catch (error) {
    restoreSignals();
    throw error;
  }
}

// Wrap the exported entry; the wrapped implementation still authenticates
// the same bundled SDK session. The resolve hook also proves opt-out bypass.
export function wrapAgentEntry(t, wrap) {
  const entry = import.meta.resolve('@pandamstyle/compiler/agent');
  const key = 'pandamstyle.rsbuild.fixture.bridge';
  const url = `data:text/javascript,${encodeURIComponent(
    `import { startOwnerBridge as start } from ${JSON.stringify(entry)};
     export const startOwnerBridge = (options) =>
       globalThis[Symbol.for(${JSON.stringify(key)})](start, options);`,
  )}`;
  globalThis[Symbol.for(key)] = wrap;
  let resolutions = 0;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (
        specifier === '@pandamstyle/compiler/agent' &&
        context.parentURL?.endsWith('/packages/rsbuild/src/index.js')
      ) {
        resolutions++;
        return { url, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  t.after(() => {
    hook.deregister();
    delete globalThis[Symbol.for(key)];
  });
  return () => resolutions;
}
