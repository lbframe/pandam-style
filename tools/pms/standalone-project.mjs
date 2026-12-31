/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The standalone command without a session module, against a real development
// server of the same project: both have one definition, the same roots and the
// same output directory. The Vite and Rsbuild suites run it.

import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const AGENT = path.join(REPO, 'packages/agent/bin/pandamstyle-agent.js');

const SOURCE = `import { create, props, token } from '../../out/system/design.pandamstyle.js';
const styles = create({ box: { color: token('colors.ink') } });
document.body.className = props(styles.box).className;
`;
// A function, which each host accepts.
const DEFINITION = `export default () => ({
  systemId: 'standalone-project@1',
  tokens: { colors: { ink: { value: '#123456', visibility: 'public' } } },
});
`;

// The suites end a test after 60 s.
const REPORT_MS = 55000;
const SERVER_MS = 25000;

/**
 * Every file of the project with its bytes. `node_modules` is a link to the
 * repository's, where the hosts of other suites write at the same time.
 */
function tree(dir) {
  const files = fs
    .readdirSync(dir)
    .filter((name) => name !== 'node_modules')
    .flatMap((name) => {
      const entry = path.join(dir, name);
      if (!fs.statSync(entry).isDirectory()) return [entry];
      return fs
        .readdirSync(entry, { recursive: true, withFileTypes: true })
        .filter((item) => item.isFile())
        .map((item) => path.join(item.parentPath, item.name));
    })
    .sort();
  return files.map((file) => [
    path.relative(dir, file),
    createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
  ]);
}

/**
 * A project whose host root is `web`, with its definition above that root and
 * two source roots. `files` adds the host configuration.
 */
export function makeProject(t, files) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-standalone-')),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = path.join(dir, 'project');
  const write = (name, text) => {
    const file = path.join(project, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  write('package.json', '{"private":true,"type":"module"}\n');
  write('design/system.mjs', DEFINITION);
  write('web/one/index.js', SOURCE);
  write('web/two/other.js', SOURCE);
  write('web/not-a-root/unused.js', SOURCE);
  for (const [name, text] of Object.entries(files)) write(name, text);
  fs.symlinkSync(
    path.join(REPO, 'node_modules'),
    path.join(project, 'node_modules'),
    'dir',
  );
  const runtime = path.join(dir, 'runtime');
  fs.mkdirSync(runtime, { mode: 0o700 });
  const env = { ...process.env, XDG_RUNTIME_DIR: runtime };
  // The test runner sets it for this process only.
  delete env.NODE_ENV;
  // The runner says nothing of a test that its time limit ends. So this says
  // what the test waits for, before that limit.
  const waits = new Set();
  const during = async (what, action) => {
    const wait = { what, since: Date.now() };
    waits.add(wait);
    try {
      return await action();
    } finally {
      waits.delete(wait);
    }
  };
  const timer = setTimeout(() => {
    for (const { what, since } of waits)
      t.diagnostic(`waits for ${what()} since ${Date.now() - since} ms`);
  }, REPORT_MS);
  t.after(() => clearTimeout(timer));
  /** One command from `cwd`, with no environment of a host. */
  const agent = (args, cwd = project) =>
    during(
      () => `pandamstyle-agent ${args.join(' ')}`,
      () =>
        new Promise((resolve) => {
          execFile(
            process.execPath,
            [AGENT, ...args],
            { cwd, env },
            (error, stdout) =>
              resolve({ status: error?.code ?? 0, ...JSON.parse(stdout) }),
          );
        }),
    );
  return { dir, project, env, write, agent, during, tree: () => tree(project) };
}

const failure = ({ status, outcome, failure: refused }) => [
  status,
  outcome,
  refused?.reason,
];
/**
 * Runs `query` as an agent that knows nothing else: from the directory of the
 * configuration, first as given and then as each refusal says. Returns the
 * refusals and the last answer.
 */
async function followAnswers(fixture, first) {
  const input = '{"text":"ink"}';
  const reasons = [];
  let args = first;
  for (let step = 0; step < 4; step += 1) {
    const answer = await fixture.agent(['query', ...args, '--input', input]);
    if (answer.outcome === 'success') return { reasons, args, answer };
    reasons.push(answer.failure.reason);
    const [{ message }] = answer.diagnostics;
    // A path in an answer starts at the project.
    assert.equal(JSON.stringify(answer).includes(fixture.dir), false, message);
    const command =
      /: node_modules\/\.bin\/pandamstyle-agent <operation> (.*) --input '<input>'\.$/.exec(
        message,
      );
    assert.notEqual(command, null, message);
    args = command[1].split(' ');
  }
  assert.fail(`no answer after ${reasons.join(', ')}`);
}

/** Whether a process holds the lease of this output directory. Linux only. */
function isLeased(outDir) {
  const key = createHash('sha256').update(outDir).digest('hex');
  return fs
    .readFileSync('/proc/net/unix', 'utf8')
    .split('\n')
    .some((line) => line.endsWith(`@pandamstyle-output-${key}`));
}

/** What an answer says of the project, without the identity of its session. */
const facts = ({ identities }) => ({
  projectId: identities.projectId,
  systemId: identities.designSystem.systemId,
});
// From the root of the host. The last one is in no source root.
const FILES = ['one/index.js', 'two/other.js', 'not-a-root/unused.js'];

/**
 * `fixture` comes from `makeProject`, and `server` holds the arguments of the
 * host's own command. `withdraw` turns the agent access of the host off.
 */
export async function verifyStandaloneProject(
  t,
  { fixture, server, withdraw },
) {
  const { project, agent } = fixture;
  const web = path.join(project, 'web');
  const standalone = ['check', '--owner', 'standalone'];
  const before = fixture.tree();

  const alone = await agent(standalone);
  assert.deepEqual(failure(alone), [0, 'success', undefined]);
  assert.equal(alone.result.document.ok, true);
  const mine = facts(alone);
  assert.deepEqual(mine, { projectId: web, systemId: 'standalone-project@1' });
  const covered = alone.result.document.affected.entries.map(({ file }) =>
    path.relative('web', file),
  );
  assert.deepEqual([...new Set(covered)].sort(), FILES.slice(0, 2));
  const guided = await followAnswers(fixture, ['--rev', 'session']);
  assert.deepEqual(guided.reasons, ['owner-absent']);
  assert.deepEqual(facts(guided.answer), mine);
  // The host reads its configuration in the project, from any directory.
  const elsewhere = await agent(
    [...standalone, '--project', project],
    fixture.dir,
  );
  assert.deepEqual(facts(elsewhere), mine);
  // Neither a file of the host nor one of the compiler is left.
  assert.deepEqual(fixture.tree(), before);

  async function serve() {
    const child = spawn(process.execPath, server, {
      cwd: project,
      env: fixture.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    child.stdout.on('data', (data) => (log += data));
    child.stderr.on('data', (data) => (log += data));
    const closed = once(child, 'close');
    const stop = async () => {
      child.kill('SIGKILL');
      await closed;
    };
    t.after(stop);
    return {
      stop,
      until: (what, observe) =>
        fixture.during(
          () => `${what} of the server: ${log}`,
          async () => {
            for (const end = Date.now() + SERVER_MS; Date.now() < end; ) {
              const observed = await observe();
              if (observed) return observed;
              assert.equal(child.exitCode, null, `${what}: ${log}`);
              await delay(100);
            }
            return assert.fail(`${what} was not observed: ${log}`);
          },
        ),
    };
  }

  let host = await serve();
  const attached = await host.until('the agent bridge', async () => {
    const answer = await agent(['check', '--rev', 'session'], web);
    return answer.outcome === 'success' && answer;
  });
  // The same project identity, definition and covered files.
  assert.deepEqual(facts(attached), mine);
  const task = { files: FILES.map((file) => ({ kind: 'file', file })) };
  const context = await agent(
    [
      ...['context', '--rev', 'session', '--input'],
      JSON.stringify({ task, budget: { bytes: 16384 } }),
    ],
    web,
  );
  assert.equal(context.outcome, 'success', JSON.stringify(context.failure));
  const { resolved, unresolved } = context.result.summary.inputs.files;
  assert.deepEqual([resolved, unresolved], [2, [2]]);
  // The same from the directory of the configuration, which is above the root of
  // the host: each refusal leads on, and the running server answers.
  for (const [first, reasons] of [
    [
      ['--rev', 'session'],
      ['owner-absent', 'owner-present'],
    ],
    [['--owner', 'standalone'], ['owner-present']],
  ]) {
    const reached = await followAnswers(fixture, first);
    assert.deepEqual(reached.reasons, reasons);
    assert.deepEqual(reached.args, ['--project=web', '--rev', 'session']);
    assert.equal(
      reached.answer.identities.sessionId,
      attached.identities.sessionId,
    );
  }
  // A running owner is attached to, and never doubled.
  assert.deepEqual(failure(await agent([...standalone, '--project', web])), [
    23,
    'denied-access',
    'owner-present',
  ]);
  await host.stop();

  // Without a bridge only the lease tells: it is on the same output directory.
  withdraw();
  host = await serve();
  // The command takes the lease too: asked before the server has it, it can be
  // the reason why the server never gets it.
  await host.until('the lease', () =>
    isLeased(path.join(project, 'out/system')),
  );
  assert.deepEqual(failure(await agent(standalone)), [
    23,
    'denied-access',
    'output-owned',
  ]);
  await host.stop();
}

/** `files` replaces the configuration; the command refuses with `reason`. */
export async function verifyRefusal(fixture, files, status, reason) {
  for (const [name, text] of Object.entries(files)) fixture.write(name, text);
  const answer = await fixture.agent(['check', '--owner', 'standalone']);
  assert.deepEqual(
    [answer.status, answer.operation, answer.failure.reason],
    [status, 'session.open', reason],
  );
  assert.match(
    answer.diagnostics[0].message,
    /pass --session-input '\{"config":"<module>","mode":"standalone"\}'/,
  );
}
