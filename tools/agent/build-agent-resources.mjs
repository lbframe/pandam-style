/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildResources } from './resources.mjs';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
export const PACKAGE = join(REPO, 'packages/agent');
export const readSource = (file) => readFile(join(REPO, file), 'utf8');

// These directories hold copies only. The third file of `reference` is the
// operation reference, which has its own generator.
const DIRECTORIES = ['docs', 'skills', 'reference'];
const OTHER = ['reference/operations.json'];

async function copiesIn(destination) {
  const found = [];
  for (const directory of DIRECTORIES) {
    const entries = await readdir(join(destination, directory), {
      recursive: true,
      withFileTypes: true,
    }).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const entry of entries)
      if (!entry.isDirectory())
        found.push(
          join(entry.parentPath, entry.name)
            .slice(destination.length + 1)
            .replaceAll('\\', '/'),
        );
  }
  return found.filter((file) => !OTHER.includes(file));
}

export async function syncAgentResources(
  destination,
  { check, read = readSource },
) {
  const copies = await buildResources(read);
  const additional = (await copiesIn(destination)).filter(
    (file) => !copies.has(file),
  );
  if (check) {
    const differing = [...additional];
    for (const [file, text] of copies) {
      const actual = await readFile(join(destination, file), 'utf8').catch(
        (error) => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        },
      );
      if (actual !== text) differing.push(file);
    }
    if (differing.length > 0)
      throw new Error(
        `Agent resources are out of sync: ${differing.join(', ')}. Run node tools/agent/build-agent-resources.mjs.`,
      );
    return copies;
  }
  for (const file of additional) await rm(join(destination, file));
  for (const [file, text] of copies) {
    await mkdir(dirname(join(destination, file)), { recursive: true });
    await writeFile(join(destination, file), text);
  }
  return copies;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const check = args.length === 1 && args[0] === '--check';
  if (args.length > 0 && !check)
    throw new Error(
      'Usage: node tools/agent/build-agent-resources.mjs [--check]',
    );
  syncAgentResources(PACKAGE, { check }).then(
    (copies) => {
      const bytes = [...copies.values()].reduce(
        (total, text) => total + Buffer.byteLength(text),
        0,
      );
      process.stdout.write(`${copies.size} agent resources, ${bytes} bytes\n`);
    },
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    },
  );
}
