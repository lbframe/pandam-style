/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { verifyAgentReport } = require('../next-agent-report');

async function replay(change) {
  const traces = {};
  const artifactRevision = { sessionId: 'clean', revisionId: 1 };
  function run(sessionId, file, command) {
    const revision = { sessionId, revisionId: 1 };
    const cell = { identities: { sessionId, revision }, supervisorPid: 10 };
    const exit = {
      type: 'installed-next-exited',
      pid: 10,
      sessionId,
      revision,
      command,
      childPid: 11,
      exitCode: 0,
      signal: null,
      sequence: 2,
    };
    const receipt = { associationRevision: revision, generationId: 1 };
    const commit = { type: 'semantic-committed', receipt };
    if (command === 'dev') {
      exit.generationId = 1;
      commit.sequence = 1;
      traces[file] = [commit, exit];
      return {
        ...cell,
        nextExit: exit,
        generationId: 1,
        serverExit: { parent: 11, code: 0 },
      };
    }
    commit.sequence = 3;
    traces[file] = [exit, commit];
    receipt.artifactRevision = artifactRevision;
    receipt.artifactDigest = 'a'.repeat(64);
    return {
      ...cell,
      published: {
        association: revision,
        generationId: 1,
        artifactRevisionIdentity: artifactRevision,
        artifactDigest: receipt.artifactDigest,
      },
    };
  }
  const dev = run('dev', 'dev/dev-events.json', 'dev');
  const clean = run('clean', 'strict/T1.2-clean-events.json', 'build');
  const unchanged = run(
    'rebuild',
    'strict/T1.2-unchanged-events.json',
    'build',
  );
  const report = {
    pass: true,
    rows: [
      { id: 'T1.1', mode: 'semantic-dev', status: 'PASS', pass: true, ...dev },
      {
        id: 'T1.2',
        mode: 'strict',
        status: 'PASS',
        pass: true,
        clean,
        unchanged,
      },
    ],
  };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-t13-'));
  try {
    const saved = JSON.parse(JSON.stringify(report));
    change?.(saved.rows, traces);
    for (const [file, value] of Object.entries({
      ...traces,
      'report.json': saved,
    })) {
      const target = path.join(directory, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, JSON.stringify(value));
    }
    await verifyAgentReport(saved, directory);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test('T1.3 accepts three sessions even with recycled PIDs and unchanged artifacts', async () => {
  await replay();
});

test.each([
  [
    'dev evidence labelled as a build',
    ([dev, strict]) => {
      strict.clean = dev;
    },
  ],
  [
    'the same build twice',
    ([, strict]) => {
      strict.unchanged = strict.clean;
    },
  ],
  [
    'dev exit in a strict trace',
    (_, traces) => {
      traces['strict/T1.2-clean-events.json'][0].command = 'dev';
    },
  ],
  [
    'a strict commit before exit',
    (_, traces) => {
      traces['strict/T1.2-clean-events.json'][1].sequence = 1;
    },
  ],
  [
    'a receipt from another session',
    (_, traces) => {
      traces[
        'strict/T1.2-unchanged-events.json'
      ][1].receipt.associationRevision = { sessionId: 'clean', revisionId: 1 };
    },
  ],
  [
    'the wrong artifact digest',
    ([, strict]) => {
      strict.clean.published.artifactDigest = 'b'.repeat(64);
    },
  ],
])('T1.3 rejects %s', async (_, change) => {
  await expect(replay(change)).rejects.toMatchObject({ code: 'ERR_ASSERTION' });
});
