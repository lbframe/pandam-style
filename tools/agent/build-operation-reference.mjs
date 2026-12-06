/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  AGENT_PROTOCOL_VERSION,
  createWorkspaceBinding,
} from '@pandamstyle/compiler/agent/client';

const REPO = new URL('../../', import.meta.url);
const MANIFEST = new URL(
  import.meta.resolve('@pandamstyle/compiler/package.json'),
);
export const REFERENCE = fileURLToPath(
  new URL('packages/agent/reference/operations.json', REPO),
);

export async function buildOperationReference() {
  const { version: compilerVersion } = JSON.parse(
    await readFile(MANIFEST, 'utf8'),
  );
  // An unbound workspace serves protocol.operations from the local compiler.
  const binding = createWorkspaceBinding({ projectDir: fileURLToPath(REPO) });
  try {
    const records = [];
    let input = {};
    for (;;) {
      const response = await binding.dispatch({
        operation: 'protocol.operations',
        protocolVersion: AGENT_PROTOCOL_VERSION,
        view: 'detail',
        input,
      });
      if (response.outcome !== 'success' || response.withheld.length !== 0)
        throw new Error('The local operation catalog is incomplete.');

      const { protocol, protocolVersion, limits, page } = response.result;
      const { truncated, nextOffset, offset, limit, total } = response.page;
      if (offset !== records.length)
        throw new Error('The local operation catalog skipped records.');
      records.push(...page.records);
      if (!truncated) {
        if (records.length !== total)
          throw new Error('The local operation catalog ended early.');
        return {
          compilerVersion,
          protocol,
          protocolVersion,
          stringLengthUnit: limits.stringLengthUnit,
          operations: records
            .filter(({ status }) => status === 'implemented')
            .map(({ availability: _availability, ...operation }) => operation),
        };
      }
      if (nextOffset <= offset || nextOffset !== records.length)
        throw new Error(
          'The local operation catalog did not advance correctly.',
        );
      input = { page: { offset: nextOffset, limit } };
    }
  } finally {
    await binding.dispose();
  }
}

export async function syncOperationReference(destination, { check }) {
  const reference = await buildOperationReference();
  const expected = Buffer.from(JSON.stringify(reference, null, 2) + '\n');
  if (check) {
    const actual = await readFile(destination).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (actual == null || !expected.equals(actual))
      throw new Error(
        'Operation reference is missing or out of sync. Run node tools/agent/build-operation-reference.mjs.',
      );
  } else {
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, expected);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const check = args.length === 1 && args[0] === '--check';
  if (args.length > 0 && !check)
    throw new Error(
      'Usage: node tools/agent/build-operation-reference.mjs [--check]',
    );
  syncOperationReference(REFERENCE, { check }).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
