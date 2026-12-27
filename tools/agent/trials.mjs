/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import {
  access,
  cp,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertTarballContents,
  packOne,
  requireSuccess,
} from '../pms/package-qualification.js';
import { RESOURCES } from './resources.mjs';
import { WORKFLOWS } from './workflows.mjs';
import { isMain } from '../pms/is-main.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const TESTS = join(REPO, '.agents/skills/pandamstyle/tests');
const PACKAGES = ['core', 'compiler', 'agent', 'vite'];
const VITE = '8.3.1';
const PAGE = 'src/pandamstyle/filter.js';
const JOURNAL = '..pandamstyle.pms-source';
const PACKED = 'node_modules/@pandamstyle/agent';

export const { layout: LAYOUT, trials: TRIALS } = JSON.parse(
  readFileSync(join(TESTS, 'scenarios.json'), 'utf8'),
);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );

export function trialOf(workflow) {
  const trial = TRIALS.find((entry) => entry.workflow === workflow);
  assert(trial != null, `There is no trial ${workflow}.`);
  return trial;
}

/** What an agent of this trial reads, inside the installed agent package. */
export function resourcesOf({ workflow }) {
  const { guide } = WORKFLOWS.find(({ name }) => name === workflow);
  return [
    `${PACKED}/README.md`,
    `${PACKED}/skills/pandamstyle/SKILL.md`,
    `${PACKED}/${RESOURCES[guide]}`,
    `${PACKED}/docs/reference`,
    `${PACKED}/reference/operations.json`,
  ];
}

/** Packs the packages and installs them once, outside the workspace. */
export async function installPackages(directory) {
  const packs = join(directory, 'packages');
  const template = join(directory, 'template');
  await mkdir(template, { recursive: true });
  const archives = PACKAGES.map((slug) => {
    const name = `@pandamstyle/${slug}`;
    const pack = packOne(name, join(packs, slug), 'first', []);
    assertTarballContents(name, pack.inventory);
    return pack;
  });
  await writeFile(join(template, 'package.json'), '{"private":true}\n');
  requireSuccess(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--save-exact',
      `vite@${VITE}`,
      ...archives.map(({ archive }) => archive),
    ],
    { cwd: template },
  );
  // A project of the registry names versions, not the archives of this run.
  const versions = Object.fromEntries([
    ...archives.map(({ manifest }) => [manifest.name, manifest.version]),
    ['vite', VITE],
  ]);
  const lock = await readJson(join(template, 'package-lock.json'));
  lock.packages[''].dependencies = versions;
  await writeFile(
    join(template, 'package-lock.json'),
    `${JSON.stringify(lock, null, 2)}\n`,
  );
  return { template, versions };
}

// What the packages and the tools of the project write for themselves.
const OUTPUT =
  /^(?:node_modules|dist|\.vite|\.pandamstyle|\.\.pandamstyle\..*)(?:\/|$)/;

/** The SHA-256 of each file of the project. */
async function filesOf(project) {
  const files = {};
  const read = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const name = relative(project, path);
      if (OUTPUT.test(name)) continue;
      if (entry.isDirectory()) await read(path);
      else files[name] = sha256(await readFile(path));
    }
  };
  await read(project);
  return files;
}

/** The development server of a prepared project. */
export async function startServer(project, env = process.env) {
  const child = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1'],
    { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  const closed = once(child, 'close');
  const ready = new Promise((resolveReady, reject) => {
    const read = (chunk) => {
      output += chunk;
      if (/ready in/.test(output)) resolveReady();
    };
    child.stdout.setEncoding('utf8').on('data', read);
    child.stderr.setEncoding('utf8').on('data', read);
    child.once('error', reject);
    closed.then(() => reject(new Error(`The server stopped:\n${output}`)));
  });
  const stop = async (signal = 'SIGTERM') => {
    child.kill(signal);
    await closed;
  };
  try {
    await ready;
  } catch (error) {
    await stop();
    throw error;
  }
  return { stop, output: () => output };
}

/** One command of the installed CLI. Returns its envelope. */
export function runAgent(project, args, env = process.env) {
  return new Promise((resolveRun, reject) => {
    execFile(
      join(project, 'node_modules/.bin/pandamstyle-agent'),
      args,
      { cwd: project, env, timeout: 60000, maxBuffer: 1 << 24 },
      (error, stdout) => {
        try {
          resolveRun(JSON.parse(stdout));
        } catch {
          reject(error ?? new Error(`${args.join(' ')} printed no envelope`));
        }
      },
    );
  });
}

const succeeded = (envelope) => {
  assert.equal(envelope.outcome, 'success', JSON.stringify(envelope.failure));
  return envelope;
};

/** The batch that replaces the whole text of one page. */
export const batchOf = (path, before, text, version, gaps = []) => ({
  fromVersion: 'none',
  toVersion: version,
  scope: [path, ...gaps.map((gap) => gap.path)],
  changes: [
    {
      path,
      expectedSha256: sha256(before),
      edits: [{ start: 0, end: before.length, text }],
    },
  ],
  gaps,
});

/**
 * A real write, and then the disk as it is when the server dies between the two
 * names of the page: the page has no name, and the journal is not finished.
 */
async function interruptMigration(directory, project, version, env) {
  const given = join(directory, LAYOUT.given);
  const before = await readFile(join(project, PAGE), 'utf8');
  const text = await readFile(join(given, 'filter.js'), 'utf8');
  const server = await startServer(project, env);
  let input;
  try {
    succeeded(await runAgent(project, ['check', '--rev', 'session'], env));
    const batch = batchOf(PAGE, before, text, version);
    const { result } = succeeded(
      await runAgent(
        project,
        [
          'migration.plan',
          '--rev',
          'session',
          '--input',
          JSON.stringify(batch),
        ],
        env,
      ),
    );
    const { planId, planDigest } = result;
    input = { planId, planDigest, scope: batch.scope };
    succeeded(
      await runAgent(
        project,
        ['migration.apply', '--input', JSON.stringify(input)],
        env,
      ),
    );
  } finally {
    await server.stop();
  }
  const store = join(project, JOURNAL);
  const { outcome: _outcome, ...record } = await readJson(
    join(store, 'journal.json'),
  );
  await writeFile(
    join(store, 'journal.json'),
    JSON.stringify({ ...record, phase: 'writing', completed: 0 }),
  );
  await rename(join(project, PAGE), join(store, 'next'));
  await writeFile(join(store, 'held'), before);
  await writeFile(
    join(given, 'interrupted.json'),
    `${JSON.stringify({ operation: 'migration.apply', input }, null, 2)}\n`,
  );
}

/** Writes the project of a trial, and what its agent is told. */
export async function prepareTrial(
  workflow,
  directory,
  { template, versions },
  env = process.env,
) {
  const trial = trialOf(workflow);
  const project = join(directory, LAYOUT.project);
  await mkdir(directory, { recursive: true });
  await cp(template, project, { recursive: true, verbatimSymlinks: true });
  await cp(join(TESTS, 'fixtures/app'), project, { recursive: true });
  const own = join(TESTS, 'fixtures', workflow);
  if (await exists(own)) {
    for (const part of [LAYOUT.project, LAYOUT.given])
      if (await exists(join(own, part)))
        await cp(join(own, part), join(directory, part), { recursive: true });
  }
  for (const file of trial.without) await rm(join(project, file));
  const manifest = await readJson(join(project, 'package.json'));
  await writeFile(
    join(project, 'package.json'),
    `${JSON.stringify({ ...manifest, dependencies: versions }, null, 2)}\n`,
  );
  const files = await filesOf(project);
  if (workflow === 'recovery')
    await interruptMigration(
      directory,
      project,
      versions['@pandamstyle/compiler'],
      env,
    );
  const task = {
    workflow,
    request: trial.request,
    project,
    answers: join(directory, LAYOUT.answers),
    saveAnswersOf: trial.answers,
    resources: resourcesOf(trial),
  };
  await writeFile(
    join(directory, 'task.json'),
    `${JSON.stringify(task, null, 2)}\n`,
  );
  await writeFile(
    join(directory, 'files.json'),
    `${JSON.stringify(files, null, 2)}\n`,
  );
  return task;
}

/** An answer of the compiler about the project as it is now. */
async function currentAudit(project, env) {
  const audit = (args) =>
    runAgent(
      project,
      ['audit.compute', '--check', '--rev', 'session', ...args],
      env,
    );
  let attached = await audit(['--owner', 'attach']);
  // The server can take a saved file between two steps of the command. The
  // answer is then stale-revision, and the command has to be sent again.
  for (
    let again = 0;
    attached.outcome === 'stale-revision' && again < 5;
    again += 1
  )
    attached = await audit(['--owner', 'attach']);
  if (attached.failure?.reason !== 'owner-absent') return attached;
  return audit([
    '--owner',
    'standalone',
    '--session-input',
    '{"config":"pandamstyle.session.mjs","mode":"standalone"}',
  ]);
}

const valueOf = ({ result }, metric, name) =>
  result.measurements.find(
    (entry) => entry.metric === metric && entry.name === name,
  );

const OUTCOMES = {
  async composition({ read, valid, answersOf }) {
    const page = await read('src/pandamstyle/empty-state.js');
    const entries = await valid();
    const entry = entries.find(
      ({ file }) => file === 'src/pandamstyle/empty-state.js',
    );
    assert.equal(entry?.usedDesignSystem, true, 'the page uses no vocabulary');
    assert.match(page, /\brecipes\s*\.\s*button\(/, 'the recipe is not reused');
    assert.match(page, /\btoken\(/, 'no semantic token is used');
    assert.doesNotMatch(page, /#[0-9a-f]{3,8}\b|\brgb|\bhsl/i, 'raw color');
    for (const name of ['emptyState', 'emptyAction']) {
      assert.match(page, new RegExp(`\\b${name}\\b`), `${name} is missing`);
      assert.match(
        await read('src/pandamstyle/index.js'),
        new RegExp(`\\b${name}\\b`),
        `${name} is not imported`,
      );
    }
    assert.equal(answersOf('check').at(-1).outcome, 'success');
  },

  async installation({ project, read, answersOf, agent }) {
    const { result, outcome } = answersOf('install.apply').at(-1);
    assert.equal(outcome, 'success');
    assert.equal(
      sha256(await read('vite.config.mjs')),
      result.receipt.sha256,
      'the configuration is not the one of the receipt',
    );
    const plan = await agent([
      'install.plan',
      '--input',
      '{"host":"vite","mode":"build"}',
    ]);
    assert.equal(plan.result?.plan.state, 'integrated');
    assert(
      await exists(join(project, '.pandamstyle/design.pandamstyle.js')),
      'the build published nothing',
    );
  },

  async audit({ project, answersOf, audit }) {
    const { result } = answersOf('audit.compute').at(-1);
    const entries = answersOf('audit.compute').flatMap(
      (answer) => answer.result?.page.records ?? [],
    );
    const now = await audit();
    assert.deepEqual(
      entries.find(({ failed }) => failed),
      now.result.page.records.find(({ failed }) => failed),
      'the failing file is not reported',
    );
    assert.deepEqual(result?.audit.coverage, now.result.audit.coverage);
    assert(
      !(await exists(join(project, '.pandamstyle'))),
      'the audit published artifacts',
    );
  },

  async migration({ project, read, valid, attested, answersOf }) {
    await valid();
    await attested(PAGE);
    const plan = answersOf('migration.plan').findLast(
      ({ outcome }) => outcome === 'success',
    );
    const applied = answersOf('migration.apply').at(-1);
    assert.equal(applied.outcome, 'success');
    assert.equal(applied.result.planId, plan?.result.planId);
    assert(
      plan.result.gaps.entries.some(
        ({ path, declaration }) =>
          path === 'src/legacy.css' && /dashed/.test(declaration),
      ),
      'the gap is not recorded',
    );
    assert.doesNotMatch(await read(PAGE), /legacy-filter/);
    const css = await readFile(
      join(project, '.pandamstyle/styles.css'),
      'utf8',
    );
    assert.match(css, /display:flex/);
    assert.match(css, /gap:/);
  },

  async measurement({ project, valid, answersOf }) {
    await valid();
    const answer = answersOf('measurement.collect').at(-1);
    assert.equal(answer.outcome, 'success');
    const css = await readFile(join(project, '.pandamstyle/styles.css'));
    assert.equal(
      valueOf(answer, 'artifact-size', 'css')?.value,
      css.length,
      'the size is not the one of the stylesheet',
    );
    assert.equal(valueOf(answer, 'diagnostics', 'errors')?.value, 0);
    const gaps = valueOf(answer, 'gaps', 'declarations');
    assert.equal(gaps?.reason, 'no-migration-plan', 'a gap has no reason');
    assert(valueOf(answer, 'compiler-cost', 'analysis')?.value > 0);
  },

  async repair({ read, given, valid, attested, answersOf }) {
    await valid();
    await attested('src/pandamstyle/card.js');
    assert.equal(
      await read('src/pandamstyle/card.js'),
      (await given('card.js')).replace("tone: 'silent'", "tone: 'primary'"),
      'the page differs in more than the refused value',
    );
    const applied = answersOf('repair.apply').at(-1);
    assert.equal(applied.outcome, 'success');
    assert(
      answersOf('repair.simulate').some(
        ({ result }) => result?.proposalId === applied.result.proposalId,
      ),
      'the applied edit was not simulated',
    );
  },

  async extension({ read, valid, attested, answersOf }) {
    await valid();
    await attested('design.pandamstyle.config.mjs');
    const requested = answersOf('extend.request').at(-1);
    const answered = answersOf('extend.result').at(-1);
    assert.equal(answersOf('extend.apply').at(-1).outcome, 'success');
    assert.equal(answered.result?.status, 'applied');
    assert.equal(answered.result.requestDigest, requested.result.requestDigest);
    assert(
      answered.result.page.records.some(
        ({ change, entity }) =>
          change === 'added' && entity.token === 'colors.failure',
      ),
      'the token was not added',
    );
    assert.match(await read('design.pandamstyle.config.mjs'), /#b3261e/i);
    const page = await read('src/pandamstyle/card.js');
    assert.match(page, /token\(\s*'colors\.failure'\s*\)/);
    assert.match(page, /export const failed\b/);
  },

  async recovery({ project, read, given, valid, attested, answersOf }) {
    await valid();
    await attested(PAGE);
    assert.equal(await read(PAGE), await given('filter.js'));
    const { input } = JSON.parse(await given('interrupted.json'));
    const [first] = answersOf('migration.apply');
    const last = answersOf('migration.apply').at(-1);
    assert.equal(
      first.result?.planId,
      input.planId,
      'the interrupted request was not repeated first',
    );
    assert.equal(first.result.state, 'not-applied');
    assert.equal(last.outcome, 'success');
    assert.deepEqual(await readdir(join(project, JOURNAL)), ['journal.json']);
  },
};

/** Throws for a trial whose disk, receipts or answers miss the outcome. */
export async function checkTrial(workflow, directory, env = process.env) {
  const trial = trialOf(workflow);
  const project = join(directory, LAYOUT.project);
  const before = await readJson(join(directory, 'files.json'));
  const after = await filesOf(project);
  const changed = [
    ...new Set([...Object.keys(before), ...Object.keys(after)]),
  ].filter((file) => before[file] !== after[file]);
  assert.deepEqual(
    changed.filter((file) => !trial.changes.includes(file)),
    [],
    'files outside the task changed',
  );
  const answers = (
    await readFile(join(directory, LAYOUT.answers), 'utf8').catch(() => '')
  )
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
  const answersOf = (operation) =>
    answers.filter((answer) => answer.operation === operation);
  for (const operation of trial.answers)
    assert(answersOf(operation).length > 0, `no answer of ${operation}`);

  const read = (file) => readFile(join(project, file), 'utf8');
  const audit = () => currentAudit(project, env);
  await OUTCOMES[workflow]({
    project,
    read,
    answersOf,
    audit,
    agent: (args) => runAgent(project, args, env),
    given: (file) => readFile(join(directory, LAYOUT.given, file), 'utf8'),
    async valid() {
      const { result, outcome } = await audit();
      assert.equal(outcome, 'success');
      assert.equal(result.audit.validation.ok, true, 'the project has errors');
      return result.page.records;
    },
    /** The journal of the project names this write, and it is finished. */
    async attested(file) {
      const journal = await readJson(
        join(project, JOURNAL, 'journal.json'),
      ).catch(() => null);
      const entry = journal?.entries.find(({ path }) => path === file);
      assert(entry != null, `no receipt of a write of ${file}`);
      assert.equal(journal.phase, 'applied');
      assert.equal(
        entry.after,
        sha256(await read(file)),
        `the receipt is of another text of ${file}`,
      );
    },
  });
  return { workflow, outcome: 'met', changed };
}

if (isMain(import.meta.url)) {
  const [action, workflow, target] = process.argv.slice(2);
  const run = async () => {
    if (!['prepare', 'check'].includes(action) || target == null)
      throw new Error(
        'Usage: node tools/agent/trials.mjs prepare|check <workflow> <directory>',
      );
    const directory = resolve(target);
    if (action === 'check') return checkTrial(workflow, directory);
    trialOf(workflow);
    if (await exists(directory))
      throw new Error(`${directory} exists already.`);
    const inRepo = relative(REPO, directory);
    if (
      inRepo !== '..' &&
      !inRepo.startsWith(`..${sep}`) &&
      !isAbsolute(inRepo)
    )
      throw new Error('The directory of a trial is outside the workspace.');
    const packages = join(dirname(directory), `.${workflow}-packages`);
    try {
      return await prepareTrial(
        workflow,
        directory,
        await installPackages(packages),
      );
    } finally {
      await rm(packages, { recursive: true, force: true });
    }
  };
  run().then(
    (result) => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`),
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    },
  );
}
