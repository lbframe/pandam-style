/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #419: one small project on which the five operations that run a candidate, and
 * the three that write a checked one, all have something to do. The page uses a
 * variant value that the definition does not have. A repair and a migration
 * change the page, and an extension adds the value.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const {
  compiler,
  declares,
  observedTriple,
  request,
} = require('./agent-helpers');
const { evaluateDefinitionText } = require('./pms-helpers');
const {
  createCandidateWorkerJobs,
} = require('../../src/project/candidate/worker-jobs.js');
const { version } = require('../../package.json');

const DEFINITION = 'design.config.mjs';
const PAGE = 'src/page.js';
const OTHER = 'src/other.js';
const GRANTS = [
  'consult',
  'simulate',
  'mutate-sources',
  'extend-design-system',
  'run-checks',
];
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const ABSENT = "tone: 'absent'";
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

const definitionText = `import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'refusals@1',
  tokens: { colors: { ink: { value: '#123456', visibility: 'public' } } },
  recipes: {
    button: {
      variants: {
        tone: {
          plain: { color: token('colors.ink') },
          loud: {},
        },
      },
    },
  },
};
`;
const pageText = `import { recipes as r } from '../.pandamstyle/design.pandamstyle.js';
export const button = r.button({ ${ABSENT} });
`;
const extension = {
  intent: 'Show an absent person.',
  missingConcept: 'A tone for an absent person.',
  affectedUsages: [PAGE],
  alternatives: ['The plain tone says nothing.'],
  gapType: 'missing-vocabulary',
  proposal: {
    target: { recipe: 'button', variant: 'tone', value: 'absent' },
    summary: 'Add the tone.',
  },
  expectedVerification: ['Compile the page.'],
};

/** The edit that puts `after` in the place of the only `before` of a text. */
function editOf(file, text, before, after) {
  const start = text.indexOf(before);
  expect(start).toBeGreaterThanOrEqual(0);
  return {
    path: file,
    expectedSha256: sha256(text),
    edits: [{ start, end: start + before.length, text: after }],
  };
}

const roots = [];
const opened = [];

/** Closes the projects of a suite, and removes their files. */
async function closeProjects() {
  for (const session of opened.splice(0)) await session.close();
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
}

/** What a development host does. A test can act, or fail, at each boundary. */
function createHost(session, definitionFile) {
  const at = {};
  let queue = Promise.resolve();
  async function run(write) {
    await at.start?.();
    const { files } = await write();
    if (files.length === 0) return null;
    await at.written?.();
    const { revision: baseRevision } = await session.current();
    const { revision } = await session.applyChanges({
      baseRevision,
      mode: 'full-discovery',
      changed: [],
      added: [],
      removed: [],
      renamed: [],
      definition: evaluateDefinitionText(definitionFile),
    });
    const { ok } = await session.validate(revision);
    const unpublished = { publication: 'not-published', generationId: null };
    if (!ok || at.unpublished) return { revision, ok, ...unpublished };
    const { generationId } = await session.compile(revision);
    return { revision, ok, publication: 'published', generationId };
  }
  return {
    at,
    applySources: (write) => {
      const result = queue.then(() => run(write));
      queue = result.catch(() => {});
      return result;
    },
  };
}

/**
 * Opens the project. `files` are more files, and `links` puts the page and the
 * definition behind links to other files of the project.
 */
async function openProject({
  files = {},
  links = false,
  initialize = true,
  validate = true,
  definition: edit = (value) => value,
  ...sessionOptions
} = {}) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-refusals-')),
  );
  roots.push(root);
  const at = (name) => path.join(root, name);
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
  };
  const read = (name) => fs.readFileSync(at(name), 'utf8');
  write('package.json', '{"type":"module"}');
  for (const [name, text] of Object.entries({
    [DEFINITION]: definitionText,
    [PAGE]: pageText,
    [OTHER]: "export const other = 'other';\n",
    ...files,
  }))
    write(name, text);
  if (links)
    for (const name of [DEFINITION, PAGE]) {
      write(`store/${path.basename(name)}`, read(name));
      fs.unlinkSync(at(name));
      fs.symlinkSync(at(`store/${path.basename(name)}`), at(name));
    }
  const definitionFile = at(DEFINITION);
  const session = compiler.createPublicProjectSession({
    projectId: 'refusals',
    rootDir: root,
    definition: edit(evaluateDefinitionText(definitionFile)),
    roots: ['src'],
    outDir: '.pandamstyle',
    designSystemFile: 'design.pandamstyle.js',
    ...sessionOptions,
  });
  opened.push(session);
  const host = createHost(session, definitionFile);
  const project = {
    root,
    session,
    host,
    at,
    read,
    write,
    hooks: session[compiler.AGENT_SESSION_HOOKS],
    store: at('..pandamstyle.pms-source'),
    revision: async () => (await session.current()).revision,
    /** A new revision with the files as they are. Nobody validated it. */
    async advance() {
      const { revision } = await session.applyChanges({
        baseRevision: await project.revision(),
        mode: 'full-discovery',
        changed: [],
        added: [],
        removed: [],
        renamed: [],
        definition: evaluateDefinitionText(definitionFile),
      });
      return revision;
    },
    bind: (options = {}) => bind(project, options),
  };
  if (initialize) {
    await session.initialize();
    if (validate) await session.validate(await project.revision());
  }
  return project;
}

/**
 * A binding with every grant, and the operations as `act[name](overrides, options)`.
 * `worker` is the class of the workers of the owner: see `workerSwitch`.
 */
async function bind(project, { worker, limits, ...options } = {}) {
  const { session, hooks, read } = project;
  const binding = await compiler.createAgentBinding({
    session,
    applySources: project.host.applySources,
    definitionFile: project.at(DEFINITION),
    ...(limits == null ? {} : { candidateLimits: limits }),
    ...options,
  });
  if (worker != null)
    await hooks.ownCandidateWorkerJobs(() =>
      createCandidateWorkerJobs({
        timeoutMs: 60_000,
        ...limits,
        WorkerClass: worker,
      }),
    );
  const capability = binding.mintCapability({ grants: GRANTS });
  const call = (operation, input, rest = {}) =>
    binding.dispatch(request(operation, input), { capability, ...rest });
  const success = async (operation, input) => {
    const response = await call(operation, input);
    expect([operation, response.outcome, response.failure]).toEqual([
      operation,
      'success',
      null,
    ]);
    return response.result;
  };
  const rev = project.revision;
  const pageEdit = (before = ABSENT, after = "tone: 'plain'") =>
    editOf(PAGE, read(PAGE), before, after);

  const inputs = {
    'candidate.create': async () => ({
      rev: await rev(),
      changes: [{ kind: 'edit', ...pageEdit() }],
    }),
    async 'candidate.check'() {
      const { receipt } = await success(
        'candidate.create',
        await inputs['candidate.create'](),
      );
      const { candidateId, changeHash } = receipt;
      return { candidateId, changeHash };
    },
    async 'repair.simulate'(choice = 'plain') {
      const revision = await rev();
      const { page } = await success('repair.propose', {
        rev: revision,
        diagnostics: [0],
      });
      const { alternativeId, changeHash } =
        page.records[0].alternatives.entries.find(
          ({ choice: { value } }) => value === choice,
        );
      return {
        rev: revision,
        selection: { diagnostic: 0, alternativeId },
        changeHash,
      };
    },
    async 'extend.check'() {
      const link = { rev: await rev(), request: extension };
      const { requestDigest } = await success('extend.request', link);
      const { decision } = await success('extend.propose', {
        ...link,
        requestDigest,
        unresolvedReason: null,
      });
      return {
        ...link,
        requestDigest,
        proposalDigest: decision.proposalDigest,
        edit: editOf(
          DEFINITION,
          read(DEFINITION),
          'loud: {},',
          'loud: {}, absent: {},',
        ),
      };
    },
    'migration.plan': async (...change) => ({
      rev: await rev(),
      fromVersion: 'none',
      toVersion: version,
      scope: [PAGE],
      changes: [pageEdit(...change)],
      gaps: [],
    }),
  };
  /** Checks an edit, and gives the input of the operation that writes it. */
  const applyInputs = {
    async 'repair.apply'() {
      const input = await inputs['repair.simulate']();
      const { proposalId } = await success('repair.simulate', input);
      return { rev: input.rev, proposalId };
    },
    async 'extend.apply'() {
      const input = await inputs['extend.check']();
      const { checkId } = await success('extend.check', input);
      return { rev: input.rev, checkId };
    },
    async 'migration.apply'(...change) {
      const { planId, planDigest } = await success(
        'migration.plan',
        await inputs['migration.plan'](...change),
      );
      return { planId, planDigest, scope: [PAGE] };
    },
  };
  return {
    binding,
    capability,
    call,
    success,
    inputs: { ...inputs, ...applyInputs },
    dispose: () => binding.dispose(),
  };
}

/**
 * A worker class for `bind`, and what its next workers do. `next.stage` selects
 * them: 'declare' reads the compiler, 'check' compiles the candidate.
 * `next.code` replaces what the worker runs, and `next.onStart` runs in the
 * owner.
 */
function workerSwitch() {
  const next = {};
  class SwitchedWorker extends Worker {
    constructor(entry, options) {
      const stage = options.workerData.probe == null ? 'declare' : 'check';
      const { code, onStart } = next.stage === stage ? next : {};
      if (code == null) super(entry, options);
      else super(code, { ...options, eval: true });
      onStart?.(this);
    }
  }
  return {
    WorkerClass: SwitchedWorker,
    set: (value) => Object.assign(next, value),
    reset() {
      for (const name of Object.keys(next)) delete next[name];
    },
  };
}

/** The code of a worker that answers as the real one does for `reason`. */
const answering = (reason) =>
  `require('node:worker_threads').parentPort.postMessage(${JSON.stringify({ ok: false, reason })})`;

const CODES = {
  'invalid-input': 'PMS_INVALID_REQUEST',
  'stale-revision': 'PMS_STALE_REVISION',
  'constraint-violation': 'PMS_CANDIDATE_REJECTED',
  'unsupported-capability': 'PMS_OPERATION_UNSUPPORTED',
  'limit-exceeded': 'PMS_LIMIT_EXCEEDED',
  'internal-error': 'PMS_INTERNAL',
  cancelled: 'PMS_CANCELLED',
};

/** The answer has this outcome, code and reason, and the registry declares it. */
function expectRefusal(operation, response, outcome, reason, code) {
  const triple = observedTriple(response);
  expect([operation, triple]).toEqual([
    operation,
    { outcome, code: code ?? CODES[outcome], reason },
  ]);
  expect(declares(compiler.REGISTRY.byName[operation], triple)).toBe(true);
}

module.exports = {
  ABSENT,
  DEFINITION,
  GRANTS,
  OTHER,
  PAGE,
  UNKNOWN_ID,
  answering,
  closeProjects,
  editOf,
  expectRefusal,
  openProject,
  pageText,
  sha256,
  workerSwitch,
};
