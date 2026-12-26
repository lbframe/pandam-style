/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Test-only process entry: one build of the project in the current directory,
// through the public SDK of the built compiler. Tests need the full records and
// a real exit status; `pandamstyle-agent` is proven by its own suites.
//
//   node build-project.mjs [--fail-publication]
//
// It prints one JSON line: `{ ok, generationId, code, diagnostics }`. Status 0
// is a published build, 1 a coded refusal, and 2 any other error, which leaves
// its stack on stderr and no line.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createProjectSession } from '../../packages/compiler/lib/index.mjs';

const rootDir = process.cwd();
const load = async (file) => {
  const url = pathToFileURL(path.resolve(rootDir, file)).href;
  const namespace = await import(url);
  return namespace.default ?? namespace;
};
const report = (status, record) => {
  process.stdout.write(`${JSON.stringify(record)}\n`);
  process.exitCode = status;
};
const refuse = (code, diagnostics) =>
  report(1, { ok: false, generationId: null, code, diagnostics });

async function main() {
  let session;
  try {
    const config = await load('pandamstyle.config.js');
    session = createProjectSession({
      ...config,
      rootDir,
      definition: await load(config.definition),
      // The public configuration has no failure switch: this field is private.
      ...(process.argv.includes('--fail-publication')
        ? { publishFailAt: 'mid-stage' }
        : {}),
    });
    const { revision } = await session.initialize();
    const checked = await session.validate(revision);
    if (!checked.ok) refuse(null, checked.agentResult.diagnostics);
    else {
      await session.requestFullAudit(checked.revision);
      const { generationId } = await session.compile(checked.revision);
      report(0, { ok: true, generationId, code: null, diagnostics: [] });
    }
  } catch (error) {
    if (String(error?.code).startsWith('PMS_'))
      refuse(error.code, error.diagnostics ?? []);
    else {
      process.stderr.write(`${error?.stack ?? error}\n`);
      process.exitCode = 2;
    }
  } finally {
    await session?.close();
  }
}

main();
