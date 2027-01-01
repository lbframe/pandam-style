/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const babel = require('@babel/core');
const { emptyMutation, openAgentProject } = require('./agent-helpers');
const { openDiscoveryFixture } = require('./discovery-fixture');
const {
  registerServiceOwnedGeneratedArtifact,
  resolveDesignSystemModule,
  setModuleOverlay,
} = require('../../src/project/graph/resolution');

const GENERATED = '../generated/design.pandamstyle';
const FROM = `from '${GENERATED}';`;
const ALL = ['pattern', 'recipe', 'theme', 'token'];
const ENTITIES = {
  token: { token: 'spacing.sm' },
  recipe: { recipe: 'button' },
  theme: { theme: 'dark' },
  pattern: { pattern: 'stack' },
};
const VENDOR = "export * from 'vendor-x';";
const RELAY = `export * ${FROM}`;
/** r0 forwards r1, and so on up to the last file, which holds `last`. */
const chain = (length, last, forward = '*') =>
  Object.fromEntries(
    Array.from({ length: length + 1 }, (_, i) => [
      `r${i}.js`,
      i === length ? last : `export ${forward} from './r${i + 1}';`,
    ]),
  );
const button = {
  base: {},
  variants: { size: { md: {} } },
  defaultVariants: { size: 'md' },
};
const definition = () => ({
  systemId: 'impact-limitations',
  tokens: {
    colors: { ink: { value: '#111111' } },
    spacing: { sm: { value: '4px' } },
  },
  themes: { dark: { colors: { ink: '#eeeeee' } } },
  recipes: { button },
});

const impactOf = async (project, rev, address, page) => {
  const response = await project.dispatch('impact', {
    rev,
    entity: { kind: 'address', address },
    ...(page && { page }),
  });
  expect(response.outcome).toBe('success');
  return response.result;
};

/** The kinds whose impact page states the unresolved-reference limitation. */
async function limitedKinds(project, rev) {
  const limited = [];
  for (const [kind, address] of Object.entries(ENTITIES)) {
    const { completeness, limitations } = await impactOf(project, rev, address);
    if (limitations.length === 0) {
      expect(completeness).toBe('complete');
      continue;
    }
    expect(limitations).toEqual(['unresolved-references']);
    expect(completeness).toBe('partial');
    limited.push(kind);
  }
  return limited.sort();
}

async function expectTooDeep(project, rev) {
  const { diagnostics } = await project.session.validate(rev);
  expect(diagnostics.map(({ rule }) => rule)).toEqual(['coverage.relay-depth']);
  expect(await impactOf(project, rev, ENTITIES.recipe)).toMatchObject({
    completeness: 'partial',
    limitations: ['failed-files'],
  });
}

async function withProject(sources, run) {
  const project = await openDiscoveryFixture(definition(), sources);
  try {
    const rev = await project.revision();
    const validation = await project.session.validate(rev);
    expect(validation.diagnostics ?? []).toEqual([]);
    expect(validation.ok).toBe(true);
    await run(project, rev);
  } finally {
    await project.close();
  }
}

async function revise(project, rev, files, mutation = {}) {
  const changed = [];
  const removed = [];
  for (const [file, content] of Object.entries(files)) {
    if (content == null) removed.push(`src/${file}`);
    else {
      project.write(file, content);
      changed.push(`src/${file}`);
    }
  }
  const { revision } = await project.session.applyChanges({
    ...emptyMutation(rev),
    // Only the declared files are read again.
    mode: 'verified-explicit',
    changed,
    removed,
    ...mutation,
  });
  expect((await project.session.validate(revision)).ok).toBe(true);
  return revision;
}

describe('accepted references that resolve to no entity', () => {
  test.each([
    // recipes
    [
      'destructured recipes',
      ['recipe'],
      `import { recipes } ${FROM}
const { button } = recipes; export const a = button({ size: 'md' });`,
    ],
    [
      'a computed recipe name',
      ['recipe'],
      `import { recipes } ${FROM}
export const a = (n) => recipes[n]({});`,
    ],
    [
      'an optional recipe call',
      ['recipe'],
      `import { recipes } ${FROM}
export const a = recipes.button?.({});`,
    ],
    [
      'a recipe used as a value',
      ['recipe'],
      `import { recipes } ${FROM}
export const a = [recipes.button];`,
    ],
    [
      'an enumerated recipe map',
      ['recipe'],
      `import { recipes } ${FROM}
export const a = Object.values(recipes);`,
    ],
    [
      'a mutable recipe alias',
      ['recipe'],
      `import { recipes } ${FROM}
let r = recipes; export const a = () => r.button({});`,
    ],
    [
      'a recipe used as a JSX element',
      ['recipe'],
      `import { recipes } ${FROM}
export const a = () => <recipes.button />;`,
    ],
    [
      'an unused alias, evaluated all the same',
      ['recipe'],
      `import { recipes } ${FROM}
const variants = recipes.button.variants;`,
    ],
    [
      'one unresolved use of an alias among resolved ones',
      ['recipe'],
      `import { recipes } ${FROM}
const r = recipes; export const a = r.absent; export const b = Object.keys(r);`,
    ],
    // themes
    [
      'destructured themes',
      ['theme'],
      `import { themes } ${FROM}
const { dark } = themes; export const a = [dark];`,
    ],
    [
      'a computed theme name',
      ['theme'],
      `import { themes } ${FROM}
export const a = (n) => themes[n];`,
    ],
    [
      'an enumerated theme map',
      ['theme'],
      `import { themes } ${FROM}
export const a = Object.values(themes);`,
    ],
    [
      'an exported theme map',
      ['theme'],
      `import { themes } ${FROM}
export { themes };`,
    ],
    [
      'a default-exported theme map',
      ['theme'],
      `import { themes } ${FROM}
export default themes;`,
    ],
    // patterns
    [
      'destructured patterns',
      ['pattern'],
      `import { patterns } ${FROM}
const { stack } = patterns; export const a = () => stack({});`,
    ],
    [
      'a pattern used as a value',
      ['pattern'],
      `import { patterns } ${FROM}
export const a = [patterns.stack];`,
    ],
    // tokens
    [
      'token passed as a callback',
      ['token'],
      `import { token } ${FROM}
export const a = () => ['spacing.sm'].map(token);`,
    ],
    [
      'an optional token call',
      ['token'],
      `import { token } ${FROM}
export const a = () => token?.('spacing.sm');`,
    ],
    [
      'an exported token alias',
      ['token'],
      `import { token } ${FROM}
export const tk = token;`,
    ],
    // namespaces and dynamic requests
    [
      'a destructured namespace',
      ALL,
      `import * as ds ${FROM}
const { recipes } = ds; export const a = () => recipes.button({});`,
    ],
    [
      'a computed member of a namespace helper',
      ['recipe'],
      `import * as ds ${FROM}
export const a = (n) => ds.recipes[n]({});`,
    ],
    [
      'require()',
      ALL,
      `export const a = () => require('${GENERATED}').recipes.button({});`,
    ],
    [
      'a dynamic import()',
      ALL,
      `export const a = async () => (await import('${GENERATED}')).themes;`,
    ],
  ])('%s', (_name, kinds, source) =>
    withProject({ 'page.tsx': source }, async (project, rev) => {
      expect(await limitedKinds(project, rev)).toEqual(kinds);
    }),
  );

  test('a dynamic import() of a relay limits the kinds the relay forwards', () =>
    withProject(
      {
        'relay.js': `export { recipes, create } ${FROM}`,
        'page.js': "export const a = () => import('./relay.js');",
      },
      async (project, rev) => {
        expect(await limitedKinds(project, rev)).toEqual(['recipe']);
      },
    ));

  // A relay whose exports the compiler cannot all bind.
  const viaPackage = { 'relay.js': `${RELAY} ${VENDOR}` };
  const readNamespace = `import * as r from './relay';
export const a = r.recipes.button({});`;
  test.each([
    ['a package star', ALL, viaPackage, readNamespace],
    [
      'a package star, read for a theme',
      ALL,
      viaPackage,
      "import * as r from './relay'; export const a = [r.themes.dark];",
    ],
    [
      'a package star, through an alias',
      ALL,
      viaPackage,
      `import * as r from './relay';
const all = r; export const a = all.recipes.button({});`,
    ],
    [
      'a package star, through import()',
      ALL,
      viaPackage,
      "export const a = () => import('./relay');",
    ],
    [
      'a package star, through require()',
      ALL,
      viaPackage,
      "export const a = () => require('./relay').recipes.button({});",
    ],
    [
      'a package star beside a relay of one helper',
      ['recipe'],
      {
        'one.js': `export { recipes, create } ${FROM}`,
        'relay.js': `export * from './one'; ${VENDOR}`,
      },
      readNamespace,
    ],
    [
      'a package star behind a named namespace',
      ALL,
      {
        'inner.js': `${RELAY} ${VENDOR}`,
        'relay.js': "export * as ds from './inner';",
      },
      `import { ds } from './relay';
export const a = ds.recipes.button({});`,
    ],
    [
      'a package star behind a named re-export',
      ALL,
      {
        'inner.js': `${RELAY} ${VENDOR}`,
        'middle.js': "export { recipes } from './inner';",
        'relay.js': "export * from './middle';",
      },
      readNamespace,
    ],
    [
      'a cycle',
      ALL,
      {
        'relay.js': `${RELAY} export * from './b';`,
        'b.js': "export * from './relay';",
      },
      readNamespace,
    ],
    [
      'a cycle, entered from its other end',
      ALL,
      {
        'b.js': `${RELAY} export * from './relay';`,
        'relay.js': "export * from './b';",
      },
      readNamespace,
    ],
    [
      'the depth budget, for import()',
      ALL,
      chain(17, RELAY),
      "export const a = () => import('./r0');",
    ],
    [
      'a copy of a generated module, through import()',
      ALL,
      {
        'copy.js': 'export const __pandamstyle = {};',
        'relay.js': `${RELAY} export * from './copy';`,
      },
      "export const a = () => import('./relay');",
    ],
  ])('a relay with an unknown export set: %s', (_name, kinds, relays, source) =>
    withProject({ ...relays, 'page.js': source }, async (project, rev) => {
      expect(await limitedKinds(project, rev)).toEqual(kinds);
    }),
  );

  // #558: refused, so nothing is left without a limitation.
  test.each([
    ['a named import', '*', "import { recipes } from './r0';"],
    ['a namespace', '*', "import * as r from './r0'; const { recipes } = r;"],
    ['named re-exports', '{ recipes }', "import { recipes } from './r0';"],
  ])('beyond the depth budget, %s is refused', async (_name, forward, head) => {
    const project = await openDiscoveryFixture(definition(), {
      ...chain(17, RELAY, forward),
      'page.js': `${head}\nexport const a = recipes.button({});`,
    });
    try {
      const rev = await project.revision();
      await expectTooDeep(project, rev);
    } finally {
      await project.close();
    }
  });

  const readManifest = 'export const a = manifest.recipes.button.axes.size;';
  test.each([
    ['a named import', {}, `import { manifest } ${FROM} ${readManifest}`],
    [
      'a namespace member',
      {},
      `import * as ds ${FROM}
export const a = ds.manifest.recipes.button.axes.size;`,
    ],
    [
      'a destructured named import',
      {},
      `import { manifest } ${FROM}
const { recipes: { button } } = manifest; export const a = button;`,
    ],
    [
      'a destructured namespace member',
      {},
      `import * as ds ${FROM}
const { recipes: { button } } = ds.manifest; export const a = button;`,
    ],
    [
      'a renamed forwarded import',
      { 'relay.js': `export { manifest as facts } ${FROM}` },
      "import { facts } from './relay'; export const a = facts.themes;",
    ],
    [
      'a forwarded namespace member',
      { 'relay.js': `export { manifest as facts } ${FROM}` },
      "import * as r from './relay'; export const a = r.facts.themes;",
    ],
    [
      'import() of a relay of the manifest only',
      { 'relay.js': `export { manifest } ${FROM}` },
      "export const a = () => import('./relay');",
    ],
  ])('the manifest read through %s', (_name, relays, source) =>
    withProject({ ...relays, 'page.js': source }, async (project, rev) => {
      expect(await limitedKinds(project, rev)).toEqual(ALL);
    }),
  );

  test('a resolved site stays listed beside the limitation', () => {
    const page = `import { recipes } ${FROM}
export const a = recipes.button({});
export const b = Object.keys(recipes);`;
    return withProject({ 'page.js': page }, async (project, rev) => {
      const result = await impactOf(project, rev, ENTITIES.recipe);
      expect(result).toMatchObject({
        completeness: 'partial',
        limitations: ['unresolved-references'],
        page: { total: 1 },
      });
      const [{ region }] = result.page.records;
      expect(page.slice(region.start, region.end)).toBe('recipes.button({})');
    });
  });
});

describe('files with only resolved references stay complete', () => {
  test.each([
    [
      'direct calls, accesses and hoisted tokens',
      `import { create, props, token, recipes, themes, patterns } ${FROM}
const gap = token('spacing.sm');
const styles = create({ a: { padding: gap } });
export const A = ({ size }) => <a {...props(styles.a, themes.dark)}>
  <b {...props(patterns.stack({ gap: token('spacing.sm') }))} />
  <i {...props(recipes.button({ size }))} /></a>;`,
    ],
    [
      'constant aliases, namespaces and casts',
      `import * as ds ${FROM}
const { length } = 'x'; const all = ds.recipes; const pick = all.button;
const dark = ds.themes.dark; const tk = ds.token as typeof ds.token;
export const a = pick({ size: 'md' }); export const b = [dark, dark, length];
export const c = tk('spacing.sm'); export const d = ds.patterns.stack({});`,
    ],
    [
      'names of a namespace outside the helpers',
      `import * as ds ${FROM}
export const a = ds.__pandamstyle; export const b = [ds.create, ds.props];`,
    ],
    [
      'references erased with the types',
      `import { recipes, themes } ${FROM}
import type { token } ${FROM}
export type Size = Parameters<typeof recipes.button>[0];
export type { themes };
export type Tk = typeof token;
export const a = recipes.button({});`,
    ],
    [
      'unused imports and shadowing names',
      `import { recipes, themes } ${FROM}
export const a = (recipes, n) => recipes[n];`,
    ],
    [
      'a dynamic import() of an ordinary module',
      "export const a = () => import('./other.js');",
    ],
    [
      'a forwarding declaration',
      `export { recipes, themes, token, patterns, manifest } ${FROM}`,
    ],
    [
      'a manifest that is unused, shadowed or erased with the types',
      `import { manifest } ${FROM}
import type { manifest as facts } ${FROM}
export type A = typeof manifest; export type B = typeof facts;
export const a = (manifest) => manifest.recipes;`,
    ],
  ])('%s', (_name, source) =>
    withProject(
      { 'page.tsx': source, 'other.js': 'export const x = 1;' },
      async (project, rev) => {
        expect(await limitedKinds(project, rev)).toEqual([]);
      },
    ),
  );
});

describe('relays and modules that hide no design system stay complete', () => {
  const read = `import * as r from './relay';
export const a = [r.recipes, r.Icon]; export const b = () => import('./relay');`;
  test.each([
    ['a package barrel', { 'relay.js': VENDOR }, read],
    [
      'a cycle of ordinary modules',
      {
        'relay.js': "export * from './b'; export const x = 1;",
        'b.js': "export * from './relay';",
      },
      read,
    ],
    [
      'package imports',
      {},
      `import * as v from 'vendor-x'; import { recipes } from 'vendor-x';
export const a = [v.recipes, recipes]; export const b = () => import('vendor-x');`,
    ],
    [
      'data modules',
      { 'data.json': '{ "a": 1 }', 'icon.svg': '<svg/>' },
      `import * as d from './data.json'; import i from './icon.svg';
export const a = [d, i]; export const b = () => import('./data.json');`,
    ],
    [
      'the known names of a relay with a package star',
      {
        'relay.js': `export { recipes } ${FROM} ${VENDOR} export const own = 1;`,
      },
      `import * as r from './relay';
export const a = r.recipes.button({}); export const b = [r.own, r.Icon];`,
    ],
    [
      'a known name of a relay that forwards unknown ones',
      { 'relay.js': `${RELAY} ${VENDOR} export const own = 1;` },
      "import * as r from './relay'; export const a = r.own;",
    ],
    [
      'a known name of a relay beyond the depth budget',
      {
        ...chain(17, RELAY),
        'top.js': "export * from './r0'; export const own = 1;",
      },
      "import { own } from './top'; export const a = own;",
    ],
    [
      'a complete relay with a package name beside the helpers',
      {
        'icons.js': VENDOR,
        'relay.js': `${RELAY} export { Icon } from './icons'; export const own = 1;`,
      },
      `import * as r from './relay';
export const a = r.recipes.button({}); export const b = [r.own, r.Icon];`,
    ],
    [
      'a chain within the depth budget',
      chain(16, RELAY),
      `import { recipes } from './r1'; import * as r from './r2';
export const a = recipes.button({}); export const b = r.recipes.button({});`,
    ],
    [
      'an ambiguous star, which exports no such name',
      {
        'other.js': 'export const recipes = {};',
        'relay.js': `${RELAY} export * from './other';`,
      },
      "import * as r from './relay'; export const a = [r.recipes];",
    ],
  ])('%s', (_name, files, source) =>
    withProject({ ...files, 'page.js': source }, async (project, rev) => {
      expect(await limitedKinds(project, rev)).toEqual([]);
    }),
  );
});

test('a relay of two design systems has an unknown export set', () => {
  // A session owns one generated module, so only the resolver can see two.
  const system = 'export const __pandamstyle = {}; export const';
  const modules = {
    '/two/a.js': `${system} recipes = {};`,
    '/two/b.js': `${system} themes = {};`,
    '/two/relay.js':
      "export { recipes } from './a.js'; export * from './b.js';",
  };
  setModuleOverlay(new Map(Object.entries(modules)));
  try {
    for (const file of ['/two/a.js', '/two/b.js'])
      registerServiceOwnedGeneratedArtifact(file, modules[file]);
    const resolved = resolveDesignSystemModule('/two/page.js', './relay.js');
    expect(resolved.exportsOfRelay).toEqual([]);
    expect(resolved.unknownExports).toEqual([
      {
        exported: null,
        designExports: ['__pandamstyle', 'recipes', 'themes'],
      },
    ]);
  } finally {
    setModuleOverlay(null);
  }
});

test.each([
  [
    'a destructured recipe',
    'button is not a function',
    {},
    `import { recipes } ${FROM}
const { button } = recipes;`,
  ],
  [
    'a recipe behind a relay with a package star',
    'button is not a function',
    { 'relay.js': `${RELAY} ${VENDOR}` },
    `import * as r from './relay';
const button = (input) => r.recipes.button(input);`,
  ],
  [
    'a recipe behind a cycle of relays',
    'button is not a function',
    {
      'relay.js': `${RELAY} export * from './b';`,
      'b.js': "export * from './relay';",
    },
    `import * as r from './relay';
const button = (input) => r.recipes.button(input);`,
  ],
  [
    'a recipe read from the manifest',
    "reading 'axes'",
    {},
    `import { manifest } ${FROM}
const button = () => manifest.recipes.button.axes.size;`,
  ],
])(
  'deleting %s validates and breaks the application, and impact warns first',
  async (_name, message, relays, use) => {
    const page = `import { Box } from 'vendor-ui';
${use}
export const App = () => <Box styles={button({ size: 'md' })} />;`;
    await withProject({ ...relays, 'page.jsx': page }, async (project, rev) => {
      const render = async (revision) => {
        const { files } =
          await project.session.readGeneratedArtifacts(revision);
        const modules = {
          '@pandamstyle/core': require('../../../core/src/index'),
          'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
          'vendor-ui': { Box: 'box' },
          'vendor-x': { Icon: 'icon' },
        };
        const run = (code, exports = {}) => {
          vm.runInNewContext(
            babel.transformSync(code, {
              babelrc: false,
              configFile: false,
              plugins: ['@babel/plugin-transform-modules-commonjs'],
            }).code,
            { exports, require: (request) => modules[request] },
          );
          return exports;
        };
        modules[GENERATED] = run(
          files.find(({ kind }) => kind === 'design-module').content,
        );
        const load = async (file) =>
          (await project.session.readArtifact(revision, `src/${file}`))
            .javascript;
        for (const file of Object.keys(relays)) {
          const code = await load(file);
          const exports = {};
          let loaded = false;
          // As in a module graph, a cycle sees the exports made so far.
          Object.defineProperty(modules, `./${path.basename(file, '.js')}`, {
            get() {
              if (!loaded) {
                loaded = true;
                run(code, exports);
              }
              return exports;
            },
          });
        }
        return run(await load('page.jsx')).App();
      };
      expect(await impactOf(project, rev, ENTITIES.recipe)).toMatchObject({
        completeness: 'partial',
        limitations: ['unresolved-references'],
        page: { total: 0, records: [] },
      });
      expect((await render(rev)).type).toBe('box');

      const { recipes: _removed, ...rest } = definition();
      const next = await revise(project, rev, {}, { definition: rest });
      await expect(render(next)).rejects.toThrow(message);
    });
  },
);

describe('the limitation belongs to the current bytes of a file', () => {
  const resolved = `import { recipes } ${FROM}
export const a = recipes.button({});`;
  const unresolved = `import { recipes } ${FROM}
export const a = Object.values(recipes);`;
  const quiet = 'export const a = 1;';
  const viaRelay = "export const a = () => import('./relay.js');";
  const viaNamespace = `import * as r from './relay';
export const a = r.recipes.button({});`;
  const viaDepth = `import { recipes } from './r0';
export const a = recipes.button({});`;
  const relay = (names) => `export { ${names} } ${FROM}`;

  test('incremental answers equal cold ones across changes, reverts and removals', async () => {
    const sources = { 'page.js': resolved, 'other.js': quiet };
    await withProject(sources, async (project, first) => {
      let rev = first;
      const steps = [
        [{ 'page.js': unresolved }, ['recipe']],
        // Another file changes: the compilation of page.js is reused.
        [{ 'other.js': `${quiet}\n` }, ['recipe']],
        [{ 'page.js': resolved }, []],
        [{ 'extra.js': unresolved }, ['recipe']],
        [{ 'extra.js': null }, []],
        [{ 'lazy.js': viaRelay, 'relay.js': relay('create') }, []],
        // Only the relay changes. The file that loads it follows.
        [{ 'relay.js': relay('create, themes') }, ['theme']],
        [{ 'relay.js': relay('create') }, []],
        // A relay loses its complete export set and gets it back, by a package
        // star and a cycle. No consumer changes.
        [{ 'lazy.js': null, 'use.js': viaNamespace, 'relay.js': RELAY }, []],
        [{ 'relay.js': `${RELAY} ${VENDOR}` }, ALL],
        [{ 'relay.js': RELAY }, []],
        // The relay stays incomplete. What it may forward changes behind it.
        [
          {
            'relay.js': `export * from './one'; ${VENDOR}`,
            'one.js': relay('recipes'),
          },
          ['recipe'],
        ],
        [{ 'one.js': relay('recipes, themes') }, ['recipe', 'theme']],
        [{ 'one.js': relay('recipes') }, ['recipe']],
        [{ 'relay.js': `${RELAY} export * from './b';`, 'b.js': quiet }, []],
        [{ 'b.js': "export * from './relay';" }, ALL],
        [{ 'b.js': quiet }, []],
        [
          {
            // r15 is the last relay the walk can follow to its target.
            ...chain(15, RELAY),
            'relay.js': RELAY,
            'use.js': null,
            'deep.js': viaDepth,
          },
          [],
        ],
        [{ 'r8.js': RELAY }, []],
      ];
      for (const [edit, kinds] of steps) {
        for (const [file, content] of Object.entries(edit)) {
          if (content == null) {
            fs.rmSync(path.join(project.rootDir, 'src', file));
            delete sources[file];
          } else sources[file] = content;
        }
        rev = await revise(project, rev, edit);
        expect(await limitedKinds(project, rev)).toEqual(kinds);
        const hot = [];
        for (const address of Object.values(ENTITIES))
          hot.push(await impactOf(project, rev, address));
        await withProject(sources, async (cold, coldRev) => {
          const answers = [];
          for (const address of Object.values(ENTITIES))
            answers.push(await impactOf(cold, coldRev, address));
          expect(hot).toEqual(answers);
        });
      }

      // One relay more is refused, and accepted again when one is taken out.
      const deeper = { ...chain(16, RELAY) };
      for (const [file, content] of Object.entries(deeper))
        project.write(file, content);
      const { revision } = await project.session.applyChanges({
        ...emptyMutation(rev),
        mode: 'verified-explicit',
        changed: Object.keys(deeper).map((file) => `src/${file}`),
      });
      await expectTooDeep(project, revision);
      rev = await revise(project, revision, { 'r8.js': RELAY });
      expect(await limitedKinds(project, rev)).toEqual([]);
    });
  });

  test('a file that fails reports the failure, not its unresolved references', async () => {
    await withProject({ 'page.js': unresolved }, async (project, rev) => {
      project.write(
        'page.js',
        `${unresolved}\nexport const b = recipes.absent({});`,
      );
      const { revision } = await project.session.applyChanges({
        ...emptyMutation(rev),
        changed: ['src/page.js'],
      });
      expect((await project.session.validate(revision)).ok).toBe(false);
      expect(await impactOf(project, revision, ENTITIES.recipe)).toMatchObject({
        completeness: 'partial',
        limitations: ['failed-files'],
        page: { total: 0 },
      });
    });
  });
});

const UNRESOLVED = ['unresolved-references'];
const FAILED = ['failed-files'];

test.each([
  [
    'a computed name',
    "export const a = recipes['hid' + 'den'];",
    true,
    UNRESOLVED,
  ],
  ['a value', 'export const a = [recipes.hidden];', true, UNRESOLVED],
  ['a call', 'export const a = recipes.hidden({});', false, FAILED],
  [
    'an incomplete relay',
    `import * as r from './relay';
export const a = r.recipes.hidden;`,
    true,
    UNRESOLVED,
  ],
  [
    'the manifest',
    `import { manifest } ${FROM}
export const a = manifest.recipes.hidden;`,
    true,
    UNRESOLVED,
  ],
  [
    'a withheld file',
    `export const a = Object.keys(recipes);
export const s = create({
  a: { padding: token('spacing.hidden'), padding: token('spacing.sm') },
});`,
    true,
    FAILED,
  ],
])(
  'a private and an absent entity give the same answers through %s',
  async (_name, use, ok, limitations) => {
    const answers = [];
    for (const visibility of ['private', null]) {
      const shape = definition();
      if (visibility != null) {
        shape.recipes.hidden = { ...button, visibility };
        shape.tokens.spacing.hidden = { value: '9px', visibility };
      }
      const project = await openDiscoveryFixture(shape, {
        'page.js': `import { create, recipes, token } ${FROM}\n${use}`,
        'relay.js': `${RELAY} ${VENDOR}`,
        'clean.js': `import { recipes } ${FROM}
export const a = recipes.button({});`,
      });
      try {
        const rev = await project.revision();
        expect((await project.session.validate(rev)).ok).toBe(ok);
        const answer = [];
        for (const address of [
          ...Object.values(ENTITIES),
          { recipe: 'hidden' },
          { token: 'spacing.hidden' },
        ]) {
          const { outcome, result, failure } = await project.dispatch(
            'impact',
            { rev, entity: { kind: 'address', address } },
          );
          answer.push({ outcome, result, failure });
        }
        answers.push(answer);
      } finally {
        await project.close();
      }
    }
    expect(answers[0]).toEqual(answers[1]);
    const [, recipe, , , hidden] = answers[0];
    expect(recipe.result.page.total).toBe(1);
    expect(recipe.result.completeness).toBe('partial');
    // A withheld file looks like a failed one, whatever else it holds.
    expect(recipe.result.limitations).toEqual(limitations);
    expect(hidden.failure.reason).toBe('unknown-entity');
  },
);

describe('the other coverage limits', () => {
  test('sites of one file follow its text, not the order of resolution', async () => {
    // The styles are compiled first and the remaining tokens afterwards.
    const page = `import { create, token } ${FROM}
export const first = token('spacing.sm');
export const s = create({ a: { padding: token('spacing.sm') } });
export const last = token('spacing.sm');`;
    const starts = [...page.matchAll(/token\('/g)].map(({ index }) => index);
    expect(starts).toHaveLength(3);
    await withProject({ 'page.js': page }, async (project, rev) => {
      const { page: all } = await impactOf(project, rev, ENTITIES.token);
      expect(all.records.map(({ region }) => region.start)).toEqual(starts);
      for (const [offset, start] of starts.entries()) {
        const { page: one } = await impactOf(project, rev, ENTITIES.token, {
          offset,
          limit: 1,
        });
        expect(one.records.map(({ region }) => region.start)).toEqual([start]);
        expect(one.total).toBe(3);
      }
    });
  });

  test('a site in a file without a portable project path is unmapped', async () => {
    const page = `import { token } ${FROM}
export const a = token('spacing.sm');`;
    const project = await openAgentProject('valid', {
      definition: definition(),
      prepare: (fixture) => {
        fs.writeFileSync(fixture.src('src/plain.js'), page);
        fs.writeFileSync(fixture.src('src/back\\slash.js'), page);
        fixture.setBuildOption('roots', [
          fixture.src('src/plain.js'),
          fixture.src('src/back\\slash.js'),
        ]);
      },
    });
    try {
      const rev = await project.revision();
      expect((await project.session.validate(rev)).ok).toBe(true);
      expect(await impactOf(project, rev, ENTITIES.token)).toMatchObject({
        completeness: 'partial',
        limitations: ['unmapped-sites'],
        page: { total: 1, records: [{ file: 'src/plain.js' }] },
      });
      // Nothing is unmapped for an entity that file does not use.
      expect(await impactOf(project, rev, ENTITIES.recipe)).toMatchObject({
        completeness: 'complete',
        limitations: [],
      });
    } finally {
      await project.close();
    }
  });

  test('a covered file that cannot be read when it is recompiled is not analysed', async () => {
    const page = `import { recipes } ${FROM}
export const a = recipes.button({});`;
    const sources = { 'kept.js': page, 'moved.js': page };
    await withProject(sources, async (project, rev) => {
      // A link out of the project is refused by the read, whatever the user's
      // privileges. Only the definition is reported as changed, so the closure
      // keeps the file and its recompilation is the first to need the source.
      const file = path.join(project.rootDir, 'src/moved.js');
      const outside = `${project.rootDir}-outside.js`;
      fs.renameSync(file, outside);
      try {
        fs.symlinkSync(outside, file);
        const changed = definition();
        changed.recipes.button = {
          ...button,
          variants: { size: { md: {}, lg: {} } },
        };
        const { revision } = await project.session.applyChanges({
          ...emptyMutation(rev),
          mode: 'verified-explicit',
          definition: changed,
        });
        expect((await project.session.validate(revision)).ok).toBe(false);
        expect(
          await impactOf(project, revision, ENTITIES.recipe),
        ).toMatchObject({
          completeness: 'partial',
          limitations: ['files-not-analysed'],
          page: { total: 1, records: [{ file: 'src/kept.js' }] },
        });
      } finally {
        fs.rmSync(outside, { force: true });
      }
    });
  });
});
