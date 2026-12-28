/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-02.1 owners in other processes: dead owners, restart identity, lease
 * contention and cleanup paths (AC4 and the targeted verification; design
 * note §3.4, §3.10, §5.2).
 */

'use strict';

const fs = require('fs');
const os = require('node:os');
const path = require('path');
const { once } = require('node:events');
const { hashTree, sha256 } = require('./agent-audit-support');
const {
  cleanup,
  entryPath,
  expectDeclared,
  handshake,
  leaseNames,
  makeRuntimeDir,
  onCleanup,
  openHost,
  openWorkspace,
  startChildOwner,
} = require('./agent-bridge-support');
const {
  hasLoaderHooks,
} = require('../../src/project/candidate/loader-proof.js');
const { openProject, readTree } = require('./session-helpers');

jest.setTimeout(240000);
afterEach(cleanup);

const failureOf = (envelope) => [envelope.outcome, envelope.failure?.reason];

/** A workspace over a project whose owner lives in another process. */
function workspaceFor(project, runtimeDir) {
  return openWorkspace({ project, runtimeDir });
}

function canonicalOutDir(fixture) {
  return path.join(
    fs.realpathSync(path.dirname(fixture.outDir)),
    path.basename(fixture.outDir),
  );
}

const candidateProcessTest =
  process.platform === 'linux' && hasLoaderHooks() ? test : test.skip;

candidateProcessTest.each(['SIGTERM', 'SIGKILL'])(
  '%s stops a live candidate check and releases its process resources',
  async (signal) => {
    const fixture = openProject('valid');
    const runtimeDir = makeRuntimeDir();
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-owner-check-'));
    onCleanup(() => fs.rmSync(scratch, { recursive: true, force: true }));
    const worker = fs.readFileSync(
      path.resolve(
        __dirname,
        '../../../../.pms-test-support/candidate-compiler-load-worker.mjs',
      ),
      'utf8',
    );
    const verify = 'const projectEvidence = project?.verifiedEvidence();';
    expect(worker.split(verify)).toHaveLength(2);
    const gatedWorker = path.join(scratch, 'worker.mjs');
    fs.writeFileSync(
      gatedWorker,
      `import { readlinkSync as testReadlink } from 'node:fs';
       const testTask = workerData.testArrival ? testReadlink('/proc/thread-self') : null;
       ${worker.replace(
         verify,
         `if (workerData.testArrival) {
            workerData.testArrival.postMessage(testTask);
            const gate = new Int32Array(new SharedArrayBuffer(4));
            Atomics.wait(gate, 0, 0, 30_000);
          }
          ${verify}`,
       )}`,
    );
    const owner = await startChildOwner(
      fixture.project,
      runtimeDir,
      'bridge',
      gatedWorker,
    );
    expect(owner).toMatchObject({ owner: true, started: true });
    const exit = once(owner.child, 'exit');
    const closed = once(owner.child, 'close');
    const messages = [];
    owner.child.on('message', (message) => messages.push(message));
    const arrival = once(owner.child, 'message');
    const remote = workspaceFor(fixture.project, runtimeDir);
    const attached = await remote.attach();
    expect(attached.outcome).toBe('success');
    const rev = attached.identities.revision;
    const file = 'src/page.js';
    const created = await remote.dispatch('candidate.create', {
      rev,
      changes: [
        {
          kind: 'edit',
          path: file,
          expectedSha256: sha256(fs.readFileSync(fixture.src(file), 'utf8')),
          edits: [{ start: 0, end: 0, text: '// candidate only\n' }],
        },
      ],
    });
    expect(created.outcome).toBe('success');
    const { candidateId, changeHash } = created.result.receipt;
    const projectBefore = hashTree(fixture.project);
    const scratchBefore = hashTree(scratch);
    const entries = fs.readdirSync(runtimeDir).sort();
    const outDir = canonicalOutDir(fixture);
    let checkSettled = false;
    const checking = remote
      .dispatch('candidate.check', { candidateId, changeHash })
      .finally(() => {
        checkSettled = true;
      });
    const milestone = await Promise.race([
      arrival.then(([message]) => message),
      checking.then((response) => ({ response })),
      exit.then((status) => ({ status })),
    ]);
    expect(milestone).toEqual({
      task: expect.stringMatching(new RegExp(`^${owner.pid}/task/\\d+$`)),
    });
    const task = path.join('/proc', milestone.task);
    expect(fs.existsSync(task)).toBe(true);
    expect(leaseNames(outDir)).toBe(1);
    expect(checkSettled).toBe(false);

    expect(owner.child.kill(signal)).toBe(true);
    expect(await exit).toEqual(
      signal === 'SIGTERM' ? [0, null] : [null, 'SIGKILL'],
    );
    await closed;
    expect((await checking).outcome).not.toBe('success');
    expect(fs.existsSync(task)).toBe(false);
    expect(fs.existsSync(`/proc/${owner.pid}/fd`)).toBe(false);
    expect(leaseNames(outDir)).toBe(0);
    expect(hashTree(fixture.project)).toEqual(projectBefore);
    expect(hashTree(scratch)).toEqual(scratchBefore);
    expect(fs.readdirSync(scratch)).toEqual(['worker.mjs']);
    expect(fs.readdirSync(runtimeDir).sort()).toEqual(
      signal === 'SIGTERM' ? [] : entries,
    );
    expect(messages.slice(1)).toEqual(
      signal === 'SIGTERM' ? [{ threadId: -1 }] : [],
    );
  },
);

describe('AG-02.1 dead and restarted owners (AC4, targeted verification)', () => {
  test('a restarted owner rejects the previous revision and serves the retained generation alongside an invalid edit', async () => {
    const fixture = openProject('valid');
    const publisher = fixture.openPublicSession();
    let published;
    try {
      const { revision } = await publisher.initialize();
      published = await publisher.compile(revision);
    } finally {
      await publisher.close();
    }
    const generated = readTree(fixture.outDir);
    const runtimeDir = makeRuntimeDir();
    const first = await startChildOwner(fixture.project, runtimeDir);
    expect(first).toEqual(
      expect.objectContaining({ owner: true, started: true }),
    );
    const remote = workspaceFor(fixture.project, runtimeDir);
    const attached = await remote.attach();
    expect(attached.identities.sessionId).toBe(first.sessionId);
    const rev = attached.identities.revision;
    expect((await remote.dispatch('check', { rev })).outcome).toBe('success');
    const status = await remote.dispatch('session.status', {});
    expect(status.result.generationId).toBe(published.generationId);

    first.child.kill('SIGKILL');
    await first.exited;
    // A crash leaves the three entries; the lease died with the process.
    expect(fs.readdirSync(runtimeDir).sort()).toEqual(
      ['json', 'key', 'sock'].map((ext) => `${first.name}.${ext}`).sort(),
    );
    expect(leaseNames(canonicalOutDir(fixture))).toBe(0);
    const lost = await remote.dispatch('check', { rev });
    expect(failureOf(lost)).toEqual(['owner-required', 'owner-closed']);
    expectDeclared(lost);
    const dead = await remote.attach();
    expect(failureOf(dead)).toEqual(['owner-required', 'owner-unreachable']);
    expectDeclared(dead);
    // The client deleted nothing.
    expect(fs.readdirSync(runtimeDir).length).toBe(3);

    const page = fixture.src('src/page.js');
    const original = fs.readFileSync(page, 'utf8');
    const edited = original.replace(
      "token('spacing.sm')",
      "token('spacing.missing')",
    );
    expect(edited).not.toBe(original);
    fs.writeFileSync(page, edited);

    const second = await startChildOwner(fixture.project, runtimeDir);
    expect(second.name).toBe(first.name);
    const again = await remote.attach();
    expect(again.outcome).toBe('success');
    expect(again.identities.sessionId).toBe(second.sessionId);
    expect(again.result.previousSessionId).toBe(first.sessionId);
    expect(failureOf(await remote.dispatch('check', { rev }))).toEqual([
      'stale-revision',
      'session-changed',
    ]);
    const currentRev = again.identities.revision;
    const signal = AbortSignal.abort();
    const cancelled = await remote.dispatch(
      'check',
      { rev: currentRev },
      {},
      { signal },
    );
    expect(failureOf(cancelled)).toEqual(['cancelled', 'before-start']);
    expectDeclared(cancelled, 'check');
    const check = await remote.dispatch('check', { rev: currentRev });
    expect(check).toMatchObject({
      outcome: 'constraint-violation',
      identities: { revision: currentRev },
      result: { document: { revision: currentRev } },
    });
    expect(await remote.dispatch('check', { rev: currentRev })).toEqual(check);
    expect(await remote.dispatch('session.status', {})).toMatchObject({
      outcome: 'success',
      identities: { revision: currentRev },
      // The retained generation stays. Only the current revision is invalid.
      result: { ...status.result, validity: 'invalid' },
    });
    expect(readTree(fixture.outDir)).toEqual(generated);
    expect(fs.readFileSync(page, 'utf8')).toBe(edited);

    second.child.kill('SIGTERM');
    expect(await second.exited).toBe(0);
    expect(fs.readdirSync(runtimeDir)).toEqual([]);
  });

  test('process exit without close removes the entries through the exit handler', async () => {
    const fixture = openProject('valid');
    const runtimeDir = makeRuntimeDir();
    const owner = await startChildOwner(fixture.project, runtimeDir);
    expect(fs.readdirSync(runtimeDir).length).toBe(3);
    expect(owner.child.kill('SIGUSR2')).toBe(true);
    expect(await owner.exited).toBe(0);
    expect(owner.child.signalCode).toBeNull();
    expect(fs.readdirSync(runtimeDir)).toEqual([]);
  });
});

describe('AG-02.1 lease contention: one writer, one advertised owner', () => {
  test('two owners started together on one output directory (20 rounds): exactly one holds the lease and advertises', async () => {
    const fixture = openProject('valid');
    const runtimeDir = makeRuntimeDir();
    for (let round = 0; round < 20; round += 1) {
      const results = await Promise.all([
        startChildOwner(fixture.project, runtimeDir),
        startChildOwner(fixture.project, runtimeDir),
      ]);
      const winners = results.filter((result) => result.owner);
      const losers = results.filter((result) => !result.owner);
      expect([round, winners.length, losers.length]).toEqual([round, 1, 1]);
      expect(losers[0].reason).toBe('output-owned');
      expect(winners[0].started).toBe(true);
      expect(leaseNames(canonicalOutDir(fixture))).toBe(1);
      expect(
        fs.readdirSync(runtimeDir).filter((name) => name.endsWith('.json')),
      ).toEqual([`${winners[0].name}.json`]);
      const remote = workspaceFor(fixture.project, runtimeDir);
      const attached = await remote.attach();
      expect(attached.identities.sessionId).toBe(winners[0].sessionId);
      remote.workspace.dispose();
      await losers[0].exited;
      winners[0].child.kill('SIGTERM');
      expect(await winners[0].exited).toBe(0);
    }
    expect(fs.readdirSync(runtimeDir)).toEqual([]);
  });

  test('a failed attachment never creates a writer: an in-process owner stays refused while the child owns', async () => {
    const fixture = openProject('valid');
    const runtimeDir = makeRuntimeDir();
    const owner = await startChildOwner(fixture.project, runtimeDir);
    // The workspace fails to attach (forged key), and still creates nothing.
    fs.writeFileSync(
      entryPath(runtimeDir, owner.name, 'key'),
      handshake.newKey().text,
    );
    const remote = workspaceFor(fixture.project, runtimeDir);
    const failed = await remote.attach();
    expect(failed.outcome).toBe('stale-revision');
    expect(leaseNames(canonicalOutDir(fixture))).toBe(1);
    // A second owner in this process meets the child's lease.
    const host = await openHost({ reuse: fixture, bridge: false }).catch(
      (error) => error,
    );
    expect(host.diagnostics?.[0]?.context?.reason).toBe('output-owned');
  });
});
