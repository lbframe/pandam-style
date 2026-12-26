/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { createHash } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const {
  cleanup,
  compiler,
  entryPath,
  makeRuntimeDir,
  openHost,
  openWorkspace,
  rawClient,
  startChildOwner,
} = require('./agent-bridge-support');
const {
  hasLoaderHooks,
} = require('../../src/project/candidate/loader-proof.js');
const { openProject } = require('./session-helpers');
const {
  createCandidateWorkerJobs,
} = require('../../src/project/candidate/worker-jobs.js');

afterEach(cleanup);

function register(host, session = host.session) {
  return compiler.startOwnerBridge({
    session,
    host: 'test',
    runtimeDir: host.runtimeDir,
  });
}

function directoryIsOpen(runtimeDir) {
  return fs.readdirSync('/proc/self/fd').some((fd) => {
    try {
      return fs.readlinkSync(`/proc/self/fd/${fd}`) === runtimeDir;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return false;
    }
  });
}

function within(promise, ms = 1000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`close exceeded ${ms} ms`)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

const linux = process.platform === 'linux' ? describe : describe.skip;

linux('AG-02.2 owner bridge release', () => {
  const qualifiedTest = hasLoaderHooks() ? test : test.skip;
  qualifiedTest(
    'KA waits for candidate disposal and collects an asynchronous failure',
    async () => {
      const host = await openHost({ bridge: false });
      const hooks = host.session[compiler.AGENT_SESSION_HOOKS];
      const session = Object.create(host.session);
      const disposalFault = new Error('injected asynchronous disposal fault');
      let startWorker;
      let enterDisposal;
      let releaseDisposal;
      const workerStarted = new Promise((resolve) => {
        startWorker = resolve;
      });
      const disposalEntered = new Promise((resolve) => {
        enterDisposal = resolve;
      });
      const disposalHeld = new Promise((resolve) => {
        releaseDisposal = resolve;
      });
      class ObservedWorker extends Worker {
        constructor(entry, options) {
          super(entry, options);
          if (options.workerData.probe?.mode === 'project') startWorker(this);
        }
      }
      await hooks.ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs({ WorkerClass: ObservedWorker }),
      );
      Object.defineProperty(session, compiler.AGENT_SESSION_HOOKS, {
        value: {
          ...hooks,
          async disposeCandidateScope(scope) {
            await hooks.disposeCandidateScope(scope);
            enterDisposal();
            await disposalHeld;
            throw disposalFault;
          },
        },
      });
      const bridge = await compiler.startOwnerBridge({
        session,
        host: 'test',
        runtimeDir: host.runtimeDir,
        grants: ['consult', 'simulate'],
        candidateLimits: { capacity: 1 },
      });
      expect(bridge.started).toBe(true);
      try {
        const remote = openWorkspace(host);
        expect(await remote.attach()).toMatchObject({ outcome: 'success' });
        const rev = (await remote.dispatch('session.status', {})).identities
          .revision;
        await host.session.validate(rev);
        const file = 'src/business-data.ts';
        const source = fs.readFileSync(host.fixture.src(file));
        const changes = [
          {
            kind: 'edit',
            path: file,
            expectedSha256: createHash('sha256').update(source).digest('hex'),
            edits: [{ start: 0, end: 0, text: '// candidate only\n' }],
          },
        ];
        const created = await remote.dispatch('candidate.create', {
          rev,
          changes,
        });
        expect(created).toMatchObject({
          outcome: 'success',
          result: { limits: { capacity: 1 } },
        });
        expect(
          await remote.dispatch('candidate.create', { rev, changes }),
        ).toMatchObject({
          failure: { reason: 'candidate-capacity' },
        });
        const { candidateId, changeHash } = created.result.receipt;
        const running = remote.dispatch('candidate.check', {
          candidateId,
          changeHash,
        });
        const worker = await within(workerStarted, 5000);
        const directoryFault = new Error(
          'injected directory fault after close',
        );
        const closeFd = fs.closeSync;
        const spy = jest.spyOn(fs, 'closeSync').mockImplementation((fd) => {
          const selected =
            fs.readlinkSync(`/proc/self/fd/${fd}`) === host.runtimeDir;
          closeFd(fd);
          if (selected) throw directoryFault;
        });
        try {
          let settled = false;
          const closing = bridge.close();
          const outcome = closing
            .catch((error) => error)
            .finally(() => {
              settled = true;
            });
          expect(bridge.close()).toBe(closing);
          await within(disposalEntered, 5000);
          expect(settled).toBe(false);
          expect(worker.threadId).toBe(-1);
          expect(directoryIsOpen(host.runtimeDir)).toBe(false);
          expect(fs.readdirSync(host.runtimeDir)).toEqual([]);
          releaseDisposal();
          expect(await within(outcome)).toMatchObject({
            errors: [directoryFault, disposalFault],
          });
          expect((await within(running)).outcome).not.toBe('success');
          expect((await host.session.current()).revision).toEqual(rev);
          expect(fs.readFileSync(host.fixture.src(file))).toEqual(source);
        } finally {
          spy.mockRestore();
        }
      } finally {
        releaseDisposal();
        await bridge.close().catch(() => {});
      }
    },
    30_000,
  );

  test.each(['json', 'key', 'sock', 'socket', 'listener', 'directory'])(
    'KA attempts remaining releases when %s reports a fault',
    async (step) => {
      let listener;
      const createServer = net.createServer;
      const capture = jest
        .spyOn(net, 'createServer')
        .mockImplementation((...args) => {
          listener = createServer(...args);
          return listener;
        });
      let host;
      try {
        host = await openHost();
      } finally {
        capture.mockRestore();
      }

      const { name } = host.bridge;
      const peerPromise = new Promise((resolve) =>
        listener.once('connection', resolve),
      );
      const client = rawClient(entryPath(host.runtimeDir, name, 'sock'));
      const peer = await peerPromise;
      const idlePeerPromise = new Promise((resolve) =>
        listener.once('connection', resolve),
      );
      const idle = rawClient(entryPath(host.runtimeDir, name, 'sock'));
      const idlePeer = await idlePeerPromise;
      const fault = Object.assign(new Error('injected close fault'), {
        code: 'EACCES',
      });
      const unlink = fs.unlinkSync;
      const closeFd = fs.closeSync;
      const listenerClose = listener.close.bind(listener);
      const destroy = peer.destroy.bind(peer);
      const spies = [
        jest.spyOn(fs, 'unlinkSync').mockImplementation((file) => {
          if (path.basename(file) === `${name}.${step}`) throw fault;
          return unlink(file);
        }),
        jest.spyOn(peer, 'destroy').mockImplementation(() => {
          const value = destroy();
          if (step === 'socket') throw fault;
          return value;
        }),
        jest
          .spyOn(listener, 'close')
          .mockImplementation((callback) =>
            listenerClose((error) =>
              callback(step === 'listener' ? fault : error),
            ),
          ),
        jest.spyOn(fs, 'closeSync').mockImplementation((fd) => {
          const fail =
            step === 'directory' &&
            fs.readlinkSync(`/proc/self/fd/${fd}`) === host.runtimeDir;
          closeFd(fd);
          if (fail) throw fault;
        }),
      ];
      try {
        expect(listener.listening).toBe(true);
        expect(directoryIsOpen(host.runtimeDir)).toBe(true);
        const closing = host.bridge.close();
        expect(host.bridge.close()).toBe(closing);
        await expect(within(closing)).rejects.toBe(fault);
        expect(listener.listening).toBe(false);
        expect(directoryIsOpen(host.runtimeDir)).toBe(false);
        expect(await within(client.closed)).toBe(true);
        expect(await within(idle.closed)).toBe(true);
        expect(fs.readdirSync(host.runtimeDir)).toEqual(
          ['json', 'key'].includes(step) ? [`${name}.${step}`] : [],
        );
        expect((await host.session.current()).revision).toBeDefined();
      } finally {
        for (const spy of spies.reverse()) spy.mockRestore();
        peer.destroy();
        idlePeer.destroy();
        if (listener.listening)
          await new Promise((resolve) => listener.close(resolve));
        await host.session.close();
      }
    },
  );

  test('KB closes within one second with a dispatched request held and another connection idle', async () => {
    const host = await openHost({ bridge: false });
    const hooks = host.session[compiler.AGENT_SESSION_HOOKS];
    const session = Object.create(host.session);
    let hold;
    let entered;
    const requestEntered = new Promise((resolve) => (entered = resolve));
    const release = new Promise((resolve) => (hold = resolve));
    let retain = false;
    Object.defineProperty(session, compiler.AGENT_SESSION_HOOKS, {
      value: {
        ...hooks,
        async status(beforeStart) {
          if (retain) {
            entered();
            await release;
          }
          return hooks.status(beforeStart);
        },
      },
    });
    host.bridge = await register(host, session);
    const requester = openWorkspace(host);
    const idle = openWorkspace(host);
    expect((await requester.attach()).outcome).toBe('success');
    expect((await idle.attach()).outcome).toBe('success');
    retain = true;
    try {
      const pending = requester.dispatch('session.status', {});
      await within(requestEntered);
      await within(host.bridge.close());
      await expect(within(pending)).resolves.toMatchObject({
        outcome: 'owner-required',
        failure: { reason: 'owner-closed' },
      });
      await expect(
        within(idle.dispatch('session.status', {})),
      ).resolves.toMatchObject({
        outcome: 'owner-required',
        failure: { reason: 'owner-closed' },
      });
    } finally {
      hold();
    }
  });

  test('KC withdraws only one registration and preserves accepted requests until close', async () => {
    const host = await openHost({ bridge: false });
    const registration = register(host);
    host.bridge = await registration;
    const other = await openHost({ runtimeDir: host.runtimeDir });
    const remote = openWorkspace(host);
    expect((await remote.attach()).outcome).toBe('success');
    expect(fs.readdirSync(host.runtimeDir)).toHaveLength(6);

    registration.withdraw();
    expect(fs.readdirSync(host.runtimeDir).sort()).toEqual(
      ['json', 'key', 'sock'].map((ext) => `${other.bridge.name}.${ext}`),
    );
    expect((await remote.dispatch('session.status', {})).outcome).toBe(
      'success',
    );
    expect(await register(host)).toEqual({
      started: false,
      reason: 'runtime-dir-unsafe',
    });
    await host.bridge.close();

    const next = register(host);
    host.bridge = await next;
    expect(host.bridge.started).toBe(true);
    registration.withdraw();
    expect((await openWorkspace(host).attach()).outcome).toBe('success');
  });

  test('KC withdrawal immediately after the key write prevents socket and descriptor writes', async () => {
    const host = await openHost({ bridge: false });
    const rename = fs.renameSync;
    let observed;
    let registration;
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      rename(from, to);
      if (!to.endsWith('.key')) return;
      const before = fs
        .readdirSync(host.runtimeDir)
        .map((entry) => path.extname(entry));
      registration.withdraw();
      observed = [before, fs.readdirSync(host.runtimeDir)];
    });
    try {
      registration = register(host);
      expect(await registration).toEqual({
        started: false,
        reason: 'withdrawn',
      });
      expect(observed).toEqual([['.key'], []]);
      expect(fs.readdirSync(host.runtimeDir)).toEqual([]);
      expect(directoryIsOpen(host.runtimeDir)).toBe(false);
      expect((await host.session.current()).revision).toBeDefined();
    } finally {
      spy.mockRestore();
    }
  });

  test('KC withdraws during startup with a listening socket and fences the descriptor', async () => {
    const host = await openHost({ bridge: false });
    const listen = net.Server.prototype.listen;
    let entered;
    const listening = new Promise((resolve) => (entered = resolve));
    const spy = jest
      .spyOn(net.Server.prototype, 'listen')
      .mockImplementation(function (socket, callback) {
        return listen.call(this, socket, () =>
          entered({ listener: this, callback }),
        );
      });
    const registration = register(host);
    const { listener, callback } = await within(listening);
    try {
      expect(
        fs
          .readdirSync(host.runtimeDir)
          .map((file) => path.extname(file))
          .sort(),
      ).toEqual(['.key', '.sock']);
      registration.withdraw();
      expect(fs.readdirSync(host.runtimeDir)).toEqual([]);
      expect(listener.listening).toBe(true);
    } finally {
      spy.mockRestore();
      callback();
      host.bridge = await registration;
    }
    expect(host.bridge.started).toBe(true);
    expect(fs.readdirSync(host.runtimeDir)).toEqual([]);
    await host.bridge.close();
    expect(listener.listening).toBe(false);
    expect(directoryIsOpen(host.runtimeDir)).toBe(false);
  });

  test.each([
    ['exit-after-key', ['.key']],
    ['exit-after-socket', ['.key', '.sock']],
  ])(
    'KC process exit sweeps a partial registration at %s',
    async (mode, entries) => {
      const fixture = openProject();
      const runtimeDir = makeRuntimeDir();
      const owner = await startChildOwner(fixture.project, runtimeDir, mode);
      expect(owner.entries).toEqual(entries);
      expect(await owner.exited).toBe(0);
      expect(fs.readdirSync(runtimeDir)).toEqual([]);
    },
  );
});
