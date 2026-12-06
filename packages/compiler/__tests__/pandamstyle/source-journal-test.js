/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createSourceJournal } from '../../src/agent/repair/source-journal';
import { hashCandidateBytes as hash } from '../../src/project/candidate/identity';
import { openProject, readTree } from './session-helpers';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  renameSync: jest.fn(jest.requireActual('fs').renameSync),
}));

const renameJournal = require('fs').renameSync;
const realRename = jest.requireActual('fs').renameSync;
const A = 'a.jsx';
const B = 'b.jsx';
const UNRELATED = 'unrelated.jsx';
const BEFORE = 'before\r\n';
const AFTER = 'after é\r\n';
const USER = 'unsaved repair alternative — user edit\r\n';
const SCOPE = hash('test project');
const REQUEST = {
  sequence: 1,
  requestDigest: hash('checked request 1'),
  changes: [B, A].map((path) => ({
    path,
    expectedSha256: hash(BEFORE),
    content: AFTER,
  })),
};
const NEXT = {
  ...REQUEST,
  sequence: 2,
  requestDigest: hash('checked request 2'),
};

let dir;
let journalFile;
let sources;
let readDigest;
let compareAndSwap;

function fullPath(file) {
  return path.join(sources, file);
}

function read(file) {
  return fs.readFileSync(fullPath(file), 'utf8');
}

function write(file, content) {
  fs.writeFileSync(fullPath(file), content);
}

// Each open represents a fresh coordinator for the same persistent slot.
function open(overrides) {
  return createSourceJournal({
    file: journalFile,
    scope: SCOPE,
    readDigest,
    compareAndSwap,
    ...overrides,
  });
}

function failRename(call) {
  let count = 0;
  renameJournal.mockImplementation((from, to) => {
    count += 1;
    if (count === call) throw new Error('injected journal rename failure');
    realRename(from, to);
  });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-source-journal-'));
  journalFile = path.join(dir, 'journal.json');
  sources = path.join(dir, 'sources');
  fs.mkdirSync(sources);
  write(A, BEFORE);
  write(B, BEFORE);
  write(UNRELATED, USER);
  renameJournal.mockReset().mockImplementation(realRename);

  readDigest = jest.fn((file) => {
    try {
      return hash(fs.readFileSync(fullPath(file)));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  });
  // Tests inject edits at the fixture CAS boundary, before comparison.
  compareAndSwap = jest.fn((file, expected, content) => {
    if (readDigest(file) !== expected) return false;
    write(file, content);
    return true;
  });
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test('records an ordered receipt and replays it without reads or writes', async () => {
  expect(await open().recover()).toBeNull();
  const result = await open().run(REQUEST);
  expect(result).toEqual({
    status: 'applied',
    sequence: 1,
    requestDigest: REQUEST.requestDigest,
    completed: [A, B],
  });
  expect(compareAndSwap.mock.calls.map(([file]) => file)).toEqual([A, B]);
  expect(read(A)).toBe(AFTER);
  expect(read(B)).toBe(AFTER);
  expect(fs.readFileSync(journalFile, 'utf8')).not.toContain('after é');
  write(A, USER);
  const reads = readDigest.mock.calls.length;
  expect(
    await open().run({ ...REQUEST, changes: [...REQUEST.changes].reverse() }),
  ).toEqual(result);
  expect(await open().recover()).toEqual(result);
  expect(readDigest).toHaveBeenCalledTimes(reads);
  expect(compareAndSwap).toHaveBeenCalledTimes(2);
  expect(read(A)).toBe(USER);
  expect(read(UNRELATED)).toBe(USER);
});

test('rejects a stale second source before touching the first and retains the conflict', async () => {
  write(B, USER);
  const result = await open().run(REQUEST);
  expect(result).toMatchObject({
    status: 'conflict',
    conflictPath: B,
    completed: [],
  });
  expect(read(A)).toBe(BEFORE);
  expect(read(B)).toBe(USER);
  expect(compareAndSwap).not.toHaveBeenCalled();
  write(B, BEFORE);
  expect(await open().run(REQUEST)).toEqual(result);
  expect(compareAndSwap).not.toHaveBeenCalled();
});

test('checks CAS against an edit after preflight and preserves the partial result', async () => {
  const swap = compareAndSwap.getMockImplementation();
  compareAndSwap.mockImplementation((...args) => {
    if (args[0] === B) {
      write(A, USER);
      write(B, USER);
    }
    return swap(...args);
  });
  const result = await open().run(REQUEST);
  expect(result).toMatchObject({
    status: 'conflict',
    conflictPath: B,
    completed: [A],
  });
  expect(await open().recover()).toEqual(result);
  expect(await open().run(REQUEST)).toEqual(result);
  expect(compareAndSwap).toHaveBeenCalledTimes(2);
  expect([read(A), read(B), read(UNRELATED)]).toEqual([USER, USER, USER]);
});

test('excludes competing writers and recovery through the existing process lease', async () => {
  const [owner, recovery, newer, retry] = await Promise.allSettled([
    open().run(REQUEST),
    open().recover(),
    open().run(NEXT),
    open().run(REQUEST),
  ]);
  expect(owner).toMatchObject({
    status: 'fulfilled',
    value: { status: 'applied' },
  });
  for (const contender of [recovery, newer, retry]) {
    expect(contender).toMatchObject({
      status: 'rejected',
      reason: { code: 'EADDRINUSE' },
    });
  }
  expect(await open().recover()).toEqual(owner.value);
  expect(compareAndSwap).toHaveBeenCalledTimes(2);
});

test('binds retries to their original request and rejects old and skipped sequences', async () => {
  await open().run(REQUEST);
  expect(
    await open().run({ ...REQUEST, requestDigest: hash('another request') }),
  ).toEqual({
    status: 'request-mismatch',
  });
  expect(
    await open().run({
      ...REQUEST,
      changes: [{ ...REQUEST.changes[0], content: 'different' }],
    }),
  ).toEqual({ status: 'request-mismatch' });
  expect(await open().run({ ...NEXT, sequence: 3 })).toEqual({
    status: 'sequence-mismatch',
  });
  write(A, BEFORE);
  write(B, BEFORE);
  expect(await open().run(NEXT)).toMatchObject({
    status: 'applied',
    sequence: 2,
  });
  write(A, BEFORE);
  write(B, BEFORE);
  expect(await open().run(REQUEST)).toEqual({ status: 'sequence-mismatch' });
  expect(read(A)).toBe(BEFORE);
  expect(read(B)).toBe(BEFORE);
});

test('a failed first journal replacement leaves no intent and no source writes', async () => {
  failRename(1);
  await expect(open().run(REQUEST)).rejects.toThrow(
    'injected journal rename failure',
  );
  expect(await open().recover()).toBeNull();
  expect(compareAndSwap).not.toHaveBeenCalled();
  expect([read(A), read(B)]).toEqual([BEFORE, BEFORE]);
  expect(await open().run(REQUEST)).toMatchObject({ status: 'applied' });
  expect(fs.existsSync(`${journalFile}.tmp`)).toBe(false);
});

test.each([
  [2, [], A],
  [3, [A], B],
])(
  'failure at journal replacement %i leaves the previous in-flight marker',
  async (call, completed, file) => {
    failRename(call);
    await expect(open().run(REQUEST)).rejects.toThrow(
      'injected journal rename failure',
    );
    const writes = compareAndSwap.mock.calls.length;
    if (completed.includes(A)) write(A, USER);
    expect(await open().run(NEXT)).toEqual({ status: 'recovery-required' });
    const recovered = await open().run(REQUEST);
    expect(recovered).toMatchObject({
      status: 'interrupted',
      completed,
      inFlight: { path: file, observed: 'after' },
    });
    expect(await open().recover()).toEqual(recovered);
    expect(compareAndSwap).toHaveBeenCalledTimes(writes);
    if (completed.includes(A)) expect(read(A)).toBe(USER);
    expect(read(UNRELATED)).toBe(USER);
  },
);

test.each([
  [BEFORE, 'before'],
  [AFTER, 'after'],
  [USER, 'different'],
  [null, 'missing'],
])(
  'observes %p without replaying or undoing an in-flight write',
  async (current, observed) => {
    compareAndSwap.mockImplementationOnce(() => {
      if (current === null) fs.unlinkSync(fullPath(A));
      else write(A, current);
      throw new Error('injected interruption at CAS');
    });
    await expect(open().run(REQUEST)).rejects.toThrow(
      'injected interruption at CAS',
    );
    expect(await open().recover()).toMatchObject({
      status: 'interrupted',
      completed: [],
      inFlight: { path: A, observed },
    });
    expect(compareAndSwap).toHaveBeenCalledTimes(1);
    if (current === null) expect(fs.existsSync(fullPath(A))).toBe(false);
    else expect(read(A)).toBe(current);
    expect(read(B)).toBe(BEFORE);
    expect(read(UNRELATED)).toBe(USER);
  },
);

test('a failed recovery replacement is retryable without writing any source', async () => {
  compareAndSwap.mockImplementationOnce(() => {
    write(A, AFTER);
    throw new Error('injected interruption at CAS');
  });
  await expect(open().run(REQUEST)).rejects.toThrow(
    'injected interruption at CAS',
  );
  write(A, USER);
  failRename(1);
  await expect(open().recover()).rejects.toThrow(
    'injected journal rename failure',
  );
  expect(await open().recover()).toMatchObject({
    inFlight: { path: A, observed: 'different' },
  });
  write(A, AFTER);
  expect(await open().recover()).toMatchObject({
    inFlight: { path: A, observed: 'different' },
  });
  expect(compareAndSwap).toHaveBeenCalledTimes(1);
  expect(read(B)).toBe(BEFORE);
});

test('recovers after the process exits with the lease and a source write in flight', async () => {
  const bundle = path.join(dir, 'source-journal.cjs');
  require('esbuild').buildSync({
    entryPoints: [require.resolve('../../src/agent/repair/source-journal')],
    outfile: bundle,
    platform: 'node',
    bundle: true,
  });
  const child = spawnSync(
    process.execPath,
    [
      '-e',
      `
      const { readFileSync, writeFileSync } = require('node:fs');
      const { createHash } = require('node:crypto');
      const { join } = require('node:path');
      const { createSourceJournal } = require(process.argv[1]);
      const [file, scope, sources, request] = process.argv.slice(2);
      const readDigest = path => createHash('sha256')
        .update(readFileSync(join(sources, path))).digest('hex');
      createSourceJournal({
        file, scope, readDigest,
        compareAndSwap(path, expected, content) {
          if (readDigest(path) !== expected) return false;
          writeFileSync(join(sources, path), content);
          process.exit(86);
        },
      }).run(JSON.parse(request)).catch(error => {
        console.error(error);
        process.exitCode = 1;
      });
    `,
      bundle,
      journalFile,
      SCOPE,
      sources,
      JSON.stringify(REQUEST),
    ],
    { encoding: 'utf8', timeout: 10000 },
  );
  expect({ status: child.status, stderr: child.stderr }).toEqual({
    status: 86,
    stderr: '',
  });
  expect(read(A)).toBe(AFTER);
  write(A, USER);
  expect(await open().recover()).toMatchObject({
    status: 'interrupted',
    completed: [],
    inFlight: { path: A, observed: 'different' },
  });
  expect(compareAndSwap).not.toHaveBeenCalled();
  expect([read(A), read(B), read(UNRELATED)]).toEqual([USER, BEFORE, USER]);
});

test.each([
  [
    'more than 32 distinct files',
    Array.from({ length: 33 }, (_, index) => ({
      ...REQUEST.changes[0],
      path: `file-${index}.jsx`,
    })),
  ],
  [
    'one byte above the aggregate replacement limit',
    REQUEST.changes.map((change, index) => ({
      ...change,
      content: 'é'.repeat(262144) + (index === 0 ? 'x' : ''),
    })),
  ],
  ['duplicate paths', [REQUEST.changes[0], REQUEST.changes[0]]],
  ['alias path', [{ ...REQUEST.changes[0], path: 'src/../b.jsx' }]],
  ['long path', [{ ...REQUEST.changes[0], path: 'é'.repeat(257) }]],
  ['no-op', [{ ...REQUEST.changes[0], content: BEFORE }]],
  ['bad digest', [{ ...REQUEST.changes[0], expectedSha256: 'not-a-digest' }]],
])('rejects %s without I/O to the source store', async (_label, changes) => {
  await expect(open().run({ ...REQUEST, changes })).rejects.toThrow(
    /source transaction/,
  );
  expect(await open().recover()).toBeNull();
  expect(readDigest).not.toHaveBeenCalled();
  expect(compareAndSwap).not.toHaveBeenCalled();
});

test.each([
  ['truncated journal', '{'],
  ['oversized journal', ' '.repeat(128 * 1024 + 1)],
  ['invalid version', JSON.stringify({ version: 2 })],
])('fails closed on a %s', async (_label, contents) => {
  fs.writeFileSync(journalFile, contents);
  await expect(open().recover()).rejects.toThrow();
  await expect(open().run(REQUEST)).rejects.toThrow();
  expect(fs.readFileSync(journalFile, 'utf8')).toBe(contents);
  expect(compareAndSwap).not.toHaveBeenCalled();
  expect(read(A)).toBe(BEFORE);
});

test('does not recover a journal in another source store scope', async () => {
  await open().run(REQUEST);
  await expect(
    open({ scope: hash('other project') }).recover(),
  ).rejects.toThrow('invalid source transaction journal');
  expect(compareAndSwap).toHaveBeenCalledTimes(2);
});

test('one slot retains only the latest receipt across repeated transactions', async () => {
  const files = Array.from(
    { length: 32 },
    (_, index) => `part-${String(index).padStart(2, '0')}.jsx`,
  );
  for (const file of files) write(file, BEFORE);

  const atLimit = {
    sequence: 1,
    requestDigest: hash('exact file and content limits'),
    changes: files.map((path) => ({
      path,
      expectedSha256: hash(BEFORE),
      content: 'é'.repeat(16384),
    })),
  };
  expect(await open().run(atLimit)).toMatchObject({
    status: 'applied',
    completed: files,
  });
  let latest;
  for (let sequence = 2; sequence <= 65; sequence += 1) {
    latest = {
      sequence,
      requestDigest: hash(`request ${sequence}`),
      changes: [
        {
          path: A,
          expectedSha256: hash(sequence === 2 ? BEFORE : String(sequence - 1)),
          content: String(sequence),
        },
      ],
    };
    const receipt = await open().run(latest);
    expect(receipt).toEqual({
      status: 'applied',
      sequence,
      requestDigest: latest.requestDigest,
      completed: [A],
    });
    expect(await open().run(latest)).toEqual(receipt);
  }
  expect(await open().run(atLimit)).toEqual({ status: 'sequence-mismatch' });
  expect(await open().recover()).toMatchObject({
    sequence: 65,
    requestDigest: latest.requestDigest,
  });
  expect(compareAndSwap).toHaveBeenCalledTimes(32 + 64);
  expect(fs.statSync(journalFile).size).toBeLessThan(1024);
  expect(fs.existsSync(`${journalFile}.tmp`)).toBe(false);
  expect(read(A)).toBe('65');
  expect(read(UNRELATED)).toBe(USER);
});

test('recovers interrupted source edits separately from the checked candidate and published generation', async () => {
  const fixture = openProject('valid');
  const first = fixture.openPublicSession();
  const page = 'src/page.js';
  const readPage = () => fs.readFileSync(fixture.src(page), 'utf8');
  const original = readPage();
  const replaceGap = (token) =>
    original.replace("gap: token('spacing.sm'),", `gap: token('${token}'),`);
  const interrupted = replaceGap('spacing.interrupted');
  const concurrent = replaceGap('spacing.concurrent');
  const corrected = replaceGap('spacing.xl');
  const edit = (sequence, expected, content) => ({
    sequence,
    requestDigest: hash(`source request ${sequence}`),
    changes: [{ path: page, expectedSha256: hash(expected), content }],
  });
  const swap = jest.fn((file, expected, content) => {
    if (hash(fs.readFileSync(fixture.src(file))) !== expected) return false;
    fs.writeFileSync(fixture.src(file), content);
    return true;
  });
  const journal = () =>
    open({
      readDigest: (file) => hash(fs.readFileSync(fixture.src(file))),
      compareAndSwap: swap,
    });
  let reopened;
  try {
    const initial = await first.initialize();
    const published = await first.compile(initial.revision);
    const bytes = readTree(fixture.outDir);
    expect(bytes.has('manifest.json')).toBe(true);
    const formerTicket = await first.preparePublication(initial.revision);

    const request = edit(1, original, interrupted);
    const install = swap.getMockImplementation();
    swap.mockImplementationOnce((...args) => {
      expect(install(...args)).toBe(true);
      throw new Error('injected interruption after the source write');
    });
    await expect(journal().run(request)).rejects.toThrow(
      'injected interruption after the source write',
    );
    expect(readPage()).toBe(interrupted);
    await first.close();
    fs.writeFileSync(fixture.src(page), concurrent);

    const receipt = await journal().recover();
    expect(receipt).toEqual({
      status: 'interrupted',
      sequence: 1,
      requestDigest: request.requestDigest,
      completed: [],
      inFlight: { path: page, observed: 'different' },
    });
    expect(await journal().run(request)).toEqual(receipt);
    expect(swap).toHaveBeenCalledTimes(1);
    expect(readPage()).toBe(concurrent);

    reopened = fixture.openPublicSession();
    const { revision: invalid } = await reopened.initialize();
    expect(invalid.sessionId).not.toBe(initial.revision.sessionId);
    await expect(reopened.commitPrepared(formerTicket)).rejects.toThrow(
      /another project or session/,
    );
    expect(await reopened.validate(invalid)).toMatchObject({
      ok: false,
      revision: invalid,
    });
    await expect(reopened.preparePublication(invalid)).rejects.toThrow(
      /Invalid revisions cannot prepare publication/,
    );
    const retained = (await reopened.current()).generation;
    expect(retained).toMatchObject({
      generationId: published.generationId,
      artifactRevision: published.artifactRevision,
      artifactDigest: published.artifactDigest,
    });
    expect(readTree(fixture.outDir)).toEqual(bytes);

    const correction = edit(2, concurrent, corrected);
    const applied = await journal().run(correction);
    expect(applied).toMatchObject({ status: 'applied', completed: [page] });
    expect(await journal().run(correction)).toEqual(applied);
    expect(swap).toHaveBeenCalledTimes(2);
    expect(readPage()).toBe(corrected);
    expect(await reopened.current()).toEqual({
      revision: invalid,
      generation: retained,
    });

    const mutation = {
      baseRevision: invalid,
      mode: 'verified-explicit',
      changed: [page],
      added: [],
      removed: [],
      renamed: [],
    };
    const { revision: next } = await reopened.applyChanges(mutation);
    await expect(reopened.applyChanges(mutation)).rejects.toThrow(
      /exact current project\/session\/revision identity/,
    );
    const candidate = await reopened.preparePublication(next);
    expect(candidate.revision).toEqual(next);
    expect(candidate.candidateDigest).not.toBe(formerTicket.candidateDigest);
    expect((await reopened.current()).generation).toEqual(retained);
    expect(readTree(fixture.outDir)).toEqual(bytes);
    const committed = await reopened.commitPrepared(candidate);
    expect(committed).toMatchObject({
      generationId: published.generationId + 1,
      artifactRevision: next,
    });
    expect(committed.artifactDigest).not.toBe(published.artifactDigest);
    const correctedBytes = readTree(fixture.outDir);
    expect(correctedBytes.get('styles.css')).not.toBe(bytes.get('styles.css'));
    await expect(reopened.commitPrepared(candidate)).rejects.toThrow(/stale/);
    expect((await reopened.current()).generation.generationId).toBe(
      committed.generationId,
    );
    expect(readTree(fixture.outDir)).toEqual(correctedBytes);
  } finally {
    await reopened?.close();
    await first.close();
    fs.rmSync(fixture.project, { recursive: true, force: true });
  }
});
