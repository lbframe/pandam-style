/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-07.3: `repair.apply` through the registered protocol, on a real session, a
 * real simulation and the real disk store. The host is the smallest one: it
 * does what the development servers do in their queue. Those have their own
 * runs (`packages/vite/test`, `packages/rsbuild/test`), and the steps of one
 * write are in `source-disk-test.js`.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  compiler,
  declares,
  hashTree,
  observedTriple,
  openAgentProject,
  request,
} from './agent-helpers.js';

jest.setTimeout(90_000);

// The candidate worker qualifies one Node version (compiler-graph.js).
const qualifiedTest = process.version === 'v22.22.0' ? test : test.skip;
const page = 'src/page.js';
const other = 'src/only-recipe.js';
const PRIVATE = 'privateDeclaration';
const PRIVATE_VALUE = '#0badf00d';
const text = (variant) =>
  `import { recipes as r } from '../generated/design.pandamstyle';
export const button = r.button({ variant: '${variant}' });
const ${PRIVATE} = '${PRIVATE_VALUE}';
`;
const ALL = ['consult', 'simulate', 'mutate-sources'];
const entry = compiler.REGISTRY.byName['repair.apply'];

let project;
let host;
let bound;

/** What a development host does, with a place to fail at each boundary. */
function createHost(session) {
  const seen = { writes: 0, revisions: 0, publications: 0 };
  const fail = { at: null };
  const boundary = (name) => {
    if (fail.at === name) throw new Error(`${PRIVATE}: ${PRIVATE_VALUE}`);
  };
  let queue = Promise.resolve();
  const run = async (write) => {
    boundary('before-write');
    const { files } = await write();
    if (files.length === 0) return null;
    seen.writes += 1;
    boundary('after-write');
    const { revision: baseRevision } = await session.current();
    const { revision } = await session.applyChanges({
      baseRevision,
      mode: 'watcher',
      changed: files,
      added: [],
      removed: [],
      renamed: [],
    });
    seen.revisions += 1;
    boundary('validation');
    const { ok } = await session.validate(revision);
    if (!ok)
      return {
        revision,
        ok,
        publication: 'not-published',
        generationId: null,
      };
    boundary('publication');
    const { generationId } = await session.compile(revision);
    seen.publications += 1;
    boundary('after-publication');
    return { revision, ok, publication: 'published', generationId };
  };
  const applySources = (write) => {
    const result = queue.then(() => run(write));
    queue = result.catch(() => {});
    return result;
  };
  return { applySources, seen, fail };
}

async function bind(options = { applySources: host.applySources }) {
  const binding = await compiler.createAgentBinding({
    session: project.session,
    ...options,
  });
  const mint = (grants) => binding.mintCapability({ grants });
  const all = mint(ALL);
  const call = (operation, input, capability = all, extra = {}) =>
    binding.dispatch(request(operation, input), { capability, ...extra });
  return { binding, mint, call };
}

async function simulate(value = 'primary', client = bound) {
  const rev = await project.revision();
  const proposed = await client.call('repair.propose', {
    rev,
    diagnostics: [0],
  });
  const [{ alternatives }] = proposed.result.page.records;
  const { alternativeId, changeHash } = alternatives.entries.find(
    ({ choice }) => choice.value === value,
  );
  const { outcome, result } = await client.call('repair.simulate', {
    rev,
    selection: { diagnostic: 0, alternativeId },
    changeHash,
  });
  expect(outcome).toBe('success');
  return { rev, proposalId: result.proposalId };
}

const read = (file) => fs.readFileSync(project.fixture.src(file), 'utf8');
const write = (file, value) =>
  fs.writeFileSync(project.fixture.src(file), value);
const store = () =>
  path.join(
    path.dirname(project.fixture.outDir),
    `.${path.basename(project.fixture.outDir)}.pms-source`,
  );
const receipt = ({ outcome, failure, result }) => ({
  outcome,
  failure,
  result,
});

/** A refusal that the registry declares, that names a step and wrote nothing. */
function expectRefused(response, outcome, reason, step) {
  expect([response.outcome, response.failure.reason]).toEqual([
    outcome,
    reason,
  ]);
  expect(declares(entry, observedTriple(response))).toBe(true);
  expect(response.result).toMatchObject({
    state: 'not-applied',
    revision: null,
    verdict: null,
    publication: { status: 'not-published', generationId: null },
    next: [{ step }],
  });
}

beforeEach(async () => {
  project = await openAgentProject('valid', {
    prepare: (fixture) => fs.writeFileSync(fixture.src(page), text('primary')),
  });
  const { session } = project;
  await session.compile(await project.revision());
  write(page, text('absent'));
  await session.applyChanges({
    baseRevision: await project.revision(),
    mode: 'watcher',
    changed: [page],
    added: [],
    removed: [],
    renamed: [],
  });
  await session.validate(await project.revision());
  host = createHost(session);
  bound = await bind();
});

afterEach(async () => {
  await project.close();
  fs.rmSync(store(), { recursive: true, force: true });
});

qualifiedTest(
  'writes the checked bytes once, then answers with the revision, its verdict and the generation',
  async () => {
    const { rev, proposalId } = await simulate();
    const input = { rev, proposalId, scope: [page] };
    const applied = await bound.call('repair.apply', input);
    expect(applied.outcome).toBe('success');
    expect(applied.result).toEqual({
      proposalId,
      state: 'applied',
      files: [{ path: page, state: 'written' }],
      revision: { ...rev, revisionId: rev.revisionId + 1 },
      verdict: { ok: true },
      publication: {
        status: 'published',
        generationId: (await project.session.current()).generation.generationId,
      },
      previous: null,
      next: [{ step: 'check-revision' }],
    });
    expect(applied.identities.revision).toEqual(applied.result.revision);
    expect(read(page)).toBe(text('primary'));

    // Two repeated requests, together, and one after an edit of the user.
    const again = await Promise.all([
      bound.call('repair.apply', input),
      bound.call('repair.apply', input),
    ]);
    write(page, `${text('primary')}// mine\n`);
    again.push(await bound.call('repair.apply', input));
    for (const repeated of again)
      expect(receipt(repeated)).toEqual(receipt(applied));
    expect(read(page)).toBe(`${text('primary')}// mine\n`);
    expect(host.seen).toEqual({ writes: 1, revisions: 1, publications: 1 });

    // The receipt belongs to this binding, or to the owner that comes next.
    const foreign = await bind();
    expectRefused(
      await foreign.call('repair.apply', {
        ...input,
        rev: await project.revision(),
      }),
      'invalid-input',
      'unknown-candidate',
      'propose-again',
    );
  },
);

qualifiedTest(
  'a stale, foreign, unknown, out-of-scope or already refused proposal writes nothing',
  async () => {
    const before = hashTree(project.fixture.src('src'));
    const { rev, proposalId } = await simulate();
    const unknown = '00000000-0000-4000-8000-000000000000';
    expectRefused(
      await bound.call('repair.apply', { rev, proposalId: unknown }),
      'invalid-input',
      'unknown-candidate',
      'propose-again',
    );
    expectRefused(
      await (await bind()).call('repair.apply', { rev, proposalId }),
      'invalid-input',
      'unknown-candidate',
      'propose-again',
    );
    expectRefused(
      await bound.call('repair.apply', { rev, proposalId, scope: [other] }),
      'constraint-violation',
      'out-of-scope',
      'widen-scope',
    );
    expectRefused(
      await bound.call('repair.apply', {
        rev: { ...rev, sessionId: unknown },
        proposalId,
      }),
      'invalid-input',
      'foreign-identity',
      'inspect-diagnostic',
    );
    // The revision advances: the first request is stale, and the record is too.
    write(page, `${text('absent')}// mine\n`);
    await project.session.applyChanges({
      baseRevision: rev,
      mode: 'watcher',
      changed: [page],
      added: [],
      removed: [],
      renamed: [],
    });
    const next = await project.revision();
    await project.session.validate(next);
    for (const [from, outcome, reason, step] of [
      [rev, 'stale-revision', 'revision-mismatch', 'refresh-diagnostics'],
      [next, 'invalid-input', 'unknown-candidate', 'propose-again'],
      [next, 'invalid-input', 'unknown-candidate', 'propose-again'],
    ])
      expectRefused(
        await bound.call('repair.apply', { rev: from, proposalId }),
        outcome,
        reason,
        step,
      );
    expect(host.seen.writes).toBe(0);
    expect(fs.existsSync(path.join(store(), 'journal.json'))).toBe(false);
    write(page, text('absent'));
    expect(hashTree(project.fixture.src('src'))).toEqual(before);
  },
);

qualifiedTest('an expired proposal writes nothing', async () => {
  const short = await bind({
    applySources: host.applySources,
    candidateLimits: { idleMs: 1500 },
  });
  const { rev, proposalId } = await simulate('primary', short);
  const retained = () =>
    project.session[compiler.AGENT_SESSION_HOOKS].candidateRetained(
      (manager) => manager.stats().retained,
    );
  expect(retained()).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  // Its record is released by then, not when somebody asks for it.
  expect(retained()).toBe(0);
  expectRefused(
    await short.call('repair.apply', { rev, proposalId }),
    'invalid-input',
    'unknown-candidate',
    'propose-again',
  );
  expect(read(page)).toBe(text('absent'));
});

test('without the grant, the operation is denied before its input is read', async () => {
  const listed = async (capability) =>
    (
      await bound.call(
        'protocol.operations',
        { names: ['repair.apply'] },
        capability,
      )
    ).result.page.records[0].availability;
  for (const grants of [['consult'], ['consult', 'simulate']]) {
    const capability = bound.mint(grants);
    const denied = await bound.call(
      'repair.apply',
      { proposalId: 7, grants: ALL, capability: 'mutate-sources' },
      capability,
    );
    expect([
      denied.outcome,
      denied.failure.reason,
      denied.failure.capability,
      denied.result,
    ]).toEqual([
      'denied-access',
      'missing-grant',
      'grant:mutate-sources',
      null,
    ]);
    expect(await listed(capability)).toBe('denied');
  }
  // With the grant, the same input fails on its schema.
  const invalid = await bound.call('repair.apply', { proposalId: 7 });
  expect([invalid.outcome, invalid.result]).toEqual(['invalid-input', null]);
  expect(host.seen.writes).toBe(0);
  expect(fs.existsSync(store())).toBe(false);
});

qualifiedTest('a binding without a host step applies nothing', async () => {
  const plain = await bind({});
  const { rev, proposalId } = await simulate('primary', plain);
  expectRefused(
    await plain.call('repair.apply', { rev, proposalId }),
    'unsupported-capability',
    'source-apply-unavailable',
    'edit-source',
  );
  expect(read(page)).toBe(text('absent'));
});

qualifiedTest(
  'a capability revoked, or a request cancelled, before the write leaves the sources alone',
  async () => {
    const { rev, proposalId } = await simulate();
    const controller = new AbortController();
    const cancelled = bound.call(
      'repair.apply',
      { rev, proposalId },
      undefined,
      {
        signal: controller.signal,
      },
    );
    controller.abort();
    expectRefused(await cancelled, 'cancelled', 'before-start', 'retry-later');
    const revoked = bound.call('repair.apply', { rev, proposalId });
    bound.binding.dispose();
    expectRefused(
      await revoked,
      'denied-access',
      'revoked',
      'request-mutate-sources-grant',
    );
    expect(read(page)).toBe(text('absent'));
    expect(host.seen.writes).toBe(0);
  },
);

qualifiedTest(
  'an edit that comes while the checks run stays, in the target and in another file',
  async () => {
    const { rev, proposalId } = await simulate();
    const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
    const manager = hooks.candidateRetained((value) => value);
    const identity = manager.readCompilerIdentity;
    for (const file of [page, other]) {
      const before = read(file);
      // The digest of every source has been compared when this one is read.
      manager.readCompilerIdentity = async () => {
        write(file, `${before}// mine\n`);
        return identity();
      };
      const response = await bound.call('repair.apply', { rev, proposalId });
      expectRefused(
        response,
        'stale-revision',
        'base-diverged',
        'refresh-diagnostics',
      );
      expect(read(file)).toBe(`${before}// mine\n`);
      write(file, before);
    }
    manager.readCompilerIdentity = identity;
    expect(read(page)).toBe(text('absent'));
    expect(host.seen.writes).toBe(0);
  },
);

qualifiedTest.each([
  ['before-write', 'internal-error', 'host-unavailable', 'not-applied', 0],
  [
    'after-write',
    'constraint-violation',
    'publication-not-observed',
    'applied',
    0,
  ],
  [
    'validation',
    'constraint-violation',
    'publication-not-observed',
    'applied',
    0,
  ],
  [
    'publication',
    'constraint-violation',
    'publication-not-observed',
    'applied',
    0,
  ],
  [
    'after-publication',
    'constraint-violation',
    'publication-not-observed',
    'applied',
    1,
  ],
])(
  'a host that fails at %s leaves a known state, and a retry repeats nothing',
  async (at, outcome, reason, state, publications) => {
    const { rev, proposalId } = await simulate();
    const css = path.join(project.fixture.outDir, 'styles.css');
    const valid = fs.readFileSync(css, 'utf8');
    host.fail.at = at;
    const failed = await bound.call('repair.apply', { rev, proposalId });
    expect([
      failed.outcome,
      failed.failure.reason,
      failed.result.state,
    ]).toEqual([outcome, reason, state]);
    expect(declares(entry, observedTriple(failed))).toBe(true);
    expect(JSON.stringify(failed)).not.toContain(PRIVATE);
    expect(read(page)).toBe(text(state === 'applied' ? 'primary' : 'absent'));
    if (publications === 0) expect(fs.readFileSync(css, 'utf8')).toBe(valid);

    host.fail.at = null;
    const retried = await bound.call('repair.apply', { rev, proposalId });
    if (state === 'not-applied') {
      // Nothing had started, so the same request is a first one.
      expect(retried.outcome).toBe('success');
      expect(host.seen).toEqual({ writes: 1, revisions: 1, publications: 1 });
      return;
    }
    expect(receipt(retried)).toEqual(receipt(failed));
    expect(failed.result.next).toEqual([{ step: 'check-revision' }]);
    expect(host.seen.writes).toBe(1);
    expect(host.seen.publications).toBe(publications);
  },
);

qualifiedTest(
  'an invalid new revision publishes nothing, and the last valid generation stays',
  async () => {
    const { rev, proposalId } = await simulate();
    const before = (await project.session.current()).generation;
    const tree = hashTree(project.fixture.outDir);
    const { applySources } = host;
    // Another file breaks after the write and before the new revision.
    host.applySources = (write_) =>
      applySources(async () => {
        const result = await write_();
        write(other, text('absent'));
        return { ...result, files: [...result.files, other] };
      });
    // The same binding cannot take another host, so the proposal is made again.
    const breaking = await bind();
    const input = await simulate('primary', breaking);
    expect(input.rev).toEqual(rev);
    expect(input.proposalId).not.toBe(proposalId);
    const response = await breaking.call('repair.apply', input);
    expect([
      response.outcome,
      response.failure.reason,
      response.result.state,
      response.result.verdict,
      response.result.publication,
      response.result.next,
    ]).toEqual([
      'constraint-violation',
      'revision-invalid',
      'applied',
      { ok: false },
      { status: 'not-published', generationId: null },
      [{ step: 'inspect-diagnostic' }],
    ]);
    expect(declares(entry, observedTriple(response))).toBe(true);
    expect((await project.session.current()).generation).toEqual(before);
    expect(hashTree(project.fixture.outDir)).toEqual(tree);
  },
);

/** The journal after a crash of the owner, made from a finished one. */
function cutJournal(change) {
  const file = path.join(store(), 'journal.json');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete record.outcome;
  fs.writeFileSync(file, JSON.stringify({ ...record, ...change }));
}

qualifiedTest(
  'after a crash, the next owner or the next request reports the state',
  async () => {
    const input = await simulate();
    const applied = await bound.call('repair.apply', input);
    expect(applied.outcome).toBe('success');

    // The bytes were written, and the journal did not learn it.
    cutJournal({ phase: 'writing', completed: 0 });
    const second = await bind();
    expect(second.binding.sourceRecovery).toEqual({
      state: 'applied',
      files: [{ path: page, state: 'written' }],
    });
    expect((await bind()).binding.sourceRecovery).toBeNull();

    // No owner started: the request of another proposal meets the cut one.
    write(page, text('absent'));
    await project.session.applyChanges({
      baseRevision: await project.revision(),
      mode: 'watcher',
      changed: [page],
      added: [],
      removed: [],
      renamed: [],
    });
    await project.session.validate(await project.revision());
    const next = await simulate();
    cutJournal({ phase: 'writing', completed: 0 });
    const met = await bound.call('repair.apply', next);
    expectRefused(
      met,
      'constraint-violation',
      'recovery-required',
      'review-files',
    );
    expect(met.result.previous).toEqual({
      state: 'not-applied',
      files: [{ path: page, state: 'not-written' }],
    });
    expect(read(page)).toBe(text('absent'));
    // The state was told once, so the same request can go on.
    expect((await bound.call('repair.apply', next)).outcome).toBe('success');
    expect(read(page)).toBe(text('primary'));
  },
);

qualifiedTest(
  'a journal that nobody can read blocks the slot, says so, and frees it when removed',
  async () => {
    const input = await simulate();
    const file = path.join(store(), 'journal.json');
    fs.mkdirSync(store(), { mode: 0o700, recursive: true });
    fs.writeFileSync(file, text('absent'));
    expect((await bind()).binding.sourceRecovery).toEqual({
      reason: 'journal-invalid',
    });
    const blocked = await bound.call('repair.apply', input);
    expectRefused(
      blocked,
      'constraint-violation',
      'journal-invalid',
      'remove-source-journal',
    );
    expect(JSON.stringify(blocked)).not.toContain(PRIVATE);
    fs.unlinkSync(file);
    expect((await bound.call('repair.apply', input)).outcome).toBe('success');
  },
);

qualifiedTest(
  'no answer and no journal shows a private declaration or its value',
  async () => {
    const input = await simulate();
    const answers = [
      await bound.call('repair.apply', input),
      await bound.call('repair.apply', input),
      await bound.call('repair.apply', { ...input, scope: [other] }),
    ];
    const seen =
      JSON.stringify(answers) +
      fs
        .readdirSync(store())
        .map((name) => fs.readFileSync(path.join(store(), name), 'utf8'))
        .join('');
    expect(read(page)).toContain(PRIVATE_VALUE);
    expect(seen).not.toContain(PRIVATE);
    expect(seen).not.toContain(PRIVATE_VALUE);
    // The digests of the journal are for the owner. No answer has one.
    expect(JSON.stringify(answers.map(({ result }) => result))).not.toMatch(
      /[a-f0-9]{64}/,
    );
  },
);

qualifiedTest('writes only inside the source roots', async () => {
  await project.close();
  project = await openAgentProject('valid', {
    prepare(fixture) {
      fs.writeFileSync(fixture.src(page), text('primary'));
      fs.writeFileSync(
        fixture.src('src/entry.js'),
        "export * from '../outside.js';\n",
      );
      fs.writeFileSync(
        fixture.src('outside.js'),
        text('absent').replace("'../generated", "'./generated"),
      );
    },
  });
  await project.session.validate(await project.revision());
  host = createHost(project.session);
  bound = await bind();
  const input = await simulate();
  const before = read('outside.js');
  expectRefused(
    await bound.call('repair.apply', input),
    'constraint-violation',
    'outside-source-roots',
    'edit-source',
  );
  expect(read('outside.js')).toBe(before);
});
