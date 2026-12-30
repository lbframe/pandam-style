/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
  assertCustomOutputPublication,
  assertFixtureDisplay,
  assertFixtureMembers,
} from '../../../tools/pms/custom-output-publication.mjs';
import { holdNonWatchBuild } from '../../../tools/pms/non-watch-build.mjs';
import {
  holdBridgeClose,
  holdBridgeStart,
  verifyCommitRecovery,
  verifyDefinitionEvaluation,
} from '../../../tools/pms/owner-lifecycle.mjs';
import {
  definition,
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

const outputDirectory = ({ root }) => path.join(root, '.pandamstyle');
const memberPaths = (fixture) =>
  ['design.pandamstyle.js', 'styles.css'].map((file) =>
    path.join(outputDirectory(fixture), file),
  );
const readMembers = (fixture) =>
  Promise.all(memberPaths(fixture).map((file) => fs.readFile(file)));

test(
  'T4.14 Rsbuild non-watch build has no close handle during bridge start',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const held = holdNonWatchBuild({
      runtimeDir: fixture.runtimeDir,
      leaseCount: () => leaseCount(fixture),
      entries: () => files(fixture.runtimeDir),
    });
    wrapAgentEntry(t, held.wrap);
    const run = await host(fixture, 'production', {
      setup(api) {
        api.onAfterCreateCompiler(({ compiler }) => {
          compiler.hooks.shutdown.intercept({
            register(tap) {
              if (tap.name !== 'pandamstyle-rsbuild') return tap;
              return {
                ...tap,
                fn(...args) {
                  held.trace.push('shutdown');
                  return tap.fn.apply(this, args);
                },
              };
            },
          });
        });
      },
      wrapClose(hook, close) {
        if (hook !== 'onCloseBuild') return close;
        return () => {
          held.trace.push(hook);
          return close();
        };
      },
    });
    try {
      assert.notEqual(typeof run.instance.close, 'function');
      const result = await held.verify(
        run.instance.build(),
        'shutdown',
        run.instance,
      );
      assert.equal(result.stats.hasErrors(), false);
      assert.deepEqual(run.failures, []);
      assert.deepEqual(run.warnings, []);
      outcome(
        await workspace(t, fixture).attach(),
        'owner-required',
        'owner-absent',
      );
      // The returned close can reach this hook once the natural build is over.
      const beforeClose = held.trace.slice();
      await result.close();
      assert.deepEqual(held.trace, [...beforeClose, 'onCloseBuild']);
    } finally {
      run.restoreSignals();
    }
  },
);

test(
  'T1.3 Rsbuild build evaluates the imported marker once',
  linux,
  async (t) => {
    const f = await makeFixture(t);
    await verifyDefinitionEvaluation(
      t,
      { ...f, directory: f.dir, entry: f.sourceFile },
      { projectId: 'rsbuild-owner-fixture', definition },
      'rsbuild',
      'build',
    );
  },
);

test(
  'T4.13(a) Rsbuild build rolls back a competing process and retries',
  linux,
  async (t) => {
    const f = await makeFixture(t);
    await verifyCommitRecovery(
      t,
      { ...f, directory: f.dir, entry: f.sourceFile },
      { projectId: 'rsbuild-owner-fixture', definition },
      'rsbuild',
      'build',
    );
  },
);

function assertPublisher(artifacts, previous, revision) {
  assert.ok(revision);
  assert.equal(artifacts.label, 'observed');
  assert.equal(artifacts.directory, true);
  assert.ok(artifacts.generationId > previous.generationId);
  assert.deepEqual(artifacts.publishedBy, revision);
  assert.deepEqual(artifacts.freshness, {
    status: 'unverified',
    reason: 'owner-absent',
    ownerSessionId: null,
  });
}

test(
  'production owner cooperates with prepared publication, rejects a competing build and exercises T3.4',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const client = workspace(t, fixture);
    const seed = await host(fixture, 'production');
    try {
      assert.equal((await seed.instance.build()).stats.hasErrors(), false);
    } finally {
      seed.restoreSignals();
    }
    const previous = (await discover(client)).artifacts;
    writeFileSync(fixture.sourceFile, source('grid'));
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
    assert.deepEqual(facts.owners.entries, []);
    assertPublisher(facts.artifacts, previous, published);
    await assertFixtureMembers(
      outputDirectory(fixture),
      await readMembers(fixture),
      'rsbuild',
      'grid',
    );

    const cssPath = memberPaths(fixture)[1];
    await t.test('mode 000', { skip: process.getuid() === 0 }, async () => {
      const { mode } = await fs.stat(cssPath);
      await fs.chmod(cssPath, 0o000);
      try {
        assert.deepEqual(await discover(client), facts);
        await assert.rejects(readMembers(fixture), {
          code: 'EACCES',
          path: cssPath,
        });
      } finally {
        await fs.chmod(cssPath, mode & 0o777);
      }
    });
    await fs.unlink(cssPath);
    assert.deepEqual(await discover(client), facts);
    await assert.rejects(readMembers(fixture), {
      code: 'ENOENT',
      path: cssPath,
    });
  },
);

for (const seedDefault of [false, true]) {
  test(
    `T3.2: Rsbuild custom output ${seedDefault ? 'preserves an earlier default fact' : 'leaves default provenance unknown'}`,
    linux,
    async (t) => {
      const fixture = await makeFixture(t);
      const client = workspace(t, fixture);
      await assertCustomOutputPublication({
        host: 'rsbuild',
        root: fixture.root,
        seedDefault,
        discover: () => discover(client),
        async runBuild({ outDir, display }) {
          const entry = source(display).replace(
            '../.pandamstyle/',
            `../${outDir ?? '.pandamstyle'}/`,
          );
          writeFileSync(fixture.sourceFile, entry);
          const run = await host(fixture, 'production', {
            options: { outDir },
          });
          try {
            assert.equal((await run.instance.build()).stats.hasErrors(), false);
            outcome(await client.attach(), 'owner-required', 'owner-absent');
            return run.events.find(({ kind }) => kind === 'settled')?.revision;
          } finally {
            run.restoreSignals();
          }
        },
      });
    },
  );
}

test(
  'T3.1 C1–C4: Rsbuild preserves artifact provenance across reuse and failures',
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
        assert.deepEqual(owners.entries, []);
        return {
          artifacts,
          bytes: await readMembers(fixture),
          revision: run.events.find(({ kind }) => kind === 'settled')?.revision,
        };
      } finally {
        run.restoreSignals();
      }
    }
    const seed = await build();
    const directory = outputDirectory(fixture);
    await assertFixtureMembers(directory, seed.bytes, 'rsbuild', 'flex');
    writeFileSync(fixture.sourceFile, source('grid'));
    const first = await build();
    assertPublisher(first.artifacts, seed.artifacts, first.revision);
    await assertFixtureMembers(directory, first.bytes, 'rsbuild', 'grid');
    const reused = await build();
    assert.notEqual(reused.revision.sessionId, first.revision.sessionId);
    assert.deepEqual(reused.artifacts, first.artifacts);
    assert.deepEqual(reused.bytes, first.bytes);
    writeFileSync(fixture.sourceFile, source('block'));
    const rejectedBefore = await build({
      setup(api) {
        api.onBeforeBuild(async () => {
          outcome(await client.attach(), 'success');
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
    assertPublisher(
      rejectedAfter.artifacts,
      first.artifacts,
      rejectedAfter.revision,
    );
    await assertFixtureMembers(
      directory,
      rejectedAfter.bytes,
      'rsbuild',
      'block',
    );
  },
);

for (const stage of ['pre', 'post']) {
  test(
    `T3.1 ${stage === 'pre' ? 'C5' : 'C6'}: Rsbuild SIGKILL (${stage} publication)`,
    linux,
    async (t) => {
      const fixture = await makeFixture(t);
      const client = workspace(t, fixture);
      const previous = (await discover(client)).artifacts;
      assert.deepEqual(previous, {
        label: 'unknown',
        reason: 'requires-config',
        outDir: '.pandamstyle',
        directory: false,
        generationId: null,
        publishedBy: null,
        freshness: null,
      });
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
        once(child, 'message', { signal: t.signal }),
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
      outcome(
        await client.dispatch('session.status'),
        'owner-required',
        'owner-closed',
      );
      outcome(await client.attach(), 'owner-required', 'owner-unreachable');
      assert.deepEqual(await files(fixture.runtimeDir), names);
      assert.equal(await leaseCount(fixture), 0);
      const { owners, artifacts } = await discover(client);
      assert.equal(owners.label, 'advertised');
      assert.equal(owners.verified, false);
      assert.equal(owners.total, 1);
      assert.deepEqual(
        owners.entries.map(({ host }) => host),
        ['rsbuild'],
      );
      if (stage === 'pre') {
        assert.deepEqual(artifacts, previous);
        for (const file of memberPaths(fixture)) {
          await assert.rejects(fs.readFile(file), {
            code: 'ENOENT',
            path: file,
          });
        }
      } else {
        assertPublisher(artifacts, previous, held.revision);
        await assertFixtureMembers(
          outputDirectory(fixture),
          await readMembers(fixture),
          'rsbuild',
          'flex',
        );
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
  'T4.4 Rsbuild build holds the lease after bridge close',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const held = holdBridgeClose(fixture.runtimeDir, () => leaseCount(fixture));
    wrapAgentEntry(t, held.wrap);
    const run = await host(fixture, 'production');
    try {
      await held.verify(async () => {
        assert.equal((await run.instance.build()).stats.hasErrors(), false);
      });
      assert.deepEqual(run.warnings, []);
      outcome(
        await workspace(t, fixture).attach(),
        'owner-required',
        'owner-absent',
      );
    } finally {
      run.restoreSignals();
    }
  },
);

test(
  'T4.14 Rsbuild build watch close reaches the adapter during watchRun',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    const held = holdBridgeStart(
      fixture.runtimeDir,
      () => leaseCount(fixture),
      () => files(fixture.runtimeDir),
    );
    wrapAgentEntry(t, held.wrap);
    let watchCommits = 0;
    const commitFailures = [];
    function recordFailure(error) {
      // Snapshot the primitive code before handing the error to Rspack.
      commitFailures.push({ error, code: error?.diagnostics?.[0]?.code });
    }
    function rethrow(error) {
      recordFailure(error);
      throw error;
    }
    let watchCloses = 0;
    const run = await host(fixture, 'production', {
      setup(api) {
        api.onAfterCreateCompiler(({ compiler }) => {
          compiler.hooks.watchRun.intercept({
            register(tap) {
              if (tap.name !== 'pandamstyle-rsbuild') return tap;
              return {
                ...tap,
                fn(...args) {
                  watchCommits++;
                  if (tap.type === 'async') {
                    const callback = args.pop();
                    return tap.fn.call(this, ...args, function (...values) {
                      if (values[0]) recordFailure(values[0]);
                      return callback.apply(this, values);
                    });
                  }
                  let result;
                  try {
                    result = tap.fn.apply(this, args);
                  } catch (error) {
                    return rethrow(error);
                  }
                  return tap.type === 'promise'
                    ? result.then(undefined, rethrow)
                    : result;
                },
              };
            },
          });
          compiler.hooks.watchClose.tap('observe-watch-close', () => {
            watchCloses++;
          });
        });
      },
      wrapClose(hook, close) {
        return hook === 'onCloseBuild' ? () => held.observeClose(close) : close;
      },
    });
    const building = run.instance.build({ watch: true });
    void building.catch(() => {});
    try {
      await held.verify(async () => {
        const result = await building;
        assert.equal(
          watchCommits,
          1,
          'first PandamStyle watchRun commit reached',
        );
        assert.deepEqual(run.failures, [], 'first compilation still pending');
        return result.close();
      });
      assert.deepEqual(
        commitFailures.map(({ code }) => code),
        ['PMS_SESSION_CLOSED'],
        'PandamStyle watchRun delivered the structured close code',
      );
      assert.equal(run.failures.length, 1);
      assert.equal(run.failures[0], commitFailures[0].error);
      assert.equal(
        run.failures[0].diagnostics?.[0]?.code,
        'PMS_SESSION_CLOSED',
      );
      assert.equal(watchCloses, 1, 'Rspack watch closed once');
      assert.equal(run.compiler.watching, undefined);
      assert.deepEqual(run.warnings, []);
      outcome(
        await workspace(t, fixture).attach(),
        'owner-required',
        'owner-absent',
      );
    } finally {
      try {
        await (await building).close();
      } finally {
        run.restoreSignals();
      }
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
      const [, css] = await readMembers(fixture);
      assertFixtureDisplay(css, 'rsbuild', 'flex');
    } finally {
      run.restoreSignals();
    }
  },
);

test(
  'a designSystemFile that leaves outDir stops the build',
  linux,
  async (t) => {
    const fixture = await makeFixture(t);
    await assert.rejects(
      async () => {
        const run = await host(fixture, 'production', {
          options: { designSystemFile: '../src/design.js' },
        });
        run.restoreSignals();
        await run.instance.build();
      },
      (error) => {
        assert.deepEqual(error.diagnostics?.[0].context, {
          reason: 'path-out-of-bounds',
          field: 'designSystemFile',
        });
        return true;
      },
    );
    assert.equal(await leaseCount(fixture), 0);
  },
);
