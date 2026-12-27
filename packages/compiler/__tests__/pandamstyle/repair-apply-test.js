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
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';
import { createCandidateReadSet } from '../../src/project/candidate/read-set.js';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';
import {
  compiler,
  emptyMutation,
  hashTree,
  openAgentProject,
  request as agentRequest,
} from './agent-helpers.js';

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const page = 'src/page.js';
const otherSource = 'src/only-recipe.js';
const unrelated = 'personal.txt';
const userEdit = '// concurrent editor save\n';
const append = '\n// checked edit\n';

let project, scratch, journal, adapter, readDigest, replaceSource;
let candidate, readCompilerDigest, request, resolveCandidate, before, revision;

const read = (file) => fs.readFileSync(project.fixture.src(file), 'utf8');
const write = (file, text) => fs.writeFileSync(project.fixture.src(file), text);
const apply = (
  overrides = {},
  binding = project.binding,
  session = project.session,
) =>
  compiler.applyCheckedCandidate(
    {
      session,
      binding,
      adapter,
      resolveCandidate,
      readCompilerDigest,
    },
    { ...request, ...overrides },
  );

const edited = (...edits) => ({
  kind: 'edit',
  path: page,
  expectedSha256: hash(before),
  edits,
});

// Only the retained-record boundary is a fixture. The base, read evidence,
// capability, storage lease, and journal all come from real implementations.
async function retain(changes) {
  revision = await project.revision();
  expect((await project.session.validate(revision)).ok).toBe(true);
  const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
  const base = await hooks.candidateBase(revision);
  const prepared = prepareCandidateChanges(base, changes);
  const reads = createCandidateReadSet(base, fs);
  for (const change of prepared.changes) reads.observe(change.path);
  reads.list('src');
  const compilerDigest = readCompilerDigest();
  const baseDigest = digestCandidateBase(base, compilerDigest);
  const payload = { verdict: { complete: true, ok: true } };
  candidate = {
    id: 'checked-candidate',
    scope: compiler.candidateScopeOf(project.binding),
    state: 'checked',
    payload,
    payloadDigest: digest(payload),
    base,
    baseDigest,
    ...prepared,
    compilerDigest,
    ...reads.evidence(),
    inputDigest: digest([baseDigest, prepared.changeHash]),
  };
  readCompilerDigest.mockClear();
  request = {
    sequence: 1,
    candidateId: candidate.id,
    inputDigest: candidate.inputDigest,
    capability: project.binding.mintCapability({ grants: ['mutate-sources'] }),
  };
}

async function open(options) {
  project = await openAgentProject('valid', options);
  before = read(page);
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-repair-apply-'));
  journal = path.join(scratch, 'journal.json');
  const dependency = path.join(scratch, 'dependency.js');
  fs.writeFileSync(dependency, 'exports.version = 1;\n');
  readCompilerDigest = jest.fn(() => hash(fs.readFileSync(dependency)));
  resolveCandidate = jest.fn(() => candidate);
  readDigest = jest.fn((file) =>
    hash(fs.readFileSync(project.fixture.src(file))),
  );
  replaceSource = jest.fn(write);
  adapter = compiler.createSourceWriteAdapter({
    file: journal,
    scope: hash(project.fixture.project),
    writerCoverage: 'host-exclusive',
    readDigest,
    identifySource: (file) =>
      String(fs.statSync(project.fixture.src(file), { bigint: true }).ino),
    replaceSource,
  });
  await retain([
    edited({ start: before.length, end: before.length, text: append }),
  ]);
}

async function close() {
  await project?.close();
  if (scratch != null) fs.rmSync(scratch, { recursive: true, force: true });
  project = scratch = null;
}

async function reopen(prepare) {
  await close();
  await open({ prepare });
}

beforeEach(() => open());
afterEach(close);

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
  // The retained verdict must be the one the owner digested when it settled.
  [
    { payloadDigest: digest({ verdict: { complete: true, ok: false } }) },
    'candidate-mismatch',
  ],
  [{ scope: {} }, 'unknown-candidate'],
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
  // Authority comes first: a caller without it learns nothing about its input.
  await refuse('missing-grant', {
    capability: project.capability,
    candidateId: '',
  });
  expect(resolveCandidate).not.toHaveBeenCalled();
});

test('a binding cannot authorize a write through another session', async () => {
  const other = await openAgentProject();
  try {
    await expect(
      apply({}, project.binding, other.session),
    ).rejects.toMatchObject({ reason: 'foreign-binding' });
    expect(resolveCandidate).not.toHaveBeenCalled();
    expect(replaceSource).not.toHaveBeenCalled();
    expect(fs.existsSync(journal)).toBe(false);
  } finally {
    await other.close();
  }
});

const smile = '\u{1f600}';
const [high, low] = [smile[0], smile[1]];
const withSmile = (fixture) =>
  fs.appendFileSync(fixture.src(page), `// ${smile}\n`);

test.each([
  ['a lone high half', (at) => [{ start: at, end: at, text: high }]],
  ['a lone low half', (at) => [{ start: at, end: at, text: low }]],
  [
    'a pair in the wrong order',
    (at) => [{ start: at, end: at, text: low + high }],
  ],
  ['a deleted high half', (at) => [{ start: at, end: at + 1, text: '' }]],
  ['a deleted low half', (at) => [{ start: at + 1, end: at + 2, text: '' }]],
  ['text inside a pair', (at) => [{ start: at + 1, end: at + 1, text: 'x' }]],
])(
  'refuses %s, which UTF-8 cannot represent, before the journal starts',
  async (_label, edits) => {
    await reopen(withSmile);
    await retain([edited(...edits(before.indexOf(smile)))]);
    await refuse('invalid-edits');
  },
);

test('writes the exact bytes of edits that only together form a pair', async () => {
  await reopen(withSmile);
  const at = before.indexOf(smile);
  await retain([
    edited(
      { start: at + 1, end: at + 2, text: '\ude01' },
      { start: at + 2, end: at + 2, text: high },
      { start: at + 2, end: at + 2, text: low },
    ),
  ]);
  await expect(apply()).resolves.toMatchObject({ status: 'applied' });
  const after = before.replace(smile, `\u{1f601}${smile}`);
  expect(fs.readFileSync(project.fixture.src(page))).toEqual(
    Buffer.from(after),
  );
  expect(JSON.parse(fs.readFileSync(journal, 'utf8')).entries[0].after).toBe(
    hash(fs.readFileSync(project.fixture.src(page))),
  );
});

test('refuses a source whose bytes are not UTF-8', async () => {
  await reopen((fixture) =>
    fs.appendFileSync(fixture.src(page), Buffer.from([0x2f, 0x2f, 0xff, 0x0a])),
  );
  const bytes = fs.readFileSync(project.fixture.src(page));
  await refuse('base-diverged');
  expect(fs.readFileSync(project.fixture.src(page))).toEqual(bytes);
});

test('refuses to write a host overlay over the text on disk', async () => {
  const text = `${before}// unsaved\n`;
  await project.session.applyChanges({
    ...emptyMutation(revision),
    mode: 'verified-explicit',
    changed: [page],
    sourceOverlays: [{ file: page, source: text }],
  });
  await retain([
    {
      ...edited({ start: 0, end: 0, text: append }),
      expectedSha256: hash(text),
    },
  ]);
  expect(candidate.base.hostSourceOverlays).toEqual({ [page]: text });
  await refuse('unsupported-source-edit');
});

test.each([
  ['create', () => ({ kind: 'create', path: 'src/new.js', text: append })],
  [
    'delete',
    () => ({ kind: 'delete', path: page, expectedSha256: hash(before) }),
  ],
])('refuses a checked %s', async (_kind, change) => {
  await retain([change()]);
  await refuse('unsupported-source-edit');
  expect(readDigest).not.toHaveBeenCalled();
  expect(fs.existsSync(project.fixture.src('src/new.js'))).toBe(false);
});

test('states why a checked change set does not fit the journal', async () => {
  await retain([edited({ start: 0, end: 0, text: '' })]);
  await refuse('unsupported-source-edit');
  const names = Array.from({ length: 33 }, (_, i) => `src/many-${i}.js`);
  await reopen((fixture) => {
    for (const name of names) fs.writeFileSync(fixture.src(name), userEdit);
  });
  await retain(
    names.map((name) => ({
      kind: 'edit',
      path: name,
      expectedSha256: hash(userEdit),
      edits: [{ start: 0, end: 0, text: append }],
    })),
  );
  await refuse('unsupported-source-edit');
});

test('a capability revoked after the first write does not split the change', async () => {
  const other = read(otherSource);
  await retain([
    edited({ start: before.length, end: before.length, text: append }),
    {
      kind: 'edit',
      path: otherSource,
      expectedSha256: hash(other),
      edits: [{ start: other.length, end: other.length, text: append }],
    },
  ]);
  replaceSource.mockImplementationOnce((file, content) => {
    write(file, content);
    project.binding.dispose();
  });
  await expect(apply()).resolves.toMatchObject({
    status: 'applied',
    completed: [otherSource, page],
  });
  expect(read(page)).toBe(before + append);
  expect(read(otherSource)).toBe(other + append);
  // The revocation holds for every later request, the replay included.
  await expect(apply()).rejects.toMatchObject({ reason: 'revoked' });
});

test.each([
  ['unchecked', (record) => delete record.checkedCandidate, 'request-mismatch'],
  ['unknown', (record) => (record.checkedCandidate = false), null],
])(
  'does not replay the receipt of an %s kind of record',
  async (_kind, alter, status) => {
    await expect(apply()).resolves.toMatchObject({ status: 'applied' });
    replaceSource.mockClear();
    const record = JSON.parse(fs.readFileSync(journal, 'utf8'));
    alter(record);
    fs.writeFileSync(journal, JSON.stringify(record));
    if (status == null)
      await expect(apply()).rejects.toThrow(
        'invalid source transaction journal',
      );
    else await expect(apply()).resolves.toEqual({ status });
    expect(replaceSource).not.toHaveBeenCalled();
  },
);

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
    const { compilerDigest, payloadDigest } = receipt;
    const { evidenceDigest } = checked.projectEvidence;
    const pages = {};
    for (const part of ['modules', 'artifact']) {
      const { records, counts } = await send('candidate.read', {
        candidateId,
        part,
      });
      expect(records).toHaveLength(
        counts[part === 'artifact' ? 'artifacts' : part],
      );
      pages[part] = records;
    }
    // The manager keeps its record private. Rebuild it from what the owner
    // and the worker reported, without the fixture's own evidence.
    const baseDigest = digestCandidateBase(candidate.base, compilerDigest);
    candidate = {
      id: candidateId,
      scope: candidate.scope,
      state: receipt.state,
      payload: {
        verdict,
        incomplete: { undeclared: [], outsideRoot: 0 },
        unconsumedChanges: [],
        diagnostics: [],
        modules: pages.modules,
        artifacts: pages.artifact,
      },
      payloadDigest,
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

test('a capability revoked while a repeated call waits gets no receipt', async () => {
  await expect(apply()).resolves.toMatchObject({ status: 'applied' });
  const repeated = apply();
  project.binding.dispose();
  await expect(repeated).rejects.toMatchObject({ reason: 'revoked' });
});

test('holds the storage lease through the write and replays without another candidate check or write', async () => {
  write(unrelated, 'unrelated draft');
  await adapter.withExclusiveWrite(() => write(unrelated, userEdit));
  const artifactsBefore = hashTree(project.fixture.outDir);
  const save = jest.fn(() => write(page, userEdit));
  replaceSource.mockImplementationOnce(async (file, content) => {
    await expect(adapter.withExclusiveWrite(save)).rejects.toMatchObject({
      reason: 'writer-busy',
    });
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
