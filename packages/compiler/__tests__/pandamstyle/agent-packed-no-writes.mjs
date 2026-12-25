/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { capture, captureTimeout } from './agent-packed-capture.mjs';
import { assertEnvelope } from './agent-packed-output.mjs';

const roots = ['project', 'runtime', 'tmp'];
const directoryType = 0o040000;
const sourceFile = 'project/src/page.js';
const cells = [
  {
    operation: 'discover',
    status: 0,
    outcome: 'success',
    input: {
      include: [
        'versions',
        'hosts',
        'config-files',
        'roots',
        'artifacts',
        'owners',
      ],
    },
  },
  {
    operation: 'protocol.operations',
    status: 0,
    outcome: 'success',
    input: {},
  },
  {
    operation: 'session.attach',
    status: 27,
    outcome: 'owner-required',
    reason: 'owner-absent',
    input: { protocolVersions: [1] },
  },
];
const transientFile =
  "fs.writeFileSync(target, 'control', { flag: 'wx' }); fs.unlinkSync(target);";
const controls = [
  {
    path: 'project/src/control-file',
    metadata: 'project/src',
    source: transientFile,
  },
  {
    path: 'runtime/.observer-control-file',
    metadata: 'runtime',
    source: transientFile,
  },
  {
    path: sourceFile,
    metadata: sourceFile,
    source: 'fs.writeFileSync(target, fs.readFileSync(target));',
  },
  {
    path: 'tmp/control-dir',
    metadata: 'tmp',
    source: 'fs.mkdirSync(target); fs.rmdirSync(target);',
  },
];

function snapshot(base) {
  const tree = new Map();
  function visit(relative) {
    const file = path.join(base, relative);
    const stat = fs.lstatSync(file, { bigint: true });
    const type = Number(stat.mode & 0o170000n);
    tree.set(relative, {
      type,
      mode: Number(stat.mode & 0o7777n),
      size: stat.size,
      mtime: stat.mtimeNs,
      ctime: stat.ctimeNs,
      sha256: stat.isFile()
        ? createHash('sha256').update(fs.readFileSync(file)).digest('hex')
        : undefined,
    });
    if (type === directoryType)
      for (const name of fs.readdirSync(file).sort())
        visit(path.join(relative, name));
  }
  for (const root of roots) visit(root);
  return tree;
}

function snapshotChanges(before, after) {
  const changes = [];
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(file);
    const next = after.get(file);
    if (
      !previous ||
      !next ||
      Object.keys(previous).some((key) => previous[key] !== next[key])
    )
      changes.push({ path: file, before: previous, after: next });
  }
  return changes;
}

export async function observe(
  base,
  invoke,
  { witnessEveryDirectory = false } = {},
) {
  const before = snapshot(base);
  const watchers = [];
  const events = [];
  const witnesses = new Set();
  const pending = new Map();
  const drained = Promise.withResolvers();
  let observerError;
  let draining = false;
  let timeout;

  function report() {
    if (!draining) return;
    if (observerError) drained.reject(observerError);
    else if (pending.size === 0) drained.resolve();
  }

  function fail(error) {
    observerError ??= error;
    report();
  }

  try {
    // On Linux each existing directory delivers its own entry events. Keeping
    // the kernel's filename avoids a rescan losing an already removed entry.
    // A new subtree is already a violation at its parent directory.
    const directories = roots.flatMap((root) => {
      const top = path.join(base, root);
      const children = fs.readdirSync(top, {
        recursive: true,
        withFileTypes: true,
      });
      return [
        top,
        ...children
          .filter((entry) => entry.isDirectory())
          .map((entry) => path.join(entry.parentPath, entry.name)),
      ];
    });
    for (const absolute of directories) {
      const directory = path.relative(base, absolute);
      const watcher = fs.watch(absolute, (type, name) => {
        if (!name)
          return fail(new Error(`Unnamed filesystem event in ${directory}`));
        const file = path.join(directory, name);
        if (witnesses.has(file)) {
          if (type !== 'rename' || !pending.has(file)) return;
          if (witnessEveryDirectory && pending.get(file) === 'create') {
            // Consume the removal as well before reusing this fixture.
            try {
              fs.unlinkSync(path.join(base, file));
              pending.set(file, 'remove');
            } catch (error) {
              fail(error);
            }
          } else {
            pending.delete(file);
          }
          report();
        } else {
          events.push({ type, path: file });
        }
      });
      watchers.push(watcher);
      watcher.on('error', (error) =>
        fail(
          new Error(`Filesystem observer failed in ${directory}`, {
            cause: error,
          }),
        ),
      );
    }

    const result = await invoke();
    const changes = snapshotChanges(before, snapshot(base));
    if (observerError) throw observerError;

    // Generate the harness paths after the CLI has exited and take both
    // snapshots before writing any witness. Filter only those exact paths.
    const witnessDirectories = witnessEveryDirectory
      ? directories.map((directory) => path.relative(base, directory))
      : roots;
    for (const root of witnessDirectories) {
      const file = path.join(root, `.observer-${randomUUID()}`);
      fs.writeFileSync(path.join(base, file), '', { flag: 'wx' });
      witnesses.add(file);
      pending.set(file, 'create');
    }
    draining = true;
    timeout = setTimeout(() => {
      const missing = [...pending.keys()].map((file) => path.dirname(file));
      drained.reject(
        new Error(
          `Filesystem observer missed witnesses in: ${missing.join(', ')}`,
        ),
      );
    }, captureTimeout);
    report();
    await drained.promise;
    if (observerError) throw observerError;
    return { result, events, changes };
  } finally {
    clearTimeout(timeout);
    for (const watcher of watchers) watcher.close();
    if (witnessEveryDirectory)
      for (const [file, event] of pending)
        if (event === 'create')
          fs.rmSync(path.join(base, file), { force: true });
  }
}

export function assertNoWrites({ events, changes }, label) {
  assert.deepEqual({ events, changes }, { events: [], changes: [] }, label);
}

function assertControl(observations, control, label) {
  assert.throws(
    () => assertNoWrites(observations, label),
    (error) => {
      assert.equal(error.code, 'ERR_ASSERTION', label);
      const { events, changes } = error.actual;
      assert.deepEqual(
        new Set(events.map((event) => event.path)),
        new Set([control.path]),
        label,
      );
      assert.deepEqual(
        changes.map((change) => change.path),
        [control.metadata],
        label,
      );
      const [{ before, after }] = changes;
      assert.notEqual(after.mtime, before.mtime, label);
      assert.deepEqual(
        after,
        { ...before, mtime: after.mtime, ctime: after.ctime },
        label,
      );
      return true;
    },
    label,
  );
}

// T3.1c uses the same process, envelope and write assertions for each replay.
export async function assertReadOnlyDiscovery(executable, projectFixture) {
  for (const cell of cells) {
    const base = path.resolve(fs.mkdtempSync('agent-read-only-'));
    try {
      const trial = path.join(base, 'trial');
      const project = path.join(trial, 'project');
      const runtime = path.join(trial, 'runtime');
      const tmp = path.join(trial, 'tmp');
      const args = [
        cell.operation,
        '--owner',
        'none',
        '--project',
        project,
        '--input',
        JSON.stringify(cell.input),
      ];

      let completed = 0;
      const run = async (control) => {
        fs.mkdirSync(trial, { mode: 0o700 });
        fs.cpSync(projectFixture, project, { recursive: true });
        fs.mkdirSync(runtime, { mode: 0o700 });
        fs.mkdirSync(tmp, { mode: 0o700 });
        const overrides = { XDG_RUNTIME_DIR: runtime, TMPDIR: tmp };
        if (control) {
          // Seed mtime before observation so a write cannot tie on a coarse
          // clock. The preload starts inside the packed CLI process.
          const past = new Date('2000-01-01T00:00:00Z');
          fs.utimesSync(path.join(trial, control.metadata), past, past);
          const source = `
            import fs from 'node:fs';
            const target = ${JSON.stringify(path.join(trial, control.path))};
            ${control.source}
          `;
          overrides.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(source)}`;
        }
        const observations = await observe(trial, () =>
          capture(executable, args, { overrides }),
        );
        // Keep the retired inodes until the cell ends. The next invocation
        // sees a fresh tree at the same path and cannot receive old events.
        fs.renameSync(trial, path.join(base, `completed-${++completed}`));
        return observations;
      };

      const baseline = await run();
      const envelope = assertEnvelope(baseline.result, cell, cell.operation);
      assertNoWrites(baseline, cell.operation);
      for (const control of controls) {
        const label = `${cell.operation} with write at ${control.path}`;
        const observations = await run(control);
        assertEnvelope(observations.result, { ...cell, envelope }, label);
        assertControl(observations, control, label);
      }
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  }
}
