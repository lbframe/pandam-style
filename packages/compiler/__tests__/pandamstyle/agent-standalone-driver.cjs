/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-02.1 test tooling in its own process: one workspace binding over a
 * project, driven by JSON lines on stdin, one JSON line per answer. It plays
 * the agent's own tooling (AG-02.5), so `session.open` runs the real config
 * loader (a native `import()`, which the Jest module registry replaces) and
 * holds a real output lease that dies with this process. Not a test suite.
 *
 * argv: <projectDir> <runtimeDir> [open <config>]
 *   `open`: dispatch `session.open` at once and print its envelope first.
 * stdin commands, each with an `id`:
 *   { cmd: 'dispatch', grants, request }  the envelope; with `aborted`, the
 *                                         request was cancelled before
 *   { cmd: 'subject' }                    the workspace's subject
 *   { cmd: 'stats' }                      `projectServiceResourceStats()`
 *   { cmd: 'dispose' }                    disposes the workspace
 *   { cmd: 'exit' }                       exits without disposing
 *   { cmd: 'fault', release }             the next output-lease release
 *                                         ('throw': fails; 'hold': waits)
 *   { cmd: 'held' }                       resolves once that release began
 *   { cmd: 'resume' }                     lets a held release finish
 */

'use strict';

const net = require('net');
const path = require('path');
const readline = require('readline');

const compiler = require(
  path.resolve(
    __dirname,
    '../../../../.pms-test-support/compiler-inspection.cjs',
  ),
);

const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

const [projectDir, runtimeDir, mode, config] = process.argv.slice(2);
const workspace = compiler.createWorkspaceBinding({ projectDir, runtimeDir });
const capabilities = new Map();
function capabilityOf(grants) {
  if (grants == null) return undefined;
  const key = [...grants].sort().join();
  if (!capabilities.has(key))
    capabilities.set(key, workspace.mintCapability({ grants }));
  return capabilities.get(key);
}

/**
 * Fault injection for one lease release. The lease is released by closing
 * its listening socket (`api/output-lease.js`), and this process listens on
 * nothing else: the next `net.Server#close` is that release.
 */
let fault = null;
function faultNextRelease(release) {
  const original = net.Server.prototype.close;
  let began;
  fault = { began: new Promise((resolve) => (began = resolve)), resume: null };
  net.Server.prototype.close = function close(...args) {
    net.Server.prototype.close = original;
    began(true);
    if (release === 'throw') throw new Error('injected release failure');
    fault.resume = () => original.apply(this, args);
    return this;
  };
  return true;
}

const COMMANDS = {
  dispatch: ({ grants, request, aborted }) =>
    workspace.dispatch(request, {
      capability: capabilityOf(grants),
      signal: aborted === true ? AbortSignal.abort() : undefined,
    }),
  subject: () => workspace.subject(),
  stats: () => compiler.projectServiceResourceStats(),
  dispose: async () => {
    await workspace.dispose();
    return true;
  },
  exit: () => process.exit(0),
  fault: ({ release }) => faultNextRelease(release),
  held: () => fault.began,
  resume: () => {
    fault.resume();
    return true;
  },
};

(async () => {
  if (mode === 'open')
    print({
      opened: await workspace.dispatch(
        {
          protocolVersion: 1,
          operation: 'session.open',
          input: { config, mode: 'standalone' },
        },
        { capability: capabilityOf(['consult', 'load-config']) },
      ),
      pid: process.pid,
    });
  else print({ ready: true, pid: process.pid });
  // Commands overlap: each line is handled as it arrives, so a test can
  // dispose the workspace while a `session.open` is still running.
  readline
    .createInterface({ input: process.stdin })
    .on('line', async (line) => {
      const { id, cmd, ...rest } = JSON.parse(line);
      try {
        print({ id, value: await COMMANDS[cmd](rest) });
      } catch (error) {
        print({ id, error: String(error?.message ?? error) });
      }
    });
})();
