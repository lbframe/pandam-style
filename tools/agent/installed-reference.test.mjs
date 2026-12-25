/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkInstalledReference,
  withInstalledAgent,
} from './check-installed-reference.mjs';
import { DIVERGENCES } from './operation-divergences.mjs';

test('qualifies the installed reference, discovery and capability-bound example', async (t) => {
  await withInstalledAgent(async (cwd) => {
    const agent = join(cwd, 'node_modules/@pandamstyle/agent');
    const reference = join(agent, 'reference/operations.json');
    const readme = join(agent, 'README.md');
    assert.match(
      checkInstalledReference(cwd),
      /installed agent reference: PASS/,
    );

    for (const [file, failure] of [
      [reference, /ENOENT.*reference\/operations\.json/],
      [join(agent, 'bin/pandamstyle-agent.js'), /pandamstyle-agent ENOENT/],
    ]) {
      await t.test(
        `rejects missing ${file.slice(agent.length + 1)}`,
        async () => {
          await rename(file, `${file}.saved`);
          try {
            assert.throws(() => checkInstalledReference(cwd), failure);
          } finally {
            await rename(`${file}.saved`, file);
          }
        },
      );
    }

    const original = await readFile(reference, 'utf8');
    for (const field of ['input', 'output']) {
      await t.test(`rejects a divergent ${field} schema`, async () => {
        const altered = JSON.parse(original);
        altered.operations.find(({ name }) => name === 'discover')[
          field
        ].additionalProperties = true;
        const changed = JSON.stringify(altered, null, 2) + '\n';
        await writeFile(reference, changed);
        try {
          assert.throws(
            () => checkInstalledReference(cwd),
            /differs from discovery schemas/,
          );
          assert.equal(await readFile(reference, 'utf8'), changed);
        } finally {
          await writeFile(reference, original);
        }
      });
    }

    for (const [name, diverge] of Object.entries(DIVERGENCES)) {
      await t.test(`rejects ${name}`, async () => {
        const altered = JSON.parse(original);
        diverge(altered);
        await writeFile(reference, JSON.stringify(altered, null, 2) + '\n');
        try {
          assert.throws(
            () => checkInstalledReference(cwd),
            /differs from discovery schemas/,
          );
        } finally {
          await writeFile(reference, original);
        }
      });
    }

    await t.test('rejects a divergent README link', async () => {
      const originalReadme = await readFile(readme, 'utf8');
      await writeFile(
        readme,
        originalReadme.replace(
          '](reference/operations.json)',
          '](reference/absent.json)',
        ),
      );
      assert.throws(
        () => checkInstalledReference(cwd),
        /README must link to the operation reference/,
      );
    });
  });
});
