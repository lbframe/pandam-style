/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The two products of a qualification: the candidate's archives and commit,
// what its closures may change, and what the runner does for a shared machine.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { tmpDir } from './helpers.mjs';
import { POLICY } from '../../baseline/gates.v2.mjs';
import {
  ALPHA1_MANIFEST,
  armDifferences,
  bindControl,
  installedFixtures,
  providerArms,
  requireDocumentedCommands,
} from '../../qualification/arms.mjs';
import {
  bindCandidate,
  packCandidate,
} from '../../qualification/candidate.mjs';
import {
  closureDifferences,
  projectManifest,
  sharedLockDigest,
  splitLock,
} from '../../qualification/closure.mjs';
import { loadCorpus } from '../../src/corpus.mjs';
import { validate } from '../../src/json-schema.mjs';
import { classify } from '../src/classify.mjs';
import { buildProjection, diffProjections } from '../src/comparability.mjs';
import { harnessIdentity } from '../src/identity.mjs';
import {
  agentRunArgs,
  auditRunArgs,
  graderRunArgs,
  proxyRunArgs,
} from '../src/docker.mjs';
import { projectionFor } from '../src/matrix.mjs';
import { closureIdentity } from '../src/trusted-tree.mjs';
import {
  CORPUS_ROOT,
  RUNNER_ROOT,
  fileSha256,
  readJson,
  writeJson,
} from '../src/util.mjs';

const BASELINE = path.join(RUNNER_ROOT, '../baseline');
const NODE = { version: '22.22.0', file: 'node/x', sha256: 'e'.repeat(64) };

function sh(command, args, cwd) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

/** A repository with two published packages, packed as the command does. */
function packedCandidate() {
  const root = tmpDir('candidate');
  const repo = path.join(root, 'repo');
  const archives = path.join(root, 'archives');
  fs.mkdirSync(path.join(archives, 'files'), { recursive: true });
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  for (const n of ['core', 'compiler'])
    write(
      `packages/${n}/package.json`,
      JSON.stringify({ name: `@pandamstyle/${n}`, version: '9.9.9' }),
    );
  write('packages/private/package.json', '{"name":"x","private":true}');
  write('docs/agent-use.md', '# use\n');
  write('docs/internal.md', '# not for agents\n');
  const git = (...args) =>
    sh(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      repo,
    );
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'one');
  const packages = {};
  for (const n of ['core', 'compiler']) {
    const file = `files/pandamstyle-${n}-9.9.9.tgz`;
    const abs = path.join(archives, file);
    sh('tar', [
      '-czf',
      abs,
      '-C',
      path.join(repo, 'packages'),
      `--transform=s,^${n},package,`,
      n,
    ]);
    packages[`@pandamstyle/${n}`] = {
      archive: file,
      archiveSha256: fileSha256(abs),
      npmIntegrity: `sha512-${crypto.createHash('sha512').update(fs.readFileSync(abs)).digest('base64')}`,
      manifest: { version: '9.9.9' },
    };
  }
  writeJson(path.join(archives, 'report.json'), {
    documentKind: 'pandamstyle-candidate-archive-qualification-v1',
    status: 'passed',
    workspaceDirty: false,
    testedCommit: git('rev-parse', 'HEAD'),
    testedTree: git('rev-parse', 'HEAD^{tree}'),
    toolchain: { node: 'v22.22.0' },
    packages,
  });
  return { root, repo, archives, git };
}

test('a candidate is bound to its commit and to each of its archives', () => {
  const c = packedCandidate();
  const store = path.join(c.root, 'store');
  // From a directory of the checkout: the whole commit is archived.
  const input = {
    archivesDir: c.archives,
    dest: store,
    repo: path.join(c.repo, 'docs'),
    epoch: 'alpha1',
  };
  packCandidate(input);
  const { binding, agentDocsDir } = bindCandidate({
    storeDir: store,
    node: NODE,
  });
  assert.deepEqual(
    validate(
      readJson(path.join(RUNNER_ROOT, 'schema/product-build.v1.schema.json')),
      binding,
    ),
    [],
  );
  assert.equal(binding.epoch, 'alpha1');
  assert.equal(binding.source.commit, c.git('rev-parse', 'HEAD'));
  assert.deepEqual(fs.readdirSync(path.join(agentDocsDir, 'docs')), [
    'agent-use.md',
  ]);
  assert.throws(() => packCandidate(input), /exists/);

  const refused = (change, reason) => {
    const copy = path.join(tmpDir('store'), 's');
    fs.cpSync(store, copy, { recursive: true });
    const manifest = readJson(path.join(copy, 'candidate.v1.json'));
    change(manifest, copy);
    writeJson(path.join(copy, 'candidate.v1.json'), manifest);
    assert.throws(() => bindCandidate({ storeDir: copy, node: NODE }), reason);
  };
  const [core, compiler] = ['core', 'compiler'].map(
    (n) => `packages/pandamstyle-${n}-9.9.9.tgz`,
  );
  refused(
    (_, d) => fs.appendFileSync(path.join(d, core), 'x'),
    /archive packages\/pandamstyle-core-9\.9\.9\.tgz does not match its digest/,
  );
  refused(
    (_, d) => fs.appendFileSync(path.join(d, binding.source.archiveFile), 'x'),
    /archive source\/.* does not match its digest/,
  );
  refused(
    (m) => m.packages.pop(),
    /the archives are not the packages of commit/,
  );
  refused(
    (m) => {
      m.packages[0].registry = m.packages[1].registry;
    },
    new RegExp(`archive ${compiler} holds @pandamstyle/compiler@9\\.9\\.9`),
  );
  refused((m) => {
    m.source.commit = 'a'.repeat(40);
  }, /the source archive is not the one of commit aaaa/);
  refused((m) => {
    m.packages[0].registry.file = '../outside.tgz';
  }, /archive outside the candidate store/);
  assert.throws(
    () =>
      bindCandidate({
        storeDir: store,
        node: NODE,
        expectedManifestSha256: 'f'.repeat(64),
      }),
    /is not the configured ffff/,
  );
});

test('a candidate packed from a modified checkout, or not packed, is refused', () => {
  const c = packedCandidate();
  const file = path.join(c.archives, 'report.json');
  const report = readJson(file);
  const pack = () =>
    packCandidate({
      archivesDir: c.archives,
      dest: path.join(c.root, 'store'),
      repo: c.repo,
      epoch: 'alpha1',
    });
  writeJson(file, { ...report, workspaceDirty: true });
  assert.throws(pack, /packed from a modified checkout/);
  writeJson(file, { ...report, status: 'failed' });
  assert.throws(pack, /is not a passed/);
});

test('the control is bound from the archives of Alpha 1: other bytes under their names are refused', () => {
  const storeCopy = tmpDir('not-alpha1');
  const bind = () =>
    bindControl({ storeCopy, originalStore: tmpDir('original') });
  assert.throws(bind, /missing artifact packages\/registry\/pandamstyle-core/);
  for (const p of readJson(ALPHA1_MANIFEST).packages) {
    const file = path.join(storeCopy, p.registry.file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'another build');
  }
  assert.throws(
    bind,
    /sha256 mismatch for packages\/registry\/pandamstyle-core/,
  );
});

// ------------------------------------------------------------------ closures

const entry = (version, dependencies) => ({
  version,
  integrity: `sha512-${version}`,
  ...(dependencies ? { dependencies } : {}),
});
/** A project with react, and a product that shares `shared` with react. */
function lockOf(change = () => {}) {
  const lock = {
    lockfileVersion: 3,
    packages: {
      '': {
        dependencies: { react: '1', '@pandamstyle/compiler': '1' },
      },
      'node_modules/react': entry('1', { shared: '1' }),
      'node_modules/shared': entry('1'),
      'node_modules/@pandamstyle/compiler': entry('1', {
        shared: '1',
        own: '1',
      }),
      'node_modules/own': entry('1', { deep: '1' }),
      'node_modules/deep': entry('1'),
    },
  };
  change(lock.packages);
  return lock;
}
function closure(lock, manifest = { dependencies: { react: '1' } }) {
  const dir = tmpDir('closure');
  writeJson(path.join(dir, 'package.json'), manifest);
  writeJson(path.join(dir, 'package-lock.json'), lock);
  return dir;
}

test('what only the product brings may differ; nothing else may', () => {
  const split = splitLock(lockOf());
  assert.deepEqual(Object.keys(split.shared), [
    '',
    'node_modules/react',
    'node_modules/shared',
  ]);
  assert.deepEqual(split.unreached, []);
  assert.deepEqual(split.product, [
    'node_modules/@pandamstyle/compiler',
    'node_modules/deep',
    'node_modules/own',
  ]);
  // A package of the project that builds on the product does not share it.
  const builtOn = splitLock(
    lockOf((p) => {
      p['node_modules/shared'].peerDependencies = {
        '@pandamstyle/compiler': '1',
      };
    }),
  );
  assert.deepEqual(Object.keys(builtOn.shared), Object.keys(split.shared));

  const control = closure(lockOf());
  const differences = (change, manifest) =>
    closureDifferences(control, closure(lockOf(change), manifest));
  // Another build, another dependency of its own, and a nested version of a
  // shared one: the product's.
  const product = (p) => {
    p['node_modules/@pandamstyle/compiler'] = entry('2', {
      shared: '2',
      extra: '1',
    });
    p['node_modules/@pandamstyle/compiler/node_modules/shared'] = entry('2');
    p['node_modules/extra'] = entry('1');
    delete p['node_modules/own'];
    delete p['node_modules/deep'];
  };
  assert.deepEqual(differences(product), []);
  assert.equal(
    sharedLockDigest(path.join(control, 'package-lock.json')),
    sharedLockDigest(path.join(closure(lockOf(product)), 'package-lock.json')),
  );
  assert.deepEqual(
    differences((p) => (p['node_modules/shared'] = entry('2'))),
    ['node_modules/shared differs and does not come from the product'],
  );
  assert.deepEqual(
    differences((p) => (p['node_modules/stray'] = entry('1'))),
    ['node_modules/stray belongs to one arm and nothing leads to it'],
  );
  assert.deepEqual(
    differences((p) => (p[''].dependencies.react = '2')),
    ['the dependencies of the project differ outside the product'],
  );
  assert.deepEqual(differences(undefined, { dependencies: { react: '2' } }), [
    'package.json differs',
  ]);
});

test('the arms are compared closure by closure, and a missing one is named', () => {
  const same = { dir: closure(lockOf()) };
  const other = {
    dir: closure(
      lockOf((p) => (p['node_modules/react'] = entry('3', { shared: '1' }))),
    ),
  };
  const setup = (candidate) => ({
    arms: {
      control: { trusted: same, closures: { a: same, b: same } },
      candidate: { trusted: same, closures: candidate },
    },
  });
  const run = (candidate) =>
    armDifferences({ setup: setup(candidate), fixtures: ['a', 'b'] });
  assert.deepEqual(run({ a: same, b: same }), []);
  assert.deepEqual(run({ a: same, b: other }), [
    'closure b: node_modules/react differs and does not come from the product',
  ]);
  assert.deepEqual(run({ a: same }), [
    'closure b: a closure is missing in candidate',
  ]);
});

test('a candidate project has the agent package, and only that differs', () => {
  const text = (manifest) => `${JSON.stringify(manifest, null, 2)}\n`;
  const project = {
    dependencies: { '@pandamstyle/core': '1', react: '1' },
    devDependencies: { '@pandamstyle/compiler': '1', vite: '8' },
  };
  const withAgent = {
    ...project,
    devDependencies: { '@pandamstyle/agent': '1', ...project.devDependencies },
  };
  const AGENT = '@pandamstyle/agent';
  assert.equal(
    projectManifest(text(project), { [AGENT]: '1' }),
    text(withAgent),
  );
  // Each package of the project is asked for at the version of the candidate.
  const next = {
    dependencies: { '@pandamstyle/core': '2', react: '1' },
    devDependencies: { '@pandamstyle/compiler': '2', vite: '8' },
  };
  const compiled = { '@pandamstyle/core': '2', '@pandamstyle/compiler': '2' };
  assert.equal(projectManifest(text(project), compiled), text(next));
  assert.equal(
    projectManifest(text(project), { ...compiled, [AGENT]: '2' }),
    text({
      ...next,
      devDependencies: { [AGENT]: '2', ...next.devDependencies },
    }),
  );
  // The bytes stay: no PandamStyle, or a candidate that changes nothing.
  const plain = '{ "dependencies": { "react": "1" } }';
  assert.equal(projectManifest(plain, { [AGENT]: '1' }), plain);
  const compact = JSON.stringify(project);
  assert.equal(projectManifest(compact, {}), compact);

  const control = { dir: closure(lockOf(), project) };
  const store = tmpDir('store');
  const packages = [{ name: '@pandamstyle/agent', version: '1' }];
  writeJson(path.join(store, 'candidate.v1.json'), { packages });
  const run = (manifest, change) =>
    armDifferences({
      setup: {
        arms: {
          control: { trusted: control, closures: { a: control } },
          candidate: {
            store,
            trusted: control,
            closures: { a: { dir: closure(lockOf(change), manifest) } },
          },
        },
      },
      fixtures: ['a'],
    });
  // The package, and what only it leads to, is the product's.
  const added = (p) => {
    p[''].devDependencies = { '@pandamstyle/agent': '1' };
    p['node_modules/@pandamstyle/agent'] = entry('1', { only: '1' });
    p['node_modules/only'] = entry('1');
  };
  assert.deepEqual(run(withAgent, added), []);
  const differs = ['closure a: package.json differs'];
  assert.deepEqual(run(project), differs);
  for (const change of [{ '@pandamstyle/agent': '^1' }, { other: '1' }])
    assert.deepEqual(
      run(
        {
          ...withAgent,
          devDependencies: { ...withAgent.devDependencies, ...change },
        },
        added,
      ),
      differs,
    );
});

test('the digests of a control closure are those of before the agent package', () => {
  const dir = path.join(path.dirname(ALPHA1_MANIFEST), 'closure');
  // Observed with the code of 81826e74.
  assert.deepEqual(closureIdentity(dir, { lockDigest: sharedLockDigest }), {
    closureLockSha256:
      'b2b51766289a359a2fe8d9b68a8716b3283b44c9026e93a6d3b4e69088f1439d',
    nonProductLockSha256:
      'cd2ceb7bc4c717635b9f6d2e6d2890dd05dbfb14ba0e38b744e40679a2bf40ed',
  });
});

test('a document that names a command no project installs is refused', () => {
  const agentDocsDir = tmpDir('docs');
  fs.mkdirSync(path.join(agentDocsDir, 'docs/reference'), { recursive: true });
  const refusal = (text, ...bins) => {
    fs.writeFileSync(path.join(agentDocsDir, 'docs/reference/a.md'), text);
    const closures = bins.map((bin, i) => [
      `fixture-${i}`,
      {
        dir: closure(
          lockOf((p) => Object.assign(p['node_modules/own'], { bin })),
        ),
      },
    ]);
    try {
      requireDocumentedCommands({
        setup: {
          arms: { candidate: { closures: Object.fromEntries(closures) } },
        },
        candidate: { agentDocsDir },
      });
      return null;
    } catch (error) {
      return error.message.split('\n').slice(1);
    }
  };
  const agent = { 'pandamstyle-agent': 'a.js' };
  const next = { 'pandamstyle-next': 'n.js' };
  const example = '```sh\nnpx --no-install pandamstyle-agent check\n```\n';
  assert.equal(refusal(example, agent), null);
  assert.deepEqual(refusal(example, next), ['  - pandamstyle-agent']);
  assert.deepEqual(refusal(example), ['  - pandamstyle-agent']);
  const direct = '```sh\nnode_modules/.bin/pandamstyle-agent check\n```\n';
  assert.equal(refusal(direct, agent), null);
  assert.deepEqual(refusal(direct, next), ['  - pandamstyle-agent']);
  // One project is enough: a host command is in the projects of that host.
  const host = `${example}Run \`pandamstyle-next dev --turbopack\`.\n`;
  assert.equal(refusal(host, agent, next), null);
  assert.deepEqual(refusal(host, agent), ['  - pandamstyle-next']);
  // Words of the product that are not commands, and a removed command.
  assert.equal(
    refusal('`{"kind":"pandamstyle-audit/v1"}`; `pms-build` is removed.\n'),
    null,
  );
});

test('the grading trees are compared too, but for the packages of the product', () => {
  const trusted = (change, dependencies) => ({
    dir: closure(lockOf(change), { dependencies }),
  });
  const run = (candidate) =>
    armDifferences({
      setup: {
        arms: {
          control: { trusted: trusted(undefined, { react: '1' }) },
          candidate: { trusted: candidate },
        },
      },
      fixtures: [],
    });
  // It installs all the packages of its product: package.json may say so.
  const added = (p) => {
    p[''].dependencies['@pandamstyle/agent'] = '1';
    p['node_modules/@pandamstyle/agent'] = entry('1');
  };
  assert.deepEqual(
    run(trusted(added, { react: '1', '@pandamstyle/agent': '1' })),
    [],
  );
  assert.deepEqual(
    run(trusted((p) => (p['node_modules/shared'] = entry('2')), {})),
    [
      'grading tree: node_modules/shared differs and does not come from the product',
    ],
  );
  assert.deepEqual(run(undefined), [
    'grading tree: a closure is missing in candidate',
  ]);
});

test('a product that is not the configured one is refused before anything runs', async () => {
  const policy = POLICY.matrix;
  const { credentials } = readJson(
    path.join(BASELINE, '2026-10-21/matrix.json'),
  );
  const image = `sha256:${'0'.repeat(64)}`;
  const control = {
    digest: 'a'.repeat(64),
    manifestSha256: POLICY.control.manifestSha256,
    sourceCommit: POLICY.control.sourceCommit,
  };
  const candidate = {
    digest: 'b'.repeat(64),
    manifestSha256: 'c'.repeat(64),
    sourceCommit: 'd'.repeat(40),
  };
  const config = {
    schema: 'pms-agentic-qualification/v2',
    scope: 'full',
    seed: 's',
    products: { control, candidate },
    machine: {
      minAvailableMemoryBytes: 8e9,
      minFreeDiskBytes: 0,
      pollSeconds: 1,
    },
    matrix: {
      ...policy,
      schema: 'pms-agentic-matrix/v1',
      kind: 'provider-backed',
      purpose: 'qualification',
      epoch: 'alpha1',
      images: { agent: image, grader: image, proxy: image, baseDigest: null },
      container: { ...policy.container, cpuShares: 256, graderMemoryBytes: 1 },
      credentials,
      schedule: {
        order: 'interleaved',
        concurrencyPerProvider: 1,
        timeWindows: [],
        wallClockCapSeconds: null,
      },
      authorization: 'orchestrator-go',
    },
  };
  const agentDocsDir = tmpDir('docs');
  const bindingOf = (p) => ({
    agentDocsDir,
    binding: {
      digest: p.digest,
      provenance: { manifestSha256: p.manifestSha256 },
      source: { commit: p.sourceCommit },
    },
  });
  const same = { dir: closure(lockOf()) };
  const setup = {
    schema: 'pms-agentic-qualification-setup/v2',
    arms: { control: { trusted: same }, candidate: { trusted: same } },
  };
  const start = (products) =>
    providerArms({
      config,
      setup,
      stateDir: tmpDir('state'),
      bind: () => ({
        control: bindingOf(products.control),
        candidate: bindingOf(products.candidate),
      }),
    });
  // The refusal of CI comes first; this test starts nothing.
  const { CI } = process.env;
  delete process.env.CI;
  try {
    for (const [arm, field] of [
      ['control', 'digest'],
      ['candidate', 'digest'],
      ['candidate', 'manifestSha256'],
      ['candidate', 'sourceCommit'],
    ])
      await assert.rejects(
        start({
          ...config.products,
          [arm]: { ...config.products[arm], [field]: 'other' },
        }),
        new RegExp(
          `the ${arm} product is not the configured one: ${field} other`,
        ),
      );
    // The configured ones go on to the next check: the closures.
    await assert.rejects(start(config.products), /a closure is missing/);
    // Then the commands that the documents of the candidate name.
    const closures = Object.fromEntries(
      installedFixtures(config, loadCorpus(CORPUS_ROOT)).map((f) => [f, same]),
    );
    for (const arm of Object.values(setup.arms)) arm.closures = closures;
    fs.writeFileSync(
      path.join(agentDocsDir, 'agent-use.md'),
      '`npx --no-install absent-command`\n',
    );
    await assert.rejects(
      start(config.products),
      /name commands that no package of its projects provides:\n {2}- absent-command$/,
    );
  } finally {
    if (CI !== undefined) process.env.CI = CI;
  }
});

// ------------------------------------------------------------ shared machine

test('every container takes the CPU weight, and none has extra swap', () => {
  const after = (args, flag) => args[args.indexOf(flag) + 1];
  const common = { image: 'i', cpuShares: 256 };
  const limits = {
    tmpfsBytes: 1,
    cpus: 2,
    memoryBytes: 4096,
    pidsLimit: 1,
    cpuShares: 256,
  };
  const grader = {
    harnessDir: 'h',
    trustedDir: 't',
    baselineDir: 'b',
    finalDir: 'f',
    inputsDir: 'i',
    tmpfsBytes: 1,
    evaluateArgs: [],
  };
  const agent = {
    name: 'n',
    network: 'w',
    image: 'i',
    mounts: {},
    workspace: '/w',
  };
  for (const [args, memory] of [
    [proxyRunArgs({ ...common, name: 'n', network: 'w', allow: [] }), '256m'],
    [agentRunArgs({ ...agent, limits }), '4096'],
    [graderRunArgs({ ...common, ...grader, memoryBytes: 8192 }), '8192'],
  ]) {
    assert.equal(after(args, '--cpu-shares'), '256');
    assert.equal(after(args, '--memory'), memory);
    assert.equal(after(args, '--memory-swap'), memory);
    assert.ok(
      args.indexOf('--cpu-shares') < args.indexOf('i'),
      'a docker flag',
    );
  }
  assert.equal(
    after(auditRunArgs({ ...common, container: 'c' }), '--cpu-shares'),
    '256',
  );
  // Without the limits of a qualification, the arguments stay as they were.
  for (const args of [
    graderRunArgs({ image: 'i', ...grader }),
    agentRunArgs({ ...agent, limits: { ...limits, cpuShares: undefined } }),
  ])
    assert.equal(args.includes('--cpu-shares'), false);
});

test('the added limits enter the comparability projection only when they are set', () => {
  const projection = (container) =>
    projectionFor({
      task: { name: 't' },
      plan: { matrixSha256: 'x' },
      invocation: { argv: [], env: {} },
      prompt: 'p',
      modelConfig: { cli: 'claude' },
      config: { container },
      identity: { harness: harnessIdentity() },
      info: { taskDigests: {} },
      budgets: {},
    }).projection;
  const plain = projection({ cpus: 2 });
  assert.equal('cpuShares' in plain.containers, false);
  assert.deepEqual(
    diffProjections(plain, projection({ cpus: 2, cpuShares: 256 })),
    ['containers.cpuShares'],
  );
  assert.throws(() => buildProjection({}), /missing group/);
});

test('a Claude quota refusal is one whatever name the CLI gives it', () => {
  const verdict = (terminal, rateLimit) => {
    const { code, retry } = classify({
      cli: 'claude',
      terminal: { isError: true, ...terminal },
      exit: { code: 1 },
      rateLimit,
    });
    return [code, retry];
  };
  const rejected = { status: 'rejected' };
  for (const [terminal, rateLimit] of [
    [{ errorEnum: 'rate_limit' }, null],
    [{ errorEnum: 'unknown' }, rejected],
    [{ errorEnum: 'unknown', apiErrorStatus: 429 }, null],
    [{ apiErrorStatus: 429 }, null],
    [{}, rejected],
  ])
    assert.deepEqual(verdict(terminal, rateLimit), ['rate-limit', true]);
  // What the CLI does name keeps its name.
  assert.equal(
    verdict({ errorEnum: 'invalid_request' }, rejected)[0],
    'config-integrity',
  );
  assert.equal(
    verdict({ terminalReason: 'max_turns' }, rejected)[0],
    'cli-max-turns',
  );
  assert.equal(
    verdict({ errorEnum: 'unknown' }, null)[0],
    'claude-unknown-error',
  );
});
