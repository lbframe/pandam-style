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
  expectDeclared,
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

async function readyInstall() {
  const project = fixture();
  const { workspace, dispatch } = openWorkspace(project);
  const capability = workspace.mintCapability({ grants: ['mutate-sources'] });
  const plan = (await dispatch('install.plan', PLAN)).result.plan;
  expect(plan.state).toBe('ready');
  const apply = (input = applyInput(plan), options = {}) =>
    dispatch('install.apply', input, {}, { capability, ...options });
  const file = (name) => path.join(project.project, name);
  return { ...project, dispatch, plan, apply, file };
}

linuxTest(
  'apply without its grant, digest or exact scope opens no file for writing',
  async () => {
    const { project, dispatch, plan, apply, file } = await readyInstall();
    const input = applyInput(plan);
    const before = hashTree(project);
    const open = jest.spyOn(fs, 'openSync');
    try {
      const refusals = [
        [await dispatch('install.apply', input), 'missing-grant'],
        [await apply({ ...input, planDigest: 'a'.repeat(64) }), 'plan-stale'],
        [
          await apply({ ...input, planId: crypto.randomUUID() }),
          'out-of-scope',
        ],
      ];
      for (const scope of [
        [],
        [TARGET],
        [plan.stagingFile],
        [TARGET, TARGET],
        [plan.stagingFile, 'package.json'],
        [...input.scope, 'package.json'],
        [...input.scope, TARGET],
      ])
        refusals.push([await apply({ ...input, scope }), 'out-of-scope']);
      for (const [reply, reason] of refusals)
        expect(reply.failure).toMatchObject({ reason });
      const writes = open.mock.calls.filter(
        ([, flags]) =>
          typeof flags !== 'number' ||
          (flags & (fs.constants.O_WRONLY | fs.constants.O_CREAT)) !== 0,
      );
      expect(writes).toEqual([]);
    } finally {
      open.mockRestore();
    }
    expect(hashTree(project)).toEqual(before);
    expect(fs.existsSync(file(plan.stagingFile))).toBe(false);
    expect((await apply()).result.state).toBe('applied');
  },
);

linuxTest(
  'plan and apply follow no symbolic link among the installation inputs',
  async () => {
    for (const [name, refusal] of [
      ['package.json', 'build-script-unconfigured'],
      ['package-lock.json', 'lockfile-unconfigured'],
      [DEFINITION, 'definition-unconfigured'],
      ['src/pandamstyle', 'source-root-unconfigured'],
      ['src', 'source-root-unconfigured'],
    ]) {
      const { project, dispatch, plan, apply, file } = await readyInstall();
      const outside = path.join(path.dirname(project), 'outside');
      fs.renameSync(file(name), outside);
      fs.symlinkSync(outside, file(name));
      expect((await dispatch('install.plan', PLAN)).result.plan).toEqual({
        state: 'unconfigured',
        reason: refusal,
      });
      expect((await apply()).failure).toMatchObject({ reason: 'plan-stale' });
      expect(fs.existsSync(file(TARGET))).toBe(false);
      expect(fs.existsSync(file(plan.stagingFile))).toBe(false);
    }
  },
);

linuxTest(
  'apply writes through no link at its two paths and keeps a moved project untouched',
  async () => {
    for (const occupied of ['target', 'staging']) {
      const { project, dispatch, plan, apply, file } = await readyInstall();
      const outside = path.join(path.dirname(project), 'outside.mjs');
      const name = occupied === 'target' ? TARGET : plan.stagingFile;
      fs.symlinkSync(outside, file(name));
      expect((await apply()).failure).toMatchObject({
        reason: occupied === 'target' ? 'plan-stale' : 'staging-occupied',
      });
      expect(fs.existsSync(outside)).toBe(false);
      expect(fs.readlinkSync(file(name))).toBe(outside);
      if (occupied === 'target')
        expect((await dispatch('install.plan', PLAN)).failure).toMatchObject({
          reason: 'existing-host-config',
        });
    }

    // The directory changes its name while the staging file is written, and a
    // link to another directory takes its place.
    const { project, plan, apply } = await readyInstall();
    const moved = project + '-moved';
    const outside = project + '-outside';
    fs.mkdirSync(outside);
    const sync = fs.fsyncSync;
    const race = jest.spyOn(fs, 'fsyncSync').mockImplementationOnce((fd) => {
      sync(fd);
      fs.renameSync(project, moved);
      fs.symlinkSync(outside, project);
    });
    try {
      expect((await apply()).failure).toMatchObject({ reason: 'plan-stale' });
      expect(race).toHaveBeenCalledTimes(1);
    } finally {
      race.mockRestore();
    }
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(fs.existsSync(path.join(moved, TARGET))).toBe(false);
    expect(fs.existsSync(path.join(moved, plan.stagingFile))).toBe(false);
  },
);

linuxTest(
  'apply leaves no staging file after an error, a cancellation or a changed input',
  async () => {
    const failing = () => {
      throw Object.assign(new Error('injected'), { code: 'EIO' });
    };
    for (const [method, act, outcome, reason] of [
      ['fstatSync', failing, 'internal-error', 'install-io-failed'],
      ['fsyncSync', failing, 'internal-error', 'install-io-failed'],
      ['linkSync', failing, 'internal-error', 'install-io-failed'],
      ['fsyncSync', 'abort', 'cancelled', 'before-start'],
      ['fsyncSync', 'edit', 'stale-revision', 'plan-stale'],
    ]) {
      const { project, plan, apply, file } = await readyInstall();
      const controller = new AbortController();
      const before = hashTree(project);
      const original = fs[method];
      const spy = jest.spyOn(fs, method).mockImplementation((...args) => {
        // Only the calls made while the staging file exists are of interest.
        if (!fs.existsSync(file(plan.stagingFile))) return original(...args);
        if (act === 'abort') controller.abort();
        else if (act === 'edit') fs.appendFileSync(file(DEFINITION), '\n');
        else return act();
        return original(...args);
      });
      let reply;
      try {
        reply = await apply(undefined, { signal: controller.signal });
      } finally {
        spy.mockRestore();
      }
      expect(reply).toMatchObject({ outcome, failure: { reason } });
      expect(fs.existsSync(file(plan.stagingFile))).toBe(false);
      expect(fs.existsSync(file(TARGET))).toBe(false);
      if (act !== 'edit') expect(hashTree(project)).toEqual(before);
    }
  },
);

linuxTest(
  'apply publishes its own bytes only, and keeps what another program wrote',
  async () => {
    const mine = 'export default { mine: true };';
    for (const swap of [
      (file) => fs.writeFileSync(file, mine),
      (file, outside) => {
        fs.unlinkSync(file);
        fs.symlinkSync(outside, file);
      },
    ]) {
      const { project, plan, apply, file } = await readyInstall();
      const staging = file(plan.stagingFile);
      const outside = path.join(path.dirname(project), 'outside.mjs');
      fs.writeFileSync(outside, mine);
      // After the last inspection of the project, before the final name.
      let calls = 0;
      const reply = await apply(undefined, {
        signal: {
          get aborted() {
            if (fs.existsSync(staging) && (calls += 1) === 1)
              swap(staging, outside);
            return false;
          },
          addEventListener() {},
          removeEventListener() {},
        },
      });
      expect(calls).toBeGreaterThan(0);
      expect(reply).toMatchObject({
        outcome: 'constraint-violation',
        failure: { reason: 'staging-changed' },
      });
      expect(fs.existsSync(file(TARGET))).toBe(false);
      expect(fs.readFileSync(staging, 'utf8')).toBe(mine);
    }
  },
);

linuxTest(
  'each cause of a failed installation has its own reason',
  async () => {
    for (const [method, code, syscall, reason] of [
      ['fsyncSync', 'ENOSPC', 'fsync', 'storage-full'],
      ['linkSync', 'EPERM', 'link', 'hard-links-unavailable'],
      ['linkSync', 'ENOTSUP', 'link', 'hard-links-unavailable'],
      ['openSync', 'EROFS', 'open', 'project-read-only'],
      ['openSync', 'EACCES', 'open', 'project-read-only'],
      ['fsyncSync', 'EIO', 'fsync', 'install-io-failed'],
    ]) {
      const { plan, apply, file } = await readyInstall();
      const original = fs[method];
      const spy = jest.spyOn(fs, method).mockImplementation((...args) => {
        const staged =
          method !== 'openSync' || String(args[0]).endsWith(plan.stagingFile);
        if (staged) throw Object.assign(new Error(), { code, syscall });
        return original(...args);
      });
      let reply;
      try {
        reply = await apply();
      } finally {
        spy.mockRestore();
      }
      expect([code, reply.outcome, reply.failure.reason]).toEqual([
        code,
        'internal-error',
        reason,
      ]);
      expect(fs.existsSync(file(TARGET))).toBe(false);
      expect(fs.existsSync(file(plan.stagingFile))).toBe(false);
    }
    const { project, dispatch } = await readyInstall();
    fs.renameSync(project, `${project}-moved`);
    expect((await dispatch('install.plan', PLAN)).failure.reason).toBe(
      'project-unreadable',
    );
  },
);

linuxTest(
  'install.plan: install-io-failed, from an injected disk error',
  async () => {
    const { dispatch } = await readyInstall();
    const { lstatSync } = fs;
    const spy = jest.spyOn(fs, 'lstatSync').mockImplementation((...args) => {
      if (String(args[0]).endsWith('yarn.lock'))
        throw Object.assign(new Error(), { code: 'EIO', syscall: 'lstat' });
      return lstatSync(...args);
    });
    let reply;
    try {
      reply = await dispatch('install.plan', PLAN);
    } finally {
      spy.mockRestore();
    }
    expect(reply.failure.reason).toBe('install-io-failed');
    expect(expectDeclared(reply)).toEqual({
      outcome: 'internal-error',
      code: 'PMS_INTERNAL',
      reason: 'install-io-failed',
    });
  },
);

linuxTest('install.apply: project-unreadable', async () => {
  const { project, apply } = await readyInstall();
  fs.renameSync(project, `${project}-moved`);
  expect(expectDeclared(await apply())).toEqual({
    outcome: 'internal-error',
    code: 'PMS_INTERNAL',
    reason: 'project-unreadable',
  });
});

linuxTest(
  'a process killed at any point leaves no partial config and a new plan completes',
  () => {
    // Kills the CLI before or after one call on the staging file.
    const preload = `
      const fs = require('node:fs');
      const [method, when] = process.env.PMS_TEST_KILL.split(':');
      const original = fs[method];
      fs[method] = (...args) => {
        const hit = method === 'fsyncSync' || String(args[0]).endsWith('.tmp');
        if (hit && when === 'before') process.kill(process.pid, 'SIGKILL');
        const result = original(...args);
        if (hit) process.kill(process.pid, 'SIGKILL');
        return result;
      };`;
    for (const [point, target, staging] of [
      ['openSync:before', false, false],
      ['openSync:after', false, true],
      ['fsyncSync:after', false, true],
      ['linkSync:before', false, true],
      ['linkSync:after', true, true],
      ['unlinkSync:after', true, false],
    ]) {
      const { project, env } = fixture();
      const script = path.join(path.dirname(project), 'kill.cjs');
      fs.writeFileSync(script, preload);
      const cli = (operation, input, extra = {}) =>
        spawnSync(
          process.execPath,
          [
            ...(extra.PMS_TEST_KILL ? ['--require', script] : []),
            BIN,
            operation,
            '--project',
            project,
            '--input',
            JSON.stringify(input),
            ...(operation === 'install.apply'
              ? ['--grant', 'mutate-sources']
              : []),
          ],
          { env: { ...env, ...extra }, encoding: 'utf8', timeout: 20000 },
        );
      const planned = () =>
        JSON.parse(cli('install.plan', PLAN).stdout).result.plan;
      const file = (name) => path.join(project, name);
      const plan = planned();
      const input = applyInput(plan);
      const killed = cli('install.apply', input, { PMS_TEST_KILL: point });
      expect([point, killed.signal, killed.stdout]).toEqual([
        point,
        'SIGKILL',
        '',
      ]);
      expect([
        point,
        fs.existsSync(file(TARGET)),
        fs.existsSync(file(plan.stagingFile)),
      ]).toEqual([point, target, staging]);

      if (target) {
        // The published bytes are complete. The same request reports them and
        // removes the second name of that file.
        const repeated = JSON.parse(cli('install.apply', input).stdout);
        expect(repeated.result).toMatchObject({
          state: 'already-integrated',
          receipt: { written: [], sha256: hashTree(project)[TARGET] },
        });
        expect(fs.existsSync(file(plan.stagingFile))).toBe(false);
      } else {
        const next = planned();
        expect(next.state).toBe('ready');
        const applied = JSON.parse(
          cli('install.apply', applyInput(next)).stdout,
        );
        expect(applied.result.state).toBe('applied');
        // Its author cannot be proven, so a file left before the publication
        // stays for inspection.
        expect(fs.existsSync(file(plan.stagingFile))).toBe(staging);
        expect(applied.result.receipt.sha256).toBe(hashTree(project)[TARGET]);
      }
    }
  },
);

linuxTest(
  'a repeated apply reports the bytes on disk and removes only their second name',
  async () => {
    const { project, plan, apply, write, file } = await readyInstall();
    const applied = (await apply()).result;
    expect(applied.state).toBe('applied');
    expect(applied.receipt.sha256).toBe(hashTree(project)[TARGET]);
    fs.linkSync(file(TARGET), file(plan.stagingFile));
    expect((await apply()).result).toEqual({
      state: 'already-integrated',
      receipt: { ...applied.receipt, written: [] },
    });
    expect(fs.existsSync(file(plan.stagingFile))).toBe(false);
    write(plan.stagingFile, fs.readFileSync(file(TARGET)));
    const inode = fs.statSync(file(TARGET)).ino;
    expect((await apply()).result.state).toBe('already-integrated');
    expect(fs.existsSync(file(plan.stagingFile))).toBe(true);
    expect(fs.statSync(file(TARGET)).ino).toBe(inode);
  },
);
