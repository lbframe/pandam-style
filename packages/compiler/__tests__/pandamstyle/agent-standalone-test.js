/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-02.1 standalone `session.open` (AC3, the standalone race of AC4; design
 * note §3.10, §5.1, §5.2). The opener is a tooling process of its own
 * (`agent-standalone-driver.cjs`): the config is loaded by the real loader
 * and the output lease is a real one, which dies with that process.
 *
 * State transitions under test: no owner to standalone owner, lease refused
 * (another process, this workspace), lease released (dispose, crash), session
 * replaced (standalone, attached, in both directions) and a failed open.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const {
  cleanup,
  compiler,
  expectDeclared,
  hashTree,
  importGraphs,
  leaseNames,
  makeRuntimeDir,
  openHost,
  openWorkspace,
  startChildOwner,
} = require('./agent-bridge-support');
const {
  makeMarkerDir,
  plantDescriptor,
  startDriver,
  writeMarkerConfig,
} = require('./agent-standalone-support');
const { openProject } = require('./session-helpers');

jest.setTimeout(240000);
afterEach(cleanup);

const COMPILER = path.resolve(__dirname, '../..');
const CONFIG = 'pandamstyle.config.js';
const failureOf = (envelope) => [envelope.outcome, envelope.failure?.reason];
const real = (dir) => fs.realpathSync(dir);
const outDirOf = (project, name = 'generated') =>
  path.join(real(project), name);

/** A second config of the fixture, publishing to another output directory. */
function writeAltConfig(project, outDir = './generated-alt') {
  fs.writeFileSync(
    path.join(project, 'alt.config.mjs'),
    `export default ${JSON.stringify({
      definition: '../_shared/design.pms.config.mjs',
      roots: ['./src'],
      outDir,
    })};\n`,
  );
  return 'alt.config.mjs';
}

function setup() {
  const fixture = openProject('valid');
  return {
    fixture,
    project: fixture.project,
    runtimeDir: makeRuntimeDir(),
    out: outDirOf(fixture.project),
  };
}

describe('AG-02.1 session.open: no owner to standalone owner (AC3)', () => {
  test('without load-config nothing is executed; with it the config runs once, the lease appears and the session serves the workspace', async () => {
    const { project, runtimeDir, out } = setup();
    const marker = writeMarkerConfig(project, makeMarkerDir());
    const tooling = await startDriver(project, runtimeDir);

    const absent = await tooling.dispatch('session.status', {});
    expect(failureOf(absent)).toEqual(['owner-required', 'owner-absent']);

    // The grant is the explicit request: `consult` alone opens nothing.
    for (const grants of [['consult'], null]) {
      const denied = await tooling.open(marker.name, { grants });
      expect([
        denied.outcome,
        denied.failure.reason,
        denied.failure.capability,
      ]).toEqual([
        'denied-access',
        grants == null ? 'no-capability' : 'missing-grant',
        'grant:load-config',
      ]);
      expectDeclared(denied);
    }
    expect(marker.executed()).toEqual([0, 0]);
    expect(leaseNames(out)).toBe(0);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
    expect(await tooling.subject()).toBe(null);

    const before = hashTree(project);
    const opened = await tooling.open(marker.name);
    expect(opened.outcome).toBe('success');
    expect(marker.executed()).toEqual([1, 1]);
    expect(leaseNames(out)).toBe(1);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 1 });
    const { sessionId, revision, designSystem } = opened.identities;
    expect(opened.result).toEqual({ identities: { revision, designSystem } });
    expect(revision.sessionId).toBe(sessionId);
    expect(designSystem.systemId).toBe('conformance@0.1');
    expect(await tooling.subject()).toEqual({
      kind: 'standalone',
      sessionId,
      closed: false,
    });
    // Opening wrote nothing in the project, and no descriptor anywhere: a
    // standalone owner is private to its process (§3.10).
    expect(hashTree(project)).toEqual(before);
    expect(fs.existsSync(runtimeDir)).toBe(false);

    // Session-bound operations reach the session through its own binding.
    const status = await tooling.dispatch('session.status', {});
    expect(status.outcome).toBe('success');
    expect(status.identities.revision).toEqual(revision);
    const checked = await tooling.dispatch('check', { rev: revision });
    expect(checked.outcome).toBe('success');
    expect(checked.result.document.revision).toEqual(revision);
    // The workspace describes its own operations to its own capability.
    const described = await tooling.dispatch(
      'protocol.operations',
      { names: ['session.open', 'session.attach', 'discover', 'check'] },
      { grants: ['consult'] },
    );
    expect(
      described.result.page.records.map((record) => [
        record.name,
        record.availability,
      ]),
    ).toEqual([
      ['check', 'available'],
      ['discover', 'available'],
      ['session.open', 'denied'],
      ['session.attach', 'available'],
    ]);
  });

  test('the standalone session applies the capability it is presented: grants are the workspace capability, nothing more', async () => {
    const { project, runtimeDir } = setup();
    const tooling = await startDriver(project, runtimeDir);
    const opened = await tooling.open(CONFIG);
    const rev = opened.identities.revision;
    const cases = [
      [['load-config'], 'denied-access', 'missing-grant'],
      [null, 'denied-access', 'no-capability'],
      [['consult'], 'success', undefined],
    ];
    for (const [grants, outcome, reason] of cases) {
      const answer = await tooling.dispatch('check', { rev }, { grants });
      expect([grants, ...failureOf(answer)]).toEqual([grants, outcome, reason]);
    }
    // A grant the workspace capability lacks is not invented on the way.
    const audit = await tooling.dispatch(
      'audit.materialize',
      { rev, expectedGenerationId: null },
      { grants: ['consult', 'load-config'] },
    );
    expect([audit.outcome, audit.failure.capability]).toEqual([
      'denied-access',
      'grant:materialize-audit',
    ]);
    // Authority-shaped request fields stay unknown fields.
    for (const field of ['grants', 'role', 'capability']) {
      const forged = await tooling.dispatch('session.open', {
        config: CONFIG,
        mode: 'standalone',
        [field]: ['load-config'],
      });
      expect(failureOf(forged)).toEqual([
        'invalid-input',
        'schema-additional-properties',
      ]);
    }
  });

  test('a host binding is the owner already: it serves neither session.open nor discover', async () => {
    const host = await openHost({ bridge: false });
    const binding = await compiler.createAgentBinding({
      session: host.session,
    });
    const capability = binding.mintCapability({
      grants: ['consult', 'load-config'],
    });
    for (const [operation, input] of [
      ['session.open', { config: CONFIG, mode: 'standalone' }],
      ['discover', { include: ['owners'] }],
    ]) {
      const answer = await binding.dispatch(
        { protocolVersion: 1, operation, input },
        { capability },
      );
      expect([operation, ...failureOf(answer)]).toEqual([
        operation,
        'unsupported-capability',
        'binding',
      ]);
      expect(answer.failure.capability).toBe('binding:workspace');
      expectDeclared(answer);
    }
  });
});

describe('AG-02.1 session.open: an attachable owner is never doubled (A8)', () => {
  test('owner-present: nothing is executed, the reference attaches, and a stale descriptor never hides the live owner', async () => {
    const host = await openHost();
    const { project, runtimeDir } = host;
    const out = outDirOf(project);
    const marker = writeMarkerConfig(project, makeMarkerDir());
    // A crashed owner's leftovers that sort before the live owner's name.
    const { descriptorModule } = require('./agent-bridge-support');
    let planted = null;
    for (let index = 0; planted == null; index += 1) {
      const staleOut = path.join(real(project), `stale-${index}`);
      if (descriptorModule.nameOf(real(project), staleOut) < host.bridge.name)
        planted = plantDescriptor(runtimeDir, {
          rootDir: real(project),
          outDir: staleOut,
          sessionId: '00000000-0000-4000-8000-000000000000',
        });
    }
    const before = fs.readdirSync(runtimeDir).sort();
    const tooling = await startDriver(project, runtimeDir);

    for (const view of ['compact', 'detail']) {
      const refused = await tooling.open(marker.name, { view });
      expect(failureOf(refused)).toEqual(['denied-access', 'owner-present']);
      expect(refused.failure.stage).toBe('execution');
      expectDeclared(refused);
      expect(refused.references).toEqual([
        {
          operation: 'session.attach',
          view,
          input: { protocolVersions: [1] },
        },
      ]);
    }
    // A config below the owner's root is the owner's project too, and the
    // file is not even looked for before the probe.
    expect(
      failureOf(await tooling.open('nested/dir/missing.config.mjs')),
    ).toEqual(['denied-access', 'owner-present']);
    expect(marker.executed()).toEqual([0, 0]);
    expect(leaseNames(out)).toBe(1);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
    expect(await tooling.subject()).toBe(null);
    // The probe removed nothing, not even the stale entries.
    expect(fs.readdirSync(runtimeDir).sort()).toEqual(before);

    // The reference is a request that works: two descriptors, so it chooses.
    const ambiguous = await tooling.dispatch('session.attach', {
      protocolVersions: [1],
    });
    expect(failureOf(ambiguous)).toEqual(['invalid-input', 'owner-ambiguous']);
    const attached = await tooling.dispatch('session.attach', {
      protocolVersions: [1],
      outDir: 'generated',
    });
    expect(attached.outcome).toBe('success');
    expect(attached.identities.sessionId).toBe(host.session.sessionId);
    // Attached, the workspace still refuses to open a second owner.
    expect(failureOf(await tooling.open(marker.name))).toEqual([
      'denied-access',
      'owner-present',
    ]);
    expect(marker.executed()).toEqual([0, 0]);
    expect(planted.name < host.bridge.name).toBe(true);
  });

  test('a dead owner does not block: its stale descriptor is left alone and the lease decides', async () => {
    const { project, runtimeDir, out } = setup();
    const owner = await startChildOwner(project, runtimeDir);
    const tooling = await startDriver(project, runtimeDir);
    const attached = await tooling.dispatch('session.attach', {
      protocolVersions: [1],
    });
    expect(attached.identities.sessionId).toBe(owner.sessionId);
    const hostRevision = attached.identities.revision;
    expect(failureOf(await tooling.open(CONFIG))).toEqual([
      'denied-access',
      'owner-present',
    ]);

    owner.child.kill('SIGKILL');
    await owner.exited;
    const leftovers = fs.readdirSync(runtimeDir).sort();
    expect(leftovers.length).toBe(3);
    expect(leaseNames(out)).toBe(0);
    expect(
      failureOf(await tooling.dispatch('check', { rev: hostRevision })),
    ).toEqual(['owner-required', 'owner-closed']);

    // Session replaced: a detached attached owner, then a standalone one.
    const opened = await tooling.open(CONFIG);
    expect(opened.outcome).toBe('success');
    expect(opened.identities.sessionId).not.toBe(owner.sessionId);
    expect(leaseNames(out)).toBe(1);
    expect(fs.readdirSync(runtimeDir).sort()).toEqual(leftovers);
    expect(
      failureOf(await tooling.dispatch('check', { rev: hostRevision })),
    ).toEqual(['stale-revision', 'session-changed']);
    expect(
      (await tooling.dispatch('check', { rev: opened.identities.revision }))
        .outcome,
    ).toBe('success');
    expect((await tooling.subject()).kind).toBe('standalone');
  });
});

describe('AG-02.1 session.open: the lease decides (AC3, AC4)', () => {
  test('lease held by another process: output-owned, nothing written, no subject; released by dispose, then acquired', async () => {
    const { fixture, project, runtimeDir, out } = setup();
    const marker = writeMarkerConfig(project, makeMarkerDir());
    const first = await startDriver(project, runtimeDir);
    const second = await startDriver(project, runtimeDir);
    const held = await first.open(marker.name);
    expect(held.outcome).toBe('success');

    const before = hashTree(project);
    const refused = await second.open(marker.name);
    expect(failureOf(refused)).toEqual(['denied-access', 'output-owned']);
    expect(refused.failure.stage).toBe('bootstrap');
    expect(refused.diagnostics[0].code).toBe('PMS_INVALID_REVISION');
    expect(refused.references).toEqual([]);
    expectDeclared(refused);
    // The failed session's identities are stated; it is not the first one.
    expect(refused.identities.sessionId).not.toBe(held.identities.sessionId);
    expect(refused.identities.revision).toBeUndefined();
    // The config ran under the grant (step 2); the lease refused (step 3).
    expect(marker.executed()).toEqual([2, 2]);
    expect(hashTree(project)).toEqual(before);
    expect(leaseNames(out)).toBe(1);
    expect(await second.stats()).toEqual({ activePublisherLeases: 0 });
    expect(await second.subject()).toBe(null);
    expect(failureOf(await second.dispatch('session.status', {}))).toEqual([
      'owner-required',
      'owner-absent',
    ]);
    // A standalone owner advertises nothing: another agent cannot attach.
    expect(
      failureOf(
        await second.dispatch('session.attach', { protocolVersions: [1] }),
      ),
    ).toEqual(['owner-required', 'owner-absent']);
    // An in-process host meets the same lease.
    const host = fixture.openPublicSession();
    await expect(host.initialize()).rejects.toMatchObject({
      diagnostics: [{ context: { reason: 'output-owned' } }],
    });

    // Lease released: dispose closes the session and revokes the workspace.
    expect(await first.dispose()).toBe(true);
    expect(leaseNames(out)).toBe(0);
    expect(await first.stats()).toEqual({ activePublisherLeases: 0 });
    expect(
      failureOf(
        await first.dispatch('check', { rev: held.identities.revision }),
      ),
    ).toEqual(['denied-access', 'revoked']);
    const acquired = await second.open(marker.name);
    expect(acquired.outcome).toBe('success');
    expect(leaseNames(out)).toBe(1);
  });

  test('lease held by this workspace: a second open of the same output is output-owned and the subject is unchanged', async () => {
    const { project, runtimeDir, out } = setup();
    const tooling = await startDriver(project, runtimeDir);
    const opened = await tooling.open(CONFIG);
    const subject = await tooling.subject();
    const again = await tooling.open(CONFIG);
    expect(failureOf(again)).toEqual(['denied-access', 'output-owned']);
    expectDeclared(again);
    expect(await tooling.subject()).toEqual(subject);
    expect(leaseNames(out)).toBe(1);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 1 });
    expect(
      (await tooling.dispatch('check', { rev: opened.identities.revision }))
        .outcome,
    ).toBe('success');
  });

  test('crash and restart: SIGKILL releases the lease and leaves no file; the next opener owns a new session', async () => {
    const { project, runtimeDir, out } = setup();
    const first = await startDriver(project, runtimeDir);
    const opened = await first.open(CONFIG);
    expect(leaseNames(out)).toBe(1);
    await first.kill('SIGKILL');
    expect(leaseNames(out)).toBe(0);
    expect(fs.existsSync(runtimeDir)).toBe(false);

    const second = await startDriver(project, runtimeDir);
    const reopened = await second.open(CONFIG);
    expect(reopened.outcome).toBe('success');
    expect(reopened.identities.sessionId).not.toBe(opened.identities.sessionId);
    expect(leaseNames(out)).toBe(1);
    // The new process never knew the old session: its revision is a foreign
    // identity for the new one, never a silent continuation.
    expect(
      failureOf(
        await second.dispatch('check', { rev: opened.identities.revision }),
      ),
    ).toEqual(['invalid-input', 'foreign-identity']);
  });

  test('dispose while an open is running: the session it was about to install is closed, the lease released', async () => {
    const { project, runtimeDir, out } = setup();
    const tooling = await startDriver(project, runtimeDir);
    const opening = tooling.open(CONFIG);
    const disposing = tooling.dispose();
    const [opened] = await Promise.all([opening, disposing]);
    expect(failureOf(opened)).toEqual(['owner-required', 'owner-closed']);
    expectDeclared(opened);
    expect(leaseNames(out)).toBe(0);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
  });

  test('50 rounds of a standalone opener and an attached host started together: exactly one holds the lease', async () => {
    const { project, runtimeDir, out } = setup();
    const outcomes = {};
    for (let round = 0; round < 50; round += 1) {
      const [host, opener] = await Promise.all([
        startChildOwner(project, runtimeDir),
        startDriver(project, runtimeDir, { open: CONFIG }),
      ]);
      const opened = opener.opened.outcome === 'success';
      const label = opened ? 'opener' : opener.opened.failure.reason;
      outcomes[label] = (outcomes[label] ?? 0) + 1;
      // One writer, whichever it is; the loser names the reason.
      expect([round, host.owner, opened]).toEqual([round, !opened, opened]);
      if (opened) expect(host.reason).toBe('output-owned');
      else {
        expect(['output-owned', 'owner-present']).toContain(label);
        expectDeclared(opener.opened);
        expect(await opener.subject()).toBe(null);
      }
      expect(leaseNames(out)).toBe(1);
      // A crash on even rounds leaves stale entries for the next round.
      await opener.kill('SIGKILL');
      if (host.owner) {
        host.child.kill(round % 2 === 0 ? 'SIGKILL' : 'SIGTERM');
      }
      await host.exited;
      expect(leaseNames(out)).toBe(0);
    }
    // The race was a race: both sides won at least once, or the host always
    // advertised first; either way every round had one holder.
    expect(Object.values(outcomes).reduce((a, b) => a + b, 0)).toBe(50);
  });
});

describe('AG-02.1 session.open: a replaced session is never continued silently (A12)', () => {
  test('standalone to standalone: the replaced session is closed, its lease released, its revisions session-changed', async () => {
    const { project, runtimeDir, out } = setup();
    const alt = writeAltConfig(project);
    const altOut = outDirOf(project, 'generated-alt');
    const tooling = await startDriver(project, runtimeDir);
    const first = await tooling.open(CONFIG);
    const second = await tooling.open(alt);
    expect(second.outcome).toBe('success');
    expect(second.identities.sessionId).not.toBe(first.identities.sessionId);
    expect([leaseNames(out), leaseNames(altOut)]).toEqual([0, 1]);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 1 });
    expect((await tooling.subject()).sessionId).toBe(
      second.identities.sessionId,
    );
    const stale = await tooling.dispatch('check', {
      rev: first.identities.revision,
    });
    expect(failureOf(stale)).toEqual(['stale-revision', 'session-changed']);
    expectDeclared(stale);
    // The fixture's sources import `../generated`: `check` has findings on
    // this output directory, and they are the new session's own.
    const status = await tooling.dispatch('session.status', {});
    expect(status.outcome).toBe('success');
    expect(status.identities.revision).toEqual(second.identities.revision);
    const checked = await tooling.dispatch('check', {
      rev: second.identities.revision,
    });
    expect(checked.outcome).toBe('constraint-violation');
    expect(checked.result.document.revision).toEqual(
      second.identities.revision,
    );
  });

  test('two opens that overlap run one at a time: the later request owns the workspace, however slow the earlier config is', async () => {
    const { project, runtimeDir } = setup();
    // The first config resolves late. Run together, the second open would
    // install its session first and then be replaced by the first.
    fs.writeFileSync(
      path.join(project, 'slow.config.mjs'),
      `export default async () => {
  await new Promise((resolve) => setTimeout(resolve, 500));
  return ${JSON.stringify({
    definition: '../_shared/design.pms.config.mjs',
    roots: ['./src'],
    outDir: './generated-slow',
  })};
};\n`,
    );
    const alt = writeAltConfig(project);
    const tooling = await startDriver(project, runtimeDir);
    const [first, second] = await Promise.all([
      tooling.open('slow.config.mjs'),
      tooling.open(alt),
    ]);
    expect([first.outcome, second.outcome]).toEqual(['success', 'success']);
    expect((await tooling.subject()).sessionId).toBe(
      second.identities.sessionId,
    );
    expect([
      leaseNames(outDirOf(project, 'generated-slow')),
      leaseNames(outDirOf(project, 'generated-alt')),
    ]).toEqual([0, 1]);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 1 });
    expect(
      failureOf(
        await tooling.dispatch('check', { rev: first.identities.revision }),
      ),
    ).toEqual(['stale-revision', 'session-changed']);
  });

  test('standalone to attached: session.attach replaces the standalone owner and releases its lease', async () => {
    const { project, runtimeDir, out } = setup();
    const alt = writeAltConfig(project);
    const altOut = outDirOf(project, 'generated-alt');
    const tooling = await startDriver(project, runtimeDir);
    const standalone = await tooling.open(alt);
    expect(leaseNames(altOut)).toBe(1);
    // A host starts on the project's other output directory, and advertises.
    const owner = await startChildOwner(project, runtimeDir);
    expect(owner.owner).toBe(true);
    const attached = await tooling.dispatch('session.attach', {
      protocolVersions: [1],
    });
    expect(attached.outcome).toBe('success');
    expect(attached.identities.sessionId).toBe(owner.sessionId);
    expect(attached.result.previousSessionId).toBe(
      standalone.identities.sessionId,
    );
    expect([leaseNames(out), leaseNames(altOut)]).toEqual([1, 0]);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
    expect((await tooling.subject()).kind).toBe('attached');
    expect(
      failureOf(
        await tooling.dispatch('check', {
          rev: standalone.identities.revision,
        }),
      ),
    ).toEqual(['stale-revision', 'session-changed']);
    expect(
      (await tooling.dispatch('check', { rev: attached.identities.revision }))
        .outcome,
    ).toBe('success');
  });

  test('a failed attach leaves the standalone owner in place', async () => {
    const { project, runtimeDir, out } = setup();
    const tooling = await startDriver(project, runtimeDir);
    const opened = await tooling.open(CONFIG);
    const subject = await tooling.subject();
    expect(
      failureOf(
        await tooling.dispatch('session.attach', { protocolVersions: [1] }),
      ),
    ).toEqual(['owner-required', 'owner-absent']);
    expect(await tooling.subject()).toEqual(subject);
    expect(leaseNames(out)).toBe(1);
    expect(
      (await tooling.dispatch('check', { rev: opened.identities.revision }))
        .outcome,
    ).toBe('success');
  });
});

describe('AG-02.1 session.open: configuration is loaded under task authority, and fails structurally (T3)', () => {
  const write = (project, name, text) =>
    fs.writeFileSync(path.join(project, name), text);
  const base = {
    definition: '../_shared/design.pms.config.mjs',
    roots: ['./src'],
    outDir: './generated',
  };

  test('every config-load failure is a bootstrap-stage envelope, opens no session and echoes no project text', async () => {
    const { project, runtimeDir, out } = setup();
    const outside = makeMarkerDir();
    write(project, 'throws.config.mjs', "throw new Error('SECRET-TEXT');\n");
    write(
      project,
      'type-error.config.mjs',
      "export default () => { throw new TypeError('SECRET-TEXT'); };\n",
    );
    write(
      project,
      'custom-error.config.mjs',
      "class SECRETError extends Error { constructor() { super('SECRET-TEXT'); this.name = 'SECRETError'; } }\nexport default async () => { throw new SECRETError(); };\n",
    );
    write(project, 'syntax.config.mjs', 'export default {;\n');
    write(project, 'number.config.mjs', 'export default 42;\n');
    write(project, 'null.config.mjs', 'export default null;\n');
    write(project, 'array.config.mjs', 'export default [];\n');
    write(
      project,
      'function-string.config.mjs',
      "export default () => 'SECRET-TEXT';\n",
    );
    write(
      project,
      'roots-string.config.mjs',
      `export default ${JSON.stringify({ ...base, roots: 'src' })};\n`,
    );
    write(
      project,
      'roots-outside.config.mjs',
      `export default ${JSON.stringify({ ...base, roots: ['../elsewhere'] })};\n`,
    );
    write(
      project,
      'long-id.config.mjs',
      `export default ${JSON.stringify({ ...base, projectId: 'p'.repeat(1025) })};\n`,
    );
    write(
      project,
      'no-definition.config.mjs',
      `export default ${JSON.stringify({ ...base, definition: './missing.design.mjs' })};\n`,
    );
    write(project, 'bad.design.mjs', "throw new RangeError('SECRET-TEXT');\n");
    write(
      project,
      'definition-throws.config.mjs',
      `export default ${JSON.stringify({ ...base, definition: './bad.design.mjs' })};\n`,
    );
    fs.mkdirSync(path.join(project, 'directory.config.mjs'));
    write(
      outside,
      'escaped.config.mjs',
      `export default ${JSON.stringify(base)};\n`,
    );
    fs.symlinkSync(
      path.join(outside, 'escaped.config.mjs'),
      path.join(project, 'link.config.mjs'),
    );

    const tooling = await startDriver(project, runtimeDir);
    const cases = [
      ['missing.config.mjs', 'invalid-input', 'config-not-found', 'config'],
      ['directory.config.mjs', 'invalid-input', 'config-not-found', 'config'],
      ['link.config.mjs', 'invalid-input', 'config-not-found', 'config'],
      [
        'no-definition.config.mjs',
        'invalid-input',
        'config-not-found',
        'definition',
      ],
      [
        'throws.config.mjs',
        'constraint-violation',
        'config-threw',
        'config',
        'Error',
      ],
      [
        'type-error.config.mjs',
        'constraint-violation',
        'config-threw',
        'config',
        'TypeError',
      ],
      [
        'custom-error.config.mjs',
        'constraint-violation',
        'config-threw',
        'config',
        'Error',
      ],
      [
        'syntax.config.mjs',
        'constraint-violation',
        'config-threw',
        'config',
        'SyntaxError',
      ],
      [
        'definition-throws.config.mjs',
        'constraint-violation',
        'config-threw',
        'definition',
        'RangeError',
      ],
      [
        'number.config.mjs',
        'constraint-violation',
        'config-not-object',
        'config',
      ],
      [
        'null.config.mjs',
        'constraint-violation',
        'config-not-object',
        'config',
      ],
      [
        'array.config.mjs',
        'constraint-violation',
        'config-not-object',
        'config',
      ],
      [
        'function-string.config.mjs',
        'constraint-violation',
        'config-not-object',
        'config',
      ],
      [
        'roots-string.config.mjs',
        'constraint-violation',
        'config-invalid',
        'config',
        'TypeError',
      ],
      [
        'roots-outside.config.mjs',
        'constraint-violation',
        'config-invalid',
        'config',
        'TypeError',
      ],
      [
        'long-id.config.mjs',
        'constraint-violation',
        'config-invalid',
        'config',
        'TypeError',
      ],
    ];
    for (const [config, outcome, reason, part, errorClass] of cases) {
      const answer = await tooling.open(config);
      expect([config, ...failureOf(answer)]).toEqual([config, outcome, reason]);
      expect([config, answer.failure.stage]).toEqual([config, 'bootstrap']);
      expect([config, answer.diagnostics[0].context]).toEqual([
        config,
        { reason, part, ...(errorClass == null ? {} : { errorClass }) },
      ]);
      expect([config, answer.diagnostics[0].code]).toEqual([
        config,
        outcome === 'invalid-input' ? 'PMS_INVALID_REQUEST' : 'PMS_CONFIG_LOAD',
      ]);
      expectDeclared(answer);
      expect(JSON.stringify(answer)).not.toMatch(/SECRET/);
      expect([config, await tooling.subject()]).toEqual([config, null]);
      expect([config, await tooling.stats()]).toEqual([
        config,
        { activePublisherLeases: 0 },
      ]);
      expect([config, leaseNames(out)]).toEqual([config, 0]);
    }
    // A path that leaves the project is not a project-relative path at all.
    for (const config of ['../x.config.mjs', '/etc/passwd', 'a/../b.mjs']) {
      expect(failureOf(await tooling.open(config))).toEqual([
        'invalid-input',
        'schema-format',
      ]);
    }
    expect(
      failureOf(
        await tooling.dispatch('session.open', { config: CONFIG, mode: 'x' }),
      ),
    ).toEqual(['invalid-input', 'schema-enum']);
  });

  test('a bootstrap failure of the session is returned structurally and changes no subject', async () => {
    const { project, runtimeDir, out } = setup();
    // An output directory below a regular file: the session cannot start.
    write(project, 'a-file', 'x');
    write(
      project,
      'no-start.config.mjs',
      `export default ${JSON.stringify({ ...base, outDir: './a-file/out' })};\n`,
    );
    const failedOut = path.join(real(project), 'a-file', 'out');
    const tooling = await startDriver(project, runtimeDir);
    const before = hashTree(project);
    const cold = await tooling.open('no-start.config.mjs');
    expect(failureOf(cold)).toEqual(['internal-error', 'unclassified']);
    expect(cold.failure.stage).toBe('bootstrap');
    expect(cold.identities.revision).toBeUndefined();
    expect(cold.references).toEqual([]);
    expectDeclared(cold);
    expect(await tooling.subject()).toBe(null);
    expect([leaseNames(out), leaseNames(failedOut)]).toEqual([0, 0]);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
    expect(hashTree(project)).toEqual(before);
    expect(failureOf(await tooling.dispatch('session.status', {}))).toEqual([
      'owner-required',
      'owner-absent',
    ]);

    // With a live subject: the failed open leaves it as it is.
    const opened = await tooling.open(CONFIG);
    const subject = await tooling.subject();
    const hot = await tooling.open('no-start.config.mjs');
    expect(failureOf(hot)).toEqual(['internal-error', 'unclassified']);
    expect(hot.identities.sessionId).not.toBe(opened.identities.sessionId);
    expect(await tooling.subject()).toEqual(subject);
    expect([leaseNames(out), leaseNames(failedOut)]).toEqual([1, 0]);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 1 });
    expect(
      (await tooling.dispatch('check', { rev: opened.identities.revision }))
        .outcome,
    ).toBe('success');
  });

  test('a definition the compiler refuses is not a failed open: the session exists and check states the findings', async () => {
    // As for a host session in that state (AG-01.1 §3.7): the owner is
    // explicit, `designSystem` is null, and nothing is published.
    const { project, runtimeDir, out } = setup();
    write(
      project,
      'no-system.config.mjs',
      `export default ${JSON.stringify({
        definitionObject: { tokens: {} },
        roots: ['./src'],
        outDir: './generated',
      })};\n`,
    );
    const tooling = await startDriver(project, runtimeDir);
    const opened = await tooling.open('no-system.config.mjs');
    expect(opened.outcome).toBe('success');
    expect(opened.result.identities.designSystem).toBe(null);
    expect(opened.identities.designSystem).toBeUndefined();
    expect(leaseNames(out)).toBe(1);
    const checked = await tooling.dispatch('check', {
      rev: opened.identities.revision,
    });
    expect(checked.outcome).toBe('constraint-violation');
    expect(checked.result.document.diagnostics[0].code).toBe(
      'PMS_INVALID_DEFINITION',
    );
  });

  test("the loader is pms-build's: a function is called, an inline definition is used, and the default outDir is the Project Service's", async () => {
    const { project, runtimeDir } = setup();
    const markers = makeMarkerDir();
    const called = path.join(markers, 'called');
    write(
      project,
      'function.config.mjs',
      [
        "import fs from 'node:fs';",
        "import definition from '../_shared/design.pms.config.mjs';",
        'export default async () => {',
        `  fs.appendFileSync(${JSON.stringify(called)}, 'x');`,
        "  return { definitionObject: definition, roots: ['./src'] };",
        '};',
        '',
      ].join('\n'),
    );
    const tooling = await startDriver(project, runtimeDir);
    const opened = await tooling.open('function.config.mjs');
    expect(opened.outcome).toBe('success');
    expect(fs.readFileSync(called, 'utf8')).toBe('x');
    expect(opened.identities.projectId).toBe(real(project));
    // `.pandamstyle`, the directory `discover` observes; not `pms-build`'s.
    expect(leaseNames(outDirOf(project, '.pandamstyle'))).toBe(1);
    expect(leaseNames(outDirOf(project, 'dist-pandamstyle'))).toBe(0);

    // `discover` stays the workspace's own, and names the standalone owner
    // as the one that can verify what the state file says.
    const publishedBy = {
      projectId: real(project),
      sessionId: '00000000-0000-4000-8000-000000000000',
      revisionId: 3,
    };
    write(
      project,
      '..pandamstyle.pms-state.json',
      JSON.stringify({
        generationId: 3,
        artifactRevisionIdentity: publishedBy,
      }),
    );
    const found = await tooling.dispatch(
      'discover',
      { include: ['artifacts', 'owners'] },
      { grants: ['consult'] },
    );
    expect(found.result.artifacts).toEqual({
      label: 'observed',
      reason: null,
      outDir: '.pandamstyle',
      directory: false,
      generationId: 3,
      publishedBy,
      freshness: {
        status: 'unverified',
        reason: 'owner-standalone',
        ownerSessionId: opened.identities.sessionId,
      },
    });
    // A standalone owner is not advertised: absence proves no writer absent.
    expect(found.result.owners).toMatchObject({
      runtimeDir: 'absent',
      total: 0,
      absenceProvesNoWriter: false,
    });
  });

  test.each([
    [
      'an ES module',
      'edit.config.mjs',
      (value) => `export default ${value};\n`,
    ],
    [
      'a CommonJS module',
      'edit.config.cjs',
      (value) => `module.exports = ${value};\n`,
    ],
  ])(
    'an edited config is the one the next open executes: %s',
    async (_label, name, render) => {
      const { project, runtimeDir } = setup();
      const config = (outDir) => render(JSON.stringify({ ...base, outDir }));
      const tooling = await startDriver(project, runtimeDir);
      write(project, name, config('./generated-a'));
      expect((await tooling.open(name)).outcome).toBe('success');
      expect(leaseNames(outDirOf(project, 'generated-a'))).toBe(1);
      // Same file, same process, new contents: a stale module would open
      // `generated-a` again and meet this workspace's own lease.
      write(project, name, config('./generated-b'));
      const reopened = await tooling.open(name);
      expect(reopened.outcome).toBe('success');
      expect([
        leaseNames(outDirOf(project, 'generated-a')),
        leaseNames(outDirOf(project, 'generated-b')),
      ]).toEqual([0, 1]);
    },
  );
});

describe('AG-02.1 structural invariants of standalone ownership (I9, A8)', () => {
  test('only session.open reaches the standalone module, through one dynamic import in workspace.js', () => {
    const entries = [
      'src/agent/workspace.js',
      'src/agent/bridge/client.js',
      'src/agent/registry.js',
      'src/agent/handlers/discover.js',
      'src/agent/handlers/session-open.js',
      'src/agent/handlers/session-attach.js',
    ];
    const graphs = importGraphs(entries);
    const sessionCode = (module) =>
      module === 'src/api/project.js' ||
      module === 'src/api/output-lease.js' ||
      module === 'src/agent/standalone.js' ||
      module.startsWith('src/project/');
    for (const entry of entries) {
      expect([entry, graphs[entry].static.filter(sessionCode)]).toEqual([
        entry,
        [],
      ]);
    }
    // The standalone module, which creates sessions (next test), has one
    // importer in these graphs: `workspace.js` itself, dynamically.
    expect(graphs['src/agent/workspace.js'].dynamic).toEqual([
      ['src/agent/workspace.js', 'src/agent/standalone.js'],
    ]);
    for (const entry of entries.slice(1))
      expect([entry, graphs[entry].dynamic]).toEqual([entry, []]);

    // That import sits in `open`, after the owner probe.
    const source = fs.readFileSync(
      path.join(COMPILER, 'src/agent/workspace.js'),
      'utf8',
    );
    expect(source.match(/import\(/g)).toHaveLength(1);
    const open = source.slice(
      source.indexOf('open: (input'),
      source.indexOf('const core = createDispatchCore'),
    );
    expect(open.indexOf('ownerPresent(')).toBeGreaterThan(0);
    expect(open.indexOf('import(')).toBeGreaterThan(
      open.indexOf('ownerPresent('),
    );
    expect(open.indexOf('import(')).toBeGreaterThan(open.indexOf('return {'));
  });

  test('the output lease is reused as it is: the standalone module names no socket, no lease file and no timer', () => {
    const source = fs.readFileSync(
      path.join(COMPILER, 'src/agent/standalone.js'),
      'utf8',
    );
    expect(source).not.toMatch(
      /node:net|acquireProcessOutputLease|setInterval|setTimeout|writeFile|mkdir|unlink/,
    );
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.filter((specifier) => specifier.startsWith('.'))).toEqual([
      '../api/project.js',
      '../protocol/envelope.js',
      './binding.js',
      './bridge/runtime-dir.js',
    ]);
  });

  test('an in-process workspace over a live host: session.open is refused before the standalone path', async () => {
    // In this process too (the Jest registry would replace the config
    // import): the probe alone answers, so no config is reached.
    const host = await openHost();
    const marker = writeMarkerConfig(host.project, makeMarkerDir());
    const { workspace } = openWorkspace(host);
    const capability = workspace.mintCapability({
      grants: ['consult', 'load-config'],
    });
    const refused = await workspace.dispatch(
      {
        protocolVersion: 1,
        operation: 'session.open',
        input: { config: marker.name, mode: 'standalone' },
      },
      { capability },
    );
    expect(failureOf(refused)).toEqual(['denied-access', 'owner-present']);
    expect(marker.executed()).toEqual([0, 0]);
    expect(compiler.projectServiceResourceStats().activePublisherLeases).toBe(
      1,
    );
    // Cancelled before start: nothing is probed or executed either.
    const controller = new AbortController();
    controller.abort();
    const cancelled = await workspace.dispatch(
      {
        protocolVersion: 1,
        operation: 'session.open',
        input: { config: marker.name, mode: 'standalone' },
      },
      { capability, signal: controller.signal },
    );
    expect(failureOf(cancelled)).toEqual(['cancelled', 'before-start']);
  });
});
