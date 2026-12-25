/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import { observe, sha256 } from './agent-audit-support.js';
import {
  compiler,
  emptyMutation,
  openAgentProject,
  request,
} from './agent-helpers.js';

jest.setTimeout(60_000);

const qualifiedTest = process.version === 'v22.22.0' ? test : test.skip;
const page = 'src/page.js';

async function bind(project, candidateLimits) {
  const binding = await compiler.createAgentBinding({
    session: project.session,
    candidateLimits,
  });
  const capability = binding.mintCapability({ grants: ['simulate'] });
  return {
    dispose: () => binding.dispose(),
    dispatch: (action, input, options = {}) =>
      binding.dispatch(request(`candidate.${action}`, input), {
        capability,
        ...options,
      }),
  };
}

function sourceEdit(project, text = 'spacing.md') {
  const source = fs.readFileSync(project.fixture.src(page), 'utf8');
  const start = source.indexOf('spacing.sm');
  expect(start).toBeGreaterThan(0);
  return {
    kind: 'edit',
    path: page,
    expectedSha256: sha256(source),
    edits: [{ start, end: start + 'spacing.sm'.length, text }],
  };
}

async function create(dispatch, rev, changes) {
  const response = await dispatch('create', { rev, changes });
  expect(response).toMatchObject({
    outcome: 'success',
    result: {
      receipt: {
        state: 'created',
        base: {
          revision: rev,
          designSystem: { registryDigest: null },
          baseDigest: null,
        },
        compilerDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        inputDigest: null,
      },
    },
  });
  const { candidateId, changeHash } = response.result.receipt;
  return { candidateId, changeHash };
}

qualifiedTest(
  'success, compiler rejection and both forms of cancellation preserve the active revision and ticket',
  async () => {
    const project = await openAgentProject();
    const { dispatch } = await bind(project);
    const rev = await project.revision();
    const onRevision = jest.fn();
    const onError = jest.fn();
    const watcher = await project.session.watch({ onRevision, onError });
    try {
      expect(await project.session.validate(rev)).toMatchObject({ ok: true });
      const ticket = await project.session.preparePublication(rev);
      const before = await observe(project, rev);
      const edit = sourceEdit(project);
      expect(
        await project.dispatch('candidate.create', { rev, changes: [edit] }),
      ).toMatchObject({
        outcome: 'denied-access',
        failure: { reason: 'missing-grant' },
      });
      const good = await create(dispatch, rev, [edit]);
      expect(
        await dispatch('check', { ...good, changeHash: '0'.repeat(64) }),
      ).toMatchObject({
        failure: { reason: 'change-mismatch' },
      });
      const checked = await dispatch('check', good);
      expect(checked).toMatchObject({
        outcome: 'success',
        identities: { revision: rev },
        result: {
          receipt: {
            ...good,
            state: 'checked',
            evidenceDigest: expect.any(String),
            payloadDigest: expect.any(String),
          },
          verdict: { ok: true, complete: true },
          counts: { unconsumedChanges: 0 },
        },
      });
      const files = await dispatch('read', {
        candidateId: good.candidateId,
        part: 'modules',
      });
      expect(files.result.records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: page,
            codeSha256: expect.any(String),
          }),
        ]),
      );
      const artifacts = await dispatch('read', {
        candidateId: good.candidateId,
        part: 'artifact',
      });
      expect(artifacts.result.records).toEqual(
        expect.arrayContaining([{ kind: 'css', bytes: null, sha256: null }]),
      );
      expect(await dispatch('check', good)).toMatchObject({
        failure: { reason: 'already-checked' },
      });
      expect(await observe(project, rev)).toEqual(before);

      const invalid = await create(dispatch, rev, [
        sourceEdit(project, 'spacing.unknown'),
      ]);
      expect(await dispatch('check', invalid)).toMatchObject({
        outcome: 'constraint-violation',
        failure: { reason: 'candidate-invalid' },
        result: {
          verdict: { ok: false, complete: true },
          receipt: { state: 'checked' },
        },
      });
      const diagnostics = await dispatch('read', {
        candidateId: invalid.candidateId,
        part: 'diagnostics',
      });
      expect(diagnostics.result.records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'PMS_UNKNOWN_TOKEN',
            source: expect.objectContaining({ file: page }),
          }),
        ]),
      );
      expect(JSON.stringify(diagnostics.result.records)).not.toContain(
        project.fixture.project,
      );
      expect(await observe(project, rev)).toEqual(before);

      const cancelled = await create(dispatch, rev, [edit]);
      expect(cancelled.changeHash).toBe(good.changeHash);
      const pending = dispatch('check', cancelled);
      expect(
        await dispatch('read', {
          candidateId: cancelled.candidateId,
          part: 'summary',
        }),
      ).toMatchObject({
        result: { receipt: { state: 'checking' }, verdict: null },
      });
      expect(await dispatch('check', cancelled)).toMatchObject({
        outcome: 'limit-exceeded',
        failure: { reason: 'check-concurrency' },
      });
      expect(
        await dispatch('cancel', { candidateId: cancelled.candidateId }),
      ).toMatchObject({ result: { state: 'created' } });
      expect(await pending).toMatchObject({
        outcome: 'cancelled',
        failure: { reason: 'cancelled' },
      });
      const controller = new AbortController();
      const withSignal = dispatch('check', cancelled, {
        signal: controller.signal,
      });
      expect(
        await dispatch('read', {
          candidateId: cancelled.candidateId,
          part: 'summary',
        }),
      ).toMatchObject({
        result: { receipt: { state: 'checking' } },
      });
      controller.abort();
      expect(await withSignal).toMatchObject({ outcome: 'cancelled' });
      expect(
        await dispatch('discard', { candidateId: cancelled.candidateId }),
      ).toMatchObject({ result: { discarded: true } });
      expect(
        await dispatch('read', {
          candidateId: cancelled.candidateId,
          part: 'summary',
        }),
      ).toMatchObject({
        failure: { reason: 'unknown-candidate' },
      });
      expect(await observe(project, rev)).toEqual(before);
      expect(onRevision).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect((await project.session.commitPrepared(ticket)).revision).toEqual(
        rev,
      );
    } finally {
      watcher.close();
      await project.close();
    }
  },
);

qualifiedTest(
  'definition advances invalidate retained results and unreported dependency drift never gets a verdict',
  async () => {
    const project = await openAgentProject();
    const { dispatch } = await bind(project);
    const rev = await project.revision();
    const dependency = project.fixture.src('src/barrel.js');
    const original = fs.readFileSync(dependency, 'utf8');
    try {
      await project.session.validate(rev);
      const edit = sourceEdit(project);
      const staleDisk = await create(dispatch, rev, [edit]);
      fs.writeFileSync(dependency, original + '\nexport const other = true;');
      expect(await dispatch('check', staleDisk)).toMatchObject({
        outcome: 'stale-revision',
        failure: { reason: 'base-diverged' },
        result: { verdict: null, receipt: { state: 'stale' } },
      });
      expect(await project.revision()).toEqual(rev);
      fs.writeFileSync(dependency, original);

      const added = project.fixture.src('src/uncaptured.ts');
      const incomplete = await create(dispatch, rev, [edit]);
      fs.writeFileSync(added, 'export const added: number = 1;');
      try {
        expect(await dispatch('check', incomplete)).toMatchObject({
          outcome: 'constraint-violation',
          failure: { reason: 'candidate-incomplete' },
          result: { verdict: { complete: false }, counts: { undeclared: 1 } },
        });
      } finally {
        fs.unlinkSync(added);
      }
      const goingStale = await create(dispatch, rev, [edit]);
      const pending = dispatch('check', goingStale);
      const next = await project.session.applyChanges({
        ...emptyMutation(rev),
        definition: {
          ...project.definition(),
          meta: { description: 'Owner advanced.' },
        },
      });
      expect(await pending).toMatchObject({
        outcome: 'stale-revision',
        failure: { reason: 'base-revision-advanced' },
        identities: { revision: next.revision },
      });
      expect(
        await dispatch('read', {
          candidateId: incomplete.candidateId,
          part: 'summary',
        }),
      ).toMatchObject({
        outcome: 'success',
        result: { receipt: { state: 'stale' }, verdict: { complete: false } },
      });
      await project.session.validate(next.revision);
      const fresh = await create(dispatch, next.revision, [edit]);
      expect(await dispatch('check', fresh)).toMatchObject({
        outcome: 'success',
      });
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'server budgets and owner shutdown bound candidate jobs and retained handles',
  async () => {
    const project = await openAgentProject();
    const { dispatch } = await bind(project, { capacity: 2 });
    const rev = await project.revision();
    try {
      await project.session.validate(rev);
      const changes = [sourceEdit(project)];
      const first = await create(dispatch, rev, changes);
      const outsider = await bind(project, { capacity: 4 });
      expect(
        await outsider.dispatch('read', {
          candidateId: first.candidateId,
          part: 'summary',
        }),
      ).toMatchObject({
        failure: { reason: 'unknown-candidate' },
      });
      await create(outsider.dispatch, rev, changes);
      expect(await outsider.dispatch('create', { rev, changes })).toMatchObject(
        {
          outcome: 'limit-exceeded',
          failure: { reason: 'candidate-capacity', retry: 'same-request' },
        },
      );
      await outsider.dispose();
      const pending = dispatch('check', first);
      expect(
        await dispatch('read', {
          candidateId: first.candidateId,
          part: 'summary',
        }),
      ).toMatchObject({
        result: { receipt: { state: 'checking' } },
      });
      await project.close();
      expect(await pending).toMatchObject({
        outcome: 'stale-revision',
        failure: { reason: 'session-closed' },
      });
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'rebinding applies the new worker timeout and timed-out declarations release their slot',
  async () => {
    const project = await openAgentProject();
    const rev = await project.revision();
    try {
      await project.session.validate(rev);
      const changes = [sourceEdit(project)];
      const first = await bind(project);
      await create(first.dispatch, rev, changes);
      await first.dispose();

      const { dispatch } = await bind(project, { capacity: 1, timeoutMs: 1 });
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(await dispatch('create', { rev, changes })).toMatchObject({
          outcome: 'limit-exceeded',
          failure: { reason: 'time-limit', retry: 'never' },
          result: null,
        });
      }
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'the worker refuses an oversized result before delivery',
  async () => {
    const project = await openAgentProject();
    const { dispatch } = await bind(project, { resultBytes: 32 });
    const rev = await project.revision();
    try {
      await project.session.validate(rev);
      const candidate = await create(dispatch, rev, [sourceEdit(project)]);
      expect(await dispatch('check', candidate)).toMatchObject({
        outcome: 'limit-exceeded',
        failure: { reason: 'result-limit' },
        result: {
          receipt: { state: 'failed', payloadDigest: null },
          verdict: null,
        },
      });
      expect(
        await dispatch('read', {
          candidateId: candidate.candidateId,
          part: 'modules',
        }),
      ).toMatchObject({
        failure: { reason: 'no-result' },
      });
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'binding disposal releases an in-flight declaration and discard waits for a check',
  async () => {
    const project = await openAgentProject();
    const first = await bind(project, { capacity: 1 });
    const rev = await project.revision();
    try {
      await project.session.validate(rev);
      const changes = [sourceEdit(project)];
      const declaring = first.dispatch('create', { rev, changes });
      await project.session.current();
      await first.dispose();
      expect(await declaring).toMatchObject({
        outcome: 'stale-revision',
        failure: { reason: 'session-closed' },
      });

      const { dispatch } = await bind(project);
      const candidate = await create(dispatch, rev, changes);
      const running = dispatch('check', candidate);
      expect(
        await dispatch('read', {
          candidateId: candidate.candidateId,
          part: 'summary',
        }),
      ).toMatchObject({
        result: { receipt: { state: 'checking' } },
      });
      const cancelling = dispatch('cancel', {
        candidateId: candidate.candidateId,
      });
      expect(
        await dispatch('discard', { candidateId: candidate.candidateId }),
      ).toMatchObject({
        outcome: 'success',
        result: { discarded: true },
      });
      expect(await cancelling).toMatchObject({
        failure: { reason: 'unknown-candidate' },
      });
      expect(await running).toMatchObject({ outcome: 'cancelled' });
      expect(await dispatch('check', candidate)).toMatchObject({
        failure: { reason: 'unknown-candidate' },
      });
      expect(await project.revision()).toEqual(rev);
      await create(dispatch, rev, changes);
    } finally {
      await project.close();
    }
  },
);
