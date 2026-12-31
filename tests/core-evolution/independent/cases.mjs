/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The four cases of the independent migrations (CE-14.3), and what a folder of
// a case holds. See docs/research/ce-14.3-independent-migrations.md.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixtureOf } from '../migration/check-record.mjs';
import { repo, sha256 } from '../migration/build.mjs';
import { digestOf, recordInputs } from '../migration/inputs.mjs';
import { PAGES } from '../migration/pages.mjs';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFINITION = 'design.pandamstyle.config.js';
/** What an agent reads and uses. `core` is what the generated module imports. */
export const INSTALLED = ['agent', 'compiler', 'core', 'vite'];

export const CASES = {
  notices: { definition: null },
  'data-grid': { definition: null },
  'component-library': { definition: 'component-library.js' },
  content: {
    definition: 'content.js',
    // The definition has no gradient. The right page is the reference without it.
    gap: {
      selector: '.hero',
      element: 'hero',
      property: 'background-image',
      css: '.hero { background-image: none; }',
      // How a report can name it.
      named: /background-?image|gradient/i,
    },
  },
};

/** The page of the corpus with its fixture, as the judge of #83 takes it. */
export function contextOf(name) {
  if (CASES[name] == null)
    throw new Error(`${name} is not one of ${Object.keys(CASES).join(', ')}`);
  const spec = PAGES.find((one) => one.page === name);
  return { ...spec, fixture: fixtureOf(spec), profile: 'web' };
}

const HEADER = /^\/\*\*\n(?: \*.*\n)+? \*\/\n+/;
const read = (file) => fs.readFileSync(file, 'utf8');

/**
 * Every file of a folder before its packages are installed, as `path -> text`.
 * `runner` is a command of the machine that each build goes through.
 */
export function filesOf(name, runner) {
  const { definition } = CASES[name];
  const { fixture } = contextOf(name);
  const values = {
    case: name,
    title: /<title>(.*)<\/title>/.exec(
      read(path.join(repo, fixture.inputs[0].path)),
    )[1],
    files: [
      ...(definition == null
        ? [`- \`${DEFINITION}\`: the design system, which you write`]
        : []),
      '- the files of `src/`, except `src/render.jsx` and `src/client.js`',
    ].join('\n'),
    closed:
      definition == null
        ? ''
        : ` The design system, \`${DEFINITION}\`, belongs to another team and is closed.`,
    runner:
      runner == null
        ? ''
        : ` Run each command that builds, checks or serves through\n\`${runner}\`, for example \`${runner} npm run build\`.`,
  };
  const out = {};
  const kit = path.join(here, 'kit');
  for (const entry of fs.readdirSync(kit, {
    withFileTypes: true,
    recursive: true,
  }))
    if (entry.isFile()) {
      const file = path.join(entry.parentPath, entry.name);
      out[path.relative(kit, file)] = read(file)
        .replace(HEADER, '')
        .replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
    }
  for (const input of fixture.inputs)
    out[`reference/${path.basename(input.path)}`] = read(
      path.join(repo, input.path),
    );
  if (definition != null)
    out[DEFINITION] = read(path.join(here, 'definitions', definition)).replace(
      HEADER,
      '',
    );
  return out;
}

// ---------------------------------------------------------------------------
// The boundary.

/** What a build writes, the state of the compiler beside its output included. */
export const OUTPUT =
  /^(dist|dist-server|\.pandamstyle)\/|^\.\.pandamstyle\.pms-/;
/** Temporary files, of any kind. */
export const SCRATCH = /^scratch\//;
const CLOSED = ['src/render.jsx', 'src/client.js'];

export const mayChange = (name, file) =>
  OUTPUT.test(file) ||
  SCRATCH.test(file) ||
  file === 'REPORT.md' ||
  (file.startsWith('src/') && !CLOSED.includes(file)) ||
  (file === DEFINITION && CASES[name].definition == null);

function walk(root, directory = '') {
  return fs
    .readdirSync(path.join(root, directory), { withFileTypes: true })
    .flatMap((entry) => {
      const file = path.posix.join(directory, entry.name);
      return entry.isDirectory() ? walk(root, file) : [file];
    })
    .sort();
}

const digest = (file) => {
  const stat = fs.lstatSync(file);
  return sha256(
    stat.isSymbolicLink()
      ? `-> ${fs.readlinkSync(file)}`
      : fs.readFileSync(file),
  );
};

/** Each installed package with one digest of its files. */
function packagesOf(root) {
  const modules = path.join(root, 'node_modules');
  const names = fs
    .readdirSync(modules)
    // The caches of Vite are not a package.
    .filter((name) => !/^\.vite/.test(name))
    .flatMap((name) =>
      name.startsWith('@')
        ? fs
            .readdirSync(path.join(modules, name))
            .map((one) => `${name}/${one}`)
        : [name],
    );
  return Object.fromEntries(
    names.sort().map((name) => {
      const at = path.join(modules, name);
      if (!fs.lstatSync(at).isDirectory()) return [name, digest(at)];
      return [
        name,
        sha256(
          walk(at)
            .map((file) => `${file} ${digest(path.join(at, file))}`)
            .join('\n'),
        ),
      ];
    }),
  );
}

/** The state of a folder: its own files, and its packages. */
export const snapshot = (root) => ({
  files: Object.fromEntries(
    fs
      .readdirSync(root)
      .filter((name) => name !== 'node_modules')
      .flatMap((name) =>
        fs.lstatSync(path.join(root, name)).isDirectory()
          ? walk(root, name)
          : [name],
      )
      .sort()
      .map((file) => [file, digest(path.join(root, file))]),
  ),
  packages: packagesOf(root),
});

/** The names whose digest is not the same in both. */
export const changedIn = (before, after) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => before[name] !== after[name])
    .sort();

/** One digest of what the judge of a folder depends on, that of #83 included. */
export const inputsDigest = () =>
  sha256(
    [
      digestOf(recordInputs()),
      ...walk(here)
        .filter(
          (file) => !/^(records\/|record\.mjs$|transcript\.mjs$)/.test(file),
        )
        .map((file) => `${file} ${digest(path.join(here, file))}`),
    ].join('\n'),
  );
