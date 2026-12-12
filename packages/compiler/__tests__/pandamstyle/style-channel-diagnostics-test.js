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

const header =
  "import { create, patterns, props, themes, token } from '../generated/design.pandamstyle';\n";
const conditionCode = 'PMS_UNKNOWN_CONDITION';
const channelCode = 'PMS_FORBIDDEN_STYLE_CHANNEL';
const spreadCode = 'PMS_UNVERIFIED_JSX_SPREAD';

async function withPage(text, run, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-style-diagnostic-'));
  let session;
  try {
    const src = path.join(root, 'src');
    const file = path.join(src, 'probe.jsx');
    fs.mkdirSync(src);
    fs.writeFileSync(file, header + text);
    session = compiler.createPublicProjectSession({
      projectId: 'style-diagnostic',
      rootDir: root,
      roots: [src],
      outDir: path.join(root, 'generated'),
      targets: options.targets,
      definition: {
        systemId: 'style-probe',
        tokens: {},
        conditions: { hover: ':hover' },
        ...options.definition,
      },
    });
    const binding = await compiler.createAgentBinding({
      session,
      initialize: true,
    });
    const capability = binding.mintCapability({ grants: ['consult'] });
    const dispatch = (name, input, view = 'compact') =>
      binding.dispatch(request(name, input, { view }), { capability });
    const revision = async () =>
      (await dispatch('session.status', {}, 'detail')).identities.revision;
    await run({
      root,
      dispatch,
      revision,
      async check(view = 'detail') {
        return dispatch('check', { rev: await revision() }, view);
      },
      async edit(next) {
        fs.writeFileSync(file, header + next);
        await session.applyChanges(emptyMutation(await revision()));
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

function expectPageSite(record, anchor, source = {}) {
  expect(record).toMatchObject({
    source: {
      file: 'src/probe.jsx',
      line: expect.any(Number),
      column: expect.any(Number),
      label: null,
      ...source,
    },
    role: 'page',
    coverage: { analysed: true, failed: true, origin: 'root' },
    identity: {
      anchor,
      scope: { kind: 'file', file: 'src/probe.jsx' },
      sourceDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
    },
    autofix: null,
    relations: [],
  });
}

async function parity(project) {
  const compact = await project.check('compact');
  const detail = await project.check('detail');
  expect(compact.outcome).toBe('constraint-violation');
  expect(detail.outcome).toBe(compact.outcome);
  const projectDocument = (document, limit) => ({
    ...document,
    diagnostics: document.diagnostics.map((diagnostic) => {
      const { limit: bound, ...candidatesQuery } = diagnostic.candidatesQuery;
      if (bound != null) expect(bound).toBe(limit);
      return { ...diagnostic, candidatesQuery };
    }),
  });
  expect(projectDocument(compact.result.document, 8)).toEqual(
    projectDocument(detail.result.document, 32),
  );
  expect(detail.result.document).toMatchObject({
    ok: false,
    completeness: { status: 'complete' },
  });
  return detail.result.document.diagnostics;
}

test.each([
  [
    'style',
    'export const page = <div style={{ color: "red" }} />;',
    'coverage',
    { attribute: 'style' },
    'position',
  ],
  [
    'raw className',
    'export const page = <div className="raw" />;',
    'coverage',
    { attribute: 'className' },
    'position',
  ],
  [
    'side-effect import',
    "import './bad.css';",
    'imports',
    { source: './bad.css', form: 'import' },
    'position',
  ],
  [
    'bound import',
    "import styles from './bad.module.css';",
    'imports',
    { source: './bad.module.css', form: 'import' },
    'structural',
  ],
  [
    'dynamic import',
    "export const load = () => import('./bad.css');",
    'imports',
    { source: './bad.css', form: 'import()' },
    'position',
  ],
  [
    'unbound require',
    "export const load = () => require('./bad.css');",
    'imports',
    { source: './bad.css', form: 'require()' },
    'position',
  ],
])(
  '%s exposes the forbidden channel without granting an edit',
  async (_title, text, phase, target, anchor) => {
    await withPage(text, async (project) => {
      const [diagnostic] = await parity(project);
      expectPageSite(diagnostic, anchor, { line: 2 });
      expect(diagnostic).toMatchObject({
        code: channelCode,
        rule: 'profile.closed.style-channel',
        phase,
        cause: {
          class: 'composition',
          confidence: 'established',
          exhaustive: false,
        },
        fixes: [
          {
            kind: 'remove-the-channel',
            applicability: 'placeholder',
            target,
            prerequisites: [],
            unavailable: null,
          },
        ],
        repair: { kind: 'remove-the-channel' },
        candidates: [],
        candidatesQuery: {},
        next: [{ step: 'edit-source' }],
      });
    });
  },
);

test('opening later checks by removing a stylesheet does not imply resolution', async () => {
  const invalid =
    "export const sheet = create({ root: { display: { typo: 'block' } } });";
  await withPage("import './bad.css';\n" + invalid, async (project) => {
    const [first] = await parity(project);
    const {
      group: _group,
      schemaVersion: _version,
      ...identity
    } = first.identity;
    const baseline = {
      origin: await project.revision(),
      entries: [{ ...identity, code: first.code, rule: first.rule }],
    };
    expect(first.code).toBe(channelCode);
    await project.edit(invalid);
    const [remaining] = await parity(project);
    expect(remaining.code).toBe(conditionCode);
    const compared = await project.dispatch('diagnostics.compare', {
      rev: await project.revision(),
      baseline,
    });
    expect(compared.outcome).toBe('success');
    expect(compared.result.page.records).toEqual([
      { index: 0, state: 'unknown', evidence: 'unanchored-source-changed' },
    ]);
  });
});

test('an unproven spread stays ambiguous when a nearby escape is removed', async () => {
  const prefix = "const sheet = create({ root: { display: 'block' } });\n";
  const invalid = 'export const Page = (input) => <div {...input} />;';
  await withPage(
    prefix + 'escape(sheet.root);\n' + invalid,
    async (project) => {
      const before = await parity(project);
      expect(before.map(({ code }) => code)).toContain(
        'PMS_UNVERIFIED_PROVENANCE',
      );
      await project.edit(prefix + invalid);
      const after = await parity(project);
      expect(after.map(({ code }) => code)).toEqual([spreadCode]);
      for (const [diagnostic, line] of [
        [before.find(({ code }) => code === spreadCode), 4],
        [after[0], 3],
      ]) {
        expectPageSite(diagnostic, 'position', { line });
        expect(diagnostic).toMatchObject({
          phase: 'coverage',
          rule: 'profile.closed.jsx-spread',
          cause: {
            class: null,
            confidence: 'ambiguous',
            alternatives: ['composition', 'compiler-capability'],
          },
          fixes: [
            {
              kind: 'spread-proven-props',
              applicability: 'placeholder',
              target: {},
              prerequisites: [],
            },
          ],
          candidates: [],
          candidatesQuery: {},
          next: [{ step: 'edit-source' }],
        });
      }
      await project.edit(
        prefix + 'export const Page = () => <div {...props(sheet.root)} />;',
      );
      expect((await project.check()).result.document.ok).toBe(true);
      await project.edit(
        'export const Page = ({ className, style, ...rest }) => <div {...rest} />;',
      );
      expect((await project.check()).result.document.ok).toBe(true);
    },
  );
});

const isolated = [
  [
    'map',
    "export const sheet = create({ root: { display: { typo: 'block' } } });",
    'policy',
    'conditions.named-only',
    { namespace: 'root', property: 'display' },
  ],
  [
    'block',
    "export const sheet = create({ root: { _typo: { display: 'block' } } });",
    'policy',
    'conditions.named-only',
    { namespace: 'root', property: null },
  ],
  [
    'pattern',
    'export const sheet = patterns.grid({ columns: { typo: 2 } });',
    'patterns',
    'patterns.constrained-domain',
    { patternId: 'grid', parameter: 'columns' },
  ],
];

test.each(isolated)(
  '%s offers only site-validated public conditions',
  async (_name, text, phase, rule, target) => {
    const other =
      "\nexport const other = create({ root: { display: 'not-display' } });";
    await withPage(
      text + other,
      async (project) => {
        const diagnostics = await parity(project);
        const diagnostic = diagnostics.find(
          ({ code }) => code === conditionCode,
        );
        expectPageSite(diagnostic, 'structural', {
          line: 2,
          column: text.indexOf('typo:') + 1 - (text.includes('_typo:') ? 1 : 0),
        });
        expect(JSON.stringify(diagnostic)).not.toContain(project.root);
        expect(diagnostic).toMatchObject({
          phase,
          rule,
          cause: { class: 'composition', confidence: 'established' },
          expected: { category: null, domain: null },
          fixes: [
            {
              kind: 'use-declared-condition',
              applicability: 'valid-choice',
              target: { ...target, condition: 'typo' },
              prerequisites: [],
              candidates: {
                kind: 'condition',
                scope: 'consumer-visible',
                complete: true,
                total: 2,
              },
            },
          ],
          next: [{ step: 'choose-candidate' }, { step: 'edit-source' }],
        });
        expect(diagnostic.context).not.toHaveProperty('admitted');
        const { domain } = diagnostic.candidatesQuery;
        const offered = [];
        for (const offset of [0, 1]) {
          const page = await project.dispatch(
            'diagnostics.candidates',
            {
              rev: await project.revision(),
              domain,
              page: { offset, limit: 1 },
            },
            'detail',
          );
          expect(page.outcome).toBe('success');
          expect(page.page.total).toBe(2);
          offered.push(page.result.page.records[0].value);
        }
        expect(offered).toEqual(['hover', 'focus']);
        for (const name of offered) {
          const fixed = text.replace('typo:', `${name}:`);
          await project.edit(fixed + other);
          const remaining = await parity(project);
          expect(remaining.map(({ code }) => code)).toEqual([
            'PMS_FORBIDDEN_VALUE',
          ]);
          await project.edit(fixed);
          expect((await project.check()).result.document.ok).toBe(true);
        }
        await project.edit(text.replace('typo:', 'hasChild:'));
        const [targetError] = await parity(project);
        expect(targetError.code).toBe('PMS_TARGET_CAPABILITY_INCOMPATIBLE');
      },
      {
        targets: {
          profiles: ['project:minimum'],
          define: { minimum: { query: 'firefox 100' } },
        },
        definition: {
          conditions: {
            hover: ':hover',
            focus: ':focus',
            hasChild: ':has(.child)',
          },
        },
      },
    );
  },
);

test.each([
  [
    "export const page = create({ root: { display: { typo: 'bad-value' } } });",
    { confidence: 'unknown', reason: 'no-admissible-entry' },
    'empty-domain',
    'report',
  ],
  [
    "export const page = create({ root: { display: { typo: 'block', hover: 'grid' } } });",
    { confidence: 'unknown', reason: 'no-admissible-entry' },
    'empty-domain',
    'report',
  ],
  [
    "export const page = create({ root: { _typo: { display: 'bad-value' } } });",
    { confidence: 'unknown', reason: 'no-admissible-entry' },
    'empty-domain',
    'report',
  ],
  [
    'export const page = patterns.grid({ columns: { typo: 7 } });',
    { confidence: 'unknown', reason: 'no-admissible-entry' },
    'empty-domain',
    'report',
  ],
  [
    "const x = { typo: 'block' }; export const page = create({ root: { display: x } });",
    { confidence: 'unknown', reason: 'site-admissibility-unproven' },
    null,
    'discover',
  ],
])(
  'does not validate a condition when the site refuses it or the key is unproven %#',
  async (text, cause, unavailable, step) => {
    await withPage(text, async (project) => {
      const [diagnostic] = await parity(project);
      expect(diagnostic).toMatchObject({
        code: conditionCode,
        cause: { class: null, ...cause },
        fixes: [
          {
            applicability:
              unavailable == null ? 'placeholder' : 'not-applicable',
            unavailable,
          },
        ],
        candidates: [],
        next: [{ step }],
      });
      expect(diagnostic.fixes[0]).not.toHaveProperty('candidates');
      expect(diagnostic.expected.domain?.kind ?? null).toBe(
        unavailable == null ? 'condition' : null,
      );
    });
  },
);

test('missing vocabulary, unknown theme and invalid definition retain distinct facts', async () => {
  await withPage(
    isolated[0][1],
    async (project) => {
      const [diagnostic] = await parity(project);
      expect(diagnostic).toMatchObject({
        cause: { class: 'project-vocabulary', confidence: 'established' },
        fixes: [
          { applicability: 'not-applicable', unavailable: 'empty-domain' },
        ],
        next: [{ step: 'request-extension' }],
      });
    },
    { definition: { conditions: {} } },
  );
  await withPage(
    'export const theme = themes.missing;',
    async (project) => {
      const [diagnostic] = await parity(project);
      expectPageSite(diagnostic, 'position');
      expect(diagnostic).toMatchObject({
        rule: 'registry.themes',
        fixes: [
          { target: { themeName: 'missing' }, applicability: 'not-applicable' },
        ],
        candidates: [],
        next: [{ step: 'discover' }],
      });
    },
    { definition: { themes: { light: {} } } },
  );
  await withPage(
    '',
    async (project) => {
      const { result } = await project.check();
      expect(result.document).toMatchObject({
        ok: false,
        completeness: { status: 'partial' },
        diagnostics: [
          {
            code: conditionCode,
            rule: 'definition.conditions.shape',
            role: 'design-system',
            identity: null,
            fixes: [
              {
                kind: 'edit-design-system-definition',
                applicability: 'not-applicable',
                unavailable: 'requires-design-system-role',
              },
            ],
          },
        ],
      });
    },
    { definition: { conditions: { broken: {} } } },
  );
});

test('compact candidate limits preserve the verdict and the exact domain is pageable', async () => {
  const conditions = Object.fromEntries(
    Array.from({ length: 10 }, (_, index) => [`state${index}`, ':hover']),
  );
  await withPage(
    isolated[0][1],
    async (project) => {
      const compact = await project.check('compact');
      const detail = await project.check('detail');
      expect(compact.outcome).toBe('constraint-violation');
      expect(compact.outcome).toBe(detail.outcome);
      const short = compact.result.document;
      const full = detail.result.document;
      expect(short.ok).toBe(full.ok);
      expect(short.ok).toBe(false);
      expect(short.completeness).toEqual(full.completeness);
      expect(short.diagnosticsTotal).toBe(full.diagnosticsTotal);
      const [diagnostic] = short.diagnostics;
      const [complete] = full.diagnostics;
      expect(diagnostic.identity).toEqual(complete.identity);
      expect(diagnostic.candidates).toHaveLength(8);
      expect(diagnostic.candidatesTotal).toBe(10);
      expect(diagnostic.candidatesTruncated).toBe(true);
      expect(complete.candidates).toHaveLength(10);
      expect(complete.candidatesTruncated).toBe(false);
      const { domain } = diagnostic.candidatesQuery;
      const rev = await project.revision();
      const input = { rev, domain, page: { offset: 8, limit: 2 } };
      const reply = await project.dispatch(
        'diagnostics.candidates',
        input,
        'compact',
      );
      expect(reply.result.page.records).toEqual([
        { value: 'state8' },
        { value: 'state9' },
      ]);
      await project.edit(isolated[0][1].replace('typo:', 'state0:'));
      const stale = await project.dispatch(
        'diagnostics.candidates',
        input,
        'compact',
      );
      expect(stale.outcome).toBe('stale-revision');
    },
    { definition: { conditions } },
  );
});

test('a condition anchor survives a moved binding and differs for distinct keys', async () => {
  const text =
    "export const sheet = create({ root: { display: { typo: 'block', other: 'grid' } } });";
  await withPage(text, async (project) => {
    const first = await parity(project);
    expect(first).toHaveLength(2);
    const sites = first.map((entry) => entry.identity.site);
    expect(new Set(sites).size).toBe(2);
    await project.edit('// moved\n' + text);
    const shifted = await parity(project);
    expect(shifted.map((entry) => entry.identity.id)).toEqual(
      first.map((entry) => entry.identity.id),
    );
    expect(shifted[0].identity.sourceDigest).not.toBe(
      first[0].identity.sourceDigest,
    );
    expect(shifted[0].source.line).toBe(first[0].source.line + 1);
  });
});

test('condition proof neither admits a private token nor exposes its value', async () => {
  const text =
    "export const sheet = create({ root: { padding: { typo: token('spacing.syntheticProbe') } } });";
  const canary = '712.375px';
  const observe = (tokens) =>
    withPage(
      text,
      async (project) => {
        const [diagnostic] = await parity(project);
        expect(diagnostic).toMatchObject({
          code: conditionCode,
          cause: { class: null, reason: 'no-admissible-entry' },
          fixes: [
            { applicability: 'not-applicable', unavailable: 'empty-domain' },
          ],
          candidates: [],
        });
        expect(JSON.stringify(diagnostic)).not.toContain(canary);
        await project.edit(text.replace('typo:', 'hover:'));
        const [remaining] = await parity(project);
        expect(remaining.code).toBe('PMS_UNKNOWN_TOKEN');
        expect(JSON.stringify(remaining)).not.toContain(canary);
      },
      { definition: { tokens } },
    );
  await observe({});
  await observe({
    spacing: { syntheticProbe: { value: canary, visibility: 'private' } },
  });
});
