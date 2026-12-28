/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { prepareRepairEdits } from '../../src/agent/repair/edits.js';
import {
  applyCandidateEdits,
  captureCandidateBase,
} from '../../src/project/candidate/base.js';
import { hashCandidateBytes } from '../../src/project/candidate/identity.js';
import { emptyMutation, openAgentProject } from './agent-helpers';

const page = 'src/page.tsx';
const rootDir = path.resolve('repair-test-fixture');
const outDir = path.join(rootDir, 'generated');
const revision = { projectId: 'fixture', sessionId: 'test', revisionId: 7 };
const sites = {
  'replace-with-value': 'declaration-value',
  'use-declared-variant-value': 'variant-value',
  'replace-condition': 'condition-key',
  'use-declared-condition': 'condition-key',
  'use-declared-variant': 'variant-key',
  'use-declared-token': 'token-path',
  'use-declared-slot': 'slot-name',
  'use-forwarded-binding': 'import-specifier',
  'remove-the-import': 'import-declaration',
};

function fixture(source, { file = page, overlay = false } = {}) {
  const absolute = path.join(rootDir, file);
  const sourceDigest = hashCandidateBytes(source);
  const base = captureCandidateBase({
    revision,
    designSystem: { digest: 'semantics' },
    discovery: { digest: 'discovery' },
    config: { rootDir, outDir },
    definition: {},
    definitionVersion: 'definition',
    targetsDigest: 'targets',
    sourceHashes: new Map([[absolute, sourceDigest]]),
    hostSourceOverlays: new Map(overlay ? [[absolute, source]] : []),
  });
  const range = (text, type, from = 0) => {
    const start = source.indexOf(text, from);
    expect(start).toBeGreaterThanOrEqual(0);
    return { start, end: start + text.length, type };
  };
  const request = (kind, node, value, applicability = 'valid-choice') => ({
    kind,
    revision,
    value,
    applicability,
    site: { node, file, kind: sites[kind], sourceDigest, via: 'direct' },
  });
  const prepare = (requests, overrides) =>
    prepareRepairEdits(base, {
      file,
      source,
      role: 'page',
      requests,
      ...overrides,
    });
  return { base, range, request, prepare };
}

function expectRefused(result, reason, step = 'inspect-source') {
  expect(result).toEqual({ status: 'refused', reason, next: [{ step }] });
}

function expectText(source, prepared, expected) {
  expect(prepared.status).toBe('prepared');
  expect(applyCandidateEdits(source, prepared.changes[0])).toBe(expected);
}

test('prepares exact UTF-16 ranges for all six classes and preserves unrelated bytes', () => {
  const source =
    '\uFEFF// 🐼 untouched\r\n' +
    "import { old as choose, token as t } from './relay'; // keep\r\n" +
    "const styles = { 'hovr': { gap: t('size.wrong'), order: -3 } };\r\n" +
    'const result = choose({ sze: "large" }).icno;\r\n' +
    'export const page = <span data-label="icno">🐼</span>;\r\n';
  const { base, range, request, prepare } = fixture(source);
  const edits = [
    request(
      'use-forwarded-binding',
      range('old as choose', 'ImportSpecifier'),
      'recipe',
      'equivalent',
    ),
    request('replace-condition', range("'hovr'", 'StringLiteral'), 'hover'),
    request(
      'use-declared-token',
      range("'size.wrong'", 'StringLiteral'),
      'size.small',
    ),
    request('replace-with-value', range('-3', 'UnaryExpression'), -0),
    request('use-declared-variant', range('sze', 'Identifier'), 'size'),
    request(
      'use-declared-variant-value',
      range('"large"', 'StringLiteral'),
      'medium',
    ),
    request('use-declared-slot', range('icno', 'Identifier'), 'icon'),
  ];
  edits[2].site.helper = range('token as t', 'ImportSpecifier');
  const result = prepare(edits);
  expectText(
    source,
    result,
    '\uFEFF// 🐼 untouched\r\n' +
      "import { recipe as choose, token as t } from './relay'; // keep\r\n" +
      "const styles = { 'hover': { gap: t('size.small'), order: -0 } };\r\n" +
      'const result = choose({ size: "medium" }).icon;\r\n' +
      'export const page = <span data-label="icno">🐼</span>;\r\n',
  );
  expect(result).toMatchObject({
    revision: base.revision,
    definitionVersion: base.definitionVersion,
    designSystem: base.designSystem,
    discovery: base.discovery,
    decision: 'caller',
  });
  const expectedSha256 = hashCandidateBytes(source);
  expect(result.changes).toEqual([
    {
      kind: 'edit',
      path: page,
      expectedSha256,
      edits: [
        { start: 27, end: 30, text: 'recipe' },
        { start: 97, end: 103, text: "'hover'" },
        { start: 114, end: 126, text: "'size.small'" },
        { start: 136, end: 138, text: '-0' },
        { start: 169, end: 172, text: 'size' },
        { start: 174, end: 181, text: '"medium"' },
        { start: 185, end: 189, text: 'icon' },
      ],
    },
  ]);
  expect(result.regions).toEqual(
    result.changes[0].edits.map(({ start, end }) => ({
      file: page,
      start,
      end,
      sourceDigest: expectedSha256,
    })),
  );
  expect(prepare([...edits].reverse().concat(edits[2]))).toEqual(result);
});

test('preserves local spelling for a bare named import and the alias gap for an explicit one', () => {
  const source =
    "import { old, previous /* keep */ as  local } from './relay';\nold(); local();";
  const { range, request, prepare } = fixture(source);
  const result = prepare([
    request(
      'use-forwarded-binding',
      range('old', 'ImportSpecifier'),
      'recipe',
      'equivalent',
    ),
    request(
      'use-forwarded-binding',
      range('previous /* keep */ as  local', 'ImportSpecifier'),
      'other',
      'equivalent',
    ),
  ]);
  expect(result.decision).toBe('none');
  expectText(
    source,
    result,
    "import { recipe as old, other /* keep */ as  local } from './relay';\nold(); local();",
  );
});

test('edits an attested namespace token argument and escapes data as a single string', () => {
  const source = "import * as p from './relay';\nconst x = p.token('bad');";
  const { range, request, prepare } = fixture(source);
  const value = "x'); other(); //\\\n";
  const edit = request(
    'use-declared-token',
    range("'bad'", 'StringLiteral'),
    value,
  );
  edit.site.helper = range('* as p', 'ImportNamespaceSpecifier');
  expectText(
    source,
    prepare([edit]),
    "import * as p from './relay';\nconst x = p.token('x\\'); other(); //\\\\\\n');",
  );
  edit.site.helper = range('p', 'Identifier');
  expectRefused(prepare([edit]), 'unsupported-token-binding');
});

test('refuses a shadowed token helper and a batch that changes the helper binding', () => {
  const source =
    "import { token as t } from './relay';\nt('bad');\nfunction f(t) { return t('bad'); }";
  const { range, request, prepare } = fixture(source);
  const helper = range('token as t', 'ImportSpecifier');
  const atTop = request(
    'use-declared-token',
    range("'bad'", 'StringLiteral'),
    'ok',
  );
  atTop.site.helper = helper;
  const inner = {
    ...atTop,
    site: { ...atTop.site, node: range("'bad'", 'StringLiteral', 50) },
  };
  expectRefused(prepare([inner]), 'unsupported-token-binding');
  expectText(source, prepare([atTop]), source.replace("t('bad')", "t('ok')"));
  const changeBinding = request('use-forwarded-binding', helper, 'other');
  expectRefused(prepare([atTop, changeBinding]), 'replacement-guard-failed');
});

test.each([
  ['value use', 'old();', 'binding-in-use'],
  ['TS use', 'type Alias = typeof old;', 'binding-in-use'],
  ['JSX use', 'const page = <old.Part />;', 'binding-in-use'],
  [
    'a directive created by removal',
    '"use client";',
    'replacement-guard-failed',
  ],
])('refuses import removal with %s', (_label, tail, reason) => {
  const declaration = "import old from './forbidden';";
  const { range, request, prepare } = fixture(`${declaration}\n${tail}`);
  expectRefused(
    prepare([
      request(
        'remove-the-import',
        range(declaration, 'ImportDeclaration'),
        undefined,
        'equivalent',
      ),
    ]),
    reason,
  );
});

test('deletes only an unused, equivalent import with no comments inside', () => {
  const declaration = "import old from './forbidden';";
  const source = `// keep\n${declaration} // keep too\nconst x = 1;\n`;
  const { range, request, prepare } = fixture(source);
  const edit = request(
    'remove-the-import',
    range(declaration, 'ImportDeclaration'),
    undefined,
    'equivalent',
  );
  expectText(source, prepare([edit]), '// keep\n // keep too\nconst x = 1;\n');
  expectRefused(
    prepare([{ ...edit, applicability: 'placeholder' }]),
    'unvalidated-choice',
    'inspect-diagnostic',
  );
  const commented = "import old /* keep */ from './forbidden';";
  const other = fixture(commented);
  expectRefused(
    other.prepare([
      other.request(
        'remove-the-import',
        other.range(commented, 'ImportDeclaration'),
        undefined,
        'equivalent',
      ),
    ]),
    'comment-in-region',
  );
});

test.each([
  [
    'collision',
    'const x = { bad: 0, good: 1 };',
    'bad',
    'Identifier',
    'ambiguous-key',
  ],
  [
    'spread sibling',
    'const x = { bad: 0, ...rest };',
    'bad',
    'Identifier',
    'ambiguous-key',
  ],
  [
    'computed key',
    "const x = { ['bad']: 0 };",
    "'bad'",
    'StringLiteral',
    'unsupported-site',
  ],
  ['shorthand', 'const x = { bad };', 'bad', 'Identifier', 'site-guard-failed'],
])(
  'refuses a condition rename with %s',
  (_label, source, text, type, reason) => {
    const { range, request, prepare } = fixture(source);
    expectRefused(
      prepare([request('replace-condition', range(text, type), 'good')]),
      reason,
    );
  },
);

test('applies every valid choice of a compiler diagnostic at its authored key or value', async () => {
  const project = await openAgentProject();
  const file = 'src/repair.js';
  const header =
    "import { create, recipes } from '../generated/design.pandamstyle';\n";
  const check = async (source) => {
    fs.writeFileSync(project.fixture.src(file), source);
    await project.session.applyChanges(emptyMutation(await project.revision()));
    const rev = await project.revision();
    const { result } = await project.dispatch('check', { rev });
    return result.document;
  };
  try {
    for (const [text, node, type, form] of [
      [
        "create({ box: { display: { base: 'block', hovr: 'flex' } } })",
        'hovr',
        'Identifier',
        'map',
      ],
      [
        "create({ box: { display: { base: 'block', '_hovr': 'flex' } } })",
        "'_hovr'",
        'StringLiteral',
        'map',
      ],
      [
        "create({ box: { _hovr: { display: 'flex' } } })",
        '_hovr',
        'Identifier',
        'block',
      ],
      [
        "create({ box: { '_hovr': { display: 'flex' } } })",
        "'_hovr'",
        'StringLiteral',
        'block',
      ],
      ["recipes.button({ variant: 'bad' })", "'bad'", 'StringLiteral'],
    ]) {
      const source = `${header}export const style = ${text};\n`;
      const { diagnostics } = await check(source);
      expect(diagnostics).toHaveLength(1);
      const [{ fixes, candidates, candidatesTotal, identity, revision, role }] =
        diagnostics;
      const [{ kind, applicability }] = fixes;
      expect(applicability).toBe('valid-choice');
      expect(candidates).toHaveLength(candidatesTotal);
      expect(candidates.length).toBeGreaterThan(1);
      const { base, range } = fixture(source, { file });
      for (const { value } of candidates) {
        const site = {
          node: range(node, type),
          file,
          kind: sites[kind],
          form,
          sourceDigest: identity.sourceDigest,
          via: 'direct',
        };
        const result = prepareRepairEdits(
          { ...base, revision },
          {
            file,
            source,
            role,
            requests: [{ kind, applicability, value, revision, site }],
          },
        );
        expect(result).toMatchObject({ status: 'prepared' });
        expect(
          await check(applyCandidateEdits(source, result.changes[0])),
        ).toMatchObject({ ok: true, diagnosticsTotal: 0 });
      }
    }
  } finally {
    await project.close();
  }
});

test.each([
  ['no recorded form', '{ _hovr: { gap: 0 } }', 'hover', undefined],
  [
    'an authored block key as the choice',
    '{ _hovr: { gap: 0 } }',
    '_hover',
    'block',
  ],
  [
    'an occupied block',
    '{ _hovr: { gap: 0 }, _hover: { gap: 1 } }',
    'hover',
    'block',
  ],
  ['an occupied map', '{ _hovr: 0, hover: 1 }', 'hover', 'map'],
])('refuses a condition rename with %s', (_label, object, value, form) => {
  const source = `const x = ${object};`;
  const { range, request, prepare } = fixture(source);
  for (const kind of ['use-declared-condition', 'replace-condition']) {
    const rename = request(kind, range('_hovr', 'Identifier'), value);
    rename.site.form = form;
    expectRefused(prepare([rename]), 'ambiguous-key');
  }
});

test('rejects competing edits to one node and duplicate keys created by a batch', () => {
  const source = 'const x = { first: false, second: 2 };';
  const { range, request, prepare } = fixture(source);
  const first = request(
    'use-declared-variant',
    range('first', 'Identifier'),
    'size',
  );
  const second = request(
    'use-declared-variant',
    range('second', 'Identifier'),
    'size',
  );
  expectRefused(
    prepare([first, { ...first, value: 'tone' }]),
    'overlapping-edits',
  );
  expectRefused(prepare([first, second]), 'replacement-guard-failed');
  expectText(source, prepare([first]), 'const x = { size: false, second: 2 };');
});

test('requires a selected validated value and refuses an already resolved site', () => {
  const source = 'const x = { display: "blcok" };';
  const { range, request, prepare } = fixture(source);
  const repair = request(
    'replace-with-value',
    range('"blcok"', 'StringLiteral'),
    'block',
  );
  expectRefused(
    prepare([{ ...repair, applicability: 'placeholder' }]),
    'unvalidated-choice',
    'inspect-diagnostic',
  );
  expectRefused(
    prepare([{ ...repair, value: undefined }]),
    'choice-required',
    'choose-candidate',
  );
  expectRefused(prepare([{ ...repair, value: 'blcok' }]), 'no-change');
  expectRefused(
    prepare([{ ...repair, kind: 'use-declared-recipe' }]),
    'unsupported-operation',
  );
  expectText(source, prepare([repair]), 'const x = { display: "block" };');
});

test('will not use a position, a wider range, a shared constant or a different digest', () => {
  const source = 'const shared = 1; const style = { order: shared, other: 2 };';
  const { range, request, prepare } = fixture(source);
  const repair = request('replace-with-value', range('2', 'NumericLiteral'), 3);
  expectRefused(prepare([{ ...repair, site: null }]), 'site-not-recorded');
  expectRefused(
    prepare([{ ...repair, revision: { ...revision, revisionId: 6 } }]),
    'revision-mismatch',
    'refresh-diagnostics',
  );
  expectRefused(
    prepare([{ ...repair, site: { ...repair.site, file: 'src/other.tsx' } }]),
    'site-guard-failed',
  );
  expectRefused(
    prepare([{ ...repair, site: { ...repair.site, kind: 'variant-value' } }]),
    'site-guard-failed',
  );
  expectRefused(
    prepare([
      {
        ...repair,
        site: { ...repair.site, node: { start: repair.site.node.start } },
      },
    ]),
    'site-guard-failed',
  );
  expectRefused(
    prepare([
      {
        ...repair,
        site: { ...repair.site, node: range('2 ', 'NumericLiteral') },
      },
    ]),
    'site-guard-failed',
  );
  const initializer = request(
    'replace-with-value',
    range('1', 'NumericLiteral'),
    3,
  );
  expectRefused(prepare([initializer]), 'unsupported-site');
  expectRefused(
    prepare([
      { ...initializer, site: { ...initializer.site, via: 'local-constant' } },
    ]),
    'indirect-site',
  );
  expectRefused(
    prepare([{ ...repair, site: { ...repair.site, sourceDigest: null } }]),
    'source-changed',
    'refresh-diagnostics',
  );
  expectRefused(
    prepare([repair], { source: source + '\n' }),
    'source-changed',
    'refresh-diagnostics',
  );
});

test('refuses uncovered files, generated output, non-page roles and owner overlays', () => {
  const source = 'const x = { order: 2 };';
  const { range, request, prepare } = fixture(source);
  const repair = request('replace-with-value', range('2', 'NumericLiteral'), 3);
  expectRefused(
    prepare([repair], { file: 'src/../src/page.tsx' }),
    'not-a-covered-source',
  );
  expectRefused(
    prepare([repair], { file: 'src/other.tsx' }),
    'not-a-covered-source',
  );
  expectRefused(
    prepare([repair], { role: 'design-system' }),
    'role-denied',
    'request-extension',
  );
  expectRefused(
    fixture(source, { overlay: true }).prepare([repair]),
    'host-overlay',
  );
  expectRefused(
    fixture(source, { file: 'generated/index.js' }).prepare([
      { ...repair, site: { ...repair.site, file: 'generated/index.js' } },
    ]),
    'invalid-change-path',
  );
});

test('preserves a comment inside a literal region by refusing the edit', () => {
  const source = 'const x = { order: - /* keep */ 2 };';
  const { range, request, prepare } = fixture(source);
  const site = range('- /* keep */ 2', 'UnaryExpression');
  expectRefused(
    prepare([request('replace-with-value', site, 0)]),
    'comment-in-region',
  );
});

test('accepts a direct slot member and refuses a computed slot at the same receiver', () => {
  const source =
    "const x = recipes.button().icno; const y = recipes.button()['icno'];";
  const { range, request, prepare } = fixture(source);
  expectText(
    source,
    prepare([
      request('use-declared-slot', range('icno', 'Identifier'), 'icon'),
    ]),
    "const x = recipes.button().icon; const y = recipes.button()['icno'];",
  );
  expectRefused(
    prepare([
      request('use-declared-slot', range("'icno'", 'StringLiteral'), 'icon'),
    ]),
    'unsupported-site',
  );
});

test('enforces input bounds and refuses malformed source without exposing the parser message', () => {
  const source = 'const x = { order: 2 };';
  const { range, request, prepare } = fixture(source);
  const repair = request('replace-with-value', range('2', 'NumericLiteral'), 3);
  expectRefused(prepare([]), 'invalid-request-count');
  expectRefused(prepare(Array(33).fill(repair)), 'invalid-request-count');
  expectRefused(
    prepare([{ ...repair, value: 'x'.repeat(1025) }]),
    'value-too-large',
  );
  expectRefused(
    fixture('é'.repeat(131073)).prepare([repair]),
    'invalid-source-size',
  );
  expectRefused(fixture('\uD800').prepare([repair]), 'invalid-source-encoding');
  expectRefused(
    fixture('const x = {').prepare([repair]),
    'source-not-parseable',
  );
});
