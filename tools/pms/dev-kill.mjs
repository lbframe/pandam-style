/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import inspection from '../../.pms-test-support/compiler-inspection.cjs';
import {
  displayOf,
  receiptOf,
  REPAIR_GRANTS,
  repairFile,
  repairSource,
  simulateRepair,
} from './dev-repair.mjs';

/**
 * Where a real server dies during `repair.apply`, and what must be true then:
 * the state that the next owner reports, the text of the page, the stylesheet
 * that it publishes, and the generation that it finds.
 */
export const KILLS = [
  {
    name: 'while the source has no name',
    cut: { call: 'linkSync', target: repairFile, nth: 1 },
    state: 'not-applied',
    reason: 'conflict',
    source: repairSource('absent', 'flex'),
    display: 'block',
  },
  {
    name: 'between the two names of the output directory',
    cut: { call: 'renameSync', target: '.pandamstyle', nth: 1 },
    state: 'applied',
    reason: 'publication-not-observed',
    source: repairSource('secondary', 'flex'),
    display: 'flex',
  },
  {
    name: 'after the publication, before its receipt',
    cut: {
      call: 'renameSync',
      target: '..pandamstyle.pms-source/journal.json',
      nth: 3,
    },
    state: 'applied',
    reason: 'publication-not-observed',
    source: repairSource('secondary', 'flex'),
    display: 'flex',
  },
];

async function until(read, what) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await read().catch(() => null);
    if (value) return value;
    await delay(25);
  }
  return assert.fail(`timed out waiting for ${what}`);
}

/** Kill, start again, reconnect with the old identities, repeat the request. */
export async function qualifyKill(t, framework, kill) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-dev-kill-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'app');
  const runtime = path.join(directory, 'runtime');
  const page = path.join(root, repairFile);
  await fs.mkdir(runtime, { mode: 0o700 });
  await fs.mkdir(path.dirname(page), { recursive: true });
  await fs.symlink(
    fileURLToPath(new URL('../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await fs.writeFile(
    path.join(root, 'index.html'),
    `<script type="module" src="/${repairFile}"></script>`,
  );
  await fs.writeFile(page, repairSource('primary'));

  async function start() {
    const child = fork(
      fileURLToPath(new URL('./dev-kill-child.mjs', import.meta.url)),
      [
        JSON.stringify({
          framework,
          root,
          cacheDir: path.join(directory, 'cache'),
        }),
      ],
      {
        env: { ...process.env, XDG_RUNTIME_DIR: runtime },
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      },
    );
    t.after(() => child.kill('SIGKILL'));
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const exited = once(child, 'exit');
    const ready = await Promise.race([once(child, 'message'), exited]);
    return {
      child,
      exited,
      ready: ready[0]?.ready === true,
      stderr: () => stderr,
    };
  }
  const connect = () => {
    const workspace = inspection.createWorkspaceBinding({
      projectDir: root,
      runtimeDir: path.join(runtime, 'pandamstyle'),
    });
    t.after(() => workspace.dispose());
    const capability = workspace.mintCapability({ grants: REPAIR_GRANTS });
    return (operation, input) =>
      workspace.dispatch(
        { protocolVersion: 1, operation, input },
        { capability },
      );
  };
  const attach = (dispatch) =>
    dispatch('session.attach', { protocolVersions: [1] });
  const published = async () =>
    displayOf(
      await fs.readFile(path.join(root, '.pandamstyle/styles.css'), 'utf8'),
    );

  const first = await start();
  assert.ok(first.ready, first.stderr());
  // Rsbuild calls the end of a compilation before the adapter publishes it.
  await until(published, 'the first publication');
  const dispatch = connect();
  await attach(dispatch);
  await fs.writeFile(page, repairSource('absent', 'flex'));
  await until(async () => {
    const { result } = await dispatch('session.status', {});
    return result.validity === 'invalid';
  }, 'the invalid revision');
  // Let a late event of the same save show up before the simulation.
  await delay(500);
  assert.equal(await published(), 'block');
  const { rev, proposalId } = await simulateRepair(dispatch);
  first.child.send({ arm: kill.cut });
  await once(first.child, 'message');
  const lost = await dispatch('repair.apply', { rev, proposalId });
  assert.deepEqual(
    [lost.outcome, lost.failure.reason],
    ['owner-required', 'owner-closed'],
  );
  assert.deepEqual(await first.exited, [null, 'SIGKILL']);

  // The client that was connected attaches again. Its revision is of the past.
  let next = await start();
  let { source, display } = kill;
  if (framework === 'vite' && kill.state === 'not-applied') {
    // Vite does not start on an error. The page has its name back all the
    // same, so its author can correct it.
    assert.equal(next.ready, false);
    assert.match(next.stderr(), /PMS_INVALID_VARIANT_VALUE/);
    assert.equal(await fs.readFile(page, 'utf8'), source);
    assert.equal(await published(), display);
    display = 'grid';
    source = repairSource('primary', display);
    await fs.writeFile(page, source);
    next = await start();
  }
  assert.ok(next.ready, next.stderr());
  const attached = await attach(dispatch);
  assert.equal(attached.outcome, 'success', JSON.stringify(attached.failure));
  assert.notEqual(attached.identities.sessionId, rev.sessionId);
  assert.equal(attached.result.previousSessionId, rev.sessionId);
  const stale = await dispatch('check', { rev });
  assert.deepEqual(
    [stale.outcome, stale.failure.reason],
    ['stale-revision', 'session-changed'],
  );
  assert.equal(await fs.readFile(page, 'utf8'), source);
  assert.equal(await published(), display);

  const answers = [];
  for (const client of [dispatch, connect()]) {
    if (client !== dispatch) await attach(client);
    answers.push(receiptOf(await client('repair.apply', { rev, proposalId })));
  }
  assert.deepEqual(answers[1], answers[0]);
  assert.deepEqual(
    [answers[0].reason, answers[0].result.state, answers[0].result.files],
    [
      kill.reason,
      kill.state,
      [
        {
          path: repairFile,
          state: kill.state === 'applied' ? 'written' : 'not-written',
        },
      ],
    ],
  );
  // Nothing was written or published again.
  const status = await dispatch('session.status', {});
  await delay(700);
  assert.deepEqual(
    (await dispatch('session.status', {})).result.generationId,
    status.result.generationId,
  );
  assert.equal(await fs.readFile(page, 'utf8'), source);
  assert.equal(await published(), display);
}
