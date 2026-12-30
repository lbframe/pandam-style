/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const {
  compiler,
  emptyMutation,
  follow,
  openAgentProject,
  readRecord,
  sha256,
} = require('./agent-helpers');

const sourceFile = 'src/actionable.js';
const header =
  "import { create, recipes } from '../generated/design.pandamstyle';\n";

async function checkSource(project, source, options = {}) {
  fs.writeFileSync(project.fixture.src(sourceFile), source);
  await project.session.applyChanges(emptyMutation(await project.revision()));
  const rev = await project.revision();
  return project.dispatch('check', { rev }, options);
}

async function allCandidates(project, first) {
  let reference = first;
  const values = [];
  while (reference != null) {
    const response = await follow(project.dispatch, reference);
    expect(response.outcome).toBe('success');
    values.push(...response.result.page.records.map(({ value }) => value));
    reference = response.references.find(
      ({ operation }) => operation === 'diagnostics.candidates',
    );
  }
  return values;
}

function candidateReference(response) {
  return response.references.find(
    ({ operation }) => operation === 'diagnostics.candidates',
  );
}

test.each([
  [
    'resize',
    'canonical-property',
    'compiler-capability',
    'established',
    'property-outside-compiler-profile',
    'requires-compiler-capability',
    'report',
  ],
  [
    'srOnly',
    'system-resource',
    null,
    'unknown',
    'system-resource-required',
    'unknown',
    'discover',
  ],
  // CE-08.1: a resource of the design system gives these their value.
  ...['animationName', 'backdropFilter'].map((property) => [
    property,
    'system-resource',
    null,
    'unknown',
    'system-resource-required',
    'unknown',
    'discover',
  ]),
  [
    'behavior',
    'incompatible-runtime-requirement',
    'composition',
    'established',
    'incompatible-runtime-requirement',
    'unknown',
    'report',
  ],
])(
  'classifies and routes unsupported %s from its disposition',
  async (
    property,
    disposition,
    kind,
    confidence,
    reason,
    unavailable,
    step,
  ) => {
    const project = await openAgentProject();
    try {
      const response = await checkSource(
        project,
        header + `export const s = create({ box: { ${property}: 'none' } });`,
      );
      expect(response.outcome).toBe('constraint-violation');
      expect(response.result.document.diagnostics).toMatchObject([
        {
          code: 'PMS_UNSUPPORTED_PROPERTY',
          rule: 'supported-properties.not-admitted',
          context: { property, disposition },
          cause: { class: kind, confidence, reason },
          fixes: [{ applicability: 'not-applicable', unavailable }],
          repair: { applicable: false, reason: unavailable },
          candidates: [],
          next: [{ step }],
        },
      ]);
    } finally {
      await project.close();
    }
  },
);

test('a structural declaration offers its validated values, and token-only advice stays token-shaped', async () => {
  const project = await openAgentProject();
  try {
    const result = await checkSource(
      project,
      header +
        "export const s = create({ box: { display: 'incorrect', padding: '7px' } });",
    );
    const { diagnostics } = result.result.document;
    const structural = diagnostics.find(
      ({ rule }) => rule === 'structural-domain',
    );
    const token = diagnostics.find(({ rule }) => rule === 'category-strict');
    expect(structural).toMatchObject({
      cause: { class: 'composition', confidence: 'established' },
      expected: { visibility: null, domain: null },
      fixes: [
        {
          kind: 'replace-with-value',
          applicability: 'valid-choice',
          candidates: { kind: 'value', complete: true },
        },
      ],
      repair: { kind: 'replace-with-value', applicable: true },
      relations: [],
      autofix: null,
    });
    expect(structural.candidates).toContainEqual({ value: 'flex' });
    expect(token.repair.kind).toBe('replace-with-token');
    const ref = {
      operation: 'diagnostics.candidates',
      view: 'compact',
      input: {
        rev: result.identities.revision,
        domain: structural.fixes[0].candidates.domain,
        page: { offset: 0, limit: 1 },
      },
    };
    const values = await allCandidates(project, ref);
    expect(values).toHaveLength(structural.candidatesTotal);
    expect(values).toContain('flex');
    expect(values).not.toContain('incorrect');
  } finally {
    await project.close();
  }
});

test('substitute every offered variant value and distinguish a site failure from another error in the same file', async () => {
  const project = await openAgentProject();
  const source = (value, unrelated = '') =>
    header +
    `export const button = recipes.button({ variant: '${value}' });\n${unrelated}`;
  try {
    const result = await checkSource(project, source('bad'));
    const [diagnostic] = result.result.document.diagnostics;
    expect(diagnostic).toMatchObject({
      code: 'PMS_INVALID_VARIANT_VALUE',
      identity: { anchor: 'structural', sourceDigest: sha256(source('bad')) },
      cause: { class: 'composition', confidence: 'established' },
      fixes: [
        {
          applicability: 'valid-choice',
          target: { recipeId: 'button', axis: 'variant' },
          candidates: { total: 2 },
        },
      ],
    });
    const values = await allCandidates(project, candidateReference(result));
    expect(values).toEqual(['primary', 'secondary']);
    for (const value of values) {
      const clean = await checkSource(project, source(value));
      expect(clean.outcome).toBe('success');
      expect(clean.result.document).toMatchObject({
        ok: true,
        diagnosticsTotal: 0,
      });
    }

    const other = "export const other = recipes.button({ size: 'bad' });";
    const both = await checkSource(project, source('bad', other));
    expect(
      both.result.document.diagnostics.map(({ context }) => context.axis),
    ).toEqual(['variant', 'size']);
    const repaired = await checkSource(project, source(values[0], other));
    expect(repaired.result.document.diagnostics).toHaveLength(1);
    expect(repaired.result.document.diagnostics[0].context.axis).toBe('size');
    expect(repaired.result.document.ok).toBe(false);

    const blocked = await checkSource(
      project,
      header +
        "export const button = recipes.button({ variant: 'bad', size: 'bad' });",
    );
    expect(blocked.result.document.diagnostics[0]).toMatchObject({
      cause: { confidence: 'unknown' },
      fixes: [{ applicability: 'placeholder' }],
      candidates: [],
    });
  } finally {
    await project.close();
  }
});

test('a changed axis changes the bound recipe site while changing an import request preserves its binding site', async () => {
  const project = await openAgentProject();
  try {
    const recipe = async (axis) =>
      (
        await checkSource(
          project,
          header + `export const button = recipes.button({ ${axis}: 'bad' });`,
        )
      ).result.document.diagnostics[0].identity;
    const before = await recipe('variant');
    const after = await recipe('size');
    expect([before.anchor, after.anchor]).toEqual(['structural', 'structural']);
    expect(after.site).not.toBe(before.site);
    expect(after.id).not.toBe(before.id);

    const importRecord = async (binding, suffix, prefix = '') =>
      (
        await checkSource(
          project,
          `${prefix}import ${binding} from '@stylexjs/stylex/${suffix}';\nexport default 0;`,
        )
      ).result.document.diagnostics.find(
        ({ code }) => code === 'PMS_FORBIDDEN_IMPORT',
      );
    const importA = await importRecord('x', 'a');
    const moved = await importRecord('x', 'a', '\n');
    const importB = await importRecord('x', 'b', '\n');
    expect(importA.identity.anchor).toBe('structural');
    expect(importA.identity.id).toBe(moved.identity.id);
    expect(importA.identity.sourceDigest).not.toBe(moved.identity.sourceDigest);
    expect(importB.identity.site).toBe(importA.identity.site);
    expect(importB.identity.id).not.toBe(importA.identity.id);
    expect((await importRecord('y', 'a')).identity.site).not.toBe(
      importA.identity.site,
    );

    const sideEffect = await checkSource(
      project,
      "import '@stylexjs/stylex/a';",
    );
    expect(sideEffect.result.document.diagnostics[0].identity.anchor).toBe(
      'position',
    );
  } finally {
    await project.close();
  }
});

test('both views page the same public discovery set and keep the verdict and total', async () => {
  const project = await openAgentProject();
  try {
    const initial = await project.revision();
    const definition = project.definition();
    const added = Array.from(
      { length: 34 },
      (_, index) => `fixture${String(index).padStart(2, '0')}`,
    );
    for (const id of [...added].reverse())
      definition.recipes[id] = { base: {} };
    definition.recipes.localOnly = { base: {}, visibility: 'private' };
    await project.session.applyChanges({
      ...emptyMutation(initial),
      definition,
    });
    const compact = await checkSource(
      project,
      header + 'export const button = recipes.absent();',
    );
    const rev = compact.identities.revision;
    const detail = await project.dispatch('check', { rev }, { view: 'detail' });
    for (const response of [compact, detail]) {
      expect(response.outcome).toBe('constraint-violation');
      expect(response.result.document).toMatchObject({
        ok: false,
        diagnosticsTotal: 1,
      });
      const { text } = await readRecord(
        project.dispatch,
        rev,
        { kind: 'diagnostic', index: 0 },
        400,
        response.view,
      );
      const diagnostic = JSON.parse(text);
      expect(diagnostic).toMatchObject({
        expected: { domain: { kind: 'recipe', total: added.length + 1 } },
        fixes: [{ applicability: 'placeholder', kind: 'use-declared-recipe' }],
        candidatesTotal: 0,
      });
      expect(
        (await allCandidates(project, candidateReference(response))).sort(),
      ).toEqual(['button', ...added]);
      expect(JSON.stringify(diagnostic)).not.toContain('localOnly');
      expect(diagnostic.expected.domain.entries.length).toBeLessThanOrEqual(
        diagnostic.expected.domain.total,
      );
    }
    await project.session.applyChanges(emptyMutation(rev));
    const stale = await follow(project.dispatch, candidateReference(compact));
    expect(stale.outcome).toBe('stale-revision');
  } finally {
    await project.close();
  }
});

test('required browser incompatibility has evidence and grants no edit', async () => {
  const project = await openAgentProject();
  try {
    const initial = await project.revision();
    const definition = project.definition();
    definition.conditions.stuck = '@container scroll-state(stuck: top)';
    await project.session.applyChanges({
      ...emptyMutation(initial),
      definition,
      config: { targets: { profiles: ['pandamstyle:default@1'] } },
    });
    const response = await checkSource(
      project,
      header +
        "export const s = create({ box: { display: { base: 'block', stuck: 'flex' } } });",
      { view: 'detail' },
    );
    expect(response.outcome).toBe('constraint-violation');
    const diagnostics = response.result.document.diagnostics;
    expect(diagnostics).toHaveLength(2);
    for (const diagnostic of diagnostics) {
      expect(diagnostic).toMatchObject({
        code: 'PMS_TARGET_CAPABILITY_INCOMPATIBLE',
        cause: { class: 'target-incompatibility', confidence: 'established' },
        fixes: [{ kind: 'unknown', applicability: 'not-applicable' }],
        expected: { profile: 'pandamstyle:default@1' },
        candidates: [],
        autofix: null,
      });
      expect(
        diagnostic.context.engines.some(
          ({ state }) => state === 'incompatible',
        ),
      ).toBe(true);
    }
  } finally {
    await project.close();
  }
});

test('a withheld diagnostic reaches its discovery domain from the completed record', async () => {
  const project = await openAgentProject();
  try {
    const response = await checkSource(
      project,
      header + `export const button = recipes.${'x'.repeat(10000)}();`,
    );
    const { diagnosticsTotal, diagnosticsTruncated } = response.result.document;
    expect(diagnosticsTotal).toBe(1);
    expect(diagnosticsTruncated).toBe(true);
    const read = response.references.find(
      ({ operation }) => operation === 'records.read',
    );
    let ref = read;
    let chunk;
    do {
      chunk = await follow(project.dispatch, ref);
      expect(chunk.outcome).toBe('success');
      ref = chunk.references.find(
        ({ operation }) => operation === 'records.read',
      );
    } while (ref != null);
    expect(chunk.result.nextOffset).toBeNull();
    expect(await allCandidates(project, candidateReference(chunk))).toEqual([
      'button',
    ]);
  } finally {
    await project.close();
  }
});

describe('public check after failed bootstrap', () => {
  let project;
  let initial;
  let rev;
  let systemId;

  beforeAll(async () => {
    project = await openAgentProject();
    initial = await project.revision();
    const definition = project.definition();
    systemId = definition.systemId;
    const good = await project.dispatch('check', { rev: initial });
    expect(good).toMatchObject({
      outcome: 'success',
      identities: { revision: initial, designSystem: { systemId } },
      result: { document: { ok: true, diagnosticsTotal: 0 } },
    });
    definition.tokens = {};
    await project.session.applyChanges({
      ...emptyMutation(initial),
      definition,
    });
    rev = await project.revision();
    expect(rev).not.toEqual(initial);
  });

  afterAll(async () => {
    await project?.close();
  });

  test.each([
    ['compact', 1, 1],
    ['compact', 7, 7],
    ['compact', 256, 20],
    ['detail', 1, 1],
    ['detail', 7, 7],
    ['detail', 256, 256],
  ])(
    '%s at page size %i keeps the failed verdict',
    async (view, limit, effectiveLimit) => {
      const failed = await project.dispatch(
        'check',
        { rev, page: { offset: 0, limit } },
        { view },
      );
      expect(failed).toMatchObject({
        operation: 'check',
        view,
        outcome: 'constraint-violation',
        failure: { stage: 'bootstrap', reason: 'design-system-unavailable' },
        identities: {
          revision: rev,
          lastValidDesignSystem: {
            systemId,
            registryDigest: null,
            derivedFromRevision: initial,
          },
        },
        diagnostics: [],
        diagnosticsTotal: 0,
        withheld: [],
        references: [],
        page: {
          offset: 0,
          limit: effectiveLimit,
          returned: 1,
          nextOffset: null,
          total: 1,
          truncated: false,
        },
      });
      expect(failed.identities).not.toHaveProperty('designSystem');
      expect(
        compiler.validateSchema(
          compiler.REGISTRY.byName.check.output,
          failed.result,
        ),
      ).toBeNull();

      const { document } = failed.result;
      expect(document).toMatchObject({
        documentKind: 'pandamstyle-diagnostics-result',
        schemaVersion: 1,
        revision: rev,
        ok: false,
        designSystem: { systemId: null, registryDigest: null },
        completeness: {
          status: 'partial',
          scope: 'declared-project',
          discovery: 'full-discovery',
          evidence: 'filesystem-scan',
          resyncRequired: false,
        },
        diagnosticsTotal: 1,
        diagnosticsTruncated: false,
        // Clearing tokens leaves the dark theme's override without a target.
        diagnostics: [
          {
            code: 'PMS_UNKNOWN_TOKEN',
            rule: 'definition.themes.unknown-override',
            severity: 'error',
            source: { label: 'design-system', file: null },
            context: {
              entity: { theme: 'dark' },
              field: 'tokens',
              token: null,
            },
            revision: rev,
            identity: null,
            cause: {
              class: 'definition',
              confidence: 'established',
              exhaustive: false,
            },
            fixes: [
              {
                kind: 'edit-design-system-definition',
                applicability: 'not-applicable',
                target: { entity: { theme: 'dark' }, field: 'tokens' },
                prerequisites: ['role:design-system'],
                unavailable: 'requires-design-system-role',
              },
            ],
            next: [{ step: 'report' }],
            relations: [],
            candidates: [],
            candidatesTotal: 0,
            expected: { domain: null },
          },
        ],
      });

      const chunkLimit = 256;
      let received = 0;
      let record;
      const read = await readRecord(
        async (name, input, extra) => {
          const response = await project.dispatch(name, input, extra);
          expect(response).toMatchObject({
            operation: 'records.read',
            view,
            outcome: 'success',
            identities: { revision: rev },
          });
          const { bytes, chunk, returned, nextOffset } = response.result;
          record ??= { bytes, sha256: response.result.sha256 };
          expect(response.result).toMatchObject({
            ...record,
            offset: received,
          });
          expect(returned).toBe(Buffer.byteLength(chunk));
          expect(returned).toBeGreaterThan(0);
          expect(returned).toBeLessThanOrEqual(chunkLimit);
          received += returned;
          expect(received).toBeLessThanOrEqual(bytes);
          expect(nextOffset).toBe(received < bytes ? received : null);
          return response;
        },
        rev,
        { kind: 'diagnostic', index: 0 },
        chunkLimit,
        view,
      );
      expect(read.bytes).toBeGreaterThan(chunkLimit);
      expect(received).toBe(read.bytes);
      expect(sha256(read.text)).toBe(read.sha256);
      expect(JSON.parse(read.text)).toEqual(document.diagnostics[0]);
    },
  );

  test('a stale request is refused without a check document', async () => {
    const stale = await project.dispatch('check', { rev: initial });
    expect(stale).toMatchObject({
      outcome: 'stale-revision',
      failure: { stage: 'execution', reason: 'revision-mismatch' },
      result: null,
    });
  });
});
