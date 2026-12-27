/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-02.1 test owner in its own process: initializes a session on a fixture
 * copy (acquiring the output lease), starts the owner bridge, prints one JSON
 * line and stays alive. SIGTERM stops the bridge, then closes the session;
 * SIGKILL leaves whatever a crash leaves. Not a test suite.
 */

'use strict';

const path = require('path');
const fs = require('fs');
const net = require('net');
const { pathToFileURL } = require('url');

const [project, runtimeDir, bridgeMode = 'bridge', gatedWorker] =
  process.argv.slice(2);
if (gatedWorker != null) {
  const workers = require('node:worker_threads');
  workers.Worker = class extends workers.Worker {
    constructor(entry, options) {
      const check = options.workerData.probe?.mode === 'project';
      const channel = check ? new workers.MessageChannel() : null;
      if (channel != null) {
        options.workerData.testArrival = channel.port2;
        options.transferList = [channel.port2];
      }
      super(
        check || options.workerData.declare === true ? gatedWorker : entry,
        options,
      );
      if (channel != null) {
        channel.port1.once('message', (task) => process.send({ task }));
        this.once('message', ({ ok, reason, detail }) => {
          if (!ok) process.send({ reason, detail });
        });
        this.once('error', (error) => process.send({ error: error.message }));
        this.once('exit', () => {
          channel.port1.close();
          process.send({ threadId: this.threadId });
        });
      }
    }
  };
}

const compiler = require(
  path.resolve(
    __dirname,
    '../../../../.pms-test-support/compiler-inspection.cjs',
  ),
);

const print = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

(async () => {
  const config = require(path.join(project, 'pandamstyle.config.js'));
  const session = compiler.createPublicProjectSession({
    projectId: project,
    rootDir: project,
    definition: (
      await import(pathToFileURL(path.resolve(project, config.definition)).href)
    ).default,
    roots: (config.roots ?? []).map((root) => path.resolve(project, root)),
    outDir: path.resolve(project, config.outDir),
    designSystemFile: config.designSystemFile,
  });
  try {
    await session.initialize();
  } catch (error) {
    print({
      owner: false,
      reason: error?.diagnostics?.[0]?.context?.reason ?? 'error',
    });
    process.exit(0);
  }
  if (bridgeMode === 'exit-after-key' || bridgeMode === 'exit-after-socket') {
    const listen = net.Server.prototype.listen;
    net.Server.prototype.listen = function (socket) {
      const exit = () => {
        const entries = fs
          .readdirSync(runtimeDir)
          .map((file) => path.extname(file))
          .sort();
        fs.writeSync(1, `${JSON.stringify({ entries })}\n`);
        process.exit(0);
      };
      if (bridgeMode === 'exit-after-key') exit();
      return listen.call(this, socket, exit);
    };
  }
  const bridge =
    bridgeMode === 'bridge' || bridgeMode.startsWith('exit-after-')
      ? await compiler.startOwnerBridge({
          session,
          host: 'test',
          runtimeDir,
          ...(gatedWorker == null ? {} : { grants: ['consult', 'simulate'] }),
        })
      : { started: false, reason: 'not-requested' };
  if (gatedWorker != null)
    await session.validate((await session.current()).revision);
  process.on('SIGTERM', async () => {
    await bridge.close?.();
    await session.close();
    process.exit(0);
  });
  // Exit without closing: only the bridge's exit handler cleans up.
  process.on('SIGUSR2', () => process.exit(0));
  // The parent can signal immediately after it reads this readiness line.
  print({
    owner: true,
    started: bridge.started,
    reason: bridge.reason ?? null,
    sessionId: session.sessionId,
    name: bridge.name ?? null,
    pid: process.pid,
  });
  // eslint-disable-next-line pms-interval-released -- the test ends this owner with a signal
  setInterval(() => {}, 1 << 30);
})();
