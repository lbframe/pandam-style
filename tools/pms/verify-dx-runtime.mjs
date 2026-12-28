/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import providerGuard from './provider-guard.js';
import testResults from './test-results.js';

const { DX_SUITES, writeTests } = testResults;
const root = fileURLToPath(new URL('../../', import.meta.url));
const [evidenceDir] = process.argv.slice(2);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-dx-results-'));
const results = path.join(scratch, 'tests.jsonl');
for (const args of [
  [
    'node_modules/jest/bin/jest.js',
    '--runInBand',
    'packages/compiler/__tests__/pandamstyle/source-map-test.js',
    'packages/compiler/__tests__/pandamstyle/project-api-test.js',
    'packages/compiler/__tests__/pandamstyle/accepted-snapshot-test.js',
    'packages/compiler/__tests__/pandamstyle/incremental-coverage-closure-test.js',
    'packages/compiler/__tests__/pandamstyle/incremental-session-test.js',
    'packages/compiler/__tests__/pandamstyle/watcher-provider-test.js',
    'packages/compiler/__tests__/pandamstyle/vite-build-test.js',
  ],
  [
    ...providerGuard.PROVIDER_GUARD,
    '--test',
    // The proof matrix names these tests, so their results are recorded.
    ...(evidenceDir == null
      ? []
      : [
          '--test-reporter=tap',
          '--test-reporter-destination=stdout',
          '--test-reporter=./tools/pms/node-test-results.mjs',
          `--test-reporter-destination=${results}`,
        ]),
    ...DX_SUITES,
  ],
]) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (evidenceDir != null && fs.existsSync(results))
    writeTests(
      path.resolve(root, evidenceDir),
      'dx-runtime',
      fs
        .readFileSync(results, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    );
  if (result.status !== 0) process.exit(result.status ?? 1);
}
fs.rmSync(scratch, { recursive: true, force: true });
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-dx-types-'));
try {
  const file = path.join(directory, 'maps.mts');
  fs.writeFileSync(
    file,
    `import type { ArtifactResult, AcceptedSnapshot, GeneratedArtifactFile } from ${JSON.stringify(path.join(root, 'packages/compiler/types/index.js'))};
declare const artifact: ArtifactResult;
declare const snapshot: AcceptedSnapshot;
declare const generated: GeneratedArtifactFile;
const moduleMap: string | null = artifact.sourceMap;
const cssMap: string | null | undefined = artifact.css[0].sourceMap;
const acceptedMap: string | null | undefined = snapshot.cssSourceMap;
const generatedMap: string | null | undefined = generated.sourceMap;
void [moduleMap, cssMap, acceptedMap, generatedMap];
`,
  );
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/typescript/bin/tsc',
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'nodenext',
      '--moduleResolution',
      'nodenext',
      file,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
