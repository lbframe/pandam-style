/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

function evidenceDigest(label, cell, events) {
  return createHash('sha256')
    .update(JSON.stringify([label, cell, events]))
    .digest('hex');
}

// Record the exact result before it is copied into either summary. A PID
// alone cannot distinguish sequential builds when the OS reuses it.
function recordAgentCell(observation, cell, events) {
  observation.agentEvidenceSha256 = evidenceDigest(
    observation.label,
    cell,
    events,
  );
  return cell;
}

// T1.3. The coordinator traces are written independently of the lane summary.
// Sessions identify runs even when the OS recycles a supervisor PID.
async function verifyAgentReport(report, directory, { node, consumerRoot }) {
  const read = async (file) =>
    JSON.parse(await fs.readFile(path.join(directory, file), 'utf8'));
  assert.equal(report.pass, true);
  assert.deepEqual(report, await read('report.json'));
  // The matrix recorded the selected executable's version before launching
  // the agent fixtures. A copied agent directory cannot establish its lane.
  const matrix = await read('../report.json');
  assert.equal(matrix.runtimeNode, 'v' + node);
  assert.equal(matrix.root, consumerRoot);
  const selected = matrix.commands.filter(
    ({ label }) => label === 'selected-runtime',
  );
  assert.equal(selected.length, 1);
  assert.equal(selected[0].code, 0);
  assert.equal(selected[0].cwd, consumerRoot);
  assert.deepEqual(selected[0].command, [report.runtime, '--version']);
  // The default temporary consumer has already been removed by the matrix.
  const root = await fs.realpath(consumerRoot).catch((error) => {
    if (error.code === 'ENOENT') return consumerRoot;
    throw error;
  });
  assert.deepEqual(
    report.rows.map(({ id, mode, status, pass }) => [id, mode, status, pass]),
    [
      ['T1.1', 'semantic-dev', 'PASS', true],
      ['T1.2', 'strict', 'PASS', true],
    ],
  );
  const [dev, { clean, unchanged }] = report.rows;
  const sessions = new Set();
  async function trace(cell, file, command, label) {
    const { projectId, sessionId, revision } = cell.identities;
    assert.equal(path.dirname(projectId), root, file);
    assert.equal(revision.projectId, projectId, file);
    assert.ok(typeof sessionId === 'string' && sessionId.length > 0, file);
    assert.ok(!sessions.has(sessionId), file);
    assert.equal(revision.sessionId, sessionId, file);
    sessions.add(sessionId);
    const events = await read(file);
    const journal = await read(path.join(path.dirname(file), 'report.json'));
    assert.equal(journal.pass, true, file);
    assert.equal(journal.root, projectId, file);
    const matching = journal.commands.filter((entry) => entry.label === label);
    assert.equal(matching.length, 1, file);
    const [launch] = matching;
    assert.equal(launch.pid, cell.supervisorPid, file);
    assert.equal(launch.cwd, projectId, file);
    assert.equal(launch.code, 0, file);
    assert.equal(launch.signal, null, file);
    assert.equal(launch.command[0], report.runtime, file);
    assert.deepEqual(
      launch.command.slice(2, 4),
      [command, '--turbopack'],
      file,
    );
    assert.equal(
      launch.agentEvidenceSha256,
      evidenceDigest(label, cell, events),
      file,
    );
    const exits = events.filter(({ type }) => type === 'installed-next-exited');
    assert.equal(exits.length, 1, file);
    const [exit] = exits;
    assert.equal(exit.command, command, file);
    assert.equal(exit.exitCode, 0, file);
    assert.equal(exit.signal, null, file);
    function checkOwner(event) {
      assert.equal(event.pid, cell.supervisorPid, file);
      assert.equal(event.projectId, projectId, file);
      assert.equal(event.sessionId, sessionId, file);
      assert.deepEqual(event.revision, revision, file);
    }
    checkOwner(exit);
    return {
      exit,
      events,
      checkOwner,
      commits: events.filter(({ type }) => type === 'semantic-committed'),
    };
  }

  const { exit, commits, checkOwner } = await trace(
    dev,
    'dev/dev-events.json',
    'dev',
    'T1.1-dev',
  );
  assert.deepEqual(exit, dev.nextExit);
  assert.equal(exit.childPid, dev.serverExit.parent);
  assert.equal(dev.serverExit.code, 0);
  assert.equal(exit.generationId, dev.generationId);
  const last = commits.at(-1);
  assert.ok(last && last.sequence < exit.sequence);
  checkOwner(last);
  assert.deepEqual(last.receipt.associationRevision, dev.identities.revision);
  assert.equal(last.receipt.generationId, dev.generationId);

  assert.notEqual(dev.identities.projectId, clean.identities.projectId);
  assert.equal(clean.identities.projectId, unchanged.identities.projectId);
  assert.equal(clean.heldGenerationId, null);
  const first = clean.published;
  assert.ok(Number.isInteger(first.generationId) && first.generationId > 0);
  assert.ok(Array.isArray(first.members) && first.members.length > 0);
  assert.deepEqual(first.artifactRevisionIdentity, clean.identities.revision);
  assert.equal(unchanged.heldGenerationId, first.generationId);
  assert.deepEqual(unchanged.published, {
    ...first,
    association: unchanged.identities.revision,
  });

  for (const [name, cell] of [
    ['clean', clean],
    ['unchanged', unchanged],
  ]) {
    const file = 'strict/T1.2-' + name + '-events.json';
    const build = await trace(cell, file, 'build', 'T1.2-' + name);
    assert.equal(build.commits.length, 1, file);
    const [commit] = build.commits;
    const boundaries = build.events.filter(
      ({ type }) => type === 'framework-build-complete',
    );
    assert.equal(boundaries.length, 1, file);
    const [boundary] = boundaries;
    build.checkOwner(boundary);
    build.checkOwner(commit);
    assert.equal(boundary.authority, 'public-next-onBuildComplete', file);
    assert.deepEqual(boundary.preparedRevision, cell.identities.revision, file);
    assert.equal(
      commit.authority,
      'supervisor-next-exit-zero-after-public-completion',
      file,
    );
    assert.ok(boundary.sequence < build.exit.sequence, file);
    assert.ok(commit.sequence > build.exit.sequence, file);
    assert.ok(
      build.events.indexOf(boundary) < build.events.indexOf(build.exit),
      file,
    );
    assert.ok(
      build.events.indexOf(build.exit) < build.events.indexOf(commit),
      file,
    );
    assert.equal(commit.generationId, cell.published.generationId, file);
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

module.exports = { recordAgentCell, verifyAgentReport };
