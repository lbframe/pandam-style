/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createProjectSession } from '@pandamstyle/compiler';
import { EXIT_STATUS } from '../../packages/agent/src/cli.js';
import { INVOCATION_OPTIONS } from '../../packages/agent/src/invocation.js';
import {
  PACKAGE,
  readSource,
  syncAgentResources,
} from './build-agent-resources.mjs';
import { checkDocumentation } from './check-documentation.mjs';
import { linksOf, RESOURCES } from './resources.mjs';
import { WORKFLOWS } from './workflows.mjs';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const OTHERS = ['compiler', 'core', 'next', 'rsbuild', 'vite'];
const SKILL = 'skills/pandamstyle/SKILL.md';
const CLI = 'docs/reference/agent-cli.md';
const CARD = 'docs/agent-use.md';
const DEFINITION = 'docs/reference/definition-format.md';
const PROPERTY_VALUES = 'docs/reference/property-values.md';

let files;
let readmes;
let reference;
before(async () => {
  files = await syncAgentResources(PACKAGE, { check: true });
  for (const file of ['README.md', 'reference/operations.json'])
    files.set(file, await readFile(join(PACKAGE, file), 'utf8'));
  reference = JSON.parse(files.get('reference/operations.json'));
  readmes = new Map();
  for (const name of OTHERS)
    readmes.set(
      `@pandamstyle/${name}/README.md`,
      await readSource(`packages/${name}/README.md`),
    );
});

test('every link, command, input, example and term of the packed pages holds', async (t) => {
  const { problems, counts } = await checkDocumentation({
    files,
    readmes,
    reference,
    cwd,
  });
  assert.deepEqual(problems, []);
  // A pattern that stops matching would check nothing.
  for (const [kind, count] of Object.entries(counts))
    assert(count > 0, `no ${kind} was checked`);
  t.diagnostic(JSON.stringify(counts));
});

/** Each class of wrong text, with the refusal that names it. */
const WRONG = {
  'a command that does not exist': {
    file: 'docs/agent-repair.md',
    from: 'pandamstyle-agent repair.propose',
    to: 'pandamstyle-agent repair.guess',
    refusal: /repair\.guess is not an implemented operation/,
  },
  'an option that does not exist': {
    file: CARD,
    from: 'pandamstyle-agent check --owner standalone',
    to: 'pandamstyle-agent check --holder standalone',
    refusal: /the CLI refuses this: schema-additional-properties/,
  },
  'a grant that the command does not take': {
    file: 'docs/agent-install.md',
    from: '--grant mutate-sources',
    to: '--grant simulate',
    refusal: /the CLI refuses this: schema-enum/,
  },
  'a binary that no package has': {
    file: CLI,
    from: 'node_modules/.bin/pandamstyle-agent check',
    to: 'node_modules/.bin/pandamstyle check',
    refusal: /pandamstyle is not a binary of the packages/,
  },
  'a binary in a text that no package has': {
    file: CLI,
    from: '`../../node_modules/.bin/pandamstyle-agent`',
    to: '`../../node_modules/.bin/pandamstyle`',
    refusal: /pandamstyle is not a binary of the packages/,
  },
  'a command without its directory': {
    file: CLI,
    from: 'node_modules/.bin/pandamstyle-agent check',
    to: 'pandamstyle-agent check',
    refusal: /pandamstyle-agent needs node_modules\/\.bin\/ before it/,
  },
  'npx in a command': {
    file: CLI,
    from: 'node_modules/.bin/pandamstyle-agent check',
    to: 'npx --no-install pandamstyle-agent check',
    refusal: /npx can ask a registry/,
  },
  'npx in a text': {
    file: SKILL,
    from: 'Select it by its name',
    to: 'Select it with npx by its name',
    refusal: /npx can ask a registry/,
  },
  'npx in a client configuration': {
    file: 'README.md',
    from: '"command": "node_modules/.bin/pandamstyle-agent-mcp"',
    to: '"command": "npx"',
    refusal: /npx can ask a registry/,
  },
  'a package of another version': {
    file: 'docs/agent-install.md',
    from: '@pandamstyle/core@0.1.0-alpha.3',
    to: '@pandamstyle/core@0.0.9',
    refusal: /names another version/,
  },
  'a launch that the MCP server refuses': {
    file: 'README.md',
    from: '"--project", "."',
    to: '"--port", "80"',
    refusal: /the server refuses this launch/,
  },
  'an input with an unknown field': {
    file: 'docs/agent-migration.md',
    from: '"fromVersion": "none"',
    to: '"from": "none"',
    refusal: /migration\.plan refuses the input: fromVersion required/,
  },
  'an input of a command with a wrong value': {
    file: CLI,
    from: '"kinds":["token"]',
    to: '"kinds":["tokens"]',
    refusal: /query refuses the input: filter\.kinds\.0 enum/,
  },
  'a JSON example without a mark': {
    file: 'docs/agent-extend.md',
    from: '```json input:extend.request',
    to: '```json',
    refusal: /a JSON example needs a mark/,
  },
  'an input with the mark of a form': {
    file: 'docs/agent-extend.md',
    from: '```json input:extend.request',
    to: '```json form',
    // The placeholders of `rev` are strings, so only the mark is wrong.
    refusal: /it is the input of an operation, not a form/,
  },
  'a report that a declared check could not give': {
    file: 'docs/reference/compiler-api.md',
    from: '"verdict": "pass"',
    to: '"verdict": "green"',
    refusal: /check-report\): verdict enum/,
  },
  'a file of the package of components with another language': {
    file: 'docs/reference/component-packages.md',
    from: '```js file:design/tokens.js',
    to: '```jsx file:design/tokens.js',
    refusal: /the file has another language/,
  },
  'the mark of a file on another page': {
    file: 'docs/reference/packages.md',
    from: '```js package',
    to: '```js file:design/tokens.js',
    refusal: /unknown mark file:design\/tokens\.js/,
  },
  'another form of a placeholder': {
    file: 'docs/agent-recover.md',
    from: '<from migration.plan>',
    to: '<PLAN_ID>',
    refusal: /<PLAN_ID> is no placeholder/,
  },
  'a page that does not compile': {
    file: CARD,
    from: "gap: token('spacing.md')",
    to: "gap: token('spacing.huge')",
    refusal: /the compiler answers PMS_UNKNOWN_TOKEN/,
  },
  'a page that gives another diagnostic than its mark': {
    file: 'docs/agent-repair.md',
    from: "note: { color: '#172033' }",
    to: "note: { paint: '#172033' }",
    refusal: /the compiler answers PMS_UNSUPPORTED_PROPERTY/,
  },
  'a wrong example that compiles': {
    file: 'docs/agent-repair.md',
    from: "note: { color: '#172033' }",
    to: "note: { display: 'grid' }",
    refusal: /the compiler answers no error/,
  },
  'a definition that does not compile': {
    file: PROPERTY_VALUES,
    from: 'opacity: { values: [0, 0.8, 1] }',
    to: "opacity: { values: ['some'] }",
    refusal: /the compiler answers PMS_INVALID_PROPERTY_DOMAIN/,
  },
  'an example that selects a resource its entry shuts out': {
    file: PROPERTY_VALUES,
    from: 'resources: {\n  pulse:',
    to: "propertyDomains: { filter: { values: ['none'] } },\nresources: {\n  soft: { kind: 'filter', value: [{ blur: '1px' }] },\n  set: { kind: 'declarations', value: { filter: ['$resource', 'soft'] } },\n  pulse:",
    refusal: /the compiler answers PMS_INVALID_RESOURCE/,
  },
  'an example that uses `none` without its approval': {
    file: PROPERTY_VALUES,
    from: "propertyDomains: { transform: { values: ['none'], tokens: ['transforms'] } },",
    to: '',
    refusal: /the compiler answers PMS_FORBIDDEN_VALUE/,
  },
  'a host option that the adapter refuses': {
    file: 'docs/agent-migration.md',
    from: "'consult', 'simulate', 'mutate-sources'",
    to: "'consult', 'mutate-sources'",
    refusal: /fragment:host\)/,
  },
  'a fragment without its mark': {
    file: PROPERTY_VALUES,
    from: '```js fragment:definition',
    to: '```js',
    refusal: /it is not complete and has no mark/,
  },
  'a complete example with the mark of a fragment': {
    file: DEFINITION,
    from: "```js\nimport { token } from '@pandamstyle/compiler/config';",
    to: "```js fragment:definition\nimport { token } from '@pandamstyle/compiler/config';",
    refusal: /the example definition is missing/,
  },
  'a complete page with the mark of a fragment': {
    file: CARD,
    from: '```jsx\nimport { create,',
    to: '```jsx fragment:page\nimport { create,',
    refusal: /it is complete and has the mark of a fragment/,
  },
  'an example with the mark of a package': {
    file: CARD,
    from: '```jsx\nimport { create,',
    to: '```jsx package\nimport { create,',
    refusal: /it is no package and names none/,
  },
  'an example without a language': {
    file: CLI,
    from: '```sh',
    to: '```',
    refusal: /an example needs a language/,
  },
  'a broken link': {
    file: SKILL,
    from: '../../docs/agent-use.md',
    to: '../../docs/agent-build.md',
    refusal: /broken link \.\.\/\.\.\/docs\/agent-build\.md/,
  },
  'a link to a heading that is gone': {
    file: 'docs/agent-repair.md',
    from: 'compiler-api.md#repair-proposals',
    to: 'compiler-api.md#proposals',
    refusal: /no heading for reference\/compiler-api\.md#proposals/,
  },
  'a link to a branch': {
    file: 'README.md',
    from: '(docs/reference/README.md)',
    to: '(https://github.com/lbframe/pandam-style/blob/main/docs/reference/README.md)',
    refusal: /leads to another version/,
  },
  'an operation in a text': {
    file: 'docs/agent-audit.md',
    from: '`audit.materialize` writes',
    to: '`audit.save` writes',
    refusal: /audit\.save is not an implemented operation/,
  },
  'a diagnostic code in a text': {
    file: 'docs/agent-repair.md',
    from: '`PMS_UNKNOWN_CONDITION`',
    to: '`PMS_ABSENT_CONDITION`',
    refusal: /unknown diagnostic code PMS_ABSENT_CONDITION/,
  },
  'a reason in a text': {
    file: 'docs/agent-migration.md',
    from: '`unknown-plan`',
    to: '`expired-plan`',
    refusal: /unknown term expired-plan/,
  },
};

const refuses = ([name, { file, from, to, refusal }]) =>
  test(`refuses ${name}`, async () => {
    const text = files.get(file);
    assert(text.includes(from), 'the page has no such text');
    const { problems } = await checkDocumentation({
      files: new Map(files).set(file, text.replace(from, to)),
      readmes,
      reference,
      cwd,
      only: file,
    });
    assert(
      problems.some((problem) => refusal.test(problem)),
      `accepted, with these problems:\n${problems.join('\n')}`,
    );
  });
Object.entries(WRONG).forEach(refuses);

/** The diagnostic codes and the rules of a project with these files under src. */
async function compiled(t, definition, sources) {
  const rootDir = await mkdtemp(join(tmpdir(), 'pms-doc-facts-'));
  t.after(() => rm(rootDir, { recursive: true, force: true }));
  await mkdir(join(rootDir, 'src'));
  for (const [file, text] of Object.entries(sources))
    await writeFile(join(rootDir, 'src', file), text);
  const session = createProjectSession({
    rootDir,
    definition: { systemId: 'doc-facts@1', ...definition },
    roots: ['src'],
  });
  t.after(() => session.close());
  const { revision } = await session.initialize();
  const { ok, diagnostics } = await session.validate(revision);
  if (!ok) return { codes: diagnostics.map(({ code }) => code), rules: [] };
  await session.compile(revision);
  const css = await readFile(join(rootDir, '.pandamstyle/styles.css'), 'utf8');
  return { codes: [], rules: css.split('\n') };
}

const GENERATED = '../.pandamstyle/design.pandamstyle.js';

test('a style of another file is refused, and a component of it is not', async (t) => {
  const own = `import { create, props } from '${GENERATED}';
export const styles = create({ band: { display: 'flex' } });
export const Band = () => <div {...props(styles.band)} />;\n`;
  const page = (body) => ({
    'band.jsx': own,
    'page.jsx': `import { props } from '${GENERATED}';
import { Band, styles } from './band.jsx';
export const Page = () => ${body};\n`,
  });
  const other = await compiled(t, {}, page('<p {...props(styles.band)} />'));
  assert.deepEqual([...new Set(other.codes)], ['PMS_UNVERIFIED_PROPS_SOURCE']);
  const component = await compiled(t, {}, page('<Band />'));
  assert.deepEqual(component.codes, []);
});

test('the conditions have the order that the page states', async (t) => {
  /** The conditions from the lightest to the heaviest rule. */
  const order = async (conditions, values = {}) => {
    const names = Object.fromEntries(
      conditions.map((text, index) => [`c${index}`, text]),
    );
    // Written from the heaviest: the place in the map must not matter.
    const arms = Object.keys(names)
      .reverse()
      .map((name) => `${name}: '${values[names[name]] ?? '16px'}'`);
    const { codes, rules } = await compiled(
      t,
      { conditions: names },
      {
        'page.jsx': `import { create, props } from '${GENERATED}';
const styles = create({ box: { width: { ${arms.join(', ')} } } });
export const page = props(styles.box);\n`,
      },
    );
    assert.deepEqual(codes, []);
    const place = (text) => {
      const index = rules.findIndex(
        (rule) => rule.includes('{width:') && rule.includes(text),
      );
      assert(index >= 0, `no rule has ${text}`);
      return index;
    };
    return [...conditions].sort((one, two) => place(one) - place(two));
  };

  const section = files
    .get(PROPERTY_VALUES)
    .split('### Order of conditions')[1]
    .split('### ')[0];
  const pseudoClasses = [
    ...section
      .slice(
        section.indexOf('Common pseudo-classes'),
        section.indexOf('So `disabled`'),
      )
      .matchAll(/`(:[a-z-]+)`/g),
  ].map(([, name]) => name);
  assert.equal(pseudoClasses.length, 8);
  const stated = [
    '@supports (display: grid)',
    ...pseudoClasses,
    '@media (forced-colors: active)',
    '@container (min-width: 20rem)',
    '[aria-disabled="true"]',
    '::before',
  ];
  assert.deepEqual(await order(stated), stated);
  for (const widths of [
    ['@media (min-width: 480px)', '@media (min-width: 768px)'],
    ['@media (max-width: 768px)', '@media (max-width: 480px)'],
    ['@media (min-width: 9rem)', '@media (min-width: 30rem)'],
    ['@media (max-width: 30em)', '@media (max-width: 9rem)'],
    ['@media (min-width: 60rem)', '@media (max-width: 30rem)'],
    ['@media (width >= 48rem)', '@media (width > 48rem)'],
    ['@media (min-width: 60rem)', '@media (9rem <= width <= 48rem)'],
    ['@media (9rem <= width <= 48rem)', '@media (30rem <= width <= 48rem)'],
    ['@media (30rem <= width <= 60rem)', '@media (30rem <= width <= 48rem)'],
    ['@media (min-width: 30rem)', '@media (min-width: 768px)'],
    ['@media (min-width: 768px)', '@media (prefers-contrast: more)'],
    ['@media (min-width: 48rem)', '@media (prefers-contrast: more)'],
    ['@media (200px <= width <= 768px)', '@media (480px <= width <= 600px)'],
    ['@media not (max-width: 480px)', '@media not (max-width: 768px)'],
    ['@media (min-width: 30rem), print', '@media (min-width: 48rem), print'],
    ['@media (min-width: 30cm)', '@media (min-width: 9cm)'],
    ['@media (min-height: 48rem)', '@media (orientation: portrait)'],
    ['@media (prefers-contrast: more)', '@media (forced-colors: active)'],
    ['@media (forced-colors: active)', '@media print'],
    ['[data-a]', '[data-b]'],
    [':hover:not(:disabled)', ':active:not(:disabled)'],
    [':focus:has(:disabled)', ':is(:hover, :active)'],
    ['@container (min-width: 20rem)', '@container (min-width: 40rem)'],
    ['@container (min-height: 40rem)', '@container (min-width: 20rem)'],
    ['@supports (display: flex)', '@supports (display: grid)'],
  ])
    for (const [one, two] of [
      ['20px', '24px'],
      ['24px', '20px'],
    ])
      assert.deepEqual(
        await order(widths, { [widths[0]]: one, [widths[1]]: two }),
        widths,
      );
});

test('a definition reports its errors in the stages that the page states', async (t) => {
  const stages = [
    { tokens: { colors: { ink: { value: 'var(--ink)' } } } },
    { themes: { dark: { tokens: { colors: { no: { value: 'red' } } } } } },
    { propertyDomains: { width: { values: ['wide'] } } },
    { resources: { shell: { kind: 'tracks', value: [] } } },
    { recipes: { key: { base: { width: 'wide' } } } },
  ];
  const page = {
    'page.jsx': `import { create } from '${GENERATED}';
export const styles = create({ box: { colour: 'red' } });\n`,
  };
  const seen = [];
  for (let first = 0; first <= stages.length; first += 1) {
    const { codes } = await compiled(
      t,
      Object.assign({}, ...stages.slice(first)),
      page,
    );
    seen.push([...new Set(codes)].join());
  }
  assert.deepEqual(seen, [
    'PMS_FORBIDDEN_VALUE',
    'PMS_UNKNOWN_TOKEN',
    'PMS_INVALID_PROPERTY_DOMAIN',
    'PMS_INVALID_RESOURCE',
    'PMS_FORBIDDEN_VALUE',
    'PMS_UNSUPPORTED_PROPERTY',
  ]);
});

test('a schema that changed makes the examples stale', async () => {
  const changed = structuredClone(reference);
  const inputOf = (name) =>
    changed.operations.find((entry) => entry.name === name).input;
  inputOf('repair.apply').required.push('confirm');
  inputOf('repair.apply').properties.confirm = { type: 'boolean' };
  delete inputOf('migration.plan').properties.gaps;
  changed.operations = changed.operations.filter(
    ({ name }) => name !== 'measurement.collect',
  );
  const { problems } = await checkDocumentation({
    files,
    readmes,
    reference: changed,
    cwd,
  });
  for (const refusal of [
    /repair\.apply refuses the input: confirm required/,
    /migration\.plan refuses the input: {2}?additionalProperties/,
    /measurement\.collect is not an implemented operation/,
  ])
    assert(
      problems.some((problem) => refusal.test(problem)),
      `${refusal}\n${problems.join('\n')}`,
    );
});

test('the copies are byte-stable, and --check refuses a changed, missing or additional one', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'pms-resources-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const check = () => syncAgentResources(directory, { check: true });
  await assert.rejects(check, /out of sync/);
  await syncAgentResources(directory, { check: false });
  const copies = await check();
  assert.deepEqual([...copies.keys()].sort(), Object.values(RESOURCES).sort());
  const skill = join(directory, SKILL);
  const text = await readFile(skill, 'utf8');
  await writeFile(skill, `${text}\n`);
  await assert.rejects(check, /out of sync: skills\/pandamstyle\/SKILL\.md\./);
  await rm(skill);
  await assert.rejects(check, /out of sync: skills\/pandamstyle\/SKILL\.md\./);
  await writeFile(skill, text);
  const old = join(directory, 'docs/agent-old.md');
  await writeFile(old, 'A guide of an earlier version.\n');
  await assert.rejects(check, /out of sync: docs\/agent-old\.md\./);
  await syncAgentResources(directory, { check: false });
  await assert.rejects(readFile(old), { code: 'ENOENT' });
  await check();

  const linked = (link) =>
    syncAgentResources(directory, {
      check: true,
      read: async (file) =>
        (await readSource(file)) + (file === CARD ? `\n[more](${link})\n` : ''),
    });
  await assert.rejects(
    linked('ARCHITECTURE.md'),
    /leaves the packed resources/,
  );
  await assert.rejects(linked('agent-repair.md#absent'), /no heading/);
  await assert.rejects(
    linked('reference/property-values.md#absent'),
    /no heading for reference\/property-values.md#absent/,
  );
});

/**
 * The most bytes of the page for a component and of the page for the author of a
 * definition. Each later turn of a session sends a page again.
 */
const BOUNDS = {
  [CARD]: 3000,
  [DEFINITION]: 9000,
};
const sizeProblems = (pages) =>
  Object.entries(BOUNDS).flatMap(([file, bound]) => {
    const size = Buffer.byteLength(pages.get(file));
    return size <= bound
      ? []
      : [
          `${file} has ${size} bytes, ${size - bound} over its bound of ${bound}. ` +
            'Remove a repetition or a rule that a diagnostic gives, or move a fact ' +
            'to the page that owns it. Do not drop a rule or raise the bound.',
        ];
  });

test('the pages that agents read most stay short', () => {
  assert.deepEqual(sizeProblems(files), []);
  const total = Object.values(BOUNDS).reduce((sum, bound) => sum + bound, 0);
  assert(total <= 12000, `the bounds allow ${total} bytes together`);
  for (const [file, bound] of Object.entries(BOUNDS)) {
    // Two bytes each: the bound counts bytes, not characters.
    const long = new Map(files).set(file, 'é'.repeat(bound / 2 + 1));
    const [problem, ...others] = sizeProblems(long);
    assert(problem?.startsWith(`${file} has ${bound + 2} bytes, 2 over`), file);
    assert.deepEqual(others, []);
  }
});

test('the entry point sends a component to its page alone, and each other intent to one guide and one workflow', () => {
  const skill = files.get(SKILL);
  const [, build] = skill.split(/^## /m);
  assert.match(build, /^Build or change a page or a component\n/);
  assert.deepEqual(linksOf(build), [`../../${CARD}`]);
  assert(linksOf(files.get('README.md')).includes(CARD));
  const rows = [
    ...skill.matchAll(/^\|[^|]+\| \[[^\]]+\]\(([^)]+)\) \| `([a-z]+)` \|$/gm),
  ].map(([, guide, workflow]) => [workflow, guide.replace('../../', '')]);
  assert.deepEqual(
    rows.sort(),
    WORKFLOWS.filter(({ guide }) => guide !== CARD)
      .map(({ name, guide }) => [name, RESOURCES[guide]])
      .sort(),
  );
  assert(Buffer.byteLength(skill) < 4096, 'the entry point is short');
  assert(linksOf(files.get('README.md')).includes(SKILL));
  for (const [file, text] of [...files, ...readmes]) {
    if (!file.endsWith('.md')) continue;
    assert.doesNotMatch(text, /your coding agent/i, file);
    // One page has the command that reads the file, and the skill repeats it.
    if (![CLI, SKILL].includes(file))
      assert.doesNotMatch(text, /readFileSync/, file);
  }
});

test('the CLI reference has every option and every exit status', () => {
  const page = files.get(CLI);
  assert.deepEqual(
    [...page.matchAll(/^\| `--([a-z-]+)` \|/gm)].map(([, name]) => name).sort(),
    Object.keys(INVOCATION_OPTIONS).sort(),
  );
  const statuses = Object.fromEntries(
    [...page.matchAll(/^\| (\d+) \| `([a-z-]+)`/gm)].map(
      ([, status, outcome]) => [outcome, Number(status)],
    ),
  );
  assert.deepEqual(statuses, { ...EXIT_STATUS });
});
