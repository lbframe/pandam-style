/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  askForToken,
  checkExtension,
  cutLastExtension,
  definitionName,
  EXTENSION_GRANTS,
  extensionDefinition,
  extensionSource,
  readExtension,
} from '../../../tools/pms/dev-extension.mjs';
import { receiptOf, storeEntries } from '../../../tools/pms/dev-repair.mjs';
import { pandamstyle } from '../src/index.js';
import { host, makeFixture, waitFor, workspace } from './owner-fixture.mjs';

const linux = { skip: process.platform !== 'linux', timeout: 60000 };
const kinds = (run, kind) => run.events.filter((event) => event.kind === kind);

async function open(t, { grants = EXTENSION_GRANTS, mode, ...rest } = {}) {
  const fixture = await makeFixture(t);
  writeFileSync(fixture.sourceFile, extensionSource('ink'));
  const definition = path.join(fixture.root, definitionName);
  writeFileSync(definition, extensionDefinition());
  const run = await host(fixture, mode ?? 'development', {
    options: { definition: definitionName, agent: { grants } },
    ...rest,
  });
  fixture.cleanups.push(run.restoreSignals);
  // The owner decides with the grants of its host, for each client.
  const connect = () => workspace(t, fixture).dispatch;
  return { fixture, definition, run, connect };
}

const published = ({ root }) =>
  fs.readFile(path.join(root, '.pandamstyle/styles.css'), 'utf8');

// The definition alone publishes the value. A page that uses it has a rule too.
const usesFailure = /(--[\w-]+):(?:#ff0000|red)[;}][^]*\{color:var\(\1\)\}/;

test(
  'one agent asks for a token, another one extends the definition, the first one uses it',
  linux,
  async (t) => {
    const { fixture, definition, run, connect } = await open(t);
    const { server } = await run.instance.startDevServer();
    fixture.cleanups.push(() => server.close());
    await waitFor(() => kinds(run, 'settled').length, 'the first compilation');
    await delay(500);
    const consumer = connect();
    const author = connect();
    const asked = await askForToken(consumer);
    const before = kinds(run, 'revision').length;
    const input = await checkExtension(author, fixture.root, asked);
    assert.equal(kinds(run, 'revision').length, before);
    const applied = await author('extend.apply', input);
    assert.equal(applied.outcome, 'success', JSON.stringify(applied));
    const { result } = applied;
    assert.equal(result.state, 'applied');
    assert.deepEqual(result.files, [
      { path: definitionName, state: 'written' },
    ]);
    assert.deepEqual(result.revision, {
      ...asked.rev,
      revisionId: asked.rev.revisionId + 1,
    });
    assert.deepEqual(result.publication, {
      status: 'published',
      generationId: 2,
    });
    assert.equal(
      await fs.readFile(definition, 'utf8'),
      extensionDefinition(["failure: '#ff0000'", "ink: '#123456'"]),
    );
    // The watchers see the write after the operation has ended.
    await delay(1000);
    assert.equal(kinds(run, 'revision').length, before + 1);

    const read = await readExtension(consumer, asked.requestDigest);
    assert.deepEqual(read.revision, result.revision);
    writeFileSync(fixture.sourceFile, extensionSource('failure'));
    // A save can give more than one revision. A check that comes too late for
    // its revision asks for a refresh, so it starts again from the status.
    const checked = await waitFor(async () => {
      const { identities, result: status } = await consumer('session.status');
      const { revision: rev } = identities;
      if (
        status.publishedRevision?.revisionId !== rev.revisionId ||
        !usesFailure.test(await published(fixture))
      )
        return false;
      const response = await consumer('check', { rev });
      return response.outcome !== 'stale-revision' && response;
    }, 'a check of the page with the new token');
    assert.equal(checked.outcome, 'success', JSON.stringify(checked));
    assert.ok(
      checked.identities.revision.revisionId > result.revision.revisionId,
    );

    const again = await author('extend.apply', input);
    assert.deepEqual(receiptOf(again), receiptOf(applied));
    assert.deepEqual(await storeEntries(fixture.root), ['journal.json']);

    // The next save of the definition is a normal one.
    await delay(300);
    const seen = kinds(run, 'revision').length;
    writeFileSync(
      definition,
      extensionDefinition(["failure: '#00ff00'", "ink: '#123456'"]),
    );
    await waitFor(
      async () => /#00ff00|lime/.test(await published(fixture)),
      'the next save of the definition',
    );
    assert.ok(kinds(run, 'revision').length > seen);
  },
);

test(
  'a server killed during the write of the definition can start again',
  linux,
  async (t) => {
    const { fixture, definition, run, connect } = await open(t);
    const { server } = await run.instance.startDevServer();
    await waitFor(() => kinds(run, 'settled').length, 'the first compilation');
    await delay(500);
    const asked = await askForToken(connect());
    const author = connect();
    const input = await checkExtension(author, fixture.root, asked);
    assert.equal((await author('extend.apply', input)).outcome, 'success');
    await server.close();
    await cutLastExtension(fixture.root, extensionDefinition());

    const next = await host(fixture, 'development', {
      options: {
        definition: definitionName,
        agent: { grants: EXTENSION_GRANTS },
      },
    });
    fixture.cleanups.push(next.restoreSignals);
    const restarted = await next.instance.startDevServer();
    fixture.cleanups.push(() => restarted.server.close());
    await waitFor(() => kinds(next, 'settled').length, 'the compilation');
    assert.equal(await fs.readFile(definition, 'utf8'), extensionDefinition());
    assert.match(await published(fixture), /#123456/);
    assert.deepEqual(await storeEntries(fixture.root), ['journal.json']);
  },
);

test('the extension grant needs both other grants', () => {
  const grant = (...grants) => pandamstyle({ agent: { grants } });
  for (const refused of [
    ['consult', 'extend-design-system'],
    ['consult', 'simulate', 'extend-design-system'],
    ['consult', 'mutate-sources', 'extend-design-system'],
    ['simulate', 'mutate-sources', 'extend-design-system'],
  ])
    assert.throws(
      () => grant(...refused),
      (error) => error.diagnostics[0].code === 'PMS_UNSUPPORTED_FEATURE',
    );
  assert.doesNotThrow(() => grant(...EXTENSION_GRANTS));
});

test(
  'a build refuses to extend before it reads the input',
  linux,
  async (t) => {
    const denied = [];
    const { fixture, run } = await open(t, {
      mode: 'production',
      setup(api) {
        api.processAssets({ stage: 'report' }, async () => {
          const { attach, dispatch } = workspace(t, fixture);
          assert.equal((await attach()).outcome, 'success');
          for (const operation of [
            'extend.propose',
            'extend.check',
            'extend.apply',
          ])
            denied.push((await dispatch(operation, { any: 1 })).failure);
        });
      },
    });
    await run.instance.build();
    assert.deepEqual(
      denied.map(({ reason, capability }) => [reason, capability]),
      Array(3).fill(['missing-grant', 'grant:extend-design-system']),
    );
    assert.deepEqual(await storeEntries(fixture.root), []);
  },
);
