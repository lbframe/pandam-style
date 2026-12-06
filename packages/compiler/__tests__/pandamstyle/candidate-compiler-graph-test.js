/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMPILER_GRAPH_NODE } from '../../src/project/candidate/compiler-graph.js';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';
import { compiler as inspection, openAgentProject } from './agent-helpers.js';

jest.setTimeout(90_000);

const compiler = path.resolve(__dirname, '../..');
const compilerEntry = path.join(compiler, 'lib/index.mjs');
const workerEntry = path.resolve(
  __dirname,
  '../../../../.pms-test-support/candidate-compiler-load-worker.mjs',
);
const qualifiedTest =
  process.version === COMPILER_GRAPH_NODE ? test : test.skip;
const otherRuntimeTest =
  process.version !== COMPILER_GRAPH_NODE ? test : test.skip;

async function run(jobs, workerData) {
  const result = await jobs.start(workerEntry, workerData).result;
  expect(result.ok).toBe(true);
  return result.value;
}

qualifiedTest(
  'the packed compiler entry replays its complete observed graph without a filesystem bracket',
  async () => {
    const jobs = createCandidateWorkerJobs();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-packed-graph-'));
    try {
      const installed = path.join(root, 'compiler');
      fs.mkdirSync(installed);
      fs.cpSync(path.join(compiler, 'lib'), path.join(installed, 'lib'), {
        recursive: true,
      });
      fs.copyFileSync(
        path.join(compiler, 'package.json'),
        path.join(installed, 'package.json'),
      );
      fs.symlinkSync(
        path.resolve(compiler, '../../node_modules'),
        path.join(root, 'node_modules'),
        'junction',
      );
      const entry = path.join(installed, 'lib/index.mjs');
      const declared = await run(jobs, {
        entry,
        captureGraph: true,
      });
      expect(declared.ok).toBe(true);
      const { graph } = declared;
      expect(graph.record.files[pathToFileURL(entry).href].format).toBe(
        'module',
      );
      expect(Object.keys(graph.record.files).length).toBeGreaterThan(200);
      fs.renameSync(installed, path.join(root, 'offline'));
      fs.unlinkSync(path.join(root, 'node_modules'));
      expect(fs.existsSync(entry)).toBe(false);
      expect(
        await run(jobs, {
          entry,
          graph,
          expectedDigest: graph.graphDigest,
        }),
      ).toEqual({
        ok: true,
        graphDigest: graph.graphDigest,
        loadedFiles: Object.keys(graph.record.files).length,
      });
    } finally {
      await jobs.close();
      fs.rmSync(root, { force: true, recursive: true });
    }
  },
);

qualifiedTest(
  'the owner closes an in-flight replay and refuses later jobs',
  async () => {
    const project = await openAgentProject();
    try {
      const hooks = project.session[inspection.AGENT_SESSION_HOOKS];
      const jobs = await hooks.ownCandidateWorkerJobs(() =>
        createCandidateWorkerJobs(),
      );
      const declared = await run(jobs, {
        entry: compilerEntry,
        captureGraph: true,
      });
      expect(declared.ok).toBe(true);
      const { graph } = declared;
      const request = {
        entry: compilerEntry,
        graph,
        expectedDigest: graph.graphDigest,
      };
      const pending = jobs.start(workerEntry, request);
      await project.close();
      expect(await pending.result).toEqual({
        ok: false,
        reason: 'session-closed',
      });
      expect(await jobs.start(workerEntry, request).result).toEqual({
        ok: false,
        reason: 'session-closed',
      });
    } finally {
      await project.close();
    }
  },
);

otherRuntimeTest(
  'an unqualified Node runtime refuses to capture a compiler graph',
  async () => {
    const jobs = createCandidateWorkerJobs();
    try {
      expect(
        await run(jobs, { entry: compilerEntry, captureGraph: true }),
      ).toMatchObject({
        ok: false,
        reason: 'compiler-graph-runtime-unqualified',
      });
    } finally {
      await jobs.close();
    }
  },
);

qualifiedTest(
  'a cold replay exercises Babel twice and refuses unbound source at load time',
  async () => {
    const jobs = createCandidateWorkerJobs();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-compiler-graph-'));
    try {
      const packageFile = path.join(compiler, 'package.json');
      const entry = path.join(root, 'declare.mjs');
      const outside = path.join(root, 'outside.mjs');
      const file = pathToFileURL(entry).href;
      fs.writeFileSync(
        entry,
        `
      import { createRequire } from 'node:module';
      const require = createRequire(${JSON.stringify(packageFile)});
      require(${JSON.stringify(compilerEntry)});
      const babel = require('@babel/core');
      const ts = require('@babel/preset-typescript');
      const jsx = require('@babel/preset-react');
      const code = 'const n: number = 1; export const view = <span>{n}</span>;';
      const options = {
        filename: 'probe.tsx', babelrc: false, configFile: false,
        browserslistConfigFile: false, targets: {}, ast: true,
      };
      const parsed = babel.transformSync(code, {
        ...options,
        parserOpts: { plugins: ['jsx', 'typescript'] },
      });
      const lowered = babel.transformFromAstSync(parsed.ast, code, {
        ...options, presets: [[ts, { allExtensions: true, isTSX: true }], jsx],
      });
      if (!lowered.code.includes('createElement') || lowered.code.includes(': number'))
        throw new Error('Babel declaration exercise did not lower the source');
    `,
      );
      fs.writeFileSync(outside, 'throw new Error("Unadmitted code ran");');
      const declared = await run(jobs, { entry, captureGraph: true });
      expect(declared.ok).toBe(true);
      const { graph } = declared;
      const replay = (payload = graph, filename = entry) =>
        run(jobs, {
          entry: filename,
          graph: payload,
          expectedDigest: graph.graphDigest,
        });
      expect(
        Object.keys(graph.record.files).some((url) =>
          url.includes('@babel/preset-typescript/'),
        ),
      ).toBe(true);

      fs.writeFileSync(entry, 'throw new Error("A floating read ran");');
      expect(await replay()).toMatchObject({
        ok: true,
        graphDigest: graph.graphDigest,
      });
      expect(await replay(graph, outside)).toMatchObject({
        ok: false,
        reason: 'compiler-identity-mismatch',
        detail: 'undeclared-load',
      });
      expect(
        await replay({
          ...graph,
          sources: { ...graph.sources, [file]: 'export {};' },
        }),
      ).toMatchObject({
        ok: false,
        reason: 'compiler-identity-mismatch',
        detail: 'file-changed',
      });
      const original = Buffer.from(graph.sources[file]);
      const shared = new Uint8Array(new SharedArrayBuffer(original.length));
      shared.set(original);
      expect(
        await replay({
          ...graph,
          sources: { ...graph.sources, [file]: shared },
        }),
      ).toMatchObject({
        ok: false,
        reason: 'compiler-identity-mismatch',
        detail: 'file-changed',
      });
      const sources = { ...graph.sources };
      delete sources[file];
      expect(await replay({ ...graph, sources })).toMatchObject({
        ok: false,
        reason: 'compiler-identity-mismatch',
        detail: 'undeclared-load',
      });
    } finally {
      await jobs.close();
      fs.rmSync(root, { force: true, recursive: true });
    }
  },
);
