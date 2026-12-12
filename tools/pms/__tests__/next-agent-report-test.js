/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { verifyAgentReport } = require('../next-agent-report');

async function replay(change) {
  const traces = {};
  const root = '/consumer';
  const runtime = '/bin/node';
  const artifactRevision = {
    projectId: root + '/strict',
    sessionId: 'clean',
    revisionId: 1,
  };
  function run(sessionId, file, command) {
    const projectId = command === 'dev' ? root + '/dev' : root + '/strict';
    const revision = { projectId, sessionId, revisionId: 1 };
    const cell = {
      identities: { projectId, sessionId, revision },
      supervisorPid: 10,
    };
    const owner = { pid: 10, projectId, sessionId, revision };
    const exit = {
      type: 'installed-next-exited',
      ...owner,
      command,
      childPid: 11,
      exitCode: 0,
      signal: null,
      sequence: 2,
    };
    const receipt = { associationRevision: revision, generationId: 1 };
    const commit = {
      type: 'semantic-committed',
      time:
        sessionId === 'clean' ? '2026-01-01T00:00:00Z' : '2026-01-01T00:01:00Z',
      ...owner,
      receipt,
      generationId: 1,
    };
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
    const complete = {
      ...owner,
      type: 'framework-build-complete',
      sequence: 1,
      preparedRevision: revision,
      authority: 'public-next-onBuildComplete',
    };
    commit.authority = 'supervisor-next-exit-zero-after-public-completion';
    commit.sequence = 3;
    traces[file] = [complete, exit, commit];
    receipt.artifactRevision = artifactRevision;
    receipt.artifactDigest = 'a'.repeat(64);
    return {
      ...cell,
      heldGenerationId: sessionId === 'clean' ? null : 1,
      published: {
        members: [
          { file: 'artifacts.json', sha256: 'b'.repeat(64), bytes: 42 },
        ],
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
    runtime,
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
    const matrix = {
      runtimeNode: 'v22.22.0',
      root,
      commands: [
        {
          label: 'selected-runtime',
          command: [runtime, '--version'],
          cwd: root,
          code: 0,
        },
      ],
    };
    const saved = JSON.parse(JSON.stringify(report));
    const launch = (label, cell, file, command) => {
      return {
        label,
        command: [runtime, '/bin/cli.js', command, '--turbopack'],
        pid: cell.supervisorPid,
        cwd: cell.identities.projectId,
        code: 0,
        signal: null,
        agentEvidenceSha256: createHash('sha256')
          .update(JSON.stringify([label, cell, traces[file]]))
          .digest('hex'),
      };
    };
    const launches = {
      'dev/report.json': {
        pass: true,
        root: dev.identities.projectId,
        commands: [
          launch('T1.1-dev', saved.rows[0], 'dev/dev-events.json', 'dev'),
        ],
      },
      'strict/report.json': {
        pass: true,
        root: clean.identities.projectId,
        commands: [
          launch('T1.2-clean', clean, 'strict/T1.2-clean-events.json', 'build'),
          launch(
            'T1.2-unchanged',
            unchanged,
            'strict/T1.2-unchanged-events.json',
            'build',
          ),
        ],
      },
    };
    change?.(saved.rows, traces, matrix, launches);
    await fs.writeFile(
      path.join(directory, 'report.json'),
      JSON.stringify(matrix),
    );
    const agent = path.join(directory, 'turbopack-agent');
    for (const [file, value] of Object.entries({
      ...traces,
      ...launches,
      'report.json': saved,
    })) {
      const target = path.join(agent, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, JSON.stringify(value));
    }
    await verifyAgentReport(saved, agent, {
      node: '22.22.0',
      consumerRoot: root,
    });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

test('T1.3 accepts three sessions even with recycled PIDs and unchanged artifacts', async () => {
  await replay();
});

test.each([
  [
    'an A/B run substituted for the rebuild even with a recycled PID',
    ([, strict], traces) => {
      const file = 'strict/T1.2-unchanged-events.json';
      const substitute = (value) =>
        JSON.parse(JSON.stringify(value).replaceAll('"rebuild"', '"ab-0"'));
      strict.unchanged = substitute(strict.unchanged);
      traces[file] = substitute(traces[file]);
    },
  ],
  [
    'a clean trace relabelled with the rebuild session and matching receipt',
    ([, strict], traces) => {
      const copy = JSON.parse(
        JSON.stringify(traces['strict/T1.2-clean-events.json']).replaceAll(
          '"clean"',
          '"rebuild"',
        ),
      );
      copy[2].receipt.artifactRevision = strict.clean.identities.revision;
      traces['strict/T1.2-unchanged-events.json'] = copy;
    },
  ],
  [
    'a different launch of the same command',
    (_, __, ___, launches) => {
      launches['strict/report.json'].commands[1].pid++;
    },
  ],
  [
    'an ambiguous launch label',
    (_, __, ___, launches) => {
      const { commands } = launches['strict/report.json'];
      commands.push(commands[0]);
    },
  ],
  [
    'an agent assertion from another build',
    ([, strict]) => {
      strict.clean.registry = false;
    },
  ],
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
      traces['strict/T1.2-clean-events.json'][1].command = 'dev';
    },
  ],
  [
    'a strict commit before exit',
    (_, traces) => {
      traces['strict/T1.2-clean-events.json'][2].sequence = 1;
    },
  ],
  [
    'a receipt from another session',
    (_, traces) => {
      traces[
        'strict/T1.2-unchanged-events.json'
      ][2].receipt.associationRevision = { sessionId: 'clean', revisionId: 1 };
    },
  ],
  [
    'another Node lane',
    (_, __, matrix) => {
      matrix.runtimeNode = 'v24.21.0';
    },
  ],
  [
    'a different selected runtime',
    (_, __, matrix) => {
      matrix.commands[0].command[0] = '/other/node';
    },
  ],
  [
    'a different consumer',
    (_, __, matrix) => {
      matrix.root = matrix.commands[0].cwd = '/other';
    },
  ],
  [
    'interchanged builds and their matching traces',
    ([, strict], traces) => {
      [strict.clean, strict.unchanged] = [strict.unchanged, strict.clean];
      const a = 'strict/T1.2-clean-events.json';
      const b = 'strict/T1.2-unchanged-events.json';
      [traces[a], traces[b]] = [traces[b], traces[a]];
    },
  ],
  [
    'a second clean build under a new session',
    ([, { unchanged }], traces) => {
      unchanged.heldGenerationId = null;
      unchanged.published.artifactRevisionIdentity =
        unchanged.identities.revision;
      traces['strict/T1.2-unchanged-events.json'][2].receipt.artifactRevision =
        unchanged.identities.revision;
    },
  ],
  [
    'a changed member in the unchanged build',
    ([, { unchanged }]) => {
      unchanged.published.members[0].bytes++;
    },
  ],
  [
    'missing framework completion',
    (_, traces) => {
      traces['strict/T1.2-clean-events.json'].shift();
    },
  ],
  [
    'a commit attributed to a different supervisor with an intact receipt',
    (_, traces) => {
      traces['strict/T1.2-clean-events.json'][2].pid++;
    },
  ],
  [
    'a framework completion from a different session',
    (_, traces) => {
      traces['strict/T1.2-unchanged-events.json'][0].sessionId = 'clean';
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
