/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

// T1.3. The coordinator traces are written independently of the lane summary.
// Sessions identify runs even when the OS recycles a supervisor PID.
async function verifyAgentReport(report, directory) {
  const read = async (file) =>
    JSON.parse(await fs.readFile(path.join(directory, file), 'utf8'));
  assert.equal(report.pass, true);
  assert.deepEqual(report, await read('report.json'));
  assert.deepEqual(
    report.rows.map(({ id, mode, status, pass }) => [id, mode, status, pass]),
    [
      ['T1.1', 'semantic-dev', 'PASS', true],
      ['T1.2', 'strict', 'PASS', true],
    ],
  );
  const [dev, { clean, unchanged }] = report.rows;
  const sessions = new Set();
  async function trace(cell, file, command) {
    const { sessionId, revision } = cell.identities;
    assert.ok(typeof sessionId === 'string' && sessionId.length > 0, file);
    assert.ok(!sessions.has(sessionId), file);
    assert.equal(revision.sessionId, sessionId, file);
    sessions.add(sessionId);
    const events = await read(file);
    const exits = events.filter(({ type }) => type === 'installed-next-exited');
    assert.equal(exits.length, 1, file);
    const [exit] = exits;
    assert.equal(exit.command, command, file);
    assert.equal(exit.exitCode, 0, file);
    assert.equal(exit.signal, null, file);
    assert.equal(exit.pid, cell.supervisorPid, file);
    assert.equal(exit.sessionId, sessionId, file);
    assert.deepEqual(exit.revision, revision, file);
    return {
      exit,
      commits: events.filter(({ type }) => type === 'semantic-committed'),
    };
  }

  const { exit, commits } = await trace(dev, 'dev/dev-events.json', 'dev');
  assert.deepEqual(exit, dev.nextExit);
  assert.equal(exit.childPid, dev.serverExit.parent);
  assert.equal(dev.serverExit.code, 0);
  assert.equal(exit.generationId, dev.generationId);
  const last = commits.at(-1);
  assert.ok(last && last.sequence < exit.sequence);
  assert.deepEqual(last.receipt.associationRevision, dev.identities.revision);
  assert.equal(last.receipt.generationId, dev.generationId);

  for (const [name, cell] of [
    ['clean', clean],
    ['unchanged', unchanged],
  ]) {
    const file = 'strict/T1.2-' + name + '-events.json';
    const build = await trace(cell, file, 'build');
    assert.equal(build.commits.length, 1, file);
    const [commit] = build.commits;
    assert.ok(commit.sequence > build.exit.sequence, file);
    assert.deepEqual(
      commit.receipt.associationRevision,
      cell.identities.revision,
      file,
    );
    assert.deepEqual(
      cell.published.association,
      cell.identities.revision,
      file,
    );
    assert.equal(
      commit.receipt.generationId,
      cell.published.generationId,
      file,
    );
    assert.equal(
      commit.receipt.artifactDigest,
      cell.published.artifactDigest,
      file,
    );
    assert.deepEqual(
      commit.receipt.artifactRevision,
      cell.published.artifactRevisionIdentity,
      file,
    );
  }
}

module.exports = { verifyAgentReport };
