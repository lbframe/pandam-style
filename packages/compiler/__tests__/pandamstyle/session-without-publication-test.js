/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #560: a session with `publication: 'none'` works beside the owner of the
 * output, or without one. It leaves each file and each time of the project as
 * it was, and gives what a session that publishes gives. #561: the generated
 * module stays in the output directory. The random edits are the ones of the
 * incremental matrix.
 */

'use strict';

jest.autoMockOff();

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  OUT,
  decode,
  differences,
  openSession,
} = require('./incremental-observe.cjs');
const {
  EDITS,
  copyOf,
  createModel,
  poolOf,
  randomOf,
  render,
} = require('./incremental-matrix');
const { loadCompiler, openProject } = require('./session-helpers');

const compiler = loadCompiler();
const EDIT_COUNT = 50;
const SYSTEMS = ['resources', 'packages', 'plain'];

jest.setTimeout(120000);

let work;
beforeAll(() => {
  work = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-no-publication-')),
  );
});
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

/** Each path with its bytes and its times. A read moves none of these. */
function treeOf(root) {
  const tree = {};
  const visit = (name) => {
    const file = path.join(root, name);
    const stat = fs.lstatSync(file, { bigint: true });
    tree[name] =
      `${stat.ino} ${stat.mode} ${stat.size} ${stat.mtimeNs} ${stat.ctimeNs}`;
    if (stat.isDirectory())
      for (const entry of fs.readdirSync(file)) visit(path.join(name, entry));
    else tree[name] += ` ${fs.readFileSync(file, 'latin1')}`;
  };
  visit('.');
  return tree;
}

/** Puts the files of `next` in the project, and gives what changed. */
function put(root, disk, next) {
  const changes = { changed: [], added: [], removed: [] };
  for (const [file, bytes] of Object.entries(next)) {
    if (disk[file] === bytes) continue;
    changes[disk[file] === undefined ? 'added' : 'changed'].push(file);
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), bytes, 'latin1');
  }
  for (const file of Object.keys(disk))
    if (next[file] === undefined) {
      changes.removed.push(file);
      fs.rmSync(path.join(root, file));
    }
  return changes;
}

const without = (value) =>
  JSON.parse(
    JSON.stringify(value, (key, item) =>
      key === 'revision' || key === 'sessionId' ? undefined : item,
    ),
  );

/** All that a session answers from memory about its revision. */
async function answers(session, revision, modules) {
  const checked = await session.validate(revision);
  const { diagnostics } = checked.agentResult;
  const shown = {
    ok: checked.ok,
    diagnostics: without(diagnostics),
    modules: {},
  };
  if (!checked.ok) return shown;
  shown.set = without(await session.readGeneratedArtifacts(revision));
  for (const module of modules)
    shown.modules[module] = await session.readArtifact(revision, module).then(
      (artifact) => without(artifact),
      (error) => error.diagnostics[0].context.reason,
    );
  return shown;
}

async function open(root, model, publication) {
  const session = openSession({
    rootDir: root,
    definition: model.definition,
    config: { ...model.config, publication, projectId: 'same' },
  });
  const { revision } = await session.initialize();
  return { session, revision };
}

async function submit(side, root, before, model) {
  const fields = Object.keys(model.config).filter(
    (field) =>
      JSON.stringify(model.config[field]) !==
      JSON.stringify(before.config[field]),
  );
  const applied = await side.session.applyChanges({
    baseRevision: side.revision,
    mode: 'full-discovery',
    changed: [],
    added: [],
    removed: [],
    renamed: [],
    definition: decode(model.definition, compiler.token, root),
    config: Object.fromEntries(
      fields.map((field) => [field, copyOf(model.config[field])]),
    ),
  });
  side.revision = applied.revision;
}

describe('a session without publication', () => {
  test.each(SYSTEMS)(
    `gives after ${EDIT_COUNT} random edits what the owner gives, and moves no file: %s`,
    async (system) => {
      const seed = 41 + SYSTEMS.indexOf(system);
      const random = randomOf(seed);
      const pool = poolOf(system);
      let model = createModel(system, random);
      // The same sources twice: with an owner, and with what one left behind.
      const roots = ['owned', 'left'].map((name) =>
        path.join(work, `${system}-${name}`),
      );
      const [owned, left] = roots;
      let disk = render(model);
      for (const root of roots) put(root, {}, disk);
      const debris = {
        [`${OUT}/styles.css`]: 'p { color: red }',
        [`${OUT}/design.js`]: 'export default 0;',
        [`.${OUT}.pms-state.pending.json`]: '{',
      };
      put(left, {}, debris);
      const owner = await open(owned, model, 'output');
      const beside = await open(owned, model, 'none');
      const before = treeOf(left);
      const alone = await open(left, model, 'none');
      expect(differences(treeOf(left), before)).toEqual([]);
      const verdicts = { accepted: 0, refused: 0 };
      let accepted = model;
      try {
        for (let edit = 0; edit <= EDIT_COUNT; edit++) {
          if (edit > 0) {
            // A refused project hides the next edits.
            const next = copyOf(
              edit > 1 && accepted !== model && random.chance(0.7)
                ? accepted
                : model,
            );
            while (
              EDITS[random.pick(Object.keys(EDITS))](next, random, { pool }) ===
              false
            );
            const files = render(next);
            for (const root of roots) {
              for (const entry of next.config.roots)
                if (!/\.\w+$/.test(entry))
                  fs.mkdirSync(path.join(root, entry), { recursive: true });
              put(root, disk, files);
            }
            disk = files;
            await submit(owner, owned, model, next);
            const trees = roots.map(treeOf);
            await submit(beside, owned, model, next);
            await submit(alone, left, model, next);
            expect(differences(roots.map(treeOf), trees)).toEqual([]);
            model = next;
          }
          const modules = Object.keys(model.modules);
          const expected = await answers(
            owner.session,
            owner.revision,
            modules,
          );
          if (expected.ok) await owner.session.compile(owner.revision);
          const trees = roots.map(treeOf);
          for (const side of [beside, alone]) {
            const shown = await answers(side.session, side.revision, modules);
            expect(differences(shown, expected)).toEqual([]);
          }
          // What the owner has on the disk is what the others have in memory.
          if (expected.ok)
            for (const { file, content } of expected.set.files)
              expect(fs.readFileSync(path.join(owned, OUT, file), 'utf8')).toBe(
                content,
              );
          expect(differences(roots.map(treeOf), trees)).toEqual([]);
          verdicts[expected.ok ? 'accepted' : 'refused'] += 1;
          if (expected.ok) accepted = model;
        }
        const trees = roots.map(treeOf);
        await Promise.all(
          [beside, alone].map(({ session }) => session.close()),
        );
        expect(differences(roots.map(treeOf), trees)).toEqual([]);
      } finally {
        for (const { session } of [owner, beside, alone]) await session.close();
      }
      expect(verdicts.accepted).toBeGreaterThan(10);
      expect(verdicts.refused).toBeGreaterThan(2);
    },
  );

  test('leaves nothing when its process is killed', async () => {
    const random = randomOf(7);
    const model = createModel('resources', random);
    const root = path.join(work, 'killed');
    put(root, {}, render(model));
    const request = path.join(work, 'killed.json');
    fs.writeFileSync(
      request,
      JSON.stringify({
        rootDir: root,
        definition: model.definition,
        config: { ...model.config, publication: 'none' },
      }),
    );
    // It works until it is killed: a revision, a verdict and a read, again.
    const script = `
      const { openSession } = require(${JSON.stringify(require.resolve('./incremental-observe.cjs'))});
      const session = openSession(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')));
      (async () => {
        let { revision } = await session.initialize();
        for (let i = 0; ; i++) {
          if ((await session.validate(revision)).ok) await session.readGeneratedArtifacts(revision);
          process.send(i);
          ({ revision } = await session.applyChanges({ baseRevision: revision, mode: 'full-discovery',
            changed: [], added: [], removed: [], renamed: [], forceFullDiscovery: true }));
        }
      })();`;
    let owner = null;
    try {
      for (const owned of [false, true]) {
        if (owned) {
          owner = await open(root, model, 'output');
          await owner.session.validate(owner.revision);
          await owner.session.compile(owner.revision);
        }
        const before = treeOf(root);
        for (const [rounds, wait] of [
          [1, 0],
          [2, 3],
          [2, 9],
        ]) {
          const child = spawn(process.execPath, ['-e', script, request], {
            stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
          });
          const ended = new Promise((resolve) =>
            child.once('exit', (_code, signal) => resolve(signal)),
          );
          await new Promise((resolve) => {
            child.on('message', (round) => round >= rounds && resolve());
            child.once('exit', resolve);
          });
          await new Promise((resolve) => setTimeout(resolve, wait));
          child.kill('SIGKILL');
          expect(await ended).toBe('SIGKILL');
          expect(differences(treeOf(root), before)).toEqual([]);
        }
      }
      // The owner is still the owner.
      expect((await owner.session.compile(owner.revision)).generationId).toBe(
        1,
      );
    } finally {
      await owner?.session.close();
    }
  });

  test('holds no lease', async () => {
    const fixture = openProject('valid');
    const first = fixture.openPublicSession({ publication: 'none' });
    const owner = fixture.openPublicSession();
    const last = fixture.openPublicSession({ publication: 'none' });
    try {
      await first.initialize();
      const { revision } = await owner.initialize();
      await last.initialize();
      expect(compiler.projectServiceResourceStats().activePublisherLeases).toBe(
        1,
      );
      await first.close();
      await last.close();
      await owner.validate(revision);
      expect((await owner.compile(revision)).generationId).toBe(1);
    } finally {
      for (const session of [first, owner, last]) await session.close();
      fs.rmSync(fixture.project, { recursive: true, force: true });
    }
  });

  test('refuses each call that publishes', async () => {
    const fixture = openProject('valid');
    const session = fixture.openPublicSession({ publication: 'none' });
    try {
      const { revision } = await session.initialize();
      expect((await session.validate(revision)).ok).toBe(true);
      const before = treeOf(fixture.project);
      for (const [operation, call] of [
        ['compile()', () => session.compile(revision)],
        ['preparePublication()', () => session.preparePublication(revision)],
        ['commitPrepared()', () => session.commitPrepared(null)],
        ['requestFullAudit()', () => session.requestFullAudit(revision)],
      ]) {
        const error = await call().then(
          () => null,
          (thrown) => thrown,
        );
        expect(error).toBeInstanceOf(compiler.PmsError);
        expect(error.diagnostics).toMatchObject([
          {
            code: 'PMS_INVALID_REVISION',
            severity: 'error',
            rule: 'session.revision-identity',
            message: `${operation} is refused: this session has publication 'none'.`,
            context: { reason: 'publication-disabled' },
          },
        ]);
      }
      expect(differences(treeOf(fixture.project), before)).toEqual([]);
      expect((await session.current()).generation).toBe(null);
      // The agent layer publishes and registers an owner.
      await expect(compiler.createAgentBinding({ session })).rejects.toThrow(
        /requires a ProjectSession/,
      );
    } finally {
      await session.close();
      fs.rmSync(fixture.project, { recursive: true, force: true });
    }
  });
});
