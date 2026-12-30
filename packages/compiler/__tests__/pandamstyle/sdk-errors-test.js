/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// AG-13.2: every expected failure of the raw SDK carries a code, a rule and a
// context. These tests cause each one through the public session and read the
// fields, never the message.

const fs = require('fs');
const path = require('path');
const { openProject } = require('./session-helpers');
const compiler = require(
  path.resolve(
    __dirname,
    '../../../../.pms-test-support/compiler-inspection.cjs',
  ),
);

const SOURCE = path.resolve(__dirname, '../../src');
const RULES = {
  PMS_INVALID_CONFIG: 'sdk.configuration',
  PMS_INVALID_REQUEST: 'sdk.request',
  PMS_INVALID_OUTPUT: 'publication.output',
};

async function thrown(action) {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error('The call was expected to fail.');
}

async function expectRefusal(action, code, context) {
  const error = await thrown(action);
  expect(error).toBeInstanceOf(compiler.PmsError);
  expect(
    error.diagnostics.map((entry) => ({
      code: entry.code,
      severity: entry.severity,
      rule: entry.rule,
      context: entry.context,
    })),
  ).toEqual([{ code, severity: 'error', rule: RULES[code], context }]);
  return error;
}

const transaction = (baseRevision, fields = {}) => ({
  baseRevision,
  mode: 'verified-explicit',
  changed: [],
  added: [],
  removed: [],
  renamed: [],
  ...fields,
});

async function withSession(run, options = {}) {
  const fixture = openProject('valid');
  const project = fixture.openPublicSession(options);
  try {
    const { revision } = await project.initialize();
    await run(project, revision, fixture);
  } finally {
    await project.close();
    fs.rmSync(fixture.project, { recursive: true, force: true });
  }
}

describe('session configuration', () => {
  test.each([
    ['a null configuration', null, 'config', 'malformed'],
    ['a configuration that is no object', 'x', 'config', 'malformed'],
    ['roots that are no list', { roots: 'src' }, 'roots', 'malformed'],
    ['a root that is no string', { roots: [5] }, 'roots', 'malformed'],
    ['a rootDir that is no string', { rootDir: 5 }, 'rootDir', 'malformed'],
    ['an outDir that is no string', { outDir: 5 }, 'outDir', 'malformed'],
    [
      'a designSystemFile that is no string',
      { designSystemFile: 5 },
      'designSystemFile',
      'malformed',
    ],
    [
      'retention that is no object',
      { acceptedSnapshotRetention: 5 },
      'acceptedSnapshotRetention',
      'malformed',
    ],
    [
      'a retention limit that is no positive integer',
      { acceptedSnapshotRetention: { maxPins: 0 } },
      'acceptedSnapshotRetention.maxPins',
      'malformed',
    ],
  ])('refuses %s', async (_name, config, field, reason) => {
    await expectRefusal(
      () => compiler.createPublicProjectSession(config),
      'PMS_INVALID_CONFIG',
      { reason, field },
    );
  });

  test('names a root outside the project by its index, without its path', async () => {
    const fixture = openProject('valid');
    try {
      for (const root of ['../secret-root', fixture.src('generated/x')]) {
        const error = await expectRefusal(
          () => fixture.openPublicSession({ roots: ['src', root] }),
          'PMS_INVALID_CONFIG',
          { reason: 'path-out-of-bounds', field: 'roots', index: 1 },
        );
        expect(JSON.stringify(error.diagnostics)).not.toContain(root);
        expect(error.message).not.toContain(fixture.project);
      }
    } finally {
      fs.rmSync(fixture.project, { recursive: true, force: true });
    }
  });

  // #561: the module of another owner was written past its lease.
  test('refuses a designSystemFile that leaves outDir, without its path', async () => {
    const fixture = openProject('valid');
    const { project, outDir } = fixture;
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(path.join(project, 'elsewhere'));
    fs.writeFileSync(path.join(project, 'elsewhere/design.js'), 'kept');
    fs.symlinkSync('../elsewhere', path.join(outDir, 'link'), 'dir');
    fs.symlinkSync(
      '../elsewhere/design.js',
      path.join(outDir, 'linked.js'),
      'file',
    );
    const context = { reason: 'path-out-of-bounds', field: 'designSystemFile' };
    try {
      for (const designSystemFile of [
        '../elsewhere/design.js',
        'a/../../elsewhere/design.js',
        path.join(project, 'elsewhere/design.js'),
        path.join(outDir, 'design.js'),
        'link/design.js',
        'linked.js',
        '.',
        '',
      ]) {
        const error = await expectRefusal(
          () => fixture.openPublicSession({ designSystemFile }),
          'PMS_INVALID_CONFIG',
          context,
        );
        expect(JSON.stringify(error.diagnostics)).not.toContain(project);
      }
      const session = fixture.openPublicSession({
        designSystemFile: '..a/design.js',
      });
      const { revision } = await session.initialize();
      const config = { designSystemFile: '../elsewhere/design.js' };
      await expectRefusal(
        () => session.applyChanges(transaction(revision, { config })),
        'PMS_INVALID_CONFIG',
        context,
      );
      expect((await session.current()).revision).toEqual(revision);
      await session.close();
      expect(
        fs.readFileSync(path.join(project, 'elsewhere/design.js'), 'utf8'),
      ).toBe('kept');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  test('knows two kinds of publication', async () => {
    const fixture = openProject('valid');
    try {
      for (const publication of ['zz', false, ['none']])
        await expectRefusal(
          () => fixture.openPublicSession({ publication }),
          'PMS_INVALID_CONFIG',
          {
            reason: 'unknown-value',
            field: 'publication',
            admitted: ['output', 'none'],
          },
        );
    } finally {
      fs.rmSync(fixture.project, { recursive: true, force: true });
    }
  });

  test('a change of the configuration is refused before it opens a revision', async () => {
    await withSession(async (project, revision) => {
      const admitted = ['reference', 'inline'];
      const variants = [
        'session_full_publish',
        'session_incremental_publish',
        'session_incremental_publish_css',
      ];
      for (const [config, context] of [
        ['x', { reason: 'malformed', field: 'config' }],
        [{ roots: 5 }, { reason: 'malformed', field: 'roots' }],
        [
          { roots: ['..'] },
          { reason: 'path-out-of-bounds', field: 'roots', index: 0 },
        ],
        [{ outDir: 5 }, { reason: 'malformed', field: 'outDir' }],
        [{ projectId: 'z' }, { reason: 'identity-change', field: 'projectId' }],
        [
          { publication: 'none' },
          { reason: 'identity-change', field: 'publication' },
        ],
        [
          { auditPolicy: 'zz' },
          { reason: 'unknown-value', field: 'auditPolicy', admitted },
        ],
        [
          { publishVariant: 'zz' },
          {
            reason: 'unknown-value',
            field: 'publishVariant',
            admitted: variants,
          },
        ],
        [
          { publishVariant: 5 },
          { reason: 'malformed', field: 'publishVariant' },
        ],
        [
          { publishVariant: { incrementalCss: true } },
          { reason: 'incompatible-values', field: 'publishVariant' },
        ],
      ])
        await expectRefusal(
          () => project.applyChanges(transaction(revision, { config })),
          'PMS_INVALID_CONFIG',
          context,
        );
      // The session is still on the revision that the caller holds.
      expect((await project.validate(revision)).ok).toBe(true);
      await project.agentResult(revision);
      await project.compile(revision);
    });
  });
});

describe('arguments of a session method', () => {
  const apply = (field, reason, context = {}) => ({
    reason,
    operation: 'applyChanges',
    field,
    ...context,
  });

  test('applyChanges refuses each malformed transaction', async () => {
    await withSession(async (project, revision, fixture) => {
      const page = 'src/page.js';
      const source = fs.readFileSync(fixture.src(page), 'utf8');
      const overlay = { file: page, source };
      for (const [fields, context] of [
        [{ changed: undefined }, apply('changed', 'malformed')],
        [{ renamed: 'x' }, apply('renamed', 'malformed')],
        [{ mode: undefined }, apply('mode', 'malformed')],
        [
          { mode: 'zz' },
          apply('mode', 'unknown-value', {
            admitted: ['verified-explicit', 'watcher', 'full-discovery'],
          }),
        ],
        [{ added: [page, 5] }, apply('added', 'malformed', { index: 1 })],
        [{ renamed: [{}] }, apply('renamed', 'malformed', { index: 0 })],
        [
          { removed: ['../x.js'] },
          apply('removed', 'path-out-of-bounds', { index: 0 }),
        ],
        [
          { renamed: [{ from: page, to: '../x.js' }] },
          apply('renamed', 'path-out-of-bounds', { index: 0 }),
        ],
        [{ sourceOverlays: 'x' }, apply('sourceOverlays', 'malformed')],
        [
          { sourceOverlays: [null] },
          apply('sourceOverlays', 'malformed', { index: 0 }),
        ],
        [
          { sourceOverlays: [{ file: '../x.js', source }] },
          apply('sourceOverlays', 'path-out-of-bounds', { index: 0 }),
        ],
        [
          { sourceOverlays: [overlay] },
          apply('sourceOverlays', 'path-not-listed', { index: 0 }),
        ],
        [
          { changed: [page], sourceOverlays: [overlay, overlay] },
          apply('sourceOverlays', 'duplicate-path', { index: 1 }),
        ],
      ]) {
        const error = await expectRefusal(
          () => project.applyChanges(transaction(revision, fields)),
          'PMS_INVALID_REQUEST',
          context,
        );
        // Neither the path nor the source of the caller is repeated.
        expect(error.message).not.toContain('x.js');
        expect(error.message).not.toContain(source);
      }
      await expectRefusal(
        () => project.applyChanges(null),
        'PMS_INVALID_REQUEST',
        apply('changed', 'malformed'),
      );
      expect((await project.validate(revision)).ok).toBe(true);
    });
  });

  test('reads and pins refuse each malformed argument', async () => {
    await withSession(
      async (project, revision) => {
        await project.validate(revision);
        const request = (operation, field, reason = 'malformed') => ({
          reason,
          operation,
          field,
        });
        for (const [action, context] of [
          [
            () => project.readArtifact(revision, 5),
            request('readArtifact', 'moduleId'),
          ],
          [
            () => project.readArtifact(revision, '../x.js'),
            request('readArtifact', 'moduleId', 'path-out-of-bounds'),
          ],
          [
            () => project.readAcceptedArtifact(null, 'src/../x.js', ''),
            request('readAcceptedArtifact', 'moduleId'),
          ],
          [
            () => project.pinAcceptedSnapshot(revision, { owner: '' }),
            request('pinAcceptedSnapshot', 'owner'),
          ],
          [
            () => project.agentResult(revision, null),
            request('agentResult', 'options'),
          ],
          [() => project.watch(null), request('watch', 'options')],
          [
            () => compiler.createHostBridge({}),
            request('createHostBridge', 'project'),
          ],
        ])
          await expectRefusal(action, 'PMS_INVALID_REQUEST', context);
      },
      { acceptedSnapshotRetention: {} },
    );
  });

  test('candidateTokens states a missing revision and a missing design system', async () => {
    await withSession(async (project, revision) => {
      const reasonOf = async (action) =>
        (await thrown(action)).diagnostics?.map(({ code, context }) => [
          code,
          context.reason,
        ]);
      expect(await reasonOf(() => project.candidateTokens(null))).toEqual([
        ['PMS_INVALID_REVISION', 'malformed-identity'],
      ]);
      const { revision: broken } = await project.applyChanges(
        transaction(revision, { definition: { tokens: {} } }),
      );
      expect((await project.validate(broken)).ok).toBe(false);
      expect(
        await reasonOf(() => project.candidateTokens({ revision: broken })),
      ).toEqual([['PMS_INVALID_REVISION', 'design-system-unavailable']]);
    });
  });
});

describe('a failed initialize()', () => {
  async function expectKept(fixture, project, context, code) {
    const first = await expectRefusal(
      () => project.initialize(),
      code,
      context,
    );
    const revision = { projectId: 'p', sessionId: 's', revisionId: 1 };
    for (const later of [
      () => project.initialize(),
      () => project.current(),
      () => project.validate(revision),
      () => project.applyChanges(transaction(revision)),
      () => project.candidateTokens({ revision }),
      () => project.watch(),
      () => project.commitPrepared(null),
    ])
      expect((await thrown(later)).diagnostics).toEqual(first.diagnostics);
    // An explicit close changes nothing: the cause is still the answer.
    await project.close();
    expect((await thrown(() => project.current())).diagnostics).toEqual(
      first.diagnostics,
    );
    fs.rmSync(fixture.project, { recursive: true, force: true });
  }

  test('keeps a configuration refusal on later calls', async () => {
    const fixture = openProject('valid');
    await expectKept(
      fixture,
      fixture.openPublicSession({ auditPolicy: 'zz' }),
      {
        reason: 'unknown-value',
        field: 'auditPolicy',
        admitted: ['reference', 'inline'],
      },
      'PMS_INVALID_CONFIG',
    );
  });

  test('keeps the refusal of an output that another session owns', async () => {
    await withSession(async (_project, _revision, fixture) => {
      const second = fixture.openPublicSession();
      const first = await thrown(() => second.initialize());
      expect(first.diagnostics[0].context.reason).toBe('output-owned');
      expect((await thrown(() => second.current())).diagnostics).toEqual(
        first.diagnostics,
      );
    });
  });

  test.each([
    ['text that is no JSON', '{'],
    ['an unknown version', '{"transaction":{"version":9}}'],
    [
      'an unsafe path',
      JSON.stringify({
        transaction: {
          version: 1,
          strategy: 'undo',
          phase: 'ready',
          hadOutDir: true,
          newFiles: ['../x'],
          newDirectories: [],
          backupFiles: [],
        },
      }),
    ],
  ])('codes a publication journal with %s', async (_name, text) => {
    const fixture = openProject('valid');
    fs.writeFileSync(
      path.join(fixture.project, '.out.pms-state.pending.json'),
      text,
    );
    await expectKept(
      fixture,
      fixture.openPublicSession({ outDir: 'out' }),
      { reason: 'invalid-journal' },
      'PMS_INVALID_OUTPUT',
    );
  });

  test('codes an output directory that cannot be reached', async () => {
    const fixture = openProject('valid');
    fs.writeFileSync(path.join(fixture.project, 'file'), '');
    await expectKept(
      fixture,
      fixture.openPublicSession({ outDir: 'file/out' }),
      { reason: 'filesystem', filesystemCode: 'ENOTDIR' },
      'PMS_INVALID_OUTPUT',
    );
  });
});

describe('publication', () => {
  test('codes an output path that became a file', async () => {
    await withSession(async (project, revision, fixture) => {
      const { outDir } = fixture;
      fs.rmSync(outDir, { recursive: true, force: true });
      fs.writeFileSync(outDir, '');
      expect((await project.validate(revision)).ok).toBe(true);
      const error = await expectRefusal(
        () => project.compile(revision),
        'PMS_INVALID_OUTPUT',
        { reason: 'not-a-directory' },
      );
      expect(error.message).not.toContain(fixture.project);
    });
  });
});

describe('the class', () => {
  const rawSites = (file) =>
    fs
      .readFileSync(path.join(SOURCE, file), 'utf8')
      .split('\n')
      .filter((line) =>
        /throw new (?!PmsError\b|CandidateInputError\b)/.test(line),
      ).length;

  test('no public SDK module throws an uncoded error', () => {
    const files = fs
      .readdirSync(path.join(SOURCE, 'api'))
      // The CLI is not part of the SDK.
      .filter((file) => file.endsWith('.js'));
    expect(files).toContain('project.js');
    for (const file of files)
      expect([file, rawSites(path.join('api', file))]).toEqual([file, 0]);
  });

  // The inventory (AG-13.1, section 3.1) names each one and says why no input
  // reaches it. A new site is an expected error, with a code, or joins it.
  test.each([
    ['project/session/index.js', 14],
    ['project/mutations/transaction.js', 1],
    ['artifacts/publication/transaction.js', 1],
  ])('%s keeps only its listed internal errors', (file, count) => {
    expect(rawSites(file)).toBe(count);
  });
});
