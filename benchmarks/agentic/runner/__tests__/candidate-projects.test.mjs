/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The projects of a candidate hold the agent command, and it answers there
// (POLICY.v2.md section 6). The packages of this checkout are packed, bound,
// resolved and installed as a qualification does it. No model, no container.
// Needs the built compiler (`yarn build`) and, to prepare, the registry.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import {
  bindCandidate,
  missingCommands,
  packCandidate,
} from '../../qualification/candidate.mjs';
import { deriveClosure } from '../../qualification/closure.mjs';
import { loadCorpus } from '../../src/corpus.mjs';
import { treeDigest } from '../../src/fs-tree.mjs';
import { installFixtureClosure } from '../src/trusted-tree.mjs';
import {
  CORPUS_ROOT,
  REPO_ROOT,
  fileSha256,
  readJson,
  writeJson,
} from '../src/util.mjs';
import { tmpDir } from './helpers.mjs';

function sh(command, args, cwd) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `${command} ${args[0]}: ${r.stderr}`);
  return r.stdout.trim();
}

/** Packs the six packages of this checkout and binds them to its commit. */
function boundCandidate(root) {
  const archivesDir = path.join(root, 'archives');
  fs.mkdirSync(archivesDir);
  const packages = {};
  for (const dir of ['agent', 'compiler', 'core', 'next', 'rsbuild', 'vite']) {
    const [{ filename }] = JSON.parse(
      sh(
        'npm',
        [
          'pack',
          '--json',
          '--ignore-scripts',
          '--pack-destination',
          archivesDir,
        ],
        path.join(REPO_ROOT, 'packages', dir),
      ),
    );
    const file = path.join(archivesDir, filename);
    const { name, version } = readJson(
      path.join(REPO_ROOT, 'packages', dir, 'package.json'),
    );
    packages[name] = {
      archive: filename,
      archiveSha256: fileSha256(file),
      npmIntegrity: `sha512-${crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64')}`,
      manifest: { version },
    };
  }
  // The report of the packing command, which a changed checkout cannot have.
  writeJson(path.join(archivesDir, 'report.json'), {
    documentKind: 'pandamstyle-candidate-archive-qualification-v1',
    status: 'passed',
    workspaceDirty: false,
    testedCommit: sh('git', ['rev-parse', 'HEAD'], REPO_ROOT),
    testedTree: sh('git', ['rev-parse', 'HEAD^{tree}'], REPO_ROOT),
    toolchain: { node: process.version },
    packages,
  });
  const storeDir = path.join(root, 'store');
  packCandidate({
    archivesDir,
    dest: storeDir,
    repo: REPO_ROOT,
    epoch: 'alpha1',
  });
  const node = { version: '0', file: 'node', sha256: '0'.repeat(64) };
  return { storeDir, ...bindCandidate({ storeDir, node }) };
}

// The commands of docs/agent-use.md, "Read the vocabulary".
const DOCUMENTED = {
  check: [],
  context: [
    '--input',
    '{"task":{"objective":{"intent":"compose","text":"empty state with one action"}},"budget":{"bytes":16384}}',
  ],
  query: ['--input', '{"text":"spacing","filter":{"kinds":["token"]}}'],
  describe: [
    '--input',
    '{"entity":{"kind":"address","address":{"recipe":"button"}}}',
  ],
};
const describeOf = (recipe) => [
  '--input',
  JSON.stringify({ entity: { kind: 'address', address: { recipe } } }),
];

// Nothing answers at the registry. Where the machine allows it, the command
// has no network at all.
const NO_NETWORK =
  spawnSync('unshare', ['-rn', 'true']).status === 0 ? ['unshare', '-rn'] : [];

/** Runs a documented command in a project, as an evaluated agent can. */
function agent(workspace, operation, args) {
  const [command, ...rest] = [
    ...NO_NETWORK,
    ...['npx', '--no-install', 'pandamstyle-agent', operation],
    ...['--rev', 'session', ...args],
  ];
  const r = spawnSync(command, rest, {
    cwd: workspace,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: tmpDir('agent-home'),
      npm_config_registry: 'http://127.0.0.1:9/',
    },
  });
  assert.match(r.stdout, /^\{/, `${operation} gave no envelope: ${r.stderr}`);
  const {
    operation: answered,
    outcome,
    failure,
    result,
  } = JSON.parse(r.stdout);
  return {
    status: r.status,
    answered,
    outcome,
    reason: failure?.reason ?? null,
    result,
  };
}

const { fixtures } = loadCorpus(CORPUS_ROOT);
// One recipe of each design system.
const RECIPES = {
  'next-webpack-console': 'nav',
  'rsbuild-ledger-ts': 'alert',
  'vite-react-hybrid': 'chip',
  'vite-react-minimal': 'button',
  'vite-react-storefront': 'button',
};

test('the projects of a candidate hold the agent command, and it answers without a server', async (t) => {
  const root = tmpDir('candidate-projects');
  const { storeDir, binding, agentDocsDir } = boundCandidate(root);
  const cacheDir = path.join(root, 'npm-cache');
  const withPandamStyle = [...fixtures.values()]
    .filter((f) => f.meta.pandamstyleInstalled)
    .map((f) => f.meta.id)
    .sort();
  assert.deepEqual(withPandamStyle, Object.keys(RECIPES));
  const closures = [];
  for (const id of withPandamStyle)
    await t.test(id, () => {
      const { meta, projectDir } = fixtures.get(id);
      const controlDir = path.join(root, 'control', id);
      fs.mkdirSync(controlDir, { recursive: true });
      fs.copyFileSync(
        path.join(projectDir, 'package.json'),
        path.join(controlDir, 'package.json'),
      );
      const cache = ['--cache', cacheDir];
      sh(
        'npm',
        ['install', '--package-lock-only', '--ignore-scripts', ...cache],
        controlDir,
      );
      const before = treeDigest(controlDir);
      const dest = path.join(root, 'candidate', id);
      const { differences } = deriveClosure({
        controlDir,
        binding,
        storeDir,
        dest,
        cacheDir,
      });
      assert.deepEqual(differences, []);
      assert.equal(treeDigest(controlDir), before, 'the control is unchanged');
      closures.push({ dir: dest });

      const workspace = path.join(root, 'workspace', id);
      fs.cpSync(projectDir, workspace, { recursive: true });
      installFixtureClosure({
        closureDir: dest,
        cacheDir,
        workspace,
        binding,
        storeCopy: storeDir,
      });
      const { devDependencies } = readJson(
        path.join(workspace, 'package.json'),
      );
      assert.equal(
        devDependencies['@pandamstyle/agent'],
        devDependencies['@pandamstyle/compiler'],
      );

      // As written, the commands attach to a server, and there is none.
      for (const [operation, args] of Object.entries(DOCUMENTED)) {
        const { status, answered, reason } = agent(workspace, operation, args);
        assert.deepEqual(
          [status, answered, reason],
          [27, 'session.attach', 'owner-absent'],
        );
      }

      // docs/reference/agent-cli.md, "Owner modes": the operations answer.
      const { definition, roots, outDir } = meta.project;
      fs.writeFileSync(
        path.join(workspace, 'session.mjs'),
        `export default ${JSON.stringify({ definition, roots, outDir })};\n`,
      );
      const standalone = (operation, args = DOCUMENTED[operation]) => {
        const answer = agent(workspace, operation, [
          ...args,
          ...['--owner', 'standalone', '--session-input'],
          '{"config":"session.mjs","mode":"standalone"}',
        ]);
        assert.equal(answer.answered, operation);
        return answer;
      };
      const answers = (answer) => {
        assert.deepEqual([answer.status, answer.outcome], [0, 'success']);
        return answer.result;
      };
      const { document } = answers(standalone('check'));
      assert.equal(document.ok, true);
      assert.ok(document.affected.entries.length > 0);
      assert.ok(answers(standalone('context')).page.records.length > 0);
      const tokens = answers(standalone('query')).page.records;
      assert.ok(tokens.length > 0);
      for (const { entity } of tokens) assert.match(entity.token, /^spacing\./);
      const recipe = RECIPES[id];
      const [described] = answers(standalone('describe', describeOf(recipe)))
        .page.records;
      assert.deepEqual(described.entity, { recipe });
      // The recipe of the example exists only in some of the projects.
      if (recipe !== 'button') {
        const { status, reason } = standalone('describe');
        assert.deepEqual([status, reason], [20, 'unknown-entity']);
      }
    });
  // The documents of this commit name no command that these projects lack.
  assert.deepEqual(missingCommands({ agentDocsDir, closures }), []);
});
