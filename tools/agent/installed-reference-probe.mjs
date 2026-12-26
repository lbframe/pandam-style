/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { createProjectSession } from '@pandamstyle/compiler';
import { startOwnerBridge } from '@pandamstyle/compiler/agent';
import {
  AGENT_PROTOCOL_VERSION,
  OPERATION_BINDINGS,
  PLANNED_OPERATIONS,
  createWorkspaceBinding,
} from '@pandamstyle/compiler/agent/client';
import {
  collectOperationReference,
  referenceBytes,
} from './operation-catalog.mjs';
import { withWorkflows } from './workflows.mjs';

const projectDir = resolve('project');

async function cli(operation, input, ownerArgs = ['--owner', 'none']) {
  const { stdout, stderr } = await promisify(execFile)(
    resolve('node_modules/.bin/pandamstyle-agent'),
    [
      operation,
      '--project',
      projectDir,
      '--view',
      'detail',
      '--input',
      JSON.stringify(input),
      ...ownerArgs,
    ],
    { timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
  );
  assert.equal(stderr, '', `CLI ${operation} stderr`);
  assert.match(
    stdout,
    /^[^\n]+\n$/,
    `CLI ${operation} must return one envelope`,
  );
  return JSON.parse(stdout);
}

async function compileExample(dispatch) {
  const { default: definition } = await import('./design.mjs');
  const session = createProjectSession({
    rootDir: projectDir,
    definition,
    roots: ['src'],
    outDir: 'generated',
  });
  try {
    await session.initialize();
    const owner = await startOwnerBridge({
      session,
      host: 'vite',
      grants: ['consult'],
    });
    assert.equal(owner.started, true, JSON.stringify(owner));
    try {
      const attached = await dispatch('session.attach', {
        protocolVersions: [AGENT_PROTOCOL_VERSION],
      });
      assert.equal(attached.outcome, 'success', JSON.stringify(attached));
      const revision = attached.identities.revision;

      const catalog = await dispatch('protocol.operations', {
        names: ['check'],
      });
      assert.equal(catalog.outcome, 'success');
      assert.deepEqual(catalog.result.granted, ['consult']);
      const [check] = catalog.result.page.records;
      assert.equal(check.name, 'check');
      assert.equal(check.requires.grant, 'consult');
      assert.equal(check.availability, 'available');

      const checked = await dispatch('check', { rev: revision });
      assert.equal(checked.outcome, 'success', JSON.stringify(checked));
      assert.deepEqual(checked.identities.revision, revision);
      assert.deepEqual(
        await cli('check', {}, ['--owner', 'attach', '--rev', 'session']),
        checked,
      );
      const published = await session.compile(revision);
      assert.deepEqual(published.revision, revision);
      // Agent responses withhold the registry digest; the publication has it.
      assert.match(published.designSystem.registryDigest, /^[0-9a-f]+$/);
      assert.deepEqual(checked.identities.designSystem, {
        ...published.designSystem,
        registryDigest: null,
      });
      const css = await readFile(resolve(projectDir, 'generated/styles.css'));
      assert(css.length > 0, 'The example must emit static CSS');
    } finally {
      await owner.close();
    }
  } finally {
    await session.close();
  }
}

async function checkInstalledReference() {
  const compilerManifest = new URL(
    import.meta.resolve('@pandamstyle/compiler/package.json'),
  );
  const agentManifest = new URL(
    import.meta.resolve('@pandamstyle/agent/package.json'),
  );
  const { version } = JSON.parse(await readFile(compilerManifest, 'utf8'));
  const readme = await readFile(new URL('README.md', agentManifest), 'utf8');
  assert.match(
    readme,
    /\]\(reference\/operations\.json\)/,
    'The installed README must link to the operation reference.',
  );
  const packaged = await readFile(
    new URL('reference/operations.json', agentManifest),
  );
  await mkdir(process.env.XDG_RUNTIME_DIR, { mode: 0o700, recursive: true });
  const binding = createWorkspaceBinding({ projectDir });
  const capability = binding.mintCapability({ grants: ['consult'] });

  function dispatch(operation, input, auth = capability) {
    return binding.dispatch(
      {
        operation,
        protocolVersion: AGENT_PROTOCOL_VERSION,
        view: 'detail',
        input,
      },
      { capability: auth },
    );
  }

  try {
    const reference = await collectOperationReference(async (input) => {
      const sdk = await dispatch('protocol.operations', input);
      const command = await cli('protocol.operations', input);
      assert.deepEqual(command, sdk, 'CLI and SDK operation catalog differ');
      assert.deepEqual(sdk.result?.granted, ['consult']);
      return sdk;
    }, version);
    assert.deepEqual(
      reference.operations.map(({ name }) => name),
      Object.keys(OPERATION_BINDINGS).filter(
        (name) => !PLANNED_OPERATIONS.includes(name),
      ),
    );
    assert(
      packaged.equals(referenceBytes(withWorkflows(reference))),
      'Installed operation reference differs from discovery schemas or metadata.',
    );

    const input = { include: ['versions'] };
    const discovered = await dispatch('discover', input);
    assert.equal(discovered.outcome, 'success', JSON.stringify(discovered));
    assert.deepEqual(await cli('discover', input), discovered);
    assert.deepEqual(
      discovered.result.versions.packages.find(
        ({ name }) => name === '@pandamstyle/compiler',
      ),
      {
        name: '@pandamstyle/compiler',
        status: 'observed',
        version,
        ancestor: 1,
      },
    );
    const denied = await dispatch('discover', input, null);
    assert.equal(denied.outcome, 'denied-access');
    assert.equal(denied.failure.reason, 'no-capability');
    assert.equal(denied.failure.capability, 'grant:consult');

    await compileExample(dispatch);
    process.stdout.write(
      `installed agent reference: PASS (${reference.operations.length} operations, compiler ${version}, protocol ${reference.protocolVersion}, consult example compiled)\n`,
    );
  } finally {
    await binding.dispose();
  }
}

checkInstalledReference().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
