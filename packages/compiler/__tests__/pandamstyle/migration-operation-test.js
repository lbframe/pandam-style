/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-11.1: `migration.plan`, `migration.apply` and `measurement.collect` through
 * the registered protocol, on a real session, a real candidate worker and the
 * real disk store. The host does what the development servers do in their queue;
 * `packages/vite/test/operational-workflows.test.mjs` runs the whole loop there.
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
  sha256,
} from './agent-helpers.js';
import { version } from '../../package.json';
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';

jest.setTimeout(90_000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const page = 'src/page.js';
const other = 'src/only-recipe.js';
const legacy = 'src/legacy.css';
const notes = 'src/notes.txt';
const OLD = "export const button = 'legacy-button';\n";
const NEW = `import { recipes as r } from '../generated/design.pandamstyle';
export const button = r.button({ variant: 'primary' });
`;
const ALL = ['consult', 'simulate', 'mutate-sources', 'run-checks'];
const METRICS = [
  'compiler-cost',
  'tool-cost',
  'artifact-size',
  'diagnostics',
  'gaps',
];
const gap = {
  path: legacy,
  declaration: 'border-style: dashed',
  reason: 'The vocabulary has no dashed border',
};
const entries = compiler.REGISTRY.byName;

let project;
let host;
let bound;

/** What a development host does. `after` runs between the write and its use. */
function createHost(session) {
  const seen = { writes: 0, publications: 0 };
  const hooks = { after: null };
  let queue = Promise.resolve();
  const run = async (write) => {
    const { files } = await write();
    if (files.length === 0) return null;
    seen.writes += 1;
    await hooks.after?.();
    const { revision: baseRevision } = await session.current();
    const { revision } = await session.applyChanges({
      baseRevision,
      mode: 'watcher',
      changed: files,
      added: [],
      removed: [],
      renamed: [],
    });
    const { ok } = await session.validate(revision);
    if (!ok)
      return { revision, ok, publication: 'not-published', generationId: null };
    const { generationId } = await session.compile(revision);
    seen.publications += 1;
    return { revision, ok, publication: 'published', generationId };
  };
  const applySources = (write) => {
    const result = queue.then(() => run(write));
    queue = result.catch(() => {});
    return result;
  };
  return { applySources, seen, hooks };
}

async function bind(options = { applySources: host.applySources }) {
  const binding = await compiler.createAgentBinding({
    session: project.session,
    ...options,
  });
  const mint = (grants) => binding.mintCapability({ grants });
  const all = mint(ALL);
  const call = async (operation, input, capability = all, extra = {}) => {
    const response = await binding.dispatch(request(operation, input), {
      capability,
      ...extra,
    });
    if (response.outcome !== 'success')
      expect([
        operation,
        observedTriple(response),
        declares(entries[operation], observedTriple(response)),
      ]).toEqual([operation, observedTriple(response), true]);
    return response;
  };
  return { binding, mint, call };
}

const at = (file) => project.fixture.src(file);
const read = (file) => fs.readFileSync(at(file), 'utf8');
const write = (file, text) => fs.writeFileSync(at(file), text);
const sources = () => hashTree(at('src'));
const store = () =>
  path.join(
    path.dirname(project.fixture.outDir),
    `.${path.basename(project.fixture.outDir)}.pms-source`,
  );
const change = (file, text) => {
  const before = read(file);
  return {
    path: file,
    expectedSha256: sha256(before),
    edits: [{ start: 0, end: before.length, text }],
  };
};
const batch = async (overrides = {}) => ({
  rev: await project.revision(),
  fromVersion: 'none',
  toVersion: version,
  scope: [page, legacy],
  changes: [change(page, NEW)],
  gaps: [gap],
  ...overrides,
});
const reasonOf = ({ outcome, failure }) => [outcome, failure?.reason ?? null];
const receipt = ({ outcome, failure, result }) => ({
  outcome,
  failure,
  result,
});
const applyInput = ({ result }) => ({
  planId: result.planId,
  planDigest: result.planDigest,
  scope: [page],
});

async function planned(client = bound, overrides = {}) {
  const response = await client.call('migration.plan', await batch(overrides));
  expect(reasonOf(response)).toEqual(['success', null]);
  return response;
}

async function advance(...changed) {
  const { session } = project;
  await session.applyChanges({
    baseRevision: await project.revision(),
    mode: 'watcher',
    changed,
    added: [],
    removed: [],
    renamed: [],
  });
  return session.validate(await project.revision());
}

/** The measurements as `{ 'metric/name': value or reason }`. */
async function measure(metrics = METRICS, client = bound, capability) {
  const response = await client.call(
    'measurement.collect',
    { rev: await project.revision(), metrics },
    capability,
  );
  expect(response.outcome).toBe('success');
  const { measurements, application } = response.result;
  return {
    application,
    measurements,
    values: Object.fromEntries(
      measurements.map(({ metric, name, value, reason, status }) => {
        expect([status, value == null, reason == null]).toEqual(
          status === 'measured'
            ? ['measured', false, true]
            : ['unmeasured', true, false],
        );
        return [`${metric}/${name}`, value ?? reason];
      }),
    ),
  };
}

beforeEach(async () => {
  project = await openAgentProject('valid', {
    prepare(fixture) {
      fs.writeFileSync(fixture.src(page), OLD);
      fs.writeFileSync(
        fixture.src(legacy),
        '.legacy { border-style: dashed }\n',
      );
      fs.writeFileSync(fixture.src(notes), 'unsaved notes\n');
    },
  });
  await project.session.compile(await project.revision());
  host = createHost(project.session);
  bound = await bind();
});

afterEach(async () => {
  await project.close();
  fs.rmSync(store(), { recursive: true, force: true });
});

qualifiedTest(
  'a bounded batch with a gap is checked, then written once, and nothing else changes',
  async () => {
    const before = sources();
    const plan = await planned();
    expect(plan.result).toEqual({
      state: 'checked',
      planId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      planDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
      baseRevision: await project.revision(),
      fromVersion: 'none',
      toVersion: version,
      files: [{ path: page, before: sha256(OLD), after: sha256(NEW) }],
      gaps: { total: 1, entries: [gap] },
      verdict: { ok: true, complete: true },
      diagnostics: { total: 0, entries: [] },
      next: [{ step: 'apply-plan' }],
    });
    // Planning writes nothing, and the same batch has the same plan.
    expect(sources()).toEqual(before);
    expect(fs.existsSync(store())).toBe(false);
    expect((await planned()).result.planId).toBe(plan.result.planId);

    const input = applyInput(plan);
    const applied = await bound.call('migration.apply', input);
    const base = plan.result.baseRevision;
    expect(applied.result).toEqual({
      planId: input.planId,
      state: 'applied',
      files: [{ path: page, state: 'written' }],
      revision: { ...base, revisionId: base.revisionId + 1 },
      verdict: { ok: true },
      publication: {
        status: 'published',
        generationId: (await project.session.current()).generation.generationId,
      },
      previous: null,
      next: [{ step: 'check-revision' }],
    });
    expect(applied.outcome).toBe('success');
    expect(read(page)).toBe(NEW);
    // The gap and the files out of the batch keep their bytes.
    const { [path.basename(page)]: _migrated, ...kept } = sources();
    const { [path.basename(page)]: _old, ...expected } = before;
    expect(kept).toEqual(expected);

    // Repeated together, and after an edit of the user.
    const again = await Promise.all([
      bound.call('migration.apply', input),
      bound.call('migration.apply', input),
    ]);
    write(page, `${NEW}// mine\n`);
    again.push(await bound.call('migration.apply', input));
    for (const repeated of again)
      expect(receipt(repeated)).toEqual(receipt(applied));
    // The receipt answers for the plan that was reviewed, and for no other.
    expect(
      reasonOf(
        await bound.call('migration.apply', {
          ...input,
          planDigest: 'a'.repeat(64),
        }),
      ),
    ).toEqual(['stale-revision', 'plan-stale']);
    expect(read(page)).toBe(`${NEW}// mine\n`);
    expect(host.seen).toEqual({ writes: 1, publications: 1 });
  },
);

qualifiedTest(
  'a batch holds as many files as the source journal, and no more',
  async () => {
    const names = Array.from({ length: 33 }, (_, i) => `src/legacy-${i}.js`);
    for (const name of names) write(name, OLD);
    await project.session.applyChanges({
      baseRevision: await project.revision(),
      mode: 'watcher',
      changed: [],
      added: names,
      removed: [],
      renamed: [],
    });
    expect((await project.session.validate(await project.revision())).ok).toBe(
      true,
    );
    const of = (files) => ({
      scope: files,
      changes: files.map((file) => change(file, NEW)),
      gaps: [],
    });
    expect(
      reasonOf(await bound.call('migration.plan', await batch(of(names)))),
    ).toEqual(['invalid-input', 'schema-max-items']);
    const most = names.slice(0, 32);
    const { result } = await planned(bound, of(most));
    const applied = await bound.call('migration.apply', {
      ...applyInput({ result }),
      scope: most,
    });
    expect(reasonOf(applied)).toEqual(['success', null]);
    expect(applied.result.files).toHaveLength(32);
    expect(most.every((name) => read(name) === NEW)).toBe(true);
    expect(read(names[32])).toBe(OLD);
  },
);

qualifiedTest('a plan that the batch refuses says why, once each', async () => {
  const before = sources();
  const plan = async (overrides) =>
    reasonOf(await bound.call('migration.plan', await batch(overrides)));
  const edit = change(page, NEW);
  for (const [overrides, outcome, reason] of [
    // The compiler declares one pair. A plausible one is no migration either.
    [{ fromVersion: '0.0.9' }, 'unsupported-capability', 'version-pair'],
    [{ toVersion: '9.9.9' }, 'unsupported-capability', 'version-pair'],
    [{ fromVersion: version }, 'unsupported-capability', 'version-pair'],
    [{ scope: [legacy] }, 'constraint-violation', 'out-of-scope'],
    [{ scope: [page] }, 'constraint-violation', 'out-of-scope'],
    [
      { gaps: [{ ...gap, path: page }] },
      'constraint-violation',
      'unresolved-source',
    ],
    [
      { changes: [change(legacy, 'x')], gaps: [] },
      'constraint-violation',
      'uncovered-source',
    ],
    [{ changes: [edit, edit] }, 'invalid-input', 'invalid-batch'],
    [{ changes: [], gaps: [] }, 'invalid-input', 'invalid-batch'],
    [{ gaps: [{ ...gap, reason: '  ' }] }, 'invalid-input', 'invalid-batch'],
    [{ changes: [change(page, OLD)] }, 'invalid-input', 'invalid-batch'],
    [
      { changes: [{ ...edit, expectedSha256: 'a'.repeat(64) }] },
      'stale-revision',
      'base-diverged',
    ],
    [
      { changes: [{ ...edit, edits: [{ start: 0, end: 9999, text: '' }] }] },
      'invalid-input',
      'invalid-edits',
    ],
  ])
    expect([overrides, ...(await plan(overrides))]).toEqual([
      overrides,
      outcome,
      reason,
    ]);
  // A file that changed since the revision is not the one that was reviewed.
  write(page, `${OLD}// mine\n`);
  expect(await plan({ changes: [edit] })).toEqual([
    'stale-revision',
    'base-diverged',
  ]);
  write(page, OLD);
  expect(sources()).toEqual(before);
  expect((await measure(['gaps'])).values).toEqual({
    'gaps/declarations': 'no-migration-plan',
    'gaps/files': 'no-migration-plan',
  });
});

qualifiedTest(
  'an invalid candidate has its diagnostics and no plan to apply',
  async () => {
    const refused = await bound.call(
      'migration.plan',
      await batch({
        changes: [change(page, NEW.replace('primary', 'absent'))],
      }),
    );
    expect(reasonOf(refused)).toEqual([
      'constraint-violation',
      'candidate-invalid',
    ]);
    expect(refused.result).toMatchObject({
      state: 'refused',
      planId: null,
      planDigest: null,
      verdict: { ok: false, complete: true },
      gaps: { total: 1, entries: [gap] },
      diagnostics: {
        total: 1,
        entries: [{ code: 'PMS_INVALID_VARIANT_VALUE', file: page }],
      },
      next: [{ step: 'plan-again' }],
    });
    expect(read(page)).toBe(OLD);
  },
);

qualifiedTest(
  'a migration candidate retains value-policy refusal reasons',
  async () => {
    for (const [declaration, reason] of [
      ['opacity: 0.33', 'not-in-domain'],
      ['opacity: 0.12345', 'precision'],
      ["width: '16.0px'", 'non-canonical'],
      ["width: '16px;'", 'unsafe-text'],
      ["display: 'flex !important'", 'important'],
    ]) {
      const text = `import { create } from '../generated/design.pandamstyle';
export const styles = create({ box: { ${declaration} } });`;
      const result = await bound.call(
        'migration.plan',
        await batch({ changes: [change(page, text)] }),
      );
      expect(reasonOf(result)).toEqual([
        'constraint-violation',
        'candidate-invalid',
      ]);
      expect(result.result).toMatchObject({
        planId: null,
        diagnostics: {
          total: 1,
          entries: [
            { code: 'PMS_FORBIDDEN_VALUE', reason, file: page, line: 2 },
          ],
        },
      });
    }
    expect(read(page)).toBe(OLD);
  },
);

qualifiedTest('gaps alone need no edit, and are measured', async () => {
  const response = await bound.call(
    'migration.plan',
    await batch({ changes: [] }),
  );
  expect(response.outcome).toBe('success');
  expect(response.result).toMatchObject({
    state: 'no-edits',
    planId: null,
    planDigest: null,
    files: [],
    gaps: { total: 1, entries: [gap] },
    verdict: null,
    next: [{ step: 'report' }],
  });
  expect((await measure(['gaps'])).values).toEqual({
    'gaps/declarations': 1,
    'gaps/files': 1,
  });
});

qualifiedTest(
  'a copied, altered, stale or out-of-scope plan writes nothing',
  async () => {
    const before = sources();
    const plan = await planned();
    const input = applyInput(plan);
    const unknown = '00000000-0000-4000-8000-000000000000';
    const foreign = await bind();
    const refuse = async (client, overrides, outcome, reason, step) => {
      const response = await client.call('migration.apply', {
        ...input,
        ...overrides,
      });
      expect(reasonOf(response)).toEqual([outcome, reason]);
      expect(response.result).toMatchObject({
        state: 'not-applied',
        revision: null,
        next: [{ step }],
      });
    };
    const never = ['invalid-input', 'unknown-plan', 'plan-again'];
    await refuse(foreign, {}, ...never);
    await refuse(bound, { planId: unknown }, ...never);
    const stale = ['stale-revision', 'plan-stale', 'plan-again'];
    await refuse(bound, { planDigest: 'a'.repeat(64) }, ...stale);
    for (const scope of [[], [other], ['src'], ['../src/page.js']])
      await refuse(
        bound,
        { scope },
        'constraint-violation',
        'out-of-scope',
        'widen-scope',
      );
    // The id of a plan is not the one of a repair, and the reverse.
    expect(
      reasonOf(
        await bound.call('repair.apply', {
          rev: await project.revision(),
          proposalId: input.planId,
        }),
      ),
    ).toEqual(['invalid-input', 'unknown-candidate']);
    // The revision advances, without any change to the page.
    write(other, `${read(other)}// mine\n`);
    await advance(other);
    await refuse(bound, {}, ...stale);
    expect(host.seen.writes).toBe(0);
    expect(fs.existsSync(path.join(store(), 'journal.json'))).toBe(false);
    expect(sources()).toEqual({
      ...before,
      'only-recipe.js': sha256(read(other)),
    });
  },
);

qualifiedTest(
  'a concurrent edit stays, in the target and in a file out of the batch',
  async () => {
    const input = applyInput(await planned());
    for (const file of [page, other]) {
      const before = read(file);
      write(file, `${before}// mine\n`);
      const response = await bound.call('migration.apply', input);
      expect(reasonOf(response)).toEqual(['stale-revision', 'base-diverged']);
      expect(read(file)).toBe(`${before}// mine\n`);
      write(file, before);
    }
    expect(host.seen.writes).toBe(0);
    expect(read(page)).toBe(OLD);
  },
);

test('without its grant, each operation is denied before its input is read', async () => {
  for (const [operation, grant, grants] of [
    ['migration.plan', 'simulate', ['consult', 'mutate-sources']],
    ['migration.apply', 'mutate-sources', ['consult', 'simulate']],
    ['measurement.collect', 'consult', ['simulate', 'mutate-sources']],
  ]) {
    const denied = await bound.call(
      operation,
      { grants: ALL, capability: grant },
      bound.mint(grants),
    );
    expect([...reasonOf(denied), denied.failure.capability]).toEqual([
      'denied-access',
      'missing-grant',
      `grant:${grant}`,
    ]);
    expect(denied.result).toBeNull();
  }
  expect(host.seen.writes).toBe(0);
  expect(read(page)).toBe(OLD);
});

qualifiedTest(
  'an owner without a host step plans, and writes nothing',
  async () => {
    const plain = await bind({});
    const plan = await planned(plain);
    expect(plan.result.next).toEqual([{ step: 'edit-source' }]);
    const refused = await plain.call('migration.apply', applyInput(plan));
    expect(reasonOf(refused)).toEqual([
      'unsupported-capability',
      'source-apply-unavailable',
    ]);
    expect(refused.result.next).toEqual([{ step: 'edit-source' }]);
    expect(read(page)).toBe(OLD);
  },
);

qualifiedTest(
  'an interrupted write is reported, and a repeated request does not start again',
  async () => {
    const files = [page, other];
    const plan = await planned(bound, {
      scope: files,
      changes: [
        change(page, NEW),
        change(other, `${read(other)}// migrated\n`),
      ],
      gaps: [],
    });
    const input = { ...applyInput(plan), scope: files };
    const applied = await bound.call('migration.apply', input);
    expect(applied.outcome).toBe('success');

    // The process died after the first of the two files.
    const journal = path.join(store(), 'journal.json');
    const record = JSON.parse(fs.readFileSync(journal, 'utf8'));
    expect(record.entries.map((entry) => entry.path)).toEqual([other, page]);
    delete record.outcome;
    fs.writeFileSync(
      journal,
      JSON.stringify({ ...record, phase: 'writing', completed: 1 }),
    );
    write(page, OLD);
    await advance(page);
    const next = await bind();
    expect(next.binding.sourceRecovery).toEqual({
      state: 'interrupted',
      files: [
        { path: other, state: 'written' },
        { path: page, state: 'not-written' },
      ],
    });
    for (let count = 0; count < 2; count += 1) {
      const answer = await bound.call('migration.apply', input);
      expect(reasonOf(answer)).toEqual(['constraint-violation', 'interrupted']);
      expect(answer.result).toMatchObject({
        state: 'interrupted',
        files: next.binding.sourceRecovery.files,
        next: [{ step: 'review-files' }],
      });
    }
    expect(host.seen.writes).toBe(1);
    expect(read(page)).toBe(OLD);

    // The rest is a new batch, on the revision that is current now.
    const rest = await planned(bound, { gaps: [] });
    expect(
      reasonOf(await bound.call('migration.apply', applyInput(rest))),
    ).toEqual(['success', null]);
    expect(read(page)).toBe(NEW);
  },
);

qualifiedTest('no answer has a digest of private declarations', async () => {
  const { registryDigest } = (
    await project.session[compiler.AGENT_SESSION_HOOKS].candidateBase(
      await project.revision(),
    )
  ).designSystem;
  const plan = await planned();
  const measured = await measure();
  expect(JSON.stringify([plan, measured])).not.toContain(registryDigest);
  expect(measured.values).toMatchObject({
    'artifact-size/types': 'private-evidence',
    'artifact-size/metadata': 'private-evidence',
  });
});

qualifiedTest(
  'measurement keeps the compiler, the tools, the application and the gaps apart',
  async () => {
    const css = () =>
      fs.statSync(path.join(project.fixture.outDir, 'styles.css')).size;
    const publishedBefore = (await project.session.current()).generation;
    const before = await measure();
    expect(
      before.measurements.map(({ metric, name }) => [metric, name]),
    ).toEqual([
      ['compiler-cost', 'analysis'],
      ['compiler-cost', 'to-diagnostics'],
      ['compiler-cost', 'to-publication'],
      ['tool-cost', 'declared-checks'],
      ['artifact-size', 'css'],
      ['artifact-size', 'js'],
      ['artifact-size', 'types'],
      ['artifact-size', 'metadata'],
      ['diagnostics', 'errors'],
      ['diagnostics', 'warnings'],
      ['gaps', 'declarations'],
      ['gaps', 'files'],
    ]);
    expect(before.values).toMatchObject({
      'tool-cost/declared-checks': 'no-check-evidence',
      'artifact-size/css': css(),
      'diagnostics/errors': 0,
      'gaps/declarations': 'no-migration-plan',
    });
    expect(before.values['compiler-cost/to-diagnostics']).toBeGreaterThan(0);
    expect(before.values['compiler-cost/to-publication']).toBeGreaterThan(
      before.values['compiler-cost/to-diagnostics'],
    );
    // A valid revision says nothing about the application.
    const nothing = {
      status: 'unmeasured',
      reason: 'no-check-evidence',
      source: 'checks.run',
      checks: [],
    };
    expect(before.application).toEqual({
      ...nothing,
      revision: await project.revision(),
    });

    const plan = await planned();
    await bound.call('migration.apply', applyInput(plan));
    const after = await measure();
    expect(after.application).toMatchObject(nothing);
    expect(after.values).toMatchObject({
      'artifact-size/css': css(),
      'diagnostics/errors': 0,
      'gaps/declarations': 1,
      'gaps/files': 1,
    });
    const current = await project.revision();
    const { generation } = await project.session.current();
    expect(generation.generationId).toBe(publishedBefore.generationId + 1);
    for (const entry of after.measurements) {
      expect(entry.revision).toEqual(
        entry.metric === 'gaps' ? plan.result.baseRevision : current,
      );
      expect(entry.generationId).toBe(
        entry.metric === 'artifact-size' ? generation.generationId : null,
      );
    }

    // An invalid revision publishes nothing. The sizes are still the old ones,
    // and say so.
    write(page, NEW.replace('primary', 'absent'));
    expect((await advance(page)).ok).toBe(false);
    const invalid = await measure();
    expect(invalid.values).toMatchObject({
      'compiler-cost/to-publication': 'not-published',
      'diagnostics/errors': 1,
      'artifact-size/css': css(),
    });
    expect(
      invalid.measurements.find(({ name }) => name === 'css').revision,
    ).toEqual(current);

    // Nobody validated this one: nothing about it is zero.
    await project.session.applyChanges({
      baseRevision: await project.revision(),
      mode: 'watcher',
      changed: [page],
      added: [],
      removed: [],
      renamed: [],
    });
    expect(
      (await measure(['compiler-cost', 'diagnostics'])).values,
    ).toMatchObject({
      'compiler-cost/analysis': 'not-validated',
      'diagnostics/errors': 'not-validated',
    });
    // The verdicts need the grant of the runs that gave them.
    const { application } = await measure(
      ['tool-cost'],
      bound,
      bound.mint(['consult']),
    );
    expect(application).toMatchObject({
      status: 'unmeasured',
      reason: 'missing-grant',
    });
  },
);

test('a measurement names the current revision', async () => {
  const rev = await project.revision();
  write(other, `${read(other)}// mine\n`);
  await advance(other);
  expect(
    reasonOf(await bound.call('measurement.collect', { rev, metrics: [] })),
  ).toEqual(['stale-revision', 'revision-mismatch']);
});
