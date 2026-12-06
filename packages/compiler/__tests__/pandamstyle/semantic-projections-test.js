/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('fs');
const {
  emptyMutation,
  follow,
  openAgentProject,
  readReferenced,
} = require('./agent-helpers');

async function artifacts(project, rev) {
  const validation = await project.session.validate(rev);
  expect(validation.ok).toBe(true);
  const { files } = await project.session.readGeneratedArtifacts(rev);
  return Object.fromEntries(files.map(({ kind, content }) => [kind, content]));
}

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
