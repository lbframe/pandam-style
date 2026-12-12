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
import path from 'node:path';
import test from 'node:test';
import {
  files,
  host,
  leaseCount,
  makeFixture,
  outcome,
  source,
  workspace,
  wrapAgentEntry,
} from './owner-fixture.mjs';

const linux = { skip: process.platform !== 'linux', timeout: 24000 };
const discover = async (client) =>
  outcome(
    await client.dispatch('discover', { include: ['owners', 'artifacts'] }),
    'success',
  ).result;

const readMembers = ({ root }) =>
  Promise.all(
    ['design.pandamstyle.js', 'styles.css'].map((file) =>
      fs.readFile(path.join(root, '.pandamstyle', file), 'utf8'),
    ),
  );

test(
  'production owner cooperates with prepared publication, rejects a competing build and withdraws at completion',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const client = workspace(t, fixture);
    const hold = Promise.withResolvers();
    const entered = Promise.withResolvers();
    const run = await host(fixture, 'production', {
      setup(api) {
        api.onAfterBuild({
          order: 'pre',
          async handler() {
            entered.resolve();
            await hold.promise;
          },
        });
      },
    });
    fixture.cleanups.push(run.restoreSignals);
    const building = run.instance.build();
    void building.catch(() => {});
    fixture.cleanups.push(async () => {
      hold.resolve();
      await building.catch(() => {});
    });
    await Promise.race([
      entered.promise,
      building.then(() => assert.fail('build skipped the hold')),
    ]);
    const keyName = (await files(fixture.runtimeDir)).find((name) =>
      name.endsWith('.key'),
    );
    const keyPath = path.join(fixture.runtimeDir, keyName);
    const key = await fs.readFile(keyPath);
    try {
      const revision = run.events.find(
        ({ kind }) => kind === 'transform',
      ).revision;
      const attached = outcome(await client.attach(), 'success');
      assert.deepEqual(attached.identities.revision, revision);
      assert.deepEqual(attached.result.granted, ['consult']);
      assert.equal(await leaseCount(fixture), 1);
      assert.equal((await files(fixture.runtimeDir)).length, 3);
      for (const result of await Promise.all(
        Array.from({ length: 20 }, () =>
          client.dispatch('check', { rev: revision }),
        ),
      )) {
        assert.deepEqual(
          outcome(result, 'success').identities.revision,
          revision,
        );
      }
      outcome(
        await client.dispatch('audit.materialize', {
          rev: revision,
          expectedGenerationId: null,
        }),
        'denied-access',
        'missing-grant',
      );
      outcome(
        await client.dispatch('publish', { rev: revision }),
        'unsupported-capability',
      );
      for (const field of ['role', 'grants', 'capability']) {
        outcome(
          await client.dispatch(
            'check',
            { rev: revision },
            { [field]: 'publish' },
          ),
          'invalid-input',
        );
      }
      run.restoreSignals();
      const competing = await host(fixture, 'production');
      try {
        await assert.rejects(
          competing.instance.build(),
          (error) => error.diagnostics?.[0].context.reason === 'output-owned',
        );
        assert.deepEqual(await fs.readFile(keyPath), key);
        assert.equal(await leaseCount(fixture), 1);
        assert.deepEqual(
          outcome(await client.dispatch('session.status'), 'success').identities
            .revision,
          revision,
        );
      } finally {
        competing.restoreSignals();
      }
    } finally {
      hold.resolve();
    }
    const build = await building;
    assert.equal(build.stats.hasErrors(), false);
    assert.deepEqual(run.signals, []);
    const published = run.events.find(
      ({ kind }) => kind === 'settled',
    ).revision;
    outcome(await client.attach(), 'owner-required', 'owner-absent');
    assert.deepEqual(await files(fixture.runtimeDir), []);
    assert.equal(await leaseCount(fixture), 0);
    const facts = await discover(client);
    assert.equal(facts.owners.total, 0);
    assert.deepEqual(facts.artifacts.publishedBy, published);
    const [design, css] = await readMembers(fixture);
    assert.match(design, /export/);
    assert.match(css, /display:\s*flex/);

    // Independent readability witness: the state file remains readable.
    await fs.unlink(path.join(fixture.root, '.pandamstyle/styles.css'));
    assert.deepEqual((await discover(client)).artifacts, facts.artifacts);
    await assert.rejects(readMembers(fixture), { code: 'ENOENT' });
  },
);

test(
  'production preserves artifact provenance across reuse and failures before and after publication',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const client = workspace(t, fixture);
    async function build({ setup, reject } = {}) {
      const run = await host(fixture, 'production', { setup });
      try {
        if (reject) await assert.rejects(run.instance.build(), reject);
        else
          assert.equal((await run.instance.build()).stats.hasErrors(), false);
        outcome(await client.attach(), 'owner-required', 'owner-absent');
        assert.equal(await leaseCount(fixture), 0);
        assert.deepEqual(await files(fixture.runtimeDir), []);
        const { owners, artifacts } = await discover(client);
        assert.equal(owners.total, 0);
        return {
          artifacts,
          bytes: await readMembers(fixture),
          events: run.events,
        };
      } finally {
        run.restoreSignals();
      }
    }
    const first = await build();
    const reused = await build();
    assert.deepEqual(reused.artifacts, first.artifacts);
    assert.deepEqual(reused.bytes, first.bytes);
    await fs.writeFile(fixture.sourceFile, source('grid'));
    const rejectedBefore = await build({
      setup(api) {
        api.onBeforeBuild(() => {
          throw new Error('reject before publication');
        });
      },
      reject: /reject before publication/,
    });
    assert.deepEqual(rejectedBefore.artifacts, first.artifacts);
    assert.deepEqual(rejectedBefore.bytes, first.bytes);
    const rejectedAfter = await build({
      setup(api) {
        api.onAfterBuild({
          order: 'post',
          handler() {
            throw new Error('reject after publication');
          },
        });
      },
      reject: /reject after publication/,
    });
    assert.ok(
      rejectedAfter.artifacts.generationId > first.artifacts.generationId,
    );
    assert.deepEqual(
      rejectedAfter.artifacts.publishedBy,
      rejectedAfter.events.find(({ kind }) => kind === 'settled').revision,
    );
    assert.match(rejectedAfter.bytes[1], /display:\s*grid/);
  },
);

for (const stage of ['pre', 'post']) {
  test(
    `production SIGKILL ${stage} publication leaves unreachable advertising and independent artifacts`,
    linux,
    async (t) => {
      const fixture = await makeFixture(t);
      const client = workspace(t, fixture);
      const child = fork(
        new URL('./owner-build-child.mjs', import.meta.url),
        [fixture.root, stage],
        {
          stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
          execArgv: [],
        },
      );
      const exited = once(child, 'exit');
      fixture.cleanups.push(async () => {
        child.kill('SIGKILL');
        await exited;
      });
      const [held] = await Promise.race([
        once(child, 'message'),
        exited.then((status) =>
          assert.fail(`host exited before hold: ${status}`),
        ),
      ]);
      assert.equal(held.stage, stage);
      const attached = outcome(await client.attach(), 'success');
      assert.deepEqual(attached.identities.revision, held.revision);
      assert.equal(await leaseCount(fixture), 1);
      const names = await files(fixture.runtimeDir);
      assert.equal(names.length, 3);
      child.kill('SIGKILL');
      assert.deepEqual(await exited, [null, 'SIGKILL']);
      outcome(await client.attach(), 'owner-required', 'owner-unreachable');
      assert.deepEqual(await files(fixture.runtimeDir), names);
      assert.equal(await leaseCount(fixture), 0);
      const { owners, artifacts } = await discover(client);
      assert.equal(owners.entries[0].host, 'rsbuild');
      assert.equal(owners.label, 'advertised');
      if (stage === 'pre') {
        assert.equal(artifacts.reason, 'requires-config');
        await assert.rejects(readMembers(fixture), { code: 'ENOENT' });
      } else {
        assert.deepEqual(artifacts.publishedBy, held.revision);
        assert.ok(artifacts.generationId > 0);
        const [design, css] = await readMembers(fixture);
        assert.match(design, /export/);
        assert.match(css, /display:\s*flex/);
      }

      const next = await host(fixture, 'production');
      try {
        assert.equal((await next.instance.build()).stats.hasErrors(), false);
      } finally {
        next.restoreSignals();
      }
      assert.deepEqual(await files(fixture.runtimeDir), []);
      outcome(await client.attach(), 'owner-required', 'owner-absent');
    },
  );
}

test(
  'Q6 production opt-out skips resolving the agent entry and adds no signal handler',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const resolutions = wrapAgentEntry(t, () =>
      assert.fail('agent entry was loaded'),
    );
    const run = await host(fixture, 'production', {
      options: { agent: false },
    });
    try {
      assert.equal((await run.instance.build()).stats.hasErrors(), false);
      assert.equal(resolutions(), 0);
      assert.deepEqual(run.signals, []);
      assert.deepEqual(await files(fixture.runtimeDir), []);
    } finally {
      run.restoreSignals();
    }
  },
);

test(
  'a bridge close fault leaves production output readable and releases the lease',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    wrapAgentEntry(t, async (startBridge, options) => {
      const bridge = await startBridge(options);
      assert.equal(bridge.started, true);
      return {
        ...bridge,
        async close() {
          await bridge.close();
          throw new Error('injected bridge close fault');
        },
      };
    });
    const run = await host(fixture, 'production');
    try {
      assert.equal((await run.instance.build()).stats.hasErrors(), false);
      assert.deepEqual(run.warnings.map(JSON.parse), [
        {
          pandamstyle: 'agent-bridge',
          closed: false,
          reason: 'bridge-close-fault',
        },
      ]);
      assert.equal(await leaseCount(fixture), 0);
      assert.deepEqual(await files(fixture.runtimeDir), []);
      assert.match((await readMembers(fixture))[1], /display:\s*flex/);
    } finally {
      run.restoreSignals();
    }
  },
);
