/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Archives, installation and builds of the migration, outside the repository.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, '../../..');
export const PACKAGES = ['compiler', 'core', 'vite'];
export const APP_FILES = [
  'design.pages.js',
  'design.pandamstyle.config.js',
  'package.json',
  'prerender.mjs',
  'server.mjs',
  'src',
  'vite.config.js',
];
/** The image that `svg-media` shows and the definition masks with. */
export const MEDIA = path.join(here, '../corpus/fixtures/svg-media/media.svg');
export const sha256 = (data) =>
  crypto.createHash('sha256').update(data).digest('hex');
const ESC = String.fromCharCode(27);
const plain = (text) =>
  text.replaceAll(new RegExp(`${ESC}\\[[0-9;]*m`, 'g'), '');

/** Runs a command to its end; never throws on a nonzero status. */
export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: 'pipe' });
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output: plain(output) }));
  });
}

export async function must(command, args, options) {
  const result = await run(command, args, options);
  if (result.code !== 0)
    throw new Error(
      `${command} ${args.join(' ')}: exit ${result.code}\n${result.output}`,
    );
  return result;
}

/** Runs `task` over `items`, at most `width` at a time, in input order. */
export async function pool(items, width, task) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await task(items[i], i);
      }
    }),
  );
  return results;
}

/**
 * Packs the six candidate archives, or finds the ones of an earlier run or of
 * `npm pack`.
 */
export async function candidateArchives(work, given) {
  const out = given ?? path.join(work, 'candidate');
  if (given == null)
    await must(
      process.execPath,
      ['tools/pms/package-qualification.js', '--candidate-archives', out],
      { cwd: repo },
    );
  const directory = fs
    .readdirSync(out)
    .find((name) => name.startsWith('archives-'));
  return { directory: path.join(out, directory ?? '') };
}

export function copyApp(target) {
  fs.mkdirSync(target, { recursive: true });
  for (const name of APP_FILES)
    fs.cpSync(path.join(here, name), path.join(target, name), {
      recursive: true,
    });
  // The image of the reference page, which stays in one place.
  fs.mkdirSync(path.join(target, 'public'));
  fs.copyFileSync(MEDIA, path.join(target, 'public/media.svg'));
}

/** Installs the application from the archives and checks what is installed. */
export async function install(app, archiveDir) {
  copyApp(app);
  const files = Object.fromEntries(
    PACKAGES.map((name) => [
      name,
      path.join(
        archiveDir,
        fs
          .readdirSync(archiveDir)
          .find((f) => f.startsWith(`pandamstyle-${name}-`)),
      ),
    ]),
  );
  await must(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      ...Object.values(files),
    ],
    { cwd: app },
  );
  const lock = JSON.parse(
    fs.readFileSync(path.join(app, 'package-lock.json'), 'utf8'),
  );
  return Object.fromEntries(
    PACKAGES.map((name) => {
      const key = `node_modules/@pandamstyle/${name}`;
      const bytes = fs.readFileSync(files[name]);
      const integrity = `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`;
      const real = fs.realpathSync(path.join(app, key));
      if (
        lock.packages[key].integrity !== integrity ||
        real.startsWith(repo + path.sep)
      )
        throw new Error(`${key} is not the packed archive`);
      return [
        `@pandamstyle/${name}`,
        { file: path.basename(files[name]), sha256: sha256(bytes), integrity },
      ];
    }),
  );
}

/** Applies `{ file, from, to }` edits. A string `from` occurs exactly once. */
export function applyEdits(root, edits) {
  for (const { file, from, to } of edits) {
    const target = path.join(root, file);
    const text = fs.readFileSync(target, 'utf8');
    const found = text.split(from).length - 1;
    if (found === 0 || (typeof from === 'string' && found > 1))
      throw new Error(`${file}: ${found} of ${String(from)}`);
    fs.writeFileSync(
      target,
      text.replace(from, () => to),
    );
  }
}

/** A second copy of the application over the same installed packages. */
export function variant(app, target, edits = [], files = {}) {
  fs.rmSync(target, { recursive: true, force: true });
  copyApp(target);
  fs.symlinkSync(
    path.join(app, 'node_modules'),
    path.join(target, 'node_modules'),
  );
  applyEdits(target, edits);
  for (const [file, text] of Object.entries(files))
    fs.writeFileSync(path.join(target, file), text);
  return target;
}

/**
 * Replaces the definition by itself without one of its entries, which can be an
 * approved value of a list.
 */
export function withdraw(root, keys) {
  const file = path.join(root, 'design.pandamstyle.config.js');
  fs.renameSync(file, path.join(root, 'design.whole.js'));
  const parent = keys
    .slice(0, -1)
    .map((key) => `[${JSON.stringify(key)}]`)
    .join('');
  const last = JSON.stringify(keys.at(-1));
  fs.writeFileSync(
    file,
    `import definition from './design.whole.js';
const parent = definition${parent};
const at = Array.isArray(parent) ? parent.indexOf(${last}) : ${last};
if (parent[at] == null) throw new Error('not declared');
if (Array.isArray(parent)) parent.splice(at, 1);
else delete parent[at];
export default definition;
`,
  );
}

/**
 * One clean build; the diagnostics of a refused one are in `messages`. The
 * `development` one has the React that reports each hydration mismatch.
 */
export async function build(root, development = false) {
  const env = development
    ? { ...process.env, NODE_ENV: 'development' }
    : process.env;
  const mode = development ? ['--mode', 'development'] : [];
  for (const name of ['dist', 'dist-server', '.pandamstyle'])
    fs.rmSync(path.join(root, name), { recursive: true, force: true });
  const vite = path.join(root, 'node_modules/vite/bin/vite.js');
  let result = await run(process.execPath, [vite, 'build', '--app', ...mode], {
    cwd: root,
    env,
  });
  if (result.code === 0)
    result = await run(process.execPath, ['prerender.mjs'], {
      cwd: root,
      env,
    });
  return {
    code: result.code,
    messages: result.output
      .split('\n')
      .filter((line) => /PMS_[A-Z_]+|not declared/.test(line))
      .map((line) =>
        line
          .replaceAll(fs.realpathSync(root), '<app>')
          .replaceAll(root, '<app>')
          .replace(/^Pms\w*Error: /, ''),
      ),
    output: result.output,
  };
}

/** Every generated file of a build, as `path -> sha256`. */
export function generated(root) {
  const base = path.join(root, '.pandamstyle');
  const out = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else out[path.relative(base, file)] = sha256(fs.readFileSync(file));
    }
  };
  walk(base);
  return out;
}
