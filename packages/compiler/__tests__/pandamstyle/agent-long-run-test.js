/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-10.1: one owner under a long workload, on a small and on a large project.
 * Each round has its own connection, a new revision and a context; candidates
 * and proposals are abandoned on purpose. What the owner keeps, what is on disk
 * and the size of the answers are compared between the first rounds and the
 * last ones. Process memory is not measured.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const {
  cleanup,
  compiler,
  hashTree,
  openHost,
  openWorkspace,
} = require('./agent-bridge-support');
const { sha256 } = require('./agent-helpers');

const RUN_MS = 25_000;
const MIN_ROUNDS = 70;
jest.setTimeout(180_000);
afterEach(cleanup);

// The candidate worker qualifies one Node version (compiler-graph.js).
const qualifiedTest = process.version === 'v22.22.0' ? test : test.skip;
const PAGE = 'src/page.js';
const TASK = {
  files: [{ kind: 'file', file: PAGE }],
  entities: [{ kind: 'address', address: { token: 'spacing.sm' } }],
};
const CAPACITY = 4;
const SNAPSHOTS = 32;
const CONTEXTS = 64;
const FIRST = 20;
const text = (variant, round) =>
  `import { create, recipes as r, token } from '../generated/design.pandamstyle';
export const button = r.button({ variant: '${variant}' });
export const styles = create({ box: { padding: token('spacing.${round % 2 ? 'sm' : 'md'}') } });
`;

/** The bytes of an answer. Names and digests are random, counters grow. */
const sizeOf = (envelope, projectId) =>
  Buffer.byteLength(
    JSON.stringify(envelope)
      .replaceAll(projectId, 'project')
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32,}/g, 'id')
      .replace(/\d+/g, '0'),
  );

async function longRun(pages) {
  const host = await openHost({
    bridgeOptions: { grants: ['consult', 'simulate'] },
    sessionOptions: { acceptedSnapshotRetention: {} },
    prepare(fixture) {
      fs.writeFileSync(fixture.src(PAGE), text('primary', 0));
      for (let index = 0; index < pages; index += 1)
        fs.writeFileSync(
          fixture.src(`src/more-${index}.js`),
          text('primary', index),
        );
    },
  });
  const { session, fixture } = host;
  const table = () =>
    session[compiler.AGENT_SESSION_HOOKS].candidateRetained(
      (manager) => manager?.stats() ?? null,
    );
  // The sizes of each kind of answer, by round.
  const sizes = {};
  const measure = (kind, envelope) =>
    ((sizes[kind] ??= {})[round] = sizeOf(envelope, session.projectId));
  const kept = [];
  let refused = 0;
  const cursors = [];
  let revision = (await session.current()).revision;
  let round = 0;
  let first = null;

  // What a leak would show in: descriptors, files and names on disk.
  const holds = async () => ({
    descriptors: fs.readdirSync('/proc/self/fd').length,
    files: Object.keys(hashTree(host.project)).length,
    beside: fs.readdirSync(path.dirname(fixture.outDir)).sort(),
    runtime: fs.readdirSync(host.runtimeDir).length,
  });

  async function change(variant, round) {
    fs.writeFileSync(fixture.src(PAGE), text(variant, round));
    // One file comes and goes, so that the graph has removed members too.
    const passing = `src/passing-${round}.js`;
    const past = `src/passing-${round - 1}.js`;
    fs.writeFileSync(fixture.src(passing), text('primary', round));
    const removed = fs.existsSync(fixture.src(past)) ? [past] : [];
    for (const file of removed) fs.unlinkSync(fixture.src(file));
    ({ revision } = await session.applyChanges({
      baseRevision: revision,
      mode: 'watcher',
      changed: [PAGE],
      added: [passing],
      removed,
      renamed: [],
    }));
  }

  const ended = Date.now() + RUN_MS;
  for (
    ;
    round < MIN_ROUNDS || round % 10 !== 0 || Date.now() < ended;
    round += 1
  ) {
    const broken = round % 10 === 9;
    await change(broken ? 'absent' : 'primary', round);
    const client = openWorkspace(host);
    expect((await client.attach()).outcome).toBe('success');
    const call = async (operation, input, kind = operation) => {
      const envelope = await client.dispatch(operation, input);
      measure(kind, envelope);
      return envelope;
    };
    const checked = await call('check', { rev: revision }, `check ${broken}`);
    expect(checked.result.document.ok).toBe(!broken);
    if (!broken) await session.compile(revision);

    const status = await call('session.status', {}, `status ${broken}`);
    expect(status.result.validity).toBe(broken ? 'invalid' : 'valid');
    const context = await call(
      'context',
      {
        rev: revision,
        task: TASK,
        level: 'examples',
        budget: { bytes: 65536 },
        ...(cursors.length === 0 ? {} : { since: cursors.at(-1) }),
      },
      `context ${round % 10}`,
    );
    expect(context.outcome).toBe('success');
    cursors.push(context.result.summary.cursor);

    if (broken) {
      const proposed = await call('repair.propose', {
        rev: revision,
        diagnostics: [0],
      });
      const [{ alternatives }] = proposed.result.page.records;
      const { alternativeId, changeHash } = alternatives.entries.find(
        ({ choice }) => choice.value === 'primary',
      );
      // Room for its candidate, and the proposal is never applied.
      const held = kept.splice(0);
      for (const candidateId of held)
        await client.dispatch('candidate.discard', { candidateId });
      const simulated = await call('repair.simulate', {
        rev: revision,
        selection: { diagnostic: 0, alternativeId },
        changeHash,
      });
      expect(typeof simulated.result.proposalId).toBe('string');
      expect(table()).toEqual({ candidates: 0, reservations: 0, retained: 1 });
    } else {
      const created = await call(
        'candidate.create',
        {
          rev: revision,
          changes: [
            {
              kind: 'edit',
              path: PAGE,
              expectedSha256: sha256(fs.readFileSync(fixture.src(PAGE))),
              edits: [{ start: 0, end: 0, text: '// candidate\n' }],
            },
          ],
        },
        `candidate.create ${kept.length < CAPACITY}`,
      );
      if (created.outcome === 'success')
        kept.push(created.result.receipt.candidateId);
      else {
        expect(created.failure.reason).toBe('candidate-capacity');
        refused += 1;
      }
      expect(table().candidates).toBe(kept.length);
      expect(kept.length).toBeLessThanOrEqual(CAPACITY);
    }
    client.workspace.dispose();

    if (round === FIRST - 1) first = await holds();
  }
  return {
    client: openWorkspace(host),
    round,
    sizes,
    first,
    refused,
    cursors,
    last: await holds(),
    revision,
    session,
  };
}

const results = {};
qualifiedTest.each([
  ['small', 0],
  ['large', 400],
])('a long session on a %s project keeps its bounds', async (name, pages) => {
  const run = await longRun(pages);
  const { client, sizes, first, last, cursors, round, revision } = run;
  // Two whole cycles of ten rounds are the start, and the last one is the end.
  expect(round).toBeGreaterThanOrEqual(MIN_ROUNDS);
  expect(last).toEqual(first);
  // Each bound of the owner was reached.
  expect(run.refused).toBeGreaterThan(FIRST);
  expect(await run.session.acceptedSnapshotRetentionStats()).toMatchObject({
    snapshots: SNAPSHOTS,
    pins: 0,
  });
  await client.attach();
  const since = async (cursor) =>
    (
      await client.dispatch('context', {
        rev: revision,
        task: TASK,
        level: 'examples',
        budget: { bytes: 65536 },
        since: cursor,
      })
    ).result.summary.delta.state;
  expect(await since(cursors.at(-CONTEXTS))).toBe('delta');
  expect(await since(cursors.at(-CONTEXTS - 1))).toBe('fresh');

  // An answer of the last cycle is as large as the same one of the start.
  results[name] = {};
  for (const [kind, byRound] of Object.entries(sizes)) {
    const between = (from, to) =>
      Object.entries(byRound)
        .filter(([at]) => at >= from && at < to)
        .map(([, size]) => size);
    const start = [...new Set(between(FIRST / 2, FIRST))].sort();
    const end = [...new Set(between(round - 10, round))].sort();
    expect([kind, end]).toEqual([kind, start]);
    results[name][kind] = end;
  }
});

qualifiedTest('the size of the project does not show in the answers', () => {
  expect(Object.keys(results.small).length).toBeGreaterThan(10);
  expect(results.large).toEqual(results.small);
});
