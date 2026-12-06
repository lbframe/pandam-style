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
  ['more than 32 files', Array(33).fill(REQUEST.changes[0])],
  [
    'excess replacement bytes',
    [{ ...REQUEST.changes[0], content: 'é'.repeat(524289) }],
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
