/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const {
  compiler,
  emptyMutation,
  hashTree,
  openAgentProject,
} = require('./agent-helpers');
const { version } = require('../../package.json');

const { mintCapability, prepareMigrationBatch, preflightMigrationApply } =
  compiler;
const page = 'src/page.js';
const legacy = 'src/legacy.css';
const unrelated = 'local-notes.txt';
const request = {
  fromVersion: 'legacy-css@1',
  toVersion: version,
  scope: [page, legacy],
};
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

let host;
let declaration;
let base;
let hooks;
let bindingKey;
let consult;
let mutate;

beforeEach(async () => {
  host = await openAgentProject('valid', {
    prepare(fixture) {
      const file = fixture.src(page);
      fs.writeFileSync(
        file,
        fs
          .readFileSync(file, 'utf8')
          .replace("gap: token('spacing.sm')", "gap: '8px'"),
      );
      fs.writeFileSync(fixture.src(legacy), '.legacy { border-style: dashed }');
      fs.writeFileSync(fixture.src(unrelated), 'keep these unsaved notes');
    },
  });
  const { identities } = await host.dispatch('session.status', {});
  const source = fs.readFileSync(host.fixture.src(page));
  const expectedSha256 = sha256(source);
  const content = source
    .toString('utf8')
    .replace("gap: '8px'", "gap: token('spacing.sm')");
  expect(sha256(content)).not.toBe(expectedSha256);
  // The legacy value fails validation, and a failed revision is still a base.
  const verdict = await host.session.validate(identities.revision);
  expect(verdict.ok).toBe(false);
  hooks = host.session[compiler.AGENT_SESSION_HOOKS];
  base = await hooks.candidateBase(identities.revision);
  expect(base.sources[page]).toBe(expectedSha256);
  declaration = {
    fromVersion: request.fromVersion,
    toVersion: request.toVersion,
    changes: [{ path: page, expectedSha256, content }],
    gaps: [
      {
        path: legacy,
        declaration: 'border-style: dashed',
        reason: 'No equivalent in this target vocabulary',
      },
    ],
  };
  bindingKey = { revoked: () => false };
  consult = mintCapability(bindingKey, ['consult']);
  mutate = mintCapability(bindingKey, ['mutate-sources']);
});

afterEach(async () => {
  await host?.close();
  if (host != null)
    fs.rmSync(host.fixture.project, { recursive: true, force: true });
  host = null;
});

test('prepares an immutable bounded batch and carries unresolved declarations', () => {
  const before = hashTree(host.fixture.project);
  const plan = prepareMigrationBatch(base, declaration, request);
  expect(plan).toMatchObject({
    state: 'prepared',
    revision: base.revision,
    designSystem: base.designSystem,
    gaps: declaration.gaps,
    changes: declaration.changes,
  });
  expect(
    prepareMigrationBatch(base, declaration, {
      ...request,
      scope: [legacy, page],
    }).planDigest,
  ).toBe(plan.planDigest);
  declaration.changes[0].content = 'changed after planning';
  declaration.gaps[0].reason = 'changed after planning';
  expect(plan.changes[0].content).not.toBe(declaration.changes[0].content);
  expect(plan.gaps[0].reason).not.toBe(declaration.gaps[0].reason);
  expect(Object.isFrozen(plan.changes[0])).toBe(true);
  expect(hashTree(host.fixture.project)).toEqual(before);
});

test('keeps unresolved sources, undeclared versions and undeclared edits out of the batch', () => {
  expect(prepareMigrationBatch(base, null, request)).toEqual({
    state: 'refused',
    reason: 'declaration-unconfigured',
  });
  expect(
    prepareMigrationBatch(base, declaration, {
      ...request,
      fromVersion: 'another-version',
    }),
  ).toEqual({ state: 'refused', reason: 'version-pair' });
  expect(
    prepareMigrationBatch(base, declaration, {
      ...request,
      scope: [legacy],
    }),
  ).toEqual({ state: 'refused', reason: 'out-of-scope' });
  declaration.gaps[0].path = page;
  expect(prepareMigrationBatch(base, declaration, request)).toEqual({
    state: 'refused',
    reason: 'unresolved-source',
  });
  declaration.changes = [];
  expect(prepareMigrationBatch(base, declaration, request)).toMatchObject({
    state: 'no-edits',
    gaps: declaration.gaps,
    changes: [],
  });
});

test('rejects grants, stale plans and omitted paths before capturing owner state', () => {
  const plan = prepareMigrationBatch(base, declaration, request);
  const captureBase = jest.fn(() => base);
  const input = { planDigest: plan.planDigest, scope: [page] };
  const run = (capability, args = input) =>
    preflightMigrationApply(
      { plan, bindingKey, capability, captureBase },
      args,
    );

  expect(run(consult)).toEqual({ state: 'refused', reason: 'missing-grant' });
  expect(run(null)).toEqual({ state: 'refused', reason: 'no-capability' });
  for (const forged of [
    { ...mutate },
    structuredClone(mutate),
    Object.create(mutate),
    new Proxy(mutate, {}),
    { grants: ['mutate-sources'] },
  ])
    expect(run(forged)).toEqual({
      state: 'refused',
      reason: 'unknown-capability',
    });
  const foreign = mintCapability({ revoked: () => false }, ['mutate-sources']);
  expect(run(foreign)).toEqual({
    state: 'refused',
    reason: 'foreign-binding',
  });
  bindingKey.revoked = () => true;
  expect(run(mutate)).toEqual({ state: 'refused', reason: 'revoked' });
  bindingKey.revoked = () => false;
  expect(run(mutate, { ...input, planDigest: 'a'.repeat(64) })).toEqual({
    state: 'refused',
    reason: 'plan-stale',
  });
  expect(run(mutate, { ...input, scope: [legacy] })).toEqual({
    state: 'refused',
    reason: 'out-of-scope',
  });
  expect(captureBase).not.toHaveBeenCalled();
});

test('requires a canonical path, covered preimage and unique replacement', () => {
  const [change] = declaration.changes;
  expect(
    prepareMigrationBatch(base, declaration, {
      ...request,
      scope: ['src/../src/page.js'],
    }),
  ).toEqual({ state: 'refused', reason: 'out-of-scope' });
  declaration.changes = [change, change];
  expect(prepareMigrationBatch(base, declaration, request)).toEqual({
    state: 'refused',
    reason: 'invalid-batch',
  });
  declaration.changes = [{ ...change, expectedSha256: 'a'.repeat(64) }];
  expect(prepareMigrationBatch(base, declaration, request)).toEqual({
    state: 'refused',
    reason: 'source-precondition',
  });
});

test('handed-off changes can be checked by the Project Service without editing disk', async () => {
  const plan = prepareMigrationBatch(base, declaration, request);
  const before = hashTree(host.fixture.project);
  const input = { planDigest: plan.planDigest, scope: [page] };
  const result = preflightMigrationApply(
    {
      bindingKey,
      capability: mutate,
      plan,
      captureBase: () => base,
    },
    input,
  );
  expect(result).toEqual({
    state: 'checked-preconditions',
    changes: plan.changes,
  });
  const candidate = await host.session.applyChanges({
    ...emptyMutation(base.revision),
    mode: 'verified-explicit',
    changed: [page],
    sourceOverlays: result.changes.map(({ path, content }) => ({
      file: path,
      source: content,
    })),
  });
  expect((await host.session.validate(candidate.revision)).ok).toBe(true);
  const artifact = await host.session.readArtifact(candidate.revision, page);
  expect(artifact.sourceDigest).toBe(sha256(result.changes[0].content));
  expect(hashTree(host.fixture.project)).toEqual(before);
  const { identities } = await host.dispatch('session.status', {});
  expect(
    preflightMigrationApply(
      {
        bindingKey,
        capability: mutate,
        plan,
        captureBase: () => ({ ...base, revision: identities.revision }),
      },
      input,
    ),
  ).toEqual({ state: 'refused', reason: 'plan-stale' });
});

test('refuses changed bytes, design-system identity and owner overlays on replay', () => {
  const plan = prepareMigrationBatch(base, declaration, request);
  const input = { planDigest: plan.planDigest, scope: [page] };
  const apply = (current) =>
    preflightMigrationApply(
      {
        bindingKey,
        capability: mutate,
        plan,
        captureBase: () => current,
      },
      input,
    );
  fs.appendFileSync(host.fixture.src(page), '\n// concurrent edit\n');
  const before = hashTree(host.fixture.project);
  for (const current of [
    { ...base, sources: { [page]: before[page] } },
    { ...base, sources: { [page]: sha256(plan.changes[0].content) } },
    {
      ...base,
      designSystem: { ...base.designSystem, registryDigest: 'other' },
    },
    { ...base, hostSourceOverlays: { [page]: base.sources[page] } },
  ]) {
    expect(apply(current)).toEqual({ state: 'refused', reason: 'plan-stale' });
  }
  expect(hashTree(host.fixture.project)).toEqual(before);
});

test('a base whose registry digest is withheld yields no plan', async () => {
  const { identities } = await host.dispatch('session.status', {});
  // The digest an agent sees is withheld, so it names no registry.
  expect(identities.designSystem.registryDigest).toBeNull();
  expect(base.designSystem.registryDigest).toMatch(/^[0-9a-f]+$/);
  expect(
    prepareMigrationBatch(
      { ...base, designSystem: identities.designSystem },
      declaration,
      request,
    ),
  ).toEqual({ state: 'refused', reason: 'candidate-base-unavailable' });
});

test('the preflight reads the base of its own revision in the owner step', async () => {
  const plan = prepareMigrationBatch(base, declaration, request);
  const input = { planDigest: plan.planDigest, scope: [page] };
  const preflight = () =>
    hooks.candidateApplyStep((captureBase) =>
      preflightMigrationApply(
        { bindingKey, capability: mutate, plan, captureBase },
        input,
      ),
    );
  const before = hashTree(host.fixture.project);
  expect(await preflight()).toEqual({
    state: 'checked-preconditions',
    changes: plan.changes,
  });
  const next = await host.session.applyChanges({
    ...emptyMutation(base.revision),
    mode: 'verified-explicit',
    changed: [page],
  });
  await host.session.validate(next.revision);
  await expect(preflight()).rejects.toThrow('PMS_STALE_REVISION');
  expect(hashTree(host.fixture.project)).toEqual(before);
});

test('the digest that an agent reads does not follow the private registry', () => {
  const { planDigest } = prepareMigrationBatch(base, declaration, request);
  const other = {
    ...base,
    designSystem: { ...base.designSystem, registryDigest: 'a'.repeat(64) },
  };
  const plan = prepareMigrationBatch(other, declaration, request);
  expect(plan.planDigest).toBe(planDigest);
  // The apply still compares it.
  expect(
    preflightMigrationApply(
      { bindingKey, capability: mutate, plan, captureBase: () => base },
      { planDigest, scope: [page] },
    ),
  ).toEqual({ state: 'refused', reason: 'plan-stale' });
});
