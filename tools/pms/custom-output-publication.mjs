/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const defaultOutDir = '.pandamstyle';
const customOutDir = 'generated';
const statePath = (root, outDir) =>
  path.join(root, `.${outDir}.pms-state.json`);

async function readOutput(root, outDir) {
  const [state, design, css] = await Promise.all([
    fs.readFile(statePath(root, outDir)),
    fs.readFile(path.join(root, outDir, 'design.pandamstyle.js')),
    fs.readFile(path.join(root, outDir, 'styles.css')),
  ]);
  return { state, design, css };
}

function assertPublishedOutput(output, revision) {
  const state = JSON.parse(output.state);
  assert.ok(revision?.sessionId);
  assert.deepEqual(state.artifactRevisionIdentity, revision);
  assert.ok(Number.isSafeInteger(state.generationId) && state.generationId > 0);
  assert.match(output.design.toString(), /export const create\b/);
  return state.generationId;
}

// T3.2 uses the same disk and discovery assertions for both real hosts.
export async function assertCustomOutputPublication({
  root,
  seedDefault,
  runBuild,
  discover,
}) {
  let before = await discover();
  assert.deepEqual(before.artifacts, {
    label: 'unknown',
    reason: 'requires-config',
    outDir: defaultOutDir,
    directory: false,
    generationId: null,
    publishedBy: null,
    freshness: null,
  });

  let defaultOutput;
  if (seedDefault) {
    const revision = await runBuild({ display: 'flex' });
    defaultOutput = await readOutput(root, defaultOutDir);
    const generationId = assertPublishedOutput(defaultOutput, revision);
    assert.match(defaultOutput.css.toString(), /display:\s*flex/);
    before = await discover();
    assert.deepEqual(before.artifacts, {
      label: 'observed',
      reason: null,
      outDir: defaultOutDir,
      directory: true,
      generationId,
      publishedBy: revision,
      freshness: {
        status: 'unverified',
        reason: 'owner-absent',
        ownerSessionId: null,
      },
    });
  }

  await assert.rejects(fs.readFile(statePath(root, customOutDir)), {
    code: 'ENOENT',
  });
  const revision = await runBuild({ outDir: customOutDir, display: 'grid' });
  const customOutput = await readOutput(root, customOutDir);
  assertPublishedOutput(customOutput, revision);
  assert.match(customOutput.css.toString(), /display:\s*grid/);
  assert.deepEqual(
    customOutput.css,
    await fs.readFile(path.join(root, 'dist/pandamstyle/styles.css')),
  );

  const after = await discover();
  assert.equal(after.owners.total, 0);
  assert.deepEqual(after, before);
  if (seedDefault) {
    assert.notEqual(after.artifacts.publishedBy.sessionId, revision.sessionId);
    assert.deepEqual(await readOutput(root, defaultOutDir), defaultOutput);
    assert.notDeepEqual(customOutput.css, defaultOutput.css);
  } else {
    await assert.rejects(fs.readFile(statePath(root, defaultOutDir)), {
      code: 'ENOENT',
    });
    await assert.rejects(fs.stat(path.join(root, defaultOutDir)), {
      code: 'ENOENT',
    });
  }
}
