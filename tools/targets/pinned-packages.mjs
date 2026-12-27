/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The target data that the compiler ships (#425).
//
// Browserslist loads its data packages from its own neighbours in
// `node_modules`, so an installation decides which data it reads. The compiler
// build therefore copies Browserslist and the files that it loads into `lib`:
//
//   target-packages.v1.json          the files that identify the data
//   target-browserslist.cjs          Browserslist with the files it requires
//   target-browserslist-tables.cjs   caniuse-lite features and regions, which
//                                    only `supports` and region queries read
//
// The text of each file is the text of the installed package. The build stops
// when an installed package is not the exact pin of `devDependencies`.

import fs from 'node:fs';
import path from 'node:path';
import { builtinModules, createRequire } from 'node:module';

export const PACKAGES_FILE = 'target-packages.v1.json';
export const BROWSERSLIST_FILE = 'target-browserslist.cjs';
export const TABLES_FILE = 'target-browserslist-tables.cjs';

const TABLE_DIRECTORIES = ['data/features', 'data/regions'];

// The calls of `require` without a literal, in the pinned Browserslist: a
// shareable configuration, a statistics file (both refused as ambient queries),
// a region and a feature. Another count means that an update loads something
// else, which somebody has to read first.
const COMPUTED_REQUIRES = { 'browserslist/node.js': 4 };

function packageAt(file) {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const manifest = path.join(dir, 'package.json');
    if (fs.existsSync(manifest)) {
      const { name, version, license } = JSON.parse(
        fs.readFileSync(manifest, 'utf8'),
      );
      if (name != null) return { dir, name, version, license };
    }
    if (dir === path.dirname(dir)) throw new Error(`No package owns ${file}`);
  }
}

function wrapped(id, text) {
  const body = id.endsWith('.json') ? `module.exports = ${text}` : text;
  return `${JSON.stringify(id)}: function (module, exports, require) {\n${body}\n}`;
}

const NOTICE =
  '// Unmodified files of the packages below. Built by tools/targets/pinned-packages.mjs;\n' +
  '// the licence texts are in the LICENSES directory of this package.\n';

/** The three files, by name, from the packages that `compilerDir` resolves. */
export function pinnedPackageFiles(compilerDir) {
  const { devDependencies } = JSON.parse(
    fs.readFileSync(path.join(compilerDir, 'package.json'), 'utf8'),
  );
  const identityFiles = JSON.parse(
    fs.readFileSync(
      path.join(compilerDir, 'src/targets/data/identity-files.v1.json'),
      'utf8',
    ),
  );
  const packages = new Map();
  const modules = new Map();
  const links = {};

  function visit(file) {
    const owner = packageAt(file);
    const { dir, name, version } = owner;
    if (!packages.has(name)) {
      if (devDependencies[name] !== version)
        throw new Error(
          `${name} ${version} is installed; the compiler pins ${devDependencies[name]}`,
        );
      packages.set(name, owner);
    } else if (packages.get(name).dir !== dir) {
      throw new Error(`${name} is installed twice in the target data`);
    }
    const id = `${name}/${path.relative(dir, file).split(path.sep).join('/')}`;
    if (modules.has(id)) return id;
    const text = fs.readFileSync(file, 'utf8');
    modules.set(id, text);
    if (id.endsWith('.json')) return id;
    const requires = [
      ...text.matchAll(/\brequire\(\s*(?:(['"])([^'"]*)\1\s*\))?/g),
    ];
    const computed = requires.filter(([, , request]) => request == null).length;
    if (computed !== (COMPUTED_REQUIRES[id] ?? 0))
      throw new Error(`${id} has ${computed} computed calls of require`);
    const resolve = createRequire(file).resolve;
    const own = {};
    for (const [, , request] of requires) {
      if (request == null) continue;
      own[request] = builtinModules.includes(request.replace(/^node:/, ''))
        ? `node:${request.replace(/^node:/, '')}`
        : visit(resolve(request));
    }
    if (Object.keys(own).length > 0) links[id] = own;
    return id;
  }

  const entry = createRequire(path.join(compilerDir, 'package.json')).resolve(
    'browserslist',
  );
  const root = visit(entry);
  links[''] = {
    browserslist: root,
    'baseline-browser-mapping': links[root]['baseline-browser-mapping'],
  };

  const tables = [];
  const caniuse = packages.get('caniuse-lite').dir;
  for (const directory of TABLE_DIRECTORIES) {
    for (const file of fs.readdirSync(path.join(caniuse, directory)).sort()) {
      tables.push([
        `caniuse-lite/${directory}/${file}`,
        fs.readFileSync(path.join(caniuse, directory, file), 'utf8'),
      ]);
    }
  }

  const contents = [...packages.values()]
    .map(
      ({ name, version, license }) => `//   ${name} ${version} (${license})\n`,
    )
    .sort()
    .join('');
  const factories = (entries) =>
    entries.map(([id, text]) => wrapped(id, text)).join(',\n');
  const identity = Object.fromEntries(
    Object.entries(identityFiles).map(([name, files]) => [
      name,
      Object.fromEntries(
        files.map((file) => [
          file,
          fs.readFileSync(path.join(packages.get(name).dir, file), 'utf8'),
        ]),
      ),
    ]),
  );

  const files = {
    [PACKAGES_FILE]: `${JSON.stringify(identity)}\n`,
    [BROWSERSLIST_FILE]: `${NOTICE}${contents}
const files = {
${factories([...modules])}
};
const links = ${JSON.stringify(links, null, 2)};
const loaded = new Map();
let tables;

// Nothing is resolved from node_modules: a request is a file above, a table
// next to this file or a module of Node.
function load(from, request) {
  const linked = Object.hasOwn(links, from) ? links[from] : {};
  const id = Object.hasOwn(linked, request) ? linked[request] : request;
  if (id.startsWith('node:')) return require(id);
  if (loaded.has(id)) return loaded.get(id).exports;
  const source = Object.hasOwn(files, id)
    ? files
    : (tables ??= require('./${TABLES_FILE}'));
  if (!Object.hasOwn(source, id))
    throw new Error('Not in the target data of the compiler: ' + id);
  const module = { exports: {} };
  loaded.set(id, module);
  source[id].call(module.exports, module, module.exports, (next) => load(id, next));
  return module.exports;
}

module.exports = (name) => load('', name);
`,
    [TABLES_FILE]: `${NOTICE}//   caniuse-lite ${packages.get('caniuse-lite').version} (${packages.get('caniuse-lite').license})

module.exports = {
${factories(tables)}
};
`,
  };
  for (const [name, text] of Object.entries(files)) {
    // One-byte sources, as for every published bundle.
    if (/[^\0-\x7f]/.test(text)) throw new Error(`${name} is not ASCII`);
  }
  return files;
}
