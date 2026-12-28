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
import { createSourceWriteAdapter } from '../../src/agent/repair/source-write-adapter';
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
let replaceSource;

function fullPath(file) {
  return path.join(sources, file);
}

function read(file) {
  return fs.readFileSync(fullPath(file), 'utf8');
}

function identifySource(file) {
  return String(fs.statSync(fullPath(file), { bigint: true }).ino);
}

function write(file, content) {
  fs.writeFileSync(fullPath(file), content);
}

function host(overrides) {
  return createSourceWriteAdapter({
    file: journalFile,
    scope: SCOPE,
    writerCoverage: 'host-exclusive',
    readDigest,
    identifySource,
    replaceSource,
    ...overrides,
  });
}

// Each open represents a fresh coordinator for the same persistent slot.
function open(overrides) {
  return createSourceJournal(host(overrides));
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
  replaceSource = jest.fn(write);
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
  expect(replaceSource.mock.calls).toEqual([
    [A, AFTER, hash(BEFORE)],
    [B, AFTER, hash(BEFORE)],
  ]);
  expect(read(A)).toBe(AFTER);
  expect(read(B)).toBe(AFTER);
  expect(fs.readFileSync(journalFile, 'utf8')).not.toContain('after é');
  await host().withExclusiveWrite(() => write(A, USER));
  readDigest.mockClear();
  replaceSource.mockClear();
  renameJournal.mockClear();
  expect(
    await open().run({ ...REQUEST, changes: [...REQUEST.changes].reverse() }),
  ).toEqual(result);
  expect(await open().recover()).toEqual(result);
  expect(readDigest).not.toHaveBeenCalled();
  expect(replaceSource).not.toHaveBeenCalled();
  expect(renameJournal).not.toHaveBeenCalled();
  expect(read(A)).toBe(USER);
  expect(read(UNRELATED)).toBe(USER);
});

test('rejects a stale second source before touching the first and retains the conflict', async () => {
  await host().withExclusiveWrite(() => write(B, USER));
  const result = await open().run(REQUEST);
  expect(result).toMatchObject({
    status: 'conflict',
    conflictPath: B,
    completed: [],
  });
  expect(read(A)).toBe(BEFORE);
  expect(read(B)).toBe(USER);
  expect(replaceSource).not.toHaveBeenCalled();
  await host().withExclusiveWrite(() => write(B, BEFORE));
  renameJournal.mockClear();
  expect(await open().run(REQUEST)).toEqual(result);
  expect(replaceSource).not.toHaveBeenCalled();
  expect(renameJournal).not.toHaveBeenCalled();
});

test.each([undefined, 'unknown', 'external-writers'])(
  'rejects store coverage %p before source or journal I/O',
  (writerCoverage) => {
    expect(() => open({ writerCoverage })).toThrow(
      'unqualified source write adapter',
    );
    expect(fs.existsSync(journalFile)).toBe(false);
    expect(readDigest).not.toHaveBeenCalled();
    expect(replaceSource).not.toHaveBeenCalled();
    expect(renameJournal).not.toHaveBeenCalled();
    expect([read(A), read(B), read(UNRELATED)]).toEqual([BEFORE, BEFORE, USER]);
  },
);

test('rejects a raw write callback and a copied adapter', () => {
  const raw = {
    file: journalFile,
    scope: SCOPE,
    readDigest,
    identifySource,
    replaceSource,
  };
  for (const adapter of [raw, { ...host() }]) {
    expect(() => createSourceJournal(adapter)).toThrow(
      'unqualified source write adapter',
    );
  }
  expect(readDigest).not.toHaveBeenCalled();
  expect(replaceSource).not.toHaveBeenCalled();
  expect(renameJournal).not.toHaveBeenCalled();
});

test('replays a partial conflict recorded by the earlier journal', async () => {
  const entries = [
    { path: A, before: hash(BEFORE), after: hash(AFTER) },
    { path: B, before: hash(BEFORE), after: hash(AFTER) },
  ];
  fs.writeFileSync(
    journalFile,
    JSON.stringify({
      version: 1,
      scope: SCOPE,
      sequence: 1,
      requestDigest: REQUEST.requestDigest,
      entries,
      completed: 1,
      phase: 'conflict',
      conflictPath: B,
    }),
  );
  await host().withExclusiveWrite(() => write(A, USER));
  expect(await open().run(REQUEST)).toEqual({
    status: 'conflict',
    sequence: 1,
    requestDigest: REQUEST.requestDigest,
    completed: [A],
    conflictPath: B,
  });
  expect(readDigest).not.toHaveBeenCalled();
  expect(replaceSource).not.toHaveBeenCalled();
  expect(renameJournal).not.toHaveBeenCalled();
  expect(read(A)).toBe(USER);
});

test('an editor holding the lease keeps apply out until its edit is visible to preflight', async () => {
  const attempt = jest.fn();
  await host().withExclusiveWrite(async () => {
    await expect(open().run(REQUEST)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    expect(fs.existsSync(journalFile)).toBe(false);
    expect(readDigest).not.toHaveBeenCalled();
    expect(replaceSource).not.toHaveBeenCalled();
    await expect(host().withExclusiveWrite(attempt)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    write(B, USER);
  });
  expect(attempt).not.toHaveBeenCalled();
  expect(await open().run(REQUEST)).toMatchObject({
    status: 'conflict',
    conflictPath: B,
    completed: [],
  });
  expect([read(A), read(B), read(UNRELATED)]).toEqual([BEFORE, USER, USER]);
});

test('the journal excludes an editor after preflight and during a source write', async () => {
  const edit = jest.fn(() => write(B, USER));
  replaceSource.mockImplementationOnce(async (file, content) => {
    // Both digests have been checked, the first one again just before its
    // write, and the first intent is on disk.
    expect(readDigest.mock.calls).toEqual([[A], [B], [A]]);
    expect(JSON.parse(fs.readFileSync(journalFile, 'utf8'))).toMatchObject({
      phase: 'writing',
      completed: 0,
    });
    await expect(host().withExclusiveWrite(edit)).rejects.toMatchObject({
      code: 'EADDRINUSE',
    });
    write(file, content);
  });
  const result = await open().run(REQUEST);
  expect(result).toMatchObject({ status: 'applied', completed: [A, B] });
  expect(edit).not.toHaveBeenCalled();
  await host().withExclusiveWrite(edit);
  replaceSource.mockClear();
  renameJournal.mockClear();
  expect(await open().run(REQUEST)).toEqual(result);
  expect(replaceSource).not.toHaveBeenCalled();
  expect(renameJournal).not.toHaveBeenCalled();
  expect([read(A), read(B), read(UNRELATED)]).toEqual([AFTER, USER, USER]);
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
  expect(replaceSource).toHaveBeenCalledTimes(2);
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
  expect(replaceSource).not.toHaveBeenCalled();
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
    const writes = replaceSource.mock.calls.length;
    if (completed.includes(A)) {
      await host().withExclusiveWrite(() => write(A, USER));
    }
    expect(await open().run(NEXT)).toEqual({ status: 'recovery-required' });
    const recovered = await open().run(REQUEST);
    expect(recovered).toMatchObject({
      status: 'interrupted',
      completed,
      inFlight: { path: file, observed: 'after' },
    });
    renameJournal.mockClear();
    expect(await open().recover()).toEqual(recovered);
    expect(await open().run(REQUEST)).toEqual(recovered);
    expect(replaceSource).toHaveBeenCalledTimes(writes);
    expect(renameJournal).not.toHaveBeenCalled();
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
    replaceSource.mockImplementationOnce(() => {
      if (current === null) fs.unlinkSync(fullPath(A));
      else write(A, current);
      throw new Error('injected interruption at source replacement');
    });
    await expect(open().run(REQUEST)).rejects.toThrow(
      'the source transaction store failed',
    );
    expect(await open().recover()).toMatchObject({
      status: 'interrupted',
      completed: [],
      inFlight: { path: A, observed },
    });
    expect(replaceSource).toHaveBeenCalledTimes(1);
    if (current === null) expect(fs.existsSync(fullPath(A))).toBe(false);
    else expect(read(A)).toBe(current);
    expect(read(B)).toBe(BEFORE);
    expect(read(UNRELATED)).toBe(USER);
  },
);

test('a failed recovery replacement is retryable without writing any source', async () => {
  replaceSource.mockImplementationOnce(() => {
    write(A, AFTER);
    throw new Error('injected interruption at source replacement');
  });
  await expect(open().run(REQUEST)).rejects.toThrow(
    'the source transaction store failed',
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
  expect(replaceSource).toHaveBeenCalledTimes(1);
  expect(read(B)).toBe(BEFORE);
});

test.each([
  ['its first write', A, []],
  ['its second write', B, [A]],
])(
  'excludes another process and recovers when it dies in %s',
  async (_label, inFlight, completed) => {
    const bundle = path.join(dir, 'source-journal.cjs');
    require('esbuild').buildSync({
      stdin: {
        contents: `
      const { readFileSync, writeFileSync } = require('node:fs');
      const { createHash } = require('node:crypto');
      const { join } = require('node:path');
      const { createSourceJournal } = require(${JSON.stringify(require.resolve('../../src/agent/repair/source-journal'))});
      const { createSourceWriteAdapter } = require(${JSON.stringify(require.resolve('../../src/agent/repair/source-write-adapter'))});
      const [file, scope, sources, request, last] = process.argv.slice(2);
      const adapter = createSourceWriteAdapter({
        file, scope, writerCoverage: 'host-exclusive',
        readDigest(path) {
          return createHash('sha256')
            .update(readFileSync(join(sources, path))).digest('hex');
        },
        identifySource: (path) => path,
        replaceSource(path, content) {
          writeFileSync(join(sources, path), content);
          if (path === last) process.exit(86);
        },
      });
      createSourceJournal(adapter).run(JSON.parse(request)).catch(error => {
        console.error(error.code || error.message);
        process.exitCode = 1;
      });
      `,
        resolveDir: __dirname,
      },
      outfile: bundle,
      platform: 'node',
      bundle: true,
      // The hash module carries type annotations.
      loader: { '.js': 'ts' },
    });
    function runChild() {
      const { status, stderr } = spawnSync(
        process.execPath,
        [
          bundle,
          journalFile,
          SCOPE,
          sources,
          JSON.stringify(REQUEST),
          inFlight,
        ],
        { encoding: 'utf8', timeout: 10000 },
      );
      return { status, stderr };
    }
    await host().withExclusiveWrite(() => {
      expect(runChild()).toEqual({ status: 1, stderr: 'EADDRINUSE\n' });
      expect(fs.existsSync(journalFile)).toBe(false);
      expect(read(A)).toBe(BEFORE);
    });
    expect(runChild()).toEqual({ status: 86, stderr: '' });
    expect(read(inFlight)).toBe(AFTER);
    await host().withExclusiveWrite(() => write(inFlight, USER));
    const left = [read(A), read(B), read(UNRELATED)];
    expect(left).toEqual(
      inFlight === A ? [USER, BEFORE, USER] : [AFTER, USER, USER],
    );
    const recovered = await open().recover();
    expect(recovered).toMatchObject({
      status: 'interrupted',
      completed,
      inFlight: { path: inFlight, observed: 'different' },
    });
    renameJournal.mockClear();
    expect(await open().run(REQUEST)).toEqual(recovered);
    expect(replaceSource).not.toHaveBeenCalled();
    expect(renameJournal).not.toHaveBeenCalled();
    expect([read(A), read(B), read(UNRELATED)]).toEqual(left);
  },
);

test('seals an unacknowledged replacement as interrupted on recovery', async () => {
  replaceSource.mockResolvedValueOnce(false);
  await expect(open().run(REQUEST)).rejects.toThrow(
    'invalid replacement result from transaction store',
  );
  expect(await open().recover()).toMatchObject({
    status: 'interrupted',
    completed: [],
    inFlight: { path: A, observed: 'before' },
  });
  expect(replaceSource).toHaveBeenCalledTimes(1);
  expect([read(A), read(B)]).toEqual([BEFORE, BEFORE]);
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
  ['a lone surrogate', [{ ...REQUEST.changes[0], content: 'a\ud800b' }]],
  ['bad digest', [{ ...REQUEST.changes[0], expectedSha256: 'not-a-digest' }]],
])('rejects %s without I/O to the source store', async (_label, changes) => {
  await expect(open().run({ ...REQUEST, changes })).rejects.toThrow(
    /source transaction/,
  );
  expect(await open().recover()).toBeNull();
  expect(readDigest).not.toHaveBeenCalled();
  expect(replaceSource).not.toHaveBeenCalled();
});

test.each([
  ['truncated journal', '{'],
  ['oversized journal', ' '.repeat(128 * 1024 + 1)],
  ['invalid version', JSON.stringify({ version: 2 })],
])('fails closed on a %s', async (_label, contents) => {
  fs.writeFileSync(journalFile, contents);
  await expect(open().recover()).rejects.toThrow(/journal/);
  await expect(open().run(REQUEST)).rejects.toThrow(/journal/);
  expect(fs.readFileSync(journalFile, 'utf8')).toBe(contents);
  expect(replaceSource).not.toHaveBeenCalled();
  expect(read(A)).toBe(BEFORE);
});

test('does not recover a journal in another source store scope', async () => {
  await open().run(REQUEST);
  await expect(
    open({ scope: hash('other project') }).recover(),
  ).rejects.toThrow('invalid source transaction journal');
  expect(replaceSource).toHaveBeenCalledTimes(2);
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
  expect(replaceSource).toHaveBeenCalledTimes(32 + 64);
  expect(fs.statSync(journalFile).size).toBeLessThan(1024);
  expect(fs.existsSync(`${journalFile}.tmp`)).toBe(false);
  expect(read(A)).toBe('65');
  expect(read(UNRELATED)).toBe(USER);
});

test('recovers interrupted source edits separately from the checked candidate and published generation', async () => {
  const fixture = openProject('valid');
  const first = fixture.openPublicSession();
  const page = 'src/page.js';
  const earlier = 'src/only-recipe.js';
  const readPage = () => fs.readFileSync(fixture.src(page), 'utf8');
  const original = readPage();
  const replaceGap = (token) =>
    original.replace("gap: token('spacing.sm'),", `gap: token('${token}'),`);
  const interrupted = replaceGap('spacing.interrupted');
  const concurrent = replaceGap('spacing.concurrent');
  const corrected = replaceGap('spacing.xl');
  const readEarlier = () => fs.readFileSync(fixture.src(earlier), 'utf8');
  const beforeEarlier = readEarlier();
  const afterEarlier = `${beforeEarlier}// checked edit\n`;
  const edit = (sequence, expected, content, others = []) => ({
    sequence,
    requestDigest: hash(`source request ${sequence}`),
    changes: [
      { path: page, expectedSha256: hash(expected), content },
      ...others,
    ],
  });
  const writeSource = jest.fn((file, content) =>
    fs.writeFileSync(fixture.src(file), content),
  );
  const store = {
    readDigest: (file) => hash(fs.readFileSync(fixture.src(file))),
    identifySource: (file) => file,
    replaceSource: writeSource,
  };
  const journal = () => open(store);
  let reopened;
  try {
    const initial = await first.initialize();
    const published = await first.compile(initial.revision);
    const bytes = readTree(fixture.outDir);
    expect(bytes.has('manifest.json')).toBe(true);
    const formerTicket = await first.preparePublication(initial.revision);

    const request = edit(1, original, interrupted, [
      {
        path: earlier,
        expectedSha256: hash(beforeEarlier),
        content: afterEarlier,
      },
    ]);
    const install = writeSource.getMockImplementation();
    // The adapter cannot stop between a finished write and its record.
    writeSource.mockImplementationOnce(install);
    writeSource.mockImplementationOnce((...args) => {
      install(...args);
      throw new Error('injected interruption after the source write');
    });
    await expect(journal().run(request)).rejects.toThrow(
      'the source transaction store failed',
    );
    expect(readPage()).toBe(interrupted);
    await first.close();
    await host(store).withExclusiveWrite(() =>
      fs.writeFileSync(fixture.src(page), concurrent),
    );

    const receipt = await journal().recover();
    expect(receipt).toEqual({
      status: 'interrupted',
      sequence: 1,
      requestDigest: request.requestDigest,
      completed: [earlier],
      inFlight: { path: page, observed: 'different' },
    });
    expect(await journal().run(request)).toEqual(receipt);
    expect(writeSource).toHaveBeenCalledTimes(2);
    expect(readPage()).toBe(concurrent);
    expect(readEarlier()).toBe(afterEarlier);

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
    expect(writeSource).toHaveBeenCalledTimes(3);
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

test('refuses two paths that reach one file before the first intent', async () => {
  fs.unlinkSync(fullPath(B));
  fs.linkSync(fullPath(A), fullPath(B));
  await expect(open().run(REQUEST)).rejects.toMatchObject({
    reason: 'unsupported-source-edit',
    paths: [A, B],
  });
  // A store that cannot replace a path says so with null.
  await expect(
    open({ identifySource: (file) => (file === A ? null : file) }).run(REQUEST),
  ).rejects.toMatchObject({ reason: 'unsupported-source-edit', paths: [A] });
  expect(replaceSource).not.toHaveBeenCalled();
  expect(fs.existsSync(journalFile)).toBe(false);
  expect(read(A)).toBe(BEFORE);
});

test('looks at each source again just before its write', async () => {
  // A program that takes no lease saves B while A is written.
  replaceSource.mockImplementationOnce((file, content) => {
    write(file, content);
    write(B, USER);
  });
  const result = await open().run(REQUEST);
  expect(result).toMatchObject({
    status: 'conflict',
    completed: [A],
    conflictPath: B,
  });
  expect(replaceSource).toHaveBeenCalledTimes(1);
  expect(read(B)).toBe(USER);
  expect(await open().run(REQUEST)).toEqual(result);
  expect(replaceSource).toHaveBeenCalledTimes(1);
});

test('records a conflict when the store left other content in place', async () => {
  replaceSource.mockImplementationOnce(write);
  replaceSource.mockImplementationOnce(() => 'conflict');
  expect(await open().run(REQUEST)).toMatchObject({
    status: 'conflict',
    completed: [A],
    conflictPath: B,
  });
});

test('no error carries the text of a source, a journal or the host', async () => {
  const text = 'const privateColor = "#0badf00d"';
  const errors = [];
  const keep = (error) => errors.push(error);
  fs.writeFileSync(journalFile, text);
  await open().recover().catch(keep);
  await open().run(REQUEST).catch(keep);
  fs.unlinkSync(journalFile);
  const failing = () => {
    throw Object.assign(new Error(text), { source: text });
  };
  await open({ readDigest: failing }).run(REQUEST).catch(keep);
  await open({ identifySource: failing }).run(REQUEST).catch(keep);
  await open({ replaceSource: failing }).run(REQUEST).catch(keep);
  await open({ restoreSource: failing }).recover().catch(keep);
  expect(errors.map(({ reason }) => reason)).toEqual([
    'journal-invalid',
    'journal-invalid',
    'source-store-failed',
    'source-store-failed',
    'source-store-failed',
    'source-store-failed',
  ]);
  for (const error of errors) {
    const seen = `${error.stack}${JSON.stringify(error)}${String(error.cause)}`;
    expect(seen).not.toContain('0badf00d');
    expect(seen).not.toContain('privateColor');
  }
  expect(fs.readFileSync(journalFile, 'utf8')).not.toContain('0badf00d');
});

test('a callback that never settles gives the lease back, and nothing else is written', async () => {
  let release;
  const stuck = new Promise((resolve) => {
    release = resolve;
  });
  const adapter = host({ replaceSource: () => stuck, deadlineMs: 50 });
  await expect(createSourceJournal(adapter).run(REQUEST)).rejects.toMatchObject(
    {
      reason: 'source-store-timeout',
      paths: [A],
      began: true,
    },
  );
  // The lease is free for another writer.
  await host().withExclusiveWrite(() => undefined);
  // This adapter still has a write that can land, so it does not go on.
  await expect(createSourceJournal(adapter).recover()).rejects.toMatchObject({
    reason: 'source-store-timeout',
  });
  release();
  await stuck;
  await new Promise(setImmediate);
  expect(await createSourceJournal(adapter).recover()).toMatchObject({
    status: 'interrupted',
    inFlight: { path: A, observed: 'before' },
  });
  expect(read(A)).toBe(BEFORE);
});

test('a busy store says why', async () => {
  await host().withExclusiveWrite(() =>
    expect(open().recover()).rejects.toMatchObject({
      reason: 'writer-busy',
      code: 'EADDRINUSE',
    }),
  );
});
