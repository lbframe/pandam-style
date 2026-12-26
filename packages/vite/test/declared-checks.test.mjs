/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build, createLogger, createServer } from 'vite';
import inspection from '../../../.pms-test-support/compiler-inspection.cjs';
import browserTools from '../../../tools/pms/browser.js';
import {
  CHECK_GRANTS,
  checkTool,
  closeDuringCheck,
  declaredChecks,
  expectDenied,
  readChecks,
  revisionOf,
} from '../../../tools/pms/dev-checks.mjs';
import {
  REPAIR_GRANTS,
  repairDefinition,
  repairFile,
  repairSource,
  simulateRepair,
} from '../../../tools/pms/dev-repair.mjs';
import { pandamstyle } from '../src/index.js';

const linux = { skip: process.platform !== 'linux', timeout: 60000 };
const ALL_GRANTS = [...REPAIR_GRANTS, 'run-checks'];

async function until(read, description) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await delay(20);
  }
  return assert.fail(`timed out waiting for ${description}`);
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function open(t, { agent, source = repairSource('primary'), port = 0 }) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-vite-check-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'app');
  const runtime = path.join(directory, 'runtime');
  const previous = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  t.after(() => {
    if (previous === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previous;
  });
  await fs.mkdir(runtime, { mode: 0o700 });
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await fs.writeFile(path.join(root, 'tool.cjs'), checkTool);
  await fs.writeFile(
    path.join(root, 'index.html'),
    `<!doctype html><html><head></head><body><script type="module" src="/${repairFile}"></script></body></html>`,
  );
  const file = path.join(root, repairFile);
  await fs.writeFile(file, source);
  const config = {
    configFile: false,
    root,
    cacheDir: path.join(directory, 'cache'),
    customLogger: createLogger('silent'),
    server: { host: '127.0.0.1', port, strictPort: port !== 0, ws: false },
    plugins: [
      pandamstyle({
        projectId: 'vite-checks',
        definition: repairDefinition,
        roots: ['src'],
        agent,
      }),
    ],
  };
  const observations = [];
  return {
    root,
    file,
    config,
    observations,
    connect() {
      const workspace = inspection.createWorkspaceBinding({
        projectDir: root,
        runtimeDir: path.join(runtime, 'pandamstyle'),
      });
      t.after(() => workspace.dispose());
      const capability = workspace.mintCapability({ grants: ALL_GRANTS });
      const dispatch = (operation, input) =>
        workspace.dispatch(
          { protocolVersion: 1, operation, input },
          { capability },
        );
      return Object.assign(dispatch, { dispose: () => workspace.dispose() });
    },
    async start() {
      const server = await createServer(config);
      t.after(() => server.close());
      await server.listen();
      const { hot } = server.environments.client;
      const send = hot.send.bind(hot);
      hot.send = (event, data) => {
        if (event === 'pandamstyle:revision') observations.push(data);
        return send(event, data);
      };
      const { port: used } = server.httpServer.address();
      await (await fetch(`http://127.0.0.1:${used}/__pandamstyle.css`)).text();
      await server.transformRequest(`/${repairFile}`);
      return server;
    },
  };
}

test(
  'an agent lists and runs the declared checks, and reads closed fields',
  linux,
  async (t) => {
    const evidence = [];
    const project = await open(t, {
      agent: {
        grants: CHECK_GRANTS,
        checks: declaredChecks,
        onCheckEvidence: (record) => evidence.push(record),
      },
    });
    await project.start();
    await readChecks(project.connect(), evidence);
  },
);

test('the close of the server ends the running check', linux, async (t) => {
  const project = await open(t, {
    agent: { grants: CHECK_GRANTS, checks: declaredChecks },
  });
  const server = await project.start();
  await closeDuringCheck({
    dispatch: project.connect(),
    close: () => server.close(),
    waits: true,
    file: path.join(project.root, 'processes'),
  });
});

test('an agent that leaves ends its check', linux, async (t) => {
  const project = await open(t, {
    agent: { grants: CHECK_GRANTS, checks: declaredChecks },
  });
  await project.start();
  const dispatch = project.connect();
  await closeDuringCheck({
    dispatch,
    close: () => dispatch.dispose(),
    file: path.join(project.root, 'processes'),
    waits: false,
  });
  const next = project.connect();
  const rev = await revisionOf(next);
  // The slot is free once the processes of the first check are gone.
  const answer = await until(async () => {
    const response = await next('checks.run', { rev, checkId: 'pass' });
    return response.result.reason !== 'check-busy' && response;
  }, 'the slot of the first check');
  assert.equal(answer.result.verdict, 'pass');
});

test(
  'the default grant and a build refuse both operations',
  linux,
  async (t) => {
    const project = await open(t, {
      agent: { grants: ['consult'], checks: declaredChecks },
    });
    const server = await project.start();
    await expectDenied(project.connect());
    await server.close();

    const building = await open(t, {
      agent: { grants: CHECK_GRANTS, checks: declaredChecks },
    });
    let tried = false;
    building.config.plugins.push({
      name: 'ask-during-the-build',
      async buildEnd() {
        await expectDenied(building.connect());
        tried = true;
      },
    });
    await build(building.config);
    assert.equal(tried, true);
  },
);

test('a declaration outside its form stops the configuration', async (t) => {
  const option = (agent) => () => pandamstyle({ agent });
  for (const refused of [
    { grants: CHECK_GRANTS, commands: [] },
    { grants: CHECK_GRANTS, onCheckEvidence: 'log' },
    { checks: declaredChecks },
  ])
    assert.throws(option(refused), { code: 'PMS_UNSUPPORTED_FEATURE' });
  const project = await open(t, {
    agent: {
      grants: CHECK_GRANTS,
      checks: [{ ...declaredChecks[0], command: 'node private-value.js' }],
    },
  });
  await assert.rejects(createServer(project.config), (error) => {
    assert.equal(error.code, 'PMS_UNSUPPORTED_FEATURE');
    assert.match(error.message, /needs a command as an array/);
    assert.doesNotMatch(error.message, /private-value/);
    return true;
  });
});

const pressed = (variant) =>
  `import { props, recipes } from '../.pandamstyle/design.pandamstyle.js';
const rest = recipes.button({ variant: 'primary' });
const pressed = recipes.button({ variant: '${variant}' });
const button = document.createElement('button');
button.className = props(rest).className;
button.addEventListener('click', () => {
  button.className = props(pressed).className;
});
document.body.append(button);
`;

// The browser is the one that every other harness of this repository starts.
// CI names it with PMS_CHROMIUM. Without one, only this test is skipped.
const executable = browserTools.browserExecutable();
const installed = existsSync(executable);

test(
  'in a real browser: a repaired page passes, a broken one fails, and the old evidence is stale',
  {
    timeout: 60000,
    skip:
      linux.skip ||
      (!installed && !browserTools.isCI() && `no browser at ${executable}`),
  },
  async (t) => {
    const evidence = [];
    const port = await freePort();
    const project = await open(t, {
      port,
      source: pressed('secondary'),
      agent: {
        grants: ALL_GRANTS,
        checks: [
          {
            id: 'press',
            kind: 'behavior',
            command: [
              process.execPath,
              'check.mjs',
              executable,
              `http://127.0.0.1:${port}/`,
              // The color of the variant `secondary`.
              'rgb(254, 220, 186)',
            ],
            inputs: ['check.mjs', 'index.html'],
          },
        ],
        onCheckEvidence: (record) => evidence.push(record),
      },
    });
    await fs.copyFile(
      fileURLToPath(
        new URL('../../../tools/pms/dev-check-browser.mjs', import.meta.url),
      ),
      path.join(project.root, 'check.mjs'),
    );
    await project.start();
    const dispatch = project.connect();
    const save = async (variant, expected) => {
      const before = project.observations.length;
      await fs.writeFile(project.file, pressed(variant));
      await until(
        () =>
          (project.observations.at(before)?.outcome === 'diagnostic') ===
            (expected === 'diagnostic') && project.observations.length > before,
        `the revision of ${variant}`,
      );
      await delay(200);
    };

    await save('absent', 'diagnostic');
    const invalid = await dispatch('checks.run', {
      rev: await revisionOf(dispatch),
      checkId: 'press',
    });
    assert.equal(
      invalid.result.reason,
      'accepted-snapshot-unavailable',
      JSON.stringify(invalid),
    );

    const applied = await dispatch(
      'repair.apply',
      await simulateRepair(dispatch),
    );
    assert.equal(applied.outcome, 'success', JSON.stringify(applied));
    assert.equal(await fs.readFile(project.file, 'utf8'), pressed('secondary'));
    const { revision: repaired } = applied.result;
    const passed = await dispatch('checks.run', {
      rev: repaired,
      checkId: 'press',
    });
    assert.equal(passed.outcome, 'success', JSON.stringify(passed));
    assert.equal(passed.result.verdict, 'pass');
    assert.equal(passed.result.identities.browser, 'used');

    // The page still compiles. Only its behavior is wrong.
    await save('primary', 'full-reload');
    const broken = await revisionOf(dispatch);
    assert.notDeepEqual(broken, repaired);
    assert.equal((await dispatch('check', { rev: broken })).outcome, 'success');
    const failed = await dispatch('checks.run', {
      rev: broken,
      checkId: 'press',
    });
    assert.equal(failed.outcome, 'constraint-violation');
    assert.equal(failed.failure.reason, 'check-failed');
    assert.equal(failed.result.verdict, 'fail');
    assert.equal(failed.result.exitCode, 0);
    assert.equal(failed.result.identities.browser, 'used');

    const old = await dispatch('checks.run', {
      rev: repaired,
      checkId: 'press',
    });
    assert.equal(old.outcome, 'stale-revision', JSON.stringify(old));
    const assessed = inspection.assessCheckEvidence(
      evidence[0].evidence,
      evidence[1].evidence.binding,
    );
    assert.equal(assessed.freshness, 'stale');
    assert.equal(assessed.measurement, null);
    assert.ok(assessed.mismatches.includes('revision'));
    t.diagnostic(
      `browser: ${JSON.stringify(evidence[1].evidence.binding.environment.browser)}`,
    );
  },
);
