/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  cleanup,
  hashTree,
  makeRuntimeDir,
  openWorkspace,
} = require('./agent-bridge-support');
const { version } = require('../../package.json');

const REPO = path.resolve(__dirname, '../../../..');
const BIN = path.join(REPO, 'packages/agent/bin/pandamstyle-agent.js');
const DEFINITION = 'design.pandamstyle.config.mjs';
const TARGET = 'vite.config.mjs';
const PLAN = { host: 'vite', mode: 'build' };

jest.setTimeout(120000);
afterEach(cleanup);

function fixture() {
  const runtimeDir = makeRuntimeDir();
  const parent = path.dirname(runtimeDir);
  const project = path.join(parent, 'application');
  const write = (file, data) =>
    fs.writeFileSync(path.join(project, file), data);
  const dependencies = { '@pandamstyle/core': version };
  const devDependencies = {
    vite: '8.3.1',
    '@pandamstyle/compiler': version,
    '@pandamstyle/vite': version,
  };
  const manifest = {
    name: 'install-fixture',
    scripts: { build: 'vite build' },
    dependencies,
    devDependencies,
  };
  fs.mkdirSync(path.join(project, 'src/pandamstyle'), { recursive: true });
  fs.mkdirSync(path.join(project, 'node_modules/@pandamstyle'), {
    recursive: true,
  });
  fs.mkdirSync(path.join(project, 'node_modules/.bin'));
  const packages = { '': { dependencies, devDependencies } };
  for (const [name, installed] of Object.entries({
    ...dependencies,
    ...devDependencies,
  })) {
    const relative = `node_modules/${name}`;
    packages[relative] = { version: installed };
    fs.symlinkSync(
      path.join(REPO, relative),
      path.join(project, relative),
      'dir',
    );
  }
  fs.symlinkSync(
    '../vite/bin/vite.js',
    path.join(project, 'node_modules/.bin/vite'),
  );
  write('package.json', JSON.stringify(manifest));
  write('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages }));
  const definition = fs.readFileSync(
    path.join(__dirname, 'fixtures/_shared/design.pms.config.mjs'),
    'utf8',
  );
  write(
    DEFINITION,
    `
import { writeFileSync } from 'node:fs';
writeFileSync(new URL('./definition-loaded', import.meta.url), 'loaded');
${definition}`,
  );
  write(
    'index.html',
    '<!doctype html><link rel="stylesheet" href="/src/legacy.css"><script type="module" src="/src/pandamstyle/index.js"></script>',
  );
  write('src/legacy.css', '.legacy { color: red }');
  write(
    'src/pandamstyle/index.js',
    `
import { create, props, token } from '../../.pandamstyle/design.pandamstyle';
const styles = create({ main: { padding: token('spacing.md') } });
document.body.className = 'legacy ' + props(styles.main).className;
`,
  );
  const env = {
    ...process.env,
    XDG_RUNTIME_DIR: parent,
    npm_config_cache: path.join(parent, 'npm-cache'),
  };
  return { project, runtimeDir, write, env, manifest };
}

function applyInput({ planId, planDigest, plannedWrites, stagingFile }) {
  return { planId, planDigest, scope: [...plannedWrites, stagingFile] };
}

const linuxTest = process.platform === 'linux' ? test : test.skip;

linuxTest(
  'CLI installs the adapter after static discovery and the declared Vite build publishes CSS',
  () => {
    const { project, env } = fixture();
    const cli = (operation, input, status, ...flags) => {
      const result = spawnSync(
        process.execPath,
        [
          BIN,
          operation,
          '--project',
          project,
          '--input',
          JSON.stringify(input),
          ...flags,
        ],
        { env, encoding: 'utf8', timeout: 20000 },
      );
      expect(result.error).toBeUndefined();
      expect(result.stderr).toBe('');
      expect(result.status).toBe(status);
      return JSON.parse(result.stdout);
    };
    const before = hashTree(project);
    const plan = cli('install.plan', PLAN, 0).result.plan;
    expect(plan).toMatchObject({
      state: 'ready',
      plannedWrites: [TARGET],
      buildScript: 'build',
    });
    expect(hashTree(project)).toEqual(before);
    const input = applyInput(plan);
    expect(cli('install.apply', input, 23).failure).toMatchObject({
      reason: 'missing-grant',
      capability: 'grant:mutate-sources',
    });
    const applied = cli('install.apply', input, 0, '--grant', 'mutate-sources');
    const bytes = fs.readFileSync(path.join(project, TARGET));
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    expect(applied.result).toEqual({
      state: 'applied',
      receipt: { written: [TARGET], sha256, planDigest: plan.planDigest },
    });
    expect(hashTree(project)).toEqual({ ...before, [TARGET]: sha256 });

    const build = spawnSync('npm', ['run', plan.buildScript], {
      cwd: project,
      env,
      encoding: 'utf8',
      timeout: 60000,
    });
    expect({
      error: build.error,
      status: build.status,
      stderr: build.stderr,
    }).toEqual({
      error: undefined,
      status: 0,
      stderr: expect.any(String),
    });
    expect(
      fs.readFileSync(path.join(project, 'definition-loaded'), 'utf8'),
    ).toBe('loaded');
    expect(
      fs.existsSync(path.join(project, '.pandamstyle/design.pandamstyle.js')),
    ).toBe(true);
    const assets = path.join(project, 'dist/assets');
    const legacyCss = fs
      .readdirSync(assets)
      .filter((file) => file.endsWith('.css'))
      .map((file) => fs.readFileSync(path.join(assets, file), 'utf8'))
      .join('\n');
    expect(legacyCss).toContain('.legacy{color:red}');
    const staticCss = fs.readFileSync(
      path.join(project, 'dist/pandamstyle/styles.css'),
      'utf8',
    );
    expect(staticCss).toBe(
      fs.readFileSync(path.join(project, '.pandamstyle/styles.css'), 'utf8'),
    );
    expect(staticCss).toMatch(/padding:\s*(?:var\(|16px)/);
  },
);

linuxTest(
  'SDK refuses out-of-scope writes and reconciles cancellation and a lost receipt',
  async () => {
    const project = fixture();
    const { workspace, dispatch } = openWorkspace(project);
    const capability = workspace.mintCapability({ grants: ['mutate-sources'] });
    const before = hashTree(project.project);
    const plan = (await dispatch('install.plan', PLAN)).result.plan;
    const input = applyInput(plan);
    const apply = (request, signal) =>
      dispatch('install.apply', request, {}, { capability, signal });
    for (const scope of [[plan.stagingFile], [TARGET]]) {
      expect(await apply({ ...input, scope })).toMatchObject({
        outcome: 'constraint-violation',
        failure: { reason: 'out-of-scope' },
      });
    }
    expect(await apply(input, AbortSignal.abort())).toMatchObject({
      outcome: 'cancelled',
      failure: { reason: 'before-start' },
    });
    expect(hashTree(project.project)).toEqual(before);
    expect((await apply(input)).result.state).toBe('applied');
    expect((await dispatch('install.plan', PLAN)).result.plan).toMatchObject({
      state: 'integrated',
      plannedWrites: [],
      stagingFile: null,
    });
    const installed = hashTree(project.project);
    expect((await apply(input)).result).toMatchObject({
      state: 'already-integrated',
      receipt: { written: [] },
    });
    expect(hashTree(project.project)).toEqual(installed);
  },
);

linuxTest(
  'SDK reports unconfigured and unsupported installations without loading the definition',
  async () => {
    const project = fixture();
    const { dispatch } = openWorkspace(project);
    const config = 'vite.config.js';
    project.write(config, 'throw new Error("would execute existing config");');
    const before = hashTree(project.project);
    expect(
      await dispatch('install.plan', { host: 'next-webpack', mode: 'build' }),
    ).toMatchObject({
      outcome: 'unsupported-capability',
      failure: { reason: 'host-unqualified' },
    });
    expect(await dispatch('install.plan', PLAN)).toMatchObject({
      outcome: 'unsupported-capability',
      failure: { reason: 'existing-host-config' },
    });
    expect(hashTree(project.project)).toEqual(before);
    project.write(
      'package.json',
      JSON.stringify({ ...project.manifest, scripts: {} }),
    );
    expect((await dispatch('install.plan', PLAN)).result.plan).toEqual({
      state: 'unconfigured',
      reason: 'build-script-unconfigured',
    });
    expect(fs.existsSync(path.join(project.project, 'definition-loaded'))).toBe(
      false,
    );
  },
);

linuxTest(
  'SDK preserves changed inputs and an occupied staging path while replanning',
  async () => {
    const project = fixture();
    const { workspace, dispatch } = openWorkspace(project);
    const capability = workspace.mintCapability({ grants: ['mutate-sources'] });
    const plan = (await dispatch('install.plan', PLAN)).result.plan;
    const apply = (selected) =>
      dispatch('install.apply', applyInput(selected), {}, { capability });
    fs.appendFileSync(
      path.join(project.project, DEFINITION),
      '\n// concurrent edit\n',
    );
    expect(await apply(plan)).toMatchObject({
      outcome: 'stale-revision',
      failure: { reason: 'plan-stale' },
    });
    const next = (await dispatch('install.plan', PLAN)).result.plan;
    project.write(next.stagingFile, 'existing staging content');
    const before = hashTree(project.project);
    expect(await apply(next)).toMatchObject({
      outcome: 'constraint-violation',
      failure: { reason: 'staging-occupied' },
    });
    expect(hashTree(project.project)).toEqual(before);
    const fresh = (await dispatch('install.plan', PLAN)).result.plan;
    expect((await apply(fresh)).result.state).toBe('applied');
    expect(hashTree(project.project)).toEqual({
      ...before,
      [TARGET]: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  },
);

linuxTest('SDK preserves a config created during publication', async () => {
  const project = fixture();
  const { workspace, dispatch } = openWorkspace(project);
  const capability = workspace.mintCapability({ grants: ['mutate-sources'] });
  const plan = (await dispatch('install.plan', PLAN)).result.plan;
  const link = fs.linkSync;
  const competingConfig = 'export default { custom: true };';
  const race = jest
    .spyOn(fs, 'linkSync')
    .mockImplementationOnce((source, destination) => {
      project.write(TARGET, competingConfig);
      return link(source, destination);
    });
  try {
    expect(
      await dispatch('install.apply', applyInput(plan), {}, { capability }),
    ).toMatchObject({
      outcome: 'stale-revision',
      failure: { reason: 'plan-stale' },
    });
    expect(race).toHaveBeenCalledTimes(1);
  } finally {
    race.mockRestore();
  }
  expect(fs.readFileSync(path.join(project.project, TARGET), 'utf8')).toBe(
    competingConfig,
  );
  expect(fs.existsSync(path.join(project.project, plan.stagingFile))).toBe(
    false,
  );
});
