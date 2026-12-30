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

// Each project draws its own identities: only `revision` members carry them.
const withoutRevisions = (value) =>
  JSON.parse(
    JSON.stringify(value, (key, member) =>
      key === 'revision' ? null : member,
    ),
  );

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
  const { diagnostics } = (await ask('check', {})).result.document;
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
  const { targetRequirements } = JSON.parse(
    files.find(({ kind }) => kind === 'manifest').content,
  );
  return {
    names,
    artifacts: Object.fromEntries(
      files.map(({ kind, content }) => [kind, content]),
    ),
    visible: { names, impact },
    facts: withoutRevisions({
      css,
      summary,
      diagnostics,
      targets,
      targetRequirements,
    }),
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
      'token:colors.other <- token:colors.text',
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

  test('a token that a theme resolves to the changed one is followed to its recipes and call sites', async () => {
    const colors = {
      ink: { value: '#111111', visibility: 'public' },
      link: alias('colors.ink'),
      hop: { ref: 'colors.ink', visibility: 'private' },
      // Under a theme: directly, through an alias, through an inherited remap,
      // through a private token, and to a value that the theme itself supplies.
      direct: { value: '#222222', visibility: 'public' },
      aliased: { value: '#333333', visibility: 'public' },
      chained: { value: '#444444', visibility: 'public' },
      crossed: { value: '#555555', visibility: 'public' },
      shadowed: { value: '#666666', visibility: 'public' },
      // Reads the base value of a remapped token, in every theme.
      reader: alias('colors.direct'),
    };
    const definition = () => ({
      systemId: 'theme-remaps',
      tokens: { colors: structuredClone(colors) },
      themes: {
        first: {
          tokens: {
            colors: {
              direct: { ref: 'colors.ink' },
              aliased: { ref: 'colors.link' },
            },
          },
        },
        middle: { extends: 'first' },
        last: {
          extends: 'middle',
          tokens: { colors: { chained: { ref: 'colors.direct' } } },
        },
        private: { tokens: { colors: { crossed: { ref: 'colors.hop' } } } },
        own: {
          tokens: {
            colors: {
              ink: { value: '#777777' },
              shadowed: { ref: 'colors.ink' },
            },
          },
        },
      },
      recipes: Object.fromEntries(
        Object.keys(colors).map((name) => [
          `use${name}`,
          recipe({ color: compiler.token(`colors.${name}`) }),
        ]),
      ),
    });
    const source = `import { create, recipes, token } from '${GENERATED}';
export const styles = create({
  direct: { color: token('colors.direct') },
  chained: { color: token('colors.chained') },
  reader: { color: token('colors.reader') },
  crossed: { color: token('colors.crossed') },
});
export const a = recipes.usechained({});
export const b = recipes.usereader({});
`;
    const observed = await observe(definition(), { 'page.js': source });
    expect(reached(observed, 'token:colors.ink').sort()).toEqual([
      'recipe:usealiased <- token:colors.aliased',
      'recipe:usechained <- token:colors.chained',
      'recipe:usedirect <- token:colors.direct',
      'recipe:useink <- token:colors.ink',
      'recipe:uselink <- token:colors.link',
      'theme:first <- token:colors.ink',
      'theme:last <- token:colors.ink',
      'theme:middle <- token:colors.ink',
      'theme:own <- token:colors.ink',
      'token:colors.aliased <- token:colors.link',
      'token:colors.chained <- token:colors.ink',
      'token:colors.direct <- token:colors.ink',
      'token:colors.link <- token:colors.ink',
    ]);
    const { records } =
      observed.visible.impact['shared-definition token:colors.ink'].page;
    expect(
      records
        .filter(({ kind }) => kind === 'usage-site')
        .map(({ region: { start, end } }) => source.slice(start, end))
        .sort(),
    ).toEqual([
      'recipes.usechained({})',
      "token('colors.chained')",
      "token('colors.direct')",
    ]);

    // The emitted CSS decides: these are the public tokens whose value changes
    // in the base or in a theme when the value of `ink` does.
    const valuesOf = (value) => {
      const edited = definition();
      edited.tokens.colors.ink.value = value;
      const { injected, varsByToken } = compiler.buildDesignSystem(edited);
      const css = Object.entries(injected).map(([, { ltr }]) => ltr);
      return Object.fromEntries(
        Object.entries(varsByToken).map(([id, reference]) => {
          const name = /--[\w-]+/.exec(reference)[0];
          return [
            id,
            css
              .flatMap((text) => [
                ...text.matchAll(new RegExp(`${name}:([^;}]+)`, 'g')),
              ])
              .map(([, found]) => found)
              .sort(),
          ];
        }),
      );
    };
    const [before, after] = ['#111111', '#abcdef'].map(valuesOf);
    const changed = Object.keys(before).filter(
      (id) => JSON.stringify(before[id]) !== JSON.stringify(after[id]),
    );
    // `crossed` changes through a private token: the declared limit.
    expect(changed.sort()).toEqual(
      [
        'colors.crossed',
        'colors.hop',
        'colors.ink',
        ...reached(observed, 'token:colors.ink')
          .filter((edge) => edge.startsWith('token:'))
          .map((edge) => edge.slice('token:'.length, edge.indexOf(' '))),
      ].sort(),
    );
  });

  test.each([
    ['a plain declaration', (color) => ({ color })],
    ['a condition map', (color) => ({ color: { stuck: color } })],
    ['a named condition block', (color) => ({ _stuck: { color } })],
    ['nested condition blocks', (color) => ({ _stuck: { _hover: { color } } })],
  ])('reads the token of a recipe in %s', async (_form, styleOf) => {
    const definition = base();
    definition.conditions = { stuck: ':focus-visible', hover: ':hover' };
    definition.recipes.form = recipe(styleOf(compiler.token('colors.other')));
    expect(
      reached(await observe(definition), 'token:colors.other'),
    ).toContainEqual('recipe:form <- token:colors.other');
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

  test('an unreferenced one changes no answer about definitions', async () => {
    const without = await observe(base());
    for (const value of ['#abcdef', 'oklch(50% 0.1 20)']) {
      const definition = base();
      definition.tokens.colors.secretink = hidden({ value });
      definition.tokens.colors.secretalias = hidden({ ref: 'colors.ink' });
      definition.recipes.secretrecipe = hidden(
        recipe({
          color: compiler.token('colors.secretink'),
          userSelect: 'none',
        }),
      );
      const observed = await observe(definition);
      // The compiler does emit it. The answers about definitions leave it out;
      // the capability facts cover it without naming it (tested below).
      expect(observed.artifacts.css).toContain('user-select:none');
      expect(observed.artifacts.css).toContain(value);
      expect(observed.visible).toEqual(without.visible);
      expect(JSON.stringify(observed)).not.toContain('secret');
    }
  });

  test('the content of a referenced one changes no answer about definitions', async () => {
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
      expect(JSON.stringify(observed)).not.toContain('secret');
      expect(reached(observed, 'token:colors.bridge').sort()).toEqual([
        'theme:brand <- token:colors.bridge',
        'theme:nested <- token:colors.bridge',
        'token:colors.beyond <- token:colors.bridge',
      ]);
      results.push(observed.visible);
    }
    // The record `describe` serves for a theme lists the overrides that differ
    // from the base value, so its digest is compared for the first group only.
    // The edges, sites and limits are compared for both.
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
  const GAP = 'at-rule:container/scroll-state/stuck';
  const DEGRADED = 'at-rule:container/style';
  const INEFFECTIVE = 'property:pointer-events';
  const isFailing = ({ required, profiles }) =>
    required &&
    profiles.some(({ state }) => /incompatible|unknown/.test(state));

  /** Every kind of definition and finding, emitted by `visibility` alone. */
  const emitting = (visibility) => {
    const definition = base();
    definition.conditions = {
      stuck: '@container scroll-state(stuck: top)',
      styled: '@container style(--mode: on)',
    };
    definition.enhancements = [DEGRADED, INEFFECTIVE].map((feature) => ({
      feature,
      fallback: { kind: 'degrade', note: 'author prose' },
    }));
    definition.tokens.colors.secretink = {
      value: 'oklch(50% 0.1 20)',
      visibility,
    };
    definition.themes.brand.tokens.colors.secretink = {
      value: 'color-mix(in oklab, red, blue)',
    };
    definition.recipes.secretgap = {
      ...recipe({ display: { base: 'flex', stuck: 'block' } }),
      visibility,
    };
    definition.recipes.secretnative = {
      ...recipe({
        userSelect: 'none',
        pointerEvents: 'none',
        display: { styled: 'grid' },
      }),
      visibility,
    };
    return definition;
  };

  test('no surface tells a private definition from a public one', async () => {
    const [hidden, shown, without] = [
      await observe(emitting('private')),
      await observe(emitting('public')),
      await observe(base()),
    ];
    // The capability rows and digest, the diagnostics, the build report and
    // the manifest requirements: equal, so no comparison between them can
    // tell the visibility.
    expect(hidden.facts).toEqual(shown.facts);
    expect(JSON.stringify(hidden.facts)).not.toContain('secret');
    const keys = ({ facts }) => facts.css.map(({ feature }) => feature);
    const only = keys(hidden).filter((key) => !keys(without).includes(key));
    expect(only).toEqual(
      expect.arrayContaining([
        GAP,
        DEGRADED,
        INEFFECTIVE,
        'property:user-select/prefix-alias',
        'function:oklch',
        'function:color-mix',
      ]),
    );
  });

  test('every surface reads one table', async () => {
    const { artifacts, facts } = await observe(emitting('private'));
    const { css, summary, diagnostics, targets, targetRequirements } = facts;
    expect(summary).toMatchObject({
      evaluation: 'evaluated',
      factsDigest: targets.factsDigest,
      resolutionDigest: targets.resolutionDigest,
      limitations: ['definition-origin-not-reported'],
    });
    const features = css.map(({ feature }) => feature);
    const failing = css.filter(isFailing).map(({ feature }) => feature);
    expect(targets.counts).toEqual({
      features: css.length,
      required: css.filter(({ required }) => required).length,
      enhancements: css.filter(({ required }) => !required).length,
      failingRequired: failing.length,
    });
    expect(targets.failing.map(({ feature }) => feature)).toEqual(failing);
    expect(features).toEqual(
      expect.arrayContaining(targetRequirements.features),
    );
    const named = (code) => [
      ...new Set(
        diagnostics
          .filter((diagnostic) => diagnostic.code === code)
          .map(({ context }) => context.feature),
      ),
    ];
    expect(named('PMS_TARGET_CAPABILITY_INCOMPATIBLE')).toContain(GAP);
    expect(
      [
        ...named('PMS_TARGET_CAPABILITY_INCOMPATIBLE'),
        ...named('PMS_TARGET_CAPABILITY_UNKNOWN'),
      ].sort(),
    ).toEqual([...failing].sort());
    expect(named('PMS_TARGET_ENHANCEMENT_DEGRADED')).toContain(DEGRADED);
    expect(named('PMS_TARGET_ENHANCEMENT_INEFFECTIVE')).toEqual([INEFFECTIVE]);
    for (const { context } of diagnostics)
      expect(features).toContain(context.feature);
    for (const feature of features) {
      const property = /^property:([a-z-]+)$/.exec(feature)?.[1];
      if (property != null && property !== 'custom-property')
        expect(artifacts.css).toContain(`${property}:`);
    }
    // No outcome is served without the evidence it was read from.
    for (const { profiles } of css)
      for (const { engines } of profiles)
        for (const outcome of engines) {
          expect(outcome.reason).toEqual(expect.any(String));
          if (outcome.state !== 'unknown') expect(outcome.basis).toBeTruthy();
        }
  });

  test('a gap that a private definition causes still fails declared targets', async () => {
    const answersOf = async (visibility) => {
      const project = await openDiscoveryFixture(emitting(visibility), {
        'page.js': page,
      });
      try {
        const { revision: rev } = await project.session.applyChanges({
          baseRevision: await project.revision(),
          mode: 'verified-explicit',
          changed: [],
          added: [],
          removed: [],
          renamed: [],
          config: { targets: { profiles: ['pandamstyle:default@1'] } },
        });
        const { outcome, result } = await project.dispatch('check', { rev });
        const gap = await project.dispatch('css.capabilities', {
          rev,
          feature: GAP,
        });
        expect(gap.result).toMatchObject({
          evaluation: 'evaluated',
          enforcement: 'enforced',
          page: { total: 1 },
        });
        expect(isFailing(gap.result.page.records[0])).toBe(true);
        return {
          outcome,
          diagnostics: withoutRevisions(result.document.diagnostics),
          gap: gap.result,
        };
      } finally {
        await project.close();
      }
    };
    const hidden = await answersOf('private');
    expect(hidden.outcome).toBe('constraint-violation');
    expect(hidden.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'PMS_TARGET_CAPABILITY_INCOMPATIBLE',
        severity: 'error',
        context: expect.objectContaining({ feature: GAP }),
      }),
    );
    expect(hidden).toEqual(await answersOf('public'));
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
