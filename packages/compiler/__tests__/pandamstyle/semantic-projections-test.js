/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const crypto = require('crypto');
const fs = require('fs');
const {
  emptyMutation,
  follow,
  openAgentProject,
  readReferenced,
} = require('./agent-helpers');
const { openDiscoveryFixture } = require('./discovery-fixture');

async function artifacts(project, rev) {
  const validation = await project.session.validate(rev);
  expect(validation.ok).toBe(true);
  const { files } = await project.session.readGeneratedArtifacts(rev);
  return Object.fromEntries(files.map(({ kind, content }) => [kind, content]));
}

describe('impact from the current compiler analysis', () => {
  const entity = (address) => ({ kind: 'address', address });
  const token = entity({ token: 'spacing.md' });
  const consumer = 'src/second.js';
  const source = `import { create, token as space, recipes, patterns } from '../generated/design.pandamstyle';
/* UTF-16 witness: 🐼 */
const shared = space('spacing.md');
export const styles = create({ a: { padding: shared }, b: { margin: shared } });
export const button = recipes.button({});
export const column = patterns.stack({});
`;
  const digest = (text) =>
    crypto.createHash('sha256').update(text).digest('hex');
  const prepare = (fixture) => {
    fs.writeFileSync(fixture.src(consumer), source);
    fixture.setBuildOption('roots', [
      fixture.src('src/page.js'),
      fixture.src(consumer),
    ]);
  };

  test('pages direct sites, with exact source and public definition identities across a shared edit', async () => {
    const project = await openAgentProject('valid', { prepare });
    try {
      const rev = await project.revision();
      const input = { rev, entity: token, page: { offset: 0, limit: 1 } };
      expect(await project.dispatch('impact', input)).toMatchObject({
        failure: { reason: 'not-validated' },
      });
      const before = await artifacts(project, rev);
      expect(
        await project.dispatch('impact', input, {}, { capability: null }),
      ).toMatchObject({
        outcome: 'denied-access',
      });
      const described = await project.dispatch('describe', {
        rev,
        entity: token,
      });
      const first = await project.dispatch('impact', input);
      expect(first).toMatchObject({
        outcome: 'success',
        identities: {
          revision: rev,
          discovery: described.identities.discovery,
          designSystem: { registryDigest: null },
        },
        result: {
          scope: 'direct-compiler-sites',
          entityIndex: described.result.entityIndex,
          entityDigest: described.result.page.records[0].digest,
          origin: 'definition',
          completeness: 'complete',
          limitations: [],
          page: { total: 2 },
        },
      });
      const [next] = first.references;
      const second = await follow(project.dispatch, next);
      const sites = [
        ...first.result.page.records,
        ...second.result.page.records,
      ];
      expect(sites.map(({ file }) => file)).toEqual(['src/page.js', consumer]);
      const text = "space('spacing.md')";
      const start = source.indexOf(text);
      expect(sites[1]).toEqual({
        file: consumer,
        sourceDigest: digest(source),
        region: { start, end: start + text.length },
      });
      const chunk = await project.dispatch('records.read', {
        rev,
        address: {
          kind: 'usage-site',
          entityIndex: first.result.entityIndex,
          index: 1,
        },
        page: { offset: 0, limit: 1024 },
      });
      expect(JSON.parse(chunk.result.chunk)).toEqual(sites[1]);

      const recipe = await project.dispatch('impact', {
        rev,
        entity: entity({ recipe: 'button' }),
      });
      const [recipeSite] = recipe.result.page.records;
      expect(recipe.result.page.total).toBe(1);
      expect(source.slice(recipeSite.region.start, recipeSite.region.end)).toBe(
        'recipes.button({})',
      );
      expect(
        await project.dispatch('impact', {
          rev,
          entity: entity({ pattern: 'stack' }),
        }),
      ).toMatchObject({
        result: {
          origin: 'compiler',
          completeness: 'complete',
          page: { total: 1 },
        },
      });
      expect(
        await project.dispatch('impact', {
          rev,
          entity: entity({ token: 'spacing.xs' }),
        }),
      ).toMatchObject({
        result: { completeness: 'complete', page: { total: 0 } },
      });
      const theme = await project.dispatch('impact', {
        rev,
        entity: entity({ theme: 'light' }),
      });
      expect(theme.result.page.total).toBe(2);
      expect(
        theme.result.page.records.map(({ region }) =>
          fs
            .readFileSync(project.fixture.src('src/page.js'), 'utf8')
            .slice(region.start, region.end),
        ),
      ).toEqual(['themes.light', 'themes.light']);

      const definition = project.definition();
      definition.tokens.spacing.md.value = '17px';
      const { revision } = await project.session.applyChanges({
        ...emptyMutation(rev),
        definition,
      });
      const after = await artifacts(project, revision);
      expect(after.css).not.toBe(before.css);
      const current = await project.dispatch('impact', {
        rev: revision,
        entity: token,
      });
      // The public entity shape can stay identical across a CSS value edit.
      // Its revision still changes, and unchanged consumers retain their sites.
      expect(current.identities.revision).toEqual(revision);
      expect(current.result.page.records).toEqual(sites);
      expect(await follow(project.dispatch, next)).toMatchObject({
        outcome: 'stale-revision',
        failure: { reason: 'revision-mismatch' },
        result: null,
      });
    } finally {
      await project.close();
    }
  });

  test('retains independently compiled facts, drops stale failed sites and distinguishes unknown from zero', async () => {
    const project = await openAgentProject('valid', { prepare });
    try {
      const rev = await project.revision();
      await artifacts(project, rev);
      const invalid = source.replace(
        "space('spacing.md')",
        "space('spacing.missing')",
      );
      fs.writeFileSync(project.fixture.src(consumer), invalid);
      const { revision } = await project.session.applyChanges({
        ...emptyMutation(rev),
        changed: [consumer],
      });
      const check = await project.dispatch('check', { rev: revision });
      expect(check.outcome).toBe('constraint-violation');
      const search = (selector) =>
        project.dispatch('impact', { rev: revision, entity: selector });
      expect(await search(token)).toMatchObject({
        outcome: 'success',
        result: {
          completeness: 'partial',
          limitations: ['failed-files'],
          page: { total: 1, records: [{ file: 'src/page.js' }] },
        },
      });
      expect(await search(entity({ condition: 'wide' }))).toMatchObject({
        result: {
          completeness: 'unknown',
          limitations: ['untracked-entity-kind', 'failed-files'],
        },
      });
      for (const id of ['colors.gray.50', 'colors.gray.absent']) {
        expect(await search(entity({ token: id }))).toMatchObject({
          outcome: 'invalid-input',
          failure: { reason: 'unknown-entity' },
          result: null,
        });
      }

      fs.writeFileSync(
        project.fixture.src(consumer),
        `import './missing.js';\n${source}`,
      );
      const { revision: incomplete } = await project.session.applyChanges({
        ...emptyMutation(revision),
        changed: [consumer],
      });
      expect(
        (await project.dispatch('check', { rev: incomplete })).outcome,
      ).toBe('constraint-violation');
      expect(
        await project.dispatch('impact', { rev: incomplete, entity: token }),
      ).toMatchObject({
        outcome: 'success',
        result: {
          completeness: 'unknown',
          limitations: ['analysis-not-run', 'closure-incomplete'],
          page: { total: 0, records: [] },
        },
      });
    } finally {
      await project.close();
    }
  });

  test('a private reference and an absent reference have the same impact, and a public hoisted call keeps its site', async () => {
    const imports =
      "import { create, token } from '../generated/design.pandamstyle';";
    const direct = `${imports}
export const styles = create({ box: { padding: token('spacing.sm') } });`;
    const hoisted = `${imports}
export const hidden = token('spacing.shadowed');
export const styles = create({ box: { padding: token('spacing.sm') } });`;
    const small = entity({ token: 'spacing.sm' });
    const shadowed = entity({ token: 'spacing.shadowed' });
    const results = [];
    for (const visibility of ['private', null, 'public']) {
      const spacing = { sm: { value: '4px' } };
      if (visibility) spacing.shadowed = { value: '9px', visibility };
      const project = await openDiscoveryFixture(
        { systemId: 'impact-fixture', tokens: { spacing } },
        { 'direct.js': direct, 'hoisted.js': hoisted },
      );
      try {
        const rev = await project.revision();
        const validation = await project.session.validate(rev);
        const known = await project.dispatch('impact', { rev, entity: small });
        const hidden = await project.dispatch('impact', {
          rev,
          entity: shadowed,
        });
        expect(known.outcome).toBe('success');
        if (visibility === 'public') {
          expect(validation.ok).toBe(true);
          expect(known.result).toMatchObject({
            completeness: 'complete',
            limitations: [],
            page: { total: 2 },
          });
          const call = "token('spacing.shadowed')";
          const start = hoisted.indexOf(call);
          expect(hidden.result.page.records).toEqual([
            {
              file: 'src/hoisted.js',
              sourceDigest: digest(hoisted),
              region: { start, end: start + call.length },
            },
          ]);
          continue;
        }
        expect(validation.ok).toBe(false);
        expect(known.result).toMatchObject({
          completeness: 'partial',
          limitations: ['failed-files'],
          page: { total: 1, records: [{ file: 'src/direct.js' }] },
        });
        expect(hidden).toMatchObject({
          outcome: 'invalid-input',
          failure: { reason: 'unknown-entity' },
          result: null,
        });
        expect(JSON.stringify(hidden)).not.toContain('shadowed');
        results.push({ known: known.result, hidden: hidden.failure });
      } finally {
        await project.close();
      }
    }
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual(results[1]);
  });

  test('a valid file with an overridden non-consumer reference is withheld as in query.usages', async () => {
    const page = `import { create, token } from '../generated/design.pandamstyle';
export const styles = create({
  box: { padding: token('spacing.shadowed'), padding: token('spacing.sm') },
});`;
    const small = entity({ token: 'spacing.sm' });
    const results = [];
    for (const visibility of ['private', null]) {
      const spacing = { sm: { value: '4px' } };
      if (visibility) spacing.shadowed = { value: '9px', visibility };
      const project = await openDiscoveryFixture(
        { systemId: 'impact-fixture', tokens: { spacing } },
        { 'page.js': page },
      );
      try {
        const rev = await project.revision();
        expect((await project.session.validate(rev)).ok).toBe(true);
        const usages = await project.dispatch('query.usages', {
          rev,
          entity: small,
        });
        expect(usages.result.coverage).toEqual({ files: 1, observed: 0 });
        const { result } = await project.dispatch('impact', {
          rev,
          entity: small,
        });
        expect(result).toMatchObject({
          completeness: 'partial',
          limitations: ['failed-files'],
          page: { total: 0, records: [] },
        });
        results.push(result);
      } finally {
        await project.close();
      }
    }
    expect(results[0]).toEqual(results[1]);
  });
});

test('public metadata agrees across the revision-bound projections', async () => {
  const project = await openAgentProject();
  const entity = { kind: 'address', address: { token: 'colors.text.primary' } };
  try {
    let rev = await project.revision();
    const before = await artifacts(project, rev);
    const definition = project.definition();
    const meta = { description: 'Café */ "quoted"' };
    definition.tokens.colors.text.primary.meta = meta;
    await project.session.applyChanges({ ...emptyMutation(rev), definition });
    rev = await project.revision();
    const result = await project.dispatch('describe', { rev, entity });
    expect(result.outcome).toBe('success');
    const [record] = result.result.page.records;
    expect(record).toMatchObject({
      entity: entity.address,
      visibility: 'public',
      origin: { entity: 'definition', meta: 'definition' },
      enforced: { category: 'colors' },
      meta,
    });
    const after = await artifacts(project, rev);
    const projected = JSON.parse(after.manifest).semantics;
    expect(projected.discoveryDigest).toBe(result.identities.discovery.digest);
    expect(projected.entities).toContainEqual({
      entity: record.entity,
      origin: record.origin,
      visibility: record.visibility,
      meta,
    });
    expect(after.declarations).toContain('export type PmsSemantics');
    expect(after.declarations).toContain('Caf\\u00e9 */ \\"quoted\\"');
    expect(after.css).toBe(before.css);
    expect(after['design-module']).toBe(before['design-module']);
    expect(
      await project.dispatch('describe', {
        rev,
        entity: { kind: 'address', address: { token: 'colors.white' } },
      }),
    ).toMatchObject({
      outcome: 'invalid-input',
      failure: { reason: 'unknown-entity' },
      result: null,
    });

    await project.session.applyChanges(emptyMutation(rev));
    const stale = await project.dispatch('describe', { rev, entity });
    expect(stale.outcome).toBe('stale-revision');
    const status = await project.dispatch('session.status', {});
    expect(status.identities.discovery).toEqual(result.identities.discovery);
  } finally {
    await project.close();
  }
});

test('a metadata refresh preserves the independent invalidation of a changed page', async () => {
  const project = await openAgentProject();
  let fresh;
  try {
    const rev = await project.revision();
    const before = await artifacts(project, rev);
    const definition = project.definition();
    definition.tokens.colors.text.primary.meta = { description: 'Text.' };
    const file = 'src/page.js';
    const source = fs.readFileSync(project.fixture.src(file), 'utf8');
    const changed = source.replace(
      "'colors.surface.primary'",
      "'colors.text.inverse'",
    );
    expect(changed).not.toBe(source);
    fresh = await openAgentProject('valid', {
      definition,
      prepare: (fixture) => fs.writeFileSync(fixture.src(file), changed),
    });
    fs.writeFileSync(project.fixture.src(file), changed);
    const { revision } = await project.session.applyChanges({
      ...emptyMutation(rev),
      changed: [file],
      definition,
    });
    const after = await artifacts(project, revision);
    expect(after.css).not.toBe(before.css);
    expect(after).toEqual(await artifacts(fresh, await fresh.revision()));
  } finally {
    await project.close();
    await fresh?.close();
  }
});

test('describe issues index continuations and serves withheld records in chunks', async () => {
  const project = await openAgentProject();
  try {
    const initial = await project.revision();
    const definition = project.definition();
    const name = 'x'.repeat(10000);
    definition.recipes ??= {};
    definition.recipes[name] = {
      base: {},
      variants: { tone: { default: {} } },
      defaultVariants: { tone: 'default' },
    };
    await project.session.applyChanges({
      ...emptyMutation(initial),
      definition,
    });
    const rev = await project.revision();
    const root = await project.dispatch('describe', {
      rev,
      entity: { kind: 'index', index: 0 },
    });
    expect(root.outcome).toBe('success');
    let withheld;
    for (let index = 0; index < root.result.entitiesTotal; index += 1) {
      const response = await project.dispatch('describe', {
        rev,
        entity: { kind: 'index', index },
      });
      expect(response.outcome).toBe('success');
      if (response.withheld.length && response.result.page.total > 1) {
        withheld = response;
        break;
      }
    }
    expect(withheld.result.page.withheld[0].address).toEqual({
      kind: 'entity',
      index: withheld.result.entityIndex,
    });
    const next = withheld.references.find(
      (ref) => ref.operation === 'describe',
    );
    expect(next.input.entity).toEqual({
      kind: 'index',
      index: withheld.result.entityIndex,
    });
    expect((await follow(project.dispatch, next)).outcome).toBe('success');
    const ref = withheld.references.find((r) => r.operation === 'records.read');
    const { text } = await readReferenced(project.dispatch, ref);
    expect(JSON.parse(text).entity).toEqual({ recipe: name });
    await project.session.applyChanges(emptyMutation(rev));
    expect((await follow(project.dispatch, ref)).outcome).toBe(
      'stale-revision',
    );
  } finally {
    await project.close();
  }
});
