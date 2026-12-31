/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.2 (#583): what each announced host does, from the archives, with the
// project of host-pages.mjs when its definition or one page changes:
//
// - the identity of the package of the definition is the one that is installed;
// - a page with the references of two design systems is refused;
// - a component file of a format that the compiler cannot read is named.
//
// Each step is one build.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const replaceOne = (text, from, to) => {
  assert.equal(text.split(from).length, 2, `one place in the text: ${from}`);
  return text.replace(from, () => to);
};

const extra = (design, { before = '', props = '' }) =>
  `import { create, props, token } from '../.pandamstyle/${design}';
${before}
const styles = create({ extra: { paddingLeft: token('spacing.extra') } });
export default function Extra() { return <p id="extra" {...props(styles.extra${props})}>extra</p>; }
`;

/** Another version of the package. */
function deliver(host, files) {
  const brand = 'design/node_modules/@acme/brand/';
  host.write(
    `${brand}package.json`,
    replaceOne(files[`${brand}package.json`], '"1.0.0"', '"1.1.0"'),
  );
  host.write(
    `${brand}index.js`,
    replaceOne(files[`${brand}index.js`], '#0055ff', '#0055fe'),
  );
}

const identityOf = (host) => {
  const [manifest, report] = ['manifest.json', 'build-report.json'].map(
    (file) =>
      JSON.parse(
        fs.readFileSync(path.join(host.root, '.pandamstyle', file), 'utf8'),
      ).packages,
  );
  assert.deepEqual(report, manifest, 'the report names other packages');
  return manifest;
};

/** The package that is installed, by its name, its version and its content. */
export function packageIdentity(host) {
  const [{ digest, ...identity }, ...others] = identityOf(host);
  const installed = JSON.parse(
    fs.readFileSync(
      path.join(host.root, 'design/node_modules/@acme/brand/package.json'),
      'utf8',
    ),
  );
  assert.deepEqual(others, []);
  assert.deepEqual(identity, {
    prefix: 'brand',
    name: installed.name,
    version: installed.version,
  });
  assert.match(digest, /^(?:sha256:)?[0-9a-f]{16,64}$/);
  return { ...identity, digest };
}

/** What the host says of a build that it must refuse. */
async function refusalOf(host) {
  try {
    await host.build();
  } catch (error) {
    return String(error?.message ?? error);
  }
  throw new assert.AssertionError({ message: `${host.name} accepts the page` });
}

// Runs in the project: the installed compiler publishes a second design system.
const SECOND = `import { createProjectSession } from '@pandamstyle/compiler';
import { token } from '@pandamstyle/compiler/config';
const session = createProjectSession({
  projectId: 'second-system',
  rootDir: new URL('./second', import.meta.url).pathname,
  roots: ['src'],
  outDir: 'generated',
  designSystemFile: 'design.js',
  definition: {
    systemId: 'second@1',
    tokens: { colors: { ink: { value: '#123456' } } },
    recipes: { tag: { base: { color: token('colors.ink') } } },
  },
});
const { revision } = await session.initialize();
const { ok, diagnostics } = await session.validate(revision);
if (!ok) throw new Error(JSON.stringify(diagnostics));
await session.compile(revision);
await session.close();
`;
// Code that no compiler of the project reads: only `props()` can refuse it.
const AT_RUN_TIME = (design) => `import assert from 'node:assert/strict';
import { props, recipes } from './.pandamstyle/${design}';
import { recipes as others } from './second/generated/design.js';
for (const one of [recipes.button(), others.tag()]) assert.ok(props(one).className);
assert.throws(() => props(recipes.button(), others.tag()), /different design systems/);
`;

/** Runs a module in the project, with its installed packages. */
function runIn(host, name, text) {
  host.write(name, text);
  const { status, stderr } = spawnSync(process.execPath, [name], {
    cwd: host.root,
    encoding: 'utf8',
  });
  assert.equal(status, 0, stderr);
}

const FORMATS = ['vue', 'svelte', 'astro', 'mdx'];
const named = (text, format) =>
  text.includes('PMS_UNSUPPORTED_FEATURE') &&
  text.includes(`src/View.${format} is a`) &&
  text.includes('.js, .jsx, .mjs, .cjs, .ts, .tsx');

/**
 * The steps, after the ones of `qualifyHostPages`. `files` are those of the
 * project and `reset` writes them again. `row` writes a line of the report.
 */
export async function qualifyContracts({ host, files, reset, row }) {
  const before = packageIdentity(host);
  let started = performance.now();
  reset();
  deliver(host, files);
  await host.build();
  const identity = packageIdentity(host);
  // The identity is the one of the installed package, not a constant.
  assert.equal(identity.version, '1.1.0');
  assert.notEqual(identity.digest, before.digest);
  row('another version of the package', started, { package: identity });

  started = performance.now();
  reset();
  host.write('second/src/index.js', 'export {};\n');
  runIn(host, 'second.mjs', SECOND);
  runIn(host, 'two-systems.mjs', AT_RUN_TIME(host.design));
  host.write(
    'src/Extra.jsx',
    extra(host.design, {
      before:
        "import { recipes as others } from '../second/generated/design.js';",
      props: ', others.tag()',
    }),
  );
  const mixed = await refusalOf(host);
  for (const part of [
    'PMS_GENERATED_ARTIFACT_MISMATCH',
    'second/generated/design.js',
    'src/Extra.jsx',
  ])
    assert.ok(mixed.includes(part), `${host.name}: no ${part} in ${mixed}`);
  row('a page with two design systems is refused', started);

  started = performance.now();
  reset();
  for (const format of FORMATS)
    host.write(
      `src/View.${format}`,
      `<script>\nimport { props } from '../.pandamstyle/${host.design}';\n</script>\n\n# {title}\n\n<p {...props()}>{{ text }}</p>\n`,
    );
  // A bundler can stop at the first file, so each build imports the others.
  let left = FORMATS;
  while (left.length > 0) {
    host.write(
      'src/Extra.jsx',
      extra(host.design, {
        before: left.map((format) => `import './View.${format}';`).join('\n'),
      }),
    );
    const text = await refusalOf(host);
    const next = left.filter((format) => !named(text, format));
    assert.ok(next.length < left.length, `${host.name}: ${text}`);
    left = next;
  }
  row('a file of another format is named', started);
  reset();
}
