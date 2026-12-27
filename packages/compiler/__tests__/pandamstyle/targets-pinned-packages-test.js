/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

/**
 * #425: the compiler resolves targets with the data that it pins, whatever an
 * application installs. Each layout below holds a copy of the built package in
 * a `node_modules` of its own, outside the repository.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { COMPILER_PKG, freshCopyOf } = require('./pms-helpers');
const { loadCompiler, readTree } = require('./session-helpers');

jest.setTimeout(90_000);

const REPO = path.resolve(COMPILER_PKG, '../..');
const compiler = loadCompiler();
const { targets } = compiler;
const manifest = JSON.parse(
  fs.readFileSync(path.join(COMPILER_PKG, 'package.json'), 'utf8'),
);
// `baseline-browser-mapping` does not export its manifest.
const installed = (name) =>
  [COMPILER_PKG, REPO]
    .map((directory) => path.join(directory, 'node_modules', name))
    .find((directory) => fs.existsSync(directory));
const DATA = {
  ...targets.DATA_PINS,
  'node-releases': manifest.devDependencies['node-releases'],
};

// Chrome 150 has no release date in the pinned caniuse-lite.
const RELEASE_CHROME_150 = `
const browserVersions = require('./browserVersions');
const id = Object.keys(browserVersions).find((key) => browserVersions[key] === '150');
module.exports.D.F[id] = 1782172800;
`;

function copyPackage(name, modules, version, append = {}) {
  const directory = path.join(modules, name);
  fs.cpSync(installed(name), directory, { recursive: true });
  if (version == null) return;
  const file = path.join(directory, 'package.json');
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...value, version }, null, 2));
  for (const [name_, text] of Object.entries(append))
    fs.appendFileSync(path.join(directory, name_), text);
}

const LAYOUTS = {
  // npm without another consumer of the data.
  pinned(root) {
    for (const name of Object.keys(DATA)) copyPackage(name, root);
  },
  // npm beside `next@16.3.8`: Browserslist is hoisted next to newer data, and
  // the pinned data is under the compiler.
  hoisted(root, nested) {
    for (const name of [
      'browserslist',
      'electron-to-chromium',
      'node-releases',
    ])
      copyPackage(name, root);
    copyPackage('caniuse-lite', root, '1.0.30001816', {
      'data/agents.js': RELEASE_CHROME_150,
    });
    copyPackage('baseline-browser-mapping', root, '2.11.29');
    copyPackage('caniuse-lite', nested);
    copyPackage('baseline-browser-mapping', nested);
  },
  // A layout that hides or does not install the packages.
  absent() {},
};

// Built-in profiles, and queries that read each data package and table.
const CONFIGURATIONS = [
  null,
  { query: 'last 2 chrome versions, last 1 firefox version' },
  { query: 'chrome >= 120, samsung >= 27, electron 44.7, node 22' },
  { query: 'baseline 2024' },
  { query: 'cover 80% in alt-as and chrome > 110' },
  { query: 'supports css-nesting and safari > 17' },
];

const BUILD = `
import fs from 'node:fs';
import path from 'node:path';
import { createProjectSession } from '@pandamstyle/compiler';
import definition from '../_shared/design.pms.config.mjs';
const rootDir = process.cwd();
for (const [index, profile] of ${JSON.stringify(CONFIGURATIONS)}.entries()) {
  const session = createProjectSession({
    projectId: 'layout',
    rootDir,
    definition,
    roots: [path.join(rootDir, 'src')],
    outDir: path.join(rootDir, 'generated'),
    ...(profile == null
      ? {}
      : { targets: { profiles: ['project:app'], define: { app: profile } } }),
  });
  try {
    const { revision } = await session.initialize();
    const checked = await session.validate(revision);
    if (!checked.ok) throw new Error(JSON.stringify(checked.diagnostics));
    await session.compile(checked.revision);
  } finally {
    await session.close();
  }
  // The generated files and the state of the generation.
  const kept = path.join(rootDir, 'built', String(index));
  fs.mkdirSync(kept, { recursive: true });
  for (const name of ['generated', '.generated.pms-state.json'])
    fs.renameSync(path.join(rootDir, name), path.join(kept, name));
}
`;

let project = null;

/**
 * Every generated file of the fixture, built by a compiler in `layout`. The
 * layouts share one directory, because the build report names it.
 */
function generatedIn(layout) {
  project ??= freshCopyOf('valid');
  const root = path.join(path.dirname(project), 'node_modules');
  const own = path.join(root, '@pandamstyle/compiler');
  const built = path.join(project, 'built');
  fs.rmSync(root, { recursive: true });
  fs.rmSync(built, { recursive: true, force: true });
  for (const name of ['lib', 'package.json'])
    fs.cpSync(path.join(COMPILER_PKG, name), path.join(own, name), {
      recursive: true,
    });
  for (const name of Object.keys(manifest.dependencies)) {
    if (Object.hasOwn(DATA, name)) continue;
    const link = path.join(root, name);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(path.join(REPO, 'node_modules', name), link, 'dir');
  }
  LAYOUTS[layout](root, path.join(own, 'node_modules'));
  fs.writeFileSync(path.join(project, 'build.mjs'), BUILD);
  const child = spawnSync(process.execPath, ['build.mjs'], {
    cwd: project,
    encoding: 'utf8',
  });
  expect(child.stderr).toBe('');
  expect(child.status).toBe(0);
  return Object.fromEntries(
    [...readTree(built)].map(([file, text]) => [
      file,
      // The state names its session, whose identity is random.
      path.basename(file) === '.generated.pms-state.json'
        ? text.replace(/"sessionId": ?"[0-9a-f-]{36}"/g, '"sessionId":"-"')
        : text,
    ]),
  );
}

describe('the layout of node_modules (#425)', () => {
  let reference = null;
  const pinned = () => (reference ??= generatedIn('pinned'));

  test('the reference layout uses the pinned data', () => {
    const files = pinned();
    for (const [index, profile] of CONFIGURATIONS.entries()) {
      const { record } = targets.resolveTargets(
        profile == null
          ? undefined
          : { profiles: ['project:app'], define: { app: profile } },
      );
      expect(record.data.pinned).toBe(true);
      for (const name of [
        'generated/manifest.json',
        'generated/artifacts.json',
        'generated/build-report.json',
        '.generated.pms-state.json',
      ])
        expect(files).toHaveProperty([path.join(String(index), name)]);
      expect(
        files[path.join(String(index), 'generated/manifest.json')],
      ).toContain(record.digest);
    }
  });

  test.each(['hoisted', 'absent'])(
    'the %s layout generates the same bytes',
    (layout) => {
      const expected = pinned();
      const actual = generatedIn(layout);
      expect(Object.keys(actual)).toEqual(Object.keys(expected));
      // Names only: the texts are long.
      expect(
        Object.keys(expected).filter((file) => actual[file] !== expected[file]),
      ).toEqual([]);
    },
  );
});

describe('the shipped packages', () => {
  const lib = path.join(COMPILER_PKG, 'lib');
  const shipped = (name) => fs.readFileSync(path.join(lib, name), 'utf8');

  test('are the exact pins, and no pin is a dependency of an application', () => {
    const { packages, pinned } = targets.dataPackages();
    expect(pinned).toBe(true);
    const source = shipped('target-browserslist.cjs');
    for (const [name, version] of Object.entries(DATA)) {
      expect(manifest.devDependencies[name]).toBe(version);
      expect(manifest.dependencies).not.toHaveProperty([name]);
      expect(source).toContain(`//   ${name} ${version} (`);
      if (name !== 'node-releases')
        expect(packages[name].version).toBe(version);
    }
  });

  test('are the bytes of the installed packages', () => {
    const captured = compiler.captureTargetDataPackages();
    const identity = JSON.parse(shipped('target-packages.v1.json'));
    expect(Object.keys(identity)).toEqual(Object.keys(targets.DATA_PINS));
    const source = shipped('target-browserslist.cjs');
    for (const [name, files] of Object.entries(identity)) {
      expect(Object.keys(captured[name])).toEqual(Object.keys(files));
      for (const [file, text] of Object.entries(files)) {
        const bytes = fs.readFileSync(path.join(installed(name), file));
        expect(Buffer.from(text).equals(bytes)).toBe(true);
        expect(captured[name][file]).toBe(bytes.toString('base64'));
        // What identifies the data is what runs.
        if (file !== 'package.json')
          expect(source).toContain(
            `"${name}/${file}": function (module, exports, require) {\n${text}\n}`,
          );
      }
    }
  });

  test('answer as the installed Browserslist, for each region and feature', () => {
    const code = `
      const fs = require('fs');
      const path = require('path');
      const own = require(${JSON.stringify(path.join(lib, 'target-browserslist.cjs'))})('browserslist');
      const installed = require(${JSON.stringify(installed('browserslist'))});
      const caniuse = ${JSON.stringify(installed('caniuse-lite'))};
      const names = (directory) => fs.readdirSync(path.join(caniuse, 'data', directory)).map((file) => file.slice(0, -3));
      const queries = [
        'defaults', 'dead', 'last 3 versions', 'baseline widely available on 2024-06-01', 'node >= 18', 'electron > 30',
        ...names('regions').map((name) => 'cover 90% in ' + name),
        ...names('features').map((name) => 'supports ' + name),
      ];
      const answer = (run, query) => {
        try { return run(query, { stats: {}, config: false }).join(); } catch (error) { return error.message; }
      };
      const differ = queries.filter((query) => answer(own, query) !== answer(installed, query));
      const empty = queries.filter((query) => /Unknown|target data/.test(answer(own, query)));
      process.stdout.write(JSON.stringify({ total: queries.length, differ, empty, unknown: answer(own, 'supports no-such-feature') }));
    `;
    const child = spawnSync(process.execPath, ['-e', code], {
      encoding: 'utf8',
      env: { ...process.env, BROWSERSLIST_IGNORE_OLD_DATA: '1' },
    });
    expect(child.stderr).toBe('');
    const result = JSON.parse(child.stdout);
    expect(result.total).toBeGreaterThan(800);
    expect(result).toMatchObject({
      differ: [],
      empty: [],
      unknown: 'Unknown feature name `no-such-feature`.',
    });
  });

  test('come with the licence text of each package', () => {
    const attributions = fs.readFileSync(
      path.join(COMPILER_PKG, 'ATTRIBUTIONS.md'),
      'utf8',
    );
    for (const [name, version] of Object.entries(DATA)) {
      const directory = installed(name);
      const licence = fs
        .readdirSync(directory)
        .find((file) => /^licen[cs]e(?:\.|$)/i.test(file));
      const text = fs.readFileSync(path.join(directory, licence), 'utf8');
      const copies = fs
        .readdirSync(path.join(COMPILER_PKG, 'LICENSES'))
        .filter((file) => file.startsWith(`${name.toUpperCase()}-`));
      expect(copies).toHaveLength(1);
      for (const root of [COMPILER_PKG, REPO])
        expect(
          fs.readFileSync(path.join(root, 'LICENSES', copies[0]), 'utf8'),
        ).toBe(text);
      expect(attributions).toContain(`\`${name}\` ${version}`);
      expect(attributions).toContain(`LICENSES/${copies[0]}`);
    }
  });
});

test('the check of a candidate refuses each changed byte of the data', () => {
  const input = {
    profiles: ['project:app'],
    define: { app: { query: 'chrome 140' } },
  };
  const resolution = targets.resolveTargets(input);
  const { digest } = resolution.record;
  const captured = compiler.captureTargetDataPackages();
  const verify = (data) =>
    compiler.verifyTargetProjection(resolution, input, data, digest);
  expect(verify(captured).record.digest).toBe(digest);
  let files = 0;
  for (const [name, entries] of Object.entries(captured)) {
    for (const [file, base64] of Object.entries(entries)) {
      const bytes = Buffer.from(base64, 'base64');
      // A space after the text keeps the JSON of a manifest valid.
      const changed = Buffer.concat([bytes, Buffer.from(' ')]);
      expect(() =>
        verify({
          ...captured,
          [name]: { ...entries, [file]: changed.toString('base64') },
        }),
      ).toThrow('Target projection does not match the owner revision');
      files += 1;
    }
  }
  expect(files).toBe(11);
});
