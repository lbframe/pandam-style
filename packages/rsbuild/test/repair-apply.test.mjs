/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import nodeFs, { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  displayOf,
  receiptOf,
  REPAIR_GRANTS,
  repairDefinition,
  repairFile,
  repairSource,
  simulateRepair,
  storeEntries,
} from '../../../tools/pms/dev-repair.mjs';
import { pandamstyle } from '../src/index.js';
import { host, makeFixture, waitFor, workspace } from './owner-fixture.mjs';

const linux = { skip: process.platform !== 'linux', timeout: 60000 };
const kinds = (run, kind) => run.events.filter((event) => event.kind === kind);

async function open(t, { grants = REPAIR_GRANTS, mode, ...rest } = {}) {
  const fixture = await makeFixture(t);
  writeFileSync(fixture.sourceFile, repairSource('primary'));
  const run = await host(fixture, mode ?? 'development', {
    options: { definition: repairDefinition, agent: { grants } },
    ...rest,
  });
  fixture.cleanups.push(run.restoreSignals);
  return { fixture, run };
}

const published = ({ root }) =>
  fs.readFile(path.join(root, '.pandamstyle/styles.css'), 'utf8');

test(
  'error, propose, simulate, apply: one revision, one publication, valid CSS',
  linux,
  async (t) => {
    const { fixture, run } = await open(t);
    const { server } = await run.instance.startDevServer();
    fixture.cleanups.push(() => server.close());
    await waitFor(() => kinds(run, 'settled').length, 'the first compilation');
    assert.equal(displayOf(await published(fixture)), 'block');
    await delay(300);

    const before = kinds(run, 'revision').length;
    // At once: the host, in this process, never reads half of a page.
    writeFileSync(fixture.sourceFile, repairSource('absent', 'flex'));
    await waitFor(
      () =>
        run.events.at(-1)?.reason === 'rspack-compilation' &&
        kinds(run, 'revision').length > before,
      'the rejected compilation',
    );
    await delay(500);
    assert.equal(displayOf(await published(fixture)), 'block');
    const { dispatch } = workspace(
      t,
      fixture,
      fixture.runtimeDir,
      REPAIR_GRANTS,
    );
    const { rev, proposalId } = await simulateRepair(dispatch);
    const revisions = kinds(run, 'revision').length;
    const applied = await dispatch('repair.apply', { rev, proposalId });
    assert.equal(applied.outcome, 'success', JSON.stringify(applied));
    assert.deepEqual(applied.result, {
      proposalId,
      state: 'applied',
      files: [{ path: repairFile, state: 'written' }],
      revision: { ...rev, revisionId: rev.revisionId + 1 },
      verdict: { ok: true },
      publication: { status: 'published', generationId: 2 },
      previous: null,
      next: [{ step: 'check-revision' }],
    });
    assert.equal(
      await fs.readFile(fixture.sourceFile, 'utf8'),
      repairSource('secondary', 'flex'),
    );
    assert.equal(displayOf(await published(fixture)), 'flex');

    // The watchers see the write after the operation has ended.
    await delay(1000);
    assert.equal(kinds(run, 'revision').length, revisions + 1);
    assert.equal(
      (await dispatch('session.status')).identities.revision.revisionId,
      rev.revisionId + 1,
    );
    assert.deepEqual(
      kinds(run, 'settled')
        .map(({ generation }) => generation)
        .at(-1),
      2,
    );
    const { ino } = await fs.stat(fixture.sourceFile, { bigint: true });
    const again = await dispatch('repair.apply', { rev, proposalId });
    assert.deepEqual(receiptOf(again), receiptOf(applied));
    assert.equal(
      (await fs.stat(fixture.sourceFile, { bigint: true })).ino,
      ino,
    );
    assert.equal(kinds(run, 'revision').length, revisions + 1);
    assert.deepEqual(await storeEntries(fixture.root), ['journal.json']);

    writeFileSync(fixture.sourceFile, repairSource('secondary', 'grid'));
    await waitFor(
      async () => displayOf(await published(fixture)) === 'grid',
      'the next save',
    );
  },
);

// #631: on a file system without events, or with slow polling, the operation
// starts the compilation of its own write.
test(
  'an applied repair is published when no watcher tells of its write',
  linux,
  async (t) => {
    let isDeaf = false;
    const { watch } = nodeFs;
    t.mock.method(nodeFs, 'watch', (target, ...rest) => {
      const listener = rest.pop();
      return typeof listener === 'function'
        ? watch(target, ...rest, (...event) => isDeaf || listener(...event))
        : watch(target, ...rest, ...(listener === undefined ? [] : [listener]));
    });
    const { fixture, run } = await open(t, {
      setup: (api) =>
        api.modifyRspackConfig({
          order: 'pre',
          handler: (config) => {
            config.watchOptions = { ignored: ['**/src/**'] };
          },
        }),
    });
    const { server } = await run.instance.startDevServer();
    fixture.cleanups.push(() => server.close());
    await waitFor(() => kinds(run, 'settled').length, 'the first compilation');
    await delay(300);
    writeFileSync(fixture.sourceFile, repairSource('absent', 'flex'));
    await waitFor(
      () => run.events.at(-1)?.reason === 'rspack-compilation',
      'the rejected compilation',
    );
    await delay(300);
    isDeaf = true;
    const { dispatch } = workspace(
      t,
      fixture,
      fixture.runtimeDir,
      REPAIR_GRANTS,
    );
    const { rev, proposalId } = await simulateRepair(dispatch);
    const applied = await dispatch('repair.apply', { rev, proposalId });
    assert.deepEqual(applied.result?.publication, {
      status: 'published',
      generationId: 2,
    });
    assert.equal(displayOf(await published(fixture)), 'flex');
  },
);

test('the grants come from the plugin option, and writing needs simulating', () => {
  const grant = (...grants) => pandamstyle({ agent: { grants } });
  for (const refused of [
    ['simulate', 'mutate-sources'],
    ['consult', 'mutate-sources'],
    [...REPAIR_GRANTS, 'publish'],
  ])
    assert.throws(
      () => grant(...refused),
      (error) => error.diagnostics[0].code === 'PMS_UNSUPPORTED_FEATURE',
    );
  assert.doesNotThrow(() => grant('consult', 'simulate'));
  assert.doesNotThrow(() => grant(...REPAIR_GRANTS));
});

test('a build refuses the operation before its input', linux, async (t) => {
  let denied = null;
  const { fixture, run } = await open(t, {
    mode: 'production',
    setup(api) {
      api.processAssets({ stage: 'report' }, async () => {
        const { attach, dispatch } = workspace(
          t,
          fixture,
          fixture.runtimeDir,
          REPAIR_GRANTS,
        );
        assert.equal((await attach()).outcome, 'success');
        denied = await dispatch('repair.apply', { proposalId: 'none' });
      });
    },
  });
  await run.instance.build();
  assert.deepEqual(
    [denied.outcome, denied.failure.reason, denied.failure.capability],
    ['denied-access', 'missing-grant', 'grant:mutate-sources'],
  );
  assert.deepEqual(await storeEntries(fixture.root), []);
});
