/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import {
  digestCandidateBase,
  prepareCandidateChanges,
} from '../../src/project/candidate/base.js';
import {
  digestCandidateData as digest,
  hashCandidateBytes as hash,
} from '../../src/project/candidate/identity.js';
import { createCandidateReadSet } from '../../src/project/candidate/read-set.js';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';
import {
  compiler,
  emptyMutation,
  hashTree,
  openAgentProject,
  request as agentRequest,
} from './agent-helpers.js';

// The candidate worker qualifies one Node version (compiler-graph.js).
const qualifiedTest = process.version === 'v22.22.0' ? test : test.skip;
const page = 'src/page.js';
const otherSource = 'src/only-recipe.js';
const unrelated = 'personal.txt';
const userEdit = '// concurrent editor save\n';
const append = '\n// checked edit\n';

let project, scratch, journal, adapter, readDigest, replaceSource;
let candidate, readCompilerDigest, request, resolveCandidate, before, revision;

const read = (file) => fs.readFileSync(project.fixture.src(file), 'utf8');
const write = (file, text) => fs.writeFileSync(project.fixture.src(file), text);
const apply = (overrides = {}, binding = project.binding) =>
  compiler.applyCheckedCandidate(
    {
      session: project.session,
      binding,
      adapter,
      resolveCandidate,
      readCompilerDigest,
    },
    { ...request, ...overrides },
  );

beforeEach(async () => {
  project = await openAgentProject();
  revision = await project.revision();
  expect((await project.session.validate(revision)).ok).toBe(true);
  const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
  const base = await hooks.candidateBase(revision);
  before = read(page);
  const prepared = prepareCandidateChanges(base, [
    {
      kind: 'edit',
      path: page,
      expectedSha256: base.sources[page],
      edits: [{ start: before.length, end: before.length, text: append }],
    },
  ]);
  const reads = createCandidateReadSet(base, fs);
  reads.preconditions(prepared.changes);
  reads.list('src');
  // Only the retained-record boundary is a fixture. The base, read evidence,
  // capability, storage lease, and journal all come from real implementations.
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-repair-apply-'));
  journal = path.join(scratch, 'journal.json');
  const dependency = path.join(scratch, 'dependency.js');
  fs.writeFileSync(dependency, 'exports.version = 1;\n');
  readCompilerDigest = jest.fn(() => hash(fs.readFileSync(dependency)));
  const compilerDigest = readCompilerDigest();
  const baseDigest = digestCandidateBase(base, compilerDigest);
  candidate = {
    id: 'checked-candidate',
    state: 'checked',
    payload: { verdict: { complete: true, ok: true } },
    base,
    baseDigest,
    ...prepared,
    compilerDigest,
    ...reads.evidence(),
    inputDigest: digest([baseDigest, prepared.changeHash]),
  };
  readCompilerDigest.mockClear();
  resolveCandidate = jest.fn(() => candidate);
  request = {
    sequence: 1,
    candidateId: candidate.id,
    inputDigest: candidate.inputDigest,
    capability: project.binding.mintCapability({ grants: ['mutate-sources'] }),
  };
  readDigest = jest.fn((file) =>
    hash(fs.readFileSync(project.fixture.src(file))),
  );
  replaceSource = jest.fn(write);
  adapter = compiler.createSourceWriteAdapter({
    file: journal,
    scope: hash(project.fixture.project),
    writerCoverage: 'host-exclusive',
    readDigest,
    replaceSource,
  });
});

afterEach(async () => {
  await project?.close();
  if (scratch != null) fs.rmSync(scratch, { recursive: true, force: true });
});

async function refuse(reason, overrides) {
  await expect(apply(overrides)).rejects.toMatchObject({ reason });
  expect(replaceSource).not.toHaveBeenCalled();
  expect(fs.existsSync(journal)).toBe(false);
  expect(read(page)).toBe(before);
}

test.each([
  [null, 'unknown-candidate'],
  [{ state: 'created' }, 'candidate-incomplete'],
  [
    { payload: { verdict: { complete: false, ok: true } } },
    'candidate-incomplete',
  ],
  [
    { payload: { verdict: { complete: true, ok: false } } },
    'candidate-invalid',
  ],
  [{ evidenceDigest: 'wrong' }, 'candidate-mismatch'],
  [{ changes: [] }, 'invalid-changes'],
])(
  'refuses retained record override %j without mutation',
  async (override, reason) => {
    candidate = override == null ? null : { ...candidate, ...override };
    await refuse(reason);
  },
);

test('requires a capability issued for this binding and session', async () => {
  const otherBinding = await compiler.createAgentBinding({
    session: project.session,
  });
  await refuse('foreign-binding', {
    capability: otherBinding.mintCapability({ grants: ['mutate-sources'] }),
  });
  await refuse('unknown-capability', { capability: { ...request.capability } });
  await refuse('missing-grant', { capability: project.capability });
  expect(resolveCandidate).not.toHaveBeenCalled();
});

test('a binding with a bootstrap failure cannot authorize a private write', async () => {
  const failedBinding = await compiler.createAgentBinding({
    session: project.session,
    initialize: true,
  });
  const capability = failedBinding.mintCapability({
    grants: ['mutate-sources'],
  });
  await expect(apply({ capability }, failedBinding)).rejects.toMatchObject({
    reason: 'revoked',
  });
  expect(resolveCandidate).not.toHaveBeenCalled();
  expect(replaceSource).not.toHaveBeenCalled();
  expect(fs.existsSync(journal)).toBe(false);
});

test('refuses when the owner revision advances after the check', async () => {
  await project.session.applyChanges({
    ...emptyMutation(revision),
    definition: {
      ...project.definition(),
      meta: { description: 'Concurrent owner update' },
    },
  });
  await expect(apply()).rejects.toThrow('exact current');
  expect(replaceSource).not.toHaveBeenCalled();
  expect(fs.existsSync(journal)).toBe(false);
});

test('refuses a divergent base identity at the same owner revision', async () => {
  candidate.base = {
    ...candidate.base,
    definitionVersion: hash('other definition'),
  };
  candidate.baseDigest = digestCandidateBase(
    candidate.base,
    candidate.compilerDigest,
  );
  await refuse('base-diverged');
});

test('refuses a base that differs outside its declared digest', async () => {
  candidate.base = {
    ...candidate.base,
    discovery: { ...candidate.base.discovery, digest: hash('other') },
  };
  expect(digestCandidateBase(candidate.base, candidate.compilerDigest)).toBe(
    candidate.baseDigest,
  );
  await refuse('base-diverged');
});

test('a refusal leaves an earlier receipt and the sources unchanged', async () => {
  await expect(apply()).resolves.toMatchObject({ status: 'applied' });
  replaceSource.mockClear();
  const receipt = fs.readFileSync(journal, 'utf8');
  const sources = hashTree(project.fixture.src('src'));
  // The checked preimage is stale now that its own edit is on disk.
  await expect(apply({ sequence: 2 })).rejects.toMatchObject({
    reason: 'base-diverged',
    paths: [page],
  });
  expect(replaceSource).not.toHaveBeenCalled();
  expect(fs.readFileSync(journal, 'utf8')).toBe(receipt);
  expect(hashTree(project.fixture.src('src'))).toEqual(sources);
});

qualifiedTest(
  'accepts the identities and evidence of a candidate checked by the worker',
  async () => {
    let checked;
    class ObservedWorker extends Worker {
      constructor(entry, options) {
        super(entry, options);
        if (options.workerData.probe?.mode === 'project')
          this.once('message', (message) => (checked = message));
      }
    }
    await project.session[compiler.AGENT_SESSION_HOOKS].ownCandidateWorkerJobs(
      () => createCandidateWorkerJobs({ WorkerClass: ObservedWorker }),
    );
    const capability = project.binding.mintCapability({ grants: ['simulate'] });
    const send = async (operation, input) => {
      const response = await project.binding.dispatch(
        agentRequest(operation, input),
        { capability },
      );
      expect(response.outcome).toBe('success');
      return response.result;
    };
    const { changes } = candidate;
    const created = await send('candidate.create', { rev: revision, changes });
    const { candidateId, changeHash } = created.receipt;
    const { receipt, verdict } = await send('candidate.check', {
      candidateId,
      changeHash,
    });
    expect(receipt.state).toBe('checked');
    const { compilerDigest, evidenceDigest } = receipt;
    // The manager keeps its record private. Rebuild it from what the owner
    // and the worker reported, without the fixture's own evidence.
    const baseDigest = digestCandidateBase(candidate.base, compilerDigest);
    candidate = {
      id: candidateId,
      state: receipt.state,
      payload: { verdict },
      base: candidate.base,
      baseDigest,
      changes,
      changeHash,
      compilerDigest,
      // Worker messages arrive in Node's own realm, outside Jest's sandbox.
      evidence: JSON.parse(JSON.stringify(checked.projectEvidence.evidence)),
      evidenceDigest,
      inputDigest: digest([baseDigest, changeHash]),
    };
    readCompilerDigest.mockImplementation(() => checked.graphDigest);
    await expect(
      apply({ candidateId, inputDigest: candidate.inputDigest }),
    ).resolves.toMatchObject({ status: 'applied', completed: [page] });
    expect(read(page)).toBe(before + append);
  },
  60_000,
);

test('preserves a concurrent edit to another source from the checked base', async () => {
  await adapter.withExclusiveWrite(() => write(otherSource, userEdit));
  await refuse('base-diverged');
  expect(read(otherSource)).toBe(userEdit);
});

test('refuses a changed read-set listing even when all known digests match', async () => {
  await adapter.withExclusiveWrite(() => write('src/new.js', userEdit));
  await refuse('base-diverged');
  expect(read('src/new.js')).toBe(userEdit);
});

test('refuses replacement edits that differ from the checked change hash', async () => {
  candidate.changes = [
    { ...candidate.changes[0], edits: [{ start: 0, end: 0, text: userEdit }] },
  ];
  await refuse('candidate-mismatch');
});

test('refuses a request bound to the input of another check', async () => {
  await refuse('candidate-mismatch', { inputDigest: hash('another check') });
});

test.each(['stale', 'dropped'])(
  'refuses a record that is %s during the asynchronous preflight',
  async (change) => {
    const { compilerDigest } = candidate;
    readCompilerDigest.mockImplementation(async () => {
      if (change === 'stale') candidate.state = 'stale';
      else candidate = null;
      return compilerDigest;
    });
    await refuse('unknown-candidate');
  },
);

test('refuses a checked logical path that would write through an alias', async () => {
  const target = 'outside-source-roots.txt';
  await adapter.withExclusiveWrite(() => {
    fs.renameSync(project.fixture.src(page), project.fixture.src(target));
    fs.symlinkSync(`../${target}`, project.fixture.src(page));
  });
  const reads = createCandidateReadSet(candidate.base, fs);
  reads.preconditions(candidate.changes);
  Object.assign(candidate, reads.evidence());
  await refuse('unsupported-source-edit');
  expect(read(target)).toBe(before);
});

test('refuses dependencies changed after the check', async () => {
  await adapter.withExclusiveWrite(() => {
    fs.writeFileSync(
      path.join(scratch, 'dependency.js'),
      'exports.version = 2;\n',
    );
  });
  await refuse('compiler-identity-mismatch');
});

test('checks revocation again after the asynchronous preflight', async () => {
  readCompilerDigest.mockImplementation(async () => {
    await Promise.resolve();
    project.binding.dispose();
    return candidate.compilerDigest;
  });
  await refuse('revoked');
});

test('holds the storage lease through the write and replays without another candidate check or write', async () => {
  write(unrelated, 'unrelated draft');
  await adapter.withExclusiveWrite(() => write(unrelated, userEdit));
  const artifactsBefore = hashTree(project.fixture.outDir);
  const save = jest.fn(() => write(page, userEdit));
  replaceSource.mockImplementationOnce(async (file, content) => {
    await expect(adapter.withExclusiveWrite(save)).rejects.toThrow();
    write(file, content);
  });
  const result = await apply();
  expect(result).toMatchObject({ status: 'applied', completed: [page] });
  expect(save).not.toHaveBeenCalled();
  expect(read(page)).toBe(before + append);
  expect(read(unrelated)).toBe(userEdit);
  expect(hashTree(project.fixture.outDir)).toEqual(artifactsBefore);

  await adapter.withExclusiveWrite(save);
  candidate = null;
  resolveCandidate.mockClear();
  readDigest.mockClear();
  replaceSource.mockClear();
  const terminal = fs.statSync(journal, { bigint: true });
  await expect(apply({ inputDigest: hash('another check') })).resolves.toEqual({
    status: 'request-mismatch',
  });
  await expect(apply()).resolves.toEqual(result);
  expect(resolveCandidate).not.toHaveBeenCalled();
  expect(readDigest).not.toHaveBeenCalled();
  expect(replaceSource).not.toHaveBeenCalled();
  expect(fs.statSync(journal, { bigint: true }).ino).toBe(terminal.ino);
  expect(read(page)).toBe(userEdit);
  project.binding.dispose();
  await expect(apply()).rejects.toMatchObject({ reason: 'revoked' });
});
