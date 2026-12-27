/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #419: the refusals of the operations that run a candidate, each one through
 * the operation that declares it. The state is real: a full table, a file that
 * changed, a worker that is too slow. The blocks with "injected" in their name
 * replace a worker, because no project makes the real one fail like that.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const nodeModule = require('module');
const {
  hasLoaderHooks,
} = require('../../src/project/candidate/loader-proof.js');
const {
  ABSENT,
  DEFINITION,
  OTHER,
  PAGE,
  UNKNOWN_ID,
  answering,
  closeProjects,
  expectRefusal,
  openProject,
  workerSwitch,
} = require('./agent-refusals-support.js');

jest.setTimeout(60_000);

const CREATE = 'candidate.create';
const CHECK = 'candidate.check';
const SIMULATE = 'repair.simulate';
const EXTEND = 'extend.check';
const PLAN = 'migration.plan';
// These three start, check and discard a candidate of their own.
const OWN = [SIMULATE, EXTEND, PLAN];
const ALL = [CREATE, CHECK, ...OWN];

const qualified = hasLoaderHooks() ? describe : describe.skip;
// `project` keeps one binding with the default limits, so its owner reads the
// compiler once. `bare` has none: each binding brings its limits and its reads.
let project;
let bare;
let agent = null;
const workers = workerSwitch();

/** Binds one of the two projects, or another one, for one test. */
async function bind(options, target = options == null ? project : bare) {
  agent = await target.bind(options);
  return agent;
}

const run = async (operation, options) =>
  agent.call(operation, await agent.inputs[operation](), options);

/** Resolves when a worker of `stage` starts. */
const started = (stage) =>
  new Promise((resolve) => workers.set({ stage, onStart: resolve }));

/** Runs `act` on a file of the project, and puts the file back. */
async function withFile(name, change, act) {
  const before = fs.existsSync(project.at(name)) ? project.read(name) : null;
  change(project.at(name));
  try {
    await act();
  } finally {
    fs.rmSync(project.at(name));
    if (before != null) project.write(name, before);
  }
}

beforeAll(async () => {
  project = await openProject();
  bare = await openProject();
  const keeper = await project.bind({ worker: workers.WorkerClass });
  await keeper.success(CREATE, await keeper.inputs[CREATE]());
});
afterEach(async () => {
  workers.reset();
  await agent?.dispose();
  agent = null;
});
afterAll(closeProjects);

qualified('#419 candidate refusals from the state of the owner', () => {
  test.each(OWN)('%s: candidate-capacity', async (operation) => {
    await bind({ limits: { capacity: 1 } });
    await agent.success(CREATE, await agent.inputs[CREATE]());
    expectRefusal(
      operation,
      await run(operation),
      'limit-exceeded',
      'candidate-capacity',
    );
  });

  describe('table of checked records', () => {
    let full;
    beforeAll(async () => {
      full = await bare.bind({ limits: { capacity: 1 } });
      await full.inputs['repair.apply']();
    });
    afterAll(() => full.dispose());
    test.each([EXTEND, PLAN])(
      '%s: retained-candidate-capacity',
      async (operation) => {
        expectRefusal(
          operation,
          await full.call(operation, await full.inputs[operation]()),
          'limit-exceeded',
          'retained-candidate-capacity',
        );
      },
    );
  });

  test.each(OWN)('%s: check-concurrency', async (operation) => {
    await bind();
    const input = await agent.inputs[operation]();
    const running = agent.call(CHECK, await agent.inputs[CHECK]());
    expectRefusal(
      operation,
      await agent.call(operation, input),
      'limit-exceeded',
      'check-concurrency',
    );
    expect((await running).outcome).toBe('success');
  });

  test('candidate.create: check-concurrency', async () => {
    // The worker of a binding that went away still holds the only slot.
    await bind({ worker: workers.WorkerClass });
    const input = await agent.inputs[CREATE]();
    await agent.call(CREATE, { ...input, changes: [] });
    const first = await bare.bind();
    const reading = started('declare');
    const left = first.call(CREATE, input);
    await reading;
    const gone = first.dispose();
    expectRefusal(
      CREATE,
      await agent.call(CREATE, input),
      'limit-exceeded',
      'check-concurrency',
    );
    await Promise.all([left, gone]);
  });

  test.each([EXTEND, PLAN])('%s: time-limit', async (operation) => {
    await bind({ limits: { timeoutMs: 1 } });
    expectRefusal(
      operation,
      await run(operation),
      'limit-exceeded',
      'time-limit',
    );
  });

  test.each([CREATE, ...OWN])('%s: snapshot-limit', async (operation) => {
    await bind({ limits: { snapshotBytes: 1 } });
    expectRefusal(
      operation,
      await run(operation),
      'limit-exceeded',
      'snapshot-limit',
    );
  });

  test.each(OWN)('%s: result-limit', async (operation) => {
    await bind({ limits: { resultBytes: 1 } });
    expectRefusal(
      operation,
      await run(operation),
      'limit-exceeded',
      'result-limit',
    );
  });

  test.each([CREATE, ...OWN])(
    '%s: loader-hooks-unavailable',
    async (operation) => {
      await bind();
      const input = await agent.inputs[operation]();
      const { registerHooks } = nodeModule;
      nodeModule.registerHooks = undefined;
      try {
        expectRefusal(
          operation,
          await agent.call(operation, input),
          'unsupported-capability',
          'loader-hooks-unavailable',
        );
      } finally {
        nodeModule.registerHooks = registerHooks;
      }
    },
  );

  test.each(OWN)('%s: unknown-candidate', async (operation) => {
    // The candidate expires before the owner can keep its record.
    await bind({ limits: { idleMs: 1 } });
    expectRefusal(
      operation,
      await run(operation),
      'invalid-input',
      'unknown-candidate',
    );
  });

  test('candidate.discard: unknown-candidate', async () => {
    await bind();
    const input = { candidateId: UNKNOWN_ID };
    for (const step of ['no candidate yet', 'another candidate']) {
      const response = await agent.call('candidate.discard', input);
      expect([step, response.failure?.reason]).toEqual([
        step,
        'unknown-candidate',
      ]);
      expectRefusal(
        'candidate.discard',
        response,
        'invalid-input',
        'unknown-candidate',
      );
      await agent.success(CREATE, await agent.inputs[CREATE]());
    }
  });

  test('candidate.read: index-out-of-range', async () => {
    await bind();
    const input = await agent.inputs[CHECK]();
    await agent.success(CHECK, input);
    const { candidateId } = input;
    expectRefusal(
      'candidate.read',
      await agent.call('candidate.read', {
        candidateId,
        part: 'modules',
        page: { offset: 1000, limit: 1 },
      }),
      'invalid-input',
      'index-out-of-range',
    );
  });

  test.each([EXTEND, PLAN])('%s: cancelled', async (operation) => {
    await bind();
    const controller = new AbortController();
    const abort = () => controller.abort();
    workers.set({ stage: 'check', onStart: () => setImmediate(abort) });
    expectRefusal(
      operation,
      await run(operation, { signal: controller.signal }),
      'cancelled',
      'cancelled',
    );
  });

  test('repair.simulate: repair-attempt-in-progress', async () => {
    await bind({ limits: { concurrency: 2 } });
    const input = await agent.inputs[SIMULATE]();
    // The compiler is read once, so that both reach their check together.
    await agent.success(CREATE, await agent.inputs[CREATE]());
    const [first, second] = await Promise.all([
      agent.call(SIMULATE, input),
      agent.call(SIMULATE, input),
    ]);
    expect(first.outcome).toBe('success');
    expectRefusal(
      SIMULATE,
      second,
      'limit-exceeded',
      'repair-attempt-in-progress',
    );
  });
});

qualified('#419 candidate refusals from the request', () => {
  test.each([
    ['invalid-change-path', 'invalid-input', (edit) => [edit, edit]],
    [
      'invalid-change-path',
      'invalid-input',
      () => [{ kind: 'create', path: '.pandamstyle/page.js', text: '' }],
    ],
    ['invalid-edits', 'invalid-input', (edit) => [{ ...edit, edits: [] }]],
    [
      'base-diverged',
      'stale-revision',
      (edit) => [{ ...edit, expectedSha256: '0'.repeat(64) }],
    ],
  ])('candidate.create: %s', async (reason, outcome, changesOf) => {
    await bind();
    const { rev, changes } = await agent.inputs[CREATE]();
    expectRefusal(
      CREATE,
      await agent.call(CREATE, { rev, changes: changesOf(changes[0]) }),
      outcome,
      reason,
    );
  });

  test('extend.check: not-validated', async () => {
    // Nobody has to validate for a request or a proposal.
    await bind({}, await openProject({ validate: false }));
    expectRefusal(
      EXTEND,
      await run(EXTEND),
      'invalid-input',
      'not-validated',
      'PMS_INVALID_REVISION',
    );
  });

  test('extend.check: invalid-edits', async () => {
    await bind();
    const input = await agent.inputs[EXTEND]();
    for (const edits of [[], [{ start: 0, end: 1e6, text: '' }]])
      expectRefusal(
        EXTEND,
        await agent.call(EXTEND, { ...input, edit: { ...input.edit, edits } }),
        'invalid-input',
        'invalid-edits',
      );
  });
});

qualified('#419 candidate refusals from a project that changed', () => {
  test.each([CREATE, ...OWN])(
    '%s: base-revision-advanced',
    async (operation) => {
      await bind({ worker: workers.WorkerClass });
      const input = await agent.inputs[operation]();
      const working = started('declare');
      const response = agent.call(operation, input);
      await working;
      const revision = await bare.advance();
      const answer = await response;
      await bare.session.validate(revision);
      expectRefusal(
        operation,
        answer,
        'stale-revision',
        'base-revision-advanced',
      );
    },
  );

  /** The refusal of a request that was right before the file changed. */
  async function afterChange(operation, name, change, ...refusal) {
    await bind();
    const input = await agent.inputs[operation]();
    await withFile(name, change, async () =>
      expectRefusal(operation, await agent.call(operation, input), ...refusal),
    );
  }

  test('extend.check: base-diverged', () =>
    afterChange(
      EXTEND,
      OTHER,
      (file) => fs.writeFileSync(file, 'export const other = 1;\n'),
      'stale-revision',
      'base-diverged',
    ));

  // A source that nobody told the owner about.
  test.each(OWN)('%s: candidate-incomplete', (operation) =>
    afterChange(
      operation,
      'src/new.js',
      (file) => fs.writeFileSync(file, 'export const added = 1;\n'),
      'constraint-violation',
      'candidate-incomplete',
    ),
  );

  // The system cannot say where a link to itself leads.
  test.each([CHECK, ...OWN])('%s: provider-unsupported', (operation) =>
    afterChange(
      operation,
      OTHER,
      (file) => {
        fs.rmSync(file);
        fs.symlinkSync(file, file);
      },
      'internal-error',
      'provider-unsupported',
    ),
  );

  test.each(OWN)('%s: ambiguous-candidate-evidence', async (operation) => {
    await bind();
    const input = await agent.inputs[operation]();
    await agent.success(operation, input);
    // The same edit and the same verdict, from other facts of the disk.
    await withFile(
      'src/notes.txt',
      (file) => fs.writeFileSync(file, 'notes\n'),
      async () =>
        expectRefusal(
          operation,
          await agent.call(operation, input),
          'constraint-violation',
          'ambiguous-candidate-evidence',
        ),
    );
  });
});

qualified('#419 candidate refusals from what the project declares', () => {
  const targets = (profile, define) => ({
    targets: { profiles: [profile], define },
  });

  test.each([CREATE, 'repair.propose', ...OWN])(
    '%s: config-not-serializable',
    async (operation) => {
      // Nothing reads a profile that no list names, and a date is not data.
      const own = await openProject(
        targets('pandamstyle:default@1', { unused: new Date(0) }),
      );
      await bind({}, own);
      expectRefusal(
        operation,
        await agent.call(operation, await captureInput(operation, own)),
        'unsupported-capability',
        'config-not-serializable',
      );
    },
  );

  // A definition of plain data has no digest when it is nested deeper than the
  // stack: some thousand levels, a number that changes with each run. So the
  // overflow is injected where the digest is taken.
  test.each([CREATE, 'repair.propose', ...OWN])(
    '%s: definition-not-serializable, from an injected stack overflow',
    async (operation) => {
      const { createHash } = crypto;
      const spy = jest
        .spyOn(crypto, 'createHash')
        .mockImplementation((...args) => {
          const hash = createHash(...args);
          const { update } = hash;
          hash.update = (data, encoding) => {
            if (encoding === 'utf16le' && data.includes('systemId'))
              throw new RangeError('Maximum call stack size exceeded');
            return update.call(hash, data, encoding);
          };
          return hash;
        });
      let own;
      try {
        own = await openProject();
      } finally {
        spy.mockRestore();
      }
      await bind({}, own);
      expectRefusal(
        operation,
        await agent.call(operation, await captureInput(operation, own)),
        'unsupported-capability',
        'definition-not-serializable',
      );
    },
  );

  /** An input that reaches the capture: no proposal can be made before it. */
  async function captureInput(operation, own) {
    const rev = await own.revision();
    if (operation === 'repair.propose') return { rev, diagnostics: [0] };
    if (operation === SIMULATE)
      return {
        rev,
        selection: { diagnostic: 0, alternativeId: 'a'.repeat(64) },
        changeHash: 'a'.repeat(64),
      };
    return agent.inputs[operation]();
  }

  test.each([SIMULATE, PLAN])('%s: definition-source', async (operation) => {
    // A module that writes a definition imports the page.
    const own = await openProject({
      files: {
        'src/system.js':
          "import { button } from './page.js';\nexport default { systemId: 'refusals@1', tokens: { button } };\n",
      },
    });
    await bind({}, own);
    expectRefusal(
      operation,
      await run(operation),
      'constraint-violation',
      'definition-source',
    );
  });

  test.each(OWN)('%s: unsupported-source-edit', async (operation) => {
    // The page and the definition are links to other files of the project. The
    // owner finds such a page through an import.
    const own = await openProject({
      links: true,
      files: { [OTHER]: "export * from './page.js';\n" },
    });
    await bind({}, own);
    expectRefusal(
      operation,
      await run(operation),
      'constraint-violation',
      'unsupported-source-edit',
    );
  });

  test('candidate.check: snapshot-limit', async () => {
    // One worker reads 64 MiB of sources at most.
    const text = `/*${'x'.repeat(13.5 * 1024 * 1024)}*/\nexport const a = 1;\n`;
    const files = Object.fromEntries(
      [1, 2, 3, 4, 5].map((index) => [`src/large-${index}.js`, text]),
    );
    await bind({}, await openProject({ files }));
    expectRefusal(CHECK, await run(CHECK), 'limit-exceeded', 'snapshot-limit');
  });

  test('repair.simulate: ambiguous-diagnostic-evidence', async () => {
    // With the page repaired, the warning about a browser of the targets shows.
    const own = await openProject(
      targets('project:mine', { mine: { query: 'chrome 120, opera 110' } }),
    );
    await bind({}, own);
    const response = await run(SIMULATE);
    expectRefusal(
      SIMULATE,
      response,
      'constraint-violation',
      'ambiguous-diagnostic-evidence',
    );
    expect(response.result.effects).toMatchObject({
      target: { state: 'resolved' },
      revealedOrIntroduced: { total: 1 },
    });
  });
});

qualified('#419 candidate refusals from an injected worker', () => {
  // What a worker that fails leaves behind. The worker is a real thread, and
  // only its code is replaced.
  const OUT_OF_MEMORY =
    "throw Object.assign(new Error(), { code: 'ERR_WORKER_OUT_OF_MEMORY' });";
  const stageOf = (operation) => (operation === CREATE ? 'declare' : 'check');
  const cases = [
    ['worker-crashed', 'internal-error', 'process.exit(1);'],
    ['isolation-violation', 'internal-error'],
    ['compiler-identity-mismatch', 'internal-error'],
    // The heap limit is not in force when the owner itself runs with
    // `--max-old-space-size`, so a real one would depend on the machine.
    ['memory-limit', 'limit-exceeded', OUT_OF_MEMORY],
    ['provider-unsupported', 'internal-error', undefined, [CREATE]],
    // The owner has the hooks, and the worker finds that they do not hold.
    ['loader-hooks-unavailable', 'unsupported-capability', undefined, [CHECK]],
  ].flatMap(([reason, outcome, code = answering(reason), operations = ALL]) =>
    operations.map((operation) => [operation, reason, outcome, code]),
  );
  test.each(cases)(
    '%s: injected %s',
    async (operation, reason, outcome, code) => {
      await bind(
        operation === CREATE ? { worker: workers.WorkerClass } : undefined,
      );
      workers.set({ stage: stageOf(operation), code });
      expectRefusal(operation, await run(operation), outcome, reason);
    },
  );
});

qualified('#419 repairs that an injected comparison leaves unresolved', () => {
  // The answer of a complete check that finds the diagnostic again. The compiler
  // offers no choice that does that, so the comparison is injected.
  const persisting = `
const { parentPort, workerData } = require('node:worker_threads');
const none = { resolved: 0, unknown: 0, persisting: 0, superseded: 0 };
parentPort.postMessage({
  ok: true,
  graphDigest: workerData.expectedDigest,
  projectEvidence: {
    evidence: { facts: {}, listings: {} },
    evidenceDigest: 'a'.repeat(64),
    unconsumedChanges: [],
  },
  probeResult: {
    ok: false,
    diagnostics: [],
    modules: [],
    artifacts: [],
    repairComparison: {
      target: { state: 'persisting', evidence: 'same-id' },
      other: none,
      revealedOrIntroduced: { total: 0, entries: [] },
    },
  },
});`;

  test('repair.simulate: target-not-resolved, then repair-attempt-limit', async () => {
    const names = [...'vwxyz'];
    const own = await openProject({
      files: {
        [PAGE]: `import { recipes as r } from '../.pandamstyle/design.pandamstyle.js';\n${names
          .map((name) => `export const ${name} = r.button({ ${ABSENT} });\n`)
          .join('')}`,
      },
      definition(definition) {
        for (const tone of 'abcdefgh')
          definition.recipes.button.variants.tone[tone] = {};
        return definition;
      },
    });
    await bind({ worker: workers.WorkerClass }, own);
    workers.set({ stage: 'check', code: persisting });
    const rev = await own.revision();
    const { page } = await agent.success('repair.propose', {
      rev,
      diagnostics: names.map((_, index) => index),
    });
    const inputs = page.records.flatMap(({ diagnostic, alternatives }) =>
      alternatives.entries.map(({ alternativeId, changeHash }) => ({
        rev,
        selection: { diagnostic, alternativeId },
        changeHash,
      })),
    );
    // The owner keeps 32 failures of the current sources, and drops none.
    for (const input of inputs.slice(0, 32))
      expectRefusal(
        SIMULATE,
        await agent.call(SIMULATE, input),
        'constraint-violation',
        'target-not-resolved',
      );
    expectRefusal(
      SIMULATE,
      await agent.call(SIMULATE, inputs[32]),
      'limit-exceeded',
      'repair-attempt-limit',
    );
  });
});

qualified('#419 effects on the candidates of the owner', () => {
  const held = () =>
    project.hooks.candidateRetained((manager) => manager.stats());

  test.each([EXTEND, PLAN])(
    '%s: stops its worker and discards its candidate',
    async (operation) => {
      await bind();
      const before = held();
      const files = [PAGE, DEFINITION].map(project.read);
      await agent.success(operation, await agent.inputs[operation]());
      expect(held()).toEqual({ ...before, retained: before.retained + 1 });

      // Cancelled, it ends the worker before that has a verdict to send, and it
      // answers after the exit.
      const controller = new AbortController();
      const seen = [];
      workers.set({
        stage: 'check',
        onStart(worker) {
          worker.on('message', () => seen.push('message'));
          worker.on('exit', () => seen.push('exit'));
          setImmediate(() => controller.abort());
        },
      });
      const input = await agent.inputs[operation]();
      const response = await agent.call(operation, input, {
        signal: controller.signal,
      });
      expect([response.outcome, seen]).toEqual(['cancelled', ['exit']]);
      expect(held()).toEqual({ ...before, retained: before.retained + 1 });
      expect([PAGE, DEFINITION].map(project.read)).toEqual(files);
    },
  );
});
