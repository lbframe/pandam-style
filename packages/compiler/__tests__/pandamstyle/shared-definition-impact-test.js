/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { compiler, follow } = require('./agent-helpers');
const { openDiscoveryFixture } = require('./discovery-fixture');

const GENERATED = '../generated/design.pandamstyle';
const DIRECT_LIMITS = [
  'untracked-entity-kind',
  'analysis-not-run',
  'closure-incomplete',
  'files-not-analysed',
  'failed-files',
  'unmapped-sites',
  'unresolved-references',
];
const UNFOLLOWED = [
  'conditions-not-followed',
  'property-domains-not-followed',
  'css-cascade-not-followed',
  'local-composition-not-followed',
  'bundler-not-followed',
  'runtime-selection-not-followed',
  'non-consumer-definitions-not-followed',
];
const page = `import { create, recipes, themes, token } from '${GENERATED}';
export const styles = create({ box: { color: token('colors.text') } });
export const plain = recipes.plain({});
export const brand = themes.brand;
`;
const recipe = (base) => ({ base, variants: {}, defaultVariants: {} });
const alias = (ref) => ({ ref, visibility: 'public' });
const base = () => ({
  systemId: 'shared-impact',
  tokens: {
    colors: {
      ink: { value: '#111111', visibility: 'public' },
      other: { value: '#222222', visibility: 'public' },
      text: alias('colors.ink'),
      deep: alias('colors.text'),
    },
  },
  themes: {
    brand: { tokens: { colors: { other: { ref: 'colors.text' } } } },
    nested: { extends: 'brand' },
  },
  recipes: { plain: recipe({ color: compiler.token('colors.deep') }) },
});

const idOf = ({ entity }) => Object.entries(entity).flat().join(':');

/**
 * Every answer about definitions and CSS, without the identities that each
 * session draws. `names` maps an entity index to its address.
 */
async function answers(project) {
  const rev = await project.revision();
  const validation = await project.session.validate(rev);
  expect(validation).toMatchObject({ ok: true });
  const ask = async (operation, input) => {
    const response = await project.dispatch(operation, { rev, ...input });
    expect(response.outcome).toBe('success');
    return response;
  };
  const names = [];
  const impact = {};
  const first = await ask('describe', { entity: { kind: 'index', index: 0 } });
  for (let index = 0; index < first.result.entitiesTotal; index += 1) {
    const entity = { kind: 'index', index };
    const described = await ask('describe', { entity });
    const name = idOf(described.result.page.records[0]);
    names.push(name);
    for (const scope of ['direct-compiler-sites', 'shared-definition']) {
      const { result } = await ask('impact', {
        entity,
        scope,
        page: { offset: 0, limit: 64 },
      });
      impact[`${scope} ${name}`] = result;
    }
  }
  const css = [];
  let response = await ask('css.capabilities', {
    page: { offset: 0, limit: 64 },
  });
  const { page: _page, ...summary } = response.result;
  for (;;) {
    css.push(...response.result.page.records);
    const next = response.references.find(
      ({ operation }) => operation === 'css.capabilities',
    );
    if (next == null) break;
    response = await follow(project.dispatch, next);
    expect(response.outcome).toBe('success');
  }
  expect(css).toHaveLength(response.result.page.total);
  const { files } = await project.session.readGeneratedArtifacts(rev);
  await project.session.commitPrepared(
    await project.session.preparePublication(rev),
  );
  const { targets } = JSON.parse(
    fs.readFileSync(
      path.join(project.rootDir, 'generated/build-report.json'),
      'utf8',
    ),
  );
  return {
    names,
    artifacts: Object.fromEntries(
      files.map(({ kind, content }) => [kind, content]),
    ),
    targets,
    visible: { names, impact, css, summary },
  };
}

async function observe(definition, sources = { 'page.js': page }) {
  const project = await openDiscoveryFixture(definition, sources);
  try {
    return await answers(project);
  } finally {
    await project.close();
  }
}

/** The definitions reached from `name`, as `via <- from`. */
const reached = ({ names, visible }, name) =>
  visible.impact[`shared-definition ${name}`].page.records
    .filter(({ kind }) => kind === 'definition')
    .map(({ via, from }) => {
      expect(via.entityDigest).toMatch(/^[0-9a-f]{64}$/);
      return `${names[via.entityIndex]} <- ${names[from.entityIndex]}`;
    });

describe('shared-definition impact', () => {
  test('follows aliases, themes and recipes, with the public definition each was reached from', async () => {
    const observed = await observe(base());
    expect(reached(observed, 'token:colors.ink').sort()).toEqual([
      'recipe:plain <- token:colors.deep',
      'theme:brand <- token:colors.text',
      'theme:nested <- token:colors.text',
      'token:colors.deep <- token:colors.text',
      'token:colors.text <- token:colors.ink',
    ]);
    // The theme supplies its own value of `colors.other`: the base value is
    // still compared when the theme is lowered.
    expect(reached(observed, 'token:colors.other').sort()).toEqual([
      'theme:brand <- token:colors.other',
      'theme:nested <- token:colors.other',
    ]);
    expect(reached(observed, 'theme:brand')).toEqual([
      'theme:nested <- theme:brand',
    ]);
    const { page: sites } =
      observed.visible.impact['shared-definition token:colors.ink'];
    expect(
      sites.records
        .filter(({ kind }) => kind === 'usage-site')
        .map(({ via, region: { start, end } }) => [
          observed.names[via.entityIndex],
          page.slice(start, end),
        ])
        .sort(),
    ).toEqual([
      ['recipe:plain', 'recipes.plain({})'],
      ['theme:brand', 'themes.brand'],
      ['token:colors.text', "token('colors.text')"],
    ]);
  });

  test('a theme override shadows the dependency it replaces', async () => {
    const definition = base();
    definition.themes.nested.tokens = {
      colors: { other: { value: '#333333' } },
    };
    expect(
      reached(await observe(definition), 'token:colors.ink'),
    ).not.toContainEqual(expect.stringContaining('theme:nested'));
  });

  test('every answer declares what the graph does not follow and never states completeness', async () => {
    const { visible } = await observe(base());
    for (const [key, result] of Object.entries(visible.impact)) {
      if (key.startsWith('shared-definition')) {
        expect(result.limitations.slice(-UNFOLLOWED.length)).toEqual(
          UNFOLLOWED,
        );
        expect(result.completeness).toBe(
          result.limitations.includes('untracked-entity-kind')
            ? 'unknown'
            : 'partial',
        );
      } else {
        expect(DIRECT_LIMITS).toEqual(
          expect.arrayContaining(result.limitations),
        );
      }
    }
  });

  test('an unresolved reference to a reached kind is a limitation of the source token', async () => {
    const { visible } = await observe(base(), {
      'page.js': page,
      'dynamic.js': `import { recipes } from '${GENERATED}';
const { plain } = recipes;
export const value = plain;
`,
    });
    const limits = (key) => visible.impact[key].limitations;
    expect(limits('direct-compiler-sites token:colors.ink')).toEqual([]);
    expect(limits('shared-definition token:colors.ink')).toContain(
      'unresolved-references',
    );
  });

  test('the omitted scope is the direct scope', async () => {
    const project = await openDiscoveryFixture(base(), { 'page.js': page });
    try {
      const rev = await project.revision();
      await project.session.validate(rev);
      const input = {
        rev,
        entity: { kind: 'address', address: { token: 'colors.text' } },
      };
      const omitted = await project.dispatch('impact', input);
      expect(omitted.result).toEqual({
        page: expect.objectContaining({ list: 'usage-sites', total: 1 }),
        entityIndex: expect.any(Number),
        entityDigest: expect.any(String),
        origin: 'definition',
        scope: 'direct-compiler-sites',
        completeness: 'complete',
        limitations: [],
      });
      expect(Object.keys(omitted.result.page.records[0])).toEqual([
        'file',
        'sourceDigest',
        'region',
      ]);
      const explicit = await project.dispatch('impact', {
        ...input,
        scope: 'direct-compiler-sites',
      });
      expect(explicit.result).toEqual(omitted.result);
    } finally {
      await project.close();
    }
  });
});

describe('non-consumer definitions', () => {
  const hidden = (entry) => ({ ...entry, visibility: 'private' });

  test('an unreferenced one changes no answer', async () => {
    const without = await observe(base());
    for (const value of ['#abcdef', 'oklch(50% 0.1 20)']) {
      const definition = base();
      definition.tokens.colors.secretink = hidden({ value });
      definition.tokens.colors.secretalias = hidden({ ref: 'colors.ink' });
      definition.recipes.secretrecipe = hidden(
        recipe({ color: compiler.token('colors.ink'), userSelect: 'none' }),
      );
      const observed = await observe(definition);
      // The compiler does emit it: the answers leave it out by projection.
      expect(observed.artifacts.css).toContain('user-select:none');
      expect(observed.artifacts.css).toContain(value);
      expect(observed.visible).toEqual(without.visible);
      expect(JSON.stringify(observed.visible)).not.toContain('secret');
    }
  });

  test('the content of a referenced one changes no answer', async () => {
    const results = [];
    const differs = [
      { value: '#abcdef' },
      { value: 'oklch(50% 0.1 20)' },
      { ref: 'colors.far' },
    ];
    // These resolve to the base value of a token that a theme overrides.
    const equalsBase = [
      { value: '#222222' },
      { ref: 'colors.ink' },
      { ref: 'colors.other' },
    ];
    for (const secret of [...differs, ...equalsBase]) {
      const definition = base();
      const { colors } = definition.tokens;
      colors.secretink = hidden(secret);
      colors.secrettheme = hidden({ value: '#999999' });
      colors.far = { value: '#777777', visibility: 'public' };
      colors.bridge = alias('colors.secretink');
      colors.beyond = alias('colors.bridge');
      definition.themes.brand.tokens.colors.ink = { ref: 'colors.secretink' };
      definition.themes.brand.tokens.colors.bridge = { value: '#222222' };
      // A theme can also redefine the private token itself.
      definition.themes.nested.tokens = {
        colors: { secrettheme: secret, deep: { ref: 'colors.secrettheme' } },
      };
      definition.recipes.plain.base.backgroundColor =
        compiler.token('colors.secretink');
      const observed = await observe(definition);
      expect(JSON.stringify(observed.visible)).not.toContain('secret');
      expect(reached(observed, 'token:colors.bridge').sort()).toEqual([
        'theme:brand <- token:colors.bridge',
        'theme:nested <- token:colors.bridge',
        'token:colors.beyond <- token:colors.bridge',
      ]);
      results.push(observed.visible);
    }
    // The record `describe` serves for a theme lists the overrides that differ
    // from the base value, so its digest is compared for the first group only.
    // The edges, sites, limits and CSS facts are compared for both.
    const [first] = results;
    for (const visible of results.slice(1, differs.length))
      expect(visible).toEqual(first);
    const withoutDigests = (visible) =>
      JSON.parse(
        JSON.stringify(visible, (key, value) =>
          key === 'entityDigest' ? null : value,
        ),
      );
    for (const visible of results.slice(differs.length))
      expect(withoutDigests(visible)).toEqual(withoutDigests(first));
  });
});

describe('CSS capability facts', () => {
  test('are the facts of the emitted CSS when every definition is public', async () => {
    const definition = base();
    definition.tokens.colors.wide = {
      value: 'oklch(50% 0.1 20)',
      visibility: 'public',
    };
    definition.recipes.selectable = recipe({ userSelect: 'none' });
    const { artifacts, targets, visible } = await observe(definition);
    expect(visible.summary).toMatchObject({
      evaluation: 'evaluated',
      factsDigest: targets.factsDigest,
      resolutionDigest: targets.resolutionDigest,
      limitations: ['non-consumer-definitions-not-reported'],
    });
    expect(visible.css).toHaveLength(targets.counts.features);
    const features = visible.css.map(({ feature }) => feature);
    expect(features).toContain('property:user-select/prefix-alias');
    for (const feature of features) {
      const property = /^property:([a-z-]+)$/.exec(feature)?.[1];
      if (property != null && property !== 'custom-property')
        expect(artifacts.css).toContain(`${property}:`);
    }
    // No outcome is served without the evidence it was read from.
    for (const { profiles } of visible.css)
      for (const { engines } of profiles)
        for (const outcome of engines) {
          expect(outcome.reason).toEqual(expect.any(String));
          if (outcome.state !== 'unknown') expect(outcome.basis).toBeTruthy();
        }
  });

  test('refuse a stale revision and a stale continuation, and leave the verdict and the ticket unchanged', async () => {
    const project = await openDiscoveryFixture(base(), { 'page.js': page });
    try {
      const rev = await project.revision();
      await project.session.validate(rev);
      const ticket = await project.session.preparePublication(rev);
      const verdict = await project.dispatch('check', { rev });
      const input = {
        rev,
        entity: { kind: 'address', address: { token: 'colors.ink' } },
        scope: 'shared-definition',
        page: { offset: 0, limit: 1 },
      };
      const impact = await project.dispatch('impact', input);
      const css = await project.dispatch('css.capabilities', {
        rev,
        page: { offset: 0, limit: 1 },
      });
      const continuations = [impact.references[0], css.references[0]];
      for (const next of continuations)
        expect((await follow(project.dispatch, next)).outcome).toBe('success');
      expect((await project.dispatch('check', { rev })).result).toEqual(
        verdict.result,
      );
      const receipt = await project.session.commitPrepared(ticket);
      expect(receipt.revision).toEqual(rev);

      const definition = base();
      definition.tokens.colors.ink.value = '#444444';
      const { revision } = await project.session.applyChanges({
        baseRevision: rev,
        mode: 'verified-explicit',
        changed: [],
        added: [],
        removed: [],
        renamed: [],
        definition,
      });
      expect(revision).not.toEqual(rev);
      for (const response of [
        await project.dispatch('impact', input),
        await project.dispatch('css.capabilities', { rev }),
        ...(await Promise.all(
          continuations.map((next) => follow(project.dispatch, next)),
        )),
      ]) {
        expect(response).toMatchObject({
          outcome: 'stale-revision',
          failure: { reason: 'revision-mismatch' },
          result: null,
        });
      }
    } finally {
      await project.close();
    }
  });
});

test('a compiler default policy is served by describe alone', async () => {
  const project = await openDiscoveryFixture(base(), { 'page.js': page });
  try {
    const rev = await project.revision();
    await project.session.validate(rev);
    const entity = { kind: 'address', address: { property: 'padding' } };
    const { result, identities } = await project.dispatch('describe', {
      rev,
      entity,
    });
    expect(result.page.records).toMatchObject([
      {
        entity: { property: 'padding' },
        origin: { entity: 'compiler' },
        enforced: { css: 'padding', tokens: ['spacing'] },
      },
    ]);
    // It is not a declared entity: searches, impact and totals leave it out.
    expect(result.entityIndex).toBeGreaterThanOrEqual(result.entitiesTotal);
    const byIndex = await project.dispatch('describe', {
      rev,
      entity: { kind: 'index', index: result.entityIndex },
    });
    expect(byIndex.result).toEqual(result);
    expect(byIndex.identities).toEqual(identities);
    expect(await project.dispatch('impact', { rev, entity })).toMatchObject({
      failure: { reason: 'unknown-entity' },
    });
    const query = await project.dispatch('query', { rev, text: 'padding' });
    expect(query.result.page.total).toBe(0);
  } finally {
    await project.close();
  }
});

test('a token on a property without token category is not a vocabulary gap', async () => {
  const project = await openDiscoveryFixture(base(), {
    'page.js': `import { create, token } from '${GENERATED}';
export const styles = create({
  box: { display: token('colors.ink'), padding: token('spacing.none') },
});
`,
  });
  try {
    const rev = await project.revision();
    const { result } = await project.dispatch('check', { rev });
    const cause = (property) =>
      result.document.diagnostics.find(
        ({ context }) => context.property === property,
      );
    expect(cause('padding')).toMatchObject({
      cause: { class: 'project-vocabulary', confidence: 'established' },
      fixes: [{ applicability: 'not-applicable', unavailable: 'empty-domain' }],
      next: [{ step: 'request-extension' }],
    });
    expect(cause('display').cause.class).not.toBe('project-vocabulary');
    expect(cause('display').next).not.toContainEqual({
      step: 'request-extension',
    });
  } finally {
    await project.close();
  }
});
