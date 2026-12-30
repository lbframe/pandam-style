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
 * replaced (standalone, attached, detached, in both directions, with and
 * without `manage-session`, in overlapping requests and with a failing
 * close) and a failed open.
 */

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;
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
  REPLACE_GRANTS,
  startDriver,
  writeMarkerConfig,
} = require('./agent-standalone-support');
const { openExistingProject, openProject } = require('./session-helpers');

jest.setTimeout(240000);
afterEach(cleanup);

const COMPILER = path.resolve(__dirname, '../..');
const CONFIG = 'pandamstyle.config.js';
const failureOf = (envelope) => [envelope.outcome, envelope.failure?.reason];
const real = (dir) => fs.realpathSync(dir);
const outDirOf = (project, name = 'generated') =>
  path.join(real(project), name);
/** Dispatches a reference exactly as an envelope emitted it. */
const follow = (tooling, reference, grants) =>
  tooling.send('dispatch', {
    grants,
    request: { protocolVersion: 1, ...reference },
  });

/** A second config of the fixture, publishing to another output directory. */
function writeAltConfig(
  project,
  outDir = './generated-alt',
  name = 'alt.config.mjs',
) {
  fs.writeFileSync(
    path.join(project, name),
    `export default ${JSON.stringify({
      definition: '../_shared/design.pms.config.mjs',
      roots: ['./src'],
      outDir,
    })};\n`,
  );
  return name;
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
    // The workspace describes its own operations to its own capability, in
    // its present state: with a live standalone owner, `session.attach`
    // would replace it, and `consult` alone does not allow that.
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
      ['session.attach', 'denied'],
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

  test('a host binding is the owner already: it serves no session.open, discover or audit.plan', async () => {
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
      ['audit.plan', {}],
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

/** An installed host adapter whose reader returns `projects`, an expression. */
function installAdapter(project, host, projects) {
  const dir = path.join(project, 'node_modules/@pandamstyle', host);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: `@pandamstyle/${host}`,
      type: 'module',
      exports: { './project': './project.js' },
    }),
  );
  fs.writeFileSync(
    path.join(dir, 'project.js'),
    `import fs from 'node:fs';
fs.appendFileSync(new URL('./read', import.meta.url), 'x');
export const readProjects = async (projectDir) => ${projects};
`,
  );
  return () => fs.existsSync(path.join(dir, 'read'));
}
const HOST_PROJECT = `{
  rootDir: projectDir,
  definition: '../_shared/design.pms.config.mjs',
  roots: ['./src'],
  outDir: './generated',
}`;

describe('#444 session.open without a config: the host configuration', () => {
  const openHostProject = (tooling, options) =>
    tooling.dispatch('session.open', { mode: 'standalone' }, options);

  test('the one project of the installed adapters is opened, and nothing is written', async () => {
    const { project, runtimeDir, out } = setup();
    const read = installAdapter(project, 'vite', `[${HOST_PROJECT}]`);
    // Installed, without a configuration file in this directory: not loaded.
    const unused = installAdapter(project, 'next', `[${HOST_PROJECT}]`);
    fs.writeFileSync(path.join(project, 'vite.config.ts'), '');
    // A host that the project has for something else.
    fs.writeFileSync(path.join(project, 'rsbuild.config.mjs'), 'throw 1;');
    const tooling = await startDriver(project, runtimeDir);

    const denied = await openHostProject(tooling, { grants: ['consult'] });
    expect(failureOf(denied)).toEqual(['denied-access', 'missing-grant']);
    expect(read()).toBe(false);

    const opened = await openHostProject(tooling);
    expect(failureOf(opened)).toEqual(['success', undefined]);
    expect([read(), unused()]).toEqual([true, false]);
    expect(leaseNames(out)).toBe(1);
    expect(fs.existsSync(out)).toBe(false);
    // The same session as the config file of this project gives.
    await tooling.dispose();
    const explicit = await (await startDriver(project, runtimeDir)).open();
    expect(opened.identities.projectId).toBe(explicit.identities.projectId);
    expect(opened.identities.designSystem).toEqual(
      explicit.identities.designSystem,
    );
  });

  test('a running owner is refused before the host configuration is read', async () => {
    const host = await openHost();
    const read = installAdapter(host.project, 'vite', `[${HOST_PROJECT}]`);
    fs.writeFileSync(path.join(host.project, 'vite.config.js'), '');
    const tooling = await startDriver(host.project, host.runtimeDir);
    expect(failureOf(await openHostProject(tooling))).toEqual([
      'denied-access',
      'owner-present',
    ]);
    expect(read()).toBe(false);
  });

  test('an owner of a host root below the directory is named by a relative path, and stays the only owner', async () => {
    // A name that a shell would split.
    const { project } = openProject('valid');
    const parent = path.dirname(project);
    const web = path.join(parent, "it's web");
    fs.renameSync(project, web);
    const host = await openHost({ reuse: openExistingProject(web) });
    const outDir = outDirOf(web);
    installAdapter(
      parent,
      'vite',
      `[{ ...${HOST_PROJECT}, rootDir: projectDir + "/it's web" }]`,
    );
    fs.writeFileSync(path.join(parent, 'vite.config.js'), '');
    const tooling = await startDriver(parent, host.runtimeDir);

    // Attachment looks at the directory and above it, and says only that.
    const absent = await tooling.dispatch('session.attach', {
      protocolVersions: [1],
    });
    expect(failureOf(absent)).toEqual(['owner-required', 'owner-absent']);
    expect(absent.diagnostics[0].message).toMatch(
      /registered for the project directory or for one above it, .* Directories below it were not searched\./,
    );

    const refused = await openHostProject(tooling);
    expect(failureOf(refused)).toEqual(['denied-access', 'owner-present']);
    expectDeclared(refused);
    const [{ message, context }] = refused.diagnostics;
    expect(context).toEqual({ reason: 'owner-present', project: "it's web" });
    expect(message).toContain(
      "pandamstyle-agent <operation> --project='it'\\''s web' --rev session --input",
    );
    expect(JSON.stringify(refused)).not.toContain(parent);
    expect(leaseNames(outDir)).toBe(1);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });

    // Without a registered owner, the lease decides as before.
    await host.bridge.close();
    expect(failureOf(await openHostProject(tooling))).toEqual([
      'denied-access',
      'output-owned',
    ]);
  });

  test('no project, several and one that cannot be used are refused, with what to pass', async () => {
    const { project, runtimeDir, out } = setup();
    const tooling = await startDriver(project, runtimeDir);
    const absent = ['invalid-input', 'host-config-absent'];
    const unusable = ['constraint-violation', 'host-config-unusable'];
    const refused = async (expected, context) => {
      const answer = await openHostProject(tooling);
      expect(failureOf(answer)).toEqual(expected);
      expectDeclared(answer);
      const [{ message, context: observed }] = answer.diagnostics;
      expect(observed).toEqual({
        reason: expected[1],
        part: 'host',
        ...context,
      });
      expect(message).toContain(
        'pass --session-input \'{"config":"<module>","mode":"standalone"}\', where <module> is a file of the project that exports { definition, roots, outDir }',
      );
      expect(JSON.stringify(answer)).not.toContain('synthetic');
      expect(leaseNames(out)).toBe(0);
    };
    await refused(absent);
    fs.writeFileSync(path.join(project, 'vite.config.js'), '');
    await refused(absent);
    fs.writeFileSync(path.join(project, 'next.config.js'), '');
    installAdapter(project, 'vite', `[${HOST_PROJECT}]`);
    installAdapter(project, 'next', `[${HOST_PROJECT}]`);
    await refused(['invalid-input', 'host-config-ambiguous']);
    fs.rmSync(path.join(project, 'vite.config.js'));

    for (const [projects, context] of [
      [
        "(() => { throw new RangeError('synthetic'); })()",
        { errorClass: 'RangeError' },
      ],
      ["[{ rootDir: projectDir, roots: ['./src'] }]"],
      [`[{ ...${HOST_PROJECT}, roots: undefined }]`],
      [`[{ ...${HOST_PROJECT}, roots: [] }]`],
      [`[{ ...${HOST_PROJECT}, rootDir: projectDir + '/..' }]`],
    ]) {
      // One module of a process keeps its first text: a new driver reads it.
      installAdapter(project, 'next', projects);
      const fresh = await startDriver(project, runtimeDir);
      const answer = await openHostProject(fresh);
      expect([projects, ...failureOf(answer)]).toEqual([projects, ...unusable]);
      expect(answer.diagnostics[0].context).toEqual({
        reason: unusable[1],
        part: 'host',
        ...context,
      });
      expectDeclared(answer);
      expect(JSON.stringify(answer)).not.toContain('synthetic');
    }
  });

  test('a definition given as the session module is refused as what it is', async () => {
    const { project, runtimeDir, out } = setup();
    fs.copyFileSync(
      path.join(project, '../_shared/design.pms.config.mjs'),
      path.join(project, 'design.mjs'),
    );
    const tooling = await startDriver(project, runtimeDir);
    const answer = await tooling.open('design.mjs');
    expect(failureOf(answer)).toEqual([
      'invalid-input',
      'config-is-definition',
    ]);
    expect(answer.diagnostics[0].message).toMatch(
      /^The config file is a design-system definition, not a session module\. Leave --session-input out/,
    );
    expectDeclared(answer);
    expect(leaseNames(out)).toBe(0);
  });
});

describe('AG-02.1 session.open: an attachable owner is never doubled (A8)', () => {
  test('owner-present: nothing is executed, the reference attaches as emitted, and a stale descriptor never hides the live owner', async () => {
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

    const references = [];
    for (const view of ['compact', 'detail']) {
      const refused = await tooling.open(marker.name, { view });
      expect(failureOf(refused)).toEqual(['denied-access', 'owner-present']);
      expect(refused.failure.stage).toBe('execution');
      expectDeclared(refused);
      // The reference selects the owner that the probe reached.
      expect(refused.references).toEqual([
        {
          operation: 'session.attach',
          view,
          input: {
            protocolVersions: [1],
            projectId: host.session.projectId,
            outDir: 'generated',
          },
        },
      ]);
      references.push(refused.references[0]);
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

    // Two descriptors: an attach that selects nothing is ambiguous. Each
    // reference is dispatched as it was emitted, and attaches.
    const ambiguous = await tooling.dispatch('session.attach', {
      protocolVersions: [1],
    });
    expect(failureOf(ambiguous)).toEqual(['invalid-input', 'owner-ambiguous']);
    expect(await tooling.subject()).toBe(null);
    for (const reference of references) {
      const attached = await follow(tooling, reference, ['consult']);
      expect(attached.outcome).toBe('success');
      expect(attached.identities.sessionId).toBe(host.session.sessionId);
    }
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

  test('a workspace below the project root: the reference leaves out an outDir it cannot name, and attaches as emitted', async () => {
    const host = await openHost();
    const { project, runtimeDir } = host;
    // From `src`, the owner's output directory is `../generated`: not a
    // project-relative path, so `session.attach` could not take it.
    const tooling = await startDriver(path.join(project, 'src'), runtimeDir);
    const refused = await tooling.open('missing.config.mjs');
    expect(failureOf(refused)).toEqual(['denied-access', 'owner-present']);
    expect(refused.references).toEqual([
      {
        operation: 'session.attach',
        view: 'compact',
        input: { protocolVersions: [1], projectId: host.session.projectId },
      },
    ]);
    const attached = await follow(tooling, refused.references[0], ['consult']);
    expect(attached.outcome).toBe('success');
    expect(attached.identities.sessionId).toBe(host.session.sessionId);
  });

  test('the probe is the search of session.attach: an owner that attach cannot reach from this workspace is not owner-present, and the lease decides', async () => {
    const host = await openHost();
    const { project, runtimeDir } = host;
    const out = outDirOf(project);
    // The workspace is the directory above the owner's project: the owner
    // is advertised for a root that is no ancestor of the workspace.
    const tooling = await startDriver(path.dirname(real(project)), runtimeDir);
    expect(
      failureOf(
        await tooling.dispatch('session.attach', { protocolVersions: [1] }),
      ),
    ).toEqual(['owner-required', 'owner-absent']);
    const config = `${path.basename(real(project))}/${CONFIG}`;
    const refused = await tooling.open(config);
    // Not `owner-present`: its reference could not attach. The config was
    // loaded, and the lease refused the second writer.
    expect(failureOf(refused)).toEqual(['denied-access', 'output-owned']);
    expect(refused.references).toEqual([]);
    expectDeclared(refused);
    expect(await tooling.subject()).toBe(null);
    expect(leaseNames(out)).toBe(1);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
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
    const again = await tooling.open(CONFIG, { grants: REPLACE_GRANTS });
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
  test('without manage-session a live standalone owner is not replaced: session.open and session.attach are denied, and nothing changes', async () => {
    const { project, runtimeDir, out } = setup();
    const alt = writeAltConfig(project);
    const altOut = outDirOf(project, 'generated-alt');
    const marker = writeMarkerConfig(project, makeMarkerDir(), {
      outDir: './generated-marker',
    });
    const tooling = await startDriver(project, runtimeDir);
    const standalone = await tooling.open(alt);
    const subject = await tooling.subject();
    const denied = (envelope) => {
      expect([
        ...failureOf(envelope),
        envelope.failure.capability,
        envelope.failure.stage,
      ]).toEqual([
        'denied-access',
        'missing-grant',
        'grant:manage-session',
        'execution',
      ]);
      expectDeclared(envelope);
    };
    const unchanged = async () => {
      expect(await tooling.subject()).toEqual(subject);
      expect(leaseNames(altOut)).toBe(1);
      expect(await tooling.stats()).toEqual({ activePublisherLeases: 1 });
      const status = await tooling.dispatch('session.status', {});
      expect(status.identities.revision).toEqual(
        standalone.identities.revision,
      );
    };

    // session.open: denied before the config is looked for or executed.
    denied(await tooling.open(marker.name));
    denied(await tooling.open('missing.config.mjs'));
    expect(marker.executed()).toEqual([0, 0]);
    expect(leaseNames(outDirOf(project, 'generated-marker'))).toBe(0);
    await unchanged();

    // session.attach: denied before an owner is looked for, and with a
    // live owner to attach to.
    denied(await tooling.dispatch('session.attach', { protocolVersions: [1] }));
    const owner = await startChildOwner(project, runtimeDir);
    expect(owner.owner).toBe(true);
    for (const grants of [['consult'], ['consult', 'load-config', 'publish']])
      denied(
        await tooling.dispatch(
          'session.attach',
          { protocolVersions: [1] },
          { grants },
        ),
      );
    denied(await tooling.open(marker.name));
    expect(marker.executed()).toEqual([0, 0]);
    expect(leaseNames(out)).toBe(1);
    await unchanged();
  });

  test('protocol.operations and dispatch agree on authority: for every combination of grants, in every state of the workspace, an operation is available exactly when dispatch does not refuse it for a missing grant', async () => {
    const { project, runtimeDir } = setup();
    const alt = writeAltConfig(project);
    const tooling = await startDriver(project, runtimeDir);
    const GRANT_SETS = [
      ['consult'],
      ['load-config'],
      ['manage-session'],
      ['consult', 'load-config'],
      ['consult', 'manage-session'],
      ['load-config', 'manage-session'],
      ['consult', 'load-config', 'manage-session'],
    ];
    // The two operations that replace the subject, with their own grant and
    // an input that passes validation. Authorized, these requests change
    // nothing: the config does not exist, and an attach finds no owner or
    // the owner it already has.
    const TRANSITIONS = {
      'session.open': {
        grant: 'load-config',
        input: { config: 'missing.config.mjs', mode: 'standalone' },
      },
      'session.attach': { grant: 'consult', input: { protocolVersions: [1] } },
    };
    /** What a dispatch says about authority, in the words of availability. */
    const authorityOf = (envelope) => {
      const [outcome, reason] = failureOf(envelope);
      if (outcome === 'unsupported-capability' && reason === 'planned')
        return 'planned';
      if (outcome === 'unsupported-capability' && reason === 'binding')
        return 'unsupported';
      if (outcome === 'denied-access' && reason === 'missing-grant')
        return 'denied';
      return 'available';
    };
    /**
     * `replaces`: the subject is a live standalone owner, which a transition
     * would close (§3.10, "Replacing an owner"). The rule is stated here, not
     * read from the registry. `described`: the workspace answers
     * `protocol.operations` itself.
     */
    const compare = async (state, { replaces, described = true }) => {
      const subject = await tooling.subject();
      for (const grants of GRANT_SETS) {
        for (const entry of compiler.REGISTRY.entries) {
          const transition = TRANSITIONS[entry.name];
          if (!described && transition == null) continue;
          const label = [state, grants.join('+'), entry.name];
          const answer = await tooling.dispatch(
            entry.name,
            transition?.input ?? {},
            { grants },
          );
          const authority = authorityOf(answer);
          if (described) {
            const listed = await tooling.dispatch(
              'protocol.operations',
              { names: [entry.name] },
              { grants },
            );
            expect([
              ...label,
              listed.result.page.records[0].availability,
            ]).toEqual([...label, authority]);
          }
          if (transition == null) continue;
          const missing = [
            transition.grant,
            ...(replaces ? ['manage-session'] : []),
          ].filter((grant) => !grants.includes(grant));
          expect([
            ...label,
            authority,
            authority === 'denied' ? answer.failure.capability : null,
          ]).toEqual([
            ...label,
            missing.length > 0 ? 'denied' : 'available',
            missing.length > 0 ? `grant:${missing[0]}` : null,
          ]);
        }
      }
      // No request of the comparison replaced or closed the subject.
      expect([state, await tooling.subject()]).toEqual([state, subject]);
    };

    await compare('no subject', { replaces: false });

    const first = await tooling.open(alt);
    expect(first.outcome).toBe('success');
    await compare('live standalone owner', { replaces: true });

    // The standalone owner fails to close: the workspace is detached, and
    // nothing is left to close.
    await tooling.send('fault', { release: 'throw' });
    expect(
      failureOf(await tooling.open(CONFIG, { grants: REPLACE_GRANTS })),
    ).toEqual(['internal-error', 'owner-close-failed']);
    expect(await tooling.subject()).toEqual({
      kind: 'standalone',
      sessionId: first.identities.sessionId,
      closed: true,
    });
    await compare('standalone owner that failed to close', {
      replaces: false,
    });

    // An attached workspace forwards `protocol.operations`: its owner
    // describes the owner's own binding (§3.8). The two transitions stay the
    // workspace's own, and are checked against the rule.
    const owner = await startChildOwner(project, runtimeDir);
    expect(owner.owner).toBe(true);
    const attached = await tooling.dispatch(
      'session.attach',
      { protocolVersions: [1] },
      { grants: ['consult'] },
    );
    expect(attached.outcome).toBe('success');
    await compare('live attached owner', { replaces: false, described: false });

    owner.child.kill('SIGKILL');
    await owner.exited;
    for (let tries = 0; !(await tooling.subject()).closed; tries += 1) {
      if (tries === 400) throw new Error('the attached subject never closed');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    await compare('attached owner that is gone', { replaces: false });
  });

  test('standalone to standalone, with manage-session: the replaced session is closed, its lease released, its revisions session-changed', async () => {
    const { project, runtimeDir, out } = setup();
    const alt = writeAltConfig(project);
    const altOut = outDirOf(project, 'generated-alt');
    const tooling = await startDriver(project, runtimeDir);
    const first = await tooling.open(CONFIG);
    const second = await tooling.open(alt, { grants: REPLACE_GRANTS });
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
      tooling.open('slow.config.mjs', { grants: REPLACE_GRANTS }),
      tooling.open(alt, { grants: REPLACE_GRANTS }),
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

  test('standalone to attached, with manage-session: session.attach replaces the standalone owner and releases its lease; the repeated attach closes nothing', async () => {
    const { project, runtimeDir, out } = setup();
    const alt = writeAltConfig(project);
    const altOut = outDirOf(project, 'generated-alt');
    const tooling = await startDriver(project, runtimeDir);
    const standalone = await tooling.open(alt);
    expect(leaseNames(altOut)).toBe(1);
    // A host starts on the project's other output directory, and advertises.
    const owner = await startChildOwner(project, runtimeDir);
    expect(owner.owner).toBe(true);
    const attached = await tooling.dispatch(
      'session.attach',
      { protocolVersions: [1] },
      { grants: ['consult', 'manage-session'] },
    );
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

    // The repeated attach (the registry's retry evidence, rule 6): the same
    // owner, no session replaced, nothing closed. No standalone owner is
    // left to close, so `consult` alone is enough.
    for (const grants of [['consult', 'manage-session'], ['consult']]) {
      const again = await tooling.dispatch(
        'session.attach',
        { protocolVersions: [1] },
        { grants },
      );
      expect(again.outcome).toBe('success');
      expect(again.identities).toEqual(attached.identities);
      expect(again.result.previousSessionId).toBe(null);
      expect([leaseNames(out), leaseNames(altOut)]).toEqual([1, 0]);
      expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
      expect(
        failureOf(
          await tooling.dispatch('check', {
            rev: standalone.identities.revision,
          }),
        ),
      ).toEqual(['stale-revision', 'session-changed']);
    }
  });

  test('an attach and an open that overlap run in request order: each is answered as if it ran alone', async () => {
    const start = async () => {
      const { project, runtimeDir } = setup();
      const alt = writeAltConfig(project);
      const marker = writeMarkerConfig(project, makeMarkerDir(), {
        outDir: './generated-marker',
      });
      const tooling = await startDriver(project, runtimeDir);
      const standalone = await tooling.open(alt);
      const owner = await startChildOwner(project, runtimeDir);
      const attach = () =>
        tooling.dispatch(
          'session.attach',
          { protocolVersions: [1] },
          { grants: ['consult', 'manage-session'] },
        );
      // Without manage-session: its answer says what the subject was.
      const open = () => tooling.open(marker.name);
      const settled = async () => {
        expect(marker.executed()).toEqual([0, 0]);
        expect(await tooling.subject()).toEqual({
          kind: 'attached',
          sessionId: owner.sessionId,
          closed: false,
        });
        expect(leaseNames(outDirOf(project, 'generated-alt'))).toBe(0);
        expect(
          failureOf(
            await tooling.dispatch('check', {
              rev: standalone.identities.revision,
            }),
          ),
        ).toEqual(['stale-revision', 'session-changed']);
      };
      return { attach, open, settled, standalone };
    };

    // Attach, then open: the open meets the attached owner.
    const one = await start();
    const [attached, afterAttach] = await Promise.all([
      one.attach(),
      one.open(),
    ]);
    expect(attached.result.previousSessionId).toBe(
      one.standalone.identities.sessionId,
    );
    expect(failureOf(afterAttach)).toEqual(['denied-access', 'owner-present']);
    await one.settled();

    // Open, then attach: the open meets the standalone owner it may not
    // replace, and the attach then replaces it.
    const two = await start();
    const [beforeAttach, later] = await Promise.all([two.open(), two.attach()]);
    expect([
      ...failureOf(beforeAttach),
      beforeAttach.failure.capability,
    ]).toEqual(['denied-access', 'missing-grant', 'grant:manage-session']);
    expect(later.result.previousSessionId).toBe(
      two.standalone.identities.sessionId,
    );
    await two.settled();
  });

  test('while the replaced owner closes the workspace is detached: no request meets the new owner before the old session is retired', async () => {
    const { project, runtimeDir, out } = setup();
    const alt = writeAltConfig(project);
    const altOut = outDirOf(project, 'generated-alt');
    const tooling = await startDriver(project, runtimeDir);
    const first = await tooling.open(CONFIG);
    const rev = first.identities.revision;
    // The release of the replaced owner's lease waits until `resume`.
    await tooling.send('fault', { release: 'hold' });
    const opening = tooling.open(alt, { grants: REPLACE_GRANTS });
    await tooling.send('held');
    expect(await tooling.subject()).toEqual({
      kind: 'standalone',
      sessionId: first.identities.sessionId,
      closed: true,
    });
    for (const [operation, input] of [
      ['check', { rev }],
      ['session.status', {}],
    ]) {
      const answer = await tooling.dispatch(operation, input);
      expect([operation, ...failureOf(answer)]).toEqual([
        operation,
        'owner-required',
        'owner-closed',
      ]);
      expectDeclared(answer);
    }
    // The new owner exists and holds its lease, and is not served yet.
    expect([leaseNames(out), leaseNames(altOut)]).toEqual([1, 1]);

    await tooling.send('resume');
    const second = await opening;
    expect(second.outcome).toBe('success');
    expect(await tooling.subject()).toEqual({
      kind: 'standalone',
      sessionId: second.identities.sessionId,
      closed: false,
    });
    expect([leaseNames(out), leaseNames(altOut)]).toEqual([0, 1]);
    expect(failureOf(await tooling.dispatch('check', { rev }))).toEqual([
      'stale-revision',
      'session-changed',
    ]);
  });

  test('dispose while the replaced owner closes: the owner about to be installed is closed too, and no lease is left', async () => {
    const { project, runtimeDir, out } = setup();
    const alt = writeAltConfig(project);
    const altOut = outDirOf(project, 'generated-alt');
    const tooling = await startDriver(project, runtimeDir);
    await tooling.open(CONFIG);
    await tooling.send('fault', { release: 'hold' });
    const opening = tooling.open(alt, { grants: REPLACE_GRANTS });
    await tooling.send('held');
    const disposing = tooling.dispose();
    await tooling.send('resume');
    const answer = await opening;
    expect(failureOf(answer)).toEqual(['owner-required', 'owner-closed']);
    expectDeclared(answer);
    await disposing;
    expect([leaseNames(out), leaseNames(altOut)]).toEqual([0, 0]);
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 0 });
  });

  test.each([['session.open'], ['session.attach']])(
    'the replaced owner fails to close: %s installs nothing, the workspace is detached, and the next owner retires the failed session',
    async (operation) => {
      const { project, runtimeDir, out } = setup();
      const alt = writeAltConfig(project);
      const altOut = outDirOf(project, 'generated-alt');
      const beta = writeAltConfig(
        project,
        './generated-beta',
        'beta.config.mjs',
      );
      const betaOut = outDirOf(project, 'generated-beta');
      const tooling = await startDriver(project, runtimeDir);
      const first = await tooling.open(alt);
      const rev = first.identities.revision;
      const owner =
        operation === 'session.attach'
          ? await startChildOwner(project, runtimeDir)
          : null;
      const replace = (grants) =>
        operation === 'session.attach'
          ? tooling.dispatch(
              'session.attach',
              { protocolVersions: [1] },
              { grants },
            )
          : tooling.open(beta, { grants });

      await tooling.send('fault', { release: 'throw' });
      const failed = await replace(REPLACE_GRANTS);
      expect([...failureOf(failed), failed.failure.stage]).toEqual([
        'internal-error',
        'owner-close-failed',
        'execution',
      ]);
      expectDeclared(failed);
      // Nothing is installed: the candidate is closed (a standalone one
      // released its lease), and the workspace has no live subject.
      expect(leaseNames(betaOut)).toBe(0);
      expect(await tooling.subject()).toEqual({
        kind: 'standalone',
        sessionId: first.identities.sessionId,
        closed: true,
      });
      expect(failureOf(await tooling.dispatch('check', { rev }))).toEqual([
        'owner-required',
        'owner-closed',
      ]);

      // Detached to owner: nothing is left to close, so no manage-session;
      // the failed session is retired like any replaced one.
      const next = await replace(
        operation === 'session.attach'
          ? ['consult']
          : ['consult', 'load-config'],
      );
      expect(next.outcome).toBe('success');
      if (owner == null) expect(leaseNames(betaOut)).toBe(1);
      else {
        expect(next.identities.sessionId).toBe(owner.sessionId);
        expect(next.result.previousSessionId).toBe(first.identities.sessionId);
        expect(leaseNames(out)).toBe(1);
      }
      expect((await tooling.subject()).closed).toBe(false);
      expect(failureOf(await tooling.dispatch('check', { rev }))).toEqual([
        'stale-revision',
        'session-changed',
      ]);
      // What the injected failure left behind dies with the process.
      await tooling.kill();
      expect(leaseNames(altOut)).toBe(0);
    },
  );

  test('a retired revision is classified after the ordered checks: protocol, operation, capability and input schema come first', async () => {
    const { project, runtimeDir } = setup();
    const alt = writeAltConfig(project);
    const tooling = await startDriver(project, runtimeDir);
    const first = await tooling.open(CONFIG);
    const second = await tooling.open(alt, { grants: REPLACE_GRANTS });
    expect(second.outcome).toBe('success');
    const rev = first.identities.revision;
    const check = (input, extra) => tooling.dispatch('check', input, extra);
    const cases = [
      [
        'protocol version',
        await check({ rev }, { protocolVersion: 2 }),
        ['unsupported-capability', 'protocol-version'],
      ],
      [
        'unknown operation',
        await tooling.dispatch('check.everything', { rev }),
        ['invalid-input', 'unknown-operation'],
      ],
      [
        'no capability',
        await check({ rev }, { grants: null }),
        ['denied-access', 'no-capability'],
      ],
      [
        'missing grant',
        await check({ rev }, { grants: ['load-config'] }),
        ['denied-access', 'missing-grant'],
      ],
      [
        'unknown input field',
        await check({ rev, extra: true }),
        ['invalid-input', 'schema-additional-properties'],
      ],
      [
        'malformed revision',
        await check({ rev: { ...rev, revisionId: 'one' } }),
        ['invalid-input', 'schema-type'],
      ],
      [
        'incomplete revision',
        await check({ rev: { sessionId: rev.sessionId } }),
        ['invalid-input', 'schema-required'],
      ],
      // Past every ordered check, the retired session is the cause.
      [
        'well-formed',
        await check({ rev }),
        ['stale-revision', 'session-changed'],
      ],
      // A session this workspace never had stays the request's own fault.
      [
        'unknown session',
        await check({
          rev: { ...rev, sessionId: '00000000-0000-4000-8000-000000000000' },
        }),
        ['invalid-input', 'foreign-identity'],
      ],
    ];
    for (const [label, answer, expected] of cases) {
      expect([label, ...failureOf(answer)]).toEqual([label, ...expected]);
      // An unknown operation has no entry to declare it.
      if (label !== 'unknown operation') expectDeclared(answer, 'check');
    }
  });

  test('a failed attach leaves the standalone owner in place', async () => {
    const { project, runtimeDir, out } = setup();
    const tooling = await startDriver(project, runtimeDir);
    const opened = await tooling.open(CONFIG);
    const subject = await tooling.subject();
    expect(
      failureOf(
        await tooling.dispatch(
          'session.attach',
          { protocolVersions: [1] },
          { grants: REPLACE_GRANTS },
        ),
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
    // Objects that are not plain (§3.10 step 2), each carrying the fields of
    // a valid configuration: the shape is refused, whatever it holds.
    const fields = JSON.stringify(base);
    const instance = `new (class Config { constructor() { Object.assign(this, ${fields}); } })()`;
    const notPlain = {
      'class-instance.config.mjs': `export default ${instance};\n`,
      'class-instance.config.cjs': `module.exports = ${instance};\n`,
      'map.config.mjs': `export default new Map(Object.entries(${fields}));\n`,
      'date.config.mjs': `export default Object.assign(new Date(0), ${fields});\n`,
      'error.config.mjs': `export default Object.assign(new Error('SECRET-TEXT'), ${fields});\n`,
      'inherited.config.mjs': `export default Object.create(${fields});\n`,
      'proxy.config.mjs':
        "export default new Proxy({}, { getPrototypeOf() { throw new Error('SECRET-TEXT'); } });\n",
      // A module namespace is exotic, as a default export too.
      'namespace.config.mjs':
        "import * as config from './named.config.mjs';\nexport default config;\n",
      'function-instance.config.mjs': `export default () => ${instance};\n`,
      'function-map.config.mjs': 'export default async () => new Map();\n',
      'function-array.config.mjs': `export default () => [${fields}];\n`,
      'function-null.config.mjs': 'export default async () => null;\n',
      // Called once: a function it returns is not called again.
      'function-function.config.mjs': `export default () => () => (${fields});\n`,
      // An array is an array whatever its prototype is, or says it is:
      // exported or returned by a function, in both module systems.
      ...Object.fromEntries(
        Object.entries({
          array: '[]',
          'array-null-prototype': 'Object.setPrototypeOf([], null)',
          'array-object-prototype':
            'Object.setPrototypeOf([], Object.prototype)',
          'array-proxy': 'new Proxy([], { getPrototypeOf: () => null })',
        }).flatMap(([label, array]) => {
          const value = `Object.assign(${array}, ${fields})`;
          return [
            [`${label}-fields.config.mjs`, `export default ${value};\n`],
            [`${label}-fields.config.cjs`, `module.exports = ${value};\n`],
            [
              `function-${label}-fields.config.mjs`,
              `export default () => ${value};\n`,
            ],
            [
              `async-function-${label}-fields.config.cjs`,
              `module.exports = async () => ${value};\n`,
            ],
          ];
        }),
      ),
    };
    write(
      project,
      'named.config.mjs',
      `export const definition = ${JSON.stringify(base.definition)};\nexport const roots = ['./src'];\nexport const outDir = './generated';\n`,
    );
    for (const [name, text] of Object.entries(notPlain))
      write(project, name, text);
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
      'module-outside.config.mjs',
      `export default ${JSON.stringify({ ...base, designSystemFile: '../elsewhere/design.js' })};\n`,
    );
    write(
      project,
      'long-id.config.mjs',
      `export default ${JSON.stringify({ ...base, projectId: 'p'.repeat(1025) })};\n`,
    );
    for (const [name, option] of [
      ['removed-option', 'debug'],
      ['unknown-option', 'SECRET-TEXT'],
    ])
      write(
        project,
        `${name}.config.mjs`,
        `export default ${JSON.stringify({ ...base, engineOptions: { [option]: true } })};\n`,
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
      ...Object.keys(notPlain).map((name) => [
        name,
        'constraint-violation',
        'config-not-object',
        'config',
      ]),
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
        'Error',
        {
          code: 'PMS_INVALID_CONFIG',
          rule: 'sdk.configuration',
          reason: 'path-out-of-bounds',
          field: 'roots',
        },
      ],
      [
        'module-outside.config.mjs',
        'constraint-violation',
        'config-invalid',
        'config',
        'Error',
        {
          code: 'PMS_INVALID_CONFIG',
          rule: 'sdk.configuration',
          reason: 'path-out-of-bounds',
          field: 'designSystemFile',
        },
      ],
      [
        'long-id.config.mjs',
        'constraint-violation',
        'config-invalid',
        'config',
        'TypeError',
      ],
      [
        'removed-option.config.mjs',
        'constraint-violation',
        'config-invalid',
        'config',
        'Error',
        {
          code: 'PMS_UNSUPPORTED_FEATURE',
          rule: 'project.engine-options',
          reason: 'removed',
          field: 'engineOptions',
        },
        { option: 'debug' },
      ],
      // A name that the compiler does not know is project text.
      [
        'unknown-option.config.mjs',
        'constraint-violation',
        'config-invalid',
        'config',
        'Error',
        {
          code: 'PMS_UNSUPPORTED_FEATURE',
          rule: 'project.engine-options',
          reason: 'unknown',
          field: 'engineOptions',
        },
      ],
    ];
    for (const [
      config,
      outcome,
      reason,
      part,
      errorClass,
      cause,
      extra = {},
    ] of cases) {
      const answer = await tooling.open(config);
      expect([config, ...failureOf(answer)]).toEqual([config, outcome, reason]);
      expect([config, answer.failure.stage]).toEqual([config, 'bootstrap']);
      expect([config, answer.diagnostics[0].context]).toEqual([
        config,
        {
          reason,
          part,
          ...extra,
          ...(errorClass == null ? {} : { errorClass }),
          ...(cause == null ? {} : { cause }),
        },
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
    const refused = ['constraint-violation', 'validation-errors'];
    expect(failureOf(cold)).toEqual(refused);
    expect(
      cold.diagnostics.map(({ code, context }) => [code, context]),
    ).toEqual([
      [
        'PMS_INVALID_OUTPUT',
        { reason: 'filesystem', filesystemCode: 'ENOTDIR' },
      ],
    ]);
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
    const hot = await tooling.open('no-start.config.mjs', {
      grants: REPLACE_GRANTS,
    });
    expect(failureOf(hot)).toEqual(refused);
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

  test("the loader: a function is called, an inline definition is used, and the default outDir is the Project Service's", async () => {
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
    // `.pandamstyle`, the directory `discover` observes, and no other.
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

  test('the export forms of a config: a default export, a CommonJS module.exports or exports, named exports alone and a null-prototype object', async () => {
    const { project, runtimeDir } = setup();
    const fields = (outDir) => ({ ...base, outDir });
    const forms = {
      'default.config.mjs': `export default ${JSON.stringify(fields('./out-default'))};\n`,
      'module-exports.config.cjs': `module.exports = ${JSON.stringify(fields('./out-module-exports'))};\n`,
      'exports.config.cjs': Object.entries(fields('./out-exports'))
        .map(([key, value]) => `exports.${key} = ${JSON.stringify(value)};\n`)
        .join(''),
      // Named exports alone: the exports are the fields.
      'named.config.mjs': Object.entries(fields('./out-named'))
        .map(
          ([key, value]) => `export const ${key} = ${JSON.stringify(value)};\n`,
        )
        .join(''),
      'null-prototype.config.mjs': `export default Object.assign(Object.create(null), ${JSON.stringify(fields('./out-null-prototype'))});\n`,
      'function.config.mjs': `export default async () => (${JSON.stringify(fields('./out-function'))});\n`,
    };
    const tooling = await startDriver(project, runtimeDir);
    for (const [name, text] of Object.entries(forms)) {
      write(project, name, text);
      const opened = await tooling.open(name, { grants: REPLACE_GRANTS });
      expect([name, opened.outcome]).toEqual([name, 'success']);
      const outDir = `out-${name.slice(0, name.indexOf('.'))}`;
      expect([name, leaseNames(outDirOf(project, outDir))]).toEqual([name, 1]);
    }
    expect(await tooling.stats()).toEqual({ activePublisherLeases: 1 });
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
      const reopened = await tooling.open(name, { grants: REPLACE_GRANTS });
      expect(reopened.outcome).toBe('success');
      expect([
        leaseNames(outDirOf(project, 'generated-a')),
        leaseNames(outDirOf(project, 'generated-b')),
      ]).toEqual([0, 1]);
    },
  );
});

describe('AG-02.1 structural invariants of standalone ownership (I9, A8)', () => {
  /** A compiler module, parsed: comments and strings are not code. */
  const parseSource = (file) =>
    parse(fs.readFileSync(path.join(COMPILER, file), 'utf8'), {
      sourceType: 'module',
    });

  /**
   * Runs the source of `workspace.js` in a Node process of its own, with two
   * recorders installed by a module hook. `./bridge/client.js` is the real
   * module, except that `attachableOwner` records `probe` and returns
   * `scenario.owner`. `./standalone.js` records `import` when it is
   * evaluated and `load` or `open` when its functions are called, and opens
   * nothing. Returns the events of creating the binding and, for each
   * dispatched step, its outcome, its reason and its events. `loaded` lists,
   * for the creation and then for each step, every `src/` module that the
   * process loaded meanwhile, a recorder's own module included: an `import`
   * as the hook saw it, and a `require` (`createRequire`, `Module._load`) as
   * the CommonJS loader did. `control` is what the same recorders report for
   * a synchronous load of the lease module, made last.
   */
  function runWorkspaceSource(scenario) {
    const script = `
import Module, { createRequire, register } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
const [compiler, scenarioText] = process.argv.slice(1);
const scenario = JSON.parse(scenarioText);
const url = (file) => pathToFileURL(path.join(compiler, file)).href;
const events = [];
globalThis.pmsRecorder = { events, owner: scenario.owner };
const client = url('src/agent/bridge/client.js');
const stubs = {
  [client]: [
    'export * from ' + JSON.stringify(client + '?real') + ';',
    'const { events, owner } = globalThis.pmsRecorder;',
    'export const attachableOwner = async () => { events.push("probe"); return owner; };',
  ].join('\\n'),
  [url('src/agent/standalone.js')]: [
    'const { events } = globalThis.pmsRecorder;',
    'events.push("import");',
    'export const loadStandaloneConfig = async () => { events.push("load"); throw new Error("recorded"); };',
    'export const openStandalone = async () => { events.push("open"); throw new Error("recorded"); };',
  ].join('\\n'),
};
const hooks = [
  'let stubs;',
  'let port;',
  'export function initialize(data) { ({ stubs, port } = data); }',
  'export function load(url, context, next) {',
  '  port.postMessage(url);',
  '  return Object.hasOwn(stubs, url)',
  '    ? { format: "module", shortCircuit: true, source: stubs[url] }',
  '    : next(url, context);',
  '}',
].join('\\n');
// Every module the process imports goes through the hook, which reports its
// URL before the module is evaluated.
const { port1, port2 } = new MessageChannel();
port1.unref();
register('data:text/javascript,' + encodeURIComponent(hooks), {
  data: { stubs, port: port2 },
  transferList: [port2],
});
// The hook sees no synchronous load. A \`require\`, from \`createRequire\` or
// \`Module._load\` too, loads a file that \`require.cache\` does not hold
// through \`Module.prototype.load\`, an ES module included: the file is
// reported there, before it is read.
const required = [];
const loadFile = Module.prototype.load;
Module.prototype.load = function (filename) {
  required.push(pathToFileURL(filename).href);
  return Reflect.apply(loadFile, this, [filename]);
};
const src = url('src/');
const loadedSince = () => {
  const urls = required.splice(0);
  for (let next = receiveMessageOnPort(port1); next != null; next = receiveMessageOnPort(port1))
    urls.push(next.message);
  return urls
    .filter((loaded) => loaded.startsWith(src))
    .map((loaded) => path.relative(compiler, fileURLToPath(loaded.split('?')[0])));
};
const { createWorkspaceBinding } = await import(url('src/agent/workspace.js'));
const workspace = createWorkspaceBinding({
  projectDir: scenario.projectDir,
  runtimeDir: scenario.runtimeDir,
});
const created = [...events];
const loaded = [loadedSince()];
const steps = [];
for (const { operation, input, grants } of scenario.steps) {
  const before = events.length;
  const envelope = await workspace.dispatch(
    { protocolVersion: 1, operation, input },
    { capability: workspace.mintCapability({ grants }) },
  );
  steps.push({
    outcome: envelope.outcome,
    reason: envelope.failure?.reason ?? null,
    events: events.slice(before),
  });
  loaded.push(loadedSince());
}
await workspace.dispose();
// Control of the CommonJS recorder, last: the lease module is loaded
// synchronously, as \`createRequire\` would load it from \`workspace.js\`.
createRequire(url('src/agent/workspace.js'))('../api/output-lease.js');
const control = loadedSince();
process.stdout.write(JSON.stringify({ created, steps, loaded, control }));`;
    return JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          script,
          COMPILER,
          JSON.stringify(scenario),
        ],
        { cwd: COMPILER, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    );
  }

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

    // That import is the module's only one (parsed: a comment or a string
    // that spells `import()` is none), and it loads the standalone module.
    // When it runs is the next test's: control flow is observed, not read.
    const dynamic = [];
    traverse(parseSource('src/agent/workspace.js'), {
      Import(found) {
        dynamic.push(found.parentPath.node.arguments);
      },
    });
    expect(
      dynamic.map((specifiers) =>
        specifiers.map((specifier) => specifier.value),
      ),
    ).toEqual([['./standalone.js']]);
  });

  test('a successful probe answers before the standalone module is imported: workspace.js is run with a recording probe and a recording standalone module', () => {
    // The source of `workspace.js` is executed as it is, in a process of its
    // own. Two of its dependencies record what happens: the probe
    // (`attachableOwner`) returns what the scenario says, and the standalone
    // module notes its own evaluation, which is the import. Nothing here
    // depends on how the guard between the two is written.
    const OPEN = {
      operation: 'session.open',
      input: { config: CONFIG, mode: 'standalone' },
      grants: ['consult', 'load-config'],
    };
    const others = [
      { ...OPEN, grants: ['consult'] },
      {
        operation: 'session.attach',
        input: { protocolVersions: [1] },
        grants: ['consult', 'manage-session'],
      },
      {
        operation: 'discover',
        input: { include: ['owners'] },
        grants: ['consult'],
      },
      { operation: 'protocol.operations', input: {}, grants: ['consult'] },
      { operation: 'session.status', input: {}, grants: ['consult'] },
    ];
    const run = (owner) =>
      runWorkspaceSource({
        projectDir: real(makeMarkerDir()),
        runtimeDir: makeRuntimeDir(),
        owner,
        steps: [OPEN, ...others, OPEN],
      });

    // An owner answers the probe: `owner-present`, and the standalone module
    // is never evaluated, by this request or by any other.
    const present = run({ projectId: 'an-owner' });
    expect(present.created).toEqual([]);
    for (const index of [0, present.steps.length - 1])
      expect(present.steps[index]).toEqual({
        outcome: 'denied-access',
        reason: 'owner-present',
        events: ['probe'],
      });
    expect(present.steps.flatMap((step) => step.events)).not.toContain(
      'import',
    );

    // Control: with no owner the same request goes on to the import, after
    // the probe, and the recorder sees it. No other request reaches it, and
    // neither does creating the binding.
    const absent = run(null);
    expect(absent.created).toEqual([]);
    expect(absent.steps[0].events).toEqual(['probe', 'import', 'load']);
    expect(
      absent.steps.slice(1, -1).flatMap((step) => step.events),
    ).not.toContain('import');
    // Evaluated once per process; the loader is reached again.
    expect(absent.steps[absent.steps.length - 1].events).toEqual([
      'probe',
      'load',
    ]);
    expect(
      absent.steps.slice(1, -1).map((step) => [step.outcome, step.reason]),
    ).toEqual([
      ['denied-access', 'missing-grant'],
      ['owner-required', 'owner-absent'],
      ['success', null],
      ['success', null],
      ['owner-required', 'owner-absent'],
    ]);
  });

  test('a successful session.attach loads nothing: under the recorder, in a fresh process and before any session.open, attaching to a live owner imports neither the standalone module nor any session code', async () => {
    const { project, runtimeDir } = setup();
    const owner = await startChildOwner(project, runtimeDir);
    expect(owner.owner).toBe(true);
    const sessionCode = (module) =>
      module === 'src/api/project.js' ||
      module === 'src/api/output-lease.js' ||
      module === 'src/agent/standalone.js' ||
      module.startsWith('src/project/');
    const { created, steps, loaded, control } = runWorkspaceSource({
      projectDir: project,
      runtimeDir,
      // The probe finds no owner, so the last step can reach the import.
      owner: null,
      steps: [
        {
          operation: 'session.attach',
          input: { protocolVersions: [1] },
          grants: ['consult'],
        },
        // Served by the owner: the attach did succeed.
        { operation: 'session.status', input: {}, grants: ['consult'] },
        {
          operation: 'session.attach',
          input: { protocolVersions: [1] },
          grants: ['consult'],
        },
        // Control, last: the recorder sees a load in this very process.
        {
          operation: 'session.open',
          input: { config: CONFIG, mode: 'standalone' },
          grants: ['consult', 'load-config'],
        },
      ],
    });
    // Loading `workspace.js` and creating the binding reach no session code.
    expect(created).toEqual([]);
    expect(loaded[0]).toContain('src/agent/workspace.js');
    expect(loaded[0].filter(sessionCode)).toEqual([]);
    // The attach succeeds, twice, and the owner answers in between. No
    // module at all is loaded meanwhile, by `import` or by `require`: not
    // the standalone module, not the session, not the lease, nothing else.
    expect(steps.slice(0, 3)).toEqual([
      { outcome: 'success', reason: null, events: [] },
      { outcome: 'success', reason: null, events: [] },
      { outcome: 'success', reason: null, events: [] },
    ]);
    expect(loaded.slice(1, 4)).toEqual([[], [], []]);
    // Control: `session.open` then loads the standalone module, here its
    // recorder, and both channels report it.
    expect(steps[3].events).toEqual(['probe', 'import', 'load']);
    expect(loaded[4]).toEqual(['src/agent/standalone.js']);
    // Control of the synchronous loads, which the module hook does not see:
    // a `require` of the lease module, in this very process, is reported.
    expect(control).toEqual(['src/api/output-lease.js']);
  });

  test('the output lease is reused as it is: the standalone module names no socket, no lease file and no timer', () => {
    // Parsed, so only code counts: what the module imports, and every name
    // it uses.
    const sources = [];
    const names = new Set();
    const dynamic = [];
    traverse(parseSource('src/agent/standalone.js'), {
      ImportDeclaration(found) {
        sources.push(found.node.source.value);
      },
      'ExportNamedDeclaration|ExportAllDeclaration'(found) {
        if (found.node.source != null) sources.push(found.node.source.value);
      },
      Import(found) {
        dynamic.push(found.parentPath.node.arguments[0].type);
      },
      Identifier(found) {
        names.add(found.node.name);
      },
    });
    expect(sources).toEqual([
      'node:fs',
      'node:module',
      'node:path',
      'node:url',
      'node:util',
      '../api/project.js',
      '../protocol/envelope.js',
      '../protocol/diagnostics.js',
      // Loads a definition that names packages once more, and keeps nothing.
      '../project/resources/definition.js',
      './binding.js',
      './bridge/runtime-dir.js',
      // The names of the hosts and of their configuration files.
      './handlers/discover.js',
      './schemas.js',
    ]);
    // Its one `import()` loads a project file by URL, never a module by name.
    expect(dynamic).toEqual(['MemberExpression']);
    for (const name of [
      'acquireProcessOutputLease',
      'net',
      'require',
      'setInterval',
      'setTimeout',
      'writeFile',
      'writeFileSync',
      'appendFileSync',
      'mkdir',
      'mkdirSync',
      'unlink',
      'unlinkSync',
      'rmSync',
    ])
      expect([name, names.has(name)]).toEqual([name, false]);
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
