/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sha256 } = require('./agent-helpers');
const {
  evaluateDiscovery,
  loadEvaluation,
  score,
} = require('./discovery-relevance');

const token = (id) => ({ token: `spacing.${id}` });

test('scores ungraded top rank, recall cutoff, reciprocal rank and empty queries separately', () => {
  const query = {
    judgments: [
      { entity: token('a'), grade: 1 },
      { entity: token('b'), grade: 2 },
    ],
  };
  expect(
    score([
      { query, ranked: [token('a')] },
      {
        query,
        ranked: [
          ...Array.from({ length: 8 }, (_, i) => token(`miss${i}`)),
          token('b'),
        ],
      },
      { query, ranked: [] },
      { query: { expectNone: true }, ranked: [token('a')] },
      { query: { expectNone: true }, ranked: [] },
    ]),
  ).toEqual({
    relevantQueries: 3,
    emptyQueries: 2,
    hits: 1,
    correctEmpty: 1,
    hitAt1: 1 / 3,
    recallAt8: 1 / 6,
    mrr: (1 + 1 / 9) / 3,
    correctEmptyRate: 1 / 2,
  });
  expect(() => score([{ query, ranked: [token('a'), token('a')] }])).toThrow(
    'Duplicate',
  );
  expect(() =>
    score([
      { query: { expectNone: true, judgments: query.judgments }, ranked: [] },
    ]),
  ).toThrow('judgments');
});

test('checks manifest, judgments, fixtures and lexical epoch before reporting a synthetic result', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-discovery-eval-'));
  const write = (file, value) => {
    const bytes = JSON.stringify(value);
    fs.writeFileSync(path.join(root, file), bytes);
    return sha256(bytes);
  };
  try {
    const fixture = {
      definition: {
        systemId: 'relevance-fixture',
        tokens: { spacing: { a: { value: '4px' } } },
      },
      sources: {
        'page.js':
          "import { create, token } from '../generated/design.pandamstyle'; export const styles = create({ box: { padding: token('spacing.a') } });",
      },
    };
    const queries = [
      {
        fixture: 'fixture.json',
        filter: { usage: { state: 'used', file: 'src/page.js' } },
        judgments: [{ entity: token('a'), grade: 2 }],
      },
      { fixture: 'fixture.json', text: 'absentword', expectNone: true },
    ];
    const manifest = {
      kind: 'pandamstyle-discovery-relevance-v1',
      lexicalVersion: 1,
      usesUsage: true,
      queries: 'queries.json',
      files: {
        'fixture.json': write('fixture.json', fixture),
        'queries.json': write('queries.json', queries),
      },
    };
    const manifestPath = path.join(root, 'manifest.json');
    const digest = write('manifest.json', manifest);
    expect(() => loadEvaluation(manifestPath, '0'.repeat(64))).toThrow(
      'manifest digest',
    );
    await expect(evaluateDiscovery(manifestPath, digest)).resolves.toEqual({
      digest,
      lexicalVersion: 1,
      relevantQueries: 1,
      emptyQueries: 1,
      hits: 1,
      correctEmpty: 1,
      hitAt1: 1,
      recallAt8: 1,
      mrr: 1,
      correctEmptyRate: 1,
    });
    const wrongEpoch = write('manifest.json', {
      ...manifest,
      lexicalVersion: 2,
    });
    await expect(evaluateDiscovery(manifestPath, wrongEpoch)).rejects.toThrow(
      'lexical version',
    );
    write('manifest.json', manifest);
    write('fixture.json', {});
    expect(() => loadEvaluation(manifestPath, digest)).toThrow('input digest');
    write('fixture.json', fixture);
    write('queries.json', [...queries].reverse());
    expect(() => loadEvaluation(manifestPath, digest)).toThrow('input digest');
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

const manifest = process.env.PMS_DISCOVERY_P3_MANIFEST;
const digest = process.env.PMS_DISCOVERY_P3_DIGEST;
if (manifest !== undefined || digest !== undefined) {
  test('evaluate the independently pinned discovery corpus', async () => {
    expect(manifest).toBeTruthy();
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    process.stdout.write(
      `${JSON.stringify(await evaluateDiscovery(manifest, digest))}\n`,
    );
  }, 300000);
}
