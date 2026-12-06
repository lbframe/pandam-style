/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareCandidateChanges } from '../../src/project/candidate/base.js';
import {
  digestCandidateData as digest,
  hashCandidateBytes as hash,
} from '../../src/project/candidate/identity.js';
import { createCandidateReadSet } from '../../src/project/candidate/read-set.js';
import {
  compiler,
  emptyMutation,
  hashTree,
  openAgentProject,
} from './agent-helpers.js';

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
  const baseDigest = digest(base);
  const compilerDigest = readCompilerDigest();
  candidate = {
    id: 'checked-candidate',
    state: 'checked',
    payload: { verdict: { complete: true, ok: true } },
    base,
    baseDigest,
    ...prepared,
    compilerDigest,
    ...reads.evidence(),
    inputDigest: digest([baseDigest, prepared.changeHash, compilerDigest]),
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
  candidate.baseDigest = digest(candidate.base);
  await refuse('base-diverged');
});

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
