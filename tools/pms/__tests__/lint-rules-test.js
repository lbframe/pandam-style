/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Each rule, on the fault that it is for and on its correction, through the
// configuration of the repository: a rule that is turned off fails here too.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ESLint } = require('eslint');

const REPO = path.resolve(__dirname, '../../..');
const RULES = path.join(REPO, 'tools/eslint/rules');
const eslint = new ESLint({ cwd: REPO, rulePaths: [RULES] });

const HEADER = `/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
`;

async function rulesOf(filePath, code) {
  const [{ messages }] = await eslint.lintText(`${HEADER}\n${code}\n`, {
    filePath: path.join(REPO, filePath),
  });
  return messages.map(({ ruleId, message }) => ruleId ?? message);
}

// Not written out: the rule reads this file too.
const ROLLUP_SUFFIX = ['$', '1'].join('');

const SOURCE = 'packages/vite/src/example.js';
const HOST_TEST = 'packages/vite/test/example.test.mjs';
const TOOL = 'tools/pms/example.mjs';

const CASES = {
  'no-undef': [
    [TOOL, 'export const run = (reply) => reply === rev.projectId;'],
    [TOOL, 'export const run = (reply, rev) => reply === rev.projectId;'],
  ],
  'pms-no-parent-prefix': [
    [SOURCE, "export const outside = (rel) => rel.startsWith('..');"],
    [
      SOURCE,
      "export const outside = (rel, sep) => rel === '..' || rel.startsWith('..' + sep);",
    ],
  ],
  'pms-main-guard': [
    [
      TOOL,
      'if (import.meta.url === `file://${process.argv[1]}`) run();\nfunction run() {}',
    ],
    [
      TOOL,
      "import { isMain } from './is-main.mjs';\nif (isMain(import.meta.url)) run();\nfunction run() {}",
    ],
  ],
  'pms-interval-released': [
    [TOOL, 'export function sample(take) {\n  setInterval(take, 50);\n}'],
    [
      TOOL,
      'export function sample(take) {\n  setInterval(take, 50).unref();\n}',
    ],
    [
      TOOL,
      'export function sample(take) {\n  const timer = setInterval(take, 50);\n  return () => clearInterval(timer);\n}',
    ],
  ],
  'pms-open-then-try': [
    [
      SOURCE,
      "export function write(fs, file) {\n  const fd = fs.openSync(file, 'wx');\n  const stat = fs.fstatSync(fd);\n  try {\n    return stat;\n  } finally {\n    fs.closeSync(fd);\n  }\n}",
    ],
    [
      SOURCE,
      "export function write(fs, file) {\n  const fd = fs.openSync(file, 'wx');\n  try {\n    return fs.fstatSync(fd);\n  } finally {\n    fs.closeSync(fd);\n  }\n}",
    ],
  ],
  'pms-ready-last': [
    [
      TOOL,
      "export function start(stop) {\n  process.stdout.write('ready');\n  process.on('SIGTERM', stop);\n}",
    ],
    [
      TOOL,
      "export function start(stop) {\n  process.on('SIGTERM', stop);\n  process.stdout.write('ready');\n}",
    ],
  ],
  'pms-no-elapsed-assertion': [
    [
      'tools/pms/__tests__/example-test.js',
      "test('fast', () => {\n  const started = performance.now();\n  const elapsed = performance.now() - started;\n  expect(elapsed).toBeLessThan(5);\n});",
    ],
    [
      'tools/pms/__tests__/example-test.js',
      "test('fast', (result) => {\n  expect(result.metrics.read_calls).toBe(0);\n});",
    ],
  ],
  'pms-rejection-matcher': [
    [
      HOST_TEST,
      "import assert from 'node:assert/strict';\nexport const check = () => assert.rejects(Promise.reject(new Error('x')));",
    ],
    [
      HOST_TEST,
      "import assert from 'node:assert/strict';\nexport const check = () => assert.rejects(Promise.reject(new Error('x')), { message: 'x' });",
    ],
  ],
  'pms-no-async-write': [
    [
      HOST_TEST,
      "import fs from 'node:fs/promises';\nexport const save = () => fs.writeFile('a', 'b');",
    ],
    [
      HOST_TEST,
      "import { writeFileSync } from 'node:fs';\nwriteFileSync('a', 'b');",
    ],
  ],
  'no-irregular-whitespace': [
    [SOURCE, "export const text = 'a\u00a0b';"],
    [SOURCE, "export const text = 'a\\u00a0b';"],
  ],
};

test.each(Object.entries(CASES))(
  '%s reports the fault and accepts the correction',
  async (rule, [[file, fault], ...corrections]) => {
    expect(await rulesOf(file, fault)).toContain(rule);
    for (const [fixedFile, code] of corrections)
      expect(await rulesOf(fixedFile, code)).not.toContain(rule);
  },
);

test.each([
  [
    'a structured clone',
    SOURCE,
    'export const copy = (definition) => structuredClone(definition);',
  ],
  [
    'a cleared library cache',
    SOURCE,
    'export const reset = (traverse) => traverse.cache.clearPath();',
  ],
  [
    'a logged rejection',
    SOURCE,
    'export const run = (work, logger) => work().catch((error) => logger.error(error.stack));',
  ],
  [
    'a logged exception',
    SOURCE,
    'export function run(work, logger) {\n  try {\n    work();\n  } catch (error) {\n    logger.error(error.stack);\n  }\n}',
  ],
  ['a wide character', SOURCE, "export const range = '\u221e';"],
  [
    'an error without a code',
    SOURCE,
    "export function run() {\n  throw new TypeError('no');\n}",
  ],
  [
    'a test that must fail',
    HOST_TEST,
    "import { test } from 'node:test';\ntest.failing('x', () => {});",
  ],
  [
    'a name that Rollup numbers',
    HOST_TEST,
    `export const mutated = 'sha256${ROLLUP_SUFFIX}(';`,
  ],
])('no-restricted-syntax reports %s', async (_label, file, code) => {
  expect(await rulesOf(file, code)).toContain('no-restricted-syntax');
});

test('each rule of the folder has a fault here', () => {
  expect(
    fs
      .readdirSync(RULES)
      .map((file) => path.basename(file, '.js'))
      .filter((rule) => !Object.hasOwn(CASES, rule)),
  ).toEqual([]);
});

test('a tool that is started through a link or a path with a space runs', () => {
  const directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pms main ')),
  );
  try {
    const helper = path.join(REPO, 'tools/pms/is-main.mjs');
    const tool = path.join(directory, 'tool.mjs');
    fs.writeFileSync(
      tool,
      `import { isMain } from ${JSON.stringify(helper)};\nif (isMain(import.meta.url)) console.log('ran');\n`,
    );
    const link = path.join(directory, 'link.mjs');
    fs.symlinkSync(tool, link);
    for (const entry of [tool, link])
      expect(
        spawnSync(process.execPath, [entry], { encoding: 'utf8' }).stdout,
      ).toBe('ran\n');
    expect(
      spawnSync(
        process.execPath,
        ['--input-type=module', '-e', `import ${JSON.stringify(tool)};`],
        { encoding: 'utf8' },
      ).stdout,
    ).toBe('');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
