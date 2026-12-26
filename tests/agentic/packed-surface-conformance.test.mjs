/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import packedSurface from '../../tools/pms/packed-surface.js';
import { checkPackedSurfaceReport } from '../../tools/pms/packed-surface-conformance.mjs';
import {
  archiveSha256,
  clientSha256,
  expected as identity,
  files,
  fixture,
  inventoryPath,
  surfaceIds,
  vite,
} from './packed-surface-fixture.mjs';

const expected = { ...identity, files };

test('reports two observed passes and keeps final artifact evidence unavailable', () => {
  const report = fixture();
  const result = checkPackedSurfaceReport(report, expected);
  assert.deepEqual(
    result,
    checkPackedSurfaceReport(structuredClone(report), expected),
  );
  assert.deepEqual(
    result.rows.slice(0, 2),
    surfaceIds.map((id) => ({
      id,
      status: 'passed',
      evidence: { observation: 'viteClient', archiveSha256, clientSha256 },
    })),
  );
  assert.equal(result.rows.length, 3);
  assert.equal(result.rows[2].id, 'AG-13-final-tarballs');
  assert.equal(result.rows[2].status, 'external-evidence-unavailable');
  assert.equal(Object.hasOwn(result.rows[2], 'evidence'), false);
});

for (const [description, mutate, message] of [
  [
    'unknown report version',
    (r) => {
      r.documentKind += '-unknown';
    },
    /unknown packed surface report schema/,
  ],
  [
    'failed producer',
    (r) => {
      r.status = 'failed';
    },
    /producer did not pass/,
  ],
  [
    'old commit',
    (r) => {
      r.testedCommit = '1'.repeat(40);
    },
    /stale tested commit/,
  ],
  [
    'old tree',
    (r) => {
      r.testedTree = '1'.repeat(40);
    },
    /stale tested tree/,
  ],
  [
    'dirty producer',
    (r) => {
      r.workspaceDirty = true;
    },
    /requires a clean checkout/,
  ],
  [
    'old inventory',
    (r) => {
      r.inventory.sha256 = '1'.repeat(64);
    },
    /stale or missing inventory identity/,
  ],
  [
    'missing pack digest',
    (r) => {
      delete r.packages['@pandamstyle/core'].archiveSha256;
    },
    /missing archive digest/,
  ],
  [
    'missing install command',
    (r) => {
      r.commandLog.splice(4, 1);
    },
    /missing or failed build, pack, install or Vite command/,
  ],
  [
    'missing observation',
    (r) => {
      delete r.observations;
    },
    /missing packed Vite observation/,
  ],
  [
    'missing client digest',
    (r) => {
      delete r.observations.viteClient.clientSha256;
    },
    /missing packed Vite observation/,
  ],
  [
    'an archive digest edited in both places',
    (r) => {
      r.packages[vite].archiveSha256 = '1'.repeat(64);
      r.observations.viteClient.archiveSha256 = '1'.repeat(64);
    },
    /reported digest differs from the archive: @pandamstyle\/vite/,
  ],
  [
    'an edited client digest',
    (r) => {
      r.observations.viteClient.clientSha256 = '1'.repeat(64);
    },
    /reported clientSha256 differs from the packed Vite client/,
  ],
  ...Object.keys(files.packages).map((name) => [
    `a producer that did not compare the installed files of ${name}`,
    (r) => {
      delete r.packages[name].installedInventoryDigest;
    },
    /no evidence that the installed files are those of the archive/,
  ]),
  [
    'an overlay under another name',
    (r) => {
      r.observations.viteClient.drawn = ['document.createElement'];
    },
    /Packed Vite surface checks failed/,
  ],
  [
    'different archive',
    (r) => {
      r.observations.viteClient.archiveSha256 = '1'.repeat(64);
    },
    /different archive/,
  ],
  [
    'repository path leakage',
    (r) => {
      r.installedDependencyGraph.repositoryPathLeakage.push({ name: vite });
    },
    /external install reports repository path leakage/,
  ],
  [
    'different install',
    (r) => {
      r.observations.viteClient.runtime.realpath += '-other';
    },
    /different install/,
  ],
  [
    'different runtime',
    (r) => {
      r.observations.viteClient.runtime.node = 'v22.12.0';
    },
    /different Node runtime/,
  ],
  [
    'restored overlay',
    (r) => {
      r.observations.viteClient.clientOverlayMarker = true;
    },
    /Packed Vite surface checks failed/,
  ],
  [
    'stale CSS revision',
    (r) => {
      r.observations.viteClient.afterHref = '/__pandamstyle.css?pms=ag-13.3-6';
    },
    /Packed Vite surface checks failed/,
  ],
  [
    'missing row',
    (r) => {
      r.rows.pop();
    },
    /rows disagree/,
  ],
  [
    'unsupported pass',
    (r) => {
      r.rows.find(({ status }) => status === 'unverified').status = 'passed';
    },
    /rows disagree/,
  ],
  [
    'publication allowed',
    (r) => {
      r.publication = 'allowed';
    },
    /blocked/,
  ],
  [
    'closed AG-13.3',
    (r) => {
      r.closure = 'closed';
    },
    /'closed' !== 'open'/,
  ],
  [
    'unexpected package',
    (r) => {
      r.packages['@pandamstyle/next'] = { archiveSha256 };
    },
    /missing or unexpected packed packages/,
  ],
  [
    'unknown runtime',
    (r) => {
      r.toolchain.node = 'system';
      r.commandLog.at(-1).name = 'external-vite-system';
      r.observations.viteClient.runtime.node = 'system';
    },
    /missing Node runtime identity/,
  ],
  [
    'incomplete install graph',
    (r) => {
      r.installedDependencyGraph.complete = false;
    },
    /missing external Vite install evidence/,
  ],
  ...['', ['/external']].map((path) => [
    `install path ${JSON.stringify(path)}`,
    (r) => {
      r.installedDependencyGraph.installedPandamStyleRealpaths[vite] = path;
      r.observations.viteClient.runtime.realpath = path;
    },
    /missing external Vite install evidence/,
  ]),
  ...['pandamstyle:css-update', ['pandamstyle:css-update', 1]].map(
    (listeners) => [
      `listeners ${JSON.stringify(listeners)}`,
      (r) => {
        r.observations.viteClient.listeners = listeners;
      },
      /invalid Vite listener evidence/,
    ],
  ),
  ...surfaceIds.map((id) => [
    `removed line ${id}`,
    (r) => {
      r.rows = r.rows.filter((row) => row.id !== id);
    },
    /rows disagree/,
  ]),
]) {
  test(`rejects ${description}`, () => {
    const report = fixture();
    mutate(report);
    assert.throws(() => checkPackedSurfaceReport(report, expected), message);
  });
}

// A producer that lost a check, or fixes its answer, reports what it wishes.
for (const [field, value, message] of [
  ['packedOverlayFiles', ['src/index.js'], /packedOverlayFiles differs/],
  ['clientOverlayMarker', true, /clientOverlayMarker differs/],
  ['drawn', ['document.createElement'], /drawn differs/],
])
  test(`rejects a report that hides ${field} of the packed files`, () => {
    const packed = structuredClone(files);
    packed.client[field] = value;
    assert.throws(
      () => checkPackedSurfaceReport(fixture(), { ...expected, files: packed }),
      message,
    );
  });

test('rejects a third passed line, even when the observations support it', (t) => {
  const { recordViteSurfaces } = packedSurface;
  const pass = (rows) => {
    rows.find(({ status }) => status === 'unverified').status = 'passed';
  };
  t.mock.method(packedSurface, 'recordViteSurfaces', (rows, observation) => {
    recordViteSurfaces(rows, observation);
    pass(rows);
  });
  const report = fixture();
  pass(report.rows);
  assert.throws(
    () => checkPackedSurfaceReport(report, expected),
    /unexpected Vite proof scope/,
  );
});

test('the command judges the files of the report against its own clean checkout', () => {
  const root = mkdtempSync(join(tmpdir(), 'pms-conformance-'));
  try {
    const checkout = join(root, 'checkout');
    const script = 'tools/pms/packed-surface-conformance.mjs';
    for (const file of [
      script,
      'tools/pms/checkout-identity.mjs',
      'tools/pms/packed-surface.js',
      'tools/pms/vite-client-probe.mjs',
      inventoryPath,
    ]) {
      mkdirSync(dirname(join(checkout, file)), { recursive: true });
      copyFileSync(
        fileURLToPath(new URL(`../../${file}`, import.meta.url)),
        join(checkout, file),
      );
    }
    const git = (...args) =>
      execFileSync(
        'git',
        ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args],
        { cwd: checkout, encoding: 'utf8' },
      ).trim();
    git('init', '--quiet');
    git('add', '.');
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'checkout');

    // Three archives whose Vite package holds the plugin of this checkout.
    const output = join(root, 'output');
    const plugin = readFileSync(
      new URL('../../packages/vite/src/index.js', import.meta.url),
      'utf8',
    );
    const maker =
      /^function clientModuleSource\(cssUrl\) \{\n {2}return `[\s\S]*?\n`;\n\}$/m.exec(
        plugin,
      )[0];
    const report = {
      ...fixture(),
      testedCommit: git('rev-parse', 'HEAD'),
      testedTree: git('rev-parse', 'HEAD^{tree}'),
    };
    const client = report.observations.viteClient;
    /** Packs the three packages and writes what a true producer reports. */
    const produce = (source = plugin, make = maker) => {
      rmSync(output, { recursive: true, force: true });
      for (const name of Object.keys(report.packages)) {
        const directory = join(output, 'content', name, 'package');
        mkdirSync(join(directory, 'src'), { recursive: true });
        writeFileSync(
          join(directory, 'src/index.js'),
          name === vite ? source : '',
        );
        const archive = `${name.split('/')[1]}.tgz`;
        execFileSync('tar', [
          '-czf',
          join(output, archive),
          '-C',
          dirname(directory),
          'package',
        ]);
        report.packages[name] = { archive };
      }
      client.clientSource = 'vite-client.js';
      const text = runInNewContext(`(${make})("/__pandamstyle.css")`);
      writeFileSync(join(output, 'vite-client.js'), text);
      const packed = packedSurface.readPackedFiles(report, output);
      for (const [name, item] of Object.entries(packed.packages))
        Object.assign(report.packages[name], {
          archiveSha256: item.archiveSha256,
          installedInventoryDigest: item.inventoryDigest,
        });
      client.archiveSha256 = report.packages[vite].archiveSha256;
      Object.assign(client, packed.client);
      return text;
    };
    const reportPath = join(output, 'report.json');
    const run = (value = report, ...args) => {
      writeFileSync(reportPath, JSON.stringify(value));
      return spawnSync(
        process.execPath,
        [join(checkout, script), reportPath, ...args],
        { encoding: 'utf8' },
      );
    };
    const refuse = (value, message) => {
      const result = run(value);
      assert.equal(result.status, 1);
      assert.match(result.stderr, message);
      assert.equal(result.stdout, '');
    };

    const text = produce();
    const accepted = run();
    assert.equal(accepted.status, 0, accepted.stderr);
    assert.equal(
      JSON.parse(accepted.stdout).reportSha256,
      createHash('sha256').update(JSON.stringify(report)).digest('hex'),
    );
    const extra = run(report, reportPath);
    assert.equal(extra.status, 1);
    assert.match(extra.stderr, /usage: packed-surface-conformance/);

    writeFileSync(join(output, 'vite-client.js'), `${text}\n`);
    refuse(report, /the observed Vite client is not the one of the archive/);
    writeFileSync(join(output, 'vite-client.js'), text);
    appendFileSync(join(output, 'vite.tgz'), 'changed');
    refuse(report, /unreadable archive: @pandamstyle\/vite/);
    produce(`${plugin}\n`);
    client.archiveSha256 = report.packages[vite].archiveSha256 = '1'.repeat(64);
    refuse(report, /reported digest differs from the archive/);

    // The same client, drawing under other names from the CSS update handler.
    const draws = (source) =>
      source.replace(
        "'link[data-pandamstyle]');\n",
        "$&  document.body.append(document.createElement('aside'));\n",
      );
    produce(draws(plugin), draws(maker));
    assert.deepEqual(client.packedOverlayFiles, []);
    refuse(report, /Packed Vite surface checks failed/);
    client.drawn = [];
    refuse(report, /reported drawn differs from the packed Vite client/);

    // The old overlay, and a producer whose two marker checks are gone.
    const marked = (source) =>
      source.replace('function applyCss', 'const showDiagnostics = 0;\n$&');
    produce(marked(plugin), marked(maker));
    client.clientOverlayMarker = false;
    refuse(report, /Packed Vite surface checks failed/);
    client.packedOverlayFiles = [];
    refuse(report, /reported clientOverlayMarker differs/);

    produce();
    writeFileSync(join(checkout, 'untracked'), '');
    refuse(report, /validator requires a clean checkout/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
