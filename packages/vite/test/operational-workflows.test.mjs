/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-11.1: audit, migration of one page with a gap, declared check and
 * measurement, on a real Vite development server. The same loop runs through
 * the workspace SDK, the CLI and the MCP server.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createLogger, createServer } from 'vite';
import inspection from '../../../.pms-test-support/compiler-inspection.cjs';
import { checkTool, declaredChecks } from '../../../tools/pms/dev-checks.mjs';
import {
  REPAIR_GRANTS,
  repairDefinition,
  storeEntries,
} from '../../../tools/pms/dev-repair.mjs';
import { pandamstyle } from '../src/index.js';

const linux = { skip: process.platform !== 'linux', timeout: 90000 };
const GRANTS = [...REPAIR_GRANTS, 'run-checks'];
const CLI = fileURLToPath(
  new URL('../../agent/bin/pandamstyle-agent.js', import.meta.url),
);
const MCP = fileURLToPath(
  new URL('../../agent/bin/pandamstyle-agent-mcp.js', import.meta.url),
);
const { version } = JSON.parse(
  readFileSync(new URL('../../compiler/package.json', import.meta.url), 'utf8'),
);
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

const index = 'src/index.js';
const page = 'src/filter.js';
const legacy = 'src/legacy.css';
const invalid = 'src/broken.js';
const INDEX = `import { filter } from './filter.js';
document.body.className = filter + ' legacy';
`;
const OLD = "export const filter = 'legacy-filter';\n";
const NEW = `import { create, props } from '../.pandamstyle/design.pandamstyle.js';
const styles = create({ box: { display: 'grid' } });
export const filter = props(styles.box).className;
`;
const BROKEN = `import { create } from '../.pandamstyle/design.pandamstyle.js';
export const styles = create({ box: { color: '#ff0000' } });
`;
const LEGACY = '.legacy { border-style: dashed }\n';
const GAP = {
  path: legacy,
  declaration: 'border-style: dashed',
  reason: 'The vocabulary has no dashed border',
};
const METRICS = [
  'compiler-cost',
  'tool-cost',
  'artifact-size',
  'diagnostics',
  'gaps',
];

async function open(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pms-vite-ops-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'app');
  const runtime = path.join(directory, 'runtime');
  const previous = process.env.XDG_RUNTIME_DIR;
  process.env.XDG_RUNTIME_DIR = runtime;
  t.after(() => {
    if (previous === undefined) delete process.env.XDG_RUNTIME_DIR;
    else process.env.XDG_RUNTIME_DIR = previous;
  });
  await fs.mkdir(runtime, { mode: 0o700 });
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.symlink(
    fileURLToPath(new URL('../../../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  for (const [file, text] of Object.entries({
    'package.json': '{"type":"module"}',
    'tool.cjs': checkTool,
    // A covered module cannot import a stylesheet, so the page links the old one.
    'index.html': `<link rel="stylesheet" href="/${legacy}"><script type="module" src="/${index}"></script>`,
    [index]: INDEX,
    [page]: OLD,
    [legacy]: LEGACY,
  }))
    await fs.writeFile(path.join(root, file), text);
  const server = await createServer({
    configFile: false,
    root,
    cacheDir: path.join(directory, 'cache'),
    customLogger: createLogger('silent'),
    server: { host: '127.0.0.1', port: 0, ws: false },
    plugins: [
      pandamstyle({
        projectId: 'vite-operations',
        definition: repairDefinition,
        roots: ['src'],
        agent: { grants: GRANTS, checks: declaredChecks },
      }),
    ],
  });
  t.after(() => server.close());
  await server.listen();
  const css = async () => {
    const { port } = server.httpServer.address();
    return (await fetch(`http://127.0.0.1:${port}/__pandamstyle.css`)).text();
  };
  await css();
  await server.transformRequest(`/${page}`);
  return {
    root,
    css,
    runtime,
    read: (file) => fs.readFile(path.join(root, file), 'utf8'),
  };
}

function sdk(t, { root, runtime }) {
  const workspace = inspection.createWorkspaceBinding({
    projectDir: root,
    runtimeDir: path.join(runtime, 'pandamstyle'),
  });
  t.after(() => workspace.dispose());
  const capability = workspace.mintCapability({ grants: GRANTS });
  return async (operation, input) => {
    if (workspace.subject() == null)
      await workspace.dispatch(
        {
          protocolVersion: 1,
          operation: 'session.attach',
          input: { protocolVersions: [1] },
        },
        { capability },
      );
    return workspace.dispatch(
      { protocolVersion: 1, operation, input },
      { capability },
    );
  };
}

/** One process for each operation, attached to the server. */
function cli(_t, { root }) {
  return async (operation, input) => {
    const child = spawn(
      process.execPath,
      [CLI, operation, '--project', root, '--input', '-'],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let line = '';
    let errors = '';
    child.stdout.setEncoding('utf8').on('data', (text) => (line += text));
    child.stderr.setEncoding('utf8').on('data', (text) => (errors += text));
    child.stdin.end(JSON.stringify(input));
    const status = await new Promise((resolve) => child.once('close', resolve));
    assert.equal(errors, '');
    const envelope = JSON.parse(line);
    assert.equal(status === 0, envelope.outcome === 'success');
    return envelope;
  };
}

function mcp(t, { root }) {
  const child = spawn(
    process.execPath,
    [
      MCP,
      '--project',
      root,
      ...GRANTS.filter((grant) => grant !== 'consult').flatMap((grant) => [
        '--grant',
        grant,
      ]),
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  );
  const closed = new Promise((resolve) => child.once('close', resolve));
  t.after(async () => {
    child.stdin.end();
    assert.equal(await closed, 0);
  });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const send = (message) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let id = 0;
  const ask = async (method, params) => {
    send({ id: ++id, method, params });
    const { value } = await lines.next();
    const answer = JSON.parse(value);
    assert.equal(answer.id, id);
    assert.equal(answer.error, undefined);
    return answer.result;
  };
  const ready = (async () => {
    await ask('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'operations', version: '1' },
    });
    send({ method: 'notifications/initialized' });
    const { tools } = await ask('tools/list', {});
    const names = tools.map(({ name }) => name);
    for (const name of [
      'audit.compute',
      'migration.plan',
      'migration.apply',
      'measurement.collect',
      'checks.run',
    ])
      assert(names.includes(name), name);
  })();
  return async (operation, input) => {
    await ready;
    const { content, isError } = await ask('tools/call', {
      name: operation,
      arguments: input,
    });
    const envelope = JSON.parse(content[0].text);
    assert.equal(isError, envelope.outcome !== 'success');
    return envelope;
  };
}

const valuesOf = ({ result }) =>
  Object.fromEntries(
    result.measurements.map(({ metric, name, value, reason }) => [
      `${metric}/${name}`,
      value ?? reason,
    ]),
  );

for (const [name, transport] of Object.entries({
  SDK: sdk,
  CLI: cli,
  MCP: mcp,
}))
  test(
    `audit, migration with a gap, declared check and measurement through the ${name}`,
    linux,
    async (t) => {
      const project = await open(t);
      const call = transport(t, project);
      const expectSuccess = async (operation, input) => {
        const envelope = await call(operation, input);
        assert.equal(envelope.outcome, 'success', JSON.stringify(envelope));
        return envelope;
      };
      const measure = async (rev) =>
        expectSuccess('measurement.collect', { rev, metrics: METRICS });

      // Audit: what the compiler covers before the migration.
      const { identities } = await expectSuccess('session.status', {});
      const rev = identities.revision;
      await expectSuccess('check', { rev });
      const audit = await expectSuccess('audit.compute', { rev });
      assert.equal(audit.result.audit.coverage.summary.pages, 2);
      const before = await measure(rev);
      const cssBefore = await project.read('.pandamstyle/styles.css');
      assert.equal(valuesOf(before)['gaps/declarations'], 'no-migration-plan');
      assert.equal(
        valuesOf(before)['artifact-size/css'],
        Buffer.byteLength(cssBefore),
      );
      assert.equal(before.result.application.reason, 'no-check-evidence');

      // Migration: one page, and one declaration that stays.
      const scope = [page, legacy];
      const planned = await expectSuccess('migration.plan', {
        rev,
        fromVersion: 'none',
        toVersion: version,
        scope,
        changes: [
          {
            path: page,
            expectedSha256: sha256(OLD),
            edits: [{ start: 0, end: OLD.length, text: NEW }],
          },
        ],
        gaps: [GAP],
      });
      assert.deepEqual(planned.result.gaps, { total: 1, entries: [GAP] });
      assert.equal(await project.read(page), OLD);
      const { planId, planDigest } = planned.result;
      const input = { planId, planDigest, scope };
      const applied = await expectSuccess('migration.apply', input);
      const { revision, publication } = applied.result;
      assert.equal(revision.revisionId, rev.revisionId + 1);
      assert.equal(publication.status, 'published');
      assert.equal(await project.read(page), NEW);
      assert.equal(await project.read(index), INDEX);
      assert.equal(await project.read(legacy), LEGACY);
      assert.match(await project.css(), /display:grid/);
      const again = await call('migration.apply', input);
      assert.deepEqual(again.result, applied.result);

      // The project's own check, then the same measurement.
      const checked = await expectSuccess('checks.run', {
        rev: revision,
        checkId: 'pass',
      });
      assert.equal(checked.result.verdict, 'pass');
      const after = await measure(revision);
      const values = valuesOf(after);
      const css = await project.read('.pandamstyle/styles.css');
      assert.equal(values['artifact-size/css'], Buffer.byteLength(css));
      assert.notEqual(css, cssBefore);
      assert.equal(values['diagnostics/errors'], 0);
      assert.equal(values['gaps/declarations'], 1);
      assert(values['tool-cost/declared-checks'] > 0);
      assert(values['compiler-cost/to-publication'] > 0);
      assert.deepEqual(after.result.application.checks, [
        {
          checkId: 'pass',
          kind: 'dom',
          verdict: 'pass',
          reason: null,
          generationId: publication.generationId,
        },
      ]);
      assert.deepEqual(await storeEntries(project.root), ['journal.json']);
    },
  );

test(
  'an invalid project can be audited, and a save during a plan stays',
  linux,
  async (t) => {
    const project = await open(t);
    const call = sdk(t, project);
    const current = async () =>
      (await call('session.status', {})).identities.revision;
    const first = await current();
    await fs.writeFile(path.join(project.root, invalid), BROKEN);
    let rev = first;
    const deadline = Date.now() + 8000;
    let checked;
    do {
      assert(Date.now() < deadline, 'timed out waiting for the revision');
      rev = await current();
      checked = await call('check', { rev });
    } while (
      rev.revisionId === first.revisionId ||
      checked.failure?.reason !== 'validation-errors'
    );
    const audit = await call('audit.compute', { rev });
    assert.equal(audit.outcome, 'success', JSON.stringify(audit));
    const refused = await call('migration.plan', {
      rev,
      fromVersion: 'none',
      toVersion: version,
      scope: [page],
      changes: [
        {
          path: page,
          expectedSha256: sha256(OLD),
          edits: [{ start: 0, end: OLD.length, text: NEW }],
        },
      ],
      gaps: [],
    });
    // The other file keeps its error, so the batch cannot be published.
    assert.equal(refused.failure.reason, 'candidate-invalid');
    assert.equal(refused.result.diagnostics.entries[0].file, invalid);
    assert.equal(await project.read(page), OLD);

    // The batch that corrects both is valid. A save comes before the write.
    const change = (file, before, text) => ({
      path: file,
      expectedSha256: sha256(before),
      edits: [{ start: 0, end: before.length, text }],
    });
    const planned = await call('migration.plan', {
      rev,
      fromVersion: 'none',
      toVersion: version,
      scope: [page, invalid],
      changes: [
        change(page, OLD, NEW),
        change(invalid, BROKEN, 'export const styles = null;\n'),
      ],
      gaps: [],
    });
    assert.equal(planned.outcome, 'success', JSON.stringify(planned));
    await fs.writeFile(path.join(project.root, page), `${OLD}// mine\n`);
    const { planId, planDigest } = planned.result;
    const stale = await call('migration.apply', {
      planId,
      planDigest,
      scope: [page, invalid],
    });
    assert.equal(stale.outcome, 'stale-revision', JSON.stringify(stale));
    assert.equal(stale.result.state, 'not-applied');
    assert.equal(await project.read(page), `${OLD}// mine\n`);
    assert.equal(await project.read(invalid), BROKEN);
  },
);
