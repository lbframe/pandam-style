/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-15.1 (#77): the rows of docs/reference/version-changes.md, and the
 * component that was migrated in Alpha 1, as it was and as it must be now
 * (fixtures/version-changes). tools/policy/migration-examples.mjs runs them.
 *
 * What the workspace build answers always runs. The earlier versions need
 * installed compilers outside the repository, whose files are verified:
 *
 *   PMS_ALPHA1_CLOSURE  the closure of the alpha1 epoch manifest
 *   PMS_ALPHA2_CLOSURE  a directory with node_modules/@pandamstyle/{core,compiler}
 *                       of the published 0.1.0-alpha.2
 *
 * tools/policy/published-baselines.mjs installs them. Without them, the `before`
 * of each row is a skipped test, which fails in the CI.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '../../../..');
const FILE = path.join(__dirname, 'fixtures/version-changes/examples.json');
const record = require('./fixtures/version-changes/examples.json');

const args = [
  path.join(REPO, 'tools/policy/migration-examples.mjs'),
  '--examples',
  FILE,
];
if (process.env.PMS_ALPHA1_CLOSURE)
  args.push('--alpha1', process.env.PMS_ALPHA1_CLOSURE);
if (process.env.PMS_ALPHA2_CLOSURE)
  args.push('--alpha2', process.env.PMS_ALPHA2_CLOSURE);
const { status, stdout, stderr } = spawnSync(process.execPath, args, {
  cwd: REPO,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
if (status !== 0 && status !== 1) throw new Error(stderr);
const report = JSON.parse(stdout);
describe('changes between versions', () => {
  // The CI has each earlier version, so a check that it skips is a failure.
  for (const name of report.skipped)
    (process.env.CI ? test : test.skip)(`an earlier version: ${name}`, () => {
      throw new Error('tools/policy/published-baselines.mjs installs it');
    });

  test('no check fails', () => {
    expect(report.failures).toEqual([]);
    expect(status).toBe(0);
  });

  test('the component of Alpha 1 compiles as it was, and nothing has to change', () => {
    expect(record.component.changed).toEqual([]);
    const { checks } = report.results.find(({ id }) => id === 'component');
    for (const name of ['no diagnostic', 'the rules of 0.1.0-alpha.1'])
      for (const step of ['now', 'after'])
        expect(checks).toContainEqual(
          expect.objectContaining({ step, name, ok: true }),
        );
    expect(checks).toContainEqual(
      expect.objectContaining({ name: 'nothing has to change', ok: true }),
    );
  });

  test('the fixture holds no file that the compiler writes', () => {
    const files = fs
      .readdirSync(path.join(path.dirname(FILE), record.component.before), {
        recursive: true,
        withFileTypes: true,
      })
      .filter((entry) => entry.isFile());
    expect(files).toHaveLength(record.component.files.length);
  });

  test.each(record.examples.map((example) => [example.id, example]))(
    '%s: what is seen now and what to write',
    (id, example) => {
      const { checks } = report.results.find((result) => result.id === id);
      const steps = ['now', ...(example.after == null ? [] : ['after'])];
      for (const step of steps)
        expect(
          checks.some((check) => check.step.startsWith(step) && check.ok),
        ).toBe(true);
    },
  );

  test('the page names each row', () => {
    const page = fs
      .readFileSync(
        path.join(REPO, 'docs/reference/version-changes.md'),
        'utf8',
      )
      .replace(/\s+/g, ' ');
    const missing = record.examples.flatMap(({ id, guide, now }) =>
      [now.expect.code, ...guide]
        .filter((text) => text != null && !page.includes(text))
        .map((text) => `${id}: ${text}`),
    );
    expect(missing).toEqual([]);
  });
});
