/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-10.1: one `repair.apply`, from the first byte of its journal to the
 * outcome after the publication, cut before every change that it makes to the
 * disk. The state before each change is copied: every change is synchronous, so
 * this is what the death of the process leaves there. The next owner then
 * starts on each copy. A real kill of a real host is in
 * `packages/vite/test/owner-kill.test.mjs` and its Rsbuild twin.
 */

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { compiler, hashTree, request } = require('./agent-helpers');
const { openProject } = require('./session-helpers');
const {
  hasLoaderHooks,
} = require('../../src/project/candidate/loader-proof.js');

jest.setTimeout(180000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const PAGE = 'src/page.js';
const GRANTS = ['consult', 'simulate', 'mutate-sources'];
const text = (variant, extra = '') =>
  `import { recipes as r } from '../generated/design.pandamstyle';
export const button = r.button({ variant: '${variant}' });
${extra}`;
const SECOND = "export const second = r.button({ variant: 'primary' });\n";
const FIRST = text('primary');
const BROKEN = text('absent', SECOND);
const REPAIRED = text('primary', SECOND);

const CHANGES = [
  'chmodSync',
  'copyFileSync',
  'linkSync',
  'mkdirSync',
  'renameSync',
  'rmSync',
  'rmdirSync',
  'symlinkSync',
  'unlinkSync',
  'writeFileSync',
];

afterEach(() => jest.restoreAllMocks());

const copy = (from, to) => execFileSync('cp', ['-a', from, to]);

/** An owner as a development host makes one. It publishes a valid revision. */
async function openOwner(fixture) {
  const session = fixture.openPublicSession();
  await session.initialize();
  async function publish(revision) {
    const { ok } = await session.validate(revision);
    if (!ok)
      return { revision, ok, publication: 'not-published', generationId: null };
    const { generationId } = await session.compile(revision);
    return { revision, ok, publication: 'published', generationId };
  }
  const change = async (files) =>
    (
      await session.applyChanges({
        baseRevision: (await session.current()).revision,
        mode: 'watcher',
        changed: files,
        added: [],
        removed: [],
        renamed: [],
      })
    ).revision;
  const seen = { writes: 0 };
  const binding = await compiler.createAgentBinding({
    session,
    async applySources(write) {
      const { files } = await write();
      if (files.length === 0) return null;
      seen.writes += 1;
      return publish(await change(files));
    },
  });
  const capability = binding.mintCapability({ grants: GRANTS });
  return {
    session,
    binding,
    seen,
    change,
    publish,
    call: (operation, input) =>
      binding.dispatch(request(operation, input), { capability }),
    async close() {
      await binding.dispose();
      await session.close();
    },
  };
}

const answerOf = ({ outcome, failure, result }) => ({
  outcome,
  reason: failure?.reason ?? null,
  result,
});

const withoutReport = ({ 'build-report.json': _report, ...files }) => files;

qualifiedTest(
  'cut before any change on disk, an apply is known to the next owner, and is never done twice',
  async () => {
    const fixture = openProject('valid');
    const { project, outDir } = fixture;
    const page = fixture.src(PAGE);
    const copies = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-crash-'));
    try {
      fs.writeFileSync(page, FIRST);
      const first = await openOwner(fixture);
      const { revision: opened } = await first.session.current();
      await first.publish(opened);
      fs.writeFileSync(page, BROKEN);
      const rev = await first.change([PAGE]);
      await first.session.validate(rev);
      const proposed = await first.call('repair.propose', {
        rev,
        diagnostics: [0],
      });
      const [{ alternatives }] = proposed.result.page.records;
      const { alternativeId, changeHash } = alternatives.entries.find(
        ({ choice }) => choice.value === 'primary',
      );
      const simulated = await first.call('repair.simulate', {
        rev,
        selection: { diagnostic: 0, alternativeId },
        changeHash,
      });
      const { proposalId } = simulated.result;
      expect(typeof proposalId).toBe('string');
      const before = hashTree(outDir);

      const cuts = [];
      const copying = { now: false };
      for (const name of CHANGES) {
        const real = fs[name];
        jest.spyOn(fs, name).mockImplementation((...args) => {
          const target = String(args.at(name === 'renameSync' ? 1 : 0));
          if (!copying.now && target.startsWith(path.dirname(project))) {
            copying.now = true;
            const to = path.join(copies, String(cuts.length));
            copy(project, to);
            cuts.push({
              to,
              step: `${name} ${path.relative(project, target)}`,
            });
            copying.now = false;
          }
          return real(...args);
        });
      }
      const applied = await first.call('repair.apply', { rev, proposalId });
      jest.restoreAllMocks();
      expect(applied.outcome).toBe('success');
      expect(applied.result.publication.generationId).toBe(2);
      const after = hashTree(outDir);
      expect(after).not.toEqual(before);
      await first.close();

      const seen = {};
      for (const { to, step } of cuts) {
        fs.rmSync(project, { recursive: true, force: true });
        copy(to, project);
        const owner = await openOwner(fixture);
        // One whole generation, and the identities that belong to it.
        const { result: status } = await owner.call('session.status', {});
        const tree = hashTree(outDir);
        const published = status.generationId;
        expect([step, tree]).toEqual([step, published === 1 ? before : after]);
        expect([step, status.publishedRevision]).toEqual([
          step,
          published === 1 ? opened : applied.result.revision,
        ]);
        expect(status.validity).toBe('not-validated');
        expect(status.candidate).toBeNull();

        // The source is one of two texts, and the owner says which.
        const source = fs.readFileSync(page, 'utf8');
        expect([step, [BROKEN, REPAIRED].includes(source)]).toEqual([
          step,
          true,
        ]);
        const report = owner.binding.sourceRecovery;
        const stale = await owner.call('check', { rev });
        expect(stale.failure.reason).toBe('foreign-identity');

        // The request of before the crash, repeated on the new owner.
        const repeated = await owner.call('repair.apply', { rev, proposalId });
        if (repeated.outcome === 'invalid-input') {
          // No journal: the request had not begun, and its record is gone.
          expect([step, repeated.failure.reason, source, report]).toEqual([
            step,
            'foreign-identity',
            BROKEN,
            null,
          ]);
        } else {
          const state = source === REPAIRED ? 'applied' : 'not-applied';
          expect([step, repeated.result.state]).toEqual([step, state]);
          if (report != null)
            expect([step, report.state, report.files]).toEqual([
              step,
              state,
              repeated.result.files,
            ]);
          else
            expect([step, answerOf(repeated)]).toEqual([
              step,
              answerOf(applied),
            ]);
        }
        expect(owner.seen.writes).toBe(0);
        expect(fs.readFileSync(page, 'utf8')).toBe(source);
        expect(hashTree(outDir)).toEqual(tree);

        // The host goes on. Its revision is a new one, and the build report names
        // it, so it is one more generation. No other byte differs.
        const { revision } = await owner.session.current();
        const outcome = await owner.publish(revision);
        if (source === REPAIRED) {
          expect([step, outcome.generationId]).toEqual([step, published + 1]);
          expect([step, withoutReport(hashTree(outDir))]).toEqual([
            step,
            withoutReport(after),
          ]);
          expect((await owner.call('session.status', {})).result).toMatchObject(
            {
              generationId: published + 1,
              publishedRevision: revision,
              validity: 'valid',
            },
          );
        } else {
          expect([step, outcome.ok]).toEqual([step, false]);
          expect(hashTree(outDir)).toEqual(before);
        }
        const last = await owner.call('repair.apply', { rev, proposalId });
        expect([step, answerOf(last)]).toEqual([step, answerOf(repeated)]);
        await owner.close();
        const kind = `${repeated.failure?.reason ?? 'success'}, generation ${published}`;
        seen[kind] = (seen[kind] ?? 0) + 1;
      }
      // Every place of the cut was met: before the intent, during the write,
      // between the write and the commit, and after the commit.
      expect(Object.keys(seen).sort()).toEqual([
        'conflict, generation 1',
        'foreign-identity, generation 1',
        'publication-not-observed, generation 1',
        'publication-not-observed, generation 2',
      ]);
      expect(cuts.length).toBeGreaterThan(40);
    } finally {
      jest.restoreAllMocks();
      fs.rmSync(copies, { recursive: true, force: true });
    }
  },
);
