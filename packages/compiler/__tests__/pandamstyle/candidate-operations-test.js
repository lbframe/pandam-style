/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import nodeModule from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { createRepairAttempts } from '../../src/agent/repair/attempts.js';
import {
  compareRepairDiagnostics,
  repairBaseline,
} from '../../src/agent/repair/comparison.js';
import { token } from '../../src/design-system/tokens/ref.js';
import { digestCandidateBase } from '../../src/project/candidate/base.js';
import { digestCandidateData } from '../../src/project/candidate/identity.js';
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';
import { observe, sha256 } from './agent-audit-support.js';
import {
  compiler,
  emptyMutation,
  hashTree,
  openAgentProject,
  request,
} from './agent-helpers.js';

jest.setTimeout(60_000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const page = 'src/page.js';

async function bind(project, candidateLimits) {
  const binding = await compiler.createAgentBinding({
    session: project.session,
    candidateLimits,
  });
  const capability = binding.mintCapability({ grants: ['simulate'] });
  return {
    binding,
    capability,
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

const ownerHooks = (project) => project.session[compiler.AGENT_SESSION_HOOKS];
const recipeImport =
  "import { create, recipes as r } from '../generated/design.pandamstyle';\n";

qualifiedTest(
  'attested failures survive equivalent revisions and remain private to the binding',
  async () => {
    const source =
      recipeImport +
      "export const button = r.button({ variant: 'bad' });\n" +
      "export const other = r.button({ variant: 'bad' });\n";
    const project = await openAgentProject();
    const { binding, capability, dispatch } = await bind(project);
    const hooks = ownerHooks(project);
    let runs = 0;
    class CountingWorker extends Worker {
      constructor(entry, options) {
        super(entry, options);
        if (options.workerData.probe?.mode === 'project') runs++;
      }
    }

    async function prepare(revision, index, evidence) {
      const {
        value: { document },
      } = await hooks.document(revision, {
        candidateLimit: 8,
      });
      expect(document.diagnostics).toHaveLength(2);
      const baseline = repairBaseline(
        evidence == null
          ? document
          : {
              ...document,
              diagnostics: document.diagnostics.map((record, position) =>
                position === index ? { ...record, cause: evidence } : record,
              ),
            },
        index,
      );
      const start = source.indexOf("'bad'");
      return compiler.prepareRepairProposal(
        await hooks.candidateBase(revision),
        {
          file: page,
          role: 'page',
          source,
          requests: [
            {
              kind: 'use-declared-variant-value',
              revision,
              applicability: 'valid-choice',
              value: 'another-invalid-choice',
              site: {
                file: page,
                kind: 'variant-value',
                sourceDigest: sha256(source),
                via: 'direct',
                node: { start, end: start + 5, type: 'StringLiteral' },
              },
            },
          ],
        },
        baseline,
      );
    }
    const simulate = (proposal, grant = capability, owner = binding) =>
      compiler.simulateRepairProposal(
        owner,
        proposal,
        proposal.proposalDigest,
        {
          capability: grant,
        },
      );

    try {
      let revision = await project.revision();
      await project.session.validate(revision);
      await project.session.compile(revision);
      fs.writeFileSync(project.fixture.src(page), source);
      await project.session.applyChanges(emptyMutation(revision));
      revision = await project.revision();
      await hooks.ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs({ WorkerClass: CountingWorker }),
      );
      await project.session.validate(revision);
      const before = await observe(project, revision);
      const proposal = await prepare(revision, 0);
      expect(await prepare(revision, 0)).toEqual(proposal);
      expect(
        await simulate(
          await prepare(revision, 0, {
            class: null,
            confidence: 'ambiguous',
          }),
        ),
      ).toMatchObject({
        reason: 'target-not-resolved',
        attempt: { continuity: 'unproven', recorded: false },
      });
      expect(await simulate(proposal)).toMatchObject({
        reason: 'target-not-resolved',
        attempt: { continuity: 'first-attempt', recorded: true },
      });
      expect(await simulate(proposal)).toMatchObject({
        reason: 'repair-attempt-repeated',
        next: [{ step: 'choose-candidate' }, { step: 'edit-source' }],
        simulation: null,
      });
      expect(await prepare(revision, 0)).toEqual(proposal);
      expect(
        await simulate(
          proposal,
          binding.mintCapability({ grants: ['consult'] }),
        ),
      ).toMatchObject({ outcome: 'denied-access', reason: 'missing-grant' });
      const otherBinding = await bind(project);
      try {
        expect(await simulate(proposal, otherBinding.capability)).toMatchObject(
          {
            outcome: 'denied-access',
            reason: 'foreign-binding',
          },
        );
        expect(
          await simulate(
            proposal,
            otherBinding.capability,
            otherBinding.binding,
          ),
        ).toMatchObject({
          attempt: { continuity: 'first-attempt', recorded: true },
        });
      } finally {
        await otherBinding.dispose();
      }
      const other = await prepare(revision, 1);
      expect(other.changeHash).toBe(proposal.changeHash);
      expect(other.target.site).not.toBe(proposal.target.site);
      expect(await simulate(other)).toMatchObject({
        reason: 'target-not-resolved',
        attempt: { continuity: 'first-attempt', recorded: true },
        effects: { simulated: { target: { state: 'persisting' } } },
      });
      expect(runs).toBe(4);
      const candidate = await create(dispatch, revision, proposal.changes);
      const publicResult = await dispatch('check', candidate);
      expect(publicResult.failure.reason).toBe('candidate-invalid');
      expect(publicResult.result).not.toHaveProperty('repairAttempt');
      await dispatch('discard', { candidateId: candidate.candidateId });
      expect(await observe(project, revision)).toEqual(before);

      await project.session.applyChanges(emptyMutation(revision));
      revision = await project.revision();
      expect(revision).not.toEqual(proposal.revision);
      await project.session.validate(revision);
      const current = await prepare(revision, 0);
      expect(current.proposalDigest).not.toBe(proposal.proposalDigest);
      expect(current.changeHash).toBe(proposal.changeHash);
      expect(await simulate(proposal)).toMatchObject({
        outcome: 'stale-revision',
      });
      expect(await simulate(current)).toMatchObject({
        reason: 'repair-attempt-repeated',
        simulation: null,
      });
      expect(runs).toBe(5);

      const definition = project.definition();
      definition.recipes.button.variants.variant.tertiary = {};
      await project.session.applyChanges({
        ...emptyMutation(revision),
        definition,
      });
      revision = await project.revision();
      await project.session.validate(revision);
      const changed = await prepare(revision, 0);
      expect(changed.target).toEqual(proposal.target);
      expect(changed.changeHash).toBe(proposal.changeHash);
      expect(await simulate(changed)).toMatchObject({
        reason: 'target-not-resolved',
        attempt: { continuity: 'inputs-changed', recorded: true },
      });
      expect(runs).toBe(6);
      expect(fs.readFileSync(project.fixture.src(page), 'utf8')).toBe(source);
      expect(await project.revision()).toEqual(revision);
    } finally {
      await project.close();
    }
  },
);

test('repair attempt capacity keeps the failures of the current inputs and releases the others', () => {
  const revision = { projectId: 'p', sessionId: 's', revisionId: 1 };
  const baseline = {
    origin: revision,
    entries: [
      {
        id: 'target-id',
        site: 'target-site',
        anchor: 'structural',
        scope: { kind: 'file', file: page },
        sourceDigest: 'source',
      },
    ],
    target: 0,
    targetCause: { class: 'composition', reason: 'invalid-variant-value' },
  };
  const base = { revision, sources: { [page]: 'source' } };
  const ledger = createRepairAttempts();
  const begin = (changeHash, proof = baseline, compilerDigest = 'compiler') =>
    ledger.begin(proof, { base, changeHash, compilerDigest });
  const pending = begin('pending');
  expect(begin('pending').reason).toBe('repair-attempt-in-progress');
  expect(pending.finish()).toBe(false);
  expect(begin('pending').finish('resolved')).toBe(false);
  // A completed comparison that cannot place its target is a failure too.
  expect(begin('unknown').finish('unknown')).toBe(true);
  expect(begin('unknown').reason).toBe('repair-attempt-repeated');
  expect(begin('edit-0').finish('superseded')).toBe(true);
  const differentChoice = begin('different-choice');
  expect(differentChoice.continuity).toBe('same-cause');
  differentChoice.finish('resolved');
  const differentCause = begin('edit-0', {
    ...baseline,
    entries: [{ ...baseline.entries[0], id: 'different-id' }],
  });
  expect(differentCause.continuity).toBe('cause-changed');
  differentCause.finish();
  for (let index = 1; index < 31; index++)
    expect(begin(`edit-${index}`).finish('persisting')).toBe(true);
  expect(begin('extra').reason).toBe('repair-attempt-limit');
  expect(begin('edit-0').reason).toBe('repair-attempt-repeated');
  expect(begin('pending').reason).toBe('repair-attempt-limit');
  expect(
    begin('edit-0', {
      ...baseline,
      entries: [...baseline.entries, baseline.entries[0]],
    }),
  ).toEqual({ continuity: 'unproven' });

  // Other inputs need room. One failure that cannot match them goes, the
  // oldest first, and the failures of the inputs in use never do.
  const later = (changeHash) => begin(changeHash, baseline, 'later');
  const running = later('edit-0');
  expect(running.continuity).toBe('inputs-changed');
  expect(begin('edit-0').reason).toBe('repair-attempt-repeated');
  expect(begin('extra').reason).toBe('repair-attempt-limit');
  expect(running.finish('persisting')).toBe(true);
  for (let index = 1; index < 32; index++)
    expect(later(`edit-${index}`).finish('persisting')).toBe(true);
  expect(later('extra').reason).toBe('repair-attempt-limit');
  expect(later('edit-0').reason).toBe('repair-attempt-repeated');
  expect(begin('edit-0').continuity).toBe('inputs-changed');
});

qualifiedTest(
  'diagnostic choices yield a stable bounded list and simulate one literal edit without publishing',
  async () => {
    const project = await openAgentProject();
    const { binding, capability, dispatch, dispose } = await bind(project, {
      capacity: 1,
      timeoutMs: 90_000,
    });
    const initial = await project.revision();
    const file = project.fixture.src(page);
    const source =
      recipeImport +
      "export const unrelated = 'bad';\n" +
      "export const button = r.button({ variant: 'bad' });\n";
    let watcher;
    try {
      await project.session.validate(initial);
      await project.session.compile(initial);
      const definition = project.definition();
      const variants = definition.recipes.button.variants.variant;
      for (let index = 11; index >= 0; index -= 1)
        variants[`fixture${index}`] = {};
      fs.writeFileSync(file, source);
      await project.session.applyChanges({
        ...emptyMutation(initial),
        definition,
      });
      const revision = await project.revision();
      expect(await project.session.validate(revision)).toMatchObject({
        ok: false,
      });
      const before = await observe(project, revision);
      const listener = jest.fn();
      watcher = await project.session.watch({
        debounceMs: 20,
        onRevision: listener,
        onError: listener,
        onResync: listener,
      });
      const hooks = ownerHooks(project);
      const { value } = await hooks.document(revision, { candidateLimit: 32 });
      const [diagnostic] = value.document.diagnostics;
      expect(diagnostic.candidates).toHaveLength(14);

      const prepare = (bytes = source) =>
        compiler.prepareDiagnosticRepairProposals(hooks, {
          revision,
          index: 0,
          source: bytes,
        });
      const offers = await prepare();
      expect(offers).toMatchObject({
        status: 'prepared',
        diagnosticId: diagnostic.identity.id,
        truncated: true,
        next: [{ step: 'choose-candidate' }, { step: 'edit-source' }],
      });
      expect(offers.proposals.map(({ value }) => ({ value }))).toEqual(
        diagnostic.candidates.slice(0, 8),
      );
      expect(await prepare()).toEqual(offers);
      expect(await prepare(source + '\n')).toMatchObject({
        status: 'refused',
        reason: 'source-changed',
        proposals: [],
      });
      const start = source.lastIndexOf("'bad'");
      for (const { value, proposal } of offers.proposals) {
        expect(proposal.changes).toEqual([
          {
            kind: 'edit',
            path: page,
            expectedSha256: sha256(source),
            edits: [{ start, end: start + 5, text: `'${value}'` }],
          },
        ]);
      }

      const { proposal } = offers.proposals[0];
      const readConsult = async () =>
        (await project.dispatch('check', { rev: revision })).result.document;
      const consultBefore = await readConsult();
      expect(consultBefore.designSystem.registryDigest).toBeNull();
      const simulate = (choice = proposal) =>
        compiler.simulateRepairProposal(
          binding,
          choice,
          choice.proposalDigest,
          { capability },
        );
      const result = await simulate();
      expect(result).toMatchObject({
        status: 'simulated',
        decision: 'caller',
        effects: {
          visualIntent: 'unverified',
          simulated: {
            target: {
              id: diagnostic.identity.id,
              site: diagnostic.identity.site,
              state: 'resolved',
              evidence: 'revision-accepted',
            },
            other: { resolved: 0, unknown: 0, persisting: 0, superseded: 0 },
            revealedOrIntroduced: { total: 0, entries: [] },
          },
        },
        simulation: { verdict: { complete: true, ok: true } },
      });
      // As in a receipt, no digest over private declarations leaves the owner.
      expect(result.promotion).toEqual({
        status: 'retained',
        candidateId: expect.any(String),
      });
      const handoff = compiler.checkedRepairSource(project.session, binding);
      const { candidateId } = result.promotion;
      const { receipt } = result.simulation;
      const checked = handoff.resolveCandidate(candidateId);
      // It covers every source file, and a definition can be one of them.
      expect(receipt.evidenceDigest).toBeNull();
      expect(JSON.stringify(result)).not.toContain(checked.evidenceDigest);
      expect(checked).toMatchObject({
        id: candidateId,
        state: 'checked',
        proposalDigest: proposal.proposalDigest,
        base: { revision, designSystem: proposal.designSystem },
        changes: proposal.changes,
        changeHash: proposal.changeHash,
        compilerDigest: receipt.compilerDigest,
        payload: { verdict: { ok: true, complete: true } },
        payloadDigest: receipt.payloadDigest,
      });
      // The apply consumer recomputes every digest from the record alone.
      expect(checked.baseDigest).toBe(
        digestCandidateBase(checked.base, checked.compilerDigest),
      );
      expect(checked.inputDigest).toBe(
        digestCandidateData([checked.baseDigest, checked.changeHash]),
      );
      expect(digestCandidateData(checked.evidence)).toBe(
        checked.evidenceDigest,
      );
      expect(digestCandidateData(checked.payload)).toBe(checked.payloadDigest);
      expect(JSON.stringify(result)).not.toContain(checked.inputDigest);
      expect(JSON.stringify(result)).not.toContain(checked.baseDigest);
      expectDeeplyFrozen(checked);
      expect(Object.isFrozen(checked.evidence.facts[page])).toBe(true);
      expect(await handoff.readCompilerDigest()).toBe(checked.compilerDigest);
      const foreign = compiler.checkedRepairSource(
        project.session,
        project.binding,
      );
      expect(foreign.resolveCandidate(candidateId)).toBeNull();
      expect(handoff.resolveCandidate(receipt.candidateId)).toBeNull();
      expect(
        await dispatch('read', { candidateId, part: 'summary' }),
      ).toMatchObject({
        failure: { reason: 'unknown-candidate' },
      });
      expect(
        (await simulate((await prepare()).proposals[0].proposal)).promotion,
      ).toEqual(result.promotion);
      expect(handoff.resolveCandidate(candidateId)).toBe(checked);
      expect((await simulate(offers.proposals[1].proposal)).promotion).toEqual({
        status: 'unavailable',
        reason: 'retained-candidate-capacity',
      });
      await delay(50);
      expect(listener).not.toHaveBeenCalled();
      expect(await observe(project, revision)).toEqual(before);
      expect(await readConsult()).toEqual(consultBefore);
      expect(await prepare()).toEqual(offers);
      await dispose();
      expect(handoff.resolveCandidate(candidateId)).toBeNull();
    } finally {
      watcher?.close();
      await project.close();
    }
  },
  180_000,
);

describe('private checked repair apply', () => {
  // Text outside ASCII before the edit: a proposal counts UTF-16 units, and the
  // receipt binds UTF-8 bytes.
  const source =
    recipeImport +
    "export const unrelated = 'bad'; // caf\u00e9 \u{1f600}\r\n" +
    "export const button = r.button({ variant: 'bad' });\n";

  const repaired = source.replace("variant: 'bad'", "variant: 'primary'");
  const otherSource = 'src/only-recipe.js';

  let project, binding, simulateGrant, revision, candidateId, inputDigest;
  let scratch, store, journal, adapter, before;
  let read, readDigest, replaceSource, declarations, declarationEntry;

  beforeEach(async () => {
    project = await openAgentProject();
    const initial = await project.revision();
    expect((await project.session.validate(initial)).ok).toBe(true);
    await project.session.compile(initial);
    fs.writeFileSync(project.fixture.src(page), source);
    await project.session.applyChanges(emptyMutation(initial));
    revision = await project.revision();
    expect((await project.session.validate(revision)).ok).toBe(false);

    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-retained-apply-'));
    store = path.join(scratch, 'store');
    fs.mkdirSync(store);
    journal = path.join(store, 'journal.json');
    read = (file) => fs.readFileSync(project.fixture.src(file), 'utf8');
    readDigest = jest.fn((file) => sha256(read(file)));
    replaceSource = jest.fn((file, bytes) =>
      fs.writeFileSync(project.fixture.src(file), bytes),
    );
    adapter = compiler.createSourceWriteAdapter({
      file: journal,
      scope: sha256(project.fixture.project),
      writerCoverage: 'host-exclusive',
      readDigest,
      identifySource: (file) => file,
      replaceSource,
    });

    // Use real workers, with a controllable declaration entry to model fresh
    // resolution to another dependency graph after the producer has retained.
    declarationEntry = null;
    declarations = jest.fn();
    class ObservingWorker extends Worker {
      constructor(entry, options) {
        const { workerData } = options;
        super(
          entry,
          workerData.declare && declarationEntry != null
            ? {
                ...options,
                workerData: { ...workerData, entry: declarationEntry },
              }
            : options,
        );
        if (workerData.declare) declarations();
      }
    }

    const hooks = ownerHooks(project);
    await hooks.ownCandidateWorkerJobs(() =>
      createCandidateWorkerJobs({
        WorkerClass: ObservingWorker,
        timeoutMs: 90_000,
      }),
    );
    const owner = await bind(project, { timeoutMs: 90_000 });
    binding = owner.binding;
    simulateGrant = owner.capability;
    const prepared = await compiler.prepareDiagnosticRepairProposals(hooks, {
      revision,
      index: 0,
      source,
    });
    expect(prepared.status).toBe('prepared');
    const { proposal } = prepared.proposals.find(
      ({ value }) => value === 'primary',
    );
    const result = await compiler.simulateRepairProposal(
      binding,
      proposal,
      proposal.proposalDigest,
      { capability: owner.capability },
    );
    expect(result).toMatchObject({
      status: 'simulated',
      simulation: { verdict: { complete: true, ok: true } },
      promotion: { status: 'retained' },
    });
    // The promotion withholds the input digest. Only the host that owns the
    // binding can read it, from the record that the promotion names.
    expect(result.promotion).not.toHaveProperty('inputDigest');
    candidateId = result.promotion.candidateId;
    inputDigest = retainedRecord().inputDigest;
    expect(read(page)).toBe(source);
    declarations.mockClear();
    before = footprint();
  }, 180_000);

  afterEach(async () => {
    jest.restoreAllMocks();
    await project?.close();
    if (scratch != null) fs.rmSync(scratch, { recursive: true, force: true });
  });

  function retainedRecord() {
    return compiler
      .checkedRepairSource(project.session, binding)
      .resolveCandidate(candidateId);
  }

  function apply(overrides = {}, host = binding) {
    return compiler.applyRetainedRepair(
      { session: project.session, binding: host, adapter },
      {
        sequence: 1,
        candidateId,
        inputDigest,
        capability: host.mintCapability({ grants: ['mutate-sources'] }),
        ...overrides,
      },
    );
  }

  function advance() {
    return project.session.applyChanges({
      ...emptyMutation(revision),
      definition: {
        ...project.definition(),
        meta: { description: 'Owner advanced after retention.' },
      },
    });
  }

  // Every file of the project and of the journal's directory. The directory
  // times also show a temporary file that is already gone.
  function footprint() {
    const changedAt = (dir) => fs.statSync(dir, { bigint: true }).mtimeNs;
    return {
      project: hashTree(project.fixture.project),
      store: hashTree(store),
      times: [store, path.dirname(project.fixture.src(page))].map(changedAt),
    };
  }

  function expectNoWrite() {
    expect(replaceSource).not.toHaveBeenCalled();
    expect(footprint()).toEqual(before);
  }

  /** An editor of the host changes the project under the same lease. */
  async function save(edit) {
    await adapter.withExclusiveWrite(edit);
    before = footprint();
  }

  const activeRevision = () =>
    ownerHooks(project).candidateRetained((_manager, active) => active);

  qualifiedTest(
    'applies only the retained edit, then replays for the same binding without revalidation',
    async () => {
      const artifacts = hashTree(project.fixture.outDir);
      const unrelated = read('src/only-recipe.js');
      const other = project.binding;
      const blockedWriter = jest.fn();
      let competingWrite;
      declarations.mockImplementation(() => {
        competingWrite = adapter
          .withExclusiveWrite(blockedWriter)
          .catch((error) => error);
      });
      // The owner and its publication stay as they were while the bytes change.
      const during = [];
      replaceSource.mockImplementation((file, bytes) => {
        fs.writeFileSync(project.fixture.src(file), bytes);
        during.push(activeRevision(), hashTree(project.fixture.outDir));
      });
      const receipt = await apply();
      expect(receipt).toMatchObject({ status: 'applied', completed: [page] });
      expect(during).toEqual([revision, artifacts]);
      expect(declarations).toHaveBeenCalledTimes(1);
      expect(await competingWrite).toMatchObject({ code: 'EADDRINUSE' });
      expect(blockedWriter).not.toHaveBeenCalled();
      expect(replaceSource).toHaveBeenCalledTimes(1);
      expect(replaceSource).toHaveBeenCalledWith(
        page,
        repaired,
        expect.stringMatching(/^[a-f0-9]{64}$/),
      );
      expect(read(page)).toBe(repaired);
      const recorded = JSON.parse(fs.readFileSync(journal, 'utf8'));
      expect(recorded).toMatchObject({
        phase: 'applied',
        requestDigest: receipt.requestDigest,
        entries: [
          {
            path: page,
            before: sha256(source),
            after: sha256(fs.readFileSync(project.fixture.src(page))),
          },
        ],
      });
      expect(read('src/only-recipe.js')).toBe(unrelated);
      expect(hashTree(project.fixture.outDir)).toEqual(artifacts);
      expect(await project.revision()).toEqual(revision);

      const now = Date.now();
      jest.spyOn(Date, 'now').mockReturnValue(now + 601_000);
      expect(retainedRecord()).toBeNull();
      await expect(apply()).resolves.toEqual(receipt);
      Date.now.mockRestore();
      expect(retainedRecord()).not.toBeNull();

      await advance();
      expect(retainedRecord()).toBeNull();
      await adapter.withExclusiveWrite(() =>
        fs.appendFileSync(project.fixture.src(page), '// editor save\n'),
      );
      const saved = read(page);
      const terminal = fs.statSync(journal, { bigint: true });
      readDigest.mockClear();
      await expect(apply({}, other)).resolves.toEqual({
        status: 'request-mismatch',
      });
      await expect(apply()).resolves.toEqual(receipt);
      expect(declarations).toHaveBeenCalledTimes(1);
      expect(readDigest).not.toHaveBeenCalled();
      expect(replaceSource).toHaveBeenCalledTimes(1);
      expect(fs.statSync(journal, { bigint: true }).ino).toBe(terminal.ino);
      expect(read(page)).toBe(saved);
    },
  );

  qualifiedTest(
    'a request that does not name the retained check of this binding writes nothing',
    async () => {
      const refuse = async (reason, overrides, host) => {
        await expect(apply(overrides, host)).rejects.toMatchObject({ reason });
        expectNoWrite();
      };
      const other = project.binding;
      await refuse('unknown-candidate', {}, other);
      await refuse('foreign-binding', {
        capability: other.mintCapability({ grants: ['mutate-sources'] }),
      });
      await refuse('missing-grant', { capability: simulateGrant });
      await refuse('candidate-mismatch', { inputDigest: sha256('other') });
      await refuse('candidate-mismatch', { inputDigest: null });
      await refuse('unknown-candidate', { candidateId: 'missing' });
      // Neither a copy of the binding nor another session names an owner.
      for (const host of [
        { session: project.session, binding: { ...binding } },
        { session: { ...project.session }, binding },
      ])
        await expect(
          compiler.applyRetainedRepair({ ...host, adapter }, { sequence: 1 }),
        ).rejects.toMatchObject({ reason: 'foreign-binding' });

      // A candidate that nobody checked, then checked but never retained.
      const dispatch = (action, input) =>
        binding.dispatch(request(`candidate.${action}`, input), {
          capability: simulateGrant,
        });
      const candidate = await create(
        dispatch,
        revision,
        retainedRecord().changes,
      );
      await refuse('unknown-candidate', { candidateId: candidate.candidateId });
      expect((await dispatch('check', candidate)).outcome).toBe('success');
      await refuse('unknown-candidate', { candidateId: candidate.candidateId });

      const now = Date.now();
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 601_000);
      await refuse('unknown-candidate');
      clock.mockReturnValue(now);
      // The record can also expire while the preconditions are read.
      readDigest.mockImplementationOnce((file) => {
        clock.mockReturnValue(now + 601_000);
        return sha256(read(file));
      });
      await refuse('unknown-candidate');
      clock.mockRestore();

      declarations.mockClear();
      const capability = binding.mintCapability({ grants: ['mutate-sources'] });
      const waiting = apply({ capability });
      const disposed = binding.dispose();
      await expect(waiting).rejects.toMatchObject({ reason: 'revoked' });
      await disposed;
      await expect(
        compiler.applyRetainedRepair(
          { session: project.session, binding, adapter },
          { sequence: 1, candidateId, inputDigest, capability },
        ),
      ).rejects.toMatchObject({ reason: 'revoked' });
      expectNoWrite();
      expect(declarations).not.toHaveBeenCalled();
    },
  );

  const drifts = {
    source: () =>
      fs.writeFileSync(project.fixture.src(page), source + '// saved\n'),
    'another source': () =>
      fs.appendFileSync(project.fixture.src(otherSource), '// saved\n'),
    // The resolver would now find another file than the one that was checked.
    'a resolved path': () =>
      fs.writeFileSync(project.fixture.src('src/new.js'), '// saved\n'),
    compiler: () => {
      declarationEntry = path.join(scratch, 'alternate.cjs');
      fs.writeFileSync(declarationEntry, 'exports.declare = () => {};\n');
    },
  };
  const driftReason = (name) =>
    name === 'compiler' ? 'compiler-identity-mismatch' : 'base-diverged';

  qualifiedTest.each(Object.keys(drifts))(
    'refuses a change of %s between the check and the write',
    async (name) => {
      await save(drifts[name]);
      await expect(apply()).rejects.toMatchObject({
        reason: driftReason(name),
      });
      expectNoWrite();
    },
  );

  // A writer that ignores the lease is outside the contract of the host. The
  // checks that follow the last asynchronous read still refuse its change.
  qualifiedTest.each(Object.keys(drifts))(
    'refuses a change of %s while the preconditions are read again',
    async (name) => {
      const change = () => {
        drifts[name]();
        before = footprint();
      };
      if (name === 'compiler')
        readDigest.mockImplementationOnce((file) => {
          change();
          return sha256(read(file));
        });
      else declarations.mockImplementationOnce(change);
      await expect(apply()).rejects.toMatchObject({
        reason: driftReason(name),
      });
      expect(declarations).toHaveBeenCalledTimes(1);
      expectNoWrite();
    },
  );

  qualifiedTest(
    'an owner revision is either refused before the write or waits for its end',
    async () => {
      let advanced;
      declarations.mockImplementationOnce(() => {
        advanced = advance();
      });
      replaceSource.mockImplementationOnce((file, bytes) => {
        expect(activeRevision()).toEqual(revision);
        fs.writeFileSync(project.fixture.src(file), bytes);
      });
      await expect(apply()).resolves.toMatchObject({ status: 'applied' });
      await advanced;
      expect(await project.revision()).not.toEqual(revision);
    },
  );

  qualifiedTest(
    'refuses a retained record after the owner revision advances',
    async () => {
      await advance();
      await expect(apply()).rejects.toMatchObject({
        reason: 'unknown-candidate',
      });
      expectNoWrite();
      expect(declarations).not.toHaveBeenCalled();
    },
  );

  qualifiedTest.each(['before', 'after'])(
    'recovers an interruption %s replacement without reapplying',
    async (observed) => {
      replaceSource.mockImplementationOnce((file, bytes) => {
        if (observed === 'after')
          fs.writeFileSync(project.fixture.src(file), bytes);
        throw new Error('injected interruption');
      });
      await expect(apply()).rejects.toMatchObject({
        reason: 'source-store-failed',
        paths: [page],
      });
      expect(JSON.parse(fs.readFileSync(journal, 'utf8'))).toMatchObject({
        phase: 'writing',
        completed: 0,
        entries: [{ path: page }],
      });
      await expect(apply({ sequence: 2 })).resolves.toEqual({
        status: 'recovery-required',
      });

      readDigest.mockClear();
      const bytes = read(page);
      const receipt = await apply();
      expect(receipt).toMatchObject({
        status: 'interrupted',
        completed: [],
        inFlight: { path: page, observed },
      });
      expect(readDigest.mock.calls).toEqual([[page]]);
      await expect(apply()).resolves.toEqual(receipt);
      expect(readDigest.mock.calls).toEqual([[page]]);
      expect(declarations).toHaveBeenCalledTimes(1);
      expect(replaceSource).toHaveBeenCalledTimes(1);
      expect(read(page)).toBe(bytes);
    },
  );
});

qualifiedTest.each([
  'source',
  'revision',
  'dependencies',
  'cancelled',
  'discarded',
])(
  'promotion refuses %s drift after a complete isolated check',
  async (change) => {
    const source =
      recipeImport + "export const button = r.button({ variant: 'bad' });\n";
    const project = await openAgentProject('valid', {
      prepare(fixture) {
        fs.writeFileSync(fixture.src(page), source);
      },
    });
    const { binding, capability } = await bind(project);
    const revision = await project.revision();
    const controller = new AbortController();
    const alternative = project.fixture.src('alternate.cjs');
    let advance;
    let discard;
    let promoted;
    let declarations = 0;
    class ObservingWorker extends Worker {
      constructor(entry, options) {
        const fresh = options.workerData.declare && ++declarations === 2;
        // The first declaration starts inside the manager's first operation.
        if (declarations === 1 && promoted == null)
          promoted = jest.spyOn(
            ownerHooks(project).candidateRetained((manager) => manager),
            'startPromotion',
          );
        super(
          entry,
          fresh && change === 'dependencies'
            ? {
                ...options,
                workerData: { ...options.workerData, entry: alternative },
              }
            : options,
        );
        if (!fresh) return;
        if (change === 'source')
          fs.writeFileSync(project.fixture.src(page), source + '// saved\n');
        if (change === 'revision')
          advance = project.session.applyChanges({
            ...emptyMutation(revision),
            definition: {
              ...project.definition(),
              meta: { description: 'Owner advanced after the check.' },
            },
          });
        if (change === 'cancelled') controller.abort();
        if (change === 'discarded')
          discard = binding.dispatch(
            request('candidate.discard', {
              candidateId: promoted.mock.calls[0][0],
            }),
            { capability },
          );
      }
    }
    try {
      if (change === 'dependencies')
        fs.writeFileSync(alternative, 'exports.declare = () => {};\n');
      await project.session.validate(revision);
      const hooks = ownerHooks(project);
      await hooks.ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs({
          WorkerClass: ObservingWorker,
          timeoutMs: 90_000,
        }),
      );
      const { proposals } = await compiler.prepareDiagnosticRepairProposals(
        hooks,
        {
          revision,
          index: 0,
          source,
        },
      );
      const { proposal } = proposals[0];
      const result = await compiler.simulateRepairProposal(
        binding,
        proposal,
        proposal.proposalDigest,
        { capability, signal: controller.signal },
      );
      await advance;
      if (change === 'discarded')
        expect((await discard).outcome).toBe('success');
      const reason = {
        source: 'base-diverged',
        revision: 'base-revision-advanced',
        dependencies: 'compiler-identity-mismatch',
        cancelled: 'cancelled',
        discarded: 'unknown-candidate',
      }[change];
      expect(result).toMatchObject({
        status: 'simulated',
        simulation: { verdict: { ok: true, complete: true } },
        promotion: {
          status: ['cancelled', 'discarded'].includes(change)
            ? 'unavailable'
            : 'stale',
          reason,
        },
      });
      expect(result.promotion).not.toHaveProperty('candidateId');
      expect(
        compiler
          .checkedRepairSource(project.session, binding)
          .resolveCandidate(result.simulation.receipt.candidateId),
      ).toBeNull();
    } finally {
      await project.close();
    }
  },
  180_000,
);

qualifiedTest(
  'causal comparison refuses an unchanged or superseded target and reports an unmatched diagnostic',
  async () => {
    const source =
      recipeImport +
      "export const button = r.button({ variant: 'bad' });\n" +
      "export const other = r.button({ variant: 'primary' });\n";
    const project = await openAgentProject('valid', {
      prepare(fixture) {
        fs.writeFileSync(fixture.src(page), source);
      },
    });
    const { binding, capability, dispatch } = await bind(project, {
      capacity: 1,
      timeoutMs: 90_000,
    });
    try {
      const revision = await project.revision();
      await project.session.validate(revision);
      const hooks = ownerHooks(project);
      const {
        value: { document },
      } = await hooks.document(revision, {
        candidateLimit: 8,
      });
      const [diagnostic] = document.diagnostics;
      expect(document.diagnostics).toHaveLength(1);
      const { id, site } = diagnostic.identity;
      const baseline = repairBaseline(document, 0);
      const base = await hooks.candidateBase(revision);
      const simulate = (proposal) =>
        compiler.simulateRepairProposal(
          binding,
          proposal,
          proposal.proposalDigest,
          {
            capability,
          },
        );
      const makeProposal = (choices, evidence = baseline) => {
        // Supply AST evidence as a trusted caller to exercise choices which
        // the diagnostic selector itself would refuse.
        return compiler.prepareRepairProposal(
          base,
          {
            file: page,
            role: 'page',
            source,
            requests: choices.map(([literal, value]) => {
              const start = source.indexOf(literal);
              return {
                kind: 'use-declared-variant-value',
                revision,
                applicability: 'valid-choice',
                value,
                site: {
                  file: page,
                  kind: 'variant-value',
                  sourceDigest: sha256(source),
                  via: 'direct',
                  node: {
                    start,
                    end: start + literal.length,
                    type: 'StringLiteral',
                  },
                },
              };
            }),
          },
          evidence,
        );
      };
      for (const [literal, replacement, state, evidence] of [
        ["'primary'", 'secondary', 'persisting', 'same-id'],
        ["'bad'", 'another-invalid-choice', 'superseded', 'same-site'],
      ]) {
        const proposal = makeProposal([[literal, replacement]]);
        expect(proposal.target).toEqual({ id, site });
        const result = await simulate(proposal);
        expect(result).toMatchObject({
          status: 'refused',
          reason: 'target-not-resolved',
          effects: { simulated: { target: { state, evidence, id, site } } },
          simulation: { verdict: { complete: true, ok: false } },
        });
        expect(result.simulation).not.toHaveProperty('repairComparison');
        expect(result).not.toHaveProperty('promotion');
        expect(
          await dispatch('read', {
            candidateId: result.simulation.receipt.candidateId,
            part: 'summary',
          }),
        ).toMatchObject({ failure: { reason: 'unknown-candidate' } });
      }

      const introducesAnother = makeProposal([
        ["'bad'", 'primary'],
        ["'primary'", 'other-invalid-choice'],
      ]);
      expect(await simulate(introducesAnother)).toMatchObject({
        status: 'refused',
        reason: 'candidate-invalid',
        effects: {
          simulated: {
            target: { state: 'unknown', evidence: 'revision-not-accepted' },
            revealedOrIntroduced: {
              total: 1,
              entries: [
                {
                  code: 'PMS_INVALID_VARIANT_VALUE',
                  continuity: 'unmatched',
                },
              ],
            },
          },
        },
      });
      const choices = [["'bad'", 'primary']];
      const valid = makeProposal(choices);
      const ambiguous = makeProposal(choices, {
        ...baseline,
        targetCause: null,
      });
      expect(ambiguous.proposalDigest).toBe(valid.proposalDigest);
      expect(await simulate(ambiguous)).toMatchObject({
        status: 'simulated',
        effects: { simulated: { target: { state: 'resolved' } } },
        promotion: {
          status: 'ineligible',
          reason: 'ambiguous-diagnostic-evidence',
        },
      });
      expect(await project.revision()).toEqual(revision);
      expect(fs.readFileSync(project.fixture.src(page), 'utf8')).toBe(source);
    } finally {
      await project.close();
    }
  },
  180_000,
);

test('repair comparison requires positive file coverage and bounds unmatched cause details', () => {
  const revision = { projectId: 'fixture' };
  const target = {
    identity: {
      anchor: 'structural',
      id: 'target',
      site: 'site',
      scope: { file: page },
    },
    code: 'PMS_INVALID_VARIANT_VALUE',
    rule: 'recipe.bounded-domain',
  };
  const baseline = repairBaseline({ revision, diagnostics: [target] }, 0);
  const document = {
    revision,
    designSystem: { systemId: 'fixture' },
    ok: true,
    completeness: { status: 'complete' },
    diagnostics: [],
  };
  expect(
    compareRepairDiagnostics(baseline, document, () => null).target,
  ).toEqual({ state: 'unknown', evidence: 'evidence-unavailable' });

  const ambiguous = {
    code: 'PMS_FORBIDDEN_IMPORT',
    cause: {
      class: null,
      confidence: 'ambiguous',
      alternatives: ['composition', 'project-vocabulary'],
    },
    context: { value: 'private fixture detail' },
  };
  const unknown = {
    code: 'PMS_SESSION_INTERNAL',
    message: 'private fixture detail',
  };
  const result = compareRepairDiagnostics(
    baseline,
    {
      ...document,
      ok: false,
      diagnostics: [ambiguous, unknown, ...Array(8).fill(ambiguous)],
    },
    () => ({ present: true }),
  );
  expect(result.target).toEqual({
    state: 'unknown',
    evidence: 'revision-not-accepted',
  });
  expect(result.revealedOrIntroduced.total).toBe(10);
  expect(result.revealedOrIntroduced.entries).toHaveLength(8);
  expect(result.revealedOrIntroduced.entries.slice(0, 2)).toEqual([
    { code: ambiguous.code, continuity: 'unknown', cause: ambiguous.cause },
    {
      code: unknown.code,
      continuity: 'unknown',
      cause: { class: null, confidence: 'unknown', alternatives: [] },
    },
  ]);
  expect(JSON.stringify(result)).not.toContain('private fixture detail');
});

test.each([
  [
    "export default r.button({ variant: 'bad' });",
    'valid-choice',
    'position',
    'no-safe-anchor',
  ],
  [
    "const shared = { variant: 'bad' }; export const button = r.button(shared);",
    'valid-choice',
    'structural',
    'no-safe-anchor',
  ],
  [
    "export const button = r.button({ variant: 'bad', size: 'bad' });",
    'placeholder',
    'structural',
    'no-validated-fix',
  ],
])(
  'diagnostic repair refuses %s',
  async (body, applicability, anchor, reason) => {
    const source = recipeImport + body;
    const project = await openAgentProject('valid', {
      prepare(fixture) {
        fs.writeFileSync(fixture.src(page), source);
      },
    });
    try {
      const revision = await project.revision();
      await project.session.validate(revision);
      const hooks = ownerHooks(project);
      const { value } = await hooks.document(revision, { candidateLimit: 8 });
      expect(value.document.diagnostics[0]).toMatchObject({
        identity: { anchor },
        fixes: [{ applicability }],
      });
      expect(
        await compiler.prepareDiagnosticRepairProposals(hooks, {
          revision,
          index: 0,
          source,
        }),
      ).toMatchObject({ status: 'refused', reason, proposals: [] });
      expect(fs.readFileSync(project.fixture.src(page), 'utf8')).toBe(source);
    } finally {
      await project.close();
    }
  },
);

async function repairProposal(
  project,
  revision,
  value,
  { literal = "'spacing.sm'", helperText = 'token', ...overrides } = {},
) {
  const source = fs.readFileSync(project.fixture.src(page), 'utf8');
  const start = source.indexOf(literal);
  const helper = source.indexOf(helperText);
  const base = await ownerHooks(project).candidateBase(revision);
  return compiler.prepareRepairProposal(base, {
    file: page,
    role: 'page',
    source,
    requests: [
      {
        kind: 'use-declared-token',
        revision,
        applicability: 'valid-choice',
        value,
        site: {
          file: page,
          kind: 'token-path',
          sourceDigest: sha256(source),
          via: 'direct',
          node: { start, end: start + literal.length, type: 'StringLiteral' },
          helper: {
            start: helper,
            end: helper + helperText.length,
            type: 'ImportSpecifier',
          },
        },
      },
    ],
    ...overrides,
  });
}

qualifiedTest(
  'repair simulation shares the candidate budget and verdict while preserving the published owner',
  async () => {
    const project = await openAgentProject();
    const { binding, capability, dispatch } = await bind(project, {
      capacity: 1,
    });
    const revision = await project.revision();
    let watcher;
    try {
      await project.session.validate(revision);
      await project.session.compile(revision);
      const ticket = await project.session.preparePublication(revision);
      const before = await observe(project, revision);
      const listener = jest.fn();
      watcher = await project.session.watch({
        debounceMs: 20,
        onRevision: listener,
        onError: listener,
        onResync: listener,
      });
      const proposal = await repairProposal(project, revision, 'spacing.md');
      expect(proposal).toMatchObject({
        status: 'prepared',
        revision,
        decision: 'caller',
        proposalDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      const { proposalDigest } = proposal;
      expect(await repairProposal(project, revision, 'spacing.md')).toEqual(
        proposal,
      );
      expect(
        (await repairProposal(project, revision, 'spacing.lg')).proposalDigest,
      ).not.toBe(proposalDigest);
      expect(
        await repairProposal(project, revision, undefined, { role: 'system' }),
      ).toMatchObject({ status: 'refused', reason: 'role-denied' });
      expect(await repairProposal(project, revision, undefined)).toMatchObject({
        status: 'refused',
        reason: 'choice-required',
        next: [{ step: 'choose-candidate' }],
      });
      const simulate = (
        record = proposal,
        digest = proposalDigest,
        grant = capability,
      ) =>
        compiler.simulateRepairProposal(binding, record, digest, {
          capability: grant,
        });
      expect(await simulate({ ...proposal })).toMatchObject({
        status: 'refused',
        reason: 'unknown-proposal',
      });
      expect(await simulate(proposal, '0'.repeat(64))).toMatchObject({
        status: 'refused',
        reason: 'proposal-mismatch',
      });
      expect(
        await simulate(
          proposal,
          proposalDigest,
          binding.mintCapability({ grants: ['consult'] }),
        ),
      ).toMatchObject({
        status: 'refused',
        outcome: 'denied-access',
        reason: 'missing-grant',
        next: [{ step: 'request-simulate-grant' }],
      });

      const candidate = await create(dispatch, revision, proposal.changes);
      expect(await simulate()).toMatchObject({
        status: 'refused',
        outcome: 'limit-exceeded',
        reason: 'candidate-capacity',
        next: [{ step: 'inspect-candidate-failure' }],
      });
      const checked = await dispatch('check', candidate);
      expect(checked.outcome).toBe('success');
      await dispatch('discard', { candidateId: candidate.candidateId });

      const simulated = await simulate();
      expect(simulated).toMatchObject({
        status: 'simulated',
        proposalDigest,
        decision: 'caller',
        effects: { visualIntent: 'unverified' },
        simulation: {
          verdict: { complete: true, ok: true },
          receipt: {
            base: {
              revision,
              designSystem: {
                systemId: proposal.designSystem.systemId,
                registryDigest: null,
              },
            },
            changeHash: proposal.changeHash,
            inputDigest: null,
            evidenceDigest: null,
            payloadDigest: checked.result.receipt.payloadDigest,
          },
        },
      });
      expect(
        await dispatch('read', {
          candidateId: simulated.simulation.receipt.candidateId,
          part: 'summary',
        }),
      ).toMatchObject({ failure: { reason: 'unknown-candidate' } });

      // An AST-valid choice supplied by the private caller still has to pass
      // the canonical worker; here the token exists in the wrong category.
      const invalid = await repairProposal(project, revision, 'radii.lg');
      expect(await simulate(invalid, invalid.proposalDigest)).toMatchObject({
        status: 'refused',
        outcome: 'constraint-violation',
        reason: 'candidate-invalid',
        next: [{ step: 'choose-candidate' }],
        simulation: {
          verdict: { complete: true, ok: false },
          counts: { diagnostics: expect.any(Number) },
        },
      });
      await delay(80);
      expect(listener).not.toHaveBeenCalled();
      expect(await observe(project, revision)).toEqual(before);
      expect((await project.session.commitPrepared(ticket)).revision).toEqual(
        revision,
      );
    } finally {
      watcher?.close();
      await project.close();
    }
  },
);

function expectDeeplyFrozen(value) {
  if (value === null || typeof value !== 'object') return;
  expect(Object.isFrozen(value)).toBe(true);
  Object.values(value).forEach(expectDeeplyFrozen);
}

// `intercept` holds a replacement for some candidate actions. Each one gets
// the real call, so a test can fail or cancel around a real candidate.
function observedBinding(binding, intercept = {}) {
  const actions = [];
  return {
    actions,
    dispatch(value, options) {
      const action = value.operation.replace('candidate.', '');
      actions.push(action);
      const forward = () => binding.dispatch(value, options);
      return intercept[action]?.(forward, value.input) ?? forward();
    },
  };
}

test('a repair proposal is immutable and binds the exact UTF-16 region of a source that is valid UTF-8', async () => {
  const project = await openAgentProject('valid', {
    prepare(fixture) {
      const file = fixture.src(page);
      fs.writeFileSync(
        file,
        `// é 漢 🐼 \uFFFD\r\n${fs.readFileSync(file, 'utf8')}`,
      );
    },
  });
  try {
    const revision = await project.revision();
    await project.session.validate(revision);
    const source = fs.readFileSync(project.fixture.src(page), 'utf8');
    const literal = "'spacing.sm'";
    const start = source.indexOf(literal);
    expect(Buffer.byteLength(source.slice(0, start))).toBeGreaterThan(start);

    const proposal = await repairProposal(project, revision, 'spacing.md');
    expect(proposal).toMatchObject({
      status: 'prepared',
      regions: [
        {
          file: page,
          start,
          end: start + literal.length,
          sourceDigest: sha256(source),
          regionDigest: sha256(literal),
        },
      ],
    });
    expectDeeplyFrozen(proposal);

    // Hashing encodes the lone surrogate as U+FFFD, so the digest of the
    // covered file cannot tell the two texts apart.
    const lone = source.replace('\uFFFD', '\uD800');
    expect(sha256(lone)).toBe(sha256(source));
    expect(
      await repairProposal(project, revision, 'spacing.md', { source: lone }),
    ).toEqual({
      status: 'refused',
      reason: 'invalid-source-encoding',
      next: [{ step: 'inspect-source' }],
    });
  } finally {
    await project.close();
  }
});

qualifiedTest(
  'repair simulation refuses a proposal the compiler did not prepare before it creates a candidate',
  async () => {
    const project = await openAgentProject();
    const { binding, capability } = await bind(project);
    try {
      const revision = await project.revision();
      await project.session.validate(revision);
      const proposal = await repairProposal(project, revision, 'spacing.md');
      const other = await repairProposal(project, revision, 'spacing.lg');
      const refusedProposal = await repairProposal(
        project,
        revision,
        undefined,
      );
      const observed = observedBinding(binding);
      const simulate = (record, digest) =>
        compiler.simulateRepairProposal(observed, record, digest, {
          capability,
        });
      const { proposalDigest } = proposal;
      for (const record of [
        undefined,
        null,
        proposalDigest,
        { ...proposal },
        Object.freeze({ ...proposal, changes: other.changes }),
        structuredClone(proposal),
        Object.create(proposal),
        refusedProposal,
      ]) {
        expect(await simulate(record, proposalDigest)).toEqual({
          status: 'refused',
          outcome: 'invalid-input',
          reason: 'unknown-proposal',
          next: [{ step: 'prepare-proposal' }],
        });
      }
      for (const digest of [undefined, '', other.proposalDigest]) {
        expect(await simulate(proposal, digest)).toEqual({
          status: 'refused',
          outcome: 'invalid-input',
          reason: 'proposal-mismatch',
          next: [{ step: 'prepare-proposal' }],
        });
      }
      expect(observed.actions).toEqual([]);
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'repair simulation releases its candidate on every exit and keeps the original result when discard fails',
  async () => {
    const project = await openAgentProject();
    // One slot: a candidate that was not discarded blocks the next simulation.
    const { binding, capability, dispatch } = await bind(project, {
      capacity: 1,
    });
    try {
      const revision = await project.revision();
      await project.session.validate(revision);
      const proposal = await repairProposal(project, revision, 'spacing.md');
      const invalid = await repairProposal(project, revision, 'radii.lg');
      const lifecycle = ['create', 'check', 'discard'];
      const run = (intercept, { record = proposal, signal } = {}) => {
        const observed = observedBinding(binding, intercept);
        return {
          actions: observed.actions,
          result: compiler.simulateRepairProposal(
            observed,
            record,
            record.proposalDigest,
            { capability, signal },
          ),
        };
      };
      const expectReleased = async () => {
        const next = await create(dispatch, revision, proposal.changes);
        await dispatch('discard', { candidateId: next.candidateId });
      };

      const success = run();
      expect(await success.result).toMatchObject({ status: 'simulated' });
      expect(success.actions).toEqual(lifecycle);
      await expectReleased();

      const rejected = run({}, { record: invalid });
      expect(await rejected.result).toMatchObject({
        status: 'refused',
        reason: 'candidate-invalid',
      });
      expect(rejected.actions).toEqual(lifecycle);
      await expectReleased();

      const fault = new Error('check fault');
      const check = () => Promise.reject(fault);
      const thrown = run({ check });
      await expect(thrown.result).rejects.toBe(fault);
      expect(thrown.actions).toEqual(lifecycle);
      await expectReleased();

      const beforeCheck = new AbortController();
      const between = run(
        {
          create: (forward) => forward().finally(() => beforeCheck.abort()),
        },
        { signal: beforeCheck.signal },
      );
      expect(await between.result).toMatchObject({
        status: 'refused',
        outcome: 'cancelled',
        reason: 'before-start',
        next: [{ step: 'inspect-candidate-failure' }],
      });
      expect(between.actions).toEqual(lifecycle);
      await expectReleased();

      const duringCheck = new AbortController();
      const cancelled = run(
        {
          async check(forward, { candidateId }) {
            const pending = forward();
            expect(
              await dispatch('read', { candidateId, part: 'summary' }),
            ).toMatchObject({ result: { receipt: { state: 'checking' } } });
            duringCheck.abort();
            return pending;
          },
        },
        { signal: duringCheck.signal },
      );
      expect(await cancelled.result).toMatchObject({
        status: 'refused',
        outcome: 'cancelled',
        reason: 'cancelled',
      });
      expect(cancelled.actions).toEqual(lifecycle);
      await expectReleased();

      for (const change of [
        (receipt) => (receipt.changeHash = invalid.changeHash),
        (receipt) => (receipt.base.designSystem.systemId = 'other'),
        (receipt) => (receipt.base.revision.revisionId += 1),
      ]) {
        const mismatched = run({
          async create(forward) {
            const response = structuredClone(await forward());
            change(response.result.receipt);
            return response;
          },
        });
        expect(await mismatched.result).toMatchObject({
          status: 'refused',
          reason: 'candidate-mismatch',
          next: [{ step: 'refresh-diagnostics' }],
        });
        expect(mismatched.actions).toEqual(['create', 'discard']);
        await expectReleased();
      }

      // Each failure happens after the real discard, so the slot stays free.
      const discardFailures = [
        (forward) =>
          forward().then(() => Promise.reject(new Error('discard fault'))),
        (forward) => {
          forward();
          throw new Error('discard fault');
        },
        (forward) =>
          forward().then((response) => ({
            ...response,
            outcome: 'internal-error',
            result: null,
          })),
      ];
      for (const discard of discardFailures) {
        await expect(run({ discard }).result).resolves.toMatchObject({
          status: 'simulated',
        });
        await expect(run({ check, discard }).result).rejects.toBe(fault);
      }
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'an aliased token repair can pass in isolation while the diagnosed owner still fails',
  async () => {
    const project = await openAgentProject('valid', {
      prepare(fixture) {
        const file = fixture.src(page);
        const source = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(
          file,
          source
            .replace('create, token,', 'create, token as t,')
            .replaceAll('token(', 't(')
            .replace('spacing.sm', 'spacing.absent'),
        );
      },
    });
    const { binding, capability } = await bind(project);
    const rev = await project.revision();
    try {
      expect(await project.session.validate(rev)).toMatchObject({ ok: false });
      const before = await observe(project, rev);
      const proposal = await repairProposal(project, rev, 'spacing.sm', {
        literal: "'spacing.absent'",
        helperText: 'token as t',
      });
      expect(proposal.status).toBe('prepared');
      expect(
        await compiler.simulateRepairProposal(
          binding,
          proposal,
          proposal.proposalDigest,
          { capability },
        ),
      ).toMatchObject({
        status: 'simulated',
        simulation: { verdict: { complete: true, ok: true } },
      });
      expect(await observe(project, rev)).toEqual(before);
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'repair simulation refuses a proposal when its revision advances during the real check',
  async () => {
    const source =
      recipeImport + "export const button = r.button({ variant: 'bad' });\n";
    const project = await openAgentProject('valid', {
      prepare(fixture) {
        fs.writeFileSync(fixture.src(page), source);
      },
    });
    const { binding, capability } = await bind(project);
    const rev = await project.revision();
    let advance;
    class AdvancingWorker extends Worker {
      constructor(entry, options) {
        super(entry, options);
        if (options.workerData.probe?.mode === 'project') {
          advance = project.session.applyChanges({
            ...emptyMutation(rev),
            definition: {
              ...project.definition(),
              meta: { description: 'Owner advanced during repair.' },
            },
          });
        }
      }
    }
    try {
      await project.session.validate(rev);
      await ownerHooks(project).ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs({ WorkerClass: AdvancingWorker }),
      );
      const { proposals } = await compiler.prepareDiagnosticRepairProposals(
        ownerHooks(project),
        { revision: rev, index: 0, source },
      );
      const { proposal } = proposals[0];
      const simulate = () =>
        compiler.simulateRepairProposal(
          binding,
          proposal,
          proposal.proposalDigest,
          {
            capability,
          },
        );
      const stale = await simulate();
      expect(stale).toMatchObject({
        status: 'refused',
        outcome: 'stale-revision',
        reason: 'base-revision-advanced',
        next: [{ step: 'refresh-diagnostics' }],
        simulation: null,
      });
      expect(stale).not.toHaveProperty('effects');
      expect((await advance).revision).not.toEqual(rev);
      expect(await simulate()).toMatchObject({
        status: 'refused',
        outcome: 'stale-revision',
        reason: 'revision-mismatch',
        next: [{ step: 'refresh-diagnostics' }],
        simulation: null,
      });
    } finally {
      await project.close();
    }
  },
);

qualifiedTest(
  'a cold check refuses a missing or retyped ancestor of an unimported base file',
  async () => {
    const source = 'src/r2-directory/unimported.js';
    const project = await openAgentProject('valid', {
      prepare(fixture) {
        const file = fixture.src(source);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, 'export const witness = true;\n');
      },
    });
    const directory = path.dirname(project.fixture.src(source));
    const parked = path.join(project.fixture.project, 'parked-r2-directory');
    const replies = [];
    class ObservedWorker extends Worker {
      constructor(entry, options) {
        super(entry, options);
        if (options.workerData.probe?.mode === 'project')
          this.once('message', (message) => replies.push(message));
      }
    }
    try {
      await ownerHooks(project).ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs({ WorkerClass: ObservedWorker }),
      );
      const { dispatch } = await bind(project);
      const rev = await project.revision();
      expect(await project.session.validate(rev)).toMatchObject({ ok: true });
      const edits = [sourceEdit(project)];
      const intact = await create(dispatch, rev, edits);
      expect(await dispatch('check', intact)).toMatchObject({
        outcome: 'success',
        result: { verdict: { complete: true } },
      });
      expect(replies[0].projectEvidence.evidence.facts).toHaveProperty([
        source,
      ]);
      for (const replacement of ['missing', 'file']) {
        const candidate = await create(dispatch, rev, edits);
        fs.renameSync(directory, parked);
        try {
          if (replacement === 'file') fs.writeFileSync(directory, '// decoy\n');
          expect(await dispatch('check', candidate)).toMatchObject({
            outcome: 'stale-revision',
            failure: { reason: 'base-diverged' },
            result: { receipt: { state: 'stale' }, verdict: null },
          });
          expect(replies.at(-1)).toMatchObject({
            ok: false,
            reason: 'base-diverged',
            paths: [source],
          });
          expect(await project.revision()).toEqual(rev);
        } finally {
          if (fs.existsSync(directory)) fs.unlinkSync(directory);
          fs.renameSync(parked, directory);
        }
      }
      expect(replies).toHaveLength(3);
    } finally {
      await project.close();
    }
  },
);

// Runs every candidate operation, with its refusals, on one definition.
async function candidateTranscript(edit) {
  const project = await openAgentProject();
  const { session } = project;
  const workerMessages = [];
  class ObservedWorker extends Worker {
    constructor(entry, options) {
      super(entry, options);
      if (options.workerData.probe?.mode === 'project')
        this.once('message', (message) => workerMessages.push(message));
    }
  }
  const responses = [];
  try {
    await ownerHooks(project).ownCandidateWorkerJobs(() =>
      createCandidateWorkerJobs({ WorkerClass: ObservedWorker }),
    );
    const { dispatch } = await bind(project, { capacity: 2 });
    const definition = project.definition();
    edit(definition);
    const { revision } = await session.applyChanges({
      ...emptyMutation(await project.revision()),
      definition,
    });
    expect(await session.validate(revision)).toMatchObject({ ok: true });
    const base = await ownerHooks(project).candidateBase(revision);
    const send = async (action, input) => {
      const response = await dispatch(action, input);
      responses.push(response);
      return response;
    };
    const start = async (text) => {
      const created = await send('create', {
        rev: revision,
        changes: [sourceEdit(project, text)],
      });
      expect(created.outcome).toBe('success');
      const { candidateId, changeHash } = created.result.receipt;
      return { candidateId, changeHash };
    };
    const parts = async ({ candidateId }) => {
      for (const part of [
        'summary',
        'diagnostics',
        'modules',
        'artifact',
        'unconsumedChanges',
        'undeclared',
      ])
        expect(await send('read', { candidateId, part })).toMatchObject({
          outcome: 'success',
        });
    };
    const valid = await start('spacing.md');
    await send('read', { candidateId: valid.candidateId, part: 'artifact' });
    await send('check', { ...valid, changeHash: '0'.repeat(64) });
    expect(await send('check', valid)).toMatchObject({ outcome: 'success' });
    await parts(valid);
    await send('check', valid);
    // A guessed private id gets the answer of an unknown one.
    const guessed = await start('spacing.candidateProbe');
    expect(await send('check', guessed)).toMatchObject({
      failure: { reason: 'candidate-invalid' },
    });
    await parts(guessed);
    await send('create', {
      rev: revision,
      changes: [sourceEdit(project, 'spacing.lg')],
    });
    await send('cancel', { candidateId: guessed.candidateId });
    await send('discard', { candidateId: guessed.candidateId });
    await send('read', { candidateId: guessed.candidateId, part: 'summary' });
    const diverged = await start('spacing.lg');
    const dependency = project.fixture.src('src/barrel.js');
    const original = fs.readFileSync(dependency, 'utf8');
    fs.writeFileSync(dependency, original + '\nexport const other = true;');
    try {
      expect(await send('check', diverged)).toMatchObject({
        failure: { reason: 'base-diverged' },
      });
    } finally {
      fs.writeFileSync(dependency, original);
    }
    // Name the per-run identities, and nothing else, by their position.
    let transcript = JSON.stringify(responses, null, 1);
    for (const [index, id] of [
      revision.sessionId,
      revision.projectId,
      ...[valid, guessed, diverged].map(({ candidateId }) => candidateId),
    ].entries())
      transcript = transcript.replaceAll(
        JSON.stringify(id),
        JSON.stringify(`identity-${index}`),
      );
    return {
      transcript,
      registryDigest: base.designSystem.registryDigest,
      definitionVersion: base.definitionVersion,
      artifacts: workerMessages[0].probeResult.artifacts,
      modules: workerMessages[0].probeResult.modules,
    };
  } finally {
    await project.close();
  }
}

qualifiedTest(
  'candidate responses and logs do not depend on private declarations',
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
    let first;
    let second;
    try {
      first = await candidateTranscript(() => {});
      second = await candidateTranscript((definition) => {
        definition.tokens.spacing.candidateProbe = {
          value: '7319px',
          visibility: 'private',
        };
        definition.recipes.candidateProbe = {
          base: { padding: token('spacing.candidateProbe') },
          visibility: 'private',
        };
      });
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    // The exact values differ, so a served one would break the equality.
    expect(second.registryDigest).not.toBe(first.registryDigest);
    expect(second.definitionVersion).not.toBe(first.definitionVersion);
    const kinds = ({ artifacts }) => artifacts.map(({ kind }) => kind);
    expect(kinds(second)).toEqual(kinds(first));
    for (const field of ['bytes', 'sha256'])
      expect(
        second.artifacts.some(
          (artifact, index) =>
            artifact[field] !== first.artifacts[index][field],
        ),
      ).toBe(true);
    expect(second.transcript).toBe(first.transcript);
    expect(written).toEqual([]);
    for (const { transcript, artifacts, modules: _modules, ...digests } of [
      first,
      second,
    ])
      for (const value of [
        ...Object.values(digests),
        ...artifacts.map(({ sha256: digest }) => digest),
      ])
        expect(transcript).not.toContain(value);
  },
);

qualifiedTest(
  'candidate responses do not follow the private value of a public theme token',
  async () => {
    // The dark theme gives this private token to `colors.surface.primary`.
    const transcriptOf = (value) =>
      candidateTranscript((definition) => {
        const { gray } = definition.tokens.colors;
        expect(gray['800'].visibility).toBe('private');
        gray['800'] = { ...gray['800'], value };
      });
    const first = await transcriptOf('#1e293b');
    const second = await transcriptOf('#1e293c');
    // The compiled code follows the value, so a digest of it would confirm a
    // guess.
    const digests = ({ modules }) =>
      modules.map(({ codeSha256 }) => codeSha256);
    expect(digests(second)).not.toEqual(digests(first));
    expect(second.transcript).toBe(first.transcript);
    for (const { transcript, modules } of [first, second])
      for (const { codeSha256, mapSha256 } of modules)
        for (const digest of [codeSha256, mapSha256].filter(Boolean))
          expect(transcript).not.toContain(digest);
  },
);

qualifiedTest(
  'a disk race after validation refuses the verdict and preserves the owner and publication ticket',
  async () => {
    const project = await openAgentProject();
    const workerPath = path.resolve(
      __dirname,
      '../../../../.pms-test-support/candidate-compiler-load-worker.mjs',
    );
    const workerSource = fs.readFileSync(workerPath, 'utf8');
    const verify = 'const projectEvidence = project?.verifiedEvidence();';
    expect(workerSource.split(verify)).toHaveLength(2);
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-phase4-'));
    const gatedWorker = path.join(workDir, 'worker.mjs');
    fs.writeFileSync(
      gatedWorker,
      workerSource.replace(
        verify,
        `
    if (workerData.phase4Gate) {
      const gate = new Int32Array(workerData.phase4Gate);
      Atomics.store(gate, 0, 1);
      Atomics.notify(gate, 0);
      if (Atomics.wait(gate, 0, 1, 20000) === 'timed-out')
        throw new Error('test barrier timed out');
    }
    ${verify}
  `,
      ),
    );
    let gate;
    const workers = [];
    const replies = [];
    class GatedWorker extends Worker {
      constructor(_entry, options) {
        const workerData = options.workerData;
        if (workerData.probe?.mode === 'project') {
          gate = new Int32Array(new SharedArrayBuffer(4));
          workerData.phase4Gate = gate.buffer;
        }
        super(gatedWorker, options);
        workers.push(this);
        if (workerData.probe?.mode === 'project')
          this.once('message', ({ ok, reason, paths }) =>
            replies.push({ ok, reason, paths }),
          );
      }
    }
    const hooks = ownerHooks(project);
    await hooks.ownCandidateWorkerJobs(() =>
      createCandidateWorkerJobs({ WorkerClass: GatedWorker }),
    );
    const { dispatch } = await bind(project);
    const revision = await project.revision();
    const onRevision = jest.fn();
    const onError = jest.fn();
    const onResync = jest.fn();
    // Hold real watcher events behind the debounce window while testing the
    // unreported-disk-change path. Closing the watcher drops pending events.
    const watcher = await project.session.watch({
      debounceMs: 60_000,
      onRevision,
      onError,
      onResync,
    });
    try {
      expect(await project.session.validate(revision)).toMatchObject({
        ok: true,
      });
      const ticket = await project.session.preparePublication(revision);
      const before = await observe(project, revision);
      const artifacts = await project.session.readGeneratedArtifacts(revision);
      const dependency = project.fixture.src('src/barrel.js');
      const original = fs.readFileSync(dependency, 'utf8');
      const added = project.fixture.src('src/late.ts');
      const changed = original + '\nexport const afterValidation = true;\n';
      const trials = [
        { apply() {}, assert() {}, restore() {}, outcome: 'success' },
        {
          apply: () => fs.writeFileSync(dependency, changed),
          assert: () =>
            expect(fs.readFileSync(dependency, 'utf8')).toBe(changed),
          restore: () => fs.writeFileSync(dependency, original),
          outcome: 'stale-revision',
          paths: ['src/barrel.js'],
        },
        {
          apply: () => fs.writeFileSync(added, 'export const late = true;'),
          assert: () =>
            expect(fs.readFileSync(added, 'utf8')).toBe(
              'export const late = true;',
            ),
          restore: () => fs.unlinkSync(added),
          outcome: 'stale-revision',
          paths: ['src'],
        },
      ];
      for (const trial of trials) {
        const candidate = await create(dispatch, revision, [
          sourceEdit(project),
        ]);
        const pending = dispatch('check', candidate);
        expect(
          await dispatch('read', {
            candidateId: candidate.candidateId,
            part: 'summary',
          }),
        ).toMatchObject({ result: { receipt: { state: 'checking' } } });
        const arrival = Atomics.waitAsync(gate, 0, 0, 20_000);
        await Promise.race([arrival.value, pending]);
        expect(Atomics.load(gate, 0)).toBe(1);
        trial.apply();
        try {
          Atomics.store(gate, 0, 2);
          Atomics.notify(gate, 0);
          const checked = await pending;
          trial.assert();
          expect(checked).toMatchObject({
            outcome: trial.outcome,
            identities: { revision },
          });
          if (trial.outcome === 'stale-revision') {
            expect(replies.at(-1)).toMatchObject({
              ok: false,
              reason: 'base-diverged',
              paths: trial.paths,
            });
            expect(checked).toMatchObject({
              failure: { reason: 'base-diverged' },
              result: {
                verdict: null,
                receipt: {
                  state: 'stale',
                  payloadDigest: null,
                  evidenceDigest: null,
                },
              },
            });
          }
        } finally {
          trial.restore();
        }
        expect(workers.at(-1).threadId).toBe(-1);
        expect(await observe(project, revision)).toEqual(before);
        expect(await project.session.readGeneratedArtifacts(revision)).toEqual(
          artifacts,
        );
      }
      expect(onRevision).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(onResync).not.toHaveBeenCalled();
      watcher.close();
      expect((await project.session.commitPrepared(ticket)).revision).toEqual(
        revision,
      );
    } finally {
      watcher.close();
      await project.close();
      fs.unlinkSync(gatedWorker);
      fs.rmdirSync(workDir);
    }
  },
);

qualifiedTest(
  'a bounded pair of checks releases its workers and expires its retained results',
  async () => {
    for (const extraModules of [0, 64]) {
      const project = await openAgentProject('valid', {
        initialize: false,
        prepare(fixture) {
          for (let index = 0; index < extraModules; index++)
            fs.writeFileSync(
              fixture.src(`src/load-${index}.ts`),
              `export const number: number = ${index};\n`,
            );
        },
      });
      const idleMs = 1000;
      const limits = { concurrency: 2, capacity: 2, idleMs };
      const workers = [];
      const artifacts = [];
      const exited = new Set();
      class ObservedWorker extends Worker {
        constructor(entry, options) {
          super(entry, options);
          workers.push(this);
          this.once('exit', () => exited.add(this));
          if (options.workerData.probe?.mode === 'project')
            this.once('message', (message) =>
              artifacts.push(message.probeResult.artifacts),
            );
        }
      }
      const loop = monitorEventLoopDelay({ resolution: 10 });
      let sampler;
      try {
        await project.session.initialize();
        const rev = await project.revision();
        await project.session.validate(rev);
        const initialRss = process.memoryUsage.rss();
        let peakRss = initialRss;
        sampler = setInterval(() => {
          peakRss = Math.max(peakRss, process.memoryUsage.rss());
        }, 10);
        await ownerHooks(project).ownCandidateWorkerJobs(() =>
          createCandidateWorkerJobs({
            ...limits,
            WorkerClass: ObservedWorker,
          }),
        );
        const { dispatch } = await bind(project, limits);
        const edit = sourceEdit(project);
        const declareStart = performance.now();
        const first = await create(dispatch, rev, [edit]);
        const coldCreateMs = performance.now() - declareStart;
        expect(workers).toHaveLength(1);
        expect(exited.has(workers[0])).toBe(true);
        const second = await create(dispatch, rev, [edit]);
        expect(workers).toHaveLength(1);
        expect(
          await dispatch('create', { rev, changes: [edit] }),
        ).toMatchObject({
          failure: { reason: 'candidate-capacity' },
        });
        loop.enable();
        const start = performance.now();
        const check = (candidate, workerIndex) =>
          dispatch('check', candidate).then((response) => {
            expect(exited.has(workers[workerIndex])).toBe(true);
            return response;
          });
        const firstCheck = check(first, 1);
        const secondCheck = check(second, 2);
        const ownerStart = performance.now();
        expect(await project.revision()).toEqual(rev);
        const ownerReadMs = performance.now() - ownerStart;
        const checked = await Promise.all([firstCheck, secondCheck]);
        const checkPairMs = performance.now() - start;
        loop.disable();
        for (const reply of checked) {
          expect(reply).toMatchObject({ outcome: 'success' });
          expect(reply.result.counts.modules).toBe(9 + extraModules);
        }
        expect(workers).toHaveLength(3);
        expect(workers.map(({ threadId }) => threadId)).toEqual([-1, -1, -1]);
        expect(checked[0].result.receipt.payloadDigest).toBe(
          checked[1].result.receipt.payloadDigest,
        );
        // The payload serves null for the artifacts. Compare the exact values
        // that each worker sent to the owner.
        expect(artifacts).toHaveLength(2);
        expect(artifacts[0]).toHaveLength(5);
        for (const artifact of artifacts[0])
          expect(artifact).toEqual({
            kind: expect.any(String),
            bytes: expect.any(Number),
            sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
          });
        expect(artifacts[1]).toEqual(artifacts[0]);
        expect(checked[0].result.receipt.compilerDigest).toBe(
          checked[1].result.receipt.compilerDigest,
        );
        await delay(idleMs + 100);
        for (const { candidateId } of [first, second])
          expect(
            await dispatch('read', { candidateId, part: 'summary' }),
          ).toMatchObject({ failure: { reason: 'unknown-candidate' } });
        await create(dispatch, rev, [edit]);
        expect(workers).toHaveLength(3);
        if (process.env.PMS_MEASURE_CANDIDATES === '1') {
          console.log(
            'candidate load',
            JSON.stringify({
              extraModules,
              modules: checked[0].result.counts.modules,
              coldCreateMs: Math.round(coldCreateMs),
              checkPairMs: Math.round(checkPairMs),
              ownerReadMs: Math.round(ownerReadMs),
              eventLoopMaxMs: Math.round(loop.max / 1e6),
              initialRssMiB: Math.round(initialRss / 1048576),
              peakRssMiB: Math.round(peakRss / 1048576),
            }),
          );
        }
      } finally {
        clearInterval(sampler);
        loop.disable();
        await project.close();
      }
    }
  },
);

qualifiedTest('refuses changed text that UTF-8 cannot represent', async () => {
  const project = await openAgentProject();
  try {
    const { dispatch } = await bind(project);
    const rev = await project.revision();
    expect(await project.session.validate(rev)).toMatchObject({ ok: true });
    const text = '// \ud83d\n';
    expect(
      await dispatch('create', {
        rev,
        changes: [{ kind: 'create', path: 'src/new.js', text }],
      }),
    ).toMatchObject({
      outcome: 'invalid-input',
      failure: { reason: 'invalid-changes' },
    });
    // Only the check reads the base text, so only it knows the result.
    const change = sourceEdit(project);
    change.edits = [{ start: 0, end: 0, text }];
    expect(
      await dispatch('check', await create(dispatch, rev, [change])),
    ).toMatchObject({
      outcome: 'invalid-input',
      failure: { reason: 'invalid-edits' },
      result: { receipt: { state: 'failed' }, verdict: null },
    });
  } finally {
    await project.close();
  }
});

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
            evidenceDigest: null,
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
            codeSha256: null,
            mapSha256: null,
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
      // No selector reaches the artifact bytes.
      expect(
        await dispatch('read', {
          candidateId: good.candidateId,
          part: 'artifact',
          artifact: { index: 0, page: { offset: 0, limit: 32 } },
        }),
      ).toMatchObject({ outcome: 'invalid-input', result: null });
      expect(
        await project.dispatch('candidate.read', {
          candidateId: good.candidateId,
          part: 'artifact',
        }),
      ).toMatchObject({ outcome: 'denied-access' });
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
      expect(
        await dispatch('discard', { candidateId: good.candidateId }),
      ).toMatchObject({ outcome: 'success' });
      expect(
        await dispatch('read', {
          candidateId: good.candidateId,
          part: 'artifact',
        }),
      ).toMatchObject({ failure: { reason: 'unknown-candidate' } });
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

// This test runs on every Node version, with or without the hooks.
test('an owner whose Node has no loader hooks refuses a candidate and starts no worker', async () => {
  const project = await openAgentProject();
  const { registerHooks } = nodeModule;
  const started = jest.fn();
  class ObservedWorker extends Worker {
    constructor(entry, options) {
      started();
      super(entry, options);
    }
  }
  try {
    await ownerHooks(project).ownCandidateWorkerJobs(() =>
      createCandidateWorkerJobs({ WorkerClass: ObservedWorker }),
    );
    const { dispatch } = await bind(project);
    const rev = await project.revision();
    await project.session.validate(rev);
    nodeModule.registerHooks = undefined;
    expect(
      await dispatch('create', { rev, changes: [sourceEdit(project)] }),
    ).toMatchObject({
      outcome: 'unsupported-capability',
      failure: { reason: 'loader-hooks-unavailable' },
      result: null,
    });
    expect(started).not.toHaveBeenCalled();
  } finally {
    nodeModule.registerHooks = registerHooks;
    await project.close();
  }
});

// R2-6b, phase 2: the disk fact of each changed path is compared first.
qualifiedTest(
  'a changed path that differs on disk ends the check with base-diverged',
  async () => {
    const project = await openAgentProject();
    const replies = [];
    class ObservedWorker extends Worker {
      constructor(entry, options) {
        super(entry, options);
        if (options.workerData.probe?.mode === 'project')
          this.once('message', (message) => replies.push(message));
      }
    }
    try {
      await ownerHooks(project).ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs({ WorkerClass: ObservedWorker }),
      );
      const { dispatch } = await bind(project);
      const rev = await project.revision();
      await project.session.validate(rev);
      const file = project.fixture.src(page);
      const original = fs.readFileSync(file, 'utf8');
      const candidate = await create(dispatch, rev, [sourceEdit(project)]);
      fs.writeFileSync(file, original + '// saved\n');
      try {
        expect(await dispatch('check', candidate)).toMatchObject({
          outcome: 'stale-revision',
          failure: { reason: 'base-diverged' },
          identities: { revision: rev },
          result: {
            receipt: {
              state: 'stale',
              payloadDigest: null,
              evidenceDigest: null,
            },
            verdict: null,
          },
        });
      } finally {
        fs.writeFileSync(file, original);
      }
      expect(replies).toEqual([
        {
          ok: false,
          reason: 'base-diverged',
          detail: undefined,
          paths: [page],
        },
      ]);
      // The disk is right again, and the ended candidate stays ended.
      expect(await dispatch('check', candidate)).toMatchObject({
        failure: { reason: 'base-diverged' },
      });
      const { candidateId } = candidate;
      expect(
        await dispatch('read', { candidateId, part: 'summary' }),
      ).toMatchObject({
        outcome: 'success',
        result: { receipt: { state: 'stale' }, failure: 'base-diverged' },
      });
      expect(
        await dispatch(
          'check',
          await create(dispatch, rev, [sourceEdit(project)]),
        ),
      ).toMatchObject({ outcome: 'success' });
    } finally {
      await project.close();
    }
  },
);

// R2-6a: the exit of each worker is the proof, not a successor that starts.
qualifiedTest(
  'closing an owner that kept its compiler record ends a running check and identity pass',
  async () => {
    const project = await openAgentProject();
    const workers = [];
    const exited = new Set();
    class ObservedWorker extends Worker {
      constructor(entry, options) {
        super(entry, options);
        workers.push(this);
        this.once('exit', () => exited.add(this));
      }
    }
    try {
      await ownerHooks(project).ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs({
          concurrency: 2,
          WorkerClass: ObservedWorker,
        }),
      );
      const { dispatch } = await bind(project, { capacity: 2 });
      const rev = await project.revision();
      await project.session.validate(rev);
      const changes = [sourceEdit(project)];
      const candidate = await create(dispatch, rev, changes);
      await create(dispatch, rev, changes);
      // One declaration served both candidates: the record is kept.
      expect(workers).toHaveLength(1);
      expect(exited.has(workers[0])).toBe(true);
      const manager = ownerHooks(project).candidateRetained((owner) => owner);
      const checking = dispatch('check', candidate);
      await project.revision();
      const identity = manager.readCompilerIdentity();
      expect(workers).toHaveLength(3);
      expect(exited.size).toBe(1);

      await project.close();
      expect(exited.size).toBe(3);
      expect(workers.map(({ threadId }) => threadId)).toEqual([-1, -1, -1]);
      expect(await checking).toMatchObject({
        outcome: 'stale-revision',
        failure: { reason: 'session-closed' },
      });
      expect(await identity).toEqual({ reason: 'session-closed' });
      expect(await manager.readCompilerIdentity()).toEqual({
        reason: 'session-closed',
      });
      expect(
        ownerHooks(project).candidateRetained((owner) => owner),
      ).toBeNull();
      expect(workers).toHaveLength(3);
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
