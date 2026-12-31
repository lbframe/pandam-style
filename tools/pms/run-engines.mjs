/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-13.4 (#81): the property cases in each engine of engines.mjs, then the
// shared pages of each host in all of them, and the migrated reference pages of
// tests/core-evolution/migration in Electron, which its record cannot hold.
//
//   PMS_ENGINES=<directory> node tools/pms/run-engines.mjs <work> <output>
//
// The repository is built, and install-engines.sh has filled the directory.
// `work` gets the archives and the consumers, `output` a report and a log of
// each part. Two parts run at a time, and each one runs when another fails.
// `PMS_ENGINE_NAMES` limits the other engines: 'firefox webkit', for example,
// where Electron cannot run.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINES } from './engines.mjs';

const { qualifyBrowser } = createRequire(import.meta.url)('./browser.js');
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const PACKAGES = ['agent', 'compiler', 'core', 'next', 'rsbuild', 'vite'];
const CONSUMERS = {
  vite: 'vite@8.3.1 @vitejs/plugin-react@6.1.1 react@19.2.0 react-dom@19.2.0 playwright-core@1.56.1',
  rsbuild:
    '@rsbuild/core@2.2.11 @rspack/core@2.2.8 @rsbuild/plugin-react@2.1.1 react@19.2.0 react-dom@19.2.0 playwright-core@1.56.1',
  next: 'next@16.3.8 react@19.2.8 react-dom@19.2.8 puppeteer-core@25.9.0',
};

async function main() {
  const [work, output] = process.argv.slice(2).map((one) => path.resolve(one));
  assert.ok(work && output, 'usage: <work> <output>');
  assert.ok(process.env.PMS_ENGINES, 'PMS_ENGINES names the engines');
  fs.mkdirSync(output, { recursive: true });
  // The first one is the browser of the qualification itself.
  const [own, ...all] = Object.keys(ENGINES);
  const others = process.env.PMS_ENGINE_NAMES?.split(' ') ?? all;
  const env = {
    ...process.env,
    PMS_CHROMIUM: qualifyBrowser().executable,
    PMS_ENGINE_NAMES: others.join(' '),
  };
  delete env.NODE_PATH;

  const results = [];
  const run = (name, command, args, cwd = REPO) =>
    new Promise((resolve) => {
      const started = performance.now();
      const log = path.join(output, `${name}.log`);
      const file = fs.openSync(log, 'w');
      const child = spawn(command, args, {
        cwd,
        env,
        stdio: ['ignore', file, file],
      });
      const end = (status) => {
        fs.closeSync(file);
        const seconds = Math.round((performance.now() - started) / 1000);
        results.push({ name, status, seconds });
        console.log(
          `${name}: ${status === 0 ? 'pass' : `failed (${status})`}, ${seconds} s`,
        );
        if (status !== 0)
          console.log(fs.readFileSync(log, 'utf8').slice(-6000));
        resolve(status === 0);
      };
      child.on('error', (error) => end(String(error)));
      child.on('close', (code, signal) => end(code ?? signal));
    });

  const archives = path.join(work, 'archives');
  fs.mkdirSync(archives, { recursive: true });
  const install = async (name) => {
    const root = path.join(work, name);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(
      path.join(root, 'package.json'),
      '{"private":true,"type":"module"}\n',
    );
    const own = fs
      .readdirSync(archives)
      .filter((file) => name === 'next' || !file.includes('-next-'))
      .filter((file) => name === 'rsbuild' || !file.includes('-rsbuild-'))
      .filter((file) => name === 'vite' || !file.includes('-vite-'))
      .map((file) => path.join(archives, file));
    return run(
      `install-${name}`,
      'npm',
      [
        'install',
        '--save-exact',
        '--no-audit',
        '--no-fund',
        '--loglevel=error',
        ...own,
        ...CONSUMERS[name].split(' '),
      ],
      root,
    );
  };
  // A runner that forgets the engines gives a report too, and passes.
  const checked = async (name, file, part) => {
    if (!(await part())) return;
    const report = JSON.parse(fs.readFileSync(file, 'utf8'));
    const seen = report.modes.flatMap(({ engines }) =>
      engines ? [engines.map(({ engine }) => engine).join(' ')] : [],
    );
    const status =
      seen.length === 2 && seen.every((one) => one === env.PMS_ENGINE_NAMES);
    results.push({ name: `${name}, engines`, status: status ? 0 : 1, seen });
    console.log(
      `${name}: ${status ? 'each' : 'NOT each'} engine in both modes`,
    );
  };
  const pages = (host) => () => {
    const name = `pages-${host}`;
    const file = path.join(output, name, `host-pages-${process.version}.json`);
    return checked(name, file, () =>
      run(name, process.execPath, [
        'tools/pilot/run-host-pages.js',
        host,
        path.join(work, host),
        path.join(output, name),
      ]),
    );
  };
  const next = (mode) => () => {
    const name = `pages-next-${mode}`;
    const file = path.join(output, name, 'host-pages.json');
    return checked(name, file, () =>
      run(name, process.execPath, [
        'tools/pms/qualify-next-pages.mjs',
        path.join(work, 'next'),
        mode,
        path.join(output, name),
      ]),
    );
  };

  // Without the other engines, whose results are in the record of the pages.
  const migration = () =>
    run('migration-electron', process.execPath, [
      'tests/core-evolution/migration/run.mjs',
      ...['--part', 'engines', '--engine', 'electron'],
      ...['--work', path.join(work, 'migration')],
      ...['--archives', archives],
      ...['--records', path.join(output, 'migration')],
    ]);

  const packed = await run('pack', 'npm', [
    'pack',
    ...PACKAGES.map((name) => `./packages/${name}`),
    '--pack-destination',
    archives,
  ]);
  const ready =
    packed &&
    (await Promise.all(Object.keys(CONSUMERS).map(install))).every(Boolean);
  const parts = [
    ...[own, ...others].map(
      (name) => () =>
        run(`cases-${name}`, process.execPath, [
          'tools/pms/qualify-engines.mjs',
          path.join(output, `cases-${name}.json`),
          name,
        ]),
    ),
    ...(packed && others.includes('electron') ? [migration] : []),
    ...(ready
      ? [pages('vite'), pages('rsbuild'), next('webpack'), next('turbopack')]
      : []),
  ];
  const worker = async () => {
    for (let part; (part = parts.shift()); ) await part();
  };
  await Promise.all([worker(), worker()]);
  fs.writeFileSync(
    path.join(output, 'engines.json'),
    `${JSON.stringify(results, null, 2)}\n`,
  );
  if (!results.every(({ status }) => status === 0)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
