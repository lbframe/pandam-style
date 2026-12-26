/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-10.1: what a long session needs of its owner. Cancel of one request,
 * release of what a client gave up, fairness between clients, the four facts of
 * `session.status`, `session.close`, and the answers to a repeated request.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const {
  cleanup,
  compiler,
  entryPath,
  expectDeclared,
  frames,
  handshake,
  hashTree,
  leaseNames,
  makeRuntimeDir,
  negotiatingOwner,
  onCleanup,
  openHost,
  openWorkspace,
  rawAuthenticated,
  rawClient,
} = require('./agent-bridge-support');
const { startDriver } = require('./agent-standalone-support');
const { openAgentProject, sha256 } = require('./agent-helpers');
const { openProject } = require('./session-helpers');

jest.setTimeout(120000);
afterEach(cleanup);

// The candidate worker qualifies one Node version (compiler-graph.js).
const qualifiedTest = process.version === 'v22.22.0' ? test : test.skip;
const PAGE = 'src/page.js';
const GRANTS = ['consult', 'simulate'];
const reasonOf = ({ outcome, failure }) => [outcome, failure?.reason ?? null];

async function until(read, what) {
  const deadline = Date.now() + 20000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const hooksOf = (host) => host.session[compiler.AGENT_SESSION_HOOKS];
const tableOf = (host) =>
  hooksOf(host).candidateRetained((manager) => manager?.stats() ?? null);

/** Keeps the owner queue busy until the returned function is called. */
function holdQueue(host) {
  const held = Promise.withResolvers();
  hooksOf(host).candidateApplyStep(() => held.promise);
  return held.resolve;
}

async function attachedHost(options = {}) {
  const host = await openHost({
    bridgeOptions: { grants: GRANTS },
    ...options,
  });
  const client = openWorkspace(host);
  const attached = await client.attach();
  expect(attached.outcome).toBe('success');
  const rev = attached.identities.revision;
  return { host, client, rev };
}

const insertion = (host, text) => ({
  kind: 'edit',
  path: PAGE,
  expectedSha256: sha256(fs.readFileSync(host.fixture.src(PAGE))),
  edits: [{ start: 0, end: 0, text }],
});

async function edit(host, change) {
  const file = host.fixture.src(PAGE);
  fs.writeFileSync(file, change(fs.readFileSync(file, 'utf8')));
  const { revision } = await host.session.applyChanges({
    baseRevision: (await host.session.current()).revision,
    mode: 'verified-explicit',
    changed: [file],
    added: [],
    removed: [],
    renamed: [],
  });
  return revision;
}

describe('cancel of one request', () => {
  qualifiedTest(
    'a running check stops, its worker is gone, and the connection and the revision stay',
    async () => {
      const { host, client, rev } = await attachedHost();
      await client.dispatch('check', { rev });
      const created = await client.dispatch('candidate.create', {
        rev,
        changes: [insertion(host, '// candidate\n')],
      });
      expect(created.outcome).toBe('success');
      const { candidateId, changeHash } = created.result.receipt;
      const observer = openWorkspace(host);
      await observer.attach();
      const state = async () =>
        (
          await observer.dispatch('candidate.read', {
            candidateId,
            part: 'summary',
          })
        ).result.receipt.state;

      const controller = new AbortController();
      const running = client.dispatch(
        'candidate.check',
        { candidateId, changeHash },
        {},
        { signal: controller.signal },
      );
      await until(
        async () => (await state()) === 'checking',
        'a running check',
      );
      controller.abort();
      const cancelled = await running;
      expect(reasonOf(cancelled)).toEqual(['cancelled', 'cancelled']);
      expectDeclared(cancelled);
      expect(await state()).toBe('created');

      // The slot is free, on the same connection.
      const again = await client.dispatch('candidate.check', {
        candidateId,
        changeHash,
      });
      expect(again.outcome).toBe('success');
      expect(again.identities.revision).toEqual(rev);
      expect(client.workspace.subject()).toMatchObject({ closed: false });
    },
  );

  test('a request still in the queue never starts, and the next one is served', async () => {
    const { host, client, rev } = await attachedHost();
    const release = holdQueue(host);
    const controller = new AbortController();
    const waiting = client.dispatch(
      'check',
      { rev },
      {},
      { signal: controller.signal },
    );
    const next = client.dispatch('session.status', {});
    // The frame of the request leaves in a later step than this call.
    await new Promise((resolve) => setTimeout(resolve, 100));
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    expect(reasonOf(await waiting)).toEqual(['cancelled', 'before-start']);
    const status = await next;
    expect(status.outcome).toBe('success');
    // A check records its verdict. This one did nothing.
    expect(status.result.validity).toBe('not-validated');
  });

  qualifiedTest(
    'a candidate that nobody waits for is not kept: cancelled, or its connection lost',
    async () => {
      const { host, client, rev } = await attachedHost();
      await client.dispatch('check', { rev });
      const input = { rev, changes: [insertion(host, '// candidate\n')] };
      const controller = new AbortController();
      const creating = client.dispatch(
        'candidate.create',
        input,
        {},
        { signal: controller.signal },
      );
      await until(() => tableOf(host)?.reservations === 1, 'the first pass');
      controller.abort();
      const cancelled = await creating;
      expect(reasonOf(cancelled)).toEqual(['cancelled', 'cancelled']);
      expectDeclared(cancelled);
      expect(tableOf(host)).toEqual({
        candidates: 0,
        reservations: 0,
        retained: 0,
      });

      // Later creations have no worker to wait for, so hold their queue step.
      const lost = openWorkspace(host);
      await lost.attach();
      const release = holdQueue(host);
      const orphan = lost.dispatch('candidate.create', input);
      await new Promise((resolve) => setTimeout(resolve, 100));
      lost.workspace.dispose();
      expect(reasonOf(await orphan)).toEqual([
        'owner-required',
        'owner-closed',
      ]);
      await new Promise((resolve) => setTimeout(resolve, 100));
      release();
      expect((await client.dispatch('session.status', {})).outcome).toBe(
        'success',
      );
      expect(tableOf(host).candidates).toBe(0);
    },
  );
});

describe('cancel frames', () => {
  const request = (seq) => ({
    t: 'request',
    seq,
    request: { protocolVersion: 1, operation: 'session.status', input: {} },
  });
  const cancel = (seq) => ({ t: 'cancel', seq });
  const join = (...list) => Buffer.concat(list.map(frames.encodeFrame));

  async function versioned(host, bridge) {
    const { name } = host.bridge;
    const text = fs.readFileSync(entryPath(host.runtimeDir, name, 'key'));
    const key = { bytes: Buffer.from(text.toString('latin1'), 'base64') };
    const client = rawClient(entryPath(host.runtimeDir, name, 'sock'));
    await client.connected;
    const cn = handshake.nonce();
    client.send({ t: 'hello', bridge, cn });
    const { sn, sessionId, bridge: chosen } = await client.next(1);
    client.send({
      t: 'auth',
      proof: handshake.proof(key, 'client', name, cn, sn, sessionId),
    });
    expect((await client.next(2)).t).toBe('ready');
    return { client, chosen };
  }

  test('one request has one answer, wherever its cancellation meets it', async () => {
    const host = await openHost();
    const { client, chosen } = await versioned(host, [1, 2]);
    expect(chosen).toBe(2);
    // With its request in one write.
    client.write(join(request(1), cancel(1)));
    expect((await client.next(3)).envelope.failure.reason).toBe('before-start');
    // After the answer, in one write with the next request, byte by byte.
    client.send(request(2));
    expect((await client.next(4)).envelope.outcome).toBe('success');
    for (const byte of join(cancel(2), request(3)))
      client.write(Buffer.of(byte));
    expect(await client.next(5)).toMatchObject({
      seq: 3,
      envelope: { outcome: 'success' },
    });
    expect(client.frames).toHaveLength(5);
    expect(client.isClosed()).toBe(false);
  });

  test.each([
    ['a second cancellation', [request(1), cancel(1), cancel(1)]],
    ['a cancellation of a later request', [request(1), cancel(3)]],
    ['another request', [request(1), request(2)]],
    ['a field of its own', [request(1), { ...cancel(1), grants: [] }]],
  ])('%s during a request ends the connection', async (_, list) => {
    const host = await openHost();
    const { client } = await versioned(host, [1, 2]);
    const release = holdQueue(host);
    client.write(join(...list));
    expect(await client.next(3)).toEqual({
      t: 'error',
      seq: null,
      outcome: 'invalid-input',
      reason: 'pipelined-request',
    });
    expect(await client.closed).toBe(true);
    release();
  });

  test('a client of version 1 is served as before, and has no cancel frame', async () => {
    const host = await openHost();
    const { client, chosen } = await versioned(host, [1]);
    expect(chosen).toBe(1);
    client.send(request(1));
    expect((await client.next(3)).envelope.outcome).toBe('success');
    const release = holdQueue(host);
    client.write(join(request(2), cancel(2)));
    expect((await client.next(4)).reason).toBe('pipelined-request');
    release();
  });

  test('an owner of version 1 never gets the frame, and one of version 2 gets it once', async () => {
    for (const [bridge, expected] of [
      [1, ['request']],
      [2, ['request', 'cancel']],
    ]) {
      const host = await openHost();
      const { seen } = await negotiatingOwner(host, { bridge, answer: false });
      const client = openWorkspace(host);
      expect((await client.attach()).outcome).toBe('success');
      const controller = new AbortController();
      const answer = client.dispatch(
        'session.status',
        {},
        {},
        { signal: controller.signal },
      );
      await until(() => seen.frames.length === 1, 'the request');
      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(seen.frames.map(({ t }) => t)).toEqual(expected);
      client.workspace.dispose();
      expect(reasonOf(await answer)).toEqual([
        'owner-required',
        'owner-closed',
      ]);
    }
  });
});

test('fairness: with every other connection busy, a request waits for one request of each', async () => {
  const host = await openHost();
  const others = [];
  for (let index = 1; index < frames.CONNECTION_LIMIT; index += 1)
    others.push(
      (await rawAuthenticated(host.runtimeDir, host.bridge.name)).client,
    );
  const client = openWorkspace(host);
  await client.attach();
  let served = 0;
  const load = { stop: false };
  const flood = others.map(async (other) => {
    for (let seq = 1; !load.stop; seq += 1) {
      other.send({
        t: 'request',
        seq,
        request: { protocolVersion: 1, operation: 'session.status', input: {} },
      });
      await other.next(2 + seq);
      served += 1;
    }
  });
  await until(() => served > 200, 'the load');
  const waits = [];
  for (let round = 0; round < 20; round += 1) {
    const before = served;
    expect((await client.dispatch('session.status', {})).outcome).toBe(
      'success',
    );
    waits.push(served - before);
  }
  load.stop = true;
  await Promise.all(flood);
  // One in the queue before it, and one whose answer was on its way.
  expect(Math.max(...waits)).toBeLessThanOrEqual(2 * others.length);
});

qualifiedTest(
  'session.status states the owner, the candidate, the generation and the revision apart',
  async () => {
    const { host, client, rev } = await attachedHost();
    const status = async () =>
      (await client.dispatch('session.status', {})).result;
    const owner = { kind: 'attached', host: 'test' };
    expect(await status()).toEqual({
      initialized: true,
      owner,
      validity: 'not-validated',
      generationId: null,
      publishedRevision: null,
      candidate: null,
      hostFailure: null,
    });
    await host.session.compile(rev);
    const { result } = await client.dispatch('candidate.create', {
      rev,
      changes: [insertion(host, '// candidate\n')],
    });
    const { candidateId, changeHash } = result.receipt;
    expect((await status()).candidate).toBeNull();
    await client.dispatch('candidate.check', { candidateId, changeHash });
    const published = {
      initialized: true,
      owner,
      validity: 'valid',
      generationId: 1,
      publishedRevision: rev,
      candidate: {
        candidateId,
        revision: rev,
        verdict: { ok: true, complete: true },
      },
      hostFailure: null,
    };
    expect(await status()).toEqual(published);

    // An invalid revision moves nothing but the revision and its validity.
    const invalid = await edit(host, (text) =>
      text.replace("'spacing.sm'", "'spacing.absent'"),
    );
    expect(await status()).toEqual({ ...published, validity: 'not-validated' });
    await client.dispatch('check', { rev: invalid });
    expect(await status()).toEqual({ ...published, validity: 'invalid' });
    expect(
      (await client.dispatch('session.status', {})).identities.revision,
    ).toEqual(invalid);

    await client.dispatch('candidate.discard', { candidateId });
    expect((await status()).candidate).toEqual({
      ...published.candidate,
      candidateId: null,
    });
  },
);

describe('session.close', () => {
  const ALL = ['consult', 'load-config', 'manage-session'];
  // A config is loaded with import(), so the tooling runs in its own process.
  async function openTool(project, runtimeDir) {
    const { dispatch: send } = await startDriver(project, runtimeDir);
    const dispatch = (operation, input, grants = ALL) =>
      send(operation, input, { grants });
    return {
      dispatch,
      open: () =>
        dispatch('session.open', {
          config: 'pandamstyle.config.js',
          mode: 'standalone',
        }),
      close: (sessionId, grants) =>
        dispatch('session.close', { sessionId }, grants),
    };
  }

  test('session.close, repeated, gives the same answer', async () => {
    const fixture = openProject('valid');
    const tool = await openTool(fixture.project, makeRuntimeDir());
    const first = (await tool.open()).identities.revision;
    const { sessionId } = first;
    const denied = await tool.close(sessionId, ['consult', 'load-config']);
    expect(reasonOf(denied)).toEqual(['denied-access', 'missing-grant']);
    const unknown = await tool.close('00000000-0000-4000-8000-000000000000');
    expect(reasonOf(unknown)).toEqual(['invalid-input', 'unknown-session']);
    expectDeclared(unknown);
    expect(leaseNames(fixture.outDir)).toBe(1);

    const closed = await Promise.all([
      tool.close(sessionId),
      tool.close(sessionId),
    ]);
    expect(leaseNames(fixture.outDir)).toBe(0);
    closed.push(await tool.close(sessionId));
    for (const answer of closed) {
      expect(answer.outcome).toBe('success');
      expect(answer.result).toEqual({ sessionId, closed: true });
    }
    expect(reasonOf(await tool.dispatch('check', { rev: first }))).toEqual([
      'owner-required',
      'owner-closed',
    ]);

    // The next session is another one, and a late repeat does not touch it.
    const next = (await tool.open()).identities.revision;
    expect(next.sessionId).not.toBe(sessionId);
    expect((await tool.close(sessionId)).result).toEqual({
      sessionId,
      closed: true,
    });
    expect((await tool.dispatch('check', { rev: next })).outcome).toBe(
      'success',
    );
    expect(reasonOf(await tool.dispatch('check', { rev: first }))).toEqual([
      'stale-revision',
      'session-changed',
    ]);
  });

  test('the session of a host is never closed, whatever the grants', async () => {
    const host = await openHost();
    const tool = await openTool(host.project, host.runtimeDir);
    const attached = await tool.dispatch('session.attach', {
      protocolVersions: [1],
    });
    const { revision } = attached.identities;
    const refused = await tool.close(revision.sessionId);
    expect(reasonOf(refused)).toEqual(['denied-access', 'host-session']);
    expectDeclared(refused);
    expect((await tool.dispatch('check', { rev: revision })).outcome).toBe(
      'success',
    );
    // The owner itself does not serve the operation either.
    const wire = await compiler.connectOwner({
      projectDir: host.project,
      runtimeDir: host.runtimeDir,
    });
    const direct = await wire.request({
      protocolVersion: 1,
      operation: 'session.close',
      input: { sessionId: revision.sessionId },
    });
    wire.close();
    expect(reasonOf(direct.envelope)).toEqual([
      'unsupported-capability',
      'binding',
    ]);
  });

  test('a workspace remembers its last 64 sessions, and no more', async () => {
    const fixture = openProject('valid');
    const tool = await openTool(fixture.project, makeRuntimeDir());
    const revisions = [];
    for (let index = 0; index < 66; index += 1) {
      // The output has one owner, so each session ends before the next.
      if (index > 0) await tool.close(revisions.at(-1).sessionId);
      revisions.push((await tool.open()).identities.revision);
    }
    const reasons = [];
    for (const rev of revisions)
      reasons.push(reasonOf(await tool.dispatch('check', { rev }))[1]);
    expect(reasons).toEqual([
      'foreign-identity',
      ...Array(64).fill('session-changed'),
      null,
    ]);
    expect(reasonOf(await tool.close(revisions[0].sessionId))[1]).toBe(
      'unknown-session',
    );
  });
});

test('an edit that nobody declared: the commit publishes the declared bytes under their identities, once', async () => {
  const host = await openHost();
  const { session, fixture } = host;
  const { revision } = await session.current();
  await session.validate(revision);
  const reference = await session.preparePublication(revision);
  const file = fixture.src(PAGE);
  const declared = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(
    file,
    declared.replace("'spacing.sm'", "'spacing.undeclared'"),
  );
  // Validating again keeps the ticket: the revision is still the same one.
  expect((await session.validate(revision)).ok).toBe(true);
  const receipt = await session.commitPrepared(reference);
  expect(receipt.associationRevision).toEqual(revision);
  const published = hashTree(fixture.outDir);
  await expect(session.commitPrepared(reference)).rejects.toMatchObject({
    diagnostics: [{ context: { reason: 'ticket-stale' } }],
  });
  expect((await session.current()).generation.generationId).toBe(
    receipt.generationId,
  );
  expect(hashTree(fixture.outDir)).toEqual(published);

  // The same as a publication of the declared bytes on disk.
  const clean = await openHost();
  const cleanRevision = (await clean.session.current()).revision;
  await clean.session.compile(cleanRevision);
  const { outDir } = clean.fixture;
  const outputs = Object.keys(hashTree(outDir)).filter((name) =>
    /\.(css|js)$/.test(name),
  );
  expect(outputs).toEqual(
    expect.arrayContaining(['js/src/page.js', 'styles.css']),
  );
  for (const name of outputs)
    expect([
      name,
      fs.readFileSync(path.join(fixture.outDir, name), 'utf8'),
    ]).toEqual([name, fs.readFileSync(path.join(outDir, name), 'utf8')]);

  // Once declared, the edit is a new revision with a verdict of its own.
  const next = await edit(host, (text) => text);
  expect(next.revisionId).toBe(revision.revisionId + 1);
  expect((await session.validate(next)).ok).toBe(false);
  expect(hashTree(fixture.outDir)).toEqual(published);
});

test('audit.materialize, repeated, writes the same document and gives the same receipt', async () => {
  const project = await openAgentProject('valid');
  onCleanup(() => project.close());
  const rev = await project.revision();
  await project.session.compile(rev);
  const capability = project.binding.mintCapability({
    grants: ['consult', 'materialize-audit'],
  });
  const input = { rev, expectedGenerationId: 1 };
  const call = () =>
    project.dispatch('audit.materialize', input, {}, { capability });
  const first = await call();
  expect(first.outcome).toBe('success');
  const bytes = fs.readFileSync(first.result.path);
  const tree = hashTree(project.fixture.project);
  for (const again of [await call(), ...(await Promise.all([call(), call()]))])
    expect([again.outcome, again.result]).toEqual(['success', first.result]);
  expect(fs.readFileSync(first.result.path)).toEqual(bytes);
  expect(hashTree(project.fixture.project)).toEqual(tree);
});
