/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// AG-13.2: the expected failures of the Next host, read by their fields. A
// small `next` package stands in for Next: it evaluates next.config.mjs, as
// Next does, prints what that throws, and exits.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { withPandamStyle } from '../../src/index.js';
import { assertReactCompilerQualification } from '../../src/react-compiler-contract.js';
import { keepCssFeatures, turbopackRoot } from '../../src/turbopack-config.js';
import {
  createOwner,
  finishProduction,
  transportSource,
} from '../../src/state.js';

const repo = fileURLToPath(new URL('../../../..', import.meta.url));
const digest = (value) => createHash('sha256').update(value).digest('hex');

function temporary(t) {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-next-errors-')),
  );
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** The coded fields of a refusal: never its message. */
function fields(error) {
  assert.equal(error.name, 'PmsError');
  assert.equal(error.diagnostics.length, 1);
  const [{ code, severity, rule, context }] = error.diagnostics;
  assert.equal(error.code, code);
  assert.equal(severity, 'error');
  return { code, rule, context };
}

const refused = (context) => ({
  code: 'PMS_UNSUPPORTED_FEATURE',
  rule: 'next.host-contract',
  context,
});

test('withPandamStyle names the option it refuses', () => {
  const valid = { backend: 'webpack', roots: ['src'], definition: {} };
  for (const [options, option] of [
    [undefined, 'backend'],
    [{ ...valid, backend: 'other' }, 'backend'],
    [{ ...valid, backend: 'turbopack', agent: 5 }, 'agent'],
    [{ ...valid, backend: 'turbopack' }, 'publicationMode'],
    [{ ...valid, publicationMode: 'semantic-dev' }, 'publicationMode'],
    [{ ...valid, roots: [] }, 'roots'],
    [{ ...valid, definition: null }, 'definition'],
  ])
    assert.throws(
      () => withPandamStyle(options),
      (error) => {
        assert.deepEqual(fields(error), refused({ option }));
        return true;
      },
    );
});

test('a React Compiler refusal names the package and both versions', () => {
  const option = 'reactCompilerQualification';
  const pin = 'next-16.3.8-react-19.3.0';
  const versions = { next: '16.3.8', react: '19.3.0', reactDom: '19.2.0' };
  for (const [config, qualification, context] of [
    [{}, 'other', { option }],
    [{ reactCompiler: true }, undefined, { option }],
    [
      { reactCompiler: true },
      pin,
      { option, package: 'reactDom', found: '19.2.0', expected: '19.3.0' },
    ],
  ])
    assert.throws(
      () => assertReactCompilerQualification(config, qualification, versions),
      (error) => {
        assert.deepEqual(fields(error), refused(context));
        return true;
      },
    );
});

function webpackOwner(t, dev) {
  const root = temporary(t);
  fs.mkdirSync(path.join(root, 'src'));
  const file = path.join(root, 'src/page.jsx');
  fs.writeFileSync(file, 'export const a = 1;\n');
  const owner = createOwner(
    root,
    { backend: 'webpack', roots: ['src'], outDir: '.pandamstyle' },
    dev,
    '.next',
  );
  const revision = {
    projectId: root,
    sessionId: randomUUID(),
    revisionId: 1,
  };
  // The fake Project Service below represents an initialized owner.
  Object.assign(owner, {
    revision,
    validatedRevision: revision,
    state: 'committed',
    project: { current: async () => ({ revision }), close: async () => {} },
    watcher: { flush: async () => {}, close() {} },
    host: {
      resourceFiles: async () => ({
        files: [],
        changed: false,
        packageFiles: [],
      }),
      readGeneratedArtifacts: async () => ({
        revision,
        files: [
          { kind: 'design-module', content: '' },
          { kind: 'css', content: '' },
        ],
      }),
      readArtifact: async () => ({
        sourceDigest: digest('export const a = 1;\n'),
        javascript: '',
        dependencies: [],
      }),
    },
  });
  const load = (kind, target, source) =>
    transportSource({
      id: owner.id,
      kind,
      file: target,
      source,
      addDependency() {},
      addContextDependency() {},
    });
  return { root, file, owner, revision, load };
}

test('a webpack transport failure states its reason and a relative file', async (t) => {
  const stale = { code: 'PMS_STALE_REVISION', rule: 'next.source-revision' };
  const build = webpackOwner(t, false);
  const dev = webpackOwner(t, true);
  const relative = 'src/page.jsx';
  for (const [action, expected] of [
    [
      () => build.load('source', build.file, 'changed'),
      {
        code: 'PMS_COVERAGE_GAP',
        rule: 'next.source-provenance',
        context: { reason: 'source-transformed', file: relative },
      },
    ],
    [
      () => dev.load('source', dev.file, 'changed'),
      { ...stale, context: { reason: 'source-superseded', file: relative } },
    ],
    [
      () => dev.load('css', path.join(dev.root, 'old/styles.css'), ''),
      { ...stale, context: { reason: 'artifact-set-replaced', kind: 'css' } },
    ],
  ])
    await assert.rejects(action, (error) => {
      assert.deepEqual(fields(error), expected);
      assert(!error.message.includes(dev.root));
      return true;
    });
});

test('a production that does not settle states why', async (t) => {
  const rule = 'next.production-settlement';
  const moved = webpackOwner(t, false);
  moved.owner.project.current = async () => ({
    revision: { ...moved.revision, revisionId: 2 },
  });
  const unsettled = webpackOwner(t, false);
  unsettled.owner.compilers.set({}, { done: false });
  for (const [item, expected] of [
    [
      moved,
      {
        code: 'PMS_STALE_REVISION',
        rule,
        context: { reason: 'source-changed' },
      },
    ],
    [
      unsettled,
      {
        code: 'PMS_INVALID_REVISION',
        rule,
        context: { reason: 'compilers-not-settled' },
      },
    ],
  ])
    await assert.rejects(
      () => finishProduction(item.root),
      (error) => {
        assert.deepEqual(fields(error), expected);
        return true;
      },
    );
});

// ------------------------------------------------------- pandamstyle-next --

const NEXT_OUTPUT = 'the output of Next';

function consumer(t, { version = '16.3.8', config, next = true } = {}) {
  const root = temporary(t);
  const modules = path.join(root, 'node_modules');
  const adapter = path.join(modules, '@pandamstyle/next');
  fs.mkdirSync(adapter, { recursive: true });
  for (const name of ['compiler', 'core'])
    fs.symlinkSync(
      path.join(repo, 'packages', name),
      path.join(modules, '@pandamstyle', name),
      'dir',
    );
  fs.symlinkSync(
    path.join(repo, 'node_modules/@jridgewell'),
    path.join(modules, '@jridgewell'),
    'dir',
  );
  fs.cpSync(path.join(repo, 'packages/next/src'), path.join(adapter, 'src'), {
    recursive: true,
  });
  fs.copyFileSync(
    path.join(repo, 'packages/next/package.json'),
    path.join(adapter, 'package.json'),
  );
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  if (next) {
    fs.mkdirSync(path.join(modules, 'next'));
    fs.writeFileSync(
      path.join(modules, 'next/package.json'),
      JSON.stringify({ name: 'next', version, bin: './bin.mjs' }),
    );
    fs.writeFileSync(
      path.join(modules, 'next/bin.mjs'),
      `import { pathToFileURL } from 'node:url';
console.log(${JSON.stringify(NEXT_OUTPUT)});
console.error(${JSON.stringify(NEXT_OUTPUT)});
const phase = process.argv[2] === 'dev' ? 'phase-development-server' : 'phase-production-build';
try {
  const { default: config } = await import(pathToFileURL(process.cwd() + '/next.config.mjs').href);
  if (typeof config === 'function') await config(phase, {});
} catch (error) {
  console.error(error);
  process.exit(1);
}
process.exit(Number(process.env.FAKE_NEXT_EXIT ?? 0));
`,
    );
  }
  fs.writeFileSync(
    path.join(root, 'next.config.mjs'),
    config ?? 'export default {};',
  );
  const run = (args, env = {}) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [path.join(adapter, 'src/cli.js'), ...args],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 20000,
        env: { ...process.env, ...env },
      },
    );
    return { status, stdout, stderr };
  };
  return { root, run };
}

const pandamConfig = (options, config = '{}') => `
import { withPandamStyle } from '@pandamstyle/next';
export default withPandamStyle(${JSON.stringify(options)})(${config});
`;
const strict = {
  backend: 'turbopack',
  publicationMode: 'strict',
  roots: ['src'],
  definition: {},
};

function checkRecord(record, { command, stage, exitCode, code, context }) {
  assert.deepEqual(
    [record.schemaVersion, record.kind, record.command, record.stage],
    [1, 'pandamstyle-next-failure', command, stage],
  );
  assert.deepEqual([record.exitCode, record.code], [exitCode, code]);
  assert.equal(record.diagnostics[0].code, code);
  assert.equal(typeof record.diagnostics[0].rule, 'string');
  assert.deepEqual(record.diagnostics[0].context, context);
}

test('refused arguments are one JSON record, and status 40', (t) => {
  const { root, run } = consumer(t);
  const before = fs.readdirSync(root).sort();
  for (const [args, command, context] of [
    [[], null, { reason: 'command-or-bundler' }],
    [['SECRET', '--turbopack'], null, { reason: 'command-or-bundler' }],
    [['dev'], 'dev', { reason: 'command-or-bundler' }],
    [
      ['dev', '--turbopack', '--SECRET'],
      'dev',
      { reason: 'argument', index: 1 },
    ],
  ]) {
    const { status, stdout, stderr } = run(args);
    assert.deepEqual([status, stdout], [40, '']);
    checkRecord(JSON.parse(stderr), {
      command,
      stage: 'arguments',
      exitCode: 40,
      code: 'PMS_UNSUPPORTED_FEATURE',
      context,
    });
    assert(!stderr.includes('SECRET'));
  }
  assert.deepEqual(fs.readdirSync(root).sort(), before);
});

test('an unusable Next is a bootstrap failure, and status 41', (t) => {
  const expected = '16.3.8';
  for (const [options, found] of [
    [{ next: false }, null],
    [{ version: '16.3.9' }, '16.3.9'],
  ]) {
    const { run } = consumer(t, options);
    const { status, stderr } = run(['build', '--turbopack']);
    assert.equal(status, 41);
    checkRecord(JSON.parse(stderr), {
      command: 'build',
      stage: 'bootstrap',
      exitCode: 41,
      code: 'PMS_UNSUPPORTED_FEATURE',
      context: { package: 'next', found, expected },
    });
  }
});

test('a refusal of the Next configuration reaches the named file, apart from the output of Next', (t) => {
  for (const [config, context] of [
    [
      pandamConfig({ ...strict, publicationMode: undefined }),
      { option: 'publicationMode' },
    ],
    [pandamConfig(strict, '{ output: "export" }'), { option: 'output' }],
    [
      pandamConfig(strict, '{ turbopack: { rules: { a: 1 } } }'),
      { option: 'turbopack.rules' },
    ],
    [
      pandamConfig(
        strict,
        '{ experimental: { lightningCssFeatures: { include: ["selectors"] } } }',
      ),
      { option: 'experimental.lightningCssFeatures.include' },
    ],
  ]) {
    const { root, run } = consumer(t, { config });
    const file = path.join(root, 'record.json');
    fs.writeFileSync(file, '{"kind":"pandamstyle-next-failure"}');
    const { status, stdout, stderr } = run([
      'build',
      '--turbopack',
      '--record-file=record.json',
    ]);
    assert.equal(status, 41);
    assert.equal(stdout, `${NEXT_OUTPUT}\n`);
    assert(stderr.startsWith(NEXT_OUTPUT));
    assert(!stderr.includes('pandamstyle-next-failure'));
    const text = fs.readFileSync(file, 'utf8');
    checkRecord(JSON.parse(text), {
      command: 'build',
      stage: 'bootstrap',
      exitCode: 41,
      code: 'PMS_UNSUPPORTED_FEATURE',
      context,
    });
    assert(!text.includes(root));
    // The private directory that carried the refusal is gone.
    assert.deepEqual(
      fs.readdirSync(path.join(root, '.pandamstyle-next-host')),
      [],
    );
  }
});

// CE-13.1. The pages of tools/pms/qualify-next-pages.mjs show what it changes.
test('Turbopack leaves the direction and the color schemes of the stylesheet', () => {
  const kept = ['dir-selector', 'light-dark'];
  assert.deepEqual(keepCssFeatures({}).lightningCssFeatures, { exclude: kept });
  const experimental = {
    cpus: 2,
    lightningCssFeatures: { include: ['nesting'], exclude: ['light-dark'] },
  };
  assert.deepEqual(keepCssFeatures({ experimental }), {
    cpus: 2,
    lightningCssFeatures: {
      include: ['nesting'],
      exclude: ['light-dark', 'dir-selector'],
    },
  });
  assert.deepEqual(experimental.lightningCssFeatures.exclude, ['light-dark']);
});

test('a refusal of the coordinator reaches the record with its details', (t) => {
  const { root, run } = consumer(t, {
    config: pandamConfig({ ...strict, definition: './missing.mjs' }),
  });
  fs.mkdirSync(path.join(root, 'src'));
  const { status } = run(['build', '--turbopack', '--record-file=r.json']);
  assert.equal(status, 41);
  const text = fs.readFileSync(path.join(root, 'r.json'), 'utf8');
  checkRecord(JSON.parse(text), {
    command: 'build',
    stage: 'bootstrap',
    exitCode: 41,
    code: 'PMS_INVALID_DEFINITION',
    context: {
      owner: 'coordinator-definition-input',
      file: 'missing.mjs',
      digest: null,
    },
  });
  assert(!text.includes(root));
});

test('a build that published nothing is status 42', (t) => {
  const { root, run } = consumer(t);
  assert.equal(
    run(['build', '--turbopack', '--record-file=r.json']).status,
    42,
  );
  const record = JSON.parse(fs.readFileSync(path.join(root, 'r.json'), 'utf8'));
  assert.deepEqual(
    [record.stage, record.code],
    ['publication', 'PMS_INVALID_REVISION'],
  );
});

test('the status of Next itself passes through, without a record', (t) => {
  const { root, run } = consumer(t);
  const { status, stderr } = run(
    ['build', '--turbopack', '--record-file=r.json'],
    { FAKE_NEXT_EXIT: '7' },
  );
  assert.deepEqual([status, stderr], [7, `${NEXT_OUTPUT}\n`]);
  assert(!fs.existsSync(path.join(root, 'r.json')));
});

test('--record-file never replaces another file, follows a link or leaves the project', (t) => {
  const { root, run } = consumer(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-next-outside-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const kept = path.join(outside, 'kept.json');
  fs.writeFileSync(kept, '{"kind":"pandamstyle-next-failure"}');
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'src/page.tsx'), 'export default 1;');
  fs.writeFileSync(path.join(root, 'empty.json'), '');
  fs.symlinkSync(outside, path.join(root, 'linked'), 'dir');
  fs.symlinkSync(kept, path.join(root, 'link.json'));
  const read = () =>
    ['package.json', 'src/page.tsx', 'empty.json', 'link.json'].map((file) =>
      fs.readFileSync(path.join(root, file), 'utf8'),
    );
  const before = read();
  for (const [file, reason] of [
    ['src/page.tsx', 'record-file-in-use'],
    ['package.json', 'record-file-in-use'],
    ['empty.json', 'record-file-in-use'],
    ['src', 'record-file-in-use'],
    ['link.json', 'record-file-in-use'],
    ['linked/kept.json', 'record-file-outside-project'],
    ['linked/new.json', 'record-file-outside-project'],
    [path.join(outside, 'new.json'), 'record-file-outside-project'],
    ['../new.json', 'record-file-outside-project'],
  ])
    for (const args of [['build', '--turbopack'], ['dev']]) {
      const { status, stdout, stderr } = run([
        ...args,
        `--record-file=${file}`,
      ]);
      assert.deepEqual([status, stdout], [40, ''], file);
      checkRecord(JSON.parse(stderr), {
        command: args[0],
        stage: 'arguments',
        exitCode: 40,
        code: 'PMS_UNSUPPORTED_FEATURE',
        context: { reason },
      });
    }
  assert.deepEqual(read(), before);
  assert(fs.lstatSync(path.join(root, 'link.json')).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(outside), ['kept.json']);
  assert(!fs.existsSync(path.join(root, '../new.json')));
});

test('a file that appears during the run is kept, and the record goes to stderr', (t) => {
  const { root, run } = consumer(t, {
    config: `import fs from 'node:fs';
fs.writeFileSync('r.json', 'mine');
${pandamConfig({ ...strict, publicationMode: undefined })}`,
  });
  const { status, stderr } = run([
    'build',
    '--turbopack',
    '--record-file=r.json',
  ]);
  assert.equal(status, 41);
  assert.equal(fs.readFileSync(path.join(root, 'r.json'), 'utf8'), 'mine');
  assert(stderr.includes('"kind":"pandamstyle-next-failure"'));
});

test('a refused source root or output is named by its option, place and reason', (t) => {
  for (const [options, context, files = {}] of [
    [
      { roots: ['src', 'gone'] },
      { option: 'roots', index: 1, reason: 'not-a-directory' },
    ],
    [
      { roots: ['src/file.js'] },
      { option: 'roots', index: 0, reason: 'not-a-directory' },
      { 'src/file.js': '' },
    ],
    [
      { roots: ['../SECRET'] },
      { option: 'roots', index: 0, reason: 'outside-project' },
    ],
    [
      { outDir: 'src/out' },
      { option: 'roots', index: 0, reason: 'overlaps-output' },
    ],
    [{ outDir: '.next/out' }, { option: 'outDir', reason: 'overlaps-output' }],
  ]) {
    const { root, run } = consumer(t, {
      config: pandamConfig({ ...strict, ...options }),
    });
    fs.mkdirSync(path.join(root, 'src'));
    for (const [file, text] of Object.entries(files))
      fs.writeFileSync(path.join(root, file), text);
    const { status } = run(['build', '--turbopack', '--record-file=r.json']);
    assert.equal(status, 41);
    const text = fs.readFileSync(path.join(root, 'r.json'), 'utf8');
    checkRecord(JSON.parse(text), {
      command: 'build',
      stage: 'bootstrap',
      exitCode: 41,
      code: 'PMS_UNSUPPORTED_FEATURE',
      context,
    });
    assert(!text.includes('SECRET') && !text.includes(root));
  }
});

test('a record file that cannot be written leaves the record on stderr', (t) => {
  const { run } = consumer(t);
  const { status, stderr } = run(['dev', '--record-file=missing/r.json']);
  assert.equal(status, 40);
  assert.equal(JSON.parse(stderr).kind, 'pandamstyle-next-failure');
});

// #580. Turbopack reads no file above its root.
test('the root of Turbopack holds the project and the installed Next', (t) => {
  const at = temporary(t);
  const make = (name, files) => {
    for (const file of files) {
      const target = path.join(at, name, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, '{"name":"any","version":"1.0.0"}');
    }
    return path.join(at, name);
  };
  const NEXT = 'node_modules/next/package.json';
  const single = make('single', ['package.json', NEXT]);
  assert.equal(turbopackRoot({}, single), single);

  // npm and yarn install Next at the top of the repository.
  const hoisted = make('hoisted', [NEXT, 'apps/site/package.json']);
  const site = path.join(hoisted, 'apps/site');
  assert.equal(turbopackRoot({}, site), hoisted);
  // The project has a directory of its own, without Next.
  make('hoisted', ['apps/site/node_modules/other/package.json']);
  assert.equal(turbopackRoot({}, site), hoisted);

  // pnpm installs it at the top, and links it in the project.
  const store = 'node_modules/.pnpm/next@1.0.0/node_modules/next';
  const linked = make('linked', [
    `${store}/package.json`,
    'apps/site/node_modules/other/package.json',
  ]);
  const user = path.join(linked, 'apps/site');
  fs.symlinkSync(
    path.join(linked, store),
    path.join(user, 'node_modules/next'),
    'dir',
  );
  assert.equal(turbopackRoot({}, user), linked);

  const without = make('without', ['package.json']);
  assert.equal(turbopackRoot({}, without), without);

  // What the configuration names, in the order of Next.
  for (const config of [
    { turbopack: { root: hoisted } },
    { outputFileTracingRoot: hoisted, turbopack: { root: single } },
  ])
    assert.equal(turbopackRoot(config, site), hoisted);
  assert.equal(turbopackRoot({ turbopack: { root: site } }, site), site);
  for (const [config, option] of [
    [{ turbopack: { root: single } }, 'turbopack.root'],
    [{ turbopack: { root: path.join(at, 'absent') } }, 'turbopack.root'],
    [
      { turbopack: { root: path.join(site, 'node_modules') } },
      'turbopack.root',
    ],
    [{ outputFileTracingRoot: single }, 'outputFileTracingRoot'],
  ])
    assert.throws(
      () => turbopackRoot(config, site),
      (error) => {
        assert.deepEqual(fields(error), refused({ option }));
        return true;
      },
    );
});
