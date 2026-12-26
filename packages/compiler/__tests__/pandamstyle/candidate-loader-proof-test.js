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
import { compilerRequestKey } from '../../src/project/candidate/compiler-identity.js';
import { digestCandidateData } from '../../src/project/candidate/identity.js';
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';
import { createCandidateWorkerJobs } from '../../src/project/candidate/worker-jobs.js';

jest.setTimeout(60_000);

const workerEntry = path.resolve(
  __dirname,
  '../../../../.pms-test-support/candidate-compiler-load-worker.mjs',
);
const hooksTest = hasLoaderHooks() ? test : test.skip;
const mismatch = (detail) => ({
  ok: false,
  reason: 'compiler-identity-mismatch',
  detail,
});

let root;
let jobs;
beforeEach(() => {
  // A module URL holds the real path, and the temporary directory can be a link.
  root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms-loader-proof-')),
  );
  jobs = createCandidateWorkerJobs();
});
afterEach(async () => {
  await jobs.close();
  fs.rmSync(root, { force: true, recursive: true });
});

const write = (name, text) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const url = (name) => pathToFileURL(path.join(root, name)).href;

async function run(workerData, entry = workerEntry) {
  const outcome = await jobs.start(entry, {
    entry: path.join(root, 'entry.mjs'),
    ...workerData,
  }).result;
  expect(outcome.ok).toBe(true);
  return outcome.value;
}

// The owner loads both nested files whatever the redirect says, so only the
// recorded answer to a request can show which one it selected.
function writeTree() {
  write(
    'entry.mjs',
    `import selected from 'package';
     import owner from './owner.cjs';
     export const qualify = () => ({ selected, owner });`,
  );
  write(
    'owner.cjs',
    "require('./nested/first.cjs'); require('./nested/second.cjs'); module.exports = require('./nested');",
  );
  write('nested/package.json', '{"main":"./first.cjs"}');
  write('nested/first.cjs', "module.exports = 'first';");
  write('nested/second.cjs', "module.exports = 'second';");
  write('node_modules/package/package.json', '{"exports":"./first.cjs"}');
  write('node_modules/package/first.cjs', "module.exports = 'first';");
  write('node_modules/package/second.cjs', "module.exports = 'second';");
}

// The typed digest reads record prototypes, and a worker message has those of
// another realm in Jest.
const local = (value) =>
  Object.prototype.toString.call(value) === '[object Object]'
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, local(item)]),
      )
    : value;

async function capture() {
  const captured = await run({ captureGraph: true });
  expect(captured).toMatchObject({ ok: true });
  return local(captured.graph);
}
const replay = (graph, changed = {}) =>
  run({
    graph: { ...graph, ...changed },
    expectedDigest: graph.graphDigest,
    probe: {},
  });

hooksTest(
  'loader proof: each nested request is recorded as its parent wrote it, and an unchanged tree has one identity',
  async () => {
    writeTree();
    const graph = await capture();
    expect(graph.record.node).toBe(process.version);
    expect(graph.record.requests).toMatchObject({
      [compilerRequestKey(url('entry.mjs'), 'import', 'package')]: url(
        'node_modules/package/first.cjs',
      ),
      [compilerRequestKey(url('owner.cjs'), 'require', './nested')]:
        url('nested/first.cjs'),
    });
    expect((await capture()).graphDigest).toBe(graph.graphDigest);
    expect(await run({ declared: graph.record })).toMatchObject({ ok: true });
    expect(await replay(graph)).toMatchObject({ ok: true });
  },
);

hooksTest.each([
  [
    'one changed byte',
    'nested/second.cjs',
    "module.exports = 'Second';",
    'file-changed',
  ],
  [
    'a redirected exports target',
    'node_modules/package/package.json',
    '{"exports":"./second.cjs"}',
    'request-retargeted',
  ],
  [
    'a nested package.json that redirects a request',
    'nested/package.json',
    '{"main":"./second.cjs"}',
    'request-retargeted',
  ],
])(
  'loader proof: %s changes the compiler identity, and a replay runs the recorded compiler',
  async (_name, file, text, detail) => {
    writeTree();
    const graph = await capture();
    write(file, text);
    expect(await run({ declared: graph.record })).toMatchObject(
      mismatch(detail),
    );
    expect((await capture()).graphDigest).not.toBe(graph.graphDigest);
    expect(await replay(graph)).toMatchObject({
      ok: true,
      probeResult: { selected: 'first', owner: 'first' },
    });
  },
);

hooksTest(
  'loader proof: a replay refuses other bytes, another route and a load that was not declared',
  async () => {
    writeTree();
    const graph = await capture();
    const second = url('nested/second.cjs');
    expect(
      await replay(graph, {
        sources: { ...graph.sources, [second]: "module.exports = 'Second';" },
      }),
    ).toMatchObject(mismatch('file-changed'));
    const key = compilerRequestKey(url('owner.cjs'), 'require', './nested');
    expect(
      await replay(graph, {
        routes: {
          ...graph.routes,
          [key]: { ...graph.routes[key], url: second },
        },
      }),
    ).toMatchObject({ ok: false, reason: 'compiler-identity-mismatch' });

    // The digest of each graph is right, so only the route table can refuse.
    for (const undeclared of [
      key,
      compilerRequestKey(url('entry.mjs'), 'import', 'package'),
    ]) {
      const routes = { ...graph.routes };
      delete routes[undeclared];
      expect(
        await run({
          graph: { ...graph, routes },
          expectedDigest: digestCandidateData({ record: graph.record, routes }),
        }),
      ).toMatchObject(mismatch('undeclared-load'));
    }
  },
);

hooksTest(
  'loader proof: a worker refuses a graph that another Node version recorded',
  async () => {
    writeTree();
    const graph = await capture();
    const record = { ...graph.record, node: 'v22.0.0' };
    // The digest of this graph is right, so only the version can refuse it.
    expect(
      await run({
        graph: { ...graph, record },
        expectedDigest: digestCandidateData({ record, routes: graph.routes }),
      }),
    ).toMatchObject({ ok: false, reason: 'compiler-identity-mismatch' });
  },
);

// Each case changes what the hooks receive or what Node does with their answer,
// then starts the built worker.
hooksTest.each([
  ['no loader hooks', 'module.registerHooks = undefined;', 'absent'],
  [
    'nested requests that arrive resolved',
    `wrap((hooks) => ({ ...hooks, resolve(request, context, next) {
       const { parentURL } = context;
       return hooks.resolve(parentURL && request.startsWith('./')
         ? new URL(request, parentURL).href : request, context, next);
     } }));`,
    'request-form',
  ],
  [
    'a nested request that never reaches the hook',
    `wrap((hooks) => ({ ...hooks, resolve: (request, context, next) =>
       request === './imported.mjs'
         ? { url: new URL(request, context.parentURL).href, shortCircuit: true }
         : hooks.resolve(request, context, next) }));`,
    'request-form',
  ],
  [
    'conditions that name no kind of request',
    `wrap((hooks) => ({ ...hooks, resolve: (request, context, next) =>
       hooks.resolve(request, { ...context, conditions: ['node'] }, next) }));`,
    'request-kind',
  ],
  [
    'a source that is not the one that runs',
    `wrap((hooks) => ({ ...hooks, load(url, context, next) {
       const result = hooks.load(url, context, next);
       return url.endsWith('nested.cjs')
         ? { ...result, source: 'module.exports = "disk";' } : result;
     } }));`,
    'source',
  ],
  [
    'a failed resolution that does not reach its requester',
    `wrap((hooks) => ({ ...hooks, resolve(request, context, next) {
       try { return hooks.resolve(request, context, next); }
       catch { return { url: new URL('./nested.cjs', context.parentURL).href, shortCircuit: true }; }
     } }));`,
    'source',
  ],
])(
  'loader proof: a runtime with %s is refused before the compiler loads',
  async (_name, change, detail) => {
    write('entry.mjs', "throw new Error('The compiler loaded');");
    write(
      'runtime.mjs',
      `import { createRequire, syncBuiltinESMExports } from 'node:module';
       const module = createRequire(import.meta.url)('node:module');
       const { registerHooks } = module;
       const wrap = (change) => {
         module.registerHooks = (hooks) => registerHooks(change(hooks));
       };
       ${change}
       syncBuiltinESMExports();
       await import(${JSON.stringify(pathToFileURL(workerEntry).href)});`,
    );
    const runtime = path.join(root, 'runtime.mjs');
    expect(await run({ captureGraph: true }, runtime)).toEqual({
      ok: false,
      reason: 'loader-hooks-unavailable',
      detail,
    });
  },
);
