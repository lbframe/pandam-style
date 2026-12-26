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
import { digestTypedData } from '../../src/design-system/semantics/fingerprints.js';
import { COMPILER_GRAPH_NODE } from '../../src/project/candidate/compiler-graph.js';
import { logicalCandidateDiagnostics } from '../../src/project/candidate/diagnostics.js';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';
import { compiler, emptyMutation, request, sha256 } from './agent-helpers.js';

jest.setTimeout(180_000);

const qualifiedTest =
  process.version === COMPILER_GRAPH_NODE ? test : test.skip;
const page = 'src/page.js';
const source = 'export const value = 1;\n';
const expectedSha256 = sha256(source);
const editPage = (text) => ({
  kind: 'edit',
  path: page,
  expectedSha256,
  edits: [{ start: 0, end: source.length, text }],
});
const validEdit = editPage('export const value = 2;\n');

const originalCwd = process.cwd();
const locations = new Set();
const parents = [];

function remember(location) {
  locations.add(location);
  locations.add(fs.realpathSync.native(location));
  return location;
}

function layout({ copyFrom, conflict = false } = {}) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-determinism-'));
  parents.push(parent);
  remember(parent);
  const rootDir = path.join(parent, 'project');
  const configDir = path.join(parent, 'tools');
  fs.mkdirSync(configDir);
  remember(configDir);
  const cwd = path.join(parent, 'tools-link');
  fs.symlinkSync(configDir, cwd, 'dir');
  remember(cwd);
  const configs = ['.browserslistrc'];
  if (conflict) configs.push('browserslist');
  for (const name of configs) {
    const config = path.join(cwd, name);
    fs.writeFileSync(config, 'ie 11\n');
    remember(config);
  }
  if (copyFrom == null) {
    fs.mkdirSync(path.join(rootDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(rootDir, page), source);
  } else {
    fs.cpSync(copyFrom.rootDir, rootDir, { recursive: true });
  }
  remember(rootDir);
  remember(path.join(rootDir, 'src'));
  remember(path.join(rootDir, page));
  return { rootDir, cwd, conflict };
}

const browserslistOverrides = [
  'BROWSERSLIST',
  'BROWSERSLIST_CONFIG',
  'BROWSERSLIST_ROOT_PATH',
];
let previousEnv;
beforeEach(() => {
  previousEnv = browserslistOverrides.map((key) => process.env[key]);
  for (const key of browserslistOverrides) delete process.env[key];
});
afterEach(() => {
  for (const [index, key] of browserslistOverrides.entries()) {
    if (previousEnv[index] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[index];
  }
  process.chdir(originalCwd);
  for (const parent of parents.splice(0))
    fs.rmSync(parent, { recursive: true, force: true });
  locations.clear();
});

function receiptDigests(base, { changeHash, compilerDigest }) {
  // Reconstruct the retained digests from the owner's inputs (AG-07.1 §3.4).
  const baseDigest = digestTypedData([
    compilerDigest,
    base.revision,
    base.configDigest,
    base.definitionVersion,
    base.targetsDigest,
    base.babelTargetsDigest,
    base.sourcesDigest,
  ]);
  const inputDigest = digestTypedData([baseDigest, changeHash]);
  return { baseDigest, inputDigest };
}

// Receipts serve null for the digests over private declarations. The manager
// stores its record in a private table during one synchronous owner step, so
// observing that step reaches the exact values the owner holds.
function observeRecord(step) {
  const { set } = Map.prototype;
  const records = [];
  const spy = jest
    .spyOn(Map.prototype, 'set')
    .mockImplementation(function (key, value) {
      if (value?.id === key && Object.hasOwn(value, 'inputDigest'))
        records.push(value);
      return set.call(this, key, value);
    });
  try {
    return { step: step(), records };
  } finally {
    spy.mockRestore();
  }
}

function expectWithheld({ base, inputDigest }) {
  expect(base.designSystem.registryDigest).toBeNull();
  expect(base.baseDigest).toBeNull();
  expect(inputDigest).toBeNull();
}

async function checkCandidates(
  { rootDir, cwd, conflict },
  { change, diagnostic },
  count = 1,
) {
  process.chdir(cwd);
  expect(process.cwd()).toBe(fs.realpathSync.native(cwd));
  const session = compiler.createPublicProjectSession({
    projectId: 'synthetic-determinism-project',
    rootDir,
    roots: [path.join(rootDir, page)],
    outDir: path.join(rootDir, 'generated'),
    definition: { systemId: 'candidate-determinism@1', tokens: {} },
  });
  const symbol = compiler.AGENT_SESSION_HOOKS;
  const hooks = session[symbol];
  let retained;
  let record;
  let artifacts;
  class ObservedWorker extends Worker {
    constructor(entry, options) {
      super(entry, options);
      if (options.workerData.probe?.mode === 'project')
        this.once('message', (message) => {
          artifacts = message.probeResult?.artifacts;
        });
    }
  }
  try {
    const initialized = await session.initialize();
    await hooks.ownCandidateWorkerJobs(() =>
      createCandidateWorkerJobs({ WorkerClass: ObservedWorker }),
    );
    if (conflict) {
      // Separate the owner's counter from the worker's first local revision.
      const { revision } = await session.applyChanges(
        emptyMutation(initialized.revision),
      );
      expect(revision.revisionId).toBeGreaterThan(1);
    }
    const binding = await compiler.createAgentBinding({
      session: {
        ...session,
        [symbol]: {
          ...hooks,
          // Observe the actual payload before the operation builds its summary.
          async candidateFinish(finish) {
            const step = await hooks.candidateFinish((revision) => {
              const observed = observeRecord(() => finish(revision));
              if (observed.records.length > 0) [record] = observed.records;
              return observed.step;
            });
            if (step.value.payload != null) retained = step.value;
            return step;
          },
        },
      },
    });
    const capability = binding.mintCapability({
      grants: ['consult', 'simulate'],
    });
    const dispatch = (name, input) =>
      binding.dispatch(request(name, input), { capability });
    const status = await dispatch('session.status', {});
    const { revision: rev, sessionId, projectId } = status.identities;
    const validation = await session.validate(rev);
    expect(validation.ok).toBe(!conflict);
    if (conflict) {
      expect(validation.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PMS_SESSION_INTERNAL',
          message: expect.stringContaining(fs.realpathSync.native(cwd)),
          context: { revisionId: rev.revisionId },
        }),
      ]);
    }
    const base = await hooks.candidateBase(rev);
    const results = [];
    for (let index = 0; index < count; index++) {
      record = undefined;
      const created = await dispatch('candidate.create', {
        rev,
        changes: [change],
      });
      expect(created.outcome).toBe('success');
      const { candidateId, changeHash } = created.result.receipt;
      expect(changeHash).toBe(digestTypedData([change]));
      const { baseDigest, inputDigest } = receiptDigests(
        base,
        created.result.receipt,
      );
      expectWithheld(created.result.receipt);
      expect(record.id).toBe(candidateId);
      expect(record.baseDigest).toBe(baseDigest);
      expect(record.inputDigest).toBe(inputDigest);
      retained = undefined;
      artifacts = undefined;
      const checked = await dispatch('candidate.check', {
        candidateId,
        changeHash,
      });
      const ok = diagnostic == null;
      expect(checked).toMatchObject({
        outcome: ok ? 'success' : 'constraint-violation',
        identities: { sessionId, revision: rev },
        result: {
          receipt: {
            candidateId,
            state: 'checked',
            base: { revision: rev },
            payloadDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
          },
          verdict: { ok, complete: true },
        },
      });
      expect(retained?.receipt).toEqual(checked.result.receipt);
      const { payload, receipt } = retained;
      expect(receipt.compilerDigest).toBe(
        created.result.receipt.compilerDigest,
      );
      expect(receipt.changeHash).toBe(changeHash);
      expectWithheld(receipt);
      expect(record.state).toBe('checked');
      expect(record.baseDigest).toBe(baseDigest);
      expect(record.inputDigest).toBe(inputDigest);
      expect(payload.artifacts).toEqual(
        artifacts.map(({ kind }) => ({ kind, bytes: null, sha256: null })),
      );
      expect(payload.verdict).toEqual(checked.result.verdict);
      expect(payload.incomplete).toEqual({ undeclared: [], outsideRoot: 0 });
      expect(payload.unconsumedChanges).toEqual([]);
      results.push({
        base,
        payload,
        receipt,
        // Exact values, which no response serves.
        held: {
          baseDigest,
          inputDigest,
          evidenceDigest: record.evidenceDigest,
          artifacts,
        },
        sessionId,
        projectId,
      });
    }
    return results;
  } finally {
    await session.close();
  }
}

function expectMovedReceipt(original, moved) {
  const { config, configDigest, babelTargets, babelTargetsDigest, revision } =
    moved.base;
  // Keep the new session's revision while restoring the previous paths.
  const unmovedBase = { ...original.base, revision };
  expect(moved.base).toStrictEqual({
    ...unmovedBase,
    config,
    configDigest,
    babelTargets,
    babelTargetsDigest,
  });
  expect(configDigest).not.toBe(unmovedBase.configDigest);
  const unmoved = receiptDigests(unmovedBase, moved.receipt);
  expect(moved.held.baseDigest).not.toBe(unmoved.baseDigest);
  expect(moved.held.inputDigest).not.toBe(unmoved.inputDigest);
}

// Diagnostic context is open data. Reserve identities, revision-bound handles
// and timing here. The byte scan below checks actual digest values at any key.
const nonPortableFields = new Set([
  'candidateId',
  'candidatesQuery',
  'durationMs',
  'projectId',
  'revisionId',
  'sessionId',
]);

function portableBytes(payload) {
  expect(Object.keys(payload).sort()).toEqual([
    'artifacts',
    'diagnostics',
    'incomplete',
    'modules',
    'unconsumedChanges',
    'verdict',
  ]);
  const leaked = [];
  const json = JSON.stringify(payload, (key, value) => {
    if (nonPortableFields.has(key) || (key === 'revision' && value !== null))
      leaked.push(key);
    return value;
  });
  expect(leaked).toEqual([]);
  return Buffer.from(json);
}

test.each([1, 37, null])(
  'candidate diagnostics omit context.revisionId (%p) without changing the owner',
  (revisionId) => {
    const portable = { state: 'parse-failed', details: [{ cost: 3 }] };
    const owner = {
      code: 'PMS_SESSION_INTERNAL',
      rule: 'session.internal',
      context: { revisionId, ...portable },
    };
    const [projected] = logicalCandidateDiagnostics(
      [owner],
      originalCwd,
      originalCwd,
    );
    expect(projected.context).toStrictEqual(portable);
    expect(projected.revision).toBeNull();
    expect(projected).not.toHaveProperty('candidatesQuery');
    expect(owner.context).toStrictEqual({ revisionId, ...portable });
  },
);

test('portable diagnostic context can share field names with a receipt', () => {
  const payload = {
    verdict: { ok: false, complete: true },
    diagnostics: [
      {
        revision: null,
        context: {
          state: 'parse-failed',
          details: [{ base: 'relative', cost: 3 }],
        },
      },
    ],
    incomplete: { undeclared: [], outsideRoot: 0 },
    unconsumedChanges: [],
    modules: [],
    artifacts: [],
  };
  expect(portableBytes(payload).toString()).toBe(JSON.stringify(payload));
});

function expectPortable(results) {
  const receipts = results.map(({ receipt }) => receipt);
  expect(new Set(receipts.map(({ candidateId }) => candidateId)).size).toBe(
    results.length,
  );
  const privateValues = new Set(locations);
  for (const { base, held, receipt, sessionId, projectId } of results) {
    for (const value of [
      receipt.candidateId,
      sessionId,
      projectId,
      base.designSystem.registryDigest,
      held.baseDigest,
      ...held.artifacts.map(({ sha256: digest }) => digest),
      receipt.changeHash,
      receipt.compilerDigest,
      held.evidenceDigest,
      held.inputDigest,
      receipt.payloadDigest,
    ]) {
      expect(value).toEqual(expect.any(String));
      expect(value.length).toBeGreaterThan(0);
      privateValues.add(value);
    }
  }
  const serialized = results.map(({ payload, receipt }) => {
    const bytes = portableBytes(payload);
    // AG-07.1 §3.9 hashes the typed encoding E of the complete payload.
    expect(receipt.payloadDigest).toBe(digestTypedData(payload));
    return bytes;
  });
  for (const bytes of serialized) {
    // Include JSON escaping in the search for the setup's literal strings.
    expect(
      [...privateValues].filter((value) =>
        bytes.includes(JSON.stringify(value).slice(1, -1)),
      ),
    ).toEqual([]);
  }
  for (const receipt of receipts) {
    expect(receipt.evidenceDigest).toBeNull();
    expect(receipt.compilerDigest).toBe(receipts[0].compilerDigest);
    expect(receipt.changeHash).toBe(receipts[0].changeHash);
    expect(receipt.payloadDigest).toBe(receipts[0].payloadDigest);
  }
  for (const bytes of serialized)
    expect(bytes.equals(serialized[0])).toBe(true);
  // The payload has null here, so its digest no longer covers the artifacts.
  for (const { held } of results)
    expect(held.artifacts).toEqual(results[0].held.artifacts);
}

qualifiedTest.each([
  ['valid', validEdit, null],
  [
    'syntax error',
    editPage('export const value = ;\n'),
    {
      rule: 'coverage.source-syntax',
      source: expect.objectContaining({ file: page }),
      location: expect.objectContaining({ file: page }),
      message: expect.stringContaining(`Syntax error in covered file ${page}.`),
      context: expect.objectContaining({ from: page }),
    },
  ],
  [
    'unresolved import',
    editPage('import "./missing.js";\n'),
    {
      rule: 'coverage.local-imports',
      source: expect.objectContaining({ file: page }),
      location: expect.objectContaining({ file: page }),
      message: expect.stringContaining(
        `"./missing.js" from covered file ${page}.`,
      ),
      context: expect.objectContaining({ from: page, request: './missing.js' }),
    },
  ],
  [
    'missing declared root',
    { kind: 'delete', path: page, expectedSha256 },
    {
      rule: 'coverage.roots',
      message: `Declared root does not exist: ${page}`,
      context: { root: page },
    },
  ],
])(
  '%s is deterministic across candidates, owners, cwd and project location',
  async (_, change, diagnostic) => {
    const first = layout();
    const moved = layout({ copyFrom: first });
    const otherCwd = path.join(first.cwd, 'nested');
    fs.mkdirSync(otherCwd);
    remember(otherCwd);

    const scenario = { change, diagnostic };
    const [initial, repeated] = await checkCandidates(first, scenario, 2);
    const [otherOwner] = await checkCandidates(first, scenario);
    const [fromOtherCwd] = await checkCandidates(
      { ...first, cwd: otherCwd },
      scenario,
    );
    const [fromMovedRoot] = await checkCandidates(
      { ...moved, cwd: otherCwd },
      scenario,
    );
    const owners = [initial, otherOwner, fromOtherCwd, fromMovedRoot];
    expect(initial.sessionId).toBe(repeated.sessionId);
    expect(new Set(owners.map(({ sessionId }) => sessionId)).size).toBe(4);
    expect(initial.held.baseDigest).toBe(repeated.held.baseDigest);
    expect(initial.held.inputDigest).toBe(repeated.held.inputDigest);
    for (const result of [otherOwner, fromOtherCwd]) {
      expect(result.base).toStrictEqual({
        ...initial.base,
        revision: result.base.revision,
      });
    }
    expect(fromMovedRoot.base.babelTargetsDigest).toBe(
      fromOtherCwd.base.babelTargetsDigest,
    );
    expectMovedReceipt(fromOtherCwd, fromMovedRoot);
    expect(new Set(owners.map(({ held }) => held.baseDigest)).size).toBe(4);
    expect(new Set(owners.map(({ held }) => held.inputDigest)).size).toBe(4);
    expectPortable([...owners, repeated]);

    const { payload } = initial;
    if (diagnostic == null) {
      expect(payload.diagnostics).toEqual([]);
      expect(payload.modules.map(({ path }) => path)).toEqual([page]);
      expect(payload.artifacts).toHaveLength(5);
      for (const artifact of initial.held.artifacts)
        expect(artifact).toEqual({
          kind: expect.any(String),
          bytes: expect.any(Number),
          sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        });
    } else {
      expect(payload.diagnostics).toEqual([
        expect.objectContaining({
          code: 'PMS_COVERAGE_GAP',
          revision: null,
          ...diagnostic,
        }),
      ]);
    }
  },
);

qualifiedTest(
  'a Babel target conflict outside the project is portable across layouts',
  async () => {
    const first = layout({ conflict: true });
    const moved = layout({ copyFrom: first, conflict: true });
    const diagnostic = {
      code: 'PMS_SESSION_INTERNAL',
      revision: null,
      message: expect.stringContaining(
        '../tools contains both .browserslistrc and browserslist',
      ),
    };
    const scenario = { change: validEdit, diagnostic };
    const [initial] = await checkCandidates(first, scenario);
    const [relocated] = await checkCandidates(moved, scenario);
    expect(initial.sessionId).not.toBe(relocated.sessionId);
    expect(initial.base.babelTargetsDigest).not.toBe(
      relocated.base.babelTargetsDigest,
    );
    expectMovedReceipt(initial, relocated);
    expect(initial.held.baseDigest).not.toBe(relocated.held.baseDigest);
    expect(initial.held.inputDigest).not.toBe(relocated.held.inputDigest);
    expectPortable([initial, relocated]);
    expect(initial.payload.diagnostics).toEqual([
      expect.objectContaining(diagnostic),
    ]);
  },
);
