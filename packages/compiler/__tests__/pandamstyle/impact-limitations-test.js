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

const GENERATED = '../generated/design.pandamstyle';
const FROM = `from '${GENERATED}';`;
const ALL = ['pattern', 'recipe', 'theme', 'token'];
const ENTITIES = {
  token: { token: 'spacing.sm' },
  recipe: { recipe: 'button' },
  theme: { theme: 'dark' },
  pattern: { pattern: 'stack' },
};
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
export const a = ds.manifest; export const b = [ds.create, ds.props];`,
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
      `export { recipes, themes, token, patterns } ${FROM}`,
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

test('deleting a destructured recipe validates and breaks the application, and impact warns first', async () => {
  const page = `import { recipes } ${FROM}
import { Box } from 'vendor-ui';
const { button } = recipes;
export const App = () => <Box styles={button({ size: 'md' })} />;`;
  await withProject({ 'page.jsx': page }, async (project, rev) => {
    const render = async (revision) => {
      const { files } = await project.session.readGeneratedArtifacts(revision);
      const modules = {
        '@pandamstyle/core': require('../../../core/src/index'),
        'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
        'vendor-ui': { Box: 'box' },
      };
      const run = (code) => {
        const exports = {};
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
      const { javascript } = await project.session.readArtifact(
        revision,
        'src/page.jsx',
      );
      return run(javascript).App();
    };
    expect(await impactOf(project, rev, ENTITIES.recipe)).toMatchObject({
      completeness: 'partial',
      limitations: ['unresolved-references'],
      page: { total: 0, records: [] },
    });
    expect((await render(rev)).type).toBe('box');

    const { recipes: _removed, ...rest } = definition();
    const next = await revise(project, rev, {}, { definition: rest });
    await expect(render(next)).rejects.toThrow('button is not a function');
  });
});

describe('the limitation belongs to the current bytes of a file', () => {
  const resolved = `import { recipes } ${FROM}
export const a = recipes.button({});`;
  const unresolved = `import { recipes } ${FROM}
export const a = Object.values(recipes);`;
  const quiet = 'export const a = 1;';
  const viaRelay = "export const a = () => import('./relay.js');";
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
