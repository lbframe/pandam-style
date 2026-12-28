/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRepairAttempts } from '../../src/agent/repair/attempts.js';
import { repairBaseline } from '../../src/agent/repair/comparison.js';
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';
import { sha256 } from './agent-audit-support.js';
import {
  compiler,
  emptyMutation,
  openAgentProject,
  request,
} from './agent-helpers.js';

jest.setTimeout(90_000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const page = 'src/page.js';
const recipeImport =
  "import { create, recipes as r } from '../generated/design.pandamstyle';\n";
const badButton =
  recipeImport + "export const button = r.button({ variant: 'bad' });\n";

/** A validated project whose page selects an undeclared variant value. */
async function openRepair({ candidateLimits, source = badButton } = {}) {
  const project = await openAgentProject('valid', {
    prepare(fixture) {
      fs.writeFileSync(fixture.src(page), source);
    },
  });
  const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
  const binding = await compiler.createAgentBinding({
    session: project.session,
    candidateLimits,
  });
  const capability = binding.mintCapability({ grants: ['simulate'] });
  const revision = await project.revision();
  await project.session.validate(revision);
  const base = await hooks.candidateBase(revision);
  const { value } = await hooks.document(revision, { candidateLimit: 8 });
  const { document } = value;

  return {
    project,
    hooks,
    binding,
    capability,
    revision,
    base,
    document,
    dispatch: (action, input) =>
      binding.dispatch(request(`candidate.${action}`, input), { capability }),
    /** A proposal with trusted evidence, for choices the selector refuses. */
    propose(value, { from = base, baseline, ...changed } = {}) {
      const start = source.indexOf("'bad'");
      return compiler.prepareRepairProposal(
        from,
        {
          file: page,
          role: 'page',
          source,
          requests: [
            {
              kind: 'use-declared-variant-value',
              revision: from.revision,
              applicability: 'valid-choice',
              value,
              site: {
                file: page,
                kind: 'variant-value',
                sourceDigest: sha256(source),
                via: 'direct',
                node: { start, end: start + 5, type: 'StringLiteral' },
              },
              ...changed,
            },
          ],
        },
        baseline === undefined ? repairBaseline(document, 0) : baseline,
      );
    },
    simulate: (proposal, options = {}) =>
      compiler.simulateRepairProposal(
        options.binding ?? binding,
        proposal,
        proposal.proposalDigest,
        { capability, ...options },
      ),
    retained: (id, owner = binding) =>
      compiler.checkedRepairSource(project.session, owner).resolveCandidate(id),
  };
}

/** Real workers, with a replacement for the outcome of a project check. */
function interceptChecks(repair, state) {
  return repair.hooks.ownCandidateWorkerJobs(() => {
    const jobs = createCandidateWorkerJobs({ timeoutMs: 60_000 });
    return {
      close: jobs.close,
      start(entry, data) {
        if (data.probe?.mode === 'project' && state.check != null)
          return state.check(() => jobs.start(entry, data), data);
        return jobs.start(entry, data);
      },
    };
  });
}

const settled = (outcome) => ({
  result: Promise.resolve(outcome),
  cancel() {},
});

test('a proposal needs the source, anchor, position, role and choice its diagnostic attests', async () => {
  const repair = await openRepair();
  const { hooks, revision, project } = repair;
  try {
    const prepare = (change = () => {}, source = badButton) =>
      compiler.prepareDiagnosticRepairProposals(
        {
          candidateBase: hooks.candidateBase,
          async document(...args) {
            const { value } = await hooks.document(...args);
            const document = structuredClone(value.document);
            change(document.diagnostics[0]);
            return { value: { ...value, document } };
          },
        },
        { revision, index: 0, source },
      );

    const start = badButton.indexOf("'bad'");
    const { status, proposals } = await prepare();
    expect(status).toBe('prepared');
    const attested = repair.document.diagnostics[0].candidates;
    expect(proposals.map(({ value }) => value)).toEqual(
      attested.map(({ value }) => value),
    );
    for (const { value, proposal } of proposals) {
      expect(proposal.changes).toEqual([
        {
          kind: 'edit',
          path: page,
          expectedSha256: sha256(badButton),
          edits: [{ start, end: start + 5, text: `'${value}'` }],
        },
      ]);
    }

    for (const [reason, change] of [
      ['no-validated-fix', (item) => (item.role = 'system')],
      ['no-validated-fix', (item) => (item.code = 'PMS_FORBIDDEN_IMPORT')],
      [
        'no-validated-fix',
        (item) => (item.fixes[0].applicability = 'placeholder'),
      ],
      [
        'no-validated-fix',
        (item) => (item.fixes[0].candidates.domain.list = 'candidates'),
      ],
      ['no-safe-anchor', (item) => (item.identity.anchor = 'position')],
      ['no-safe-anchor', (item) => (item.identity.scope.kind = 'project')],
      ['no-safe-anchor', (item) => (item.identity.site = '0'.repeat(64))],
      ['no-safe-anchor', (item) => (item.source.line += 1)],
      ['no-safe-anchor', (item) => (item.source.column += 1)],
      ['no-safe-anchor', (item) => (item.context.axis = 'size')],
      ['no-safe-anchor', (item) => (item.context.value = 'other')],
      ['no-safe-anchor', (item) => (item.identity.scope.file = 'src/other.js')],
      [
        'source-changed',
        (item) => (item.identity.sourceDigest = '0'.repeat(64)),
      ],
    ]) {
      expect(await prepare(change)).toMatchObject({
        status: 'refused',
        reason,
        proposals: [],
      });
    }
    expect(await prepare(undefined, `${badButton}\n`)).toMatchObject({
      status: 'refused',
      reason: 'source-changed',
    });

    const baseline = repairBaseline(repair.document, 0);
    const [entry] = baseline.entries;
    for (const other of [
      { ...baseline, target: undefined },
      { ...baseline, origin: { ...baseline.origin, revisionId: 99 } },
      {
        ...baseline,
        entries: [{ ...entry, scope: { kind: 'file', file: 'src/other.js' } }],
      },
      { ...baseline, entries: [{ ...entry, sourceDigest: sha256('') }] },
    ]) {
      expect(repair.propose('primary', { baseline: other })).toMatchObject({
        status: 'refused',
        reason: 'baseline-mismatch',
      });
    }

    await project.session.applyChanges(emptyMutation(revision));
    await expect(prepare()).rejects.toThrow('PMS_STALE_REVISION');
  } finally {
    await project.close();
  }
});

test('a proposal digest follows each input it names and holds no private identity', async () => {
  const repair = await openRepair();
  const { base } = repair;
  try {
    const { proposalDigest } = repair.propose('primary');
    const digestOf = (options, value = 'primary') => {
      const proposal = repair.propose(value, options);
      expect(proposal.status).toBe('prepared');
      return proposal.proposalDigest;
    };
    const baseline = repairBaseline(repair.document, 0);
    const [entry] = baseline.entries;
    const moved = {
      ...base.revision,
      revisionId: base.revision.revisionId + 1,
    };
    const inputs = {
      changes: digestOf({}, 'secondary'),
      revision: digestOf({
        from: { ...base, revision: moved },
        baseline: { ...baseline, origin: moved },
      }),
      system: digestOf({
        from: {
          ...base,
          designSystem: { ...base.designSystem, systemId: 'x' },
        },
      }),
      discovery: digestOf({
        from: { ...base, discovery: { ...base.discovery, digest: 'x' } },
      }),
      decision: digestOf({ applicability: 'equivalent' }),
      targetId: digestOf({
        baseline: { ...baseline, entries: [{ ...entry, id: 'x' }] },
      }),
      targetSite: digestOf({
        baseline: { ...baseline, entries: [{ ...entry, site: 'x' }] },
      }),
      noTarget: digestOf({ baseline: null }),
    };
    expect(new Set([proposalDigest, ...Object.values(inputs)]).size).toBe(
      Object.keys(inputs).length + 1,
    );

    // A digest over a private identity would confirm a guess about it.
    for (const from of [
      {
        ...base,
        designSystem: { ...base.designSystem, registryDigest: 'guess' },
      },
      { ...base, definitionVersion: 'guess' },
    ])
      expect(digestOf({ from })).toBe(proposalDigest);
    const text = JSON.stringify(repair.propose('primary'));
    expect(text).not.toContain(base.designSystem.registryDigest);
    expect(text).not.toContain(base.definitionVersion);
  } finally {
    await repair.project.close();
  }
});

test('only an analysed page of an accepted revision proves a resolved target', async () => {
  const repair = await openRepair();
  try {
    const { base, document } = repair;
    const { rootDir } = repair.binding.paths();
    const absolute = path.resolve(rootDir, page);
    const compare = ({
      ok = true,
      diagnostics = [],
      analysed = [absolute],
      digest = 'edited',
      identity = {},
      artifact = null,
    } = {}) =>
      compiler.compareRepair(
        {
          _consumerSourceDigest: (file) => (file === absolute ? digest : null),
          _consumerComparisonCoverage: () => ({ analysed: new Set(analysed) }),
          _artifactFor: (file) => (file === absolute ? artifact : null),
          _repairDomain: () => null,
          _currentDesignSystemSnapshot: () =>
            identity && { identity: { ...base.designSystem, ...identity } },
        },
        { ok, diagnostics },
        base,
        repairBaseline(document, 0),
        rootDir,
      ).target;

    // Another file keeps the revision refused, but this one compiled.
    const elsewhere = {
      code: 'PMS_COVERAGE_GAP',
      message: 'gap',
      severity: 'error',
      source: { file: path.resolve(rootDir, 'src/other.js') },
    };
    const refusal = { ok: false, diagnostics: [elsewhere], artifact: {} };
    expect(compare(refusal)).toEqual({
      state: 'resolved',
      evidence: 'file-accepted',
    });
    for (const change of [
      { artifact: null },
      { diagnostics: [{ ...elsewhere, source: { file: absolute } }] },
      { diagnostics: [{ ...elsewhere, source: null }] },
    ])
      expect(compare({ ...refusal, ...change })).toEqual({
        state: 'unknown',
        evidence: 'revision-not-accepted',
      });

    expect(compare()).toEqual({
      state: 'resolved',
      evidence: 'revision-accepted',
    });
    for (const [evidence, options] of [
      ['evidence-unavailable', { analysed: [] }],
      ['evidence-unavailable', { digest: null }],
      ['revision-not-accepted', { ok: false }],
      [
        'revision-not-accepted',
        { diagnostics: [{ code: 'PMS_COVERAGE_GAP', message: 'gap' }] },
      ],
      ['design-system-unavailable', { identity: null }],
      ['design-system-unavailable', { identity: { systemId: 'other' } }],
      ['design-system-unavailable', { identity: { registryDigest: 'other' } }],
    ])
      expect(compare(options)).toEqual({ state: 'unknown', evidence });
  } finally {
    await repair.project.close();
  }
});

test('any captured input reopens a failed attempt and only the first settlement counts', () => {
  const revision = { projectId: 'p', sessionId: 's', revisionId: 1 };
  const entry = {
    id: 'id',
    site: 'site',
    anchor: 'structural',
    scope: { kind: 'file', file: page },
    sourceDigest: 'source',
  };
  const baseline = {
    origin: revision,
    entries: [entry],
    target: 0,
    targetCause: { class: 'composition', reason: 'invalid-variant-value' },
  };
  const base = {
    revision,
    sources: { [page]: 'source' },
    designSystem: { systemId: 'system', registryDigest: 'registry' },
    definitionVersion: 'definition',
    configDigest: 'config',
    sourcesDigest: 'sources',
    targetsDigest: 'targets',
    targetResolutionDigest: 'resolution',
    babelTargetsDigest: 'babel',
  };
  const candidate = { base, changeHash: 'change', compilerDigest: 'compiler' };
  const ledger = createRepairAttempts();
  const failure = ledger.begin(baseline, candidate);
  expect(failure.continuity).toBe('first-attempt');
  expect(failure.finish('persisting')).toBe(true);
  // The owner releases on every exit. That must not erase the failure.
  expect(failure.finish()).toBe(true);
  expect(ledger.begin(baseline, candidate)).toEqual({
    reason: 'repair-attempt-repeated',
  });
  const next = { ...revision, revisionId: 2 };
  expect(
    ledger.begin(
      { ...baseline, origin: next },
      { ...candidate, base: { ...base, revision: next } },
    ),
  ).toEqual({ reason: 'repair-attempt-repeated' });

  for (const changed of [
    ...Object.keys(base)
      .filter((name) => name !== 'revision' && name !== 'sources')
      .map((name) => ({ base: { ...base, [name]: 'changed' } })),
    { compilerDigest: 'changed' },
  ]) {
    const attempt = ledger.begin(baseline, { ...candidate, ...changed });
    expect(attempt.continuity).toBe('inputs-changed');
    attempt.finish();
  }

  for (const unproven of [
    { ...baseline, targetCause: null },
    { ...baseline, origin: next },
    { ...baseline, entries: [{ ...entry, anchor: 'position' }] },
    { ...baseline, entries: [{ ...entry, sourceDigest: 'other' }] },
    { ...baseline, entries: [{ ...entry, scope: { kind: 'project' } }] },
  ])
    expect(ledger.begin(unproven, candidate)).toEqual({
      continuity: 'unproven',
    });
});

qualifiedTest(
  'every exit of a check frees its attempt, and only an attested failure is kept',
  async () => {
    const repair = await openRepair({ candidateLimits: { capacity: 2 } });
    const { project, revision, dispatch } = repair;
    const state = {};
    try {
      await interceptChecks(repair, state);
      const proposal = repair.propose('another-invalid-choice');
      const graph = 'f'.repeat(64);
      for (const [reason, check] of [
        [
          'worker-crashed',
          () => settled({ ok: false, reason: 'worker-crashed' }),
        ],
        ['time-limit', () => settled({ ok: false, reason: 'time-limit' })],
        [
          'base-diverged',
          () =>
            settled({
              ok: true,
              value: { ok: false, reason: 'base-diverged' },
            }),
        ],
        [
          'candidate-incomplete',
          () =>
            settled({ ok: true, value: { ok: false, reason: 'undeclared' } }),
        ],
        [
          'compiler-identity-mismatch',
          () => settled({ ok: true, value: { ok: true, graphDigest: graph } }),
        ],
        [
          'check-concurrency',
          () => ({ refused: 'check-concurrency', ...settled({ ok: false }) }),
        ],
        [
          'check-concurrency',
          () => settled({ ok: false, reason: 'check-concurrency' }),
        ],
        // A fault in the start of the worker or in the settlement itself.
        [
          expect.any(String),
          () => {
            throw new Error('start fault');
          },
        ],
        [
          expect.any(String),
          (_start, data) =>
            settled({
              ok: true,
              value: {
                ok: true,
                graphDigest: data.expectedDigest,
                projectEvidence: {},
              },
            }),
        ],
      ]) {
        state.check = check;
        expect(await repair.simulate(proposal)).toMatchObject({
          status: 'refused',
          reason,
        });
      }

      // Cancellation and discard while the check runs.
      for (const action of ['cancel', 'discard']) {
        const id = {};
        state.check = (start) => {
          const job = start();
          id.pending = dispatch(action, { candidateId: id.value });
          return job;
        };
        const observed = {
          dispatch(value, options) {
            id.value ??= value.input.candidateId;
            return repair.binding.dispatch(value, options);
          },
        };
        expect(
          await repair.simulate(proposal, { binding: observed }),
        ).toMatchObject({ status: 'refused', reason: 'cancelled' });
        expect((await id.pending).outcome).toBe('success');
      }

      state.check = null;
      expect(await repair.simulate(proposal)).toMatchObject({
        reason: 'target-not-resolved',
        attempt: { continuity: 'first-attempt', recorded: true },
      });
      expect(await repair.simulate(proposal)).toMatchObject({
        reason: 'repair-attempt-repeated',
      });
      expect(await project.revision()).toEqual(revision);
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'an edit whose target stays unknown runs once until its inputs change',
  async () => {
    // The second error keeps the revision refused, whatever the first becomes.
    const source =
      badButton + "export const other = r.button({ variant: 'worse' });\n";
    const repair = await openRepair({ source });
    let runs = 0;
    const state = {
      check(start) {
        runs += 1;
        return start();
      },
    };
    try {
      await interceptChecks(repair, state);
      const proposal = repair.propose('primary');
      expect(await repair.simulate(proposal)).toMatchObject({
        status: 'refused',
        reason: 'candidate-invalid',
        attempt: { continuity: 'first-attempt', recorded: true },
        effects: { simulated: { target: { state: 'unknown' } } },
      });
      expect(await repair.simulate(proposal)).toMatchObject({
        reason: 'repair-attempt-repeated',
        next: [{ step: 'choose-candidate' }, { step: 'edit-source' }],
        simulation: null,
      });
      expect(runs).toBe(1);
    } finally {
      await repair.project.close();
    }
  },
);

qualifiedTest(
  'a resolved target and a retained repair need complete, unambiguous evidence',
  async () => {
    const repair = await openRepair();
    const { project } = repair;
    const state = {};
    try {
      await interceptChecks(repair, state);
      const proposal = repair.propose('primary');
      // Edit the real message of a passing check before the owner reads it.
      const simulateWith = (change) => {
        state.check = (start) => {
          const job = start();
          return {
            cancel: job.cancel,
            result: job.result.then((outcome) => {
              const edited = structuredClone(outcome);
              change(edited.value);
              return edited;
            }),
          };
        };
        return repair.simulate(proposal);
      };

      const absent = await simulateWith(({ probeResult }) => {
        delete probeResult.repairComparison;
      });
      expect(absent).toMatchObject({
        status: 'refused',
        reason: 'target-not-resolved',
        next: [{ step: 'refresh-diagnostics' }],
        attempt: { recorded: false },
        effects: { simulated: { target: { state: 'unknown' } } },
      });
      const incomplete = await simulateWith(({ projectEvidence }) => {
        projectEvidence.unconsumedChanges = [page];
      });
      expect(incomplete).toMatchObject({
        status: 'refused',
        reason: 'candidate-incomplete',
        next: [{ step: 'inspect-source' }],
        effects: { simulated: { target: { state: 'unknown' } } },
      });

      const evidence = 'ambiguous-diagnostic-evidence';
      for (const [status, reason, change] of [
        ['ineligible', evidence, (item) => (item.other.unknown = 1)],
        ['ineligible', evidence, (item) => (item.other.superseded = 1)],
        [
          'ineligible',
          evidence,
          (item) => (item.revealedOrIntroduced.total = 1),
        ],
        [
          'unavailable',
          'candidate-mismatch',
          (_item, value) =>
            (value.projectEvidence.evidenceDigest = '0'.repeat(64)),
        ],
      ]) {
        expect(
          await simulateWith((value) =>
            change(value.probeResult.repairComparison, value),
          ),
        ).toMatchObject({
          status: 'simulated',
          promotion: { status, reason },
        });
      }
      expect(await simulateWith(() => {})).toMatchObject({
        promotion: { status: 'retained' },
      });
      // The proposal must come from the exact base that was checked.
      const drifted = repair.propose('primary', {
        from: { ...repair.base, configDigest: '0'.repeat(64) },
      });
      expect(await repair.simulate(drifted)).toMatchObject({
        promotion: { status: 'unavailable', reason: 'candidate-mismatch' },
      });
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'a retained repair belongs to one binding, revision and check, and expires',
  async () => {
    const repair = await openRepair({ candidateLimits: { capacity: 2 } });
    const { project, binding, capability, revision, dispatch } = repair;
    let clock;
    try {
      const proposal = repair.propose('primary');
      const { promotion } = await repair.simulate(proposal);
      expect(promotion).toEqual({
        status: 'retained',
        candidateId: expect.any(String),
      });
      const { candidateId } = promotion;
      const record = repair.retained(candidateId);
      expect(record).toMatchObject({ id: candidateId, state: 'checked' });
      expect(repair.retained(candidateId, project.binding)).toBeNull();
      expect(
        compiler.checkedRepairSource(project.session, { ...binding }),
      ).toBeNull();
      expect(compiler.checkedRepairSource({}, binding)).toBeNull();

      // Only the check of a prepared proposal can be promoted: a public one
      // carries no repair evidence, whatever the caller claims about it.
      const created = await dispatch('create', {
        rev: revision,
        changes: proposal.changes,
      });
      const { receipt } = created.result;
      const input = {
        candidateId: receipt.candidateId,
        changeHash: receipt.changeHash,
      };
      expect((await dispatch('check', input)).outcome).toBe('success');
      expect(
        await compiler.retainCheckedRepair(
          binding,
          receipt.candidateId,
          { proposal, comparison: { target: { state: 'resolved' } } },
          { capability },
        ),
      ).toEqual({ status: 'unavailable', reason: 'unknown-candidate' });
      expect(
        await compiler.retainCheckedRepair(
          { ...binding },
          receipt.candidateId,
          {},
          { capability },
        ),
      ).toEqual({ status: 'unavailable', reason: 'foreign-binding' });
      expect(
        await compiler.retainCheckedRepair(
          binding,
          receipt.candidateId,
          {},
          { capability: binding.mintCapability({ grants: ['consult'] }) },
        ),
      ).toEqual({ status: 'unavailable', reason: 'missing-grant' });

      const now = Date.now();
      clock = jest.spyOn(Date, 'now').mockReturnValue(now + 599_000);
      expect(repair.retained(candidateId)).toBe(record);
      clock.mockReturnValue(now + 601_000);
      expect(repair.retained(candidateId)).toBeNull();
      clock.mockRestore();
      expect(repair.retained(candidateId)).toBe(record);

      // Disposal ends a retained repair before the owner queue removes it.
      const other = await compiler.createAgentBinding({
        session: project.session,
        candidateLimits: { capacity: 2 },
      });
      const grant = other.mintCapability({ grants: ['simulate'] });
      const second = await repair.simulate(proposal, {
        binding: other,
        capability: grant,
      });
      const otherId = second.promotion.candidateId;
      expect(repair.retained(otherId, other)).not.toBeNull();
      expect(repair.retained(otherId)).toBeNull();
      const disposal = other.dispose();
      expect(repair.retained(otherId, other)).toBeNull();
      await disposal;
      expect(repair.retained(candidateId)).toBe(record);

      await project.session.applyChanges(emptyMutation(revision));
      expect(repair.retained(candidateId)).toBeNull();
    } finally {
      clock?.mockRestore();
      await project.close();
    }
  },
);

qualifiedTest(
  'public candidate and consult answers do not change with the repair machinery',
  async () => {
    const repair = await openRepair();
    const { project, revision, dispatch } = repair;
    try {
      const answers = async (changes) => {
        const { result } = await dispatch('create', { rev: revision, changes });
        const { candidateId, changeHash } = result.receipt;
        const transcript = [
          await dispatch('check', { candidateId, changeHash }),
          await dispatch('read', { candidateId, part: 'summary' }),
          await dispatch('discard', { candidateId }),
          await project.dispatch('check', { rev: revision }),
        ];
        return JSON.parse(
          JSON.stringify(transcript).replaceAll(candidateId, 'candidate'),
        );
      };
      const failing = repair.propose('another-invalid-choice');
      const passing = repair.propose('primary');
      const before = [
        await answers(failing.changes),
        await answers(passing.changes),
      ];
      expect(await repair.simulate(failing)).toMatchObject({
        attempt: { recorded: true },
      });
      expect(await repair.simulate(passing)).toMatchObject({
        promotion: { status: 'retained' },
      });
      expect([
        await answers(failing.changes),
        await answers(passing.changes),
      ]).toEqual(before);
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'a refusal names a step that exists, and a failed release leaves a trace',
  async () => {
    const repair = await openRepair({ candidateLimits: { capacity: 1 } });
    const { project, binding, dispatch } = repair;
    try {
      const passing = repair.propose('primary');
      const invalid = repair.propose('invalid', { baseline: null });
      const forced = repair.propose('invalid', {
        baseline: null,
        applicability: 'equivalent',
      });
      // The simulated candidate is gone, so nothing is left to inspect.
      expect(await repair.simulate(invalid)).toMatchObject({
        reason: 'candidate-invalid',
        next: [{ step: 'choose-candidate' }],
      });
      expect(await repair.simulate(forced)).toMatchObject({
        reason: 'candidate-invalid',
        next: [{ step: 'inspect-diagnostic' }],
      });
      expect(await repair.simulate(repair.propose('invalid'))).toMatchObject({
        reason: 'target-not-resolved',
        next: [{ step: 'choose-candidate' }],
      });

      const withoutDiscard = {
        dispatch(value, options) {
          if (value.operation === 'candidate.discard')
            return Promise.reject(new Error('discard fault'));
          return binding.dispatch(value, options);
        },
      };
      const kept = await repair.simulate(passing, { binding: withoutDiscard });
      expect(kept).toMatchObject({
        status: 'simulated',
        unreleasedCandidate: expect.any(String),
      });
      expect(await repair.simulate(passing)).toMatchObject({
        reason: 'candidate-capacity',
      });
      expect(
        await dispatch('discard', { candidateId: kept.unreleasedCandidate }),
      ).toMatchObject({ outcome: 'success' });
      expect(await repair.simulate(passing)).not.toHaveProperty(
        'unreleasedCandidate',
      );

      // The owner drops the candidates of a disposed binding by itself.
      const disposing = {
        dispatch(value, options) {
          const response = binding.dispatch(value, options);
          return value.operation === 'candidate.check'
            ? Promise.all([response, binding.dispose()]).then(([item]) => item)
            : response;
        },
      };
      const disposed = await repair.simulate(passing, { binding: disposing });
      expect(disposed).toMatchObject({
        reason: 'session-closed',
        next: [{ step: 'bind-open-session' }],
      });
      expect(disposed).not.toHaveProperty('unreleasedCandidate');
      expect(await repair.simulate(passing)).toMatchObject({
        reason: 'revoked',
        next: [{ step: 'bind-open-session' }],
      });
    } finally {
      await project.close();
    }
  },
);
