/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-07.2: `repair.propose` and `repair.simulate` through the registered
 * agent protocol. The private planner, ledger and records have their own
 * suites (`verified-repairs-test.js`, `candidate-operations-test.js`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { unsupportedRepair } from '../../src/agent/repair/diagnostic-proposals.js';
import { authorsDesignSystem } from '../../src/project/candidate/definition-source.js';
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';
import { observe, sha256 } from './agent-audit-support.js';
import {
  compiler,
  declares,
  emptyMutation,
  observedTriple,
  openAgentProject,
  request,
} from './agent-helpers.js';

jest.setTimeout(90_000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const page = 'src/page.js';
const second = 'src/second.js';
const header =
  "import { create, patterns, recipes as r, token as t } from '../generated/design.pandamstyle';\n";
const button = (name = 'button', variant = 'bad') =>
  `export const ${name} = r.button({ variant: '${variant}' });\n`;
const badButton = header + button();
const badMap =
  "export const s = create({ box: { gap: { base: t('spacing.sm'), _hover: t('spacing.md') } } });\n";
const entryOf = (name) => compiler.REGISTRY.byName[name];

/** A validated owner with the given sources and a binding with both grants. */
async function openRepairs({
  sources = { [page]: badButton },
  candidateLimits,
  definition: edit,
} = {}) {
  const project = await openAgentProject('valid', {
    prepare(fixture) {
      for (const [file, text] of Object.entries(sources))
        fs.writeFileSync(fixture.src(file), text);
    },
  });
  const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
  let revision = await project.revision();
  if (edit != null) {
    const definition = project.definition();
    edit(definition);
    await project.session.applyChanges({
      ...emptyMutation(revision),
      definition,
    });
    revision = await project.revision();
  }
  await project.session.validate(revision);
  const bind = async () => {
    const binding = await compiler.createAgentBinding({
      session: project.session,
      candidateLimits,
    });
    const both = binding.mintCapability({ grants: ['consult', 'simulate'] });
    const call = (operation, input, options = {}) =>
      binding.dispatch(request(operation, input), {
        capability: both,
        ...options,
      });
    return { binding, call };
  };
  const { binding, call } = await bind();
  const propose = (diagnostics = [0], extra = {}) =>
    call('repair.propose', { rev: revision, diagnostics, ...extra });
  return {
    project,
    hooks,
    revision,
    binding,
    bind,
    call,
    propose,
    /** The input that selects `value` for the diagnostic at `index`. */
    async selection(value = 'primary', index = 0) {
      const [entry] = (await propose([index])).result.page.records;
      const { alternativeId, changeHash } = entry.alternatives.entries.find(
        ({ choice }) => choice.value === value,
      );
      return {
        rev: revision,
        selection: { diagnostic: index, alternativeId },
        changeHash,
      };
    },
    retained: (id, owner = binding) =>
      compiler.checkedRepairSource(project.session, owner).resolveCandidate(id),
    manager: () => hooks.candidateRetained((manager) => manager),
  };
}

/** Counts the project checks, and lets a test act when one starts. */
async function countChecks(repairs, onCheck = () => {}, options = {}) {
  const runs = { checks: 0 };
  class ObservedWorker extends Worker {
    constructor(entry, workerOptions) {
      super(entry, workerOptions);
      if (workerOptions.workerData.probe?.mode !== 'project') return;
      runs.checks++;
      onCheck();
    }
  }
  await repairs.hooks.ownCandidateWorkerJobs(() =>
    createCandidateWorkerJobs({
      WorkerClass: ObservedWorker,
      timeoutMs: 60_000,
      ...options,
    }),
  );
  return runs;
}

function expectDeclared(operation, response) {
  expect(response.outcome).not.toBe('success');
  expect(declares(entryOf(operation), observedTriple(response))).toBe(true);
}

test('one entry for each diagnostic: a proposal, or a closed reason and a next step', async () => {
  const repairs = await openRepairs({
    sources: {
      [page]: badButton,
      // The spread hides which edit wrote the name.
      'src/a.js': `${header}const more = {};\n${badMap.replace('{ base:', '{ ...more, base:')}`,
      'src/b.js': `${header}export const p = patterns.absent({});\n`,
      'src/c.js': `${header}export const u = create({ box: { padding: '7px' } });\n`,
    },
  });
  try {
    const { result } = await repairs.project.dispatch('check', {
      rev: repairs.revision,
    });
    const { diagnostics } = result.document;
    const at = (file) =>
      diagnostics.findIndex(({ source }) => source.file === file);
    expect(diagnostics[at('src/a.js')].fixes[0]).toMatchObject({
      kind: 'use-declared-condition',
      applicability: 'placeholder',
    });
    const files = [page, 'src/a.js', 'src/b.js', 'src/c.js'];
    const response = await repairs.propose(files.map(at));
    expect(response.outcome).toBe('success');
    const { totals, page: list } = response.result;
    expect(totals).toEqual({
      proposed: 1,
      ambiguous: 1,
      unsupported: 2,
      consequence: 0,
    });
    const [proposed, map, pattern, token] = list.records;
    const start = badButton.indexOf("'bad'");
    expect(proposed).toMatchObject({
      diagnostic: at(page),
      status: 'proposed',
      reason: null,
      target: {
        id: diagnostics[at(page)].identity.id,
        site: diagnostics[at(page)].identity.site,
      },
      source: { path: page, sha256: sha256(badButton) },
      regions: [{ start, end: start + 5, sha256: sha256("'bad'") }],
      decision: 'caller',
      equivalence: 'none',
      effects: { visualIntent: 'unverified' },
      verification: 'not-simulated',
    });
    const { entries } = proposed.alternatives;
    expect(entries.map(({ choice }) => choice.value)).toEqual([
      'primary',
      'secondary',
    ]);
    for (const { choice, edits } of entries)
      expect(edits).toEqual([
        { start, end: start + 5, text: `'${choice.value}'` },
      ]);
    expect(map).toMatchObject({
      status: 'unsupported',
      reason: 'fix-is-placeholder',
    });
    expect(pattern).toMatchObject({
      status: 'ambiguous',
      reason: 'cause-ambiguous',
      cause: { alternatives: ['composition', 'compiler-capability'] },
    });
    expect(token).toMatchObject({
      status: 'unsupported',
      reason: 'fix-is-placeholder',
    });
    for (const entry of [map, pattern, token]) {
      expect(entry.next.length).toBeGreaterThan(0);
      for (const field of ['alternatives', 'decision', 'regions', 'source'])
        expect(entry).not.toHaveProperty(field);
    }

    // No proposal at all is a refusal that keeps its entries.
    const none = await repairs.propose([at('src/a.js')]);
    expectDeclared('repair.propose', none);
    expect(none.failure.reason).toBe('no-applicable-repair');
    expect(none.result.page.records).toEqual([map]);
    // The scope narrows. It adds nothing.
    const narrowed = await repairs.propose([at(page)], { scope: ['src/a.js'] });
    expect(narrowed.result.page.records[0]).toMatchObject({
      status: 'unsupported',
      reason: 'out-of-scope',
    });
    expect(
      (await repairs.propose([at(page)], { scope: [page] })).result.page
        .records,
    ).toEqual([proposed]);

    // One page at a time, every entry once.
    const seen = [];
    let next = {
      operation: 'repair.propose',
      input: {
        rev: repairs.revision,
        diagnostics: files.map(at),
        page: { offset: 0, limit: 1 },
      },
    };
    while (next != null) {
      const part = await repairs.call(next.operation, next.input);
      expect(part.outcome).toBe('success');
      expect(part.result.totals).toEqual(totals);
      seen.push(...part.result.page.records);
      [next] = part.references;
    }
    expect(seen).toEqual(list.records);
  } finally {
    await repairs.project.close();
  }
});

test('a record that another one causes and a design-system record get no proposal', () => {
  const fix = {
    kind: 'use-declared-variant-value',
    applicability: 'valid-choice',
    candidates: { domain: { list: 'fix' } },
  };
  const record = {
    role: 'page',
    code: 'PMS_INVALID_VARIANT_VALUE',
    fixes: [fix],
  };
  expect(unsupportedRepair(record)).toBeNull();
  for (const [change, status, reason] of [
    [
      { relations: [{ kind: 'caused-by' }] },
      'consequence',
      'consequence-of-another-diagnostic',
    ],
    [{ role: 'design-system' }, 'unsupported', 'requires-design-system-role'],
    // An unstated role is no proof that the design system must change.
    [{ role: null }, 'unsupported', 'no-operation-for-fix'],
    [{ role: null, fixes: undefined }, 'unsupported', 'no-validated-fix'],
    [{ fixes: undefined }, 'unsupported', 'no-validated-fix'],
    [
      {
        fixes: [
          { ...fix, applicability: 'not-applicable', unavailable: 'unknown' },
        ],
      },
      'unsupported',
      'cause-unknown',
    ],
    [
      {
        fixes: [
          {
            ...fix,
            applicability: 'not-applicable',
            unavailable: 'empty-domain',
          },
        ],
      },
      'unsupported',
      'empty-domain',
    ],
  ])
    expect(unsupportedRepair({ ...record, ...change })).toEqual({
      status,
      reason,
    });
});

test('an unresolved import of a page asks for no design-system change', async () => {
  const repairs = await openRepairs({
    sources: {
      [page]: `${header}import { x } from './gone';\nexport { x };\n`,
    },
  });
  try {
    const { result } = await repairs.propose([0]);
    expect(result.page.records).toMatchObject([
      {
        rule: 'coverage.local-imports',
        status: 'unsupported',
        reason: 'fix-is-placeholder',
        next: [{ step: 'edit-source' }],
      },
    ]);
  } finally {
    await repairs.project.close();
  }
});

test('only a recipe call that is a whole top-level value gets a proposal', async () => {
  const call = "r.button({ variant: 'bad' })";
  const sources = {
    'src/a.js': `export const a = ${call};`,
    'src/b.js': `import { props } from '../generated/design.pandamstyle';\nexport const b = props(${call});`,
    'src/c.js': `export const c = (on) => (on ? ${call} : null);`,
  };
  const repairs = await openRepairs({
    sources: Object.fromEntries(
      Object.entries(sources).map(([file, text]) => [
        file,
        `${header}${text}\n`,
      ]),
    ),
  });
  try {
    const { result } = await repairs.project.dispatch('check', {
      rev: repairs.revision,
    });
    const { diagnostics } = result.document;
    expect(diagnostics.map(({ code }) => code)).toEqual(
      Array(3).fill('PMS_INVALID_VARIANT_VALUE'),
    );
    const { records } = (await repairs.propose([0, 1, 2])).result.page;
    expect(
      records.map(({ diagnostic, status, reason }) => [
        diagnostics[diagnostic].source.file,
        status,
        reason,
      ]),
    ).toEqual([
      ['src/a.js', 'proposed', null],
      ['src/b.js', 'unsupported', 'no-safe-anchor'],
      ['src/c.js', 'unsupported', 'no-safe-anchor'],
    ]);
  } finally {
    await repairs.project.close();
  }
});

test('proposing is repeatable, reads the current revision only and creates nothing', async () => {
  const repairs = await openRepairs();
  const { project, revision } = repairs;
  try {
    const before = await observe(project, revision);
    const consult = (input, options) =>
      project.dispatch('repair.propose', input, {}, options);
    const input = { rev: revision, diagnostics: [0] };
    const first = await consult(input);
    expect(first.outcome).toBe('success');
    expect(JSON.stringify(await consult(input))).toBe(JSON.stringify(first));
    expect(repairs.manager()).toBeNull();

    const refusals = {
      'index-out-of-range': await consult({ rev: revision, diagnostics: [1] }),
      'before-start': await consult(input, { signal: AbortSignal.abort() }),
      'revision-mismatch': await consult({
        ...input,
        rev: { ...revision, revisionId: revision.revisionId + 1 },
      }),
    };
    // Bytes that the owner did not analyse get no proposal.
    for (const bytes of [
      Buffer.from(`${badButton}\n`),
      Buffer.concat([Buffer.from(badButton), Buffer.from([0xff])]),
    ]) {
      fs.writeFileSync(project.fixture.src(page), bytes);
      const drifted = await consult(input);
      expect(drifted.result.page.records).toMatchObject([
        { status: 'unsupported', reason: 'source-changed' },
      ]);
      expect(drifted.result.page.records[0]).not.toHaveProperty('source');
    }
    fs.writeFileSync(project.fixture.src(page), badButton);
    expect(repairs.manager()).toBeNull();
    expect(await observe(project, revision)).toEqual(before);

    await project.session.applyChanges(emptyMutation(revision));
    refusals['not-validated'] = await consult({
      ...input,
      rev: await project.revision(),
    });
    for (const [reason, response] of Object.entries(refusals)) {
      expectDeclared('repair.propose', response);
      expect(response.failure.reason).toBe(reason);
      expect(response.result).toBeNull();
    }
  } finally {
    await project.close();
  }
});

test('a file that is not valid UTF-8 gets no proposal, even when the owner analysed it', async () => {
  // The owner decodes the byte, so an edit of its text would re-encode it.
  const repairs = await openRepairs({
    sources: {
      [page]: Buffer.concat([
        Buffer.from(badButton + '// '),
        Buffer.from([0xff, 0x0a]),
      ]),
    },
  });
  try {
    const { result } = await repairs.propose();
    expect(result.page.records).toMatchObject([
      { code: 'PMS_INVALID_VARIANT_VALUE', reason: 'source-changed' },
    ]);
  } finally {
    await repairs.project.close();
  }
});

test('an operation without its grant is denied before its input is read', async () => {
  const repairs = await openRepairs();
  try {
    const mint = (grant) => repairs.binding.mintCapability({ grants: [grant] });
    for (const [operation, grant, other] of [
      ['repair.propose', 'consult', 'simulate'],
      ['repair.simulate', 'simulate', 'consult'],
    ]) {
      const call = (capability) =>
        repairs.call(operation, { malformed: true }, { capability });
      expect(await call(mint(other))).toMatchObject({
        outcome: 'denied-access',
        failure: { reason: 'missing-grant', capability: `grant:${grant}` },
      });
      expect((await call(mint(grant))).outcome).toBe('invalid-input');
    }
    expect(repairs.manager()).toBeNull();
  } finally {
    await repairs.project.close();
  }
});

qualifiedTest(
  'a simulation keeps a resolved repair for its binding and changes neither the owner nor the disk',
  async () => {
    // A valid revision is published first, so a ticket and artifacts exist.
    const repairs = await openRepairs({ sources: {} });
    const { project } = repairs;
    let watcher;
    try {
      await project.session.compile(repairs.revision);
      fs.writeFileSync(project.fixture.src(page), badButton);
      await project.session.applyChanges(emptyMutation(repairs.revision));
      const revision = await project.revision();
      await project.session.validate(revision);
      const runs = await countChecks(repairs);
      const events = jest.fn();
      watcher = await project.session.watch({
        debounceMs: 20,
        onRevision: events,
        onError: events,
        onResync: events,
      });
      const before = await observe(project, revision);
      const proposed = await repairs.call('repair.propose', {
        rev: revision,
        diagnostics: [0],
      });
      const [{ alternatives, target }] = proposed.result.page.records;
      const [{ alternativeId, changeHash }] = alternatives.entries;
      const input = {
        rev: revision,
        selection: { diagnostic: 0, alternativeId },
        changeHash,
      };
      const response = await repairs.call('repair.simulate', input);
      expect(response).toMatchObject({
        outcome: 'success',
        identities: { revision },
        result: {
          proposalId: expect.any(String),
          selection: input.selection,
          changeHash,
          target,
          verdict: { ok: true, complete: true },
          effects: {
            target: { state: 'resolved', evidence: 'revision-accepted' },
            other: { resolved: 0, unknown: 0, persisting: 0, superseded: 0 },
            revealedOrIntroduced: { total: 0, entries: [] },
          },
          attempt: { continuity: 'first-attempt', recorded: false },
          decision: 'caller',
          equivalence: 'none',
          notEstablished: expect.arrayContaining(['visual-intent']),
          unreleasedCandidate: null,
          next: [{ step: 'edit-source' }],
        },
      });
      const { proposalId } = response.result;
      const record = repairs.retained(proposalId);
      expect(record.changeHash).toBe(changeHash);
      // The name is opaque, and no digest of the record leaves the owner.
      const text = JSON.stringify([proposed, response]);
      for (const digest of [
        record.proposalDigest,
        record.inputDigest,
        record.baseDigest,
        record.evidenceDigest,
        record.payloadDigest,
        record.modulesDigest,
        record.base.definitionVersion,
        record.base.designSystem.registryDigest,
      ]) {
        expect(digest).toEqual(expect.any(String));
        expect(text).not.toContain(digest);
      }

      // The same selection runs a new check and names the same record.
      const again = await repairs.call('repair.simulate', input);
      expect(again.result).toEqual(response.result);
      expect(runs.checks).toBe(2);
      expect(repairs.retained(proposalId)).toBe(record);
      expect(
        JSON.stringify(
          await repairs.call('repair.propose', {
            rev: revision,
            diagnostics: [0],
          }),
        ),
      ).toBe(JSON.stringify(proposed));

      await delay(50);
      expect(events).not.toHaveBeenCalled();
      expect(await observe(project, revision)).toEqual(before);

      const other = await repairs.bind();
      expect(repairs.retained(proposalId, other.binding)).toBeNull();
      for (const { call } of [repairs, other])
        expect(
          await call('candidate.read', {
            candidateId: proposalId,
            part: 'summary',
          }),
        ).toMatchObject({ failure: { reason: 'unknown-candidate' } });

      await project.session.applyChanges(emptyMutation(revision));
      const stale = await repairs.call('repair.simulate', input);
      expectDeclared('repair.simulate', stale);
      expect(stale.outcome).toBe('stale-revision');
      expect(repairs.retained(proposalId)).toBeNull();
      await project.close();
      const closed = await repairs.call('repair.simulate', input);
      expect(closed.outcome).toBe('denied-access');
      expect(repairs.retained(proposalId)).toBeNull();
      expect(runs.checks).toBe(2);
    } finally {
      watcher?.close();
      await project.close();
    }
  },
);

qualifiedTest(
  'a repair is kept while another file stays refused, and never when its target is not resolved',
  async () => {
    const repairs = await openRepairs({
      sources: {
        [page]: badButton,
        [second]: header + button('first') + button('last'),
      },
    });
    const { project, revision } = repairs;
    try {
      const runs = await countChecks(repairs);
      const { value } = await repairs.hooks.document(revision, {
        candidateLimit: 0,
      });
      const files = value.document.diagnostics.map(({ source }) => source.file);
      expect(files).toHaveLength(3);
      const before = await observe(project, revision);
      const kept = await repairs.call(
        'repair.simulate',
        await repairs.selection('primary', files.indexOf(page)),
      );
      expectDeclared('repair.simulate', kept);
      expect(kept).toMatchObject({
        outcome: 'constraint-violation',
        failure: { reason: 'candidate-invalid' },
        result: {
          verdict: { ok: false, complete: true },
          effects: {
            target: { state: 'resolved', evidence: 'file-accepted' },
            other: { resolved: 0, unknown: 0, persisting: 2, superseded: 0 },
            revealedOrIntroduced: { total: 0 },
          },
          next: [{ step: 'inspect-diagnostic' }],
        },
      });
      expect(repairs.retained(kept.result.proposalId)).not.toBeNull();

      // The second error of the same file hides the proof of the first one.
      const input = await repairs.selection('primary', files.indexOf(second));
      const proposed = await repairs.propose([files.indexOf(second)]);
      const { startPromotion } = repairs.manager();
      expect(startPromotion).toEqual(expect.any(Function));
      const lost = await repairs.call('repair.simulate', input);
      expect(lost).toMatchObject({
        outcome: 'constraint-violation',
        failure: { reason: 'candidate-invalid' },
        result: {
          proposalId: null,
          effects: {
            target: { state: 'unknown', evidence: 'revision-not-accepted' },
          },
          attempt: { recorded: true },
        },
      });
      // Another choice cannot show more: the file needs both corrections.
      expect(lost.result.next).toEqual([{ step: 'edit-source' }]);
      expect(runs.checks).toBe(2);
      // The same edit keeps its identifier, and it is not checked again.
      expect(
        JSON.stringify(await repairs.propose([files.indexOf(second)])),
      ).toBe(JSON.stringify(proposed));
      const repeated = await repairs.call('repair.simulate', input);
      expectDeclared('repair.simulate', repeated);
      expect(repeated).toMatchObject({
        failure: { reason: 'repair-attempt-repeated' },
        result: {
          proposalId: null,
          next: [{ step: 'choose-candidate' }, { step: 'edit-source' }],
        },
      });
      expect(runs.checks).toBe(2);
      expect(await observe(project, revision)).toEqual(before);
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'a refusal, a cancellation and a time limit keep nothing and change nothing',
  async () => {
    const repairs = await openRepairs({ candidateLimits: { capacity: 1 } });
    const { project, revision } = repairs;
    try {
      const controller = new AbortController();
      let act = () => {};
      const runs = await countChecks(repairs, () => act());
      const before = await observe(project, revision);
      const valid = await repairs.selection();
      const simulate = (change = {}, options) =>
        repairs.call('repair.simulate', { ...valid, ...change }, options);
      const expectNothing = async (response, reason) => {
        expectDeclared('repair.simulate', response);
        expect(response.failure.reason).toBe(reason);
        expect(response.result.proposalId).toBeNull();
        expect(response.result.next.length).toBeGreaterThan(0);
        expect(await observe(project, revision)).toEqual(before);
      };
      const { diagnostic } = valid.selection;
      await expectNothing(
        await simulate({
          selection: { diagnostic, alternativeId: '0'.repeat(64) },
        }),
        'unknown-alternative',
      );
      await expectNothing(
        await simulate({ selection: { ...valid.selection, diagnostic: 9 } }),
        'index-out-of-range',
      );
      await expectNothing(
        await simulate({ changeHash: '0'.repeat(64) }),
        'change-mismatch',
      );
      await expectNothing(await simulate({ scope: [second] }), 'out-of-scope');
      expect(repairs.manager()).toBeNull();

      act = () => controller.abort();
      await expectNothing(
        await simulate({}, { signal: controller.signal }),
        'cancelled',
      );
      expect(runs.checks).toBe(1);
      act = () => {};
      // The candidate of a cancelled run is gone: the single slot is free.
      expect((await simulate()).outcome).toBe('success');
      expect(runs.checks).toBe(2);
      // The table of kept records is full, and it drops none.
      const full = await repairs.call(
        'repair.simulate',
        await repairs.selection('secondary'),
      );
      await expectNothing(full, 'retained-candidate-capacity');
      expect(full.outcome).toBe('limit-exceeded');
    } finally {
      await project.close();
    }

    const slow = await openRepairs();
    try {
      const jobs = createCandidateWorkerJobs({ timeoutMs: 60_000 });
      const short = createCandidateWorkerJobs({ timeoutMs: 1 });
      await slow.hooks.ownCandidateWorkerJobs(() => ({
        start: (entry, data) =>
          (data.probe?.mode === 'project' ? short : jobs).start(entry, data),
        close: () => Promise.all([jobs.close(), short.close()]),
      }));
      const before = await observe(slow.project, slow.revision);
      const response = await slow.call(
        'repair.simulate',
        await slow.selection(),
      );
      expectDeclared('repair.simulate', response);
      expect(response).toMatchObject({
        outcome: 'limit-exceeded',
        failure: { reason: 'time-limit' },
        result: { proposalId: null, next: [{ step: 'retry-later' }] },
      });
      expect(await observe(slow.project, slow.revision)).toEqual(before);
    } finally {
      await slow.project.close();
    }
  },
);

qualifiedTest(
  'neither answer nor log depends on a private declaration, its value or its size',
  async () => {
    const written = [];
    const capture = (text) => {
      written.push(String(text));
      return true;
    };
    const spies = [
      ...['log', 'info', 'warn', 'error', 'debug'].map((name) =>
        jest.spyOn(console, name).mockImplementation(capture),
      ),
      ...[process.stdout, process.stderr].map((stream) =>
        jest.spyOn(stream, 'write').mockImplementation(capture),
      ),
    ];
    const transcriptOf = async (edit) => {
      const repairs = await openRepairs({
        definition: edit,
        // One private value below is longer than this whole budget.
        candidateLimits: { snapshotBytes: 4 * 1024 * 1024 },
      });
      try {
        const input = await repairs.selection();
        const answers = [
          await repairs.propose(),
          await repairs.call('repair.simulate', input),
          await repairs.call('repair.simulate', {
            ...input,
            changeHash: '0'.repeat(64),
          }),
        ];
        expect(answers.map(({ outcome }) => outcome)).toEqual([
          'success',
          'success',
          'invalid-input',
        ]);
        const { sessionId, projectId } = repairs.revision;
        return JSON.stringify(answers)
          .replaceAll(answers[1].result.proposalId, 'proposal')
          .replaceAll(sessionId, 'session')
          .replaceAll(projectId, 'project');
      } finally {
        await repairs.project.close();
      }
    };
    const probe = (value) => (definition) => {
      definition.tokens.spacing.repairProbe = { value, visibility: 'private' };
    };
    let transcripts;
    try {
      transcripts = [
        await transcriptOf(probe('7319px')),
        await transcriptOf(probe('7320px')),
        await transcriptOf(probe(`calc(1px +${' '.repeat(5_000_000)}7319px)`)),
        // The dark theme gives this private value to a public token.
        await transcriptOf((definition) => {
          probe('7319px')(definition);
          const { gray } = definition.tokens.colors;
          expect(gray['800'].visibility).toBe('private');
          gray['800'] = { ...gray['800'], value: '#1e293c' };
        }),
      ];
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    for (const transcript of transcripts) {
      expect(transcript).toBe(transcripts[0]);
      expect(transcript).not.toMatch(/repairProbe|73(19|20)px/);
    }
    expect(written).toEqual([]);
  },
);

test('a module authors the design system by its import or by its object', () => {
  for (const source of [
    "import { token } from '@pandamstyle/compiler/config';",
    "import type { Definition } from '@pandamstyle/compiler';",
    "export { token } from '@pandamstyle/compiler/config';",
    "const c = require('@pandamstyle/compiler');",
    "const c = await import('@pandamstyle/compiler/config');",
    "export default { systemId: 'mine', tokens: {} };",
    "export default { 'systemId': name, recipes };",
    "const d = { systemId: 'system@1' };",
  ])
    expect(authorsDesignSystem(source, 'system@1')).toBe(true);
  for (const source of [
    badButton,
    "import { props } from '@pandamstyle/core';",
    "// '@pandamstyle/compiler'\nexport const a = '@pandamstyle/compiler';",
    "export const link = { systemId: 'other' };",
    'const systemId = (',
  ])
    expect(authorsDesignSystem(source, 'system@1')).toBe(false);
});

qualifiedTest(
  'no candidate can change a file that the definition comes from',
  async () => {
    const definition = 'src/design/system.js';
    const values = 'src/design/values.js';
    const repairs = await openRepairs({ sources: {} });
    const { project } = repairs;
    try {
      const fixture = fs.readFileSync(
        project.fixture.sharedDefinitionPath,
        'utf8',
      );
      const files = {
        [definition]: `import { gap } from './values';\nexport { gap };\n${fixture}`,
        [values]: "export const gap = '8px';\n",
        [page]: badButton,
      };
      for (const [file, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(project.fixture.src(file)), {
          recursive: true,
        });
        fs.writeFileSync(project.fixture.src(file), text);
      }
      await project.session.applyChanges(emptyMutation(repairs.revision));
      const rev = await project.revision();
      await project.session.validate(rev);
      const check = async (file, edits) => {
        const created = await repairs.call('candidate.create', {
          rev,
          changes: [
            edits == null
              ? {
                  kind: 'delete',
                  path: file,
                  expectedSha256: sha256(files[file]),
                }
              : {
                  kind: 'edit',
                  path: file,
                  expectedSha256: sha256(files[file]),
                  edits,
                },
          ],
        });
        expect(created.outcome).toBe('success');
        const { candidateId, changeHash } = created.result.receipt;
        const checked = await repairs.call('candidate.check', {
          candidateId,
          changeHash,
        });
        await repairs.call('candidate.discard', { candidateId });
        return checked;
      };
      const start = files[definition].indexOf("'8px'");
      for (const [file, edits] of [
        [definition, [{ start, end: start + 5, text: "'9px'" }]],
        [definition, null],
        [values, [{ start: 19, end: 24, text: "'9px'" }]],
      ]) {
        const refused = await check(file, edits);
        expectDeclared('candidate.check', refused);
        expect(refused).toMatchObject({
          outcome: 'constraint-violation',
          failure: { reason: 'definition-source' },
          result: {
            verdict: null,
            receipt: { state: 'failed', evidenceDigest: null },
          },
        });
      }
      // The twin: an ordinary page of the same project gets its verdict, and
      // no digest of the evidence, which covers the definition file.
      const bad = badButton.indexOf("'bad'");
      expect(
        await check(page, [{ start: bad, end: bad + 5, text: "'primary'" }]),
      ).toMatchObject({
        outcome: 'success',
        result: {
          verdict: { ok: true, complete: true },
          receipt: { evidenceDigest: null },
        },
      });
      const { result } = await repairs.call('repair.propose', {
        rev,
        diagnostics: [0],
      });
      expect(result.page.records[0].source.path).toBe(page);
    } finally {
      await project.close();
    }
  },
);
