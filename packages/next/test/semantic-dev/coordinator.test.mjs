/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createCoordinator } from '../../src/coordinator.js';
import { createSupervisor } from '../../src/supervisor.js';
import transport from '../../src/transport-client.cjs';
import inspection from '../../../../.pms-test-support/compiler-inspection.cjs';
import {
  fixture,
  definition,
  source,
  hash,
  request,
  current,
  status,
  canonical,
} from './coordinator-fixture.mjs';

const codeOf = (error) => error.code ?? error.diagnostics?.[0]?.code;

function agentRuntime(t) {
  const runtimeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pmsrt-'));
  const previous = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtimeHome;
  t.after(() => {
    if (previous == null) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previous;
    fs.rmSync(runtimeHome, { recursive: true, force: true });
  });
  return path.join(runtimeHome, 'pandamstyle');
}

function agentClient(t, projectDir, runtimeDir) {
  const workspace = inspection.createWorkspaceBinding({
    projectDir,
    runtimeDir,
  });
  t.after(() => workspace.dispose());
  const capability = workspace.mintCapability({
    grants: ['consult', 'materialize-audit', 'publish'],
  });
  return (operation, input) =>
    workspace.dispatch(
      { protocolVersion: 1, operation, input },
      { capability },
    );
}

const attach = (call) => call('session.attach', { protocolVersions: [1] });

for (const command of ['dev', 'build']) {
  test(
    `supervised ${command} agents consult the exact revision during a host transform`,
    { timeout: 15000, skip: process.platform !== 'linux' },
    async (t) => {
      const item = fixture();
      t.after(() => item.cleanup());
      const meta = { description: 'Ink used by the supervised transform.' };
      const agentDefinition = structuredClone(definition);
      agentDefinition.tokens.colors.ink.meta = meta;
      const runtimeDir = agentRuntime(t);
      const clients = Array.from({ length: 2 }, () =>
        agentClient(t, item.root, runtimeDir),
      );
      const assertAbsent = async () => {
        const reply = await attach(clients[0]);
        assert.equal(reply.outcome, 'owner-required');
        assert.equal(reply.failure.reason, 'owner-absent');
      };
      const supervisor = await createSupervisor(item.root, { command });
      const host = (method, payload, identity) =>
        transport.request(supervisor.credentialFile, method, payload, identity);
      const registration = {
        root: item.root,
        command,
        options: {
          ...item.options,
          definition: agentDefinition,
          agent: undefined,
          publicationMode: command === 'dev' ? 'semantic-dev' : 'strict',
        },
      };
      let revision;
      try {
        await assertAbsent();
        const registered = await Promise.all([
          host('register', registration),
          host('register', registration),
        ]);
        assert.deepEqual(registered[0], registered[1]);
        const owner = registered[0];
        const attaches = await Promise.all(clients.map(attach));
        for (const reply of attaches) {
          assert.equal(reply.outcome, 'success');
          assert.deepEqual(reply.result.granted, ['consult']);
          assert.equal(reply.identities.sessionId, owner.sessionId);
        }

        const descriptor = current(owner);
        revision = descriptor.associationRevision;
        assert.match(descriptor.designSystem.registryDigest, /^[0-9a-f]{16}$/);
        assert.equal(descriptor.accepted, command === 'dev');
        const manifest = descriptor.files.find(
          ({ kind }) => kind === 'manifest',
        );
        assert.ok(manifest);
        const manifestBytes = fs.readFileSync(manifest.path);
        assert.equal(hash(manifestBytes), manifest.sha256);
        const { semantics } = JSON.parse(manifestBytes);
        assert.equal(semantics.schemaVersion, 1);
        assert.deepEqual(
          semantics.entities.find(({ entity }) => entity.token === 'colors.ink')
            ?.meta,
          meta,
        );
        assert.match(semantics.discoveryDigest, /^[a-f0-9]{64}$/);
        const publicIdentities = {
          projectId: owner.projectId,
          sessionId: owner.sessionId,
          revision,
          designSystem: {
            systemId: descriptor.designSystem.systemId,
            registryDigest: null,
          },
          discovery: {
            schemaVersion: semantics.schemaVersion,
            digest: semantics.discoveryDigest,
          },
        };
        for (const reply of attaches)
          assert.deepEqual(reply.identities, publicIdentities);
        const stateFile = item.file('.generated.pms-state.json');
        assert.equal(fs.existsSync(stateFile), command === 'dev');

        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();
        const readFile = fsp.readFile;
        const held = t.mock.method(fsp, 'readFile', async (file, ...args) => {
          if (file === descriptor.descriptorFile) {
            entered.resolve();
            await release.promise;
          }
          return readFile(file, ...args);
        });
        const transforming = host('transform', request(owner, item), owner);
        try {
          await Promise.race([
            entered.promise,
            transforming.then(() =>
              assert.fail('transform did not reach the read gate'),
            ),
          ]);
          await Promise.all(
            clients.map(async (call) => {
              const status = await call('session.status', {});
              assert.equal(status.outcome, 'success');
              assert.deepEqual(status.identities, publicIdentities);
              assert.equal(
                status.result.generationId,
                descriptor.generationId ?? null,
              );
              const check = await call('check', { rev: revision });
              assert.equal(check.outcome, 'success');
              assert.deepEqual(check.identities, status.identities);
              assert.equal(check.result.document.ok, true);
              assert.deepEqual(check.result.document.revision, revision);
              assert.deepEqual(
                check.result.document.designSystem,
                publicIdentities.designSystem,
              );
              const context = await call('context', {
                rev: revision,
                task: { files: [{ kind: 'file', file: 'semantic/page.js' }] },
                budget: { bytes: 16384 },
              });
              assert.equal(context.outcome, 'success');
              assert.deepEqual(context.identities, check.identities);
              const { records } = context.result.page;
              assert.equal(
                context.result.summary.budget.items.used,
                records.length,
              );
              assert.deepEqual(
                records
                  .filter(({ section }) => section === 'import')
                  .map(({ body }) => body),
                [
                  {
                    file: 'semantic/page.js',
                    sourceDigest: hash(source()),
                    designSystem: {
                      state: 'imported',
                      module: 'generated/design.js',
                    },
                    edges: { total: 1, local: 1, unresolved: 0 },
                  },
                ],
              );
              const usages = await call('query.usages', {
                rev: revision,
                entity: { kind: 'address', address: { token: 'colors.ink' } },
              });
              assert.equal(usages.outcome, 'success');
              assert.deepEqual(usages.identities, context.identities);
              assert.deepEqual(usages.result.page.records, [
                { file: 'semantic/page.js' },
              ]);
            }),
          );
        } finally {
          release.resolve();
          held.mock.restore();
          await transforming.catch(() => {});
        }
        const transformed = await transforming;
        assert.deepEqual(transformed.revision, revision);
        assert.deepEqual(
          transformed.descriptor.designSystem,
          descriptor.designSystem,
        );
        const refused = await clients[0]('audit.materialize', {
          rev: revision,
          expectedGenerationId: descriptor.generationId ?? null,
        });
        assert.equal(refused.outcome, 'denied-access');
        assert.equal(refused.failure.reason, 'missing-grant');
        assert.equal(refused.failure.capability, 'grant:materialize-audit');
        assert.equal(fs.existsSync(item.file('.generated.pms-audit')), false);
        const publish = await clients[0]('publish', { rev: revision });
        assert.equal(publish.outcome, 'unsupported-capability');
        assert.equal(publish.failure.reason, 'host-session');

        if (command === 'build') {
          await host('production-complete', { projectDir: item.root }, owner);
          assert.equal(fs.existsSync(stateFile), false);
          await supervisor.recordNextProcessExit({ exitCode: 0, signal: null });
          const receipt = await supervisor.finishSuccessfulProduction({
            exitCode: 0,
          });
          assert.equal(
            (await clients[0]('session.status', {})).result.generationId,
            receipt.generationId,
          );
          assert.equal(canonical(item).length, 5);
        } else {
          fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
          await host('synchronize', {}, owner);
          const next = current(owner);
          assert.ok(next.generationId > descriptor.generationId);
          const stale = await clients[0]('check', { rev: revision });
          assert.equal(stale.outcome, 'stale-revision');
          assert.equal(stale.failure.reason, 'revision-mismatch');
          revision = next.associationRevision;
          const beforeInvalid = canonical(item);
          fs.writeFileSync(item.file('semantic/page.js'), source('missing'));
          await assert.rejects(host('synchronize', {}, owner), {
            code: 'PMS_UNKNOWN_TOKEN',
          });
          const invalid = await clients[0]('session.status', {});
          assert.equal(invalid.outcome, 'success');
          assert.equal(invalid.result.generationId, next.generationId);
          assert.notDeepEqual(invalid.identities.revision, revision);
          const check = await clients[0]('check', {
            rev: invalid.identities.revision,
          });
          assert.equal(check.outcome, 'constraint-violation');
          assert.deepEqual(canonical(item), beforeInvalid);
          fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
          await host('synchronize', {}, owner);
          revision = current(owner).associationRevision;
          await supervisor.recordNextProcessExit({ exitCode: 0, signal: null });
        }
        await supervisor.close();
        const ended = await clients[0]('check', { rev: revision });
        assert.equal(ended.outcome, 'owner-required');
        assert.equal(ended.failure.reason, 'owner-closed');
        assert.deepEqual(fs.readdirSync(runtimeDir), []);
      } finally {
        await supervisor.close();
      }

      await assertAbsent();
      const replacement = await createSupervisor(item.root, { command });
      try {
        await transport.request(
          replacement.credentialFile,
          'register',
          registration,
        );
        const reattached = await attach(clients[0]);
        assert.equal(reattached.outcome, 'success');
        assert.equal(reattached.result.previousSessionId, revision.sessionId);
        assert.notEqual(reattached.identities.sessionId, revision.sessionId);
        const stale = await clients[0]('check', { rev: revision });
        assert.equal(stale.outcome, 'stale-revision');
        assert.equal(stale.failure.reason, 'session-changed');
      } finally {
        await replacement.close();
      }
    },
  );
}

for (const partial of [false, true]) {
  test(
    `bridge close failure ${partial ? 'with' : 'without'} remaining entries releases the coordinator lease`,
    {
      timeout: 10000,
      skip:
        process.platform !== 'linux' || (partial && process.getuid?.() === 0),
    },
    async (t) => {
      const item = fixture();
      t.after(() => item.cleanup());
      const runtimeDir = agentRuntime(t);
      const call = agentClient(t, item.root, runtimeDir);
      const owner = await item.owner(
        { agent: undefined },
        {
          async loadAgentBridge() {
            const entry = await import('@pandamstyle/compiler/agent');
            return {
              async startOwnerBridge(options) {
                const handle = await entry.startOwnerBridge(options);
                if (!handle.started || partial) return handle;
                return {
                  ...handle,
                  async close() {
                    await handle.close();
                    throw new Error('injected failure after bridge release');
                  },
                };
              },
            };
          },
        },
      );
      try {
        const attached = await attach(call);
        assert.equal(attached.outcome, 'success');
        assert.equal(fs.readdirSync(runtimeDir).length, 3);
        if (partial) fs.chmodSync(runtimeDir, 0o500);
        await owner.close();
        const ended = await call('session.status', {});
        assert.equal(ended.outcome, 'owner-required');
        assert.equal(ended.failure.reason, 'owner-closed');
        if (partial) {
          assert.equal(
            (await attach(call)).failure.reason,
            'runtime-dir-unusable',
          );
          fs.chmodSync(runtimeDir, 0o700);
        }
        assert.equal(fs.readdirSync(runtimeDir).length, partial ? 3 : 0);
        assert.equal(
          (await attach(call)).failure.reason,
          partial ? 'owner-unreachable' : 'owner-absent',
        );
        const discovered = await call('discover', { include: ['owners'] });
        assert.equal(discovered.outcome, 'success');
        assert.equal(discovered.result.owners.label, 'advertised');
        assert.equal(discovered.result.owners.verified, false);
        assert.equal(discovered.result.owners.total, partial ? 1 : 0);
        const trace = fs.readFileSync(owner.eventsFile, 'utf8');
        assert.match(trace, /"reason":"bridge-close-fault"/);
        assert.match(trace, /"type":"coordinator-closed"/);
        const replacement = await item.owner();
        await replacement.close();
      } finally {
        if (fs.existsSync(runtimeDir)) fs.chmodSync(runtimeDir, 0o700);
        await owner.close();
      }
    },
  );
}

for (const stopAt of ['before import', 'during import']) {
  test(`owner stop ${stopAt} prevents bridge start`, async (t) => {
    const item = fixture();
    t.after(() => item.cleanup());
    let stopping = stopAt === 'before import';
    const loadAgentBridge = t.mock.fn(async () => {
      stopping = true;
      return { startOwnerBridge };
    });
    const startOwnerBridge = t.mock.fn(async () => ({
      started: true,
      close: async () => {},
    }));
    const owner = await item.owner(
      { agent: undefined },
      {
        isStopping: () => stopping,
        loadAgentBridge,
      },
    );
    try {
      assert.equal(
        loadAgentBridge.mock.callCount(),
        stopAt === 'before import' ? 0 : 1,
      );
      assert.equal(startOwnerBridge.mock.callCount(), 0);
      assert.equal(owner.agentAdvertised, false);
      assert.deepEqual(
        owner.events
          .filter((event) => event.type === 'agent-bridge')
          .map(({ started, reason }) => [started, reason]),
        [[false, 'stopped']],
      );
    } finally {
      await owner.close();
    }
  });
}

test(
  'bridge close settles before aborting the strict candidate and releasing its lease',
  { timeout: 10000 },
  async (t) => {
    const item = fixture();
    t.after(() => item.cleanup());
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const owner = await item.owner(
      { agent: undefined, publicationMode: 'strict' },
      {
        command: 'build',
        loadAgentBridge: async () => ({
          startOwnerBridge: async () => ({
            started: true,
            async close() {
              entered.resolve();
              await release.promise;
            },
          }),
        }),
      },
    );
    const closing = owner.close();
    try {
      await Promise.race([
        entered.promise,
        closing.then(() => assert.fail('bridge did not close')),
      ]);
      assert(
        !owner.events.some(({ type }) =>
          ['semantic-aborted', 'coordinator-closed'].includes(type),
        ),
      );
      await assert.rejects(item.owner(), { code: 'PMS_OUTPUT_OWNED' });
    } finally {
      release.resolve();
      await closing;
    }
    const events = owner.events;
    const bridge = events.find(
      ({ type, closed }) => type === 'agent-bridge' && closed,
    );
    const abort = events.find(({ type }) => type === 'semantic-aborted');
    const closed = events.find(({ type }) => type === 'coordinator-closed');
    assert(
      bridge.sequence < abort.sequence && abort.sequence < closed.sequence,
    );
    await (await item.owner()).close();
  },
);

test(
  'a late bridge handle closes before registration settles even when its close fails',
  { timeout: 10000 },
  async (t) => {
    const item = fixture();
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    let stopping = false;
    let closes = 0;
    const log = t.mock.method(process.stderr, 'write', () => true);
    const opening = item.owner(
      { agent: undefined },
      {
        isStopping: () => stopping,
        loadAgentBridge: async () => ({
          async startOwnerBridge() {
            started.resolve();
            await release.promise;
            return {
              started: true,
              async close() {
                closes += 1;
                throw new Error('injected bridge teardown failure');
              },
            };
          },
        }),
      },
    );
    t.after(async () => {
      release.resolve();
      try {
        await (await opening.catch(() => null))?.close();
      } finally {
        item.cleanup();
      }
    });
    try {
      await Promise.race([
        started.promise,
        opening.then(() => assert.fail('bridge start did not reach the gate')),
      ]);
      assert.equal(canonical(item).length, 5);
      await assert.rejects(item.owner(), { code: 'PMS_OUTPUT_OWNED' });
      stopping = true;
    } finally {
      release.resolve();
    }
    const owner = await opening;
    try {
      assert.equal(closes, 1);
      assert.equal(owner.agentAdvertised, false);
      const bridgeEvents = owner.events.filter(
        (event) => event.type === 'agent-bridge',
      );
      assert.deepEqual(
        bridgeEvents.map((event) => event.reason),
        ['bridge-close-fault', 'stopped'],
      );
      // The log has the same facts as the event, one JSON record on each line.
      assert.deepEqual(
        log.mock.calls.map(({ arguments: [line] }) => JSON.parse(line)),
        [
          {
            pandamstyle: 'agent-bridge',
            closed: false,
            reason: 'bridge-close-fault',
          },
          { pandamstyle: 'agent-bridge', started: false, reason: 'stopped' },
        ],
      );
      log.mock.restore();
    } finally {
      await owner.close();
    }
    assert.equal(closes, 1);
    const restarted = await item.owner();
    await restarted.close();
  },
);

test('one exact accepted descriptor binds SDK source, five bytes, JS/CSS, diagnostics and duplicate requests', async () => {
  const item = fixture();
  const owner = await item.owner();
  try {
    const first = current(owner);
    const outputs = await Promise.all(
      Array.from({ length: 8 }, () => owner.transform(request(owner, item))),
    );
    assert.ok(
      outputs.every(
        (output) => output.descriptor.snapshotId === first.snapshotId,
      ),
    );
    const output = outputs[0];
    assert.equal(
      output.artifact.sourceDigest,
      hash(fs.readFileSync(item.file('semantic/page.js'))),
    );
    assert.equal(
      output.artifact.provenance.canonicalSetDigest,
      first.canonicalSetDigest,
    );
    assert.ok(output.dependencies.includes(owner.statusFile));
    assert.ok(output.dependencies.includes(first.descriptorFile));
    assert.equal(first.files.length, 5);
    for (const member of first.files) {
      assert.equal(hash(fs.readFileSync(member.path)), member.sha256);
      assert.deepEqual(
        fs.readFileSync(member.path),
        fs.readFileSync(item.file('generated/' + member.file)),
      );
    }
    const stats = await owner.snapshotStats();
    assert.equal(stats.compiler.pins, 1);
    assert.equal(stats.transport.snapshots, 1);
    assert.equal(stats.pins, 1);
    assert.ok(
      owner.events.some(
        (event) => event.type === 'diagnostics' && event.result.ok,
      ),
    );
    assert.ok(!owner.events.some((event) => event.type === 'host-settled'));
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('semantic error retains canonical bytes, fails loader input and recovers on repaired exact source', async () => {
  const item = fixture();
  const owner = await item.owner();
  try {
    const before = canonical(item);
    const beforeDescriptor = current(owner);
    fs.writeFileSync(item.file('semantic/page.js'), source('missing'));
    await assert.rejects(
      owner.transform(request(owner, item)),
      (error) => error.diagnostics?.length > 0,
    );
    assert.deepEqual(canonical(item), before);
    assert.equal(current(owner).snapshotId, beforeDescriptor.snapshotId);
    assert.equal(status(owner).state, 'semantic-invalid');
    const invalid = status(owner).revision;
    fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
    const repaired = await owner.transform(request(owner, item));
    assert.ok(repaired.revision.revisionId > invalid.revisionId);
    assert.equal(status(owner).state, 'ready');
    assert.notEqual(
      repaired.descriptor.snapshotId,
      beforeDescriptor.snapshotId,
    );
    assert.notDeepEqual(canonical(item), before);
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('a Next-only edit passes through without fabricating a revision or blocking semantic publication', async () => {
  const item = fixture();
  const owner = await item.owner();
  try {
    fs.writeFileSync(
      item.file('app/page.jsx'),
      "import absent from './absent'; export default function Page(){ return absent; }\n",
    );
    const first = current(owner);
    const raw = await owner.transform(request(owner, item, 'app/page.jsx'));
    assert.equal(raw.passthrough, true);
    assert.deepEqual(raw.revision, first.associationRevision);
    assert.equal(current(owner).snapshotId, first.snapshotId);
    fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
    const changed = await owner.transform(request(owner, item));
    assert.notEqual(changed.descriptor.snapshotId, first.snapshotId);
    assert.equal(status(owner).state, 'ready');
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('old source input rejects and cannot overwrite newer disk or accepted compiler source', async () => {
  const item = fixture();
  const owner = await item.owner();
  try {
    const old = request(owner, item);
    fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
    const fresh = await owner.transform(request(owner, item));
    await assert.rejects(
      owner.transform(old),
      (error) => codeOf(error) === 'PMS_STALE_REVISION',
    );
    assert.equal(
      fs.readFileSync(item.file('semantic/page.js'), 'utf8'),
      source('accent'),
    );
    assert.equal(current(owner).snapshotId, fresh.descriptor.snapshotId);
    assert.equal(
      (await owner.transform(request(owner, item))).artifact.sourceDigest,
      hash(source('accent')),
    );
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('historical reads require explicit retained snapshot and exact digest; current requests reject old identity', async () => {
  const item = fixture();
  const owner = await item.owner();
  try {
    const oldInput = request(owner, item);
    const first = await owner.transform(oldInput);
    const bytes = fs.readFileSync(first.descriptor.stylesCSS);
    fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
    const next = await owner.transform(request(owner, item));
    await assert.rejects(
      owner.transform({ ...oldInput, snapshotId: first.descriptor.snapshotId }),
      (error) => codeOf(error) === 'PMS_STALE_REVISION',
    );
    const historical = await owner.transform({
      ...oldInput,
      snapshotId: first.descriptor.snapshotId,
      allowHistorical: true,
    });
    assert.equal(
      historical.artifact.provenance.snapshotId,
      first.descriptor.snapshotId,
    );
    assert.deepEqual(fs.readFileSync(first.descriptor.stylesCSS), bytes);
    assert.equal(current(owner).snapshotId, next.descriptor.snapshotId);
    await assert.rejects(
      owner.transform({
        ...oldInput,
        snapshotId: first.descriptor.snapshotId,
        allowHistorical: true,
        sourceDigest: hash(source('accent')),
      }),
      (error) => codeOf(error) === 'PMS_STALE_REVISION',
    );
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('invalid external transitive dependency then repair to old exact bytes revalidates unchanged consumer', async () => {
  const item = fixture();
  fs.mkdirSync(item.file('shared'));
  const dependency =
    "import { create, token, props } from '../generated/design.js'; const styles = create({ box: { color: token('colors.ink') } }); export const box = props(styles.box);\n";
  const consumer = "export { box } from '../shared/styles.js';\n";
  fs.writeFileSync(item.file('shared/styles.js'), dependency);
  fs.writeFileSync(item.file('semantic/page.js'), consumer);
  const owner = await item.owner();
  try {
    const first = current(owner);
    const before = canonical(item);
    assert.equal((await owner.snapshotStats()).externalInputObservations, 1);
    const firstCSS = fs.readFileSync(first.stylesCSS);
    const firstDesign = fs.readFileSync(first.designJS);
    fs.writeFileSync(
      item.file('shared/styles.js'),
      dependency.replace('colors.ink', 'colors.missing'),
    );
    await assert.rejects(
      owner.transform(request(owner, item)),
      (error) => error.diagnostics?.length > 0,
    );
    assert.deepEqual(canonical(item), before);
    const invalid = status(owner).revision;
    fs.writeFileSync(item.file('shared/styles.js'), dependency);
    const repaired = await owner.transform(request(owner, item));
    assert.equal(
      fs.readFileSync(item.file('semantic/page.js'), 'utf8'),
      consumer,
    );
    assert.ok(repaired.revision.revisionId > invalid.revisionId);
    const committed = owner.events
      .filter((event) => event.type === 'semantic-committed')
      .at(-1).receipt;
    assert.equal(repaired.descriptor.generationId, committed.generationId);
    assert.equal(status(owner).state, 'ready');
    assert.deepEqual(
      repaired.descriptor.artifactRevision,
      committed.artifactRevision,
    );
    assert.deepEqual(fs.readFileSync(repaired.descriptor.stylesCSS), firstCSS);
    assert.deepEqual(
      fs.readFileSync(repaired.descriptor.designJS),
      firstDesign,
    );
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('definition import failure has its own observation revision and repairs without consumer edit', async () => {
  const item = fixture();
  const entry = item.file('definition.mjs');
  const valid = 'export default ' + JSON.stringify(definition) + ';\n';
  fs.writeFileSync(entry, valid);
  const owner = await item.owner({ definition: 'definition.mjs' });
  try {
    const first = current(owner);
    const before = canonical(item);
    fs.writeFileSync(entry, 'export default {\n');
    await assert.rejects(
      owner.synchronize(),
      (error) =>
        error.code === 'PMS_INVALID_DEFINITION' &&
        error.details.owner === 'coordinator-definition-input',
    );
    assert.deepEqual(canonical(item), before);
    assert.equal(status(owner).state, 'definition-error');
    assert.ok(
      status(owner).revision.revisionId > first.associationRevision.revisionId,
    );
    assert.equal(
      status(owner).error.details.digest,
      hash('export default {\n'),
    );
    fs.writeFileSync(entry, valid.replace('#123456', '#111111'));
    const repaired = await owner.transform(request(owner, item));
    assert.equal(status(owner).state, 'ready');
    assert.notEqual(
      repaired.descriptor.designSystem.registryDigest,
      first.designSystem.registryDigest,
    );
    assert.ok(
      owner.events.some((event) => event.type === 'definition-input-error'),
    );
    assert.ok(!owner.events.some((event) => event.type === 'semantic-invalid'));
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('parsed invalid definition uses compiler diagnostics and retains previous canonical generation', async () => {
  const item = fixture();
  const entry = item.file('definition.mjs');
  fs.writeFileSync(entry, 'export default ' + JSON.stringify(definition) + ';');
  const owner = await item.owner({ definition: 'definition.mjs' });
  try {
    const before = canonical(item);
    fs.writeFileSync(
      entry,
      'export default ' + JSON.stringify({ ...definition, tokens: {} }) + ';',
    );
    await assert.rejects(
      owner.synchronize(),
      (error) => error.diagnostics?.length > 0,
    );
    assert.deepEqual(canonical(item), before);
    assert.equal(status(owner).state, 'semantic-invalid');
    fs.writeFileSync(
      entry,
      'export default ' + JSON.stringify(definition) + ';',
    );
    const repaired = await owner.transform(request(owner, item));
    assert.equal(repaired.artifact.sourceDigest, hash(source()));
    assert.equal(status(owner).state, 'ready');
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('retention exhaustion preserves every offered byte and pointer after valid canonical commit', async () => {
  const item = fixture();
  const owner = await item.owner({
    acceptedSnapshotRetention: {
      maxSnapshots: 2,
      maxBytes: 1024 * 1024,
      maxPins: 8,
    },
  });
  try {
    const first = current(owner);
    const bytes = fs.readFileSync(first.stylesCSS);
    fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
    const second = await owner.transform(request(owner, item));
    const before = canonical(item);
    fs.writeFileSync(
      item.file('semantic/page.js'),
      source().replace(
        'export const box',
        '// a new exact source association\nexport const box',
      ),
    );
    await assert.rejects(
      owner.transform(request(owner, item)),
      (error) =>
        error.diagnostics?.[0]?.context?.reason === 'retention-limit' ||
        error.code === 'PMS_TRANSPORT_RETENTION_LIMIT',
    );
    assert.equal(current(owner).snapshotId, second.descriptor.snapshotId);
    assert.deepEqual(fs.readFileSync(first.stylesCSS), bytes);
    assert.notDeepEqual(canonical(item), before);
    assert.equal(status(owner).state, 'transport-error');
    assert.ok(
      owner.events.some(
        (event) =>
          event.type === 'semantic-committed' &&
          event.receipt.associationRevision.revisionId ===
            status(owner).revision.revisionId,
      ),
    );
    assert.equal((await owner.snapshotStats()).compiler.pins, 2);
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('tampered current immutable member or descriptor fails instead of rewriting accepted bytes', async () => {
  const item = fixture();
  const owner = await item.owner();
  try {
    const first = current(owner);
    const before = canonical(item);
    fs.chmodSync(first.stylesCSS, 0o600);
    fs.writeFileSync(first.stylesCSS, 'corruption');
    await assert.rejects(
      owner.transform(request(owner, item)),
      (error) => error.code === 'PMS_TRANSPORT_CORRUPT',
    );
    assert.equal(fs.readFileSync(first.stylesCSS, 'utf8'), 'corruption');
    assert.deepEqual(canonical(item), before);
    assert.equal(status(owner).state, 'transport-error');
    assert.equal(current(owner).snapshotId, first.snapshotId);
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('strict production preview cannot commit until explicit public completion and rejects dev completion', async () => {
  const item = fixture();
  const owner = await item.owner(
    { publicationMode: 'strict' },
    { command: 'build' },
  );
  try {
    const preview = current(owner);
    assert.equal(preview.accepted, false);
    assert.equal(preview.canonicalSetDigest, undefined);
    assert.equal(preview.generationId, undefined);
    assert.equal(preview.artifactDigest, undefined);
    assert.ok(preview.candidateDigest);
    assert.equal(fs.existsSync(item.file('generated/artifacts.json')), false);
    const transformed = await owner.transform(request(owner, item));
    assert.equal(transformed.descriptor.snapshotId, preview.snapshotId);
    fs.writeFileSync(
      item.file('app/page.jsx'),
      "import no from './missing'; export default no;\n",
    );
    assert.equal(
      (await owner.transform(request(owner, item, 'app/page.jsx'))).passthrough,
      true,
    );
    const receipt = await owner.finishProduction();
    assert.equal(
      receipt.associationRevision.revisionId,
      preview.associationRevision.revisionId,
    );
    assert.equal(current(owner).accepted, true);
    assert.equal(current(owner).candidateDigest, preview.candidateDigest);
    assert.equal(fs.existsSync(item.file('generated/artifacts.json')), true);
  } finally {
    await owner.close();
    item.cleanup();
  }
  const devFixture = fixture();
  const dev = await devFixture.owner();
  try {
    await assert.rejects(
      dev.finishProduction(),
      (error) => error.code === 'PMS_UNSUPPORTED_FEATURE',
    );
  } finally {
    await dev.close();
    devFixture.cleanup();
  }
});

const PNG = (text) => Buffer.from(`\x89PNG\r\n\x1a\n\xff${text}`, 'latin1');
const FONT = Buffer.from('wOF2\xfeone', 'latin1');
// Each file that the stylesheet names, as Turbopack reads it, by its type.
const named = (owner) => {
  const { stylesCSS } = current(owner);
  return Object.fromEntries(
    [
      ...fs
        .readFileSync(stylesCSS, 'utf8')
        .matchAll(/url\("(\.\/assets\/[a-f0-9]{20}\.([a-z0-9]+))"\)/g),
    ].map(([, file, type]) => [
      type,
      fs.readFileSync(path.resolve(path.dirname(stylesCSS), file)),
    ]),
  );
};
/** A definition with a font, and an image of a package that is a source. */
function withFiles() {
  const item = fixture();
  const write = (file, content) => {
    fs.mkdirSync(path.dirname(item.file(file)), { recursive: true });
    fs.writeFileSync(item.file(file), content);
  };
  fs.symlinkSync(
    new URL('../../../../node_modules', import.meta.url).pathname,
    item.file('node_modules'),
    'dir',
  );
  write('brand/package.json', '{"name":"brand","version":"1.0.0"}');
  write('brand/files/hero.png', PNG('one'));
  write(
    'brand/index.mjs',
    `import { definePackage } from '@pandamstyle/compiler/config';
export default definePackage({ format: 1, url: import.meta.url,
  resources: { hero: { kind: 'asset', visibility: 'public', value: { file: './files/hero.png' } } } });
`,
  );
  write('design/m.woff2', FONT);
  write(
    'design/system.mjs',
    `import brand from '../brand/index.mjs';
export default { ...${JSON.stringify(definition)},
  packages: { brand }, approvedResources: ['brand.hero'],
  tokens: { fontFamilies: { body: { value: [['$resource', 'mono'], 'monospace'], visibility: 'public' } } },
  resources: { mono: { kind: 'fontFace', value: { family: 'M', faces: [{ src: [{ file: './m.woff2' }] }] } } },
};
`,
  );
  write(
    'semantic/page.js',
    `import { create, props, token } from '../generated/design.js';
const styles = create({ box: { backgroundImage: ['$resource', 'brand.hero'], fontFamily: token('fontFamilies.body') } });
export const box = props(styles.box);
`,
  );
  return { ...item, write, definition: 'design/system.mjs' };
}

test('a build has the fonts and the images beside the stylesheet, and refuses one that changed', async () => {
  const item = withFiles();
  const { definition: file } = item;
  try {
    const strict = { definition: file, publicationMode: 'strict' };
    let owner = await item.owner(strict, { command: 'build' });
    try {
      assert.deepEqual(named(owner), { png: PNG('one'), woff2: FONT });
      await owner.transform(request(owner, item));
      await owner.recordProductionBoundary();
      await owner.finishProduction();
      assert.deepEqual(status(owner).error, null);
      assert.deepEqual(named(owner), { png: PNG('one'), woff2: FONT });
    } finally {
      await owner.close();
    }
    const before = canonical(item);
    owner = await item.owner(strict, { command: 'build' });
    try {
      await owner.transform(request(owner, item));
      item.write('brand/files/hero.png', PNG('two'));
      await owner.recordProductionBoundary();
      await assert.rejects(owner.finishProduction(), (error) =>
        ['PMS_STALE_REVISION', 'PMS_STALE_PUBLICATION'].includes(codeOf(error)),
      );
      assert.deepEqual(canonical(item), before);
    } finally {
      await owner.close();
    }
  } finally {
    item.cleanup();
  }
});

test('development follows the fonts and the images: an edit, a removal by name, a return', async () => {
  const item = withFiles();
  const owner = await item.owner({ definition: item.definition });
  // The watcher finds each change: no source is saved, and nothing asks.
  const until = async (ready) => {
    for (const end = Date.now() + 10000; !ready(); ) {
      assert.ok(Date.now() < end, JSON.stringify(status(owner)));
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const shows = (type, bytes) =>
    until(
      () =>
        status(owner).state === 'ready' &&
        named(owner)[type]?.equals(bytes) === true,
    );
  try {
    assert.deepEqual(named(owner), { png: PNG('one'), woff2: FONT });
    const { dependencies } = await owner.transform(request(owner, item));
    for (const file of ['design/m.woff2', 'brand/files/hero.png'])
      assert.ok(
        dependencies.includes(fs.realpathSync(item.file(file))),
        JSON.stringify(dependencies),
      );
    for (const [file, type, one, two] of [
      ['brand/files/hero.png', 'png', PNG('one'), PNG('two')],
      ['design/m.woff2', 'woff2', FONT, Buffer.from('wOF2two')],
    ]) {
      item.write(file, two);
      await shows(type, two);
      fs.rmSync(item.file(file));
      await until(() => status(owner).state !== 'ready');
      assert.match(
        JSON.stringify(status(owner).error),
        new RegExp(path.basename(file).replace('.', '\\.')),
      );
      assert.match(JSON.stringify(status(owner).error), /file-missing/);
      item.write(file, one);
      await shows(type, one);
    }
    // The definition names a file before it is there.
    const text = fs.readFileSync(item.file(item.definition), 'utf8');
    item.write(item.definition, text.replace('m.woff2', 'n.woff2'));
    await until(() => /n\.woff2/.test(JSON.stringify(status(owner).error)));
    item.write('design/n.woff2', Buffer.from('wOF2new'));
    await shows('woff2', Buffer.from('wOF2new'));
    // The same revision, however often it is asked for.
    const { revision } = status(owner);
    await owner.synchronize();
    await owner.synchronize();
    assert.deepEqual(status(owner).revision, revision);
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('the files of a definition that is a value are followed too, and an address is no file', async () => {
  const item = fixture();
  fs.writeFileSync(item.file('hero.png'), PNG('one'));
  fs.writeFileSync(
    item.file('semantic/hero.js'),
    "import { create } from '../generated/design.js';\nexport const s = create({ a: { backgroundImage: ['$resource', 'hero'] } });\n",
  );
  const withHero = (value) => ({
    definition: {
      ...definition,
      resourceOrigins: ['https://cdn.example.com'],
      resources: { hero: { kind: 'asset', value } },
    },
  });
  try {
    let owner = await item.owner(withHero({ file: 'hero.png' }));
    try {
      assert.deepEqual(named(owner), { png: PNG('one') });
      fs.writeFileSync(item.file('hero.png'), PNG('two'));
      await owner.synchronize();
      assert.deepEqual(named(owner), { png: PNG('two') });
    } finally {
      await owner.close();
    }
    owner = await item.owner(
      withHero({ url: 'https://cdn.example.com/hero.png' }),
    );
    try {
      const descriptor = current(owner);
      assert.match(
        fs.readFileSync(descriptor.stylesCSS, 'utf8'),
        /url\("https:\/\/cdn\.example\.com\/hero\.png"\)/,
      );
      assert.equal(Object.hasOwn(descriptor, 'assets'), false);
    } finally {
      await owner.close();
    }
  } finally {
    item.cleanup();
  }
});

test('strict completion observes an immediate consumed-source mutation and retains the previous canonical set', async () => {
  const item = fixture();
  let owner = await item.owner();
  const before = canonical(item);
  await owner.close();
  owner = await item.owner({ publicationMode: 'strict' }, { command: 'build' });
  try {
    const consumed = await owner.transform(request(owner, item));
    fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
    await owner.recordProductionBoundary();
    // No wait for an OS notification: exact consumed input observations must
    // become a real Service revision before the old candidate can commit.
    await assert.rejects(owner.finishProduction(), (error) =>
      ['PMS_STALE_REVISION', 'PMS_STALE_PUBLICATION'].includes(codeOf(error)),
    );
    assert.ok(
      owner.events.some(
        (event) =>
          event.type === 'revision-accepted' &&
          event.revision.revisionId > consumed.revision.revisionId,
      ),
    );
    assert.deepEqual(canonical(item), before);
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('supervised strict mode keeps all canonical bytes until both production boundaries succeed', async (t) => {
  const item = fixture();
  t.after(() => item.cleanup());
  const dev = await item.owner();
  await dev.close();
  const capture = () => ({
    state: fs.readFileSync(item.file('.generated.pms-state.json')),
    members: Object.fromEntries(
      fs
        .readdirSync(item.file('generated'), {
          recursive: true,
          withFileTypes: true,
        })
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const file = path.join(entry.parentPath, entry.name);
          return [
            path.relative(item.file('generated'), file),
            fs.readFileSync(file),
          ];
        }),
    ),
  });
  const previous = capture();
  fs.writeFileSync(item.file('semantic/page.js'), source('accent'));

  for (const [boundary, exitCode] of [
    [false, 0],
    [true, 1],
    [true, 0],
  ]) {
    const supervisor = await createSupervisor(item.root, { command: 'build' });
    const call = (method, payload, identity) =>
      transport.request(supervisor.credentialFile, method, payload, identity);
    try {
      const owner = await call('register', {
        root: item.root,
        command: 'build',
        options: { ...item.options, publicationMode: 'strict' },
        distDir: '.next',
      });
      const preview = current(owner);
      assert.equal(preview.accepted, false);
      assert.ok(preview.candidateDigest);
      assert.deepEqual(capture(), previous);

      if (boundary)
        await call('production-complete', { projectDir: item.root }, owner);
      assert.deepEqual(capture(), previous);

      await supervisor.recordNextProcessExit({ exitCode, signal: null });
      if (!boundary || exitCode !== 0) {
        await assert.rejects(
          supervisor.finishSuccessfulProduction({ exitCode }),
          {
            code: 'PMS_INVALID_REVISION',
          },
        );
        await supervisor.close();
        assert.deepEqual(capture(), previous);
      } else {
        const receipt = await supervisor.finishSuccessfulProduction({
          exitCode,
        });
        const committed = capture();
        assert.notDeepEqual(committed.members, previous.members);
        assert.equal(current(owner).accepted, true);
        assert.equal(current(owner).candidateDigest, preview.candidateDigest);
        assert.deepEqual(
          receipt.associationRevision,
          preview.associationRevision,
        );
        await supervisor.close();
        assert.deepEqual(capture(), committed);
      }
    } finally {
      await supervisor.close();
    }
  }
});

test('two projects isolate bytes and identities, foreign sessions reject, and one output rejects another owner', async () => {
  const leftItem = fixture();
  const rightItem = fixture();
  const left = await leftItem.owner();
  const right = await rightItem.owner();
  try {
    assert.notEqual(left.projectId, right.projectId);
    assert.notEqual(left.sessionId, right.sessionId);
    assert.notEqual(current(left).directory, current(right).directory);
    assert.throws(
      () =>
        left.transform({
          ...request(left, leftItem),
          sessionId: right.sessionId,
        }),
      (error) => error.code === 'PMS_TRANSPORT_FOREIGN_SESSION',
    );
    await assert.rejects(
      leftItem.owner(),
      (error) => error.code === 'PMS_OUTPUT_OWNED',
    );
    assert.deepEqual(
      (await left.transform(request(left, leftItem))).revision,
      current(left).associationRevision,
    );
  } finally {
    await left.close();
    await right.close();
    leftItem.cleanup();
    rightItem.cleanup();
  }
});

function spawnOwner(item, options) {
  const coordinatorURL = new URL('../../src/coordinator.js', import.meta.url)
    .href;
  const script = `import { createCoordinator } from ${JSON.stringify(coordinatorURL)}; const owner = await createCoordinator(${JSON.stringify(item.root)}, ${JSON.stringify(options)}); process.stdout.write(JSON.stringify(owner.registerDescription())+'\\n'); setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-'], {
    cwd: path.dirname(fileURLToPath(import.meta.url)),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end(script);
  let childError = '';
  child.stderr.on('data', (bytes) => {
    childError += String(bytes);
  });
  const ready = new Promise((resolve, reject) => {
    let text = '';
    child.stdout.on('data', (bytes) => {
      text += String(bytes);
      if (text.includes('\n')) resolve(JSON.parse(text.split('\n')[0]));
    });
    child.once('exit', (code) =>
      reject(new Error(`Child owner exited ${code}: ${childError}`)),
    );
  });
  const exited = once(child, 'exit');
  return {
    ready,
    async kill() {
      if (child.exitCode == null && child.signalCode == null)
        child.kill('SIGKILL');
      return exited;
    },
  };
}

test(
  'an OS output lease excludes a second process and is released on owner death',
  { timeout: 10000 },
  async () => {
    const item = fixture();
    // With the bridge explicitly disabled this exercises the TCP lease fallback on Darwin.
    const child = spawnOwner(item, item.options);
    try {
      const retired = await child.ready;
      const before = canonical(item);
      await assert.rejects(item.owner(), { code: 'PMS_OUTPUT_OWNED' });
      assert.deepEqual(await child.kill(), [null, 'SIGKILL']);
      assert.deepEqual(canonical(item), before);
      const restarted = await item.owner();
      try {
        assert.notEqual(restarted.sessionId, retired.sessionId);
        assert.deepEqual(canonical(item), before);
      } finally {
        await restarted.close();
      }
    } finally {
      await child.kill();
      item.cleanup();
    }
  },
);

test(
  'a crashed owner leaves an unreachable agent descriptor and restart rejects its retired revision',
  { timeout: 15000, skip: process.platform !== 'linux' },
  async (t) => {
    const item = fixture();
    const runtimeDir = agentRuntime(t);
    const call = agentClient(t, item.root, runtimeDir);
    const child = spawnOwner(item, { ...item.options, agent: undefined });
    try {
      const retired = await child.ready;
      const attached = await attach(call);
      assert.equal(attached.outcome, 'success');
      assert.equal(attached.identities.sessionId, retired.sessionId);
      const before = canonical(item);
      const beforeState = fs.readFileSync(
        item.file('.generated.pms-state.json'),
      );
      await assert.rejects(
        item.owner(),
        (error) => error.code === 'PMS_OUTPUT_OWNED',
      );
      assert.deepEqual(await child.kill(), [null, 'SIGKILL']);
      const unreachable = await attach(call);
      assert.equal(unreachable.outcome, 'owner-required');
      assert.equal(unreachable.failure.reason, 'owner-unreachable');
      assert.equal(fs.readdirSync(runtimeDir).length, 3);
      assert.deepEqual(canonical(item), before);
      assert.deepEqual(
        fs.readFileSync(item.file('.generated.pms-state.json')),
        beforeState,
      );
      fs.writeFileSync(item.file('semantic/page.js'), source('accent'));
      const restarted = await item.owner({ agent: undefined });
      try {
        assert.notEqual(restarted.sessionId, retired.sessionId);
        const reattached = await attach(call);
        assert.equal(reattached.outcome, 'success');
        assert.equal(reattached.identities.sessionId, restarted.sessionId);
        assert.equal(reattached.result.previousSessionId, retired.sessionId);
        const stale = await call('check', {
          rev: attached.identities.revision,
        });
        assert.equal(stale.outcome, 'stale-revision');
        assert.equal(stale.failure.reason, 'session-changed');
        assert.equal(
          fs.existsSync(
            path.join(
              retired.hostDir,
              'sessions',
              retired.sessionId,
              retired.snapshotId,
            ),
          ),
          false,
        );
        assert.equal(fs.existsSync(retired.eventsFile), true);
        assert.throws(
          () =>
            restarted.transform({
              ...request(restarted, item),
              sessionId: retired.sessionId,
            }),
          (error) => error.code === 'PMS_TRANSPORT_FOREIGN_SESSION',
        );
        assert.equal(
          (await restarted.transform(request(restarted, item))).artifact
            .sourceDigest,
          hash(source('accent')),
        );
      } finally {
        await restarted.close();
      }
    } finally {
      await child.kill();
      item.cleanup();
    }
  },
);

test('mode/backend restrictions are explicit and no unsupported source path acquires semantic authority', async () => {
  const item = fixture();
  try {
    await assert.rejects(
      createCoordinator(
        item.root,
        { ...item.options, publicationMode: 'semantic-dev' },
        { command: 'build' },
      ),
      (error) => error.code === 'PMS_UNSUPPORTED_FEATURE',
    );
    await assert.rejects(
      item.owner({ backend: 'webpack' }),
      (error) => error.code === 'PMS_UNSUPPORTED_FEATURE',
    );
    await assert.rejects(
      item.owner({ publicationMode: 'strict' }),
      (error) => error.code === 'PMS_UNSUPPORTED_FEATURE',
    );
    await assert.rejects(
      item.owner({ publicationMode: 'invented' }),
      (error) => error.code === 'PMS_UNSUPPORTED_FEATURE',
    );
    await assert.rejects(
      item.owner({ outDir: 'semantic/generated' }),
      (error) => error.code === 'PMS_UNSUPPORTED_FEATURE',
    );
    await assert.rejects(
      item.owner({ designSystemFile: '../semantic/design.js' }),
      (error) =>
        error.diagnostics[0].context.field === 'designSystemFile' &&
        error.diagnostics[0].context.reason === 'path-out-of-bounds',
    );
  } finally {
    item.cleanup();
  }
});

test(
  'byte-identical disk events do not fabricate a compiler revision or generation',
  { timeout: 5000 },
  async () => {
    const item = fixture();
    const owner = await item.owner();
    let observed;
    const changed = new Promise((resolve) => {
      observed = fs.watch(item.file('semantic'), () => {
        observed.close();
        resolve();
      });
    });
    try {
      const first = current(owner);
      fs.writeFileSync(item.file('semantic/page.js'), source());
      await changed;
      await owner.synchronize();
      const second = current(owner);
      assert.deepEqual(second.associationRevision, first.associationRevision);
      assert.equal(second.generationId, first.generationId);
      assert.deepEqual(second.artifactRevision, first.artifactRevision);
      assert.equal(second.artifactDigest, first.artifactDigest);
      assert.equal(second.canonicalSetDigest, first.canonicalSetDigest);
      assert.equal(second.snapshotId, first.snapshotId);
    } finally {
      observed.close();
      await owner.close();
      item.cleanup();
    }
  },
);

test('directive and compiler-owned generated-import offsets retain exact original-source provenance', async () => {
  const item = fixture();
  const text = "'use client';\n" + source();
  fs.writeFileSync(item.file('semantic/page.js'), text);
  const owner = await item.owner();
  try {
    const output = await owner.transform(request(owner, item));
    assert.match(output.artifact.javascript, /^['"]use client['"];?/);
    assert.equal(output.artifact.sourceDigest, hash(text));
    assert.equal(
      output.artifact.provenance.associationRevision.sessionId,
      owner.sessionId,
    );
    for (const reference of output.artifact.generatedImports) {
      assert.equal(reference.kind, 'design-module');
      assert.match(
        output.artifact.javascript.slice(reference.start, reference.end),
        /^['"].*design(?:\.js)?['"]$/,
      );
    }
    const map = JSON.parse(output.artifact.sourceMap);
    assert.equal(map.version, 3);
    assert.deepEqual(map.sources, [output.artifact.source]);
    assert.ok(map.mappings.length > 0);
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('close reports status write failure while releasing every snapshot and both output owners', async () => {
  const item = fixture();
  const owner = await item.owner();
  const descriptor = current(owner);
  fs.rmSync(owner.statusFile);
  fs.mkdirSync(owner.statusFile);
  try {
    await assert.rejects(owner.close(), (error) => error.code === 'EISDIR');
    assert.equal(fs.existsSync(descriptor.directory), false);
    assert.equal(
      owner.events.find((event) => event.type === 'coordinator-closed').error
        .code,
      'EISDIR',
    );
    fs.rmSync(owner.statusFile, { recursive: true });
    const restarted = await item.owner();
    try {
      assert.notEqual(restarted.sessionId, owner.sessionId);
      assert.equal(status(restarted).state, 'ready');
    } finally {
      await restarted.close();
    }
  } finally {
    item.cleanup();
  }
});

test('successful strict commit remains successful when accepted transport exposure exhausts retention', async () => {
  const item = fixture();
  const owner = await item.owner(
    {
      publicationMode: 'strict',
      acceptedSnapshotRetention: { maxSnapshots: 1 },
    },
    { command: 'build' },
  );
  try {
    const preview = current(owner);
    assert.equal(preview.accepted, false);
    const boundary = await owner.recordProductionBoundary();
    assert.deepEqual(boundary.revision, preview.associationRevision);
    assert.equal(boundary.snapshotId, preview.snapshotId);
    assert.equal(fs.existsSync(item.file('generated/artifacts.json')), false);
    assert.equal(
      owner.events.some((event) => event.type === 'semantic-committed'),
      false,
    );
    const receipt = await owner.finishProduction();
    assert.equal(
      owner.events.find((event) => event.type === 'semantic-prepared').ticket
        .candidateDigest,
      preview.candidateDigest,
    );
    assert.deepEqual(receipt.associationRevision, preview.associationRevision);
    assert.equal(fs.existsSync(item.file('generated/artifacts.json')), true);
    assert.deepEqual(current(owner), preview);
    assert.equal(status(owner).state, 'production-complete-transport-error');
    assert.equal(status(owner).error.code, 'PMS_TRANSPORT_RETENTION_LIMIT');
    assert.equal(status(owner).receipt.generationId, receipt.generationId);
    assert.equal(
      owner.events.find((event) => event.type === 'transport-failed').authority,
      'completed-production-observation',
    );
    assert.deepEqual(await owner.finishProduction(), receipt);
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('durable event write failure cannot reject a successful strict receipt and remains explicit to observers', async () => {
  const item = fixture();
  const observed = [];
  const owner = await item.owner(
    { publicationMode: 'strict', onEvent: (event) => observed.push(event) },
    { command: 'build' },
  );
  fs.renameSync(owner.eventsFile, owner.eventsFile + '.saved');
  fs.mkdirSync(owner.eventsFile);
  try {
    const receipt = await owner.finishProduction();
    assert.equal(status(owner).receipt.generationId, receipt.generationId);
    assert.equal(status(owner).state, 'ready');
    const committed = observed.find(
      (event) => event.type === 'semantic-committed',
    );
    assert.deepEqual(committed.receipt, receipt);
    assert.equal(committed.durableLogError.code, 'EISDIR');
    assert.equal(committed.durableLogError.owner, 'coordinator-observability');
    assert.equal(
      observed.some((event) => event.type === 'semantic-rejected'),
      false,
    );
    assert.equal(fs.existsSync(item.file('generated/artifacts.json')), true);
  } finally {
    await owner.close();
    item.cleanup();
  }
});

test('the coordinator forwards `targets` to the Project Service (CE-01.1)', async () => {
  const item = fixture();
  const owner = await item.owner({
    targets: { profiles: ['pandamstyle:android-webview@1'] },
  });
  try {
    const manifest = JSON.parse(
      fs.readFileSync(item.file('generated/manifest.json'), 'utf8'),
    );
    assert.equal(manifest.targets.origin, 'project-config');
    assert.deepEqual(
      manifest.targets.profiles.map((profile) => profile.ref),
      ['pandamstyle:android-webview@1'],
    );
  } finally {
    await owner.close();
    item.cleanup();
  }
});
