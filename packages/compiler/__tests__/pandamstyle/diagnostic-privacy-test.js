/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

jest.mock('node:crypto', () => ({
  ...jest.requireActual('node:crypto'),
  randomUUID: () => 'f3dc2431-493d-4700-998d-74b476fe2ccb',
}));

const fs = require('node:fs');
const {
  compiler,
  emptyMutation,
  openAgentProject,
  request,
} = require('./agent-helpers');
const { openProject } = require('./session-helpers');
const { evaluateDefinitionText } = require('./pms-helpers');
const file = 'src/privacy.js';
const header =
  "import { create, token, recipes } from '../generated/design.pandamstyle';\n";

let sharedFixture;
beforeAll(() => {
  sharedFixture = openProject('valid');
});

afterEach(() => {
  // Observations within a test share the same project and source path.
  fs.rmSync(sharedFixture.src(file), { force: true });
});

async function observe(tokenValue, input, tokenVisibility = 'private') {
  const session = sharedFixture.openPublicSession({
    projectId: 'diagnostic-privacy',
  });
  try {
    const binding = await compiler.createAgentBinding({
      session,
      initialize: true,
    });
    const capability = binding.mintCapability({ grants: ['consult'] });
    const dispatch = (name, data, extra) =>
      binding.dispatch(request(name, data, extra), { capability });
    const definition = evaluateDefinitionText(
      sharedFixture.sharedDefinitionPath,
    );
    if (tokenValue != null) {
      definition.tokens.spacing.privacyProbe = {
        value: tokenValue,
        visibility: tokenVisibility,
      };
      definition.recipes.privacyProbe = {
        visibility: 'private',
        slots: ['secretSlot'],
        base: { secretSlot: { display: 'block' } },
      };
    }
    if (input != null)
      fs.writeFileSync(sharedFixture.src(file), header + input);
    await session.applyChanges({
      ...emptyMutation((await session.current()).revision),
      definition,
    });
    const rev = (await session.current()).revision;
    const check = await dispatch('check', { rev }, { view: 'detail' });
    const compact = await dispatch('check', { rev });
    const audit = await dispatch('audit.compute', { rev });
    const auditRead = await dispatch('audit.read', { rev });
    const status = await dispatch('session.status', {});
    const affected = await dispatch('diagnostics.affected', { rev });
    const describe = await dispatch('describe', {
      rev,
      entity: { kind: 'address', address: { token: 'spacing.md' } },
    });
    const guessed = await dispatch('describe', {
      rev,
      entity: { kind: 'address', address: { token: 'spacing.privacyProbe' } },
    });
    const vocabulary = await dispatch('diagnostics.candidates', {
      rev,
      domain: { kind: 'category', category: 'spacing' },
    });
    expect(audit.outcome).toBe('success');
    expect(auditRead.outcome).toBe('success');
    expect(status.outcome).toBe('success');
    expect(affected.outcome).toBe('success');
    expect(describe.outcome).toBe('success');
    if (tokenValue != null && tokenVisibility === 'public') {
      expect(guessed.outcome).toBe('success');
    } else {
      expect(guessed.failure.reason).toBe('unknown-entity');
    }
    expect(vocabulary.result.page.records.length).toBeGreaterThan(0);
    const diagnostic = check.result.document.diagnostics[0];
    const candidateQuery = diagnostic?.candidatesQuery;
    const candidates = [];
    if (candidateQuery?.method === 'diagnostics.candidates') {
      let offset = 0;
      do {
        const reply = await dispatch('diagnostics.candidates', {
          rev,
          domain: candidateQuery.domain,
          page: { offset, limit: 20 },
        });
        expect(reply.outcome).toBe('success');
        candidates.push(reply);
        const nextOffset = reply.page.nextOffset;
        if (nextOffset != null) expect(nextOffset).toBeGreaterThan(offset);
        offset = nextOffset;
      } while (offset != null);
    }
    const entries = [];
    if (diagnostic?.identity != null) {
      const { id, site, anchor, scope, sourceDigest } = diagnostic.identity;
      entries.push({
        id,
        site,
        anchor,
        scope,
        sourceDigest,
        code: diagnostic.code,
        rule: diagnostic.rule,
      });
    }
    const comparison = await dispatch('diagnostics.compare', {
      rev,
      baseline: { origin: rev, entries },
    });
    expect(comparison.outcome).toBe('success');
    const record =
      check.result.document.diagnosticsTotal === 0
        ? null
        : await dispatch(
            'records.read',
            {
              rev,
              address: { kind: 'diagnostic', index: 0 },
              page: { offset: 0, limit: 6592 },
            },
            { view: 'detail' },
          );
    if (record != null) expect(record.outcome).toBe('success');
    return {
      check,
      compact,
      audit,
      auditRead,
      status,
      affected,
      describe,
      guessed,
      vocabulary,
      candidates,
      comparison,
      record,
    };
  } finally {
    await session.close();
  }
}

test('accepted private-only changes are indistinguishable in check, status and audit.compute', async () => {
  const first = await observe('4px');
  const control = await observe('4px');
  const other = await observe('7px');
  const missing = await observe(null);
  expect(first.check.result.document.ok).toBe(true);
  expect(other.check.result.document.ok).toBe(true);
  expect(first.check.identities.designSystem.registryDigest).toBeNull();
  expect(first.audit.result.audit.canonical.sha256).toBeNull();
  expect(JSON.stringify(first)).toBe(JSON.stringify(control));
  expect(JSON.stringify(first)).toBe(JSON.stringify(other));
  expect(JSON.stringify(first)).toBe(JSON.stringify(missing));
  expect(JSON.stringify(first)).not.toMatch(/privacyProbe|secretSlot/);
});

test('publication retains its attestation while the consultation omits artifact digests', async () => {
  const project = await openAgentProject();
  try {
    const rev = await project.revision();
    const receipt = await project.session.compile(rev);
    expect(receipt.artifactDigest).toEqual(expect.any(String));
    expect(receipt.designSystem.registryDigest).toEqual(expect.any(String));
    const check = await project.dispatch('check', { rev });
    const publicIdentity = {
      systemId: receipt.designSystem.systemId,
      registryDigest: null,
    };
    expect(check.identities.designSystem).toEqual(publicIdentity);
    expect(check.result.document.designSystem).toEqual(publicIdentity);
    expect(check.result.document.generation).toMatchObject({
      published: true,
      artifactDigest: null,
    });
  } finally {
    await project.close();
  }
});

test.each([
  "export const s = create({ box: { padding: token('spacing.privacyProbe') } });",
  "export const s = create({ box: { color: token('spacing.privacyProbe') } });",
  'export const s = recipes.privacyProbe().secretSlot;',
])(
  'a private name and an absent name have identical consumer evidence for %s',
  async (source) => {
    const absent = await observe(null, source);
    const present = await observe('7px', source);
    expect(absent.check.result.document.ok).toBe(false);
    expect(present.check.result.document.ok).toBe(false);
    expect(JSON.stringify(present)).toBe(JSON.stringify(absent));
  },
);

test.each([
  [
    'spacing.privacyProbe',
    "export const value = token('spacing.privacyProbe');",
  ],
  [
    'spacing.privacyProbe',
    "const id = 'spacing.privacyProbe'; export const value = token(id);",
  ],
  ['constructor', "export const value = token('constructor');"],
])(
  'residual token %s is denied with public discovery for %s',
  async (id, source) => {
    const absent = await observe(null, source);
    const control = await observe(null, source);
    const present = await observe('7px', source);
    for (const { check, compact } of [absent, present]) {
      for (const reply of [check, compact]) {
        expect(reply.outcome).toBe('constraint-violation');
        const { document } = reply.result;
        expect(document.ok).toBe(false);
        expect(document.diagnosticsTotal).toBe(1);
        expect(document.diagnostics[0]).toMatchObject({
          code: 'PMS_UNKNOWN_TOKEN',
          rule: 'registry.tokens',
          context: { tokenId: id },
          fixes: [{ kind: 'use-declared-token', applicability: 'placeholder' }],
          expected: {
            domain: {
              kind: 'token',
              scope: 'consumer-visible',
              complete: true,
            },
          },
        });
        expect(document.diagnostics[0].context).not.toHaveProperty('property');
      }
    }
    const domain = absent.check.result.document.diagnostics[0].expected.domain;
    const records = absent.candidates.flatMap(
      ({ result }) => result.page.records,
    );
    expect(records).toHaveLength(domain.total);
    expect(records).toEqual(
      expect.arrayContaining([
        { value: 'spacing.md' },
        { value: 'colors.text.primary' },
      ]),
    );
    expect(records).not.toContainEqual({ value: 'spacing.privacyProbe' });
    expect(records).not.toContainEqual({ value: 'colors.gray.900' });
    expect(JSON.stringify(control)).toBe(JSON.stringify(absent));
    expect(JSON.stringify(present)).toBe(JSON.stringify(absent));
  },
);

test.each([
  ['spacing.md', 'private'],
  ['colors.text.primary', 'private'],
  ['spacing.privacyProbe', 'public'],
])(
  'a public residual token %s still validates',
  async (id, probeVisibility) => {
    const result = await observe(
      '7px',
      `export const value = token('${id}');`,
      probeVisibility,
    );
    for (const reply of [result.check, result.compact]) {
      expect(reply.outcome).toBe('success');
      expect(reply.result.document.ok).toBe(true);
      expect(reply.result.document.diagnosticsTotal).toBe(0);
    }
  },
);

test('compare refuses position continuity on edited source and orders missing evidence', async () => {
  const project = await openAgentProject();
  try {
    const check = async (source) => {
      fs.writeFileSync(project.fixture.src(file), header + source);
      await project.session.applyChanges(
        emptyMutation(await project.revision()),
      );
      const rev = await project.revision();
      const result = await project.dispatch('check', { rev });
      return { rev, diagnostic: result.result.document.diagnostics[0] };
    };
    const first = await check(
      "export const s = create({ box: { display: 'bad' } });",
    );
    const { id, site, anchor, scope, sourceDigest } = first.diagnostic.identity;
    const entry = {
      id,
      site,
      anchor,
      scope,
      sourceDigest,
      code: first.diagnostic.code,
      rule: first.diagnostic.rule,
    };
    const baseline = { origin: first.rev, entries: [entry] };
    expect(anchor).toBe('position');
    const changed = await check(
      "\nexport const s = create({ box: { display: 'other' } });",
    );
    const compare = (rev, entries = baseline.entries) =>
      project.dispatch('diagnostics.compare', {
        rev,
        baseline: { origin: baseline.origin, entries },
      });
    expect((await compare(changed.rev)).result.page.records).toEqual([
      { index: 0, state: 'unknown', evidence: 'unanchored-source-changed' },
    ]);
    expect(
      (
        await compare(changed.rev, [
          { ...entry, scope: { kind: 'file', file: 'missing.js' } },
        ])
      ).result.page.records[0].evidence,
    ).toBe('evidence-unavailable');
    const definition = project.definition();
    definition.tokens = {};
    await project.session.applyChanges({
      ...emptyMutation(changed.rev),
      definition,
    });
    const broken = await project.revision();
    await project.dispatch('check', { rev: broken });
    expect(
      (await compare(broken, [entry, { ...entry, anchor: 'private-entity' }]))
        .result.page.records,
    ).toEqual([
      { index: 0, state: 'unknown', evidence: 'design-system-unavailable' },
      { index: 1, state: 'unknown', evidence: 'private-anchor' },
    ]);
    const repaired = await check(
      "export const s = create({ box: { display: 'block' } });",
    );
    // A changed definition is retained until explicitly replaced.
    await project.session.applyChanges({
      ...emptyMutation(repaired.rev),
      definition: project.definition(),
    });
    const clean = await project.revision();
    expect(
      (await project.dispatch('check', { rev: clean })).result.document.ok,
    ).toBe(true);
    expect((await compare(clean)).result.page.records[0]).toEqual({
      index: 0,
      state: 'resolved',
      evidence: 'revision-accepted',
    });
    expect(
      (
        await compare(clean, [
          { ...entry, scope: { kind: 'file', file: 'missing.js' } },
        ])
      ).result.page.records[0],
    ).toEqual({ index: 0, state: 'unknown', evidence: 'evidence-unavailable' });
    fs.unlinkSync(project.fixture.src(file));
    await project.session.applyChanges(emptyMutation(clean));
    const removed = await project.revision();
    expect(
      (await project.dispatch('check', { rev: removed })).result.document.ok,
    ).toBe(true);
    expect((await compare(removed)).result.page.records[0]).toEqual({
      index: 0,
      state: 'unknown',
      evidence: 'scope-absent',
    });
  } finally {
    await project.close();
  }
});

test('compare pages the same bound import as persisting, then superseded', async () => {
  const project = await openAgentProject();
  try {
    const check = async (requestPath, prefix = '') => {
      fs.writeFileSync(
        project.fixture.src(file),
        `${prefix}import imported from '@stylexjs/stylex/${requestPath}';`,
      );
      await project.session.applyChanges(
        emptyMutation(await project.revision()),
      );
      const rev = await project.revision();
      const result = await project.dispatch('check', { rev });
      return { rev, diagnostic: result.result.document.diagnostics[0] };
    };
    const first = await check('a');
    const { id, site, anchor, scope, sourceDigest } = first.diagnostic.identity;
    expect(anchor).toBe('structural');
    const entry = {
      id,
      site,
      anchor,
      scope,
      sourceDigest,
      code: first.diagnostic.code,
      rule: first.diagnostic.rule,
    };
    const baseline = { origin: first.rev, entries: [entry, entry] };
    const moved = await check('a', '\n');
    const same = await project.dispatch('diagnostics.compare', {
      rev: moved.rev,
      baseline,
      page: { offset: 0, limit: 1 },
    });
    expect(same.result.page.records).toEqual([
      { index: 0, state: 'persisting', evidence: 'same-id' },
    ]);
    expect(same.references).toEqual([]);
    const next = await project.dispatch('diagnostics.compare', {
      rev: moved.rev,
      baseline,
      page: { offset: same.page.nextOffset, limit: 1 },
    });
    expect(next.result.page.records).toEqual([
      { index: 1, state: 'persisting', evidence: 'same-id' },
    ]);
    const changed = await check('b');
    const response = await project.dispatch('diagnostics.compare', {
      rev: changed.rev,
      baseline,
    });
    expect(response.result.page.records[0]).toEqual({
      index: 0,
      state: 'superseded',
      evidence: 'same-site',
      replacements: [changed.diagnostic.identity.id],
      replacementsTotal: 1,
    });
  } finally {
    await project.close();
  }
});
