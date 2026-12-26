/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import inspection from '../../.pms-test-support/compiler-inspection.cjs';
import { recordAgentCell } from './next-agent-report.js';
import {
  MatrixRun,
  assertOneOwner,
  assertProductionOrder,
  canonicalSet,
  fileInventory,
  fixtureDefinition,
  nextConfigSource,
  readEvents,
  readJSON,
  serverSource,
  sha256,
  until,
  unusedPort,
  writeFixture,
} from './qualify-next-semantic-dev.mjs';

const operation = (name, input = {}) => ({
  protocolVersion: 1,
  operation: name,
  input,
});
const attachRequest = operation('session.attach', { protocolVersions: [1] });
const statusRequest = operation('session.status');
const outputName = '.pandamstyle';

async function optionalRead(read, fallback) {
  try {
    return await read();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return fallback;
  }
}

async function snapshot(root) {
  const stateBytes = await optionalRead(
    () => fs.readFile(path.join(root, '..pandamstyle.pms-state.json'), 'utf8'),
    null,
  );
  return {
    stateBytes,
    members: await optionalRead(
      () => fileInventory(path.join(root, outputName)),
      [],
    ),
  };
}

async function unixSockets() {
  const text = await fs.readFile('/proc/net/unix', 'utf8');
  return text
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => {
      const [, , , flags, , , inode, address] = line.trim().split(/\s+/, 8);
      return { flags, inode, address };
    });
}

async function assertHolders(pid, addresses) {
  const directory = `/proc/${pid}/fd`;
  const handles = await Promise.all(
    (await fs.readdir(directory)).map((file) =>
      optionalRead(() => fs.readlink(path.join(directory, file)), null),
    ),
  );
  const sockets = await unixSockets();
  for (const address of addresses) {
    const listening = sockets.filter(
      (socket) =>
        socket.flags === '00010000' && socket.address?.endsWith(address),
    );
    assert.equal(listening.length, 1, address);
    assert(handles.includes(`socket:[${listening[0].inode}]`), address);
  }
}

async function waitForExit(handle) {
  return until(
    () => handle.observation.elapsedMs != null && handle.closed,
    'natural exit of the supervised command',
    180000,
  );
}

async function discoveryFromManifest(descriptor) {
  const member = descriptor.files.find(({ file }) => file === 'manifest.json');
  assert(member, 'revision descriptor includes manifest.json');
  const bytes = await fs.readFile(member.path);
  assert.equal(sha256(bytes), member.sha256, 'revision manifest digest');
  const { semantics } = JSON.parse(bytes);
  assert.equal(semantics?.schemaVersion, 1);
  assert.match(semantics.discoveryDigest, /^[0-9a-f]{64}$/);
  return {
    schemaVersion: semantics.schemaVersion,
    digest: semantics.discoveryDigest,
  };
}

function consultDesignSystem(descriptor) {
  // The host retains the registry digest. Only the public identity crosses
  // the consult boundary, both at attachment and after an edit.
  const { systemId, registryDigest } = descriptor.designSystem;
  assert.match(registryDigest, /^[0-9a-f]{16}$/);
  return { systemId, registryDigest: null };
}

async function observeOwner(root, runtimeDir, handle, call) {
  const options = await readJSON(
    path.join(root, 'observed-loader-options.json'),
  );
  const eventsFile = path.join(
    path.dirname(options.currentFile),
    'sessions',
    options.sessionId,
    'events.jsonl',
  );
  const events = await readEvents(eventsFile);
  const { pid } = assertOneOwner(events, options);
  assert.equal(pid, handle.child.pid);
  const started = events.filter(
    (event) => event.type === 'agent-bridge' && event.started,
  );
  assert.equal(started.length, 1);
  const reply = await call(attachRequest);
  assert.equal(reply.outcome, 'success', JSON.stringify(reply.failure));
  assert.deepEqual(reply.result.granted, ['consult']);
  const descriptor = await readJSON(options.currentFile);
  const identities = {
    projectId: options.projectId,
    sessionId: options.sessionId,
    revision: descriptor.associationRevision,
    designSystem: consultDesignSystem(descriptor),
    discovery: await discoveryFromManifest(descriptor),
  };
  assert.deepEqual(reply.identities, identities);
  const entries = await fs.readdir(runtimeDir);
  assert.equal(entries.length, 3);
  const [endpoint] = entries.filter((entry) => entry.endsWith('.sock'));
  assert(endpoint);
  const lease = '@pandamstyle-output-' + sha256(path.join(root, outputName));
  await assertHolders(pid, ['/' + endpoint, lease]);
  return { options, eventsFile, identities, descriptor, endpoint, lease };
}

async function assertClosed(runtimeDir, owner, call, attached = true) {
  const events = await readEvents(owner.eventsFile);
  const closed = events.find((event) => event.type === 'coordinator-closed');
  assert(closed && closed.error == null, 'coordinator closed cleanly');
  assert.equal((await readJSON(owner.options.statusFile)).state, 'closed');
  await assert.rejects(fs.access(owner.options.credentialFile), {
    code: 'ENOENT',
  });
  const sockets = await unixSockets();
  assert(!sockets.some(({ address }) => address === owner.lease));
  if (attached) {
    const bridge = events.find(
      (event) => event.type === 'agent-bridge' && event.closed,
    );
    assert(
      bridge && bridge.sequence < closed.sequence,
      'bridge closes before the coordinator',
    );
    assert.deepEqual(await fs.readdir(runtimeDir), []);
    assert(
      !sockets.some(({ address }) => address?.endsWith('/' + owner.endpoint)),
    );
    const retired = await call(statusRequest);
    assert.equal(retired.outcome, 'owner-required');
    assert.equal(retired.failure.reason, 'owner-closed');
  }
  const absent = await call(attachRequest);
  assert.equal(absent.outcome, 'owner-required');
  assert.equal(absent.failure.reason, 'owner-absent');
  return events;
}

function agentClient(root, runtimeDir) {
  const workspace = inspection.createWorkspaceBinding({
    projectDir: root,
    runtimeDir,
  });
  const capability = workspace.mintCapability({ grants: inspection.GRANTS });
  return {
    call: (request) => workspace.dispatch(request, { capability }),
    close: () => workspace.dispose(),
  };
}

const prerender = `import fs from 'node:fs/promises';
export default async function Hold() {
  await fs.writeFile('.held', '');
  const deadline = Date.now() + 120000;
  while (true) {
    try { await fs.access('.release'); break; }
    catch (error) { if (error.code !== 'ENOENT' || Date.now() > deadline) throw error; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return <p>Qualification prerender released</p>;
}
`;

const normalExitRoute = `import fs from 'node:fs';
export function GET() {
  if (!process.title.startsWith('next-server')) throw new Error('Expected next-server');
  setTimeout(() => {
    fs.writeFileSync('.server-exit', JSON.stringify({ pid: process.pid, parent: process.ppid, code: 0 }));
    process.exit(0);
  }, 50);
  return new Response('Closing next-server');
}
`;

async function qualifyDev(run, runtime, cli, runtimeHome) {
  const { root } = run;
  const runtimeDir = path.join(runtimeHome, 'pandamstyle');
  const client = agentClient(root, runtimeDir);
  await run.write('app/api/normal-exit/route.js', normalExitRoute);
  const origin = 'http://127.0.0.1:' + (await unusedPort());
  const handle = run.start(
    runtime,
    [
      cli,
      'dev',
      '--turbopack',
      '--hostname',
      '127.0.0.1',
      '--port',
      new URL(origin).port,
    ],
    'T1.1-dev',
    {
      environment: {
        XDG_RUNTIME_DIR: runtimeHome,
        PMS_QUALIFICATION_MODE: 'semantic-dev',
      },
    },
  );
  try {
    await until(
      async () =>
        (await fetch(origin, { signal: AbortSignal.timeout(3000) })).ok,
      'dev HTTP 200',
      90000,
    );
    const owner = await observeOwner(root, runtimeDir, handle, client.call);
    const before = await snapshot(root);
    assert(before.stateBytes);
    await run.write('semantic/Server.jsx', serverSource({ opacity: 0.47 }));
    const committed = await until(async () => {
      const state = await snapshot(root);
      if (state.stateBytes === before.stateBytes) return false;
      const events = await readEvents(owner.eventsFile);
      const commit = events
        .filter((event) => event.type === 'semantic-committed')
        .at(-1);
      const status = await readJSON(owner.options.statusFile);
      return (
        commit &&
        status.accepted &&
        JSON.parse(state.stateBytes).generationId ===
          commit.receipt.generationId &&
        commit.receipt.generationId >
          JSON.parse(before.stateBytes).generationId &&
        status.receipt.generationId === commit.receipt.generationId && {
          state,
          commit,
        }
      );
    }, 'new accepted dev generation during Next lifetime');
    assert.notDeepEqual(committed.state.members, before.members);
    assert(
      !(await readEvents(owner.eventsFile)).some(
        ({ type }) => type === 'installed-next-exited',
      ),
    );
    assert.equal(handle.child.exitCode, null);
    const current = await client.call(statusRequest);
    assert.equal(current.outcome, 'success');
    const descriptor = await readJSON(owner.options.currentFile);
    assert.deepEqual(
      descriptor.associationRevision,
      committed.commit.receipt.associationRevision,
    );
    assert.deepEqual(current.identities, {
      ...owner.identities,
      revision: descriptor.associationRevision,
      designSystem: consultDesignSystem(descriptor),
      discovery: await discoveryFromManifest(descriptor),
    });

    await fetch(origin + '/api/normal-exit', {
      signal: AbortSignal.timeout(45000),
    }).catch((error) => {
      // Next can exit before the HTTP response is flushed. The fixture marker and both exits are required.
      if (error.cause?.code !== 'UND_ERR_SOCKET') throw error;
    });
    const exit = await waitForExit(handle);
    assert.equal(exit.code, 0, exit.text);
    assert.equal(exit.signal, null);
    const server = await readJSON(path.join(root, '.server-exit'));
    const events = await assertClosed(runtimeDir, owner, client.call);
    const next = events.find(({ type }) => type === 'installed-next-exited');
    assert.equal(server.code, 0);
    assert.equal(next.childPid, server.parent);
    assert.notEqual(server.pid, next.childPid);
    assert.notEqual(server.pid, handle.child.pid);
    assert.equal(next.exitCode, 0);
    assert.equal(next.signal, null);
    assert(
      events.find(({ closed }) => closed === true).sequence > next.sequence,
    );
    await assert.rejects(
      fetch(origin),
      (error) => error.cause?.code === 'ECONNREFUSED',
    );
    assert.deepEqual(await snapshot(root), committed.state);
    await fs.writeFile(
      path.join(run.output, 'dev-events.json'),
      JSON.stringify(events),
    );
    return recordAgentCell(
      handle.observation,
      {
        id: 'T1.1',
        mode: 'semantic-dev',
        status: 'PASS',
        pass: true,
        identities: current.identities,
        initialIdentities: owner.identities,
        supervisorPid: handle.child.pid,
        generationId: current.result.generationId,
        serverExit: server,
        nextExit: next,
      },
      events,
    );
  } finally {
    await run.stop(handle);
    await client.close();
  }
}

const generation = (state) => ({
  generationId: state.generationId,
  artifactRevisionIdentity: state.artifactRevisionIdentity,
  artifactDigest: state.artifactDigest,
});

async function assertPublished(root, before, descriptor, receipt) {
  const after = await snapshot(root);
  const state = JSON.parse(after.stateBytes);
  assert.deepEqual(generation(state), {
    generationId: receipt.generationId,
    artifactRevisionIdentity: receipt.artifactRevision,
    artifactDigest: receipt.artifactDigest,
  });
  assert.deepEqual(
    state.associationRevisionIdentity,
    descriptor.associationRevision,
  );
  assert.deepEqual(
    state.associationRevisionIdentity,
    receipt.associationRevision,
  );
  assert.equal(state.revisionId, descriptor.associationRevision.revisionId);
  assert.equal(state.candidateDigest, descriptor.candidateDigest);
  assert.deepEqual(
    after.members,
    Object.entries(state.files)
      .map(([file, info]) => ({
        file,
        sha256: info.digest,
        bytes: info.size,
      }))
      .sort((a, b) => a.file.localeCompare(b.file)),
  );
  // Publication receipt framing, computed from the files read from disk.
  const memberDigest = sha256(
    after.members
      .map(({ file, sha256: digest }) => file + '\0' + digest + '\0')
      .sort()
      .join(''),
  );
  assert.equal(memberDigest, receipt.artifactDigest);
  const canonical = await canonicalSet(root);
  for (const member of canonical.members) {
    const prepared = descriptor.files.find(({ file }) => file === member.file);
    assert.equal(member.sha256, prepared.sha256, member.file);
    assert.equal(member.bytes, prepared.bytes, member.file);
  }
  if (before.stateBytes != null) {
    const prior = JSON.parse(before.stateBytes);
    assert.deepEqual(
      after.members,
      before.members,
      'unchanged rebuild preserves members',
    );
    assert.deepEqual(
      generation(state),
      generation(prior),
      'unchanged rebuild preserves generation',
    );
    assert.notDeepEqual(
      state.associationRevisionIdentity,
      prior.associationRevisionIdentity,
    );
    assert.notEqual(
      state.associationRevisionIdentity.sessionId,
      state.artifactRevisionIdentity.sessionId,
    );
  } else {
    assert.deepEqual(before.members, []);
    assert.deepEqual(
      state.artifactRevisionIdentity,
      descriptor.associationRevision,
    );
  }
  return {
    ...generation(state),
    association: state.associationRevisionIdentity,
    members: after.members,
  };
}

function strictInputs(rev, generationId, root) {
  const domain = { kind: 'category', category: 'colors' };
  const digest = '0'.repeat(64);
  const candidateId = '00000000-0000-4000-8000-000000000001';
  const plan = { planId: 'qualification', planDigest: digest, scope: [] };
  const extension = {
    intent: 'qualification',
    missingConcept: 'qualification',
    affectedUsages: ['semantic/Shared.jsx'],
    alternatives: ['qualification'],
    gapType: 'missing-vocabulary',
    proposal: { target: { token: 'colors.sample' }, summary: 'qualification' },
    expectedVerification: ['qualification'],
  };
  return {
    'protocol.operations': { page: { offset: 0, limit: 1 } },
    'session.status': {},
    check: { rev },
    'diagnostics.candidates': { rev, domain },
    'diagnostics.affected': { rev },
    'diagnostics.compare': { rev, baseline: { origin: rev, entries: [] } },
    'records.read': {
      rev,
      address: { kind: 'candidate', index: 0, domain },
      page: { offset: 0, limit: 64 },
    },
    publish: { rev },
    discover: { include: ['owners'] },
    query: { rev, text: 'colors' },
    'query.usages': {
      rev,
      entity: { kind: 'address', address: { token: 'spacing.sm' } },
    },
    describe: {
      rev,
      entity: { kind: 'address', address: { token: 'colors.text' } },
    },
    context: {
      rev,
      task: {
        files: [{ kind: 'file', file: 'semantic/Server.jsx' }],
        entities: [{ kind: 'address', address: { token: 'colors.text' } }],
      },
      budget: { bytes: 4096 },
    },
    impact: {
      rev,
      entity: { kind: 'address', address: { token: 'spacing.sm' } },
    },
    'css.capabilities': { rev, feature: 'property:padding' },
    'repair.propose': { rev, diagnostics: [] },
    'repair.simulate': {
      rev,
      selection: { diagnostic: 0, alternativeId: digest },
      changeHash: digest,
    },
    'repair.apply': { rev, proposalId: candidateId },
    'checks.list': {},
    'checks.run': { rev, checkId: 'typecheck' },
    'extend.request': { rev, request: extension },
    'extend.propose': {
      rev,
      request: extension,
      requestDigest: digest,
      unresolvedReason: null,
    },
    'extend.check': {
      rev,
      request: extension,
      requestDigest: digest,
      proposalDigest: digest,
      edit: {
        path: 'design.config.mjs',
        expectedSha256: digest,
        edits: [{ start: 0, end: 0, text: '' }],
      },
    },
    'extend.apply': { rev, checkId: candidateId },
    'extend.result': { requestDigest: digest },
    'session.open': { config: 'next.config.mjs', mode: 'standalone' },
    'session.attach': {
      protocolVersions: [1],
      projectId: root,
      outDir: outputName,
    },
    'session.close': { sessionId: rev.sessionId },
    'session.apply-changes': {
      baseRevision: rev,
      mode: 'verified-explicit',
      changed: [],
      added: [],
      removed: [],
      renamed: [],
    },
    'candidate.create': {
      rev,
      changes: [
        { kind: 'create', path: 'semantic/Candidate.jsx', text: 'export {};' },
      ],
    },
    'candidate.check': { candidateId, changeHash: digest },
    'candidate.read': { candidateId, part: 'summary' },
    'candidate.cancel': { candidateId },
    'candidate.discard': { candidateId },
    'audit.plan': {
      steps: ['audit.compute', 'install.plan', 'audit.compute'],
    },
    'audit.read': { rev },
    'audit.read.evidence': { rev },
    'audit.compute': { rev },
    'audit.materialize': { rev, expectedGenerationId: generationId },
    'install.plan': { host: 'next-turbopack', mode: 'build' },
    'install.apply': { ...plan, planId: candidateId },
    'migration.plan': {
      rev,
      fromVersion: 'none',
      toVersion: '0.1.0-alpha.1',
      scope: [],
      changes: [],
      gaps: [],
    },
    'migration.apply': { ...plan, planId: candidateId },
    'measurement.collect': { rev, metrics: ['compiler-cost'] },
  };
}

function verifyContext(input, reply) {
  const { summary, page } = reply.result;
  const resolved = { given: 1, resolved: 1, unresolved: [] };
  assert.deepEqual(summary.inputs.files, resolved);
  assert.deepEqual(summary.inputs.entities, resolved);
  assert.equal(summary.essential.state, 'complete');
  assert.equal(summary.essential.returned, 1);
  const [contract] = page.records;
  assert.equal(contract.section, 'contract');
  assert.equal(contract.selection.class, 'essential');
  assert.deepEqual(contract.body.entity, input.task.entities[0].address);
  assert.equal(summary.budget.bytes.requested, input.budget.bytes);
  assert.equal(summary.budget.bytes.limit, input.budget.bytes);
  assert.equal(summary.budget.items.used, page.records.length);
  assert.equal(
    summary.budget.bytes.used,
    Buffer.byteLength(inspection.canonicalJson(page.records)) - 2,
  );
  assert.ok(summary.budget.bytes.used <= input.budget.bytes);
  assert.equal(summary.violations.state, 'listed');
  assert.equal(summary.violations.errors, 0);
  assert.equal(summary.violations.inScope, 0);
  assert.equal(summary.cursor === null, reply.page.truncated);
  assert.deepEqual(summary.delta, { state: 'not-requested' });
}

async function verifyUsageEntity(call, input, reply) {
  const { entityIndex } = reply.result;
  assert(Number.isSafeInteger(entityIndex) && entityIndex >= 0);
  const described = await call(
    operation('describe', {
      rev: input.rev,
      entity: { kind: 'index', index: entityIndex },
    }),
  );
  assert.equal(described.outcome, 'success');
  assert.deepEqual(described.identities, reply.identities);
  assert.equal(described.result.entityIndex, entityIndex);
  const { records } = described.result.page;
  assert.deepEqual(
    records.map(({ entity }) => entity),
    [input.entity.address],
  );
  return {
    revision: described.identities.revision,
    entityIndex,
    address: records[0].entity,
  };
}

async function verifyImpact(root, reply) {
  const { page, scope, origin, completeness, limitations } = reply.result;
  assert.equal(scope, 'direct-compiler-sites');
  assert.equal(origin, 'definition');
  assert.equal(page.list, 'usage-sites');
  assert.equal(page.total, 1);
  assert.deepEqual(page.withheld, []);
  const file = 'semantic/Shared.jsx';
  const source = await fs.readFile(path.join(root, file), 'utf8');
  const text = "token('spacing.sm')";
  const start = source.indexOf(text);
  assert.deepEqual(page.records, [
    {
      file,
      sourceDigest: sha256(source),
      region: { start, end: start + text.length },
    },
  ]);
  // The client imports `Dynamic.jsx` dynamically, and that module re-exports the
  // design system. The compiler does not resolve that reference and must say so.
  assert.equal(completeness, 'partial');
  assert.deepEqual(limitations, ['unresolved-references']);
}

function verifyCssCapabilities(input, reply) {
  const { page, evaluation, limitations } = reply.result;
  assert.equal(evaluation, 'evaluated');
  assert.deepEqual(limitations, ['definition-origin-not-reported']);
  assert.equal(page.list, 'css-capabilities');
  assert.equal(page.total, 1);
  assert.deepEqual(page.withheld, []);
  const [row] = page.records;
  assert.equal(row.feature, input.feature);
  assert.ok(row.profiles.length > 0);
  for (const { state } of row.profiles) assert.equal(state, 'native');
}

async function verifyAuditPlan(root, reply) {
  assert.equal(reply.outcome, 'success', JSON.stringify(reply.failure));
  // Static facts are bound to no revision, even with an owner attached.
  assert.deepEqual(reply.identities, {});
  const { discovery, steps, unsupportedSteps } = reply.result;
  const { files, ...configuration } = discovery['config-files'];
  assert.deepEqual(configuration, {
    label: 'observed',
    reason: null,
    interpreted: false,
    absenceProvesNoConfig: false,
  });
  const source = await fs.readFile(path.join(root, 'next.config.mjs'));
  assert.deepEqual(
    files.find((file) => file.path === 'next.config.mjs'),
    {
      path: 'next.config.mjs',
      role: 'next',
      status: 'observed',
      bytes: source.length,
      sha256: sha256(source),
    },
  );
  const { owners } = discovery;
  assert.equal(owners.label, 'advertised');
  assert.equal(owners.verified, false);
  assert.equal(owners.absenceProvesNoWriter, false);
  assert.equal(owners.total, 1);
  assert.equal(owners.entries[0].rootDepth, 0);
  assert.equal(owners.entries[0].outDir, path.join(root, outputName));
  assert.deepEqual(
    steps,
    [
      ['audit.read', 'unconfigured'],
      ['audit.read.evidence', 'unconfigured'],
      ['audit.compute', 'selected'],
      ['audit.materialize', 'unconfigured'],
    ].map(([name, selection]) => {
      const { requires, effects, preconditions } =
        inspection.REGISTRY.byName[name];
      return {
        operation: name,
        selection,
        grant: requires.grant,
        effects,
        preconditions: preconditions.map(({ id }) => id),
      };
    }),
  );
  assert.deepEqual(unsupportedSteps, ['install.plan']);
}

async function qualifyRegistry(
  root,
  runtimeDir,
  owner,
  initial,
  call,
  assertHeld,
) {
  assert.deepEqual([...inspection.GRANTS].sort(), [
    'consult',
    'extend-design-system',
    'load-config',
    'manage-session',
    'materialize-audit',
    'mutate-sources',
    'publish',
    'run-checks',
    'simulate',
  ]);
  const inputs = strictInputs(
    owner.identities.revision,
    initial.result.generationId,
    root,
  );
  const registry = inspection.REGISTRY;
  assert.deepEqual(Object.keys(inputs).sort(), [...registry.names].sort());
  const workspaceOnly = new Set(inspection.agentClientSdk.WORKSPACE_OPERATIONS);
  // These operations normally stay in the local workspace. Send them to
  // the same authenticated owner as well to exercise the host binding refusal.
  const wire = await inspection.connectOwner({
    projectDir: root,
    runtimeDir,
    protocolVersions: [1],
  });
  try {
    assert.deepEqual(wire.identities, owner.identities);
    assert.deepEqual(wire.grants, ['consult']);
    const observations = [];
    for (const [name, input] of Object.entries(inputs)) {
      let usageEntity;
      let auditPlan;
      const entry = registry.byName[name];
      assert.equal(inspection.validateSchema(entry.input, input), null, name);
      const request = operation(name, input);
      const reply = workspaceOnly.has(name)
        ? (await wire.request(request)).envelope
        : await call(request);
      assert(reply, name);
      if (
        name.startsWith('candidate.') ||
        name === 'repair.simulate' ||
        name === 'migration.plan'
      ) {
        assert(!workspaceOnly.has(name), name);
        assert.equal(entry.status, 'implemented', name);
        assert.equal(entry.requires.binding, 'session', name);
        assert.equal(entry.requires.grant, 'simulate', name);
        assert.equal(reply.outcome, 'denied-access', name);
        assert.equal(reply.failure.reason, 'missing-grant', name);
        assert.equal(reply.failure.capability, 'grant:simulate', name);
      } else if (workspaceOnly.has(name)) {
        assert.equal(reply.outcome, 'unsupported-capability', name);
        assert.equal(reply.failure.reason, 'binding', name);
        if (name === 'audit.plan') {
          auditPlan = await call(request);
          await verifyAuditPlan(root, auditPlan);
        }
      } else if (name === 'publish') {
        // The host of this session publishes: it never gives this operation.
        assert.equal(reply.outcome, 'unsupported-capability', name);
        assert.equal(reply.failure.reason, 'host-session', name);
        assert.equal(reply.failure.capability, 'binding:standalone', name);
      } else if (entry.status === 'planned') {
        assert.equal(reply.outcome, 'unsupported-capability', name);
        assert.equal(reply.failure.reason, 'planned', name);
      } else if (
        [
          'materialize-audit',
          'extend-design-system',
          'mutate-sources',
          'run-checks',
        ].includes(entry.requires.grant)
      ) {
        assert.equal(reply.outcome, 'denied-access', name);
        assert.equal(reply.failure.reason, 'missing-grant', name);
      } else if (name === 'extend.result') {
        // This host keeps no request: nobody holds the extension grant.
        assert.equal(reply.outcome, 'invalid-input', name);
        assert.equal(reply.failure.reason, 'unknown-request', name);
        assert.equal(
          reply.identities.projectId,
          owner.identities.projectId,
          name,
        );
      } else if (name === 'repair.propose') {
        // The clean build has no diagnostic to repair.
        assert.equal(reply.outcome, 'constraint-violation', name);
        assert.equal(reply.failure.reason, 'no-applicable-repair', name);
        assert.equal(reply.result.page.total, 0, name);
        assert.deepEqual(reply.identities, owner.identities, name);
      } else {
        assert.equal(
          reply.outcome,
          'success',
          name + ': ' + JSON.stringify(reply.failure),
        );
        if (entry.requires.binding === 'session')
          assert.deepEqual(reply.identities, owner.identities, name);
        if (name === 'protocol.operations')
          assert.deepEqual(reply.result.granted, ['consult']);
        if (name === 'check')
          assert.deepEqual(
            reply.result.document.designSystem,
            owner.identities.designSystem,
            name,
          );
        if (name === 'diagnostics.compare') {
          // Compare the clean build with itself while publication is held.
          assert.deepEqual(reply.result.from, input.baseline.origin, name);
          assert.deepEqual(reply.result.to, owner.identities.revision, name);
          const { list, total, records, withheld } = reply.result.page;
          assert.equal(list, 'diagnostic-comparison', name);
          assert.equal(total, 0, name);
          assert.deepEqual(records, [], name);
          assert.deepEqual(withheld, [], name);
        }
        if (name === 'describe')
          assert.deepEqual(
            reply.result.page.records.map(({ entity }) => entity),
            [input.entity.address],
          );
        if (name === 'context') verifyContext(input, reply);
        if (name === 'extend.request') {
          assert.match(reply.result.requestDigest, /^[a-f0-9]{64}$/, name);
          assert.deepEqual(reply.result.decision, { status: 'ready' }, name);
        }
        if (name === 'impact') {
          usageEntity = await verifyUsageEntity(call, input, reply);
          await verifyImpact(root, reply);
        }
        if (name === 'css.capabilities') verifyCssCapabilities(input, reply);
        if (name === 'measurement.collect') {
          const { measurements, application } = reply.result;
          assert.deepEqual(
            measurements.map(({ metric, name: value }) => [metric, value]),
            [
              ['compiler-cost', 'analysis'],
              ['compiler-cost', 'to-diagnostics'],
              ['compiler-cost', 'to-publication'],
            ],
            name,
          );
          // The host grants no check, so nothing speaks for the application.
          assert.equal(application.status, 'unmeasured', name);
          assert.equal(application.reason, 'missing-grant', name);
        }
        if (name === 'query.usages') {
          usageEntity = await verifyUsageEntity(call, input, reply);
          const { support, state, page } = reply.result;
          assert.equal(support, 'file', name);
          assert.equal(state, 'used', name);
          assert.equal(page.total, 1, name);
          assert.deepEqual(
            page.records,
            [{ file: 'semantic/Shared.jsx' }],
            name,
          );
        }
      }
      await assertHeld();
      observations.push({
        operation: name,
        outcome: reply.outcome,
        reason: reply.failure?.reason,
        ...(reply.outcome === 'denied-access' && {
          capability: reply.failure.capability,
        }),
        ...(name === 'diagnostics.compare' && { result: reply.result }),
        ...(name === 'audit.plan' && { workspace: auditPlan.result }),
        ...(name === 'context' && {
          revision: reply.identities.revision,
          summary: reply.result.summary,
          entity: reply.result.page.records[0].body.entity,
        }),
        ...((name === 'query.usages' || name === 'impact') && {
          revision: reply.identities.revision,
          entity: usageEntity,
          result: reply.result,
        }),
      });
    }
    return {
      requestedGrants: inspection.GRANTS,
      granted: wire.grants,
      operations: observations,
    };
  } finally {
    await wire.close();
  }
}

const memoryPreload = `const fs = require('node:fs');
const sample = () => {
  const { rss, heapUsed } = process.memoryUsage();
  fs.appendFileSync(process.env.PMS_QUALIFICATION_MEMORY, JSON.stringify({ rss, heapUsed }) + '\\n');
};
sample();
setInterval(sample, 100).unref();
process.on('exit', sample);
`;

function loopingClient(root, runtimeDir, identities) {
  const client = agentClient(root, runtimeDir);
  const ready = Promise.withResolvers();
  let stopping = false;
  const counts = { status: 0, check: 0 };
  const finished = (async () => {
    const attached = await client.call(attachRequest);
    assert.equal(attached.outcome, 'success');
    assert.deepEqual(attached.identities, identities);
    while (true) {
      if (stopping) return;
      for (const [key, request] of [
        ['status', statusRequest],
        ['check', operation('check', { rev: identities.revision })],
      ]) {
        const reply = await client.call(request);
        if (
          counts.check > 0 &&
          reply.outcome === 'owner-required' &&
          reply.failure.reason === 'owner-closed'
        )
          return;
        assert.equal(reply.outcome, 'success');
        assert.deepEqual(reply.identities, identities);
        if (key === 'check')
          assert.deepEqual(
            reply.result.document.designSystem,
            identities.designSystem,
          );
        counts[key]++;
      }
      ready.resolve();
      await delay(20);
    }
  })()
    .catch((error) => {
      ready.reject(error);
      return error;
    })
    .finally(() => client.close());
  return {
    ready: ready.promise,
    async stop() {
      stopping = true;
      const error = await finished;
      if (error) throw error;
      assert(counts.status > 0 && counts.check > 0);
      return counts;
    },
  };
}

async function qualifyStrict(
  run,
  runtime,
  cli,
  runtimeHome,
  name,
  { exerciseRegistry = false, clientCount = null } = {},
) {
  const { root } = run;
  const runtimeDir = path.join(runtimeHome, 'pandamstyle');
  for (const file of ['.held', '.release', 'observed-loader-options.json'])
    await fs.rm(path.join(root, file), { force: true });
  const before = await snapshot(root);
  const client = agentClient(root, runtimeDir);
  const memory = path.join(run.output, name + '-memory.jsonl');
  const args =
    clientCount == null
      ? []
      : ['--require', path.join(run.output, 'sample-memory.cjs')];
  if (clientCount != null) {
    await fs.rm(path.join(root, '.next'), { recursive: true, force: true });
    await fs.rm(memory, { force: true });
  }
  const handle = run.start(
    runtime,
    [...args, cli, 'build', '--turbopack'],
    name,
    {
      environment: {
        XDG_RUNTIME_DIR: runtimeHome,
        PMS_QUALIFICATION_MODE: 'strict',
        PMS_QUALIFICATION_MEMORY: memory,
      },
    },
  );
  const clients = [];
  try {
    let owner;
    if (clientCount != null) {
      owner = await until(
        () => observeOwner(root, runtimeDir, handle, client.call),
        'strict supervisor advertises the prepared revision during the build',
        90000,
      );
      for (let i = 0; i < clientCount; i++)
        clients.push(loopingClient(root, runtimeDir, owner.identities));
    }
    await Promise.all([
      until(
        async () =>
          optionalRead(async () => {
            await fs.access(path.join(root, '.held'));
            return true;
          }, false),
        'strict fixture held at prerender',
        90000,
      ),
      ...clients.map(({ ready }) => ready),
    ]);
    owner ??= await observeOwner(root, runtimeDir, handle, client.call);
    const { descriptor, options } = owner;
    const initial = await client.call(statusRequest);
    assert.equal(initial.outcome, 'success');
    assert.deepEqual(initial.identities, owner.identities);
    if (before.stateBytes == null)
      assert.equal(initial.result.generationId, null);
    const held = async () => {
      const candidate = await readJSON(options.currentFile);
      const status = await readJSON(options.statusFile);
      assert.equal(candidate.accepted, false);
      assert.equal(status.accepted, false);
      assert.deepEqual(candidate, descriptor);
      assert.deepEqual(status.revision, owner.identities.revision);
      const statusReply = await client.call(statusRequest);
      assert.deepEqual(statusReply.result, initial.result);
      assert.deepEqual(statusReply.identities, owner.identities);
      assert(
        !(await readEvents(owner.eventsFile)).some(({ type }) =>
          [
            'installed-next-exited',
            'framework-build-complete',
            'semantic-committed',
          ].includes(type),
        ),
      );
      assert.deepEqual(
        await snapshot(root),
        before,
        'canonical state changed before production boundary',
      );
    };
    await held();
    const registry =
      exerciseRegistry &&
      (await qualifyRegistry(
        root,
        runtimeDir,
        owner,
        initial,
        client.call,
        held,
      ));
    await held();
    const releasedAt = performance.now();
    const releaseToExit = handle.closed.then(
      () => performance.now() - releasedAt,
    );
    await run.write('.release', '');
    const exit = await waitForExit(handle);
    const postReleaseMs = await releaseToExit;
    assert.equal(exit.code, 0, exit.text);
    assert.equal(exit.signal, null);
    const events = await assertClosed(runtimeDir, owner, client.call);
    assert.equal(
      events.filter(({ type }) => type === 'semantic-committed').length,
      1,
    );
    const { committed } = assertProductionOrder(
      events,
      owner.identities.sessionId,
    );
    assert.equal(committed.consumedCandidateSnapshotId, descriptor.snapshotId);
    const offered = events
      .filter(({ type }) => type === 'transport-offered')
      .at(-1)?.descriptor;
    assert.equal(
      offered?.accepted,
      true,
      'publish accepted the prepared revision',
    );
    assert.deepEqual(
      offered.associationRevision,
      descriptor.associationRevision,
    );
    const published = await assertPublished(
      root,
      before,
      descriptor,
      committed.receipt,
    );
    await fs.writeFile(
      path.join(run.output, name + '-events.json'),
      JSON.stringify(events),
    );
    if (clientCount != null) {
      const calls = await Promise.all(
        clients.splice(0).map((load) => load.stop()),
      );
      const samples = await readEvents(memory);
      assert(
        samples.length >= 2 &&
          samples.every(({ rss, heapUsed }) => rss > 0 && heapUsed > 0),
      );
      return {
        clients: clientCount,
        calls,
        elapsedMs: exit.elapsedMs,
        postReleaseMs,
        samples: samples.length,
        peakRssBytes: Math.max(...samples.map(({ rss }) => rss)),
        peakHeapUsedBytes: Math.max(...samples.map(({ heapUsed }) => heapUsed)),
      };
    }
    return recordAgentCell(
      handle.observation,
      {
        supervisorPid: handle.child.pid,
        identities: owner.identities,
        heldGenerationId: initial.result.generationId,
        published,
        registry,
      },
      events,
    );
  } finally {
    await run.stop(handle);
    await Promise.all([client.close(), ...clients.map((load) => load.stop())]);
  }
}

export async function qualifyTurbopackAgent(
  consumerRoot,
  output,
  runtime,
  cli,
) {
  const root = await fs.realpath(consumerRoot);
  const next = await readJSON(
    path.join(root, 'node_modules/next/package.json'),
  );
  assert.equal(next.version, '16.3.8');
  const report = {
    next: next.version,
    platform: process.platform,
    runtime,
    executedSourceSha256: sha256(
      await fs.readFile(fileURLToPath(import.meta.url)),
    ),
    pass: false,
    rows: [
      { id: 'T1.1', mode: 'semantic-dev', status: 'NOT RUN' },
      { id: 'T1.2', mode: 'strict', status: 'NOT RUN' },
    ],
  };
  await fs.mkdir(output, { recursive: true });
  const save = () =>
    fs.writeFile(
      path.join(output, 'report.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  if (process.platform !== 'linux') {
    report.unavailable = 'owner bridge requires Linux procfs anchoring';
    await save();
    return report;
  }
  const runtimeHome = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-agent-'));
  const fixtures = [];
  const runs = [];
  const fixture = async (label) => {
    const project = await fs.mkdtemp(
      path.join(root, '.pms-agent-' + label + '-'),
    );
    fixtures.push(project);
    const run = new MatrixRun(path.join(output, label), label, project);
    runs.push(run);
    run.report.scope = 'pandamstyle-packed-next-turbopack-agent';
    delete run.report.rows;
    delete run.report.production;
    await run.initialize();
    // The adapter deliberately scopes Turbopack resolution to this project.
    // A symlink to the parent installation would escape that boundary.
    await fs.cp(
      path.join(root, 'node_modules'),
      path.join(project, 'node_modules'),
      {
        recursive: true,
        verbatimSymlinks: true,
        mode: constants.COPYFILE_FICLONE,
      },
    );
    const definition = fixtureDefinition();
    // Public metadata puts the discovery fingerprint in the revision manifest.
    definition.tokens.colors.text.meta = {
      description: `Public text token for ${label} owner qualification`,
    };
    await writeFixture(run, definition);
    await run.write('next.config.mjs', nextConfigSource());
    return run;
  };
  try {
    const dev = await fixture('dev');
    const fixtureCli = (run) => path.join(run.root, path.relative(root, cli));
    report.rows[0] = await qualifyDev(
      dev,
      runtime,
      fixtureCli(dev),
      runtimeHome,
    );
    dev.report.pass = true;
    await dev.save();
    await fs.rm(dev.root, { recursive: true, force: true });
    await save();
    const strict = await fixture('strict');
    await strict.write('app/hold/page.jsx', prerender);
    const strictCli = fixtureCli(strict);
    const clean = await qualifyStrict(
      strict,
      runtime,
      strictCli,
      runtimeHome,
      'T1.2-clean',
      { exerciseRegistry: true },
    );
    const unchanged = await qualifyStrict(
      strict,
      runtime,
      strictCli,
      runtimeHome,
      'T1.2-unchanged',
    );
    report.rows[1] = {
      id: 'T1.2',
      mode: 'strict',
      status: 'PASS',
      pass: true,
      clean,
      unchanged,
    };
    await strict.save();
    await save();
    await fs.writeFile(
      path.join(strict.output, 'sample-memory.cjs'),
      memoryPreload,
    );
    report.ab = {
      target: 'supervisor',
      cadenceMs: 100,
      cache: 'cold Next cache on unchanged output',
      trials: [],
    };
    for (const [index, clientCount] of [0, 2, 2, 0].entries()) {
      report.ab.trials.push(
        await qualifyStrict(
          strict,
          runtime,
          strictCli,
          runtimeHome,
          'ab-' + index,
          { clientCount },
        ),
      );
      await strict.save();
      await save();
    }
    strict.report.pass = true;
    await strict.save();
    report.pass = true;
  } catch (error) {
    report.error = error.stack;
    const pending = report.rows.find((row) => row.status === 'NOT RUN');
    if (pending) pending.status = 'FAIL';
  } finally {
    await save();
    await Promise.all(runs.map((run) => run.save()));
    await Promise.all(
      [runtimeHome, ...fixtures].map((directory) =>
        fs.rm(directory, { recursive: true, force: true }),
      ),
    );
  }
  return report;
}

async function main() {
  const [consumerRoot, output] = process.argv.slice(2);
  assert(
    consumerRoot && output,
    'Usage: qualify-next-turbopack-agent.mjs PACKED_CONSUMER OUTPUT',
  );
  const installedNextAdapter = path.resolve(
    consumerRoot,
    'node_modules/@pandamstyle/next',
  );
  const metadata = await readJSON(
    path.join(installedNextAdapter, 'package.json'),
  );
  const cli = path.resolve(
    installedNextAdapter,
    metadata.bin['pandamstyle-next'],
  );
  const report = await qualifyTurbopackAgent(
    consumerRoot,
    path.resolve(output),
    process.execPath,
    cli,
  );
  console.log(
    JSON.stringify({
      pass: report.pass,
      error: report.error,
      unavailable: report.unavailable,
    }),
  );
  process.exitCode = report.pass ? 0 : 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
