/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const os = require('node:os');
const {
  emptyMutation,
  follow,
  readReferenced,
  sha256,
} = require('./agent-helpers');
const { openDiscoveryFixture } = require('./discovery-fixture');

const definition = () => ({
  systemId: 'usage-fixture',
  tokens: { spacing: { sm: { value: '4px' }, lg: { value: '8px' } } },
  conditions: { hover: ':hover' },
  recipes: { box: { base: {} } },
});
const imports =
  "import { create, token } from '../generated/design.pandamstyle';";
const use = (id) =>
  `${imports}\nexport const styles = create({ box: { padding: token('${id}') } });`;
const selector = (entity) => ({ kind: 'address', address: entity });
const small = selector({ token: 'spacing.sm' });
const large = selector({ token: 'spacing.lg' });

async function usage(project, rev, entity, page) {
  return project.dispatch('query.usages', {
    rev,
    entity,
    ...(page && { page }),
  });
}

function success(response) {
  expect(response.outcome).toBe('success');
  expect(response.limits.responseBytes).toBe(
    Buffer.byteLength(JSON.stringify(response)),
  );
  expect(response.limits.responseBytes).toBeLessThanOrEqual(
    response.limits.maxResponseBytes,
  );
  return response.result;
}

async function nextRevision(project, rev, changes = {}) {
  await project.session.applyChanges({ ...emptyMutation(rev), ...changes });
  return project.revision();
}

test('usage is current evidence, and file-scoped matching returns observed reasons', async () => {
  const project = await openDiscoveryFixture(definition(), {
    'z.js': use('spacing.sm'),
    'a.js': use('spacing.sm'),
    'none.js': 'export const page = 1;',
  });
  try {
    const rev = await project.revision();
    expect((await usage(project, rev, small)).failure.reason).toBe(
      'not-validated',
    );
    expect(
      (
        await project.dispatch('query', {
          rev,
          filter: { usage: { state: 'unused' } },
        })
      ).failure.reason,
    ).toBe('not-validated');
    expect((await project.session.validate(rev)).ok).toBe(true);
    const first = await usage(project, rev, small, { offset: 0, limit: 1 });
    expect(success(first)).toMatchObject({
      support: 'file',
      state: 'used',
      coverage: { files: 3, observed: 3 },
      page: { total: 2, records: [{ file: 'src/a.js' }] },
    });
    const [continuation] = first.references;
    expect(
      success(await follow(project.dispatch, continuation)).page.records,
    ).toEqual([{ file: 'src/z.js' }]);
    const cwd = process.cwd();
    try {
      process.chdir(os.tmpdir());
      expect(
        success(await usage(project, rev, small, { offset: 0, limit: 1 })),
      ).toEqual(first.result);
    } finally {
      process.chdir(cwd);
    }
    expect(success(await usage(project, rev, large)).state).toBe('unused');
    expect(
      success(await usage(project, rev, selector({ condition: 'hover' }))),
    ).toMatchObject({
      support: 'unsupported',
      state: 'unknown',
      page: { total: 0 },
    });
    expect(
      (await usage(project, rev, selector({ token: 'constructor' }))).failure
        .reason,
    ).toBe('unknown-entity');
    const query = await project.dispatch('query', {
      rev,
      filter: { kinds: ['token'], usage: { state: 'used', file: 'src/z.js' } },
    });
    expect(success(query)).toMatchObject({
      page: {
        total: 1,
        records: [
          {
            entity: small.address,
            usage: { files: 1 },
            why: [
              { via: 'filter.kinds', basis: 'enforced', kind: 'token' },
              { via: 'filter.usage', basis: 'observed', files: 1 },
            ],
          },
        ],
      },
      summary: {
        usage: {
          state: 'observed',
          file: 'observed',
          coverage: { files: 3, observed: 3 },
        },
      },
    });
    for (const file of [
      './src/z.js',
      'src\\z.js',
      '../elsewhere.js',
      'generated/design.pandamstyle.js',
    ]) {
      const missing = success(
        await project.dispatch('query', {
          rev,
          filter: { kinds: ['token'], usage: { state: 'unused', file } },
        }),
      );
      expect(missing.page.total).toBe(0);
      expect(missing.summary.usage.file).toBe('unknown');
      expect(missing.summary.excluded.usageUnknown).toBeGreaterThan(0);
    }
    project.write('a.js', use('spacing.missing'));
    project.write('z.js', 'export const page = 1;');
    const failed = await nextRevision(project, rev);
    expect((await follow(project.dispatch, continuation)).failure.reason).toBe(
      'revision-mismatch',
    );
    expect((await project.session.validate(failed)).ok).toBe(false);
    const afterFailure = await usage(project, failed, small);
    expect(afterFailure.identities.discovery).toEqual(
      first.identities.discovery,
    );
    expect(success(afterFailure)).toMatchObject({
      state: 'unknown',
      coverage: { files: 3, observed: 2 },
      page: { total: 0 },
    });
    const unobserved = success(
      await project.dispatch('query', {
        rev: failed,
        filter: {
          kinds: ['token'],
          usage: { state: 'used', file: 'src/a.js' },
        },
      }),
    );
    expect(unobserved.summary.usage.file).toBe('not-observed');
    expect(unobserved.page.total).toBe(0);

    project.write('a.js', "import './unresolved';");
    const unavailable = await nextRevision(project, failed);
    expect((await project.session.validate(unavailable)).ok).toBe(false);
    expect((await usage(project, unavailable, small)).failure).toMatchObject({
      reason: 'usage-unavailable',
      retry: 'after-refresh',
    });
    expect(
      (
        await project.dispatch('query', {
          rev: unavailable,
          filter: { usage: { state: 'unused' } },
        })
      ).failure.reason,
    ).toBe('usage-unavailable');
    expect(
      success(await project.dispatch('query', { rev: unavailable })).summary
        .usage,
    ).toEqual({ state: 'not-requested' });

    project.write('a.js', use('spacing.lg'));
    const repaired = await nextRevision(project, unavailable);
    expect((await project.session.validate(repaired)).ok).toBe(true);
    expect(success(await usage(project, repaired, large)).page.records).toEqual(
      [{ file: 'src/a.js' }],
    );
    expect(success(await usage(project, repaired, small)).state).toBe('unused');
  } finally {
    await project.close();
  }
});

test('a hoisted private reference and an absent reference have the same public usage', async () => {
  const sources = {
    'hoisted.js': `${imports}\nexport const hidden = token('spacing.shadowed');
      export const styles = create({ box: { padding: token('spacing.sm') } });`,
    'direct.js': use('spacing.sm'),
  };
  const results = [];
  for (const visibility of ['private', null, 'public']) {
    const def = definition();
    if (visibility) def.tokens.spacing.shadowed = { value: '9px', visibility };
    const project = await openDiscoveryFixture(def, sources);
    try {
      const rev = await project.revision();
      const validation = await project.session.validate(rev);
      const reply = success(await usage(project, rev, small));
      const shadowed = await usage(
        project,
        rev,
        selector({ token: 'spacing.shadowed' }),
      );
      if (visibility === 'public') {
        expect(validation.ok).toBe(true);
        expect(reply.coverage).toEqual({ files: 2, observed: 2 });
        expect(reply.page.records).toEqual([
          { file: 'src/direct.js' },
          { file: 'src/hoisted.js' },
        ]);
        expect(success(shadowed).page.records).toEqual([
          { file: 'src/hoisted.js' },
        ]);
        continue;
      }
      expect(validation.ok).toBe(false);
      expect(validation.diagnostics.map(({ code }) => code)).toEqual([
        'PMS_UNKNOWN_TOKEN',
      ]);
      expect(reply).toMatchObject({
        state: 'used',
        coverage: { files: 2, observed: 1 },
        page: { records: [{ file: 'src/direct.js' }] },
      });
      expect(shadowed.failure.reason).toBe('unknown-entity');
      expect(JSON.stringify(shadowed)).not.toContain('shadowed');
      results.push({ reply, failure: shadowed.failure });
    } finally {
      await project.close();
    }
  }
  expect(results).toHaveLength(2);
  expect(results[0]).toEqual(results[1]);
});

test('a withheld usage path is recovered by index and both handles expire', async () => {
  const nested = Array.from({ length: 10 }, () => '\u0001'.repeat(160)).join(
    '/',
  );
  const file = `${nested}/use.js`;
  const relative = '../'.repeat(11);
  const project = await openDiscoveryFixture(definition(), {
    [file]: use('spacing.sm').replace('../generated/', `${relative}generated/`),
    'z.js': use('spacing.sm'),
  });
  try {
    const rev = await project.revision();
    expect((await project.session.validate(rev)).ok).toBe(true);
    const first = await usage(project, rev, small, { offset: 0, limit: 256 });
    const result = success(first);
    expect(result.page.total).toBe(2);
    expect(first.withheld).toHaveLength(1);
    const continuation = first.references.find(
      ({ operation }) => operation === 'query.usages',
    );
    expect(continuation.input.page).toEqual({ offset: 1, limit: 20 });
    const reference = first.references.find(
      ({ operation }) => operation === 'records.read',
    );
    expect(reference.input.address).toEqual({
      kind: 'usage',
      entity: result.entityIndex,
      index: 0,
    });
    const read = await readReferenced(project.dispatch, reference);
    expect(JSON.parse(read.text)).toEqual({ file: `src/${file}` });
    expect(sha256(read.text)).toBe(first.withheld[0].sha256);
    expect(
      success(await follow(project.dispatch, continuation)).page.records,
    ).toEqual([{ file: 'src/z.js' }]);
    await nextRevision(project, rev);
    for (const ref of [reference, continuation])
      expect((await follow(project.dispatch, ref)).failure.reason).toBe(
        'revision-mismatch',
      );
  } finally {
    await project.close();
  }
});

test('clean reused files still count while removed owners are evicted, as on a cold session', async () => {
  const def = definition();
  def.themes = { light: {} };
  const vocabulary = `import { recipes, themes, patterns, props, token } from '../generated/design.pandamstyle';
    export const card = props(themes.light, recipes.box({}));
    export const stack = props(patterns.stack({ gap: token('spacing.sm') }));`;
  const initial = { 'owner.js': vocabulary, 'reuse.js': use('spacing.sm') };
  const warm = await openDiscoveryFixture(def, initial);
  const repaired = {
    'owner.js': 'export const page = 1;',
    'reuse.js': initial['reuse.js'],
  };
  const cold = await openDiscoveryFixture(def, repaired);
  try {
    const first = await warm.revision();
    expect((await warm.session.validate(first)).ok).toBe(true);
    for (const entity of [
      { recipe: 'box' },
      { theme: 'light' },
      { pattern: 'stack' },
    ]) {
      expect(
        success(await usage(warm, first, selector(entity))).page.records,
      ).toEqual([{ file: 'src/owner.js' }]);
    }
    warm.write('owner.js', repaired['owner.js']);
    const second = await nextRevision(warm, first);
    expect((await warm.session.validate(second)).ok).toBe(true);
    const clean = await cold.revision();
    expect((await cold.session.validate(clean)).ok).toBe(true);
    for (const entity of [
      small,
      selector({ recipe: 'box' }),
      selector({ theme: 'light' }),
      selector({ pattern: 'stack' }),
    ]) {
      const current = success(await usage(warm, second, entity));
      expect(current).toEqual(success(await usage(cold, clean, entity)));
      expect(current.page.records).toEqual(
        entity === small ? [{ file: 'src/reuse.js' }] : [],
      );
    }
  } finally {
    await warm.close();
    await cold.close();
  }
});

test('a withheld match replays its usage filter through records.read', async () => {
  const name = 'x'.repeat(10000);
  const tokenId = `spacing.${name}`;
  const def = definition();
  def.tokens.spacing[name] = { value: '12px' };
  const project = await openDiscoveryFixture(def, { 'long.js': use(tokenId) });
  try {
    const rev = await project.revision();
    expect((await project.session.validate(rev)).ok).toBe(true);
    const filter = {
      kinds: ['token'],
      usage: { state: 'used', file: 'src/long.js' },
    };
    const response = await project.dispatch('query', { rev, filter });
    expect(success(response).page.total).toBe(1);
    expect(response.references[0].input.address).toEqual({
      kind: 'match',
      filter,
      index: 0,
    });
    const read = await readReferenced(project.dispatch, response.references[0]);
    expect(JSON.parse(read.text)).toMatchObject({
      entity: { token: tokenId },
      usage: { files: 1 },
    });
    expect(sha256(read.text)).toBe(response.withheld[0].sha256);
  } finally {
    await project.close();
  }
});
