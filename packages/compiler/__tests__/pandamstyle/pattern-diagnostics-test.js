/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compiler, emptyMutation, request } = require('./agent-helpers');

const UNKNOWN = 'PMS_UNKNOWN_PATTERN';
const INVALID = 'PMS_INVALID_PATTERN_PARAMETER';
const DOWNSTREAM = 'PMS_FORBIDDEN_VALUE';
const REGISTRY = compiler.REGISTRY;
const header =
  "import { create, patterns, token } from '../generated/design.pandamstyle';\n";
const neighbor = "\nexport const bad = create({ root: { padding: '19px' } });";
const values = (entries) => entries.map(({ value }) => value);

async function withPage(text, run, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-pd-'));
  const src = path.join(root, 'src');
  const file = path.join(src, 'probe.jsx');
  const outDir = path.join(root, 'generated');
  const definition = {
    systemId: 'pattern-probe',
    tokens: {},
    conditions: { hover: ':hover', focus: ':focus' },
    ...options.definition,
  };
  let session;
  try {
    fs.mkdirSync(src);
    fs.writeFileSync(file, header + text);
    session = compiler.createPublicProjectSession({
      projectId: 'pattern-probe',
      rootDir: root,
      roots: [src],
      outDir,
      definition,
      targets: options.targets,
    });
    const binding = await compiler.createAgentBinding({
      session,
      initialize: true,
    });
    const capability = binding.mintCapability({ grants: ['consult'] });
    const dispatch = async (operation, input, view = 'compact') => {
      const response = await binding.dispatch(
        request(operation, input, { view }),
        {
          capability,
        },
      );
      if (response.result != null)
        expect(
          compiler.validateSchema(
            REGISTRY.byName[operation].output,
            response.result,
          ),
        ).toBeNull();
      return response;
    };
    const revision = async () =>
      (await dispatch('session.status', {})).identities.revision;
    const change = async (changes = {}) =>
      session.applyChanges({ ...emptyMutation(await revision()), ...changes });
    return await run({
      dispatch,
      revision,
      check: async (view) => dispatch('check', { rev: await revision() }, view),
      async edit(next) {
        fs.writeFileSync(file, header + next);
        await change();
      },
      async setTokens(tokens) {
        await change({ definition: { ...definition, tokens } });
      },
      async css() {
        const artifact = await session.readArtifact(
          await revision(),
          'src/probe.jsx',
        );
        return artifact.css.map(({ content }) => content).join('\n');
      },
    });
  } finally {
    try {
      await session?.close();
    } finally {
      fs.rmSync(root, { force: true, recursive: true });
    }
  }
}

async function parity(project) {
  const compact = await project.check('compact');
  const detail = await project.check('detail');
  const { diagnostics, ...facts } = detail.result.document;
  const { diagnostics: prefix, ...compactFacts } = compact.result.document;
  expect(detail.outcome).toBe('constraint-violation');
  expect(compact.outcome).toBe(detail.outcome);
  expect(compactFacts).toEqual(facts);
  expect(facts).toMatchObject({
    ok: false,
    completeness: { status: 'complete' },
  });
  expect(prefix).toEqual(
    diagnostics.map((record) => {
      if (record.candidatesQuery.limit == null) return record;
      const { domain } = record.expected;
      const offered = record.candidatesTotal;
      return {
        ...record,
        candidates: record.candidates.slice(0, 8),
        candidatesTruncated: offered > 8,
        fixes: record.fixes.map((fix) =>
          fix.candidates == null
            ? fix
            : {
                ...fix,
                candidates: { ...fix.candidates, truncated: offered > 8 },
              },
        ),
        expected:
          domain?.entries == null
            ? record.expected
            : {
                ...record.expected,
                domain: {
                  ...domain,
                  entries: domain.entries.slice(0, 8),
                  truncated: domain.total > 8,
                },
              },
        repair:
          domain?.entries == null
            ? record.repair
            : {
                ...record.repair,
                expected: {
                  ...record.repair.expected,
                  domain: {
                    ...record.repair.expected.domain,
                    truncated: domain.total > 8,
                  },
                },
              },
        candidatesQuery: { ...record.candidatesQuery, limit: 8 },
      };
    }),
  );
  return diagnostics;
}

async function pages(project, record, view) {
  const rev = await project.revision();
  const { domain } = record.candidatesQuery;
  const all = [];
  let offset = 0;
  while (offset != null) {
    const response = await project.dispatch(
      'diagnostics.candidates',
      {
        rev,
        domain,
        page: { offset, limit: 2 },
      },
      view,
    );
    expect(response.outcome).toBe('success');
    expect(response.identities.revision).toEqual(rev);
    expect(response.page.offset).toBe(offset);
    all.push(...response.result.page.records);
    const next = response.page.nextOffset;
    if (next != null) expect(next).toBeGreaterThan(offset);
    else expect(all).toHaveLength(response.page.total);
    offset = next;
  }
  return values(all);
}

test.each([
  [
    'patterns.notInCompiler({})',
    UNKNOWN,
    'patterns',
    'unknown-pattern',
    'use-declared-pattern',
    'pattern',
    ['stack', 'inline', 'center', 'grid', 'box'],
  ],
  [
    'patterns.notInCompiler({}, {})',
    INVALID,
    'transform',
    'argument-count',
    'use-static-pattern-arguments',
    null,
    null,
  ],
  [
    'patterns.stack(...[])',
    INVALID,
    'transform',
    'spread-argument',
    'use-static-pattern-arguments',
    null,
    null,
  ],
  [
    'patterns.stack(null)',
    INVALID,
    'patterns',
    'parameter-object',
    'use-static-pattern-object',
    null,
    null,
  ],
  [
    'patterns.stack({notInCompiler: 1})',
    INVALID,
    'patterns',
    'unknown-parameter',
    'use-declared-pattern-parameter',
    'pattern-parameter',
    ['gap', 'align', 'justify'],
  ],
  [
    'patterns.stack({align: {}})',
    INVALID,
    'patterns',
    'empty-condition-map',
    'supply-pattern-parameter-value',
    null,
    null,
  ],
  [
    "patterns.stack({align: {base: 'start', default: 'center'}})",
    INVALID,
    'patterns',
    'conflicting-base-entries',
    'choose-pattern-base-entry',
    null,
    null,
  ],
  [
    'patterns.center({inline: {base: true}})',
    INVALID,
    'patterns',
    'parameter-value',
    'use-pattern-parameter-domain',
    'pattern-value',
    [false, true],
  ],
])(
  '%s provides the machine contract',
  async (expression, code, phase, problem, kind, list, discovered) => {
    await withPage(`export const page = ${expression};`, async (project) => {
      const [diagnostic] = await parity(project);
      const step = list == null ? 'edit-source' : 'discover';
      expect(diagnostic).toMatchObject({
        code,
        phase,
        rule: 'patterns.constrained-domain',
        source: { file: 'src/probe.jsx', line: 2, column: expect.any(Number) },
        coverage: { analysed: true, failed: true },
        role: 'page',
        context: { problem },
        cause: {
          reason: problem,
          confidence: code === UNKNOWN ? 'ambiguous' : 'established',
        },
        fixes: [{ kind, applicability: 'placeholder' }],
        next: [{ step }],
        candidates: [],
        candidatesTotal: 0,
        autofix: null,
        relations: [],
        identity: {
          anchor: 'position',
          sourceDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      });
      expect(diagnostic.context.admitted).toBeUndefined();
      expect(JSON.stringify(diagnostic)).not.toContain('notInCompiler');
      if (phase === 'transform')
        expect(diagnostic.expected.arguments).toEqual({
          maximum: 1,
          spread: false,
          form: 'static-object',
        });
      if (problem === 'parameter-object')
        expect(diagnostic.expected.form).toBe('static-object');
      if (list == null) {
        expect(diagnostic.expected.domain).toBeNull();
        expect(diagnostic.candidatesQuery).toEqual({});
      } else {
        expect(diagnostic.expected.domain.kind).toBe(list);
        expect(await pages(project, diagnostic, 'compact')).toEqual(discovered);
        expect(await pages(project, diagnostic, 'detail')).toEqual(discovered);
      }
    });
  },
);

test('a pattern name is a discovery result even when a spelling edit passes', async () => {
  const text = 'export const page = patterns.grdi({columns: 3});';
  await withPage(text + neighbor, async (project) => {
    const [diagnostic] = await parity(project);
    expect(diagnostic).toMatchObject({
      code: UNKNOWN,
      source: { column: text.indexOf('patterns.grdi') + 1 },
      context: { patternId: null },
      fixes: [{ kind: 'use-declared-pattern', applicability: 'placeholder' }],
    });
    expect(await pages(project, diagnostic, 'detail')).toContain('grid');
    const fixed = text.replace('grdi', 'grid');
    await project.edit(fixed + neighbor);
    expect((await parity(project)).map(({ code }) => code)).toEqual([
      DOWNSTREAM,
    ]);
    await project.edit(fixed);
    expect((await project.check('detail')).outcome).toBe('success');
    expect(await project.css()).toMatch(/grid-template-columns:\s*repeat\(3,/);
  });
});

test.each([
  [
    'patterns.grid({columns: 99})',
    '99',
    [1, 2, 3, 4, 5, 6],
    (value) => `repeat(${value},`,
  ],
  [
    "patterns.stack({align: 'middle'})",
    "'middle'",
    ['start', 'end', 'center', 'stretch', 'baseline'],
    (value) =>
      `align-items:${['start', 'end'].includes(value) ? `flex-${value}` : value}`,
  ],
  [
    "patterns.inline({justify: 'middle'})",
    "'middle'",
    ['start', 'end', 'center', 'between', 'around'],
    (value) =>
      `justify-content:${['start', 'end'].includes(value) ? `flex-${value}` : ['between', 'around'].includes(value) ? `space-${value}` : value}`,
  ],
  [
    "patterns.center({inline: 'yes'})",
    "'yes'",
    [false, true],
    (value) => `display:${value ? 'inline-flex' : 'flex'}`,
  ],
  [
    'patterns.grid({columns: {base: 2, hover: 99, focus: 4}})',
    '99',
    [1, 2, 3, 4, 5, 6],
    (value) => `repeat(${value},`,
  ],
])(
  'compiles each offered replacement in %s with a neighboring error',
  async (expression, invalid, choices, cssValue) => {
    const text = `export const page = ${expression};`;
    await withPage(text + neighbor, async (project) => {
      const [diagnostic, other] = await parity(project);
      expect(other.code).toBe(DOWNSTREAM);
      expect(diagnostic).toMatchObject({
        code: INVALID,
        source: { column: text.indexOf(invalid) + 1 },
        cause: { class: 'composition', reason: 'parameter-value' },
        fixes: [
          {
            kind: 'use-pattern-parameter-domain',
            applicability: 'valid-choice',
            candidates: { kind: 'pattern-value', total: choices.length },
          },
        ],
        next: [{ step: 'choose-candidate' }, { step: 'edit-source' }],
      });
      expect(values(diagnostic.candidates)).toEqual(choices);
      expect(await pages(project, diagnostic, 'compact')).toEqual(choices);
      expect(await pages(project, diagnostic, 'detail')).toEqual(choices);

      const origin = await project.revision();
      const { id, site, anchor, scope, sourceDigest } = diagnostic.identity;
      const baseline = {
        origin,
        entries: [
          {
            id,
            site,
            anchor,
            scope,
            sourceDigest,
            code: INVALID,
            rule: diagnostic.rule,
          },
        ],
      };
      for (const choice of choices) {
        const fixed = text.replace(invalid, JSON.stringify(choice));
        await project.edit(fixed + neighbor);
        expect((await parity(project)).map(({ code }) => code)).toEqual([
          DOWNSTREAM,
        ]);
        await project.edit(fixed);
        expect((await project.check('detail')).outcome).toBe('success');
        const rules = await project.css();
        expect(rules.replace(/\s/g, '')).toContain(cssValue(choice));
        if (expression.includes('hover:')) {
          expect(rules).toMatch(
            /:hover[^{]*\{[^}]*grid-template-columns:\s*repeat\(/,
          );
          expect(rules).toMatch(
            /:focus[^{]*\{[^}]*grid-template-columns:\s*repeat\(4,/,
          );
          expect(rules).toMatch(
            /\.[\w-]+\{[^}]*grid-template-columns:\s*repeat\(2,/,
          );
        }
      }
      const stale = await project.dispatch('diagnostics.candidates', {
        rev: origin,
        domain: diagnostic.candidatesQuery.domain,
        page: { offset: 0, limit: 1 },
      });
      expect(stale.diagnostics[0].code).toBe('PMS_STALE_REVISION');

      await project.edit(text.replace(invalid, 'null') + neighbor);
      expect((await parity(project)).map(({ code }) => code)).toEqual([
        INVALID,
        DOWNSTREAM,
      ]);
      const compared = await project.dispatch('diagnostics.compare', {
        rev: await project.revision(),
        baseline,
        page: { offset: 0, limit: 1 },
      });
      expect(compared.outcome).toBe('success');
      expect(compared.result.page.records).toEqual([
        // The parameter of this binding is still refused.
        { index: 0, state: 'persisting', evidence: 'same-id' },
      ]);
    });
  },
);

test.each([
  [
    'const p = { columns: 99 }; export const page = patterns.grid(p);',
    'indirect record',
  ],
  [
    'const v = 99; export const page = patterns.grid({ columns: v });',
    'indirect value',
  ],
  ['export const page = patterns.grid({ ...{}, columns: 99 });', 'spread'],
  ["export const page = patterns.grid({ ['columns']: 99 });", 'computed key'],
  [
    'export const page = patterns.grid({ columns: 1, columns: 99 });',
    'duplicate key',
  ],
  [
    "export const page = patterns.grid({ columns: 99, gap: '19px' });",
    'other invalid parameter in the same call',
  ],
  [
    'export const page = patterns.grid({ columns: { hover: 99, alias: 4 } });',
    'alias before the edited key',
  ],
  [
    'export const page = patterns.grid({ columns: { hover: 99, zAlias: 4 } });',
    'alias after the edited key',
  ],
])('keeps discovery when editing %s is unproven (%s)', async (text) => {
  await withPage(
    text,
    async (project) => {
      const diagnostics = await parity(project);
      const record = diagnostics.find(
        ({ context }) => context.parameter === 'columns',
      );
      expect(record.fixes[0].applicability).toBe('placeholder');
      expect(record.candidates).toEqual([]);
      expect(await pages(project, record, 'compact')).toEqual([
        1, 2, 3, 4, 5, 6,
      ]);
    },
    {
      definition: {
        conditions: { alias: ':hover', hover: ':hover', zAlias: ':hover' },
      },
    },
  );
});

test('unsupported responsive CSS cannot produce a valid choice under declared targets', async () => {
  const text =
    'export const page = patterns.grid({ columns: { hasChild: 99 } });';
  await withPage(
    text,
    async (project) => {
      const [record] = await parity(project);
      expect(record.fixes[0].applicability).toBe('placeholder');
      expect(record.candidates).toEqual([]);
      expect(await pages(project, record, 'detail')).toEqual([
        1, 2, 3, 4, 5, 6,
      ]);
      await project.edit(text.replace('99', '2'));
      expect((await parity(project)).map(({ code }) => code)).toEqual([
        'PMS_TARGET_CAPABILITY_INCOMPATIBLE',
      ]);
    },
    {
      targets: {
        profiles: ['project:minimum'],
        define: { minimum: { query: 'firefox 100' } },
      },
      definition: { conditions: { hasChild: ':has(.child)' } },
    },
  );
});

test('dynamic parameter values and names stay ambiguous evaluation failures', async () => {
  await withPage(
    'export function first(count) { return patterns.grid({columns: count}); }\n' +
      'export function second(name) { return patterns[name]({}); }',
    async (project) => {
      const records = await parity(project);
      expect(records.map(({ code }) => code)).toEqual([
        'PMS_NON_STATIC_VALUE',
        'PMS_NON_STATIC_VALUE',
      ]);
      expect(records.map(({ cause }) => cause.reason)).toEqual([
        'unsupported-expression',
        'dynamic-name',
      ]);
      for (const record of records) {
        expect(record).toMatchObject({
          cause: {
            class: null,
            confidence: 'ambiguous',
            alternatives: ['composition', 'compiler-capability'],
          },
          fixes: [{ kind: 'make-static', applicability: 'placeholder' }],
          candidates: [],
        });
      }
    },
  );
});

test('spacing discovery uses the owning public revision and private equals absent', async () => {
  const spacing = Object.fromEntries(
    Array.from({ length: 10 }, (_, n) => [
      `p${n}`,
      { value: `${n + 1}px`, visibility: 'public' },
    ]),
  );
  const privateSpacing = {
    ...spacing,
    synthetic: { value: '12px', visibility: 'private' },
  };
  const source = `export const gap = patterns.box({paddingInline: '19px'});
export const tokenGap = patterns.stack({gap: token('spacing.synthetic')});`;
  const withoutRevision = ({
    revision: _revision,
    candidatesQuery,
    ...record
  }) => ({
    ...record,
    candidatesQuery: { ...candidatesQuery, revision: null },
  });
  await withPage(
    source,
    async (project) => {
      const absent = await parity(project);
      expect(absent.map(({ code }) => code)).toEqual([
        INVALID,
        'PMS_UNKNOWN_TOKEN',
      ]);
      const [spacingRecord, unknownToken] = absent;
      expect(spacingRecord).toMatchObject({
        context: { problem: 'spacing-reference' },
        expected: {
          category: 'spacing',
          visibility: 'public',
          domain: { kind: 'token', total: 10 },
        },
        fixes: [{ kind: 'use-spacing-token', applicability: 'placeholder' }],
        candidates: [],
      });
      const admitted = Object.keys(spacing).map((key) => `spacing.${key}`);
      expect(await pages(project, spacingRecord, 'compact')).toEqual(admitted);
      expect(await pages(project, spacingRecord, 'detail')).toEqual(admitted);
      expect(await pages(project, unknownToken, 'detail')).toEqual(admitted);
      await project.setTokens({ spacing: privateSpacing });
      const present = await parity(project);
      expect(present.map(withoutRevision)).toEqual(absent.map(withoutRevision));
      expect(await pages(project, present[0], 'compact')).toEqual(admitted);
      await project.setTokens({
        spacing: { next: { value: '2px', visibility: 'public' } },
      });
      const [changed] = await parity(project);
      expect(await pages(project, changed, 'compact')).toEqual([
        'spacing.next',
      ]);
    },
    { definition: { tokens: { spacing } } },
  );
});
