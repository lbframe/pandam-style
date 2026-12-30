/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.3 (#70): the two packages of `design-packages/`, evaluated from their
 * bytes, and a project that uses them from its own directory.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('@babel/core');
const {
  auditDirOf,
  auditStateOf,
  fingerprint,
  loadCompiler,
} = require('./session-helpers');

const compiler = loadCompiler();
const { token } = compiler;
const PACKAGES = path.join(__dirname, 'design-packages');
const CONFIG = '@pandamstyle/compiler/config';

/**
 * The exports of an ES module, from the bytes that are there now, with what it
 * imports by a relative path or from its own `node_modules`. Jest loads no ES
 * module.
 */
function evaluate(file, seen = new Map()) {
  const real = fs.realpathSync(file);
  if (seen.has(real)) return seen.get(real);
  const source = fs
    .readFileSync(real, 'utf8')
    .replaceAll('import.meta.url', JSON.stringify(pathToFileURL(real).href));
  const { code } = babel.transformSync(source, {
    filename: real,
    babelrc: false,
    configFile: false,
    plugins: [require('@babel/plugin-transform-modules-commonjs')],
  });
  const module_ = { exports: {} };
  seen.set(real, module_.exports);
  const load = (name) =>
    name === CONFIG
      ? { token, definePackage: (input) => input }
      : evaluate(
          name.startsWith('.')
            ? path.resolve(path.dirname(real), name)
            : path.join(path.dirname(real), 'node_modules', name, 'index.js'),
          seen,
        );
  // eslint-disable-next-line no-new-func
  new Function('require', 'module', 'exports', code)(
    load,
    module_,
    module_.exports,
  );
  return module_.exports;
}

const packageAt = (directory) =>
  evaluate(path.join(directory, 'index.js')).default;

/** What the project says about the two packages. */
const APPROVED = {
  approvedResources: ['brand.inter', 'brand.logo', 'brand.unused'],
  propertyDomains: { isolation: { values: ['isolate'] } },
};
const PAGE = `import { create, props, recipes, token } from '../generated/design.pandamstyle';
const s = create({ a: { color: token('colors.brand.accent') } });
export const a = props(recipes['brand.button']({ size: 'md' }), s.a);
export const b = props(recipes['ui.card']().root);
export const c = props(recipes['ui.button']());
`;

const created = [];
function directory(name = 'pms-packages-') {
  const made = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
  created.push(made);
  return made;
}
const removeAll = () => {
  for (const made of created.splice(0))
    fs.rmSync(made, { recursive: true, force: true });
};

/** Puts a package below `root`: installed, or a source of the workspace. */
function place(root, name, { workspace = false } = {}) {
  const target = path.join(
    root,
    ...(workspace ? ['libs'] : ['node_modules', '@acme']),
    name,
  );
  fs.cpSync(path.join(PACKAGES, name), target, { recursive: true });
  return target;
}

/**
 * A project in a directory of its own, with the harness of
 * `session-helpers.js`. `define({ brand, ui })` gives its definition.
 */
function openPackages(
  define = (packages) => ({ systemId: 'app', packages, ...APPROVED }),
  { workspace = false, page = PAGE, options = {} } = {},
) {
  const root = directory();
  const project = path.join(root, 'app');
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });
  const at = Object.fromEntries(
    ['brand', 'ui'].map((name) => [name, place(root, name, { workspace })]),
  );
  fs.writeFileSync(path.join(project, 'src/page.js'), page);
  const outDir = path.join(project, 'generated');
  const read = () =>
    define(
      Object.fromEntries(
        Object.entries(at).map(([name, where]) => [name, packageAt(where)]),
      ),
    );
  let definition = read();
  const config = {
    rootDir: project,
    definitionFile: path.join(project, 'design.js'),
    roots: [path.join(project, 'src')],
    outDir,
    ...options,
  };
  const session = compiler.createProjectSession({
    ...config,
    trackRevisions: true,
    definition,
  });
  return {
    root,
    project,
    at,
    outDir,
    session,
    config,
    reload: () => (definition = read()),
    define(next) {
      definition = next;
      return definition;
    },
    revise(changes = {}) {
      session.applyChanges(changes);
      const validation = session.validate();
      if (validation.ok) session.compile();
      return validation;
    },
    full: () => compiler.buildProject({ ...config, definition }),
    auditState() {
      const request = session.requestFullAudit({});
      return auditStateOf(outDir, {
        coveragePath: request.path,
        revisionId: request.revisionId,
      });
    },
    fullAuditState: () =>
      auditStateOf(outDir, { auditDir: auditDirOf(outDir) }),
    published: () => fingerprint(outDir),
    read: (file) => fs.readFileSync(path.join(outDir, file), 'utf8'),
    /** Every file of the output, as one text by name. */
    outputs() {
      const out = {};
      for (const file of fs.readdirSync(outDir, { recursive: true }).sort()) {
        const target = path.join(outDir, file);
        if (fs.statSync(target).isFile())
          out[file] = fs.readFileSync(target, 'latin1');
      }
      return out;
    },
  };
}

module.exports = {
  APPROVED,
  PACKAGES,
  PAGE,
  directory,
  evaluate,
  openPackages,
  packageAt,
  place,
  removeAll,
};
