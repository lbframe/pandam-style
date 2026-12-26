/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-07.3: the disk store of `repair.apply`, where editors take no lease. A
 * save can come between any two steps, and the process can die there too.
 */

import * as os from 'node:os';
import * as path from 'node:path';
import {
  openSourceDisk,
  sourceStoreDirectory,
} from '../../src/agent/repair/source-disk';
import { createSourceJournal } from '../../src/agent/repair/source-journal';
import { requireSourceWriteAccess } from '../../src/agent/repair/source-write-adapter';
import { hashCandidateBytes as hash } from '../../src/project/candidate/identity';

const MUTATIONS = [
  'mkdirSync',
  'rmSync',
  'writeFileSync',
  'chmodSync',
  'renameSync',
  'linkSync',
  'unlinkSync',
];

jest.mock('fs', () => {
  const real = jest.requireActual('fs');
  return {
    ...real,
    ...Object.fromEntries(
      [
        'mkdirSync',
        'rmSync',
        'writeFileSync',
        'chmodSync',
        'renameSync',
        'linkSync',
        'unlinkSync',
      ].map((name) => [name, jest.fn(real[name])]),
    ),
  };
});

const real = jest.requireActual('fs');
const mocked = require('fs');
const PAGE = 'src/page.js';
const OTHER = 'src/other.js';
const BEFORE = 'before';
const AFTER = 'after';
const USER = 'the save of the user';
const request = (paths) => ({
  sequence: 1,
  requestDigest: hash('request'),
  changes: paths.map((name) => ({
    path: name,
    expectedSha256: hash(BEFORE),
    content: AFTER,
  })),
});

let rootDir;
let outDir;
const at = (name) => path.join(rootDir, name);
const read = (name) => real.readFileSync(at(name), 'utf8');
const journal = (create = true) =>
  createSourceJournal(openSourceDisk({ rootDir, outDir }, { create }));
const requireDisk = () =>
  requireSourceWriteAccess(
    openSourceDisk({ rootDir, outDir }, { create: false }),
  );
const store = () => real.readdirSync(sourceStoreDirectory(outDir)).sort();

/** One write that dies at step `last`. Null when it ends before that step. */
async function dieAt(last, paths) {
  reset();
  // From this step on, nothing reaches the disk: not even a clean-up.
  const count = beforeEachStep((step) => {
    if (step >= last) throw new Error('dead');
  });
  try {
    await journal().run(request(paths));
    expect(count()).toBeLessThan(last);
    return null;
  } catch {
    return 'died';
  } finally {
    normal();
  }
}

/** One write with a save of the user just before step `at_`. */
async function saveAt(at_, save) {
  reset();
  const count = beforeEachStep((step) => {
    if (step === at_) save(at(PAGE));
  });
  const { status } = await journal().run(request([PAGE]));
  normal();
  return { status, steps: count() };
}

/** The first link that names `target`, after the one that tests the store. */
function onLinkTo(target, act) {
  let done = false;
  mocked.linkSync.mockImplementation((from, to) => {
    real.linkSync(from, to);
    if (to !== target || done) return;
    done = true;
    act();
  });
}

/** Calls `act(step)` before each mutation of the store, counted from 1. */
function beforeEachStep(act) {
  const calls = { made: 0 };
  for (const name of MUTATIONS)
    mocked[name].mockImplementation((...args) => {
      calls.made += 1;
      act(calls.made, name, args);
      return real[name](...args);
    });
  return () => calls.made;
}

function normal() {
  for (const name of MUTATIONS) mocked[name].mockImplementation(real[name]);
}

function reset() {
  normal();
  if (rootDir != null) real.rmSync(rootDir, { recursive: true, force: true });
  rootDir = real.realpathSync(
    real.mkdtempSync(path.join(os.tmpdir(), 'pms-source-disk-')),
  );
  outDir = at('.pandamstyle');
  real.mkdirSync(at('src'));
  for (const name of [PAGE, OTHER]) real.writeFileSync(at(name), BEFORE);
}

beforeEach(reset);
afterEach(() => {
  normal();
  real.rmSync(rootDir, { recursive: true, force: true });
});

test('replaces a source, keeps its mode and leaves only the journal', async () => {
  real.chmodSync(at(PAGE), 0o640);
  expect(await journal().run(request([PAGE]))).toMatchObject({
    status: 'applied',
  });
  expect(read(PAGE)).toBe(AFTER);
  expect(real.statSync(at(PAGE)).mode & 0o777).toBe(0o640);
  expect(real.statSync(at(PAGE)).nlink).toBe(1);
  expect(store()).toEqual(['journal.json']);
  expect(real.statSync(sourceStoreDirectory(outDir)).mode & 0o777).toBe(0o700);
});

test('opens nothing when no transaction was recorded', () => {
  expect(openSourceDisk({ rootDir, outDir }, { create: false })).toBeNull();
  expect(real.existsSync(sourceStoreDirectory(outDir))).toBe(false);
});

// How an editor saves: into the file, through a new file, or by a removal and a
// new file.
const saves = {
  'in place': (file) => real.writeFileSync(file, USER),
  'through a rename': (file) => {
    real.writeFileSync(`${file}~`, USER);
    real.renameSync(`${file}~`, file);
  },
};

test.each(Object.keys(saves))(
  'a save %s before any step of the write is never lost',
  async (kind) => {
    let steps = Infinity;
    let applied = 0;
    for (let at_ = 1; at_ <= steps; at_ += 1) {
      const { status, steps: total } = await saveAt(at_, saves[kind]);
      steps = total;
      // The save came last, whatever the store did before it.
      expect([at_, read(PAGE)]).toEqual([at_, USER]);
      expect(store()).toEqual(['journal.json']);
      if (status === 'applied') applied += 1;
      else expect(status).toBe('conflict');
    }
    expect(steps).toBeGreaterThan(8);
    // The last steps follow the write, so both answers were seen.
    expect(applied).toBeGreaterThan(0);
    expect(applied).toBeLessThan(steps);
  },
);

test('text written through an open descriptor after the check comes back', async () => {
  const fd = real.openSync(at(PAGE), 'r+');
  try {
    onLinkTo(at(PAGE), () => {
      real.ftruncateSync(fd, 0);
      real.writeSync(fd, USER, 0);
    });
    expect(await journal().run(request([PAGE]))).toMatchObject({
      status: 'conflict',
      conflictPath: PAGE,
    });
  } finally {
    real.closeSync(fd);
  }
  expect(read(PAGE)).toBe(USER);
  expect(store()).toEqual(['journal.json']);
});

test('a save just before the rename keeps the new text off the path for good', async () => {
  const target = at(PAGE);
  mocked.renameSync.mockImplementation((from, to) => {
    if (from === target) real.writeFileSync(target, USER);
    return real.renameSync(from, to);
  });
  mocked.linkSync.mockClear();
  expect(await journal().run(request([PAGE]))).toMatchObject({
    status: 'conflict',
  });
  // The only link to the path gives the save its name back.
  expect(
    mocked.linkSync.mock.calls
      .filter(([, to]) => to === target)
      .map(([from]) => path.basename(from)),
  ).toEqual(['held']);
  expect(read(PAGE)).toBe(USER);
});

test('a save over the new file wins against older text in the removed one', async () => {
  const target = at(PAGE);
  const fd = real.openSync(target, 'r+');
  try {
    onLinkTo(target, () => {
      real.writeSync(fd, 'older', 0);
      saves['through a rename'](target);
    });
    expect(await journal().run(request([PAGE]))).toMatchObject({
      status: 'conflict',
    });
  } finally {
    real.closeSync(fd);
  }
  expect(read(PAGE)).toBe(USER);
  expect(store()).toEqual(['journal.json']);
});

test('the death of the process at any step leaves a known state, and nothing is written twice', async () => {
  const seen = new Set();
  for (let last = 1; await dieAt(last, [PAGE, OTHER]); last += 1) {
    const recovered = await journal().recover();
    for (const name of [PAGE, OTHER])
      expect([last, [BEFORE, AFTER].includes(read(name))]).toEqual([
        last,
        true,
      ]);
    const texts = [OTHER, PAGE].map(read);
    if (recovered == null) {
      expect(texts).toEqual([BEFORE, BEFORE]);
      seen.add('none');
      continue;
    }
    seen.add(recovered.status);
    expect(store()).toEqual(['journal.json']);
    if (recovered.status === 'interrupted') {
      const { completed, inFlight } = recovered;
      for (const name of completed) expect(read(name)).toBe(AFTER);
      expect(read(inFlight.path)).toBe(
        inFlight.observed === 'after' ? AFTER : BEFORE,
      );
      seen.add(`${completed.length} then ${inFlight.observed}`);
    }
    // A retry reports. It writes no source.
    mocked.linkSync.mockClear();
    expect(await journal().run(request([PAGE, OTHER]))).toEqual(recovered);
    expect(mocked.linkSync).not.toHaveBeenCalled();
    expect([OTHER, PAGE].map(read)).toEqual(texts);
  }
  expect([...seen].sort()).toEqual([
    '0 then after',
    '0 then before',
    '1 then after',
    '1 then before',
    'interrupted',
    'none',
  ]);
});

const refuseLinks = (refused) =>
  mocked.linkSync.mockImplementation((from, to) => {
    if (refused(from, to))
      throw Object.assign(new Error('no link'), { code: 'EPERM' });
    return real.linkSync(from, to);
  });

const saveBeforeRename = () =>
  mocked.renameSync.mockImplementation((from, to) => {
    if (from === at(PAGE)) real.writeFileSync(from, USER);
    return real.renameSync(from, to);
  });

test('a filesystem without hard links is refused before a source moves', async () => {
  refuseLinks(() => true);
  mocked.renameSync.mockClear();
  await expect(journal().run(request([PAGE]))).rejects.toMatchObject({
    reason: 'unsupported-source-edit',
  });
  expect(mocked.renameSync).not.toHaveBeenCalled();
  expect(read(PAGE)).toBe(BEFORE);
  expect(store()).toEqual([]);
});

test('a source gets its name back when the system refuses its link', async () => {
  const target = at(PAGE);
  // The new file cannot take the name, and neither can the old one.
  refuseLinks((from, to) => to === target);
  await expect(journal().run(request([PAGE]))).rejects.toMatchObject({
    reason: 'source-store-failed',
  });
  expect(read(PAGE)).toBe(BEFORE);
  expect(store()).toEqual(['journal.json']);

  // The same after a save just before the rename.
  reset();
  refuseLinks((from) => path.basename(from) === 'held');
  saveBeforeRename();
  expect(await journal().run(request([PAGE]))).toMatchObject({
    status: 'conflict',
  });
  expect(read(PAGE)).toBe(USER);

  // A newer save at that name still wins.
  reset();
  refuseLinks((from) => {
    if (path.basename(from) !== 'held') return false;
    real.writeFileSync(at(PAGE), 'newer');
    return true;
  });
  saveBeforeRename();
  expect(await journal().run(request([PAGE]))).toMatchObject({
    status: 'conflict',
  });
  expect(read(PAGE)).toBe('newer');

  // And when the next owner ends a write that a crash cut.
  reset();
  await journal().run(request([OTHER]));
  real.renameSync(at(PAGE), path.join(sourceStoreDirectory(outDir), 'held'));
  refuseLinks((from) => path.basename(from) === 'held');
  await requireDisk().restoreSource(PAGE, hash(BEFORE), hash(AFTER));
  expect(read(PAGE)).toBe(BEFORE);
  expect(store()).toEqual(['journal.json']);
});

test('a held file whose name was taken since is kept, unless it is the same text', async () => {
  const cut = async (text) => {
    reset();
    await journal().run(request([OTHER]));
    real.writeFileSync(at(PAGE), USER);
    real.renameSync(at(PAGE), path.join(sourceStoreDirectory(outDir), 'held'));
    real.writeFileSync(at(PAGE), text);
    await requireDisk().restoreSource(PAGE, hash(USER), hash(AFTER));
    expect(read(PAGE)).toBe(text);
    return store().filter((name) => name !== 'journal.json');
  };
  const [kept, ...others] = await cut(BEFORE);
  expect(others).toEqual([]);
  expect(kept).toMatch(/^kept-/);
  expect(
    real.readFileSync(path.join(sourceStoreDirectory(outDir), kept), 'utf8'),
  ).toBe(USER);
  // It does not stop the next write.
  const second = {
    ...request([PAGE]),
    sequence: 2,
    requestDigest: hash('second request'),
  };
  expect(await journal().run(second)).toMatchObject({ status: 'applied' });
  expect(store()).toEqual(['journal.json', kept]);
  expect(await cut(USER)).toEqual([]);
});

test('refuses a second name of the file, and a held file that no journal explains', async () => {
  real.linkSync(at(PAGE), at('src/copy.js'));
  await expect(journal().run(request([PAGE]))).rejects.toMatchObject({
    reason: 'unsupported-source-edit',
  });
  const held = path.join(sourceStoreDirectory(outDir), 'held');
  real.writeFileSync(held, USER);
  await expect(journal().run(request([OTHER]))).rejects.toMatchObject({
    reason: 'source-store-failed',
  });
  expect(read(PAGE)).toBe(BEFORE);
  expect(read(OTHER)).toBe(BEFORE);
  expect(real.readFileSync(held, 'utf8')).toBe(USER);
});

test('refuses a store directory and a source directory that are links', async () => {
  real.mkdirSync(at('elsewhere'));
  real.symlinkSync(at('elsewhere'), sourceStoreDirectory(outDir));
  const open = (create) => () =>
    openSourceDisk({ rootDir, outDir }, { create });
  for (const create of [true, false])
    expect(open(create)).toThrow('unqualified source write adapter');
  real.unlinkSync(sourceStoreDirectory(outDir));
  real.renameSync(at('src'), at('moved'));
  real.symlinkSync(at('moved'), at('src'));
  await expect(journal().run(request([PAGE]))).rejects.toMatchObject({
    reason: 'source-store-failed',
  });
  expect(read(PAGE)).toBe(BEFORE);
});
