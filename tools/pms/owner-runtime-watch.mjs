/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createProjectSession } from '@pandamstyle/compiler';
import { startOwnerBridge } from '@pandamstyle/compiler/agent';
import { createWorkspaceBinding } from '@pandamstyle/compiler/agent/client';

export function ownerWatchTrace(runtime) {
  const events = [];
  return {
    record(kind, ...details) {
      events.push([kind, ...details]);
    },
    snapshot(phase) {
      for (const event of events) {
        for (const value of event.slice(1)) {
          if (typeof value !== 'string' || !path.isAbsolute(value)) continue;
          const relative = path.relative(runtime, value);
          assert.ok(
            relative === '..' || relative.startsWith('..' + path.sep),
            `${phase}: watcher observation names runtime: ${JSON.stringify(event)}`,
          );
        }
      }
      return events.map((event) => JSON.stringify(event)).sort();
    },
  };
}

async function assertEntries(runtimeDir, revision, root, host) {
  const entries = await fs.readdir(runtimeDir);
  const descriptors = await Promise.all(
    entries
      .filter((name) => name.endsWith('.json'))
      .map(async (name) => {
        const content = await fs.readFile(path.join(runtimeDir, name), 'utf8');
        return { name, descriptor: JSON.parse(content) };
      }),
  );
  const matches = descriptors.filter(
    ({ descriptor }) => descriptor.rootDir === root,
  );
  assert.equal(matches.length, 1, 'one descriptor for the project');
  const [{ name, descriptor }] = matches;
  assert.equal(descriptor.sessionId, revision.sessionId, 'descriptor session');
  assert.equal(descriptor.projectId, revision.projectId);
  assert.equal(descriptor.owner.host, host);
  const stem = name.slice(0, -'.json'.length);
  const socket = stem + '.sock';
  assert.equal(descriptor.endpoint, socket);
  const key = await fs.lstat(path.join(runtimeDir, stem + '.key'));
  assert.ok(key.isFile());
  assert.ok((await fs.lstat(path.join(runtimeDir, socket))).isSocket());
  return [name, stem + '.key', socket].sort();
}

export async function verifyRuntimeRegistration({
  runtimeDir,
  entries,
  root,
  host,
  revision,
  disabled,
  trace,
  checkHost,
}) {
  const initial = disabled
    ? []
    : await assertEntries(runtimeDir, revision, root, host);
  const phases = {};
  const sample = async (phase, expected) => {
    await delay(200);
    await checkHost();
    assert.deepEqual((await entries()).sort(), expected, phase);
    phases[phase] = trace.snapshot(phase);
  };
  await sample('commit', initial);

  const sibling = path.join(path.dirname(root), 'second-owner');
  await fs.mkdir(path.join(sibling, 'src'), { recursive: true });
  const session = createProjectSession({
    rootDir: sibling,
    projectId: 't61-second-owner',
    definition: { systemId: 't61@1', tokens: {} },
    roots: ['src'],
  });
  const client = createWorkspaceBinding({ projectDir: sibling });
  const capability = client.mintCapability({ grants: ['consult'] });
  const attach = () =>
    client.dispatch(
      {
        protocolVersion: 1,
        operation: 'session.attach',
        input: { protocolVersions: [1] },
      },
      { capability },
    );
  try {
    assert.equal((await attach()).failure?.reason, 'owner-absent');
    const second = (await session.initialize()).revision;
    const bridge = await startOwnerBridge({ session, host });
    assert.equal(bridge.started, true, JSON.stringify(bridge));
    try {
      assert.notEqual(second.sessionId, revision.sessionId);
      const attached = await attach();
      assert.equal(
        attached.outcome,
        'success',
        JSON.stringify(attached.failure),
      );
      assert.deepEqual(attached.identities.revision, second);
      const added = await assertEntries(runtimeDir, second, sibling, host);
      await sample('second owner present', [...initial, ...added].sort());
    } finally {
      await bridge.close();
    }
    const absent = await attach();
    assert.equal(absent.outcome, 'owner-required');
    assert.equal(absent.failure?.reason, 'owner-absent');
    await sample('second owner removed', initial);
  } finally {
    try {
      await session.close();
    } finally {
      await client.dispose();
    }
  }
  const lease = createHash('sha256')
    .update(path.join(sibling, '.pandamstyle'))
    .digest('hex');
  assert.ok(
    !(await fs.readFile('/proc/net/unix', 'utf8'))
      .split('\n')
      .some((line) => line.endsWith(`@pandamstyle-output-${lease}`)),
    'second owner output lease released',
  );
  assert.deepEqual(
    phases['second owner present'],
    phases.commit,
    'entry creation changed the trace',
  );
  assert.deepEqual(
    phases['second owner removed'],
    phases.commit,
    'entry removal changed the trace',
  );
  return phases;
}
