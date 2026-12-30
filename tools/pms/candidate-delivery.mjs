/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-15.1 (#77): what the installed compiler delivers. It is copied into a
 * project that has the archives and runs there, so each import below is the one
 * of an archive. The definition names a font and an image; the page has a style.
 *
 * It prints one record: the source that each map leads to, and the digest of
 * each published file.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createProjectSession } from '@pandamstyle/compiler';
import { token } from '@pandamstyle/compiler/config';

const require = createRequire(import.meta.url);
// `@pandamstyle/next` depends on it.
const { decode } = createRequire(
  require.resolve('@pandamstyle/next/package.json'),
)('@jridgewell/sourcemap-codec');

const PAGE = 'src/page.jsx';
const PAGE_TEXT = `import { create, props, token } from '../generated/design.js';

const styles = create({
  card: {
    display: 'flex',
    fontFamily: token('fontFamilies.probe'),
    backgroundImage: ['$resource', 'picture'],
  },
});

export const Card = () => <div {...props(styles.card)}>delivery-marker</div>;
`;
const FILES = {
  'design/probe.woff2': Buffer.from('wOF2probe'),
  'design/picture.png': Buffer.from('\x89PNG\r\n\x1a\nprobe', 'latin1'),
};
const definition = {
  systemId: 'delivery@1',
  tokens: {
    fontFamilies: {
      probe: { value: [['$resource', 'probe'], 'serif'], visibility: 'public' },
    },
  },
  resources: {
    probe: {
      kind: 'fontFace',
      value: { family: 'Probe', faces: [{ src: [{ file: 'probe.woff2' }] }] },
    },
    picture: {
      kind: 'asset',
      visibility: 'public',
      value: { file: 'picture.png' },
    },
  },
  recipes: {
    label: { base: { fontFamily: token('fontFamilies.probe') } },
  },
};

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const lineOf = (text, marker) =>
  text.slice(0, text.indexOf(marker)).split('\n').length - 1;

/** The source and the line that the text `marker` of `code` comes from. */
function originOf(code, map, marker) {
  const offset = code.indexOf(marker);
  assert(offset >= 0, `the output has no ${marker}`);
  const line = lineOf(code, marker);
  const column = offset - (code.lastIndexOf('\n', offset) + 1);
  const segments = decode(map.mappings)[line] ?? [];
  const segment = segments.findLast(
    ([start, source]) => start <= column && source != null,
  );
  assert(segment, `no mapping leads from ${marker} to a source`);
  return { source: map.sources[segment[1]], line: segment[2] };
}

async function main() {
  const rootDir = path.join(process.cwd(), 'delivery');
  for (const [file, bytes] of Object.entries({ ...FILES, [PAGE]: PAGE_TEXT })) {
    fs.mkdirSync(path.dirname(path.join(rootDir, file)), { recursive: true });
    fs.writeFileSync(path.join(rootDir, file), bytes);
  }
  const session = createProjectSession({
    projectId: 'candidate-delivery',
    rootDir,
    definition,
    definitionFile: path.join(rootDir, 'design/system.mjs'),
    roots: ['src'],
    outDir: path.join(rootDir, 'generated'),
    designSystemFile: 'design.js',
  });
  try {
    const { revision } = await session.initialize();
    const { ok, diagnostics } = await session.validate(revision);
    assert(ok, JSON.stringify(diagnostics));
    await session.compile(revision);

    const page = await session.readArtifact(revision, PAGE);
    const pageMap = JSON.parse(page.sourceMap);
    assert.deepEqual(pageMap.sources, [PAGE]);
    assert.deepEqual(pageMap.sourcesContent, [PAGE_TEXT]);
    const child = originOf(page.javascript, pageMap, 'delivery-marker');
    assert.deepEqual(child, {
      source: PAGE,
      line: lineOf(PAGE_TEXT, 'delivery-marker'),
    });

    const set = await session.readGeneratedArtifacts(revision);
    const sheet = set.files.find(({ kind }) => kind === 'css');
    const rule = originOf(
      sheet.content,
      JSON.parse(sheet.sourceMap),
      'display:',
    );
    assert.equal(rule.source, PAGE);
    assert(
      rule.line >= lineOf(PAGE_TEXT, 'create({') &&
        rule.line <= lineOf(PAGE_TEXT, "display: 'flex'"),
      `the rule leads to line ${rule.line + 1}`,
    );

    // Each address of the stylesheet is a published file with the bytes of the
    // definition, and each file is published once.
    const published = [...sheet.content.matchAll(/url\("?([^)"]+)"?\)/g)].map(
      ([, address]) => address,
    );
    const digests = Object.fromEntries(
      published.map((address) => [
        address,
        sha256(fs.readFileSync(path.join(rootDir, 'generated', address))),
      ]),
    );
    assert.deepEqual(
      Object.values(digests).sort(),
      Object.values(FILES).map(sha256).sort(),
      'the stylesheet does not lead to the font and the image',
    );
    process.stdout.write(
      `${JSON.stringify({ maps: { page: child, stylesheet: rule }, files: digests })}\n`,
    );
  } finally {
    await session.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
