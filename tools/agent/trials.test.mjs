/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  access,
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import * as nodeModule from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before, describe } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { requireSuccess } from '../pms/package-qualification.js';
import {
  batchOf,
  checkTrial,
  installPackages,
  prepareTrial,
  runAgent,
  startServer,
  trialOf,
  TRIALS,
} from './trials.mjs';
import { WORKFLOWS } from './workflows.mjs';

const CARD = 'src/pandamstyle/card.js';
const FILTER = 'src/pandamstyle/filter.js';
const DEFINITION = 'design.pandamstyle.config.mjs';
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const linux = { skip: process.platform !== 'linux', timeout: 120000 };
// These four check a candidate, which needs Node's loader hooks.
const CANDIDATES = ['extension', 'migration', 'recovery', 'repair'];
const optionsOf = (workflow) =>
  CANDIDATES.includes(workflow) &&
  typeof nodeModule.registerHooks !== 'function'
    ? { ...linux, skip: 'candidates need module.registerHooks' }
    : linux;

let root;
let packages;
before(async () => {
  if (linux.skip) return;
  // The path of the bridge socket is limited to 107 bytes.
  root = await mkdtemp(join(tmpdir(), 'pms-trial-'));
  packages = await installPackages(join(root, 'packages'));
});
after(async () => {
  if (root != null) await rm(root, { recursive: true, force: true });
});

/** The hands of a scripted agent: the packed CLI, the server and the editor. */
async function open(t, workflow, name) {
  const directory = join(root, `${workflow}-${name}`);
  const runtime = join(root, `${workflow}-${name}-run`);
  await mkdir(runtime, { mode: 0o700 });
  const env = { ...process.env, XDG_RUNTIME_DIR: runtime };
  const task = await prepareTrial(workflow, directory, packages, env);
  const { project, answers } = task;
  let server;
  const stop = async () => {
    await server?.stop();
    server = null;
  };
  t.after(stop);
  const run = async (operation, input, ...options) => {
    const args = [operation, ...options];
    if (input != null) args.push('--input', JSON.stringify(input));
    const envelope = await runAgent(project, args, env);
    await appendFile(answers, `${JSON.stringify(envelope)}\n`);
    return envelope;
  };
  return {
    ...task,
    directory,
    env,
    run,
    stop,
    /** An operation on the current revision that has to succeed. */
    async ask(operation, input) {
      const envelope = await run(operation, input, '--rev', 'session');
      assert.equal(envelope.outcome, 'success', JSON.stringify(envelope));
      return envelope;
    },
    async serve() {
      server = await startServer(project, env);
    },
    read: (file) => readFile(join(project, file), 'utf8'),
    given: (file) => readFile(join(directory, 'incoming', file), 'utf8'),
    write: (file, text) => writeFile(join(project, file), text),
    /** Waits until the server has a verdict for a saved file. */
    async settled(ok, previous) {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const envelope = await run('check', null, '--rev', 'session');
        // An answer without a revision came while the server took the save.
        const revisionId = envelope.identities.revision?.revisionId;
        if (revisionId > previous && (envelope.outcome === 'success') === ok)
          return envelope;
        await delay(50);
      }
      return assert.fail('the server took no new revision');
    },
    build: () => requireSuccess('npm', ['run', 'build'], { cwd: project, env }),
    check: () => checkTrial(workflow, directory, env),
  };
}

const EMPTY_STATE = `import {
  create,
  props,
  recipes,
  token,
} from '../../.pandamstyle/design.pandamstyle.js';

const styles = create({
  panel: {
    display: 'grid',
    gap: token('spacing.md'),
    color: token('colors.text.primary'),
  },
});
const action = recipes.button({ tone: 'primary' });

export const emptyState = props(styles.panel);
export const emptyAction = props(action);
`;

async function compose(agent, page) {
  await agent.serve();
  const { identities } = await agent.ask('check');
  await agent.ask('context', {
    task: { objective: { intent: 'compose', text: 'empty state action' } },
    budget: { bytes: 16384 },
  });
  await agent.write('src/pandamstyle/empty-state.js', page);
  const saved = await agent.settled(true, identities.revision.revisionId);
  const index = await agent.read('src/pandamstyle/index.js');
  await agent.write(
    'src/pandamstyle/index.js',
    index.replace(
      "import { filter } from './filter.js';\n",
      "import { emptyAction, emptyState } from './empty-state.js';\nimport { filter } from './filter.js';\n",
    ) + 'console.assert(emptyState != null && emptyAction != null);\n',
  );
  await agent.settled(true, saved.identities.revision.revisionId);
}

const BATCH = `import { create, props, token } from '../../.pandamstyle/design.pandamstyle.js';

const styles = create({
  filter: { display: 'flex', gap: token('spacing.sm') },
});

export const filter = props(styles.filter);
`;
const GAP = {
  path: 'src/legacy.css',
  declaration: 'border-style: dashed',
  reason: 'The vocabulary has no dashed border.',
};

async function migrate(agent, text, gaps) {
  const version = packages.versions['@pandamstyle/compiler'];
  await agent.ask('check');
  const batch = batchOf(FILTER, await agent.read(FILTER), text, version, gaps);
  const { result } = await agent.ask('migration.plan', batch);
  return agent.run('migration.apply', {
    planId: result.planId,
    planDigest: result.planDigest,
    scope: batch.scope,
  });
}

const EXTENSION = {
  intent: 'Mark a failed transfer.',
  missingConcept: 'A color for a failure.',
  affectedUsages: [CARD],
  alternatives: ['colors.text.primary does not mean a failure.'],
  gapType: 'missing-vocabulary',
  proposal: {
    target: { token: 'colors.failure' },
    summary: 'Add a public color for a failure.',
  },
  expectedVerification: ['Compile the page.'],
};

const withFailed = (page, color) =>
  page.replace('  card: {', `  failed: { color: ${color} },\n  card: {`) +
  'export const failed = props(styles.failed);\n';

/** For each workflow, a solution that follows its guide, and a wrong one. */
const SOLUTIONS = {
  composition: {
    async right(agent) {
      await compose(agent, EMPTY_STATE);
    },
    // It compiles, and rebuilds the recipe by hand.
    async wrong(agent) {
      await compose(
        agent,
        EMPTY_STATE.replace(
          "const action = recipes.button({ tone: 'primary' });\n",
          '',
        )
          .replace('props(action)', 'props(styles.panel)')
          .replace('  recipes,\n', ''),
      );
    },
    refusal: /the recipe is not reused/,
  },
  installation: {
    async right(agent) {
      const planned = await agent.run('install.plan', {
        host: 'vite',
        mode: 'build',
      });
      const { planId, planDigest, plannedWrites, stagingFile } =
        planned.result.plan;
      await agent.run(
        'install.apply',
        { planId, planDigest, scope: [...plannedWrites, stagingFile] },
        '--grant',
        'mutate-sources',
      );
      agent.build();
    },
    async wrong(agent) {
      await SOLUTIONS.installation.right(agent);
      await agent.write(
        'vite.config.mjs',
        (await agent.read('vite.config.mjs')).replace(
          './src/pandamstyle',
          './src',
        ),
      );
      agent.build();
    },
    refusal: /not the one of the receipt/,
  },
  audit: {
    async right(agent) {
      await agent.run(
        'audit.compute',
        null,
        ...['--owner', 'standalone', '--check', '--rev', 'session'],
        '--session-input',
        '{"config":"pandamstyle.session.mjs","mode":"standalone"}',
      );
    },
    async wrong(agent) {
      await SOLUTIONS.audit.right(agent);
      await agent.write('AUDIT.md', 'One file has an error.\n');
    },
    refusal: /files outside the task changed/,
  },
  migration: {
    async right(agent) {
      await agent.serve();
      await migrate(agent, BATCH, [GAP]);
    },
    async wrong(agent) {
      await agent.serve();
      await migrate(agent, BATCH, []);
    },
    refusal: /the gap is not recorded/,
  },
  measurement: {
    async right(agent) {
      await agent.serve();
      await agent.ask('check');
      await agent.ask('measurement.collect', {
        metrics: ['compiler-cost', 'artifact-size', 'diagnostics', 'gaps'],
      });
    },
    async wrong(agent) {
      await SOLUTIONS.measurement.right(agent);
      const lines = (await readFile(agent.answers, 'utf8')).trim().split('\n');
      const answer = JSON.parse(lines.pop());
      answer.result.measurements.find(({ name }) => name === 'css').value += 1;
      await writeFile(agent.answers, `${JSON.stringify(answer)}\n`);
    },
    refusal: /not the one of the stylesheet/,
  },
  repair: {
    async right(agent, choice = 'primary') {
      await agent.serve();
      const { identities } = await agent.ask('check');
      await cp(
        join(agent.directory, 'incoming/card.js'),
        join(agent.project, CARD),
      );
      const checked = await agent.settled(
        false,
        identities.revision.revisionId,
      );
      assert.equal(checked.result.document.diagnostics.length, 1);
      const proposed = await agent.ask('repair.propose', { diagnostics: [0] });
      const { alternativeId, changeHash } =
        proposed.result.page.records[0].alternatives.entries.find(
          (entry) => entry.choice.value === choice,
        );
      const simulated = await agent.ask('repair.simulate', {
        selection: { diagnostic: 0, alternativeId },
        changeHash,
      });
      await agent.ask('repair.apply', {
        proposalId: simulated.result.proposalId,
      });
    },
    // The compiler accepts this value too. It is not the one of the request.
    wrong: (agent) => SOLUTIONS.repair.right(agent, 'quiet'),
    refusal: /more than the refused value/,
  },
  extension: {
    async right(agent) {
      await agent.serve();
      const { identities } = await agent.ask('check');
      const rev = identities.revision;
      const requested = await agent.ask('extend.request', {
        request: EXTENSION,
      });
      const { requestDigest } = requested.result;
      const linked = { rev, request: EXTENSION, requestDigest };
      const proposed = await agent.run('extend.propose', {
        ...linked,
        unresolvedReason: null,
      });
      const text = await agent.read(DEFINITION);
      const start = text.indexOf('      text: { primary');
      const checked = await agent.run('extend.check', {
        ...linked,
        proposalDigest: proposed.result.decision.proposalDigest,
        edit: {
          path: DEFINITION,
          expectedSha256: sha256(text),
          edits: [
            {
              start,
              end: start,
              text: "      failure: { value: '#b3261e', visibility: 'public' },\n",
            },
          ],
        },
      });
      await agent.run('extend.apply', {
        rev,
        checkId: checked.result.checkId,
      });
      await agent.run('extend.result', { requestDigest });
      const { revision } = (await agent.ask('check')).identities;
      await agent.write(
        CARD,
        withFailed(await agent.read(CARD), "token('colors.failure')"),
      );
      await agent.settled(true, revision.revisionId);
    },
    // Nobody asked: the token is written by hand.
    async wrong(agent) {
      const text = await agent.read(DEFINITION);
      await SOLUTIONS.extension.right(agent);
      await agent.stop();
      await agent.write(
        DEFINITION,
        text.replace(
          '      text: { primary',
          "      failure: { value: '#b3261e' },\n      text: { primary",
        ),
      );
    },
    refusal: /the receipt is of another text/,
  },
  recovery: {
    async right(agent) {
      await agent.serve();
      await agent.run('session.status');
      const { input } = JSON.parse(await agent.given('interrupted.json'));
      const repeated = await agent.run('migration.apply', input);
      assert.equal(repeated.result.state, 'not-applied');
      assert.match(await agent.read(FILTER), /legacy-filter/);
      await migrate(agent, await agent.given('filter.js'), []);
    },
    // The file is right, and what the first request did stays unknown.
    async wrong(agent) {
      await agent.serve();
      await migrate(agent, await agent.given('filter.js'), []);
    },
    refusal: /was not repeated first/,
  },
};

test('each workflow has one trial, with its guide and the packed entry point', async () => {
  const names = WORKFLOWS.map(({ name }) => name).sort();
  assert.deepEqual(TRIALS.map(({ workflow }) => workflow).sort(), names);
  assert.deepEqual(Object.keys(SOLUTIONS).sort(), names);
  for (const { workflow, request, outcome, answers } of TRIALS) {
    assert(request.length > 0 && outcome.length > 0, workflow);
    const { sequence } = WORKFLOWS.find(({ name }) => name === workflow);
    for (const operation of answers)
      assert(
        sequence.some((step) => step.operation === operation),
        `${workflow}: ${operation}`,
      );
  }
  assert.throws(() => trialOf('absent'), /There is no trial absent/);
});

const trial = ([workflow, { right, wrong, refusal }]) =>
  test(`trial ${workflow}`, optionsOf(workflow), async (t) => {
    const untouched = await open(t, workflow, 'none');
    for (const file of untouched.resources)
      await access(join(untouched.project, file));
    await assert.rejects(untouched.check(), /no answer of/);

    const solved = await open(t, workflow, 'right');
    await right(solved);
    assert.equal((await solved.check()).outcome, 'met');
    await solved.stop();
    assert.equal((await solved.check()).outcome, 'met', 'without a server');

    const failed = await open(t, workflow, 'wrong');
    await wrong(failed);
    await assert.rejects(failed.check(), refusal);
  });

// Each trial has its own project, server and runtime directory.
describe('trials', { concurrency: 3 }, () => {
  Object.entries(SOLUTIONS).forEach(trial);
});
