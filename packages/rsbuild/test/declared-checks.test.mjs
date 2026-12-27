/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  CHECK_GRANTS,
  checkTool,
  closeDuringCheck,
  declaredChecks,
  expectDenied,
  readChecks,
} from '../../../tools/pms/dev-checks.mjs';
import { pandamstyle } from '../src/index.js';
import { host, makeFixture, waitFor, workspace } from './owner-fixture.mjs';

const linux = { skip: process.platform !== 'linux', timeout: 60000 };

async function open(t, agent, mode = 'development', rest = {}) {
  const fixture = await makeFixture(t);
  writeFileSync(path.join(fixture.root, 'tool.cjs'), checkTool);
  const run = await host(fixture, mode, { options: { agent }, ...rest });
  fixture.cleanups.push(run.restoreSignals);
  const connect = () =>
    workspace(t, fixture, fixture.runtimeDir, CHECK_GRANTS).dispatch;
  return { fixture, run, connect };
}

async function serve({ fixture, run }) {
  const { server } = await run.instance.startDevServer();
  fixture.cleanups.push(() => server.close());
  await waitFor(
    () => run.events.some(({ kind }) => kind === 'settled'),
    'the first compilation',
  );
  return server;
}

test(
  'an agent lists and runs the declared checks, and reads closed fields',
  linux,
  async (t) => {
    const evidence = [];
    const project = await open(t, {
      grants: CHECK_GRANTS,
      checks: declaredChecks,
      onCheckEvidence: (record) => evidence.push(record),
    });
    await serve(project);
    await readChecks(project.connect(), evidence);
  },
);

test('the close of the server ends the running check', linux, async (t) => {
  const project = await open(t, {
    grants: CHECK_GRANTS,
    checks: declaredChecks,
  });
  const server = await serve(project);
  await closeDuringCheck({
    dispatch: project.connect(),
    close: () => server.close(),
    waits: true,
    file: path.join(project.fixture.root, 'processes'),
  });
});

test(
  'the default grant and a build refuse both operations',
  linux,
  async (t) => {
    const project = await open(t, {
      grants: ['consult'],
      checks: declaredChecks,
    });
    await serve(project);
    await expectDenied(project.connect());

    let asked = null;
    const building = await open(
      t,
      { grants: CHECK_GRANTS, checks: declaredChecks },
      'production',
      {
        setup(api) {
          api.onAfterBuild(async () => {
            asked = await expectDenied(building.connect()).then(
              () => 'denied',
              (error) => error,
            );
          });
        },
      },
    );
    await building.run.instance.build();
    assert.equal(asked, 'denied');
  },
);

test('a declaration outside its form stops the configuration', async (t) => {
  assert.throws(
    () => pandamstyle({ agent: { grants: CHECK_GRANTS, commands: [] } }),
    (error) => error.diagnostics[0].code === 'PMS_UNSUPPORTED_FEATURE',
  );
  await assert.rejects(
    async () => {
      const { run } = await open(t, {
        grants: CHECK_GRANTS,
        checks: [{ ...declaredChecks[0], command: 'node private-value.js' }],
      });
      await run.instance.initConfigs();
    },
    (error) => {
      assert.match(error.message, /needs a command as an array/);
      assert.doesNotMatch(error.message, /private-value/);
      return true;
    },
  );
});
