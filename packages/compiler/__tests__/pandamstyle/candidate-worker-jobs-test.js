/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import {
  encodeCandidateData,
  hashCandidateBytes,
} from '../../src/project/candidate/identity.js';
import { createCandidateReadSet } from '../../src/project/candidate/read-set.js';
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';
import {
  createCandidateWorkerJobs,
  verifyEvidenceInWorker,
} from '../../src/project/candidate/worker-jobs.js';
import { compiler, openAgentProject } from './agent-helpers.js';

const hold = 'setInterval(() => {}, 1000)';
const reply =
  "require('node:worker_threads').parentPort.postMessage('done');" + hold;
const evidenceEntry = path.resolve(
  __dirname,
  '../../../../.pms-test-support/candidate-evidence-worker.mjs',
);
const evidenceSeal = path.resolve(
  __dirname,
  '../../src/project/candidate/seal-worker-fs.js',
);
const compilerLoadEntry = path.resolve(
  __dirname,
  '../../../../.pms-test-support/candidate-compiler-load-worker.mjs',
);
const workers = [];
class RecordingWorker extends Worker {
  constructor(...args) {
    super(...args);
    this.observedExit = false;
    this.once('exit', () => {
      this.observedExit = true;
    });
    workers.push(this);
  }
}

function expectExited(worker) {
  expect(worker.observedExit).toBe(true);
  expect(worker.threadId).toBe(-1);
}

beforeEach(() => {
  workers.length = 0;
});

test('a result, cancellation and a crash settle only after exit and release the slot', async () => {
  const jobs = createCandidateWorkerJobs({ WorkerClass: RecordingWorker });
  try {
    const active = jobs.start(hold, {}, { eval: true });
    expect(await jobs.start(reply, {}, { eval: true }).result).toEqual({
      ok: false,
      reason: 'check-concurrency',
    });
    active.cancel();
    expect(await active.result).toEqual({ ok: false, reason: 'cancelled' });
    expectExited(workers[0]);
    expect(await jobs.start(reply, {}, { eval: true }).result).toEqual({
      ok: true,
      value: 'done',
    });
    expectExited(workers[1]);
    expect(
      await jobs.start('throw new Error()', {}, { eval: true }).result,
    ).toEqual({
      ok: false,
      reason: 'worker-crashed',
    });
    expectExited(workers[2]);
  } finally {
    await jobs.close();
  }
});

test('a time-limited helper releases its slot after exit', async () => {
  const jobs = createCandidateWorkerJobs({
    WorkerClass: RecordingWorker,
    timeoutMs: 100,
  });
  try {
    expect(await jobs.start(hold, {}, { eval: true }).result).toEqual({
      ok: false,
      reason: 'time-limit',
    });
    expectExited(workers[0]);
    const next = jobs.start(hold, {}, { eval: true });
    expect(workers).toHaveLength(2);
    next.cancel();
    await next.result;
    expectExited(workers[1]);
  } finally {
    await jobs.close();
  }
});

test('closing the owner awaits all workers, including the evidence waiter', async () => {
  const project = await openAgentProject();
  try {
    const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
    const jobs = await hooks.ownCandidateWorkerJobs(() =>
      createCandidateWorkerJobs({
        WorkerClass: RecordingWorker,
        concurrency: 2,
      }),
    );
    const first = jobs.start(hold, {}, { eval: true });
    const second = verifyEvidenceInWorker(jobs, evidenceEntry, os.tmpdir(), {
      facts: {},
      listings: {},
    });
    await Promise.all([project.close(), project.close()]);
    expect(await first.result).toEqual({ ok: false, reason: 'session-closed' });
    expect(await second).toEqual({ verified: false, reason: 'session-closed' });
    expect(workers).toHaveLength(2);
    workers.forEach(expectExited);
    expect(await jobs.start(reply, {}, { eval: true }).result).toEqual({
      ok: false,
      reason: 'session-closed',
    });
  } finally {
    await project.close();
  }
});

const linuxTest = process.platform === 'linux' ? test : test.skip;
linuxTest(
  'terminating an owner process removes its worker thread',
  async () => {
    const child = spawn(process.execPath, ['-'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const closed = once(child, 'close');
    const started = once(child.stdout, 'data');
    child.stderr.resume();
    child.stdin.end(`
    const { Worker } = require('node:worker_threads');
    const worker = new Worker(\`
      const { parentPort } = require('node:worker_threads');
      parentPort.postMessage(require('node:fs').readlinkSync('/proc/thread-self'));
      setInterval(() => {}, 1000);
    \`, { eval: true });
    worker.once('message', (thread) => process.stdout.write(thread));
  `);
    try {
      const [thread] = await Promise.race([
        started,
        closed.then(() => {
          throw new Error('Owner exited before its worker started');
        }),
      ]);
      const task = path.join('/proc', thread.toString());
      expect(fs.existsSync(task)).toBe(true);
      child.kill('SIGTERM');
      expect(await closed).toEqual([null, 'SIGTERM']);
      expect(fs.existsSync(task)).toBe(false);
    } finally {
      if (child.exitCode == null && child.signalCode == null) child.kill();
      await closed;
    }
  },
  10_000,
);

test('the evidence seal refuses ambient fs calls, including existing ESM views', async () => {
  const jobs = createCandidateWorkerJobs({ WorkerClass: RecordingWorker });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-evidence-seal-'));
  try {
    const target = path.join(root, 'forbidden');
    const probe = `
      const { parentPort, workerData } = require('node:worker_threads');
      const { pathToFileURL } = require('node:url');
      (async () => {
        const named = await import('node:fs');
        const fs = require('node:fs');
        const { sealWorkerFilesystem } = await import(pathToFileURL(workerData.seal));
        const violated = sealWorkerFilesystem();
        const refusals = [];
        for (const call of [
          () => fs.writeFileSync(workerData.target, 'x'),
          () => named.readFileSync(workerData.target),
          () => fs.promises.writeFile(workerData.target, 'x'),
        ]) {
          try { await call(); } catch (error) { refusals.push(error.message); }
        }
        parentPort.postMessage({ refusals, violated: violated() });
      })();
    `;
    const job = jobs.start(
      probe,
      { seal: evidenceSeal, target },
      { eval: true },
    );
    expect(await job.result).toEqual({
      ok: true,
      value: {
        refusals: Array(3).fill('isolation-violation'),
        violated: true,
      },
    });
    expectExited(workers[0]);
    expect(fs.readdirSync(root)).toEqual([]);
  } finally {
    await jobs.close();
    fs.rmSync(root, { force: true, recursive: true });
  }
});

const loaderTest = hasLoaderHooks() ? test : test.skip;
loaderTest(
  'the sealed loader catches optional resolution changes and bytes on the loaded path',
  async () => {
    const jobs = createCandidateWorkerJobs({ WorkerClass: RecordingWorker });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-load-ledger-'));
    try {
      const entry = path.join(root, 'entry.mjs');
      const optional = path.join(root, 'optional.cjs');
      fs.writeFileSync(
        entry,
        `
      import { createRequire } from 'node:module';
      const require = createRequire(import.meta.url);
      try { require('./optional.cjs'); } catch {}
    `,
      );
      const run = async (declared, filename = entry) => {
        const result = await jobs.start(compilerLoadEntry, {
          entry: filename,
          declared,
        }).result;
        expect(result.ok).toBe(true);
        expectExited(workers[workers.length - 1]);
        return result.value;
      };
      const absent = await run();
      expect(absent.ok).toBe(true);
      expect(await run(absent.record)).toMatchObject({
        ok: true,
        compilerDigest: absent.compilerDigest,
      });
      const unlisted = path.join(root, 'unlisted.mjs');
      fs.writeFileSync(unlisted, 'export const found = true;');
      expect(await run(absent.record, unlisted)).toMatchObject({
        ok: false,
        reason: 'compiler-identity-mismatch',
        detail: 'undeclared-load',
      });
      fs.writeFileSync(optional, 'module.exports = 1;');
      expect(await run(absent.record)).toMatchObject({
        ok: false,
        reason: 'compiler-identity-mismatch',
        detail: 'request-retargeted',
      });
      const present = await run();
      expect(present.ok).toBe(true);
      fs.writeFileSync(optional, 'module.exports = 2;');
      expect(await run(present.record)).toMatchObject({
        ok: false,
        reason: 'compiler-identity-mismatch',
        detail: 'file-changed',
      });
      fs.unlinkSync(optional);
      expect(await run(present.record)).toMatchObject({
        ok: false,
        reason: 'compiler-identity-mismatch',
        detail: 'request-retargeted',
      });
    } finally {
      await jobs.close();
      fs.rmSync(root, { force: true, recursive: true });
    }
  },
);

loaderTest(
  'a module body cannot read an undeclared file through a loader bracket',
  async () => {
    const jobs = createCandidateWorkerJobs({ WorkerClass: RecordingWorker });
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-load-body-'));
    try {
      const entry = path.join(root, 'entry.mjs');
      fs.writeFileSync(
        path.join(root, 'dependency.txt'),
        'compiler-dependency',
      );
      fs.writeFileSync(
        entry,
        `
      import { readFileSync } from 'node:fs';
      try { readFileSync(new URL('./dependency.txt', import.meta.url)); } catch {}
    `,
      );
      expect(await jobs.start(compilerLoadEntry, { entry }).result).toEqual({
        ok: true,
        value: { ok: false, reason: 'isolation-violation', detail: undefined },
      });
      expectExited(workers[0]);
    } finally {
      await jobs.close();
      fs.rmSync(root, { force: true, recursive: true });
    }
  },
);

test('the private worker verifies evidence and reports a changed path after it exits', async () => {
  const jobs = createCandidateWorkerJobs({ WorkerClass: RecordingWorker });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-evidence-'));
  try {
    const rootDir = fs.realpathSync.native(root);
    const file = path.join(rootDir, 'source.js');
    const source = 'export const value = 0;';
    fs.writeFileSync(file, source);
    const reads = createCandidateReadSet(
      {
        config: encodeCandidateData({
          rootDir,
          outDir: path.join(rootDir, 'generated'),
        }),
        sources: { 'source.js': hashCandidateBytes(source) },
        hostSourceOverlays: {},
      },
      fs,
    );
    reads.readSource('source.js');
    const { evidence } = reads.evidence();
    expect(
      await verifyEvidenceInWorker(jobs, evidenceEntry, rootDir, evidence),
    ).toEqual({ verified: true });
    expectExited(workers[0]);
    fs.writeFileSync(file, 'export const value = 1;');
    expect(
      await verifyEvidenceInWorker(jobs, evidenceEntry, rootDir, evidence),
    ).toEqual({
      verified: false,
      reason: 'base-diverged',
      paths: ['source.js'],
    });
    expectExited(workers[1]);
    expect(fs.readdirSync(rootDir)).toEqual(['source.js']);
  } finally {
    await jobs.close();
    fs.rmSync(root, { force: true, recursive: true });
  }
});
