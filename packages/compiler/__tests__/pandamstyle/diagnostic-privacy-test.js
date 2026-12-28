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
const path = require('node:path');
const {
  compiler,
  emptyMutation,
  openAgentProject,
  request,
} = require('./agent-helpers');
const {
  hasLoaderHooks,
} = require('../../src/project/candidate/loader-proof.js');
const { openProject } = require('./session-helpers');
const { evaluateDefinitionText } = require('./pms-helpers');
const { auditDirOf, hashTree, sha256 } = require('./agent-audit-support');
const file = 'src/privacy.js';
const header =
  "import { create, token, recipes } from '../generated/design.pandamstyle';\n";
const resourceGuess = 'privateResourceProbe';
const resourceSelection = `['$resource', '${resourceGuess}']`;
const resourceGuesses = [
  `$use: ${resourceSelection}`,
  `_hover: { $use: ${resourceSelection} }`,
  `boxShadow: ${resourceSelection}`,
  `boxShadow: { hover: ${resourceSelection} }`,
  `backgroundImage: ${resourceSelection}`,
  `border: ${resourceSelection}`,
  `font: ${resourceSelection}`,
  `animation: ${resourceSelection}`,
  `animationName: ${resourceSelection}`,
  `animation: [{ animationName: ${resourceSelection} }]`,
  `opacity: ${resourceSelection}`,
  `display: ${resourceSelection}`,
];
const resourcePage = `export const s = create({ ${resourceGuesses.map((style, index) => `probe${index}: { ${style} }`).join(',\n')} });`;

const defineResourceProbe = (definition) => {
  definition.resources = {
    [resourceGuess]: {
      kind: 'declarations',
      visibility: 'private',
      value: { opacity: 0.5 },
    },
  };
};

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

const candidateTest = hasLoaderHooks() ? test : test.skip;

async function observeResourceProbe(present) {
  const definition = evaluateDefinitionText(sharedFixture.sharedDefinitionPath);
  if (present) defineResourceProbe(definition);
  fs.writeFileSync(sharedFixture.src(file), header + resourcePage);
  const session = sharedFixture.openPublicSession({
    definition,
    projectId: 'resource-privacy',
  });
  try {
    const binding = await compiler.createAgentBinding({
      session,
      initialize: true,
    });
    const capability = binding.mintCapability({ grants: ['consult'] });
    const dispatch = (name, data, extra) =>
      binding.dispatch(request(name, data, extra), { capability });
    const rev = (await session.current()).revision;
    const responses = {
      rawDiagnostics: (await session.validate(rev)).diagnostics,
      check: await dispatch('check', { rev }, { view: 'detail' }),
      summary: await dispatch('check', { rev }),
      query: await dispatch('query', { rev, text: resourceGuess }),
      context: await dispatch('context', {
        rev,
        task: { objective: { text: resourceGuess } },
        budget: { bytes: 100000 },
      }),
      candidates: await dispatch('diagnostics.candidates', {
        rev,
        domain: { kind: 'category', category: 'spacing' },
      }),
      affected: await dispatch('diagnostics.affected', { rev }),
      records: [],
    };
    expect(responses.check.result.document.diagnosticsTotal).toBe(
      resourceGuesses.length,
    );
    expect(responses.check.outcome).toBe('constraint-violation');
    expect(responses.summary.outcome).toBe('constraint-violation');
    for (let index = 0; index < resourceGuesses.length; index++) {
      responses.records.push(
        await dispatch(
          'records.read',
          {
            rev,
            address: { kind: 'diagnostic', index },
            page: { offset: 0, limit: 6592 },
          },
          { view: 'detail' },
        ),
      );
    }
    for (const response of [
      responses.query,
      responses.context,
      responses.candidates,
      responses.affected,
      ...responses.records,
    ]) {
      expect({
        operation: response.operation,
        failure: response.failure,
        outcome: response.outcome,
      }).toMatchObject({ outcome: 'success' });
    }
    // The host declaration file retains its registry attestation (D12). Its
    // public types must be identical for both definitions.
    const system = compiler.buildDesignSystem(definition);
    const types = compiler.generateDesignSystemDeclarations(system.snapshot);
    expect(types).not.toContain(resourceGuess);
    return {
      ...responses,
      types: types.replaceAll(
        system.registry.registryDigest,
        '<registry-attestation>',
      ),
    };
  } finally {
    await session.close();
  }
}

test('all consumer resource reference forms give the same answer for a private and absent name', async () => {
  const absent = await observeResourceProbe(false);
  expect(JSON.stringify(await observeResourceProbe(false))).toBe(
    JSON.stringify(absent),
  );
  expect(JSON.stringify(await observeResourceProbe(true))).toBe(
    JSON.stringify(absent),
  );
  expect(absent.rawDiagnostics.map(({ code }) => code)).toEqual(
    resourceGuesses.map(() => 'PMS_MISSING_RESOURCE'),
  );
}, 60_000);

candidateTest(
  'resource candidate responses give the same answer for a private and absent name',
  async () => {
    const absent = await simulate(null, resourcePage);
    expect(absent.candidate.check.result.counts.diagnostics).toBe(
      resourceGuesses.length,
    );
    expect(JSON.stringify(await simulate(null, resourcePage))).toBe(
      JSON.stringify(absent),
    );
    expect(
      JSON.stringify(await simulate(null, resourcePage, defineResourceProbe)),
    ).toBe(JSON.stringify(absent));
  },
  60_000,
);

async function simulate(tokenValue, input, configure) {
  const session = sharedFixture.openPublicSession({
    projectId: 'diagnostic-privacy',
  });
  try {
    const binding = await compiler.createAgentBinding({
      session,
      initialize: true,
    });
    const capability = binding.mintCapability({
      grants: ['consult', 'simulate'],
    });
    const dispatch = (name, data) =>
      binding.dispatch(request(name, data, { view: 'detail' }), { capability });
    const definition = evaluateDefinitionText(
      sharedFixture.sharedDefinitionPath,
    );
    if (tokenValue != null) {
      definition.tokens.spacing.privacyProbe = {
        value: tokenValue,
        visibility: 'private',
      };
      definition.recipes.privacyProbe = {
        visibility: 'private',
        slots: ['secretSlot'],
        base: { secretSlot: { display: 'block' } },
      };
    }
    configure?.(definition);
    await session.applyChanges({
      ...emptyMutation((await session.current()).revision),
      definition,
    });
    const rev = (await session.current()).revision;
    expect((await session.validate(rev)).ok).toBe(true);
    const text = header + input;
    const created = await dispatch('candidate.create', {
      rev,
      changes: [{ kind: 'create', path: file, text }],
    });
    expect(created.outcome).toBe('success');
    const { candidateId, changeHash } = created.result.receipt;
    const check = await dispatch('candidate.check', {
      candidateId,
      changeHash,
    });
    const parts = {};
    for (const part of ['summary', 'diagnostics', 'modules', 'artifact']) {
      parts[part] = await dispatch('candidate.read', { candidateId, part });
      expect(parts[part].outcome).toBe('success');
    }
    const candidate = { created, check, parts };
    // The owner's own answer for the same source.
    fs.writeFileSync(sharedFixture.src(file), text);
    await session.applyChanges(emptyMutation(rev));
    const applied = await dispatch('check', {
      rev: (await session.current()).revision,
    });
    return { candidate, owner: applied.result.document.diagnostics };
  } finally {
    await session.close();
    fs.rmSync(sharedFixture.src(file), { force: true });
  }
}

candidateTest.each([
  ["export const s = create({ box: { padding: token('spacing.md') } });", 0],
  [
    "export const s = create({ box: { padding: token('spacing.privacyProbe') } });",
    1,
  ],
  ['export const s = recipes.privacyProbe().secretSlot;', 1],
])(
  'whole candidate responses are independent of private declarations for %s',
  async (source, diagnostics) => {
    const { candidate: first } = await simulate('4px', source);
    const { candidate: control } = await simulate('4px', source);
    const { candidate: other } = await simulate('7px', source);
    const { candidate: absent } = await simulate(null, source);
    expect(first.check.result.counts).toMatchObject({
      diagnostics,
      artifacts: diagnostics === 0 ? 5 : 0,
    });
    expect(first.check.result.receipt.payloadDigest).toMatch(/^[a-f0-9]{64}$/);
    for (const candidate of [control, other, absent])
      expect(JSON.stringify(candidate)).toBe(JSON.stringify(first));
    if (diagnostics === 0)
      expect(JSON.stringify(first)).not.toMatch(/privacyProbe|secretSlot/);
  },
  60_000,
);

candidateTest.each([
  "export const s = create({ box: { padding: token('spacing.privacyProbe') } });",
  "export const s = create({ box: { color: token('spacing.md') } });",
  "export const s = create({ box: { display: 'bad' } });",
  "export const s = create({ box: { padding: { _nope: token('spacing.md') } } });",
  'export const s = recipes.privacyProbe().secretSlot;',
])(
  'candidate diagnostics are the owner projection without revision handles for %s',
  async (source) => {
    const { candidate, owner } = await simulate('7px', source);
    const { records } = candidate.parts.diagnostics.result;
    expect(records).toHaveLength(1);
    const withoutReference = (list) => {
      if (list == null) return list;
      const { domain, ...rest } = list;
      expect(domain.kind).toBe('from-diagnostic');
      return rest;
    };
    expect(records).toEqual(
      owner.map(({ candidatesQuery, ...record }) => {
        expect(candidatesQuery.method).toBe('diagnostics.candidates');
        const domain = withoutReference(record.expected.domain);
        const repairDomain = withoutReference(record.repair.expected.domain);
        return {
          ...record,
          revision: null,
          expected: { ...record.expected, domain },
          repair: {
            ...record.repair,
            expected: { ...record.repair.expected, domain: repairDomain },
          },
          fixes: record.fixes.map((fix) =>
            fix.candidates == null
              ? fix
              : { ...fix, candidates: withoutReference(fix.candidates) },
          ),
        };
      }),
    );
  },
  60_000,
);

test('N4: whole audit consultation envelopes agree over fixed files across accepted revisions and reopening', async () => {
  const fixture = openProject('valid');
  const auditDir = auditDirOf(fixture);
  const generationFile = path.join(fixture.outDir, 'coverage.json');
  const stateFile = path.join(
    path.dirname(fixture.outDir),
    `.${path.basename(fixture.outDir)}.pms-state.json`,
  );
  const shortRoot = fixture.src('host-only');
  const longRoot = fixture.src('host-only-with-a-longer-name');
  // An empty host root changes the canonical byte count without changing
  // coverage records. A private token on its own changes the fixed-width digest.
  for (const root of [shortRoot, longRoot]) fs.mkdirSync(root);
  const fixedFiles = new Map();

  async function run(value, root) {
    for (const target of [fixture.outDir, auditDir, stateFile])
      fs.rmSync(target, { recursive: true, force: true });
    const definitionOf = (privateValue) => {
      const definition = evaluateDefinitionText(fixture.sharedDefinitionPath);
      definition.tokens.spacing.privacyProbe = {
        value: privateValue,
        visibility: 'private',
      };
      return definition;
    };
    const definition = definitionOf(value);
    const nextDefinition = definitionOf(`${parseInt(value, 10) + 1}px`);
    const open = (definition) =>
      fixture.openPublicSession({
        definition,
        roots: [...fixture.roots, root],
      });
    const samples = [];
    const receipts = [];
    async function observeSession(session, publish) {
      try {
        const binding = await compiler.createAgentBinding({
          session,
          initialize: true,
        });
        const consult = binding.mintCapability({ grants: ['consult'] });
        const writer = binding.mintCapability({
          grants: ['consult', 'materialize-audit'],
        });
        const dispatch = (
          name,
          input,
          view = 'compact',
          capability = consult,
        ) =>
          binding.dispatch(request(name, input, { view, requestId: 'n4' }), {
            capability,
          });
        const sample = async (rev, receipt) => {
          expect((await session.validate(rev)).ok).toBe(true);
          fs.mkdirSync(auditDir, { recursive: true });
          const adjacent = path.join(
            auditDir,
            `coverage-rev-${rev.revisionId}.json`,
          );
          if (receipt != null) {
            const canonical = fs.readFileSync(receipt.path);
            expect(receipt.bytes).toBe(canonical.length);
            expect(receipt.sha256).toBe(sha256(canonical));
            if (!fixedFiles.has(rev.revisionId))
              fixedFiles.set(rev.revisionId, canonical);
            receipts.push([receipt.bytes, receipt.sha256]);
          }
          const fixed = fixedFiles.get(rev.revisionId);
          if (receipt != null)
            for (const file of [generationFile, adjacent])
              fs.writeFileSync(file, fixed);
          expect(fs.readFileSync(adjacent)).toEqual(fixed);
          expect(fs.readFileSync(generationFile)).toEqual(
            fixedFiles.get(
              receipt == null ? rev.revisionId + 1 : rev.revisionId,
            ),
          );
          const files = hashTree(fixture.project);
          const current = await session.current();
          const reads = [];
          for (const view of ['compact', 'detail']) {
            for (const capability of [consult, writer]) {
              const v1 = await dispatch(
                'audit.read',
                { rev },
                view,
                capability,
              );
              const evidence = await dispatch(
                'audit.read.evidence',
                { rev },
                view,
                capability,
              );
              reads.push({ v1, evidence });
            }
          }
          expect(await session.current()).toEqual(current);
          expect(hashTree(fixture.project)).toEqual(files);
          samples.push(reads);
        };
        const rev = (await dispatch('session.status', {})).identities.revision;
        if (!publish) {
          await sample(rev, null);
          return;
        }
        for (const revision of [
          rev,
          { ...rev, revisionId: rev.revisionId + 1 },
        ]) {
          if (revision !== rev)
            await session.applyChanges({
              ...emptyMutation(rev),
              definition: nextDefinition,
            });
          expect((await session.validate(revision)).ok).toBe(true);
          const publication = await session.compile(revision);
          expect(publication.revision).toEqual(revision);
          const materialized = await dispatch(
            'audit.materialize',
            { rev: revision, expectedGenerationId: publication.generationId },
            'compact',
            writer,
          );
          expect(materialized.outcome).toBe('success');
          await sample(revision, materialized.result);
        }
      } finally {
        await session.close();
      }
    }
    await observeSession(open(definition), true);
    await observeSession(open(nextDefinition), false);
    return { receipts, samples };
  }

  const original = await run('4px', shortRoot);
  const control = await run('4px', shortRoot);
  const sameSize = await run('7px', shortRoot);
  const otherSize = await run('123px', longRoot);
  expect(control.receipts).toEqual(original.receipts);
  for (const [index, [bytes, digest]] of original.receipts.entries()) {
    expect(sameSize.receipts[index][0]).toBe(bytes);
    expect(sameSize.receipts[index][1]).not.toBe(digest);
    expect(otherSize.receipts[index][0]).not.toBe(bytes);
  }
  for (const other of [control, sameSize, otherSize])
    expect(JSON.stringify(other.samples)).toBe(
      JSON.stringify(original.samples),
    );
  for (const reads of original.samples)
    for (const { v1, evidence } of reads) {
      expect(v1).toMatchObject({
        outcome: 'unsupported-capability',
        failure: { reason: 'private-evidence', retry: 'never' },
        result: null,
        references: [],
      });
      expect(evidence.outcome).toBe('success');
      expect(
        evidence.result.artifacts.map(({ status, reason, bytes, sha256 }) => [
          status,
          reason,
          bytes,
          sha256,
        ]),
      ).toEqual([
        ['indeterminate', 'private-evidence', null, null],
        ['indeterminate', 'private-evidence', null, null],
      ]);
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
    // A value behind a constant has no structural anchor.
    const first = await check(
      "const d = 'bad';\nexport const s = create({ box: { display: d } });",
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
      "\nconst d = 'other';\nexport const s = create({ box: { display: d } });",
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
