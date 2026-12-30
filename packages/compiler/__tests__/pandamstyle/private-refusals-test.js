/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  compiler,
  emptyMutation,
  openAgentProject,
  readRecord,
} = require('./agent-helpers');
const { diagnosticContractKeys } = compiler;
const {
  LEAK,
  VALUE,
  base,
  leaksIn,
  rows,
} = require('./private-refusals-table.cjs');

const PRIVATE = { private: { visibility: 'private' } };
const labelOf = ({ family, fault, says }) => `${family}: ${fault}, ${says}`;

function refusalOf({ definition, options }) {
  try {
    compiler.buildDesignSystem(definition, options);
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error;
  }
  return null;
}
const textOf = (error) =>
  error.message + error.stack + JSON.stringify(error.diagnostics);

test('no refusal of a private declaration holds a name or a value of it', () => {
  const refused = {};
  const rules = new Set();
  const leaks = [];
  for (const row of rows()) {
    const error = refusalOf(row);
    if (error == null) continue;
    refused[row.family] = (refused[row.family] ?? 0) + 1;
    for (const { rule } of error.diagnostics) rules.add(rule);
    if (LEAK.test(textOf(error))) leaks.push(labelOf(row));
  }
  expect(leaks).toEqual([]);
  expect(refused).toEqual({
    token: 9550,
    reference: 132,
    resource: 1584,
    recipe: 1837,
    theme: 638,
  });
  // The table reaches every rule of these definitions.
  const expected = diagnosticContractKeys()
    .definition.map((key) => key.split('/')[1])
    .filter((rule) =>
      /^(?:definition\.(?:tokens|themes|recipes|resources)|value-safety\.)/.test(
        rule,
      ),
    );
  expect(expected.length).toBeGreaterThan(80);
  expect(expected.filter((rule) => !rules.has(rule))).toEqual([]);
});

test('the same faults of a public declaration are named', () => {
  let named = 0;
  const others = [];
  for (const row of rows({ public: { visibility: 'public' } })) {
    const error = refusalOf(row);
    if (error == null) continue;
    if (LEAK.test(error.message)) named += 1;
    else others.push(`${row.family}: ${row.fault}`);
  }
  expect(named).toBe(1212);
  // `visibility` is a token in a group, a cycle and an unsafe text name their
  // place in the context, and a group is always placed by position.
  expect(
    others.filter(
      (label) =>
        !/^token: (?:inside a private|an override)|^reference: a public resource/.test(
          label,
        ),
    ),
  ).toEqual([]);
});

test('a public recipe that sets the CSS property visibility is named', () => {
  const definition = base('visibility');
  definition.recipes.button = {
    base: { visibility: 'hiddn' },
    variants: { access: { private: {}, public: {} } },
    defaultVariants: { access: 'private' },
  };
  expect(refusalOf({ definition }).message).toMatch(
    /at base\.visibility of recipe "button"\.$/,
  );
});

test('a private recipe gives no property in a historical mode', () => {
  const [row] = rows(PRIVATE).filter(({ options }) => options != null);
  const [{ context, message }] = refusalOf(row).diagnostics;
  expect(Object.keys(context).sort()).toEqual(
    ['conditionPath', 'entity', 'field', 'path', 'styleResolution'].filter(
      (key) => key in context,
    ),
  );
  expect(message).not.toContain('flex');
});

// The agent and the hosts add no refusal of their own, so each fault is given
// once there, and the ways of saying "private" take turns.
const turns = Object.values(
  rows().reduce((all, row) => {
    (all[row.says] ??= []).push(row);
    return all;
  }, {}),
);
const oneOfEach = turns[0].map(
  (_, index) => turns[index % turns.length][index],
);

test('only a whole digest or identifier is left out of the search', () => {
  const digest = `${'0123456789'.repeat(5)}c0ffee01`.padEnd(64, 'a');
  const id = '01c0ffee-0000-4000-8000-000000000000';
  expect(leaksIn(`{"rev":"sha256:${digest}","id":"${id}"}`)).toBe(false);
  for (const text of [
    VALUE,
    `${digest} ${VALUE}`,
    `"${id}","${VALUE.slice(1)}"`,
    digest.slice(1),
    `${digest}0`,
    `x${id}`,
  ])
    expect([text, leaksIn(text)]).toEqual([text, true]);
});

test('check and records.read of an agent that may only consult hold neither', async () => {
  const project = await openAgentProject();
  const leaks = [];
  let refused = 0;
  try {
    for (const row of oneOfEach) {
      if (row.options != null) continue;
      try {
        await project.session.applyChanges({
          ...emptyMutation(await project.revision()),
          definition: row.definition,
        });
      } catch (error) {
        // The ingress refuses it before a revision exists.
        expect(error.diagnostics).toMatchObject([
          { code: 'PMS_INVALID_DEFINITION' },
        ]);
        if (LEAK.test(textOf(error))) leaks.push(labelOf(row));
        continue;
      }
      const rev = await project.revision();
      const check = await project.dispatch(
        'check',
        { rev },
        { view: 'detail' },
      );
      const { document } = check.result;
      if (refusalOf(row) == null) continue;
      expect(document.ok).toBe(false);
      expect(document.diagnosticsTotal).toBeGreaterThan(0);
      refused += 1;
      const answers = [check, await project.dispatch('check', { rev })];
      for (let index = 0; index < document.diagnosticsTotal; index++)
        answers.push(
          await readRecord(
            project.dispatch,
            rev,
            { kind: 'diagnostic', index },
            262144,
            'detail',
          ),
        );
      if (leaksIn(JSON.stringify(answers))) leaks.push(labelOf(row));
    }
  } finally {
    await project.close();
  }
  expect(leaks).toEqual([]);
  expect(refused).toBeGreaterThan(1150);
}, 300_000);

test('the error of the Vite, Next and Rsbuild hosts holds neither', () => {
  // The first fault that gives each set of rules, in each family.
  const byRules = new Map();
  for (const row of rows(PRIVATE)) {
    const error = row.options == null ? refusalOf(row) : null;
    if (error == null) continue;
    const rules = [...new Set(error.diagnostics.map(({ rule }) => rule))];
    const key = `${row.family} ${rules.sort().join(' ')}`;
    if (!byRules.has(key))
      byRules.set(key, [`${row.family}: ${row.fault}`, error.diagnostics]);
  }
  const chosen = new Map(byRules.values());
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-private-'));
  const output = path.join(directory, 'answers.json');
  let answers;
  try {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [
        path.join(__dirname, 'private-refusals-hosts.mjs'),
        output,
        JSON.stringify([...chosen.keys()]),
      ],
      { encoding: 'utf8', maxBuffer: 2 ** 28, timeout: 280_000 },
    );
    if (status !== 0) throw new Error(stderr);
    expect(leaksIn(stdout + stderr)).toBe(false);
    answers = JSON.parse(fs.readFileSync(output, 'utf8'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  for (const host of ['vite', 'rsbuild', 'next']) {
    const [valid, ...others] = answers.filter((answer) => answer.host === host);
    expect(valid).toMatchObject({ row: 'valid: ', failed: false });
    expect(others.map(({ row }) => row).sort()).toEqual(
      [...chosen.keys()].sort(),
    );
    for (const { row, failed, text } of others) {
      // The host refuses for the fault of the row, in the words of the compiler.
      const said = chosen
        .get(row)
        .every(({ code, message }) => text.includes(`${code}: ${message}`));
      expect({ host, row, failed, said, leaks: leaksIn(text) }).toEqual({
        host,
        row,
        failed: true,
        said: true,
        leaks: false,
      });
    }
  }
}, 300_000);
