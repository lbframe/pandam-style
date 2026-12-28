/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PmsSelectionError, props } from '@pandamstyle/core';

// Use the CSS parser supplied by the pinned Vite toolchain.
const { parse } = createRequire(import.meta.resolve('vite'))('postcss');
const displayClasses = {
  block: 'x1lliihq',
  flex: 'x78zum5',
  grid: 'xrvj5dj',
};

export function assertFixtureDisplay(css, host, display) {
  // Both entry bundles assign these classes to the fixture's box. Vite's
  // sheet includes the specificity suffix that its runtime target requires.
  const suffix = host === 'vite' ? String.raw`:not(#\#)` : '';
  const selector = `.${displayClasses[display]}${suffix}`;
  const declarations = [];
  parse(css.toString()).walkRules(selector, (rule) => {
    if (rule.parent.type !== 'root') return;
    for (const node of rule.nodes) {
      if (
        node.type === 'decl' &&
        node.prop.toLowerCase() === 'display' &&
        !node.raws.before?.trim()
      ) {
        declarations.push([node.value.trim().toLowerCase(), !!node.important]);
      }
    }
  });
  assert.deepEqual(declarations, [[display, false]], `${selector} display`);
}

function assertCompileOnly(call, code, rule, context) {
  assert.throws(call, (error) => {
    assert.ok(error instanceof PmsSelectionError);
    assert.equal(error.name, 'PmsSelectionError');
    for (const diagnostic of [error, error.diagnostic]) {
      assert.equal(diagnostic.schemaVersion, 1);
      assert.equal(diagnostic.phase, 'runtime-selection');
      assert.equal(diagnostic.severity, 'error');
      assert.equal(diagnostic.code, code);
      assert.equal(diagnostic.rule, rule);
      assert.deepEqual(diagnostic.context, context);
    }
    return true;
  });
}

export async function assertFixtureMembers(
  directory,
  [design, css],
  host,
  display,
) {
  const url = pathToFileURL(path.join(directory, 'design.pandamstyle.js'));
  // Recheck the module at a reused output path when its bytes change.
  url.search = createHash('sha256').update(design).digest('hex');
  const module = await import(url.href);
  assertCompileOnly(
    () => module.create({ box: { display } }),
    'PMS_UNCOMPILED_CREATE',
    'generated.create-runtime',
    {},
  );
  assert.equal(module.props, props);
  if (host === 'vite') {
    assertCompileOnly(
      () => module.token('colors.ink'),
      'PMS_TOKEN_RUNTIME',
      'generated.token-runtime',
      { path: 'colors.ink' },
    );
  }
  assertFixtureDisplay(css, host, display);
}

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
  return state.generationId;
}

// T3.2 uses the same disk and discovery assertions for both real hosts.
export async function assertCustomOutputPublication({
  host,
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
    await assertFixtureMembers(
      path.join(root, defaultOutDir),
      [defaultOutput.design, defaultOutput.css],
      host,
      'flex',
    );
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
  await assertFixtureMembers(
    path.join(root, customOutDir),
    [customOutput.design, customOutput.css],
    host,
    'grid',
  );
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
