/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';
import { COMPILER_GRAPH_NODE } from '../../src/project/candidate/compiler-graph.js';
import { prepareCandidateChanges } from '../../src/project/candidate/base.js';
import { logicalCandidateDiagnostics } from '../../src/project/candidate/diagnostics.js';
import { decodeCandidateData } from '../../src/project/candidate/identity.js';
import { compiler, emptyMutation, openAgentProject } from './agent-helpers.js';

jest.setTimeout(90_000);

const support = path.resolve(__dirname, '../../../../.pms-test-support');
const entry = path.join(support, 'candidate-target-data-entry.mjs');
const worker = path.join(support, 'candidate-compiler-load-worker.mjs');
const file = 'src/business-data.ts';
const qualifiedTest =
  process.version === COMPILER_GRAPH_NODE ? test : test.skip;

async function openTargetProject() {
  const previous = process.env.BROWSERSLIST;
  process.env.BROWSERSLIST = 'ie 11';
  try {
    return await openAgentProject('valid', {
      sessionOptions: {
        targets: {
          define: { desktop: { query: 'chrome 140' } },
          profiles: ['project:desktop'],
        },
      },
    });
  } finally {
    if (previous === undefined) delete process.env.BROWSERSLIST;
    else process.env.BROWSERSLIST = previous;
  }
}

function canonicalModule(probe) {
  const { base, source } = probe;
  const { rootDir, engineOptions } = decodeCandidateData(base.config);
  const { record } = decodeCandidateData(base.targetResolution);
  const definition = decodeCandidateData(base.definition);
  const designSystem = compiler.buildDesignSystem(definition, engineOptions, {
    targets: record,
  });
  const passes = [];
  try {
    const output = compiler.compileFile(
      source,
      path.resolve(rootDir, file),
      designSystem,
      engineOptions,
      rootDir,
      base.babelTargets,
      (pass, targets) => passes.push({ pass, targets }),
    );
    return { ok: true, output, passes };
  } catch (error) {
    if (!Array.isArray(error.diagnostics)) throw error;
    return { ok: false, diagnostics: error.diagnostics, passes };
  }
}

qualifiedTest(
  'a sealed graph verifies projected target packages and compiles captured modules',
  async () => {
    const project = await openTargetProject();
    const jobs = createCandidateWorkerJobs();
    async function run(data) {
      const outcome = await jobs.start(worker, { entry, ...data }).result;
      expect(outcome.ok).toBe(true);
      return outcome.value;
    }
    try {
      const captured = compiler.captureTargetDataPackages();
      expect(compiler.dataPackages(captured)).toEqual(compiler.dataPackages());
      const revision = await project.revision();
      const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
      expect((await project.session.validate(revision)).ok).toBe(true);
      const base = await hooks.candidateBase(revision);
      const resolution = decodeCandidateData(base.targetResolution);
      expect(
        compiler.verifyTargetProjection(
          resolution,
          decodeCandidateData(base.config).targets,
          captured,
          base.targetsDigest,
        ),
      ).toEqual(resolution);
      expect(resolution.record.profiles).toEqual([
        expect.objectContaining({ query: 'chrome 140' }),
      ]);
      const source = fs.readFileSync(project.fixture.src(file), 'utf8');
      const probe = { base, captured, file, source };
      const declaration = await run({ captureGraph: true, probe });
      expect(declaration.ok).toBe(true);
      const { graph } = declaration;
      const replay = (value) =>
        run({ graph, expectedDigest: graph.graphDigest, probe: value });
      const success = await replay(probe);
      expect(success).toMatchObject({
        ok: true,
        // The worker result is a structured clone, whose Maps belong to another
        // realm than those of this file: Jest compares only like with like.
        probeResult: structuredClone(canonicalModule(probe)),
      });
      expect(success.probeResult.ok).toBe(true);
      expect(success.probeResult.passes).toEqual(
        [1, 2].map((pass) => ({ pass, targets: { ie: '11.0.0' } })),
      );
      const projectProbe = { mode: 'project', base, captured, changes: [] };
      const validation = await replay(projectProbe);
      expect(validation).toMatchObject({
        ok: true,
        probeResult: { ok: true, diagnostics: [] },
        projectEvidence: {
          evidence: { facts: { [file]: { sha256: base.sources[file] } } },
        },
      });
      expect(declaration).not.toHaveProperty('probeResult');

      const omitted = { ...captured.browserslist };
      delete omitted['parse.js'];
      const changed = Buffer.from('altered').toString('base64');
      const wrongIdentity = {
        ...captured.browserslist,
        'package.json': Buffer.from(
          JSON.stringify({ name: 'browserslist', version: '0.0.0' }),
        ).toString('base64'),
      };
      for (const files of [
        omitted,
        { ...captured.browserslist, 'parse.js': changed },
        wrongIdentity,
      ]) {
        expect(
          await replay({
            ...probe,
            captured: { ...captured, browserslist: files },
          }),
        ).toMatchObject({
          ok: false,
          reason: 'target-data-mismatch',
        });
      }
      expect(
        await replay({ ...projectProbe, captured: undefined }),
      ).toMatchObject({
        ok: false,
        reason: 'target-data-mismatch',
      });
      expect(
        await replay({ ...probe, file: 'src/uncaptured.ts' }),
      ).toMatchObject({
        ok: false,
        reason: 'undeclared',
      });

      const uncaptured = 'src/uncaptured.ts';
      fs.writeFileSync(
        project.fixture.src(uncaptured),
        'export const uncaptured = true;',
      );
      try {
        expect(await replay(projectProbe)).toMatchObject({
          ok: false,
          reason: 'undeclared',
          paths: [uncaptured],
        });
      } finally {
        fs.unlinkSync(project.fixture.src(uncaptured));
      }

      const page = 'src/page.js';
      const pagePath = project.fixture.src(page);
      const original = fs.readFileSync(pagePath, 'utf8');
      const start = original.indexOf('spacing.sm');
      expect(start).toBeGreaterThan(0);
      const invalid = original.replace('spacing.sm', 'spacing.unknown');
      const { changes } = prepareCandidateChanges(base, [
        {
          kind: 'edit',
          path: page,
          expectedSha256: base.sources[page],
          edits: [
            {
              start,
              end: start + 'spacing.sm'.length,
              text: 'spacing.unknown',
            },
          ],
        },
      ]);
      const candidate = await replay({ ...projectProbe, changes });
      expect(await project.revision()).toEqual(revision);
      expect(fs.readFileSync(pagePath, 'utf8')).toBe(original);
      const next = await project.session.applyChanges({
        ...emptyMutation(revision),
        mode: 'verified-explicit',
        changed: [page],
        sourceOverlays: [{ file: page, source: invalid }],
      });
      const canonicalProject = await project.session.validate(next.revision);
      expect(canonicalProject.ok).toBe(false);
      expect(canonicalProject.diagnostics.map(({ code }) => code)).toContain(
        'PMS_UNKNOWN_TOKEN',
      );
      expect(candidate.ok).toBe(true);
      expect(candidate.probeResult).toEqual({
        ok: false,
        diagnostics: logicalCandidateDiagnostics(
          canonicalProject.agentResult.diagnostics,
          project.fixture.project,
          fs.realpathSync.native(project.fixture.project),
        ),
      });
      expect(JSON.stringify(candidate.probeResult)).not.toContain(
        project.fixture.project,
      );
      expect(await replay({ ...probe, source: `${source}\n` })).toMatchObject({
        ok: false,
        reason: 'base-diverged',
      });
    } finally {
      await jobs.close();
      await project.close();
    }
  },
);

qualifiedTest(
  'a running sealed project job exits on cancel and owner close',
  async () => {
    const project = await openAgentProject();
    let latest;
    class ObservedWorker extends Worker {
      constructor(...args) {
        super(...args);
        latest = { worker: this, online: once(this, 'online'), exited: false };
        const observed = latest;
        this.once('exit', () => {
          observed.exited = true;
        });
      }
    }
    try {
      const revision = await project.revision();
      const hooks = project.session[compiler.AGENT_SESSION_HOOKS];
      expect((await project.session.validate(revision)).ok).toBe(true);
      const base = await hooks.candidateBase(revision);
      const captured = compiler.captureTargetDataPackages();
      const source = fs.readFileSync(project.fixture.src(file), 'utf8');
      const jobs = await hooks.ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs({ WorkerClass: ObservedWorker }),
      );
      const declaration = await jobs.start(worker, {
        entry,
        captureGraph: true,
        probe: { base, captured, file, source },
      }).result;
      expect(declaration).toMatchObject({ ok: true, value: { ok: true } });
      const { graph } = declaration.value;
      const request = {
        entry,
        graph,
        expectedDigest: graph.graphDigest,
        probe: { mode: 'project', base, captured, changes: [] },
      };

      const cancelled = jobs.start(worker, request);
      const cancelledWorker = latest;
      await cancelledWorker.online;
      cancelled.cancel();
      expect(await cancelled.result).toEqual({
        ok: false,
        reason: 'cancelled',
      });
      expect(cancelledWorker.exited).toBe(true);
      expect(cancelledWorker.worker.threadId).toBe(-1);
      expect(await project.revision()).toEqual(revision);

      const pending = jobs.start(worker, request);
      const closingWorker = latest;
      expect(closingWorker).not.toBe(cancelledWorker);
      await closingWorker.online;
      await project.close();
      expect(await pending.result).toEqual({
        ok: false,
        reason: 'session-closed',
      });
      expect(closingWorker.exited).toBe(true);
      expect(closingWorker.worker.threadId).toBe(-1);
      expect(await jobs.start(worker, request).result).toEqual({
        ok: false,
        reason: 'session-closed',
      });
      expect(latest).toBe(closingWorker);
    } finally {
      await project.close();
    }
  },
);
