/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const {
  compiler: {
    AGENT_SESSION_HOOKS,
    contextIdentityOf,
    createContextStore,
    recordInfo,
  },
  emptyMutation,
  openAgentProject,
} = require('./agent-helpers');

const input = recordInfo('task').sha256;
const differentInput = recordInfo('other task').sha256;
const tokenId = 'spacing.transient';
const rows = { basis: 'basis', rows: [['name', 'digest']] };

function readSnapshot(project, revision, options = { withCompilation: true }) {
  return project.session[AGENT_SESSION_HOOKS].discoverySnapshot(
    revision,
    'context',
    undefined,
    options,
  );
}

async function setToken(project, revision, token) {
  const definition = project.definition();
  if (token !== undefined) definition.tokens.spacing.transient = token;
  await project.session.applyChanges({
    ...emptyMutation(revision),
    definition,
  });
  return readSnapshot(project, await project.revision());
}

test('the queued snapshot binds source, metadata, value, visibility and removal transitions', async () => {
  const project = await openAgentProject();
  try {
    const start = await readSnapshot(project, await project.revision());
    const initialRevision = start.identities.revision;
    const file = project.fixture.src('src/page.js');
    fs.appendFileSync(file, '\n// revision-only edit\n');
    const mutation = project.session.applyChanges({
      ...emptyMutation(initialRevision),
      changed: [file],
    });
    const oldRead = expect(
      readSnapshot(project, initialRevision),
    ).rejects.toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'PMS_STALE_REVISION' })],
    });
    await mutation;
    await oldRead;
    const source = await readSnapshot(project, await project.revision());
    expect(source.identities.discovery).toEqual(start.identities.discovery);
    expect(source.value.compilationFingerprint).toBe(
      start.value.compilationFingerprint,
    );
    expect(source.value.compilationFingerprint).toEqual(
      expect.stringMatching(/^[a-f0-9]{64}$/),
    );

    const publicToken = { value: '11px' };
    const added = await setToken(
      project,
      source.identities.revision,
      publicToken,
    );
    const metadata = await setToken(project, added.identities.revision, {
      ...publicToken,
      meta: { description: 'descriptive edit' },
    });
    expect(metadata.identities.discovery).not.toEqual(
      added.identities.discovery,
    );
    expect(metadata.value.compilationFingerprint).toBe(
      added.value.compilationFingerprint,
    );
    const value = await setToken(project, metadata.identities.revision, {
      value: '13px',
    });
    const hidden = await setToken(project, value.identities.revision, {
      value: '13px',
      visibility: 'private',
    });
    const requestContext = (snapshot) =>
      project.dispatch('context', {
        rev: snapshot.identities.revision,
        task: { entities: [{ kind: 'address', address: { token: tokenId } }] },
        budget: { bytes: 4096 },
      });
    const privateWire = await requestContext(hidden);
    const removed = await setToken(project, hidden.identities.revision);
    expect(value.value.compilationFingerprint).not.toBe(
      metadata.value.compilationFingerprint,
    );
    expect(hidden.value.compilationFingerprint).not.toBe(
      value.value.compilationFingerprint,
    );
    expect(removed.value.compilationFingerprint).not.toBe(
      hidden.value.compilationFingerprint,
    );
    const hasToken = ({ value: { records } }) =>
      records.some(({ entity }) => entity.token === tokenId);
    expect([added, metadata, value, hidden, removed].map(hasToken)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(hidden.identities.discovery).toEqual(removed.identities.discovery);

    const store = createContextStore();
    const owner = {};
    for (const [before, after] of [
      [start, source],
      [added, metadata],
      [metadata, value],
      [value, hidden],
      [hidden, removed],
    ]) {
      const current = store.bind(owner, contextIdentityOf(before));
      expect(current.put(input, { hasToken: hasToken(before) })).toBe(true);
      expect(current.retain(input, rows)).toBe(true);
      const next = store.bind(owner, contextIdentityOf(after));
      expect(next.get(input)).toBeUndefined();
      // The rows of an earlier list are what a delta is computed from.
      expect(next.held(input)).toEqual(rows);
      expect(current.put(input, { hasToken: true })).toBe(false);
      expect(current.retain(differentInput, rows)).toBe(false);
      expect(current.held(input)).toBeUndefined();
    }

    const ordinary = await readSnapshot(
      project,
      removed.identities.revision,
      {},
    );
    expect(ordinary.value).not.toHaveProperty('compilationFingerprint');
    expect(ordinary.value).not.toHaveProperty('registryDigest');
    expect(hidden.identities.designSystem.registryDigest).toBeNull();
    const absentWire = await requestContext(removed);
    // The two answers are of two revisions, which a cursor names.
    const [privateCursor, absentCursor] = [privateWire, absentWire].map(
      ({ result: { summary } }) => {
        const { cursor } = summary;
        delete summary.cursor;
        return cursor;
      },
    );
    expect(privateCursor).toMatch(/^[a-f0-9]{64}$/);
    expect(absentCursor).toMatch(/^[a-f0-9]{64}$/);
    expect(privateCursor).not.toBe(absentCursor);
    expect(privateWire.result).toEqual(absentWire.result);
    for (const [wire, snapshot] of [
      [privateWire, hidden],
      [absentWire, removed],
    ]) {
      expect(wire.outcome).toBe('success');
      expect(JSON.stringify(wire)).not.toContain(
        snapshot.value.compilationFingerprint,
      );
      expect(JSON.stringify(wire)).not.toContain(snapshot.value.registryDigest);
      expect(JSON.stringify(wire)).not.toContain(tokenId);
    }
  } finally {
    await project.close();
  }
});

test('identity keys independently include the revision, registry, discovery and compilation fingerprint', async () => {
  const project = await openAgentProject();
  try {
    const snapshot = await readSnapshot(project, await project.revision());
    const { identities, value } = snapshot;
    const base = contextIdentityOf(snapshot).key;
    expect(contextIdentityOf(snapshot).key).toBe(base);
    for (const discovery of [
      {
        ...identities.discovery,
        schemaVersion: identities.discovery.schemaVersion + 1,
      },
      { ...identities.discovery, digest: 'different-digest' },
    ]) {
      expect(
        contextIdentityOf({ identities: { ...identities, discovery }, value })
          .key,
      ).not.toBe(base);
    }
    const revision = { ...identities.revision, revisionId: 'different' };
    expect(
      contextIdentityOf({ identities: { ...identities, revision }, value }).key,
    ).not.toBe(base);
    for (const field of ['registryDigest', 'compilationFingerprint']) {
      expect(value[field]).toEqual(expect.stringMatching(/^[a-f0-9]+$/));
      const keyWith = (digest) =>
        contextIdentityOf({ identities, value: { ...value, [field]: digest } })
          .key;
      expect(keyWith('different-digest')).not.toBe(base);
      if (field === 'registryDigest') expect(keyWith(null)).toBeNull();
      else {
        // The revision in the key still separates two unknown fingerprints.
        expect(keyWith(null)).toMatch(/^[a-f0-9]{64}$/);
        expect(keyWith(null)).not.toBe(base);
      }
    }
  } finally {
    await project.close();
  }
});

test('an owner, audience or project change, a clear and a restart expire cursors and fence old handles', async () => {
  const first = await openAgentProject();
  const restarted = { session: first.fixture.openPublicSession() };
  try {
    const identity = contextIdentityOf(
      await readSnapshot(first, await first.revision()),
    );
    const store = createContextStore();
    const owner = {};
    const initial = store.bind(owner, identity);
    initial.put(input, ['record']);
    expect(initial.retain(input, rows)).toBe(true);
    expect(store.bind(owner, { ...identity }).get(input)).toEqual(['record']);
    expect(initial.held(differentInput)).toBeUndefined();
    expect(initial.held(input)).toEqual(rows);
    for (const [otherOwner, otherIdentity] of [
      [{}, identity],
      [owner, { ...identity, audience: 'author' }],
      [owner, { ...identity, projectId: 'other' }],
    ]) {
      const held = store.bind(owner, identity);
      held.put(input, ['record']);
      held.retain(input, rows);
      const switched = store.bind(otherOwner, otherIdentity);
      expect(switched.get(input)).toBeUndefined();
      expect(switched.held(input)).toBeUndefined();
      expect(held.retain(input, rows)).toBe(false);
      expect(store.bind(owner, identity).held(input)).toBeUndefined();
    }

    store.bind(owner, identity).retain(input, rows);
    await first.close();
    const initialized = await restarted.session.initialize();
    const other = contextIdentityOf(
      await readSnapshot(restarted, initialized.revision),
    );
    expect(other.projectId).toBe(identity.projectId);
    expect(other.sessionId).not.toBe(identity.sessionId);
    const next = store.bind(owner, other);
    expect(next.held(input)).toBeUndefined();
    next.retain(input, rows);
    const unavailable = store.bind(owner, { ...other, key: null });
    expect(unavailable.retain(input, rows)).toBe(false);
    expect(unavailable.held(input)).toBeUndefined();
    expect(unavailable.put(input, {})).toBe(false);
    expect(store.bind(owner, other).held(input)).toBeUndefined();

    const beforeClear = store.bind(owner, other);
    beforeClear.retain(input, rows);
    store.clear();
    expect(beforeClear.put(input, {})).toBe(false);
    expect(store.bind(owner, other).held(input)).toBeUndefined();
  } finally {
    await first.close();
    await restarted.session.close();
  }
});

const state = {
  projectId: 'project',
  sessionId: 'session',
  audience: 'consumer',
  key: 'revision',
};

test('cache size is bounded by count and bytes, and cached values are isolated', () => {
  const cache = createContextStore({ cacheEntries: 2, cacheBytes: 32 }).bind(
    {},
    state,
  );
  const projection = ['a'];
  expect(cache.put('one', projection)).toBe(true);
  projection.push('caller mutation');
  expect(cache.put('two', ['b'])).toBe(true);
  cache.get('one').push('reader mutation');
  expect(cache.put('three', ['c'])).toBe(true);
  expect(cache.get('two')).toBeUndefined();
  expect(cache.get('one')).toEqual(['a']);
  expect(cache.put('wide', ['éééé'])).toBe(true);
  expect(cache.get('three')).toBeUndefined();
  expect(cache.get('one')).toBeUndefined();
  expect(cache.get('wide')).toEqual(['éééé']);
  expect(cache.put('too-wide', ['é'.repeat(10)])).toBe(false);
  expect(cache.get('wide')).toEqual(['éééé']);
});

test('history expires by admission order and byte limit without retaining projections', () => {
  const history = createContextStore({ historyEntries: 3 }).bind({}, state);
  history.retain('1', rows);
  for (let n = 2; n < 100; n++) {
    history.retain(String(n), rows);
    history.held('1');
  }
  history.retain('100', rows);
  expect(history.held('1')).toBeUndefined();
  expect(history.held('97')).toBeUndefined();
  for (const kept of ['98', '99', '100'])
    expect(history.held(kept)).toEqual(rows);

  const one = createContextStore({
    historyEntries: 3,
    historyBytes: 1 + recordInfo(rows).bytes,
  }).bind({}, state);
  expect(one.retain('a', rows)).toBe(true);
  expect(one.retain('b', { ...rows, basis: 'longer basis' })).toBe(false);
  expect(one.held('b')).toBeUndefined();
  expect(one.held('a')).toEqual(rows);
  expect(one.retain('c', rows)).toBe(true);
  expect(one.held('a')).toBeUndefined();
  expect(one.held('c')).toEqual(rows);
});
