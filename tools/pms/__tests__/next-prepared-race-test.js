/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const harness = pathToFileURL(
  path.join(__dirname, '../qualify-next-semantic-dev.mjs'),
);

function outcomeFor(scenario) {
  const source = `
    import { preparedRaceOutcome } from ${JSON.stringify(harness.href)};
    const owner = { projectId: 'project', sessionId: 'session' };
    const revision = (revisionId) => ({ ...owner, revisionId });
    const external = { file: 'semantic/Server.jsx', sha256: 'server-bytes' };
    const externalInput = { file: 'external/zz-late.js', sha256: 'external-bytes' };
    const attempt = {
      sequence: 10,
      previous: { status: { revision: revision(1) } },
      observerReady: { observerPid: 12 },
      external,
      externalInput,
    };
    const write = {
      type: 'fixture-prepared-race-write',
      owner: 'fixture-durable-event-observer',
      observerPid: 12,
      ticketId: 'session:2',
      preparedRevision: revision(2),
      file: external.file,
      sourceDigest: external.sha256,
      additionalWrites: [{ file: externalInput.file, sourceDigest: externalInput.sha256 }],
    };
    const prepared = {
      ...owner, type: 'semantic-prepared', sequence: 12, revision: revision(2),
      ticket: {
        ...owner, ticketId: write.ticketId, state: 'prepared', revision: revision(2),
      },
    };
    const admitted = {
      ...owner, type: 'revision-accepted', sequence: 14, revision: revision(3),
      inputOwner: 'compiler-declared-external-source', changed: [externalInput.file],
    };
    const rejected = {
      ...owner, type: 'semantic-rejected', sequence: 15, revision: revision(3),
      error: { code: 'PMS_STALE_REVISION', diagnostics: [
        { code: 'PMS_STALE_REVISION', context: { reason: 'ticket-stale' } },
      ] },
    };
    const commit = {
      ...owner, type: 'semantic-committed', sequence: 13, revision: revision(2),
      receipt: { associationRevision: revision(2) },
    };
    const next = {
      ...owner, type: 'semantic-prepared', sequence: 16, revision: revision(3),
    };
    const scenarios = {
      stale: () => [prepared, admitted, rejected, next],
      late: () => [prepared, commit, admitted, next],
      'commit after admission': () => [prepared, admitted, { ...commit, sequence: 15 }, next],
      'commit after another superseding revision': () => [
        prepared, { ...admitted, sequence: 13, inputOwner: undefined },
        { ...commit, sequence: 14 }, { ...admitted, sequence: 15 }, next,
      ],
      'commit as well as rejection': () => [prepared, commit, admitted, rejected, next],
      'no late admission': () => [prepared, commit, next],
      'foreign admission': () => [prepared, commit, { ...admitted, sessionId: 'other' }, next],
      'foreign commit': () => [prepared, { ...commit, sessionId: 'other' }, admitted, next],
      'foreign ticket': () => {
        prepared.ticket.sessionId = 'other';
        return [prepared, admitted, rejected, next];
      },
      'wrong main digest': () => {
        write.sourceDigest = 'other';
        return [prepared, admitted, rejected, next];
      },
      'wrong external digest': () => {
        write.additionalWrites[0].sourceDigest = 'other';
        return [prepared, admitted, rejected, next];
      },
      'wrong observer': () => {
        write.observerPid++;
        return [prepared, admitted, rejected, next];
      },
      'wrong rejection kind': () => {
        rejected.error.diagnostics[0].context.reason = 'late-module';
        return [prepared, admitted, rejected, next];
      },
      'wrong rejection revision': () => [
        prepared, admitted, { ...rejected, revision: revision(4) }, next,
      ],
      'rejection belongs to next ticket': () => [
        prepared, admitted, { ...next, sequence: 15 }, { ...rejected, sequence: 16 },
      ],
    };
    const result = preparedRaceOutcome(scenarios[process.argv[1]](), [write], attempt);
    console.log(!result ? 'pending' : result.invalid ? 'invalid' : result.r2Commit ? 'late' : 'stale');
  `;
  return execFileSync(
    process.execPath,
    ['--input-type=module', '--eval', source, scenario],
    { encoding: 'utf8' },
  ).trim();
}

test.each([
  ['stale', 'stale'],
  ['late', 'late'],
  ['commit after admission', 'invalid'],
  ['commit after another superseding revision', 'invalid'],
  ['commit as well as rejection', 'invalid'],
  ['no late admission', 'invalid'],
  ['foreign admission', 'invalid'],
  ['foreign commit', 'invalid'],
  ['foreign ticket', 'pending'],
  ['wrong main digest', 'pending'],
  ['wrong external digest', 'pending'],
  ['wrong observer', 'pending'],
  ['wrong rejection kind', 'invalid'],
  ['wrong rejection revision', 'invalid'],
  ['rejection belongs to next ticket', 'invalid'],
])('T09 classifies %s as %s', (scenario, expected) => {
  expect(outcomeFor(scenario)).toBe(expected);
});
