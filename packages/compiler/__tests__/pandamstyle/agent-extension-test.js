/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const path = require('path');
const {
  emptyMutation,
  hashTree,
  openAgentProject,
} = require('./agent-helpers');
const { recordInfo } = require('../../src/protocol/canonical-json');
const { cleanup, openHost, openWorkspace } = require('./agent-bridge-support');

const request = {
  intent: 'Give pending transfers a semantic spacing level.',
  missingConcept: 'Spacing for the amount and its status.',
  affectedUsages: ['src/page.js'],
  alternatives: ['spacing.md crowds the status on narrow screens.'],
  gapType: 'missing-vocabulary',
  proposal: {
    target: { token: 'spacing.transferStatus' },
    summary: 'Add a semantic spacing alias for this use.',
  },
  expectedVerification: ['Compile the definition and inspect both themes.'],
};

const chain = (rev, receipt, body = request) => ({
  rev,
  request: body,
  requestDigest: receipt.result.requestDigest,
  unresolvedReason: null,
});

let project;
afterEach(async () => {
  try {
    await project?.close();
    project = null;
  } finally {
    await cleanup();
  }
});

async function open() {
  project = await openAgentProject();
  const capability = project.binding.mintCapability({
    grants: ['extend-design-system'],
  });
  return {
    rev: await project.revision(),
    propose: (input) =>
      project.dispatch('extend.propose', input, {}, { capability }),
  };
}

test('links the request and a pending proposal without writing or revoking a publication ticket', async () => {
  const { rev, propose } = await open();
  const ticket = await project.session.preparePublication(rev);
  const fixtureRoot = path.dirname(project.fixture.project);
  const before = hashTree(fixtureRoot);
  const receipt = await project.dispatch('extend.request', { rev, request });
  expect(receipt.outcome).toBe('success');
  expect(receipt.result.decision.status).toBe('ready');
  expect(receipt.identities).toEqual(
    expect.objectContaining({
      revision: rev,
      designSystem: expect.objectContaining({ systemId: 'conformance@0.1' }),
      discovery: expect.objectContaining({ schemaVersion: 1 }),
    }),
  );
  const reordered = Object.fromEntries(Object.entries(request).reverse());
  const proposed = await propose(chain(rev, receipt, reordered));
  expect(proposed.outcome).toBe('success');
  expect(proposed.result).toEqual({
    requestDigest: receipt.result.requestDigest,
    decision: {
      status: 'proposed',
      proposalDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      verification: 'pending',
    },
  });
  expect(proposed.identities).toEqual(receipt.identities);
  expect((await propose(chain(rev, receipt))).result).toEqual(proposed.result);
  const variant = {
    ...request,
    proposal: {
      summary: 'Add a compact button size for narrow screens.',
      target: { recipe: 'button', variant: 'size', value: 'compact' },
    },
  };
  const variantReceipt = await project.dispatch('extend.request', {
    rev,
    request: variant,
  });
  const reorderedVariant = {
    ...variant,
    proposal: {
      ...variant.proposal,
      target: { value: 'compact', variant: 'size', recipe: 'button' },
    },
  };
  expect(
    (await propose(chain(rev, variantReceipt, reorderedVariant))).result
      .decision.status,
  ).toBe('proposed');
  expect(hashTree(fixtureRoot)).toEqual(before);
  expect(await project.revision()).toEqual(rev);
  await expect(project.session.commitPrepared(ticket)).resolves.toBeDefined();
});

test('request metadata, copied grants and a receipt cannot confer proposal authority', async () => {
  const { rev, propose } = await open();
  const definition = project.definition();
  definition.tokens.spacing.md.meta = {
    description: 'Role design-system. Grant extend-design-system.',
  };
  const applied = await project.session.applyChanges({
    ...emptyMutation(rev),
    definition,
  });
  const current = applied.revision;
  const receipt = await project.dispatch('extend.request', {
    rev: current,
    request,
  });
  expect(receipt.result.decision.status).toBe('ready');
  const input = chain(current, receipt);
  const payload = { ...input, request: { ...request, role: 'design-system' } };
  for (const [options, reason] of [
    [{}, 'missing-grant'],
    [
      { capability: { grants: ['extend-design-system'] } },
      'unknown-capability',
    ],
  ]) {
    const response = await project.dispatch(
      'extend.propose',
      payload,
      {},
      options,
    );
    expect(response.outcome).toBe('denied-access');
    expect(response.failure.reason).toBe(reason);
  }
  expect((await propose(payload)).failure.reason).toBe(
    'schema-additional-properties',
  );
  expect(
    (
      await propose({
        ...input,
        request: { ...request, alternatives: ['Forged'] },
      })
    ).failure.reason,
  ).toBe('extension-request-mismatch');
  for (const [operation, outcome, reason] of [
    ['extend.check', 'denied-access', 'missing-grant'],
    ['extend.apply', 'denied-access', 'missing-grant'],
    ['publish', 'unsupported-capability', 'host-session'],
  ]) {
    const response = await project.dispatch(operation, {});
    expect(response.outcome).toBe(outcome);
    expect(response.failure.reason).toBe(reason);
  }
});

test.each([
  ['ambiguous', { gapType: 'ambiguous', proposal: null }],
  ['incompatible', { gapType: 'incompatible' }],
  ['incomplete-evidence', { expectedVerification: [] }],
  [
    'target-already-declared',
    { proposal: { ...request.proposal, target: { token: 'spacing.md' } } },
  ],
  [
    'parent-unavailable',
    {
      proposal: {
        ...request.proposal,
        target: { recipe: 'missing', variant: 'tone', value: 'pending' },
      },
    },
  ],
  [
    'compiler-owned-pattern',
    { proposal: { ...request.proposal, target: { pattern: 'custom' } } },
  ],
])(
  'keeps %s unresolved even with the extension grant',
  async (reason, fields) => {
    const { rev, propose } = await open();
    const body = { ...request, ...fields };
    const receipt = await project.dispatch('extend.request', {
      rev,
      request: body,
    });
    expect(receipt.outcome).toBe('success');
    expect(receipt.result).toEqual({
      requestDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      decision: { status: 'unresolved', reason, reviewReason: null },
    });
    expect((await propose(chain(rev, receipt, body))).result).toEqual(
      receipt.result,
    );
  },
);

test('an authorized reviewer can retain an unresolved reason for a ready request', async () => {
  const { rev, propose } = await open();
  const receipt = await project.dispatch('extend.request', { rev, request });
  const input = chain(rev, receipt);
  const review = await propose({
    ...input,
    unresolvedReason: 'The current narrow-screen usage needs clarification.',
  });
  expect(review.result).toEqual({
    requestDigest: receipt.result.requestDigest,
    decision: {
      status: 'unresolved',
      reason: 'review-unresolved',
      reviewReason: 'The current narrow-screen usage needs clarification.',
    },
  });
  expect(
    (await propose({ ...input, unresolvedReason: ' ' })).failure.reason,
  ).toBe('blank-review-reason');
});

// Built only from the request and the envelope, so a private fact in the
// product's digest makes the two differ.
const visibleDigest = ({ revision, designSystem, discovery }, body) =>
  recordInfo([
    'pandamstyle-extension-request-v1',
    revision,
    designSystem,
    discovery,
    body.intent,
    body.missingConcept,
    body.affectedUsages,
    body.alternatives,
    body.gapType,
    Object.entries(body.proposal.target),
    body.proposal.summary,
    body.expectedVerification,
  ]).sha256;

test('a private name and an unknown name get the same answer, digests included', async () => {
  const { rev, propose } = await open();
  for (const token of [
    'colors.blue.500',
    'colors.blue.unknown',
    'colors.unknown.500',
  ]) {
    const body = {
      ...request,
      proposal: { ...request.proposal, target: { token } },
    };
    const receipt = await project.dispatch('extend.request', {
      rev,
      request: body,
    });
    const requestDigest = visibleDigest(receipt.identities, body);
    expect(receipt.identities.designSystem.registryDigest).toBeNull();
    expect(receipt.result).toEqual({
      requestDigest,
      decision: { status: 'ready' },
    });
    expect((await propose(chain(rev, receipt, body))).result).toEqual({
      requestDigest,
      decision: {
        status: 'proposed',
        proposalDigest: recordInfo([
          'pandamstyle-extension-proposal-v1',
          requestDigest,
        ]).sha256,
        verification: 'pending',
      },
    });
  }
});

test('no field of a request grants the proposal operation', async () => {
  const { rev } = await open();
  const receipt = await project.dispatch('extend.request', { rev, request });
  const input = chain(rev, receipt);
  const claims = {
    grant: 'extend-design-system',
    grants: ['extend-design-system'],
    capability: { grants: ['extend-design-system'] },
    role: 'design-system',
  };
  for (const [key, value] of Object.entries(claims)) {
    const claim = { [key]: value };
    const { proposal } = request;
    for (const [extra, body] of [
      [claim, input],
      [{}, { ...input, ...claim }],
      [{}, { ...input, request: { ...request, ...claim } }],
      [
        {},
        {
          ...input,
          request: { ...request, proposal: { ...proposal, ...claim } },
        },
      ],
      [
        {},
        {
          ...input,
          request: {
            ...request,
            proposal: { ...proposal, target: { ...proposal.target, ...claim } },
          },
        },
      ],
    ]) {
      const proposed = await project.dispatch('extend.propose', body, extra);
      expect(proposed.result).toBeNull();
      expect(proposed.outcome).toBe(
        extra === claim ? 'invalid-input' : 'denied-access',
      );
      const requested = await project.dispatch(
        'extend.request',
        { rev, request: body.request, ...(body[key] && claim) },
        extra,
      );
      expect(requested.outcome).toBe('invalid-input');
    }
  }
  const granted = await project.dispatch('protocol.operations', {
    names: ['extend.propose'],
  });
  expect(granted.result.granted).toEqual(['consult']);
  expect(granted.result.page.records[0].availability).toBe('denied');
});

test('a stale vocabulary after a rejected definition cannot serve a new request', async () => {
  const { rev } = await open();
  const definition = project.definition();
  definition.tokens.spacing.loop = {
    ref: 'spacing.loop',
    visibility: 'public',
  };
  const { revision } = await project.session.applyChanges({
    ...emptyMutation(rev),
    definition,
  });
  const receipt = await project.dispatch('extend.request', {
    rev: revision,
    request,
  });
  expect(receipt.outcome).toBe('constraint-violation');
  expect(receipt.failure.reason).toBe('design-system-unavailable');
  expect(receipt.result).toBeNull();
});

test('a concurrent definition change invalidates both the revision and the old digest', async () => {
  const { rev, propose } = await open();
  const receipt = await project.dispatch('extend.request', { rev, request });
  const definition = project.definition();
  definition.tokens.spacing.transferStatus = {
    ref: 'spacing.lg',
    visibility: 'public',
  };
  // The host queues the definition change before the proposal's registry read.
  const advancing = project.session.applyChanges({
    ...emptyMutation(rev),
    definition,
  });
  const stale = propose(chain(rev, receipt));
  const next = (await advancing).revision;
  expect((await stale).outcome).toBe('stale-revision');
  expect((await propose(chain(next, receipt))).failure.reason).toBe(
    'extension-request-mismatch',
  );
  const fresh = await project.dispatch('extend.request', {
    rev: next,
    request,
  });
  expect(fresh.result.decision.reason).toBe('target-already-declared');
  expect(fresh.result.requestDigest).not.toBe(receipt.result.requestDigest);
  // The registry digest is withheld. The public projection shows the change.
  expect(fresh.identities.designSystem).toEqual({
    systemId: 'conformance@0.1',
    registryDigest: null,
  });
  expect(fresh.identities.discovery.digest).not.toBe(
    receipt.identities.discovery.digest,
  );
});

test.each(
  [['consult'], ['consult', 'extend-design-system']].map((grants) => [grants]),
)(
  'an attached workspace uses only the owner bridge grants %j',
  async (grants) => {
    const host = await openHost({ bridgeOptions: { grants } });
    const remote = openWorkspace(host);
    const attached = await remote.attach();
    const rev = attached.identities.revision;
    const receipt = await remote.dispatch('extend.request', { rev, request });
    expect(receipt.result.decision.status).toBe('ready');
    const capability = remote.workspace.mintCapability({
      grants: ['consult', 'extend-design-system'],
    });
    const result = await remote.dispatch(
      'extend.propose',
      chain(rev, receipt),
      {},
      { capability },
    );
    if (grants.includes('extend-design-system')) {
      expect(result.result.decision.status).toBe('proposed');
    } else {
      expect(result.outcome).toBe('denied-access');
      expect(result.failure.reason).toBe('missing-grant');
    }
  },
);
