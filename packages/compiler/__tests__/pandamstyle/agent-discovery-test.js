/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const {
  compiler,
  continuationOf,
  emptyMutation,
  follow,
  openAgentProject,
  readReferenced,
  sha256,
} = require('./agent-helpers');

const token = (id) => ({ token: id });
const address = (entity) => ({ kind: 'address', address: entity });
const index = (index) => ({ kind: 'index', index });
const category = (category) => ({ kind: 'category', category });
const textPrimary = token('colors.text.primary');
const textInverse = token('colors.text.inverse');

async function setDefinition(project, edit) {
  const definition = project.definition();
  edit(definition);
  await project.session.applyChanges({
    ...emptyMutation(await project.revision()),
    definition,
  });
  return project.revision();
}

function checkSize(response) {
  expect(response.limits.responseBytes).toBe(
    Buffer.byteLength(JSON.stringify(response)),
  );
  expect(response.limits.responseBytes).toBeLessThanOrEqual(
    response.limits.maxResponseBytes,
  );
}

function resultOf(response) {
  checkSize(response);
  expect(response.outcome).toBe('success');
  return response.result;
}

async function query(project, rev, input = {}) {
  return resultOf(
    await project.dispatch('query', { rev, ...input }, { view: 'detail' }),
  );
}

function entities(result) {
  return result.page.records.map(({ entity }) => entity);
}

test('exact filters use public compiler facts and explain each constraint', async () => {
  const project = await openAgentProject();
  try {
    const rev = await setDefinition(project, (definition) => {
      definition.tokens.colors.text.primary.meta = {
        semanticRole: 'foreground',
        relations: [
          {
            relation: 'implemented-by',
            target: {
              component: { module: 'components/Text', export: 'Text' },
            },
          },
        ],
      };
      definition.recipes.segment = {
        slots: ['label'],
        base: { label: {} },
        variants: { tone: { default: { label: {} } } },
      };
    });
    const filter = {
      kinds: ['token'],
      category: category('colors'),
      property: { key: 'color' },
      role: 'foreground',
      relatedTo: address(textPrimary),
      component: { module: 'components/Text', export: 'Text' },
      deprecation: 'exclude',
    };
    const { page, summary } = await query(project, rev, { filter });
    expect(page.list).toBe('matches');
    expect(page.total).toBe(1);
    const [match] = page.records;
    expect(match.entity).toEqual(textPrimary);
    expect(match.status).toEqual({
      compatibility: 'compatible',
      deprecated: false,
    });
    expect(match.why).toEqual([
      { via: 'filter.kinds', basis: 'enforced', kind: 'token' },
      { via: 'filter.category', basis: 'enforced', category: 'colors' },
      {
        via: 'filter.property',
        basis: 'enforced',
        property: 'color',
        category: 'colors',
        state: 'compatible',
      },
      { via: 'filter.role', basis: 'declared', role: 'foreground' },
      {
        via: 'filter.relatedTo',
        basis: 'enforced',
        relation: 'self',
        from: { entityIndex: match.entityIndex },
      },
      {
        via: 'filter.component',
        basis: 'declared',
        relation: 'implemented-by',
        verified: false,
      },
      { via: 'filter.deprecation', basis: 'declared', deprecated: false },
    ]);
    expect(summary.resolution).toEqual({
      category: 'known',
      property: 'known',
      role: 'known',
      relatedTo: 'known',
      component: 'known',
    });
    expect(summary.excluded).toMatchObject({
      kind: expect.any(Number),
      category: expect.any(Number),
      role: expect.any(Number),
      relation: expect.any(Number),
      incompatible: expect.any(Number),
      notApplicable: expect.any(Number),
    });
    expect(summary.excluded.role).toBeGreaterThan(0);
    expect(summary.excluded.notApplicable).toBeGreaterThan(0);
    const described = resultOf(
      await project.dispatch('describe', {
        rev,
        entity: index(match.entityIndex),
      }),
    );
    expect(described.page.records[0]).toMatchObject({
      entity: match.entity,
      digest: match.entityDigest,
    });

    const recipe = await query(project, rev, {
      filter: { relatedTo: address({ recipe: 'segment' }) },
    });
    expect(
      new Set(recipe.page.records.map(({ why }) => why[0].relation)),
    ).toEqual(new Set(['self', 'child-of']));
    expect(entities(recipe)).toEqual(
      expect.arrayContaining([
        { recipe: 'segment', slot: 'label' },
        { recipe: 'segment', variant: 'tone' },
        { recipe: 'segment', variant: 'tone', value: 'default' },
      ]),
    );
    const theme = await query(project, rev, {
      filter: { relatedTo: address({ theme: 'dark' }) },
    });
    expect(
      theme.page.records.find(
        ({ entity }) => entity.token === textPrimary.token,
      ).why[0].relation,
    ).toBe('theme-override');
    expect(
      entities(
        await query(project, rev, {
          text: 'hover',
          filter: { kinds: ['condition'] },
        }),
      ),
    ).toEqual([{ condition: 'hover' }]);
    expect(
      (await query(project, rev, { filter: { kinds: ['pattern'] } })).page
        .total,
    ).toBeGreaterThan(0);
    expect(
      entities(
        await query(project, rev, {
          filter: { component: { module: 'components/Text' } },
        }),
      ),
    ).toEqual([textPrimary]);
    const color = await query(project, rev, {
      filter: { property: { key: 'color', show: 'all' } },
    });
    expect(
      color.page.records.find(({ entity }) => entity.recipe === 'button').status
        .compatibility,
    ).toBe('not-applicable');
    expect(
      color.page.records.find(({ entity }) => entity.token === 'spacing.sm')
        .status.compatibility,
    ).toBe('incompatible');
    expect(color.page.records[0].status.compatibility).toBe('compatible');
    const missing = await query(project, rev, {
      filter: { property: { key: '__proto__', show: 'all' } },
    });
    expect(missing.page.total).toBe(0);
    expect(missing.summary.resolution.property).toBe('unknown');
  } finally {
    await project.close();
  }
});

test.each([
  // Consumer discovery must keep private and absent names indistinguishable.
  ['neg-private-token', 'PMS_UNKNOWN_TOKEN'],
  ['neg-token-category', 'PMS_INVALID_TOKEN_CATEGORY'],
])(
  'discovery leaves the compiler verdict intact for %s',
  async (name, code) => {
    const project = await openAgentProject(name);
    try {
      const rev = await project.revision();
      const before = await project.dispatch('check', { rev });
      const denied = await project.dispatch(
        'query',
        { rev },
        {},
        { capability: undefined },
      );
      expect(denied.outcome).toBe('denied-access');
      const result = await query(project, rev, {
        filter: { property: { key: 'color', show: 'all' } },
      });
      expect(result.page.total).toBeGreaterThan(0);
      const after = await project.dispatch('check', { rev });
      expect(after).toEqual(before);
      expect(
        before.result.document.diagnostics.map(({ code }) => code),
      ).toContain(code);
    } finally {
      await project.close();
    }
  },
);

test('lexical OR, best-hit costs, whole-name equality and tie order are deterministic', async () => {
  const project = await openAgentProject();
  try {
    const rev = await setDefinition(project, (definition) => {
      definition.tokens.spacing.focusVisible = {
        value: '6px',
        visibility: 'public',
        meta: {
          terms: ['vis'],
          description: 'alternateword',
          usage: ['contextword'],
          restrictions: ['sentinelrestriction'],
        },
      };
      definition.tokens.spacing.zzzZbar = {
        value: '7px',
        visibility: 'public',
        meta: { terms: ['needles', 'needle-zulu'] },
      };
    });
    const expected = await query(project, rev, {
      text: 'spacingFocus Visible',
    });
    expect(expected.page.records[0]).toMatchObject({
      entity: token('spacing.focusVisible'),
      rank: { whole: 0, unmatched: 0, cost: 0 },
    });
    await expect(
      query(project, rev, { text: 'SPACING.focus-visible visible' }),
    ).resolves.toEqual(expected);
    await expect(
      query(project, rev, { text: 'spacingFocus\u0000Visible\u2003' }),
    ).resolves.toEqual(expected);
    const a = await query(project, rev, {
      text: 'vis absentword',
      filter: { kinds: ['token', 'slot'] },
    });
    const b = await query(project, rev, {
      text: 'VIS absentword',
      filter: { kinds: ['slot', 'token'] },
    });
    expect(a).toEqual(b);
    expect(entities(a)).toEqual([token('spacing.focusVisible')]);
    expect(a.summary.unmatchedTerms).toEqual([1]);
    expect(sha256(JSON.stringify(a))).toBe(
      '6a3468b0f532267cf1e8c0c32cb5ff0568683210a857d9ddc29b5fd52b3f90a0',
    );
    expect(a.page.records[0].why[0]).toEqual({
      via: 'text',
      basis: 'enforced',
      field: 'name',
      term: 'vis',
      hit: 'prefix',
      matched: 'visible',
      cost: 1,
    });
    const tie = await query(project, rev, { text: 'zz' });
    expect(tie.page.records[0].why[0].matched).toBe('zzz');
    const sameCost = await query(project, rev, { text: 'nee' });
    expect(sameCost.page.records[0].why[0]).toMatchObject({
      field: 'terms',
      matched: 'needle',
      cost: 3,
    });
    for (const [text, field] of [
      ['alternateword', 'description'],
      ['contextword', 'usage'],
    ]) {
      const { page } = await query(project, rev, { text });
      expect(page.records[0].why[0]).toMatchObject({
        basis: 'declared',
        field,
      });
    }
    for (const text of ['sentinelrestriction', 'z']) {
      const { page, summary } = await query(project, rev, { text });
      expect(page.total).toBe(0);
      expect(summary.unmatchedTerms).toEqual([0]);
    }
    const criteria = (entityIndex) => ({
      entityIndex,
      rank: {
        compatibility: 0,
        class: 0,
        whole: 1,
        unmatched: 0,
        cost: 0,
        deprecated: 0,
      },
    });
    expect(
      [criteria(9), criteria(1)]
        .sort(compiler.compareMatches)
        .map((entry) => entry.entityIndex),
    ).toEqual([1, 9]);
  } finally {
    await project.close();
  }
});

if (process.env.PMS_MEASURE_DISCOVERY === '1') {
  test.each([1000, 10000])(
    'discovery table and warm page at %i synthetic tokens',
    (size) => {
      const spacing = Object.fromEntries(
        Array.from({ length: size }, (_, i) => [
          `measure${i}`,
          { value: `${i + 1}px`, visibility: 'public' },
        ]),
      );
      const { snapshot } = compiler.buildDesignSystem({
        systemId: 'discovery-measure',
        tokens: { spacing },
      });
      const scope = {};
      const input = {
        terms: ['measure'],
        filter: { kinds: ['token'], property: { key: 'padding' } },
        offset: 0,
        limit: 20,
      };
      const start = performance.now();
      const projection = compiler.discoveryInputOf(snapshot, scope);
      const table = compiler.tableOf(projection);
      const coldMs = performance.now() - start;
      for (let i = 0; i < 10; i++) compiler.queryVocabulary(projection, input);
      const samples = Array.from({ length: 50 }, () => {
        const start = performance.now();
        const result = compiler.queryVocabulary(projection, input);
        const elapsed = performance.now() - start;
        expect(result.total).toBe(size);
        expect(result.entries).toHaveLength(20);
        return elapsed;
      }).sort((a, b) => a - b);
      process.stdout.write(
        `${JSON.stringify({ size, entities: table.edges.size, coldMs, p50Ms: samples[24], p95Ms: samples[47] })}\n`,
      );
    },
    120000,
  );
}

test('suggestions use the ranked seed even when excluded, and all candidates pass the same filters', async () => {
  const project = await openAgentProject();
  try {
    const rev = await setDefinition(project, (definition) => {
      definition.tokens.colors.action.primary.meta = {
        terms: ['advertised'],
        relations: [{ relation: 'related', target: textInverse }],
      };
      definition.tokens.colors.text.primary.meta = {
        terms: ['advertised', 'tone'],
        deprecated: { reason: 'Obsolete', replacement: textInverse },
        relations: [
          { relation: 'alternative', target: textInverse },
          { relation: 'related', target: textInverse },
          { relation: 'related', target: token('spacing.sm') },
        ],
      };
      definition.tokens.spacing.xs.meta = {
        terms: ['advertised', 'tone'],
        relations: [{ relation: 'related', target: textInverse }],
      };
    });
    const filter = {
      deprecation: 'exclude',
      property: { key: 'color', show: 'all' },
    };
    const all = await query(project, rev, { text: 'advertised tone', filter });
    expect(entities(all)).toEqual([
      token('colors.action.primary'),
      textInverse,
      token('spacing.xs'),
      token('spacing.sm'),
    ]);
    expect(all.summary.counts).toEqual({ matches: 2, suggestions: 2 });
    expect(all.summary.excluded.deprecated).toBe(1);
    const original = resultOf(
      await project.dispatch('describe', { rev, entity: address(textPrimary) }),
    );
    expect(all.page.records[1].why.at(-1)).toEqual({
      via: 'suggestion',
      basis: 'declared',
      relation: 'related',
      from: { entityIndex: original.entityIndex },
    });
    const compatible = await query(project, rev, {
      text: 'advertised tone',
      filter: { ...filter, property: { key: 'color' } },
    });
    expect(entities(compatible)).toEqual([
      token('colors.action.primary'),
      textInverse,
    ]);
    expect(compatible.summary.excluded.incompatible).toBe(1);
    const deprecated = await query(project, rev, {
      filter: { deprecation: 'only' },
    });
    expect(deprecated.page.records[0].status).toEqual({
      compatibility: 'unconstrained',
      deprecated: true,
      replacement: { entityIndex: all.page.records[1].entityIndex },
    });
    expect(entities(deprecated)).toEqual([textPrimary]);
    const related = await query(project, rev, {
      filter: { relatedTo: address(textInverse), deprecation: 'only' },
    });
    expect(related.page.records[0].why[0]).toMatchObject({
      relation: 'related',
      basis: 'declared',
    });
    const empty = await query(project, rev, { filter: { kinds: ['token'] } });
    expect(empty.page.records.at(-1).entity).toEqual(textPrimary);
    for (const text of ['!', ' '])
      await expect(
        query(project, rev, { text, filter: { kinds: ['token'] } }),
      ).resolves.toEqual(empty);
    const replacementRev = await setDefinition(project, (definition) => {
      definition.tokens.spacing.zero.meta = {
        terms: ['legacyzero'],
        deprecated: { reason: 'Obsolete', replacement: token('spacing.sm') },
      };
    });
    const replacement = await query(project, replacementRev, {
      text: 'legacyzero',
      filter: { deprecation: 'exclude' },
    });
    expect(entities(replacement)).toEqual([token('spacing.sm')]);
    expect(replacement.page.records[0].why.at(-1)).toMatchObject({
      via: 'suggestion',
      basis: 'declared',
      relation: 'replacement',
    });
  } finally {
    await project.close();
  }
});

test('the query pages partition the ranked results and preserve selectors and effective limits', async () => {
  const project = await openAgentProject();
  try {
    const rev = await project.revision();
    const input = {
      rev,
      text: 'spacing colors',
      filter: {
        kinds: ['token', 'recipe', 'variant', 'value'],
        property: { key: 'color', show: 'all' },
      },
    };
    const all = await query(project, rev, input);
    expect(all.page.total).toBeGreaterThan(2);
    for (const view of ['compact', 'detail']) {
      for (const requested of [1, 2, 256]) {
        let next = {
          operation: 'query',
          view,
          input: { ...input, page: { offset: 0, limit: requested } },
        };
        const records = [];
        while (next !== null) {
          const response = await follow(project.dispatch, next);
          const result = resultOf(response);
          expect(result.summary).toEqual(all.summary);
          expect(response.page.total).toBe(all.page.total);
          expect(response.page.offset).toBe(records.length);
          records.push(...result.page.records);
          next = continuationOf(
            response,
            next,
            response.page.nextOffset,
            Math.min(requested, view === 'compact' ? 20 : 256),
          );
          expect(records.length).toBeLessThanOrEqual(all.page.total);
        }
        expect(records).toEqual(all.page.records);
      }
    }
    const beyond = await query(project, rev, {
      ...input,
      page: { offset: Number.MAX_SAFE_INTEGER, limit: 1 },
    });
    expect(beyond.page.records).toEqual([]);
    expect(beyond.page.total).toBe(all.page.total);
  } finally {
    await project.close();
  }
});

test('BV-4: long entity addresses round-trip through match, describe and record references at their revision', async () => {
  const project = await openAgentProject();
  const foreign = await openAgentProject();
  try {
    const recipe = 'lengthy'.padEnd(10000, 'x');
    const longCategory = 'q'.repeat(257);
    const rev = await setDefinition(project, (definition) => {
      definition.recipes[recipe] = {
        base: {},
        variants: { tone: { default: {} } },
        defaultVariants: { tone: 'default' },
      };
      definition.tokens[longCategory] = {
        atom: { value: '1px', visibility: 'public' },
      };
    });
    const lookup = await project.dispatch('describe', {
      rev,
      entity: address({ recipe }),
    });
    expect(lookup.outcome).toBe('invalid-input');
    const detail = await query(project, rev, {
      text: 'lengthy',
      filter: { kinds: ['recipe'] },
    });
    const [root] = detail.page.records;
    expect(root.entity).toEqual({ recipe });
    const input = {
      rev,
      text: 'lengthy',
      filter: { relatedTo: index(root.entityIndex) },
      page: { offset: 0, limit: 256 },
    };
    const response = await project.dispatch('query', input);
    expect(resultOf(response).page.total).toBe(3);
    const start = response.references.find(
      ({ operation }) => operation === 'records.read',
    );
    expect(start.input.address).toEqual({
      kind: 'match',
      text: input.text,
      filter: input.filter,
      index: 0,
    });
    const loaded = await readReferenced(project.dispatch, start);
    expect(JSON.parse(loaded.text).entity).toEqual({ recipe });
    expect(JSON.parse(loaded.text).entityDigest).toBe(root.entityDigest);
    expect(sha256(loaded.text)).toBe(response.withheld[0].sha256);
    const describe = await project.dispatch('describe', {
      rev,
      entity: index(root.entityIndex),
    });
    resultOf(describe);
    expect(describe.withheld[0].address).toEqual({
      kind: 'entity',
      index: root.entityIndex,
    });
    const entityRead = await readReferenced(
      project.dispatch,
      describe.references.find(({ operation }) => operation === 'records.read'),
    );
    expect(JSON.parse(entityRead.text).entity).toEqual(root.entity);
    const next = continuationOf(
      response,
      { operation: 'query', view: 'compact', input },
      response.page.nextOffset,
      20,
    );
    expect(next.input.page.offset).toBe(1);
    expect(resultOf(await follow(project.dispatch, next)).page.total).toBe(3);

    const categories = resultOf(
      await project.dispatch('describe', {
        rev,
        entity: address({ system: true }),
      }),
    );
    const categoryIndex =
      categories.page.records[0].enforced.tokenCategories.indexOf(longCategory);
    expect(categoryIndex).toBeGreaterThanOrEqual(0);
    const selector = { kind: 'category-index', index: categoryIndex };
    const long = await query(project, rev, { filter: { category: selector } });
    expect(entities(long)).toEqual([token(`${longCategory}.atom`)]);
    const candidates = resultOf(
      await project.dispatch('diagnostics.candidates', {
        rev,
        domain: selector,
      }),
    );
    expect(
      candidates.page.records.map(({ tokenId }) => token(tokenId)),
    ).toEqual(entities(long));

    await project.session.applyChanges(emptyMutation(rev));
    const newStatus = await project.dispatch('session.status', {});
    expect(newStatus.identities.discovery).toEqual(
      response.identities.discovery,
    );
    for (const reference of [start, next]) {
      const stale = await follow(project.dispatch, reference);
      expect(stale.failure.reason).toBe('revision-mismatch');
      expect(stale.outcome).toBe('stale-revision');
      const other = await follow(foreign.dispatch, reference);
      expect(other.failure.reason).toBe('foreign-identity');
      expect(other.outcome).toBe('invalid-input');
    }
  } finally {
    await project.close();
    await foreign.close();
  }
});

test('private-only changes leave the vocabulary index and result unchanged and selectors indistinguishable', async () => {
  const project = await openAgentProject();
  try {
    const before = await project.revision();
    const projectionAt = async (rev) =>
      (
        await project.session[compiler.AGENT_SESSION_HOOKS].discoverySnapshot(
          rev,
          'query',
        )
      ).value;
    const old = await projectionAt(before);
    const firstTable = compiler.tableOf(old);
    const result = await query(project, before);
    const rev = await setDefinition(project, (definition) => {
      definition.tokens.qhidden = {
        secretword: {
          value: '6px',
          visibility: 'private',
          meta: { description: 'private sentinel metadata' },
        },
      };
      definition.recipes.secretRecipe = {
        base: {},
        visibility: 'private',
        variants: { tone: { uniquevalue: {} } },
      };
    });
    const next = await projectionAt(rev);
    expect(compiler.tableOf(next)).toBe(firstTable);
    expect(await query(project, rev)).toEqual(result);
    expect(JSON.stringify(result)).not.toMatch(
      /secretword|secretRecipe|uniquevalue|private sentinel/,
    );
    const normalized = [];
    for (const [name, requestId] of [
      ['secretRecipe', 'a'],
      ['absent', 'bbbb'],
      ['constructor', 'cccccccc'],
    ]) {
      const response = await project.dispatch(
        'query',
        { rev, filter: { relatedTo: address({ recipe: name }) } },
        { requestId },
      );
      expect(resultOf(response).summary.resolution.relatedTo).toBe('unknown');
      expect(response.page.total).toBe(0);
      normalized.push(response);
    }
    expect(
      new Set(normalized.map(({ limits }) => limits.responseBytes)).size,
    ).toBe(3);
    expect(
      new Set(
        normalized.map((response) =>
          JSON.stringify({
            ...response,
            requestId: null,
            limits: { ...response.limits, responseBytes: null },
          }),
        ),
      ).size,
    ).toBe(1);

    const current = await setDefinition(project, (definition) => {
      definition.tokens.colors.text.primary.meta = {
        terms: ['consumerkeyword'],
      };
    });
    const changed = await projectionAt(current);
    expect(compiler.tableOf(changed)).not.toBe(firstTable);
    expect(
      entities(await query(project, current, { text: 'consumerkeyword' })),
    ).toEqual([textPrimary]);
    const stale = await project.dispatch('query', { rev: before });
    expect(stale.failure.reason).toBe('revision-mismatch');
  } finally {
    await project.close();
  }
});

test('malformed text is rejected and admitted ill-formed identifiers are indexed verbatim', async () => {
  const project = await openAgentProject();
  try {
    const rev = await setDefinition(project, (definition) => {
      definition.tokens.spacing['zq\uD800tok'] = {
        value: '7px',
        visibility: 'public',
      };
      definition.tokens['xk\uD800cat'] = {
        ordinary: { value: '8px', visibility: 'public' },
      };
      definition.recipes['wv\uD800rec'] = {
        slots: ['label'],
        base: { label: {} },
      };
    });
    for (const [text, reason] of [
      ['\uD800', 'ill-formed-text'],
      ['\u0344'.repeat(128), 'text-not-normalized'],
      [
        Array.from({ length: 17 }, (_, i) => `w${i}`).join(' '),
        'too-many-terms',
      ],
      ['é'.repeat(129), 'schema-max-length'],
    ]) {
      const response = await project.dispatch('query', { rev, text });
      expect(response.outcome).toBe('invalid-input');
      expect(response.failure.reason).toBe(reason);
    }
    for (const kinds of [[], ['token', 'token']]) {
      const response = await project.dispatch('query', {
        rev,
        filter: { kinds },
      });
      expect(response.failure.reason).toBe('invalid-kinds');
    }
    expect(
      (await query(project, rev, { text: 'é'.repeat(128) })).summary.terms,
    ).toEqual(['é'.repeat(128)]);
    for (const [term, matched, field, entity] of [
      ['zq', 'zq\uD800tok', 'name', token('spacing.zq\uD800tok')],
      ['xk', 'xk\uD800cat', 'name', token('xk\uD800cat.ordinary')],
      ['wv', 'wv\uD800rec', 'name', { recipe: 'wv\uD800rec' }],
      ['wv', 'wv\uD800rec', 'parent', { recipe: 'wv\uD800rec', slot: 'label' }],
    ]) {
      const { page } = await query(project, rev, { text: term });
      expect(page.total).toBe(term === 'wv' ? 2 : 1);
      expect(
        page.records.find(
          (row) => JSON.stringify(row.entity) === JSON.stringify(entity),
        ).why[0],
      ).toEqual({
        via: 'text',
        basis: 'enforced',
        term,
        matched,
        field,
        hit: 'prefix',
        cost: field === 'name' ? 1 : 7,
      });
    }
    const { value: projection } = await project.session[
      compiler.AGENT_SESSION_HOOKS
    ].discoverySnapshot(rev, 'query');
    expect(compiler.tableOf(projection).postings.get('xk\uD800cat')).toEqual([
      { index: expect.any(Number), field: 0 },
      { index: expect.any(Number), field: 3 },
    ]);
  } finally {
    await project.close();
  }
});

test('a failed definition withholds discovery and exposes only the generic precondition failure', async () => {
  const project = await openAgentProject();
  try {
    const absent = await setDefinition(project, (definition) => {
      definition.tokens.colors.text.primary.meta = {
        description: 'Uses spacing.confidential',
      };
    });
    resultOf(await project.dispatch('query', { rev: absent }));
    const refused = await setDefinition(project, (definition) => {
      definition.tokens.spacing.confidential = {
        value: '1px',
        visibility: 'private',
      };
      definition.tokens.colors.text.primary.meta = {
        description: 'Uses spacing.confidential',
      };
    });
    const b = await project.dispatch(
      'query',
      { rev: refused },
      { requestId: 'private-name-refusal' },
    );
    const cycle = await setDefinition(project, (definition) => {
      definition.tokens.colors.text.primary.ref = 'colors.text.primary';
    });
    const a = await project.dispatch(
      'query',
      { rev: cycle },
      { requestId: 'cycle' },
    );
    for (const response of [a, b]) {
      checkSize(response);
      expect(response.outcome).toBe('constraint-violation');
      expect(response.failure).toEqual({
        stage: 'bootstrap',
        reason: 'design-system-unavailable',
        precondition: 'design-system-current',
        capability: null,
        retry: 'after-refresh',
      });
      expect(response.identities.discovery).toBeUndefined();
      expect(response.result).toBeNull();
      expect(JSON.stringify(response)).not.toMatch(
        /spacing\.confidential|metadata\.private/,
      );
    }
    expect(a.limits.responseBytes).not.toBe(b.limits.responseBytes);
    const normalized = (response) =>
      JSON.stringify(
        {
          ...response,
          requestId: null,
          limits: { ...response.limits, responseBytes: null },
        },
        (key, value) => (key === 'revisionId' ? 0 : value),
      );
    expect(normalized(a)).toBe(normalized(b));
  } finally {
    await project.close();
  }
});
