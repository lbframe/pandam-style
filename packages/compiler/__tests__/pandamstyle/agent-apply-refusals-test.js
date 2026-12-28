/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #419: the refusals of the three operations that write a checked edit, each one
 * through the operation, on the real disk store. The host is the smallest one:
 * it does what a development server does, and fails where a test says so.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { acquireProcessOutputLease } = require('../../src/api/output-lease.js');
const {
  digestCandidateData,
} = require('../../src/project/candidate/identity.js');
const {
  hasLoaderHooks,
} = require('../../src/project/candidate/loader-proof.js');
const {
  DEFINITION,
  OTHER,
  PAGE,
  UNKNOWN_ID,
  closeProjects,
  expectRefusal,
  openProject,
  pageText,
  sha256,
} = require('./agent-refusals-support.js');

jest.setTimeout(60_000);

const REPAIR = 'repair.apply';
const EXTEND = 'extend.apply';
const MIGRATE = 'migration.apply';
const qualified = hasLoaderHooks() ? describe : describe.skip;
const targetOf = (operation) => (operation === EXTEND ? DEFINITION : PAGE);

afterAll(closeProjects);

describe('#419 apply refusals from the revision of the request', () => {
  const NAMED = [REPAIR, EXTEND];
  const inputOf = (operation, rev) => ({
    rev,
    [operation === REPAIR ? 'proposalId' : 'checkId']: UNKNOWN_ID,
  });
  async function refused(operation, project, rev, ...refusal) {
    const agent = await project.bind();
    const response = await agent.call(operation, inputOf(operation, rev));
    expectRefusal(operation, response, ...refusal);
    expect(response.result).toMatchObject({ state: 'not-applied', files: [] });
  }

  test.each(NAMED)('%s: not-initialized', async (operation) => {
    const project = await openProject({ initialize: false });
    const { projectId, sessionId } = project.session;
    await refused(
      operation,
      project,
      { projectId, sessionId, revisionId: 1 },
      'invalid-input',
      'not-initialized',
      'PMS_INVALID_REVISION',
    );
  });

  test.each(NAMED)('%s: not-validated', async (operation) => {
    const project = await openProject({ validate: false });
    await refused(
      operation,
      project,
      await project.revision(),
      'invalid-input',
      'not-validated',
      'PMS_INVALID_REVISION',
    );
  });

  test.each(NAMED)('%s: design-system-unavailable', async (operation) => {
    const project = await openProject({
      definition(definition) {
        definition.tokens.colors.loop = { ref: 'colors.loop' };
        return definition;
      },
    });
    await refused(
      operation,
      project,
      await project.revision(),
      'constraint-violation',
      'design-system-unavailable',
      'PMS_INVALID_REVISION',
    );
  });

  test('extend.apply: foreign-identity', async () => {
    const project = await openProject();
    await refused(
      EXTEND,
      project,
      { ...(await project.revision()), sessionId: UNKNOWN_ID },
      'invalid-input',
      'foreign-identity',
      'PMS_INVALID_REVISION',
    );
  });

  test('extend.apply: source-apply-unavailable', async () => {
    const project = await openProject();
    const agent = await project.bind({ applySources: undefined });
    expectRefusal(
      EXTEND,
      await agent.call(EXTEND, inputOf(EXTEND, await project.revision())),
      'unsupported-capability',
      'source-apply-unavailable',
    );
  });
});

qualified.each([[REPAIR], [EXTEND], [MIGRATE]])(
  '#419 apply refusals of a checked edit: %s',
  (operation) => {
    let project;
    let agent;
    let input;
    const target = targetOf(operation);
    beforeAll(async () => {
      project = await openProject();
      agent = await project.bind();
      input = await agent.inputs[operation]();
    });
    afterEach(() => {
      for (const name of Object.keys(project.host.at))
        delete project.host.at[name];
    });

    /**
     * Refuses the same request each time, and leaves the file as it is. `undo`
     * ends the state that a test made, before anything is judged.
     */
    async function refused(undo, ...refusal) {
      const before = project.read(target);
      const response = await agent.call(operation, input);
      await undo();
      expectRefusal(operation, response, ...refusal);
      expect(response.result.state).toBe('not-applied');
      expect(project.read(target)).toBe(before);
      return response;
    }

    test('compiler-identity-mismatch', async () => {
      // A check of a candidate has the only worker, so nobody can read which
      // compiler runs now.
      const running = agent.call(
        'candidate.check',
        await agent.inputs['candidate.check'](),
      );
      await refused(
        () => running,
        'stale-revision',
        'compiler-identity-mismatch',
      );
    });

    test('unsupported-source-edit', async () => {
      // Another name of the file would keep the old text.
      const second = project.at('second-name');
      fs.linkSync(project.at(target), second);
      await refused(
        () => fs.unlinkSync(second),
        'constraint-violation',
        'unsupported-source-edit',
      );
    });

    test('source-store-failed', async () => {
      const directory = project.store;
      fs.rmSync(directory, { recursive: true, force: true });
      fs.writeFileSync(directory, '');
      await refused(
        () => fs.unlinkSync(directory),
        'internal-error',
        'source-store-failed',
      );
    });

    test('writer-busy', async () => {
      const journal = path.join(project.store, 'journal.json');
      const lease = await acquireProcessOutputLease(
        `source-journal\0${journal}`,
      );
      await refused(() => lease.release(), 'limit-exceeded', 'writer-busy');
    });

    test('source-store-timeout, from an injected reader that never answers', async () => {
      const manager = project.hooks.candidateRetained((value) => value);
      const { readCompilerIdentity } = manager;
      manager.readCompilerIdentity = () => new Promise(() => {});
      const { setTimeout: wait } = globalThis;
      const clock = jest
        .spyOn(globalThis, 'setTimeout')
        .mockImplementation((run, ms, ...rest) =>
          wait(run, ms === 60_000 ? 0 : ms, ...rest),
        );
      await refused(
        () => {
          clock.mockRestore();
          manager.readCompilerIdentity = readCompilerIdentity;
        },
        'limit-exceeded',
        'source-store-timeout',
      );
    });

    test('host-unavailable', async () => {
      project.host.at.start = () => {
        throw new Error('the host is not ready');
      };
      await refused(() => {}, 'internal-error', 'host-unavailable');
    });

    test('journal-invalid', async () => {
      fs.mkdirSync(project.store, { mode: 0o700, recursive: true });
      const journal = path.join(project.store, 'journal.json');
      fs.writeFileSync(journal, '{');
      await refused(
        () => fs.unlinkSync(journal),
        'constraint-violation',
        'journal-invalid',
      );
    });

    test('recovery-required', async () => {
      // An owner that died after it wrote its intent, and before the file.
      const text = project.read(target);
      const digest = (value) => digestCandidateData([value]);
      fs.mkdirSync(project.store, { mode: 0o700, recursive: true });
      fs.writeFileSync(
        path.join(project.store, 'journal.json'),
        JSON.stringify({
          version: 1,
          scope: digestCandidateData(['pandamstyle-source', project.root]),
          sequence: 1,
          requestDigest: digest('the request of another owner'),
          entries: [
            { path: target, before: digest(text), after: digest('after') },
          ],
          completed: 0,
          checkedCandidate: true,
          origin: { sessionId: UNKNOWN_ID, bindingId: UNKNOWN_ID },
          phase: 'writing',
        }),
      );
      const { result } = await refused(
        () => {},
        'constraint-violation',
        'recovery-required',
      );
      expect(result.previous.files).toEqual([
        { path: target, state: 'changed' },
      ]);
    });

    describe('after the write began', () => {
      /** Applies a new checked edit, then puts the files and the owner back. */
      async function applied(prepare, ...refusal) {
        const files = [DEFINITION, PAGE, OTHER].map((name) => [
          name,
          project.read(name),
        ]);
        const request = await agent.inputs[operation]();
        const undo = prepare();
        const response = await agent.call(operation, request);
        undo?.();
        const written = project.read(target);
        for (const [name, text] of files) project.write(name, text);
        await project.session.validate(await project.advance());
        expectRefusal(operation, response, ...refusal);
        return { written, result: response.result };
      }

      test('conflict', async () => {
        const { written, result } = await applied(
          () => {
            // Another program saves the file between the last look and the link.
            const { linkSync } = fs;
            const link = jest
              .spyOn(fs, 'linkSync')
              .mockImplementation((...args) => {
                link.mockRestore();
                project.write(target, '// mine\n');
                return linkSync(...args);
              });
            return () => link.mockRestore();
          },
          'constraint-violation',
          'conflict',
        );
        expect(result.state).toBe('not-applied');
        expect(written).toBe('// mine\n');
      });

      test('revision-invalid', async () => {
        const { result } = await applied(
          () => {
            project.host.at.written = () =>
              project.write(OTHER, pageText.replace('absent', 'never'));
          },
          'constraint-violation',
          'revision-invalid',
        );
        expect(result).toMatchObject({
          state: 'applied',
          verdict: { ok: false },
        });
      });

      test('not-published', async () => {
        const { result } = await applied(
          () => {
            project.host.at.unpublished = true;
          },
          'constraint-violation',
          'not-published',
        );
        expect(result).toMatchObject({
          state: 'applied',
          verdict: { ok: true },
          publication: { status: 'not-published' },
        });
      });

      test('publication-not-observed', async () => {
        const { result } = await applied(
          () => {
            project.host.at.written = () => {
              throw new Error('the host stopped');
            };
          },
          'constraint-violation',
          'publication-not-observed',
        );
        expect(result.state).toBe('applied');
      });
    });
  },
);

qualified('#419 apply refusals of one operation', () => {
  test('repair.apply: candidate-invalid', async () => {
    // The repair of the page is kept, while another page stays refused.
    const project = await openProject({
      files: { [OTHER]: pageText.replace('button =', 'second =') },
    });
    const agent = await project.bind();
    const rev = await project.revision();
    const { page } = await agent.success('repair.propose', {
      rev,
      diagnostics: [0, 1],
    });
    const { diagnostic, alternatives } = page.records[0];
    const [{ alternativeId, changeHash }] = alternatives.entries;
    const simulated = await agent.call('repair.simulate', {
      rev,
      selection: { diagnostic, alternativeId },
      changeHash,
    });
    const { proposalId } = simulated.result;
    expect(proposalId).not.toBeNull();
    const response = await agent.call(REPAIR, { rev, proposalId });
    expectRefusal(
      REPAIR,
      response,
      'constraint-violation',
      'candidate-invalid',
    );
    expect(response.result.state).toBe('not-applied');
  });

  test('migration.apply: outside-source-roots', async () => {
    // The owner reads this file for an import, and its roots do not hold it.
    const project = await openProject({
      files: {
        'outside.js': "export const outside = 'old';\n",
        [OTHER]: "export * from '../outside.js';\n",
      },
    });
    const agent = await project.bind();
    const plan = await agent.inputs['migration.plan']();
    const outside = project.read('outside.js');
    const { planId, planDigest } = await agent.success('migration.plan', {
      ...plan,
      scope: [PAGE, 'outside.js'],
      changes: [
        ...plan.changes,
        {
          path: 'outside.js',
          expectedSha256: sha256(outside),
          edits: [{ start: 0, end: 0, text: '// new\n' }],
        },
      ],
    });
    const response = await agent.call(MIGRATE, {
      planId,
      planDigest,
      scope: [PAGE, 'outside.js'],
    });
    expectRefusal(
      MIGRATE,
      response,
      'constraint-violation',
      'outside-source-roots',
    );
    expect(project.read('outside.js')).toBe(outside);
  });
});

qualified('#419 effects of an apply on the publication tickets', () => {
  test.each([EXTEND, MIGRATE])(
    '%s: revokes the ticket of the revision that it replaces',
    async (operation) => {
      // Only a valid revision has a ticket. The page and the new value of the
      // definition do not depend on each other here.
      const project = await openProject({
        files: { [PAGE]: pageText.replace('absent', 'plain') },
      });
      const { session } = project;
      const agent = await project.bind();
      const input = await agent.inputs[operation](
        "tone: 'plain'",
        "tone: 'loud'",
      );
      const ticket = await session.preparePublication(await project.revision());
      await agent.success(operation, input);
      expect(await session.abortPrepared(ticket)).toBe(false);
      await expect(session.commitPrepared(ticket)).rejects.toMatchObject({
        diagnostics: [expect.objectContaining({ code: 'PMS_STALE_REVISION' })],
      });
    },
  );
});
