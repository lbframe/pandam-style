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

export function ownerWatchTrace(runtime, auditDir) {
  const events = [];
  return {
    record(kind, ...details) {
      events.push([kind, ...details]);
    },
    snapshot(phase, check = assert.ok) {
      for (const event of events) {
        for (const value of event.slice(1)) {
          if (typeof value !== 'string' || !path.isAbsolute(value)) continue;
          for (const [label, directory] of [
            ['runtime', runtime],
            ['audit', auditDir],
          ]) {
            if (directory == null) continue;
            const relative = path.relative(directory, value);
            check(
              relative === '..' || relative.startsWith('..' + path.sep),
              `${phase}: watcher observation names ${label}: ${JSON.stringify(event)}`,
            );
          }
        }
      }
      return events.map((event) => JSON.stringify(event)).sort();
    },
  };
}

export async function verifyMaterializedAudit({
  auditDir,
  audit,
  revision,
  generationId,
  coveredRoots,
}) {
  assert.equal(audit.outcome, 'success', JSON.stringify(audit.failure));
  assert.deepEqual(audit.identities.revision, revision);
  const receipt = audit.result;
  assert.equal(receipt.receiptKind, 'pandamstyle-audit-receipt');
  assert.equal(receipt.location, 'audit-directory');
  assert.deepEqual(receipt.revision, revision);
  assert.equal(receipt.generationId, generationId);
  const name = `coverage-rev-${revision.revisionId}.json`;
  const file = path.join(auditDir, name);
  assert.equal(receipt.path, file);
  assert.deepEqual(await fs.readdir(auditDir), [name]);
  assert.ok((await fs.lstat(file)).isFile());
  const bytes = await fs.readFile(file);
  assert.equal(bytes.length, receipt.bytes);
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    receipt.sha256,
  );
  const document = JSON.parse(bytes);
  assert.equal(document.documentKind, 'pandamstyle-coverage-report');
  assert.equal(document.revisionId, revision.revisionId);
  assert.equal(document.generationId, generationId);
  assert.deepEqual(document.coveredRoots, coveredRoots);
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
  materializeAudit,
  assertTraceEqual = assert.deepEqual,
  assertObservation,
}) {
  const initial = disabled
    ? []
    : await assertEntries(runtimeDir, revision, root, host);
  const phases = {};
  const sample = async (phase, expected) => {
    await delay(200);
    phases[phase] = trace.snapshot(phase, assertObservation);
    await checkHost(phase, phases[phase]);
    assert.deepEqual((await entries()).sort(), expected, phase);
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
      const both = [...initial, ...added].sort();
      await sample('second owner present', both);
      if (materializeAudit) {
        await materializeAudit();
        await sample('audit operation', both);
        assertTraceEqual(
          phases['audit operation'],
          phases['second owner present'],
          'audit phase changed the trace',
        );
      }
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
  assertTraceEqual(
    phases['second owner present'],
    phases.commit,
    'entry creation changed the trace',
  );
  assertTraceEqual(
    phases['second owner removed'],
    phases.commit,
    'entry removal changed the trace',
  );
  return phases;
}
