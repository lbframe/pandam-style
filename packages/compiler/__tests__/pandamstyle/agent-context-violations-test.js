/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// One session identity for every definition, so whole responses are comparable.
jest.mock('node:crypto', () => ({
  ...jest.requireActual('node:crypto'),
  randomUUID: () => 'f3dc2431-493d-4700-998d-74b476fe2ccb',
}));

const { emptyMutation, follow, readReferenced } = require('./agent-helpers');
const { assertPage, walk } = require('./agent-context-support');
const { openDiscoveryFixture } = require('./discovery-fixture');

const imports =
  "import { create, token, recipes, patterns, props } from '../generated/design.pandamstyle';\n";
const box = (value) =>
  `export const styles = create({ box: { padding: ${value} } });`;
// Every form by which a page references a token or a recipe.
const FORMS = [
  [
    'hoisted token',
    `export const hidden = token('spacing.probe');\n${box("token('spacing.sm')")}`,
  ],
  [
    'hoisted token used by a style',
    `const hidden = token('spacing.probe');\n${box('hidden')}`,
  ],
  ['unused hoisted token', "const hidden = token('spacing.probe');"],
  ['direct token', box("token('spacing.probe')")],
  [
    'token under a condition',
    box("{ base: token('spacing.sm'), wide: token('spacing.probe') }"),
  ],
  [
    'token in another category',
    "export const styles = create({ box: { color: token('spacing.probe') } });",
  ],
  [
    'pattern parameter',
    "export const layout = patterns.stack({ gap: token('spacing.probe') });",
  ],
  ['recipe call', 'export const styles = recipes.probe();'],
  [
    'recipe call with a variant',
    "export const styles = recipes.probe({ tone: 'loud' });",
  ],
  ['recipe slot', 'export const styles = recipes.probe().root;'],
  [
    'recipe held in a binding',
    'const probe = recipes.probe();\nexport const styles = props(probe.root);',
  ],
  ['quoted recipe name', "export const styles = recipes['probe']();"],
];
// The compiler resolves none of these, whatever the design system declares.
const UNRESOLVED_FORMS = [
  ['optional recipe call', 'export const styles = recipes.probe?.();'],
  [
    'destructured recipe',
    'const { probe } = recipes;\nexport const styles = probe();',
  ],
  ['uncalled recipe', 'export const probe = recipes.probe;'],
];

const PAGE = 'src/page.js';
const LONG = `src/${'long-directory-name/'.repeat(48)}page.js`;
const file = (name) => ({ kind: 'file', file: name });
const index = (value) => ({ kind: 'index', index: value });
const address = (value) => ({ kind: 'address', address: value });
const small = address({ token: 'spacing.sm' });
const region = (name, start, end) => ({
  file: file(name),
  start: { line: start },
  end: { line: end },
});

function definition(visibility, extra = {}) {
  return {
    systemId: 'context-violations',
    conditions: { wide: '@media (min-width: 800px)' },
    tokens: {
      spacing: {
        sm: { value: '4px' },
        ...(visibility ? { probe: { value: '9px', visibility } } : {}),
      },
      ...extra,
    },
    ...(visibility
      ? {
          recipes: {
            probe: {
              visibility,
              slots: ['root'],
              base: { root: { display: 'block' } },
              variants: { tone: { loud: { root: { display: 'grid' } } } },
            },
          },
        }
      : {}),
  };
}

const open = (system, sources) =>
  openDiscoveryFixture(system, sources, { projectId: 'context-violations' });

async function withProject(system, sources, run) {
  const project = await open(system, sources);
  try {
    const rev = await project.revision();
    const checked = await project.dispatch(
      'check',
      { rev },
      { view: 'detail' },
    );
    return await run({
      project,
      rev,
      diagnostics: checked.result.document.diagnostics,
      context: (task, extra = {}, options = {}) =>
        project.dispatch(
          'context',
          { rev, task, budget: { bytes: 100000 }, ...extra },
          options,
        ),
    });
  } finally {
    await project.close();
  }
}

/** Every byte a caller gets from one request: each page and each read. */
async function transcript(project, first) {
  const seen = [first];
  const dispatch = async (...args) => {
    const response = await project.dispatch(...args);
    seen.push(response);
    return response;
  };
  const { records, pages } = await walk({ dispatch }, first);
  return { records, pages, bytes: JSON.stringify(seen) };
}

/** What a page that references `probe` shows, through each kind of task. */
const observe = (visibility, source, name = PAGE) =>
  withProject(
    definition(visibility),
    {
      [name.slice('src/'.length)]:
        (name === PAGE
          ? imports
          : imports.replace('..', '../'.repeat(49) + '.')) + source,
    },
    async ({ project, context, diagnostics }) => {
      const answers = {};
      for (const [task, input] of [
        ['file', { files: [file(name)] }],
        ['region', { regions: [region(name, 1, 9)] }],
        ['diagnostic', { diagnostics: [index(0)] }],
        ['entity', { entities: [small] }],
      ])
        for (const bytes of [1024, 2097152]) {
          const first = await context(input, {
            level: 'examples',
            budget: { bytes },
          });
          answers[`${task} ${bytes}`] =
            first.outcome === 'success'
              ? await transcript(project, first)
              : { failure: first.failure.reason, bytes: JSON.stringify(first) };
        }
      return { diagnostics, answers };
    },
  );

const positions = ({ diagnostics }) =>
  diagnostics.map(({ severity, source }) => [severity, source]);

describe('a private id and an absent one fail alike', () => {
  test.each(FORMS)('through a %s', async (_, source) => {
    const hidden = await observe('private', source);
    const absent = await observe(null, source);
    // The precondition of every diagnostic-derived fact (AG-05.1 §5.3).
    expect(positions(hidden)).toHaveLength(1);
    expect(positions(hidden)[0][0]).toBe('error');
    expect(positions(hidden)).toEqual(positions(absent));

    for (const [name, answer] of Object.entries(hidden.answers)) {
      const { bytes, records, pages } = answer;
      expect(bytes).toBe(absent.answers[name].bytes);
      expect(bytes).not.toMatch(
        /probe|PMS_TOKEN_NOT_PUBLIC|PMS_UNKNOWN_TOKEN|visibility/,
      );
      const stubs = records.filter(({ section }) => section === 'violation');
      expect(stubs).toHaveLength(name.startsWith('entity') ? 0 : 1);
      expect(pages[0].summary.violations).toEqual({
        state: 'listed',
        total: 1,
        errors: 1,
        inScope: stubs.length,
      });
    }
  });

  test.each(UNRESOLVED_FORMS)(
    'and neither is diagnosed through an %s',
    async (_, source) => {
      const hidden = await observe('private', source);
      const absent = await observe(null, source);
      const visible = await observe('public', source);
      for (const { diagnostics } of [hidden, absent, visible])
        expect(diagnostics).toEqual([]);
      for (const name of Object.keys(hidden.answers))
        expect(hidden.answers[name].bytes).toBe(absent.answers[name].bytes);
      expect(hidden.answers['diagnostic 1024'].failure).toBe(
        'index-out-of-range',
      );
    },
  );

  test('and a withheld violation reads the same, while a public id has none', async () => {
    const [, source] = FORMS[0];
    const hidden = await observe('private', source, LONG);
    const absent = await observe(null, source, LONG);
    const narrow = hidden.answers['file 1024'];
    expect(narrow.pages[0].page.withheld[0].address).toMatchObject({
      kind: 'context-item',
      section: 'violation',
    });
    expect(narrow.pages[0].summary).toMatchObject({
      essential: { state: 'split', total: 1, returned: 0, withheld: 1 },
      next: 'read-withheld',
    });
    expect(narrow.records[0].body.file).toBe(LONG);
    expect(narrow.bytes).toBe(absent.answers['file 1024'].bytes);

    const visible = await observe('public', source, LONG);
    expect(visible.diagnostics).toEqual([]);
    expect(visible.answers['diagnostic 1024'].failure).toBe(
      'index-out-of-range',
    );
    const { summary } = visible.answers['file 1024'].pages[0];
    expect(summary.violations).toEqual({
      state: 'listed',
      total: 0,
      errors: 0,
      inScope: 0,
    });
    expect(summary.sections.violation).toMatchObject({ total: 0, bytes: 0 });
  });
});

test('a diagnostic of the definition is not counted, since a private token can cause it', async () => {
  const answers = [];
  for (const declared of [true, false]) {
    const probe = {
      value: 'color(display-p3-linear 0.1 0.2 0.9)',
      visibility: 'private',
    };
    const colors = { ink: { value: '#111111' }, ...(declared && { probe }) };
    await withProject(
      definition(null, { colors }),
      { 'page.js': imports + box("token('spacing.sm')") },
      async ({ project, context, diagnostics }) => {
        // `check` tells the two definitions apart. A context must not.
        expect(diagnostics.map(({ severity }) => severity)).toEqual(
          declared ? ['warning'] : [],
        );
        const seen = [];
        for (const task of [{ entities: [small] }, { files: [file(PAGE)] }])
          seen.push((await transcript(project, await context(task))).bytes);
        answers.push(seen);
        if (!declared) return;
        // The caller read this index from `check`, so naming it is answered.
        const named = assertPage(await context({ diagnostics: [index(0)] }));
        expect(named.page.records[0].body).toEqual({
          index: 0,
          severity: 'warning',
        });
      },
    );
  }
  expect(answers[0]).toEqual(answers[1]);
});

test('a numeric token refusal is located in context and incompatible in property queries', async () => {
  const system = {
    ...definition('public'),
    themes: {
      dark: { tokens: { spacing: { probe: { value: '-4px' } } } },
    },
  };
  const source = `${imports}export const styles = create({
  box: {
    _wide: {
      paddingTop: token('spacing.probe'),
    },
  },
});`;
  await withProject(
    system,
    { 'page.js': source },
    async ({ project, rev, context, diagnostics }) => {
      expect(diagnostics).toMatchObject([
        {
          code: 'PMS_FORBIDDEN_VALUE',
          context: { reason: 'token-value-out-of-domain' },
          source: { file: PAGE, line: 5, column: 19 },
        },
      ]);
      const scoped = assertPage(await context({ diagnostics: [index(0)] }));
      expect(scoped.page.records[0].body).toEqual({
        index: 0,
        severity: 'error',
        file: PAGE,
        line: 5,
        column: 19,
      });

      const query = async (revid, show) =>
        (
          await project.dispatch('query', {
            rev: revid,
            filter: { kinds: ['token'], property: { key: 'paddingTop', show } },
          })
        ).result.page.records;
      expect(
        (await query(rev, 'compatible')).map(({ entity }) => entity),
      ).toEqual([{ token: 'spacing.sm' }]);
      expect(await query(rev, 'all')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            entity: { token: 'spacing.probe' },
            status: expect.objectContaining({ compatibility: 'incompatible' }),
            why: expect.arrayContaining([
              expect.objectContaining({
                via: 'filter.property',
                reason: 'token-value-out-of-domain',
              }),
            ]),
          }),
        ]),
      );
      const repaired = {
        ...system,
        themes: { dark: { tokens: { spacing: { probe: { value: '4px' } } } } },
      };
      const { revision } = await project.session.applyChanges({
        ...emptyMutation(rev),
        definition: repaired,
      });
      expect((await project.session.validate(revision)).ok).toBe(true);
      expect(
        (await query(revision, 'compatible')).map(({ entity }) => entity),
      ).toEqual(expect.arrayContaining([{ token: 'spacing.probe' }]));
    },
  );
});

/** A page whose one error is on `line`. */
const broken = (line) =>
  `${imports}${'\n'.repeat(line - 2)}${box("token('spacing.absent')")}`;

test('named, file and region violations are exact projections in a total order', async () => {
  await withProject(
    definition(null),
    {
      'a.js': broken(6),
      'b.js': broken(3),
      'clean.js': imports + box("token('spacing.sm')"),
    },
    async ({ project, rev, context, diagnostics }) => {
      const stubs = diagnostics.map(({ severity, source }, position) => ({
        index: position,
        severity,
        file: source.file,
        line: source.line,
        column: source.column,
      }));
      expect(stubs.map((stub) => [stub.file, stub.line])).toEqual([
        ['src/a.js', 6],
        ['src/b.js', 3],
      ]);
      const a = file('src/a.js');
      for (const [task, expected] of [
        [{ files: [a] }, [[0, 'scope']]],
        [{ files: [file('src/clean.js')] }, []],
        [{ regions: [region('src/a.js', 1, 5)] }, []],
        [{ regions: [region('src/a.js', 6, 6)] }, [[0, 'scope']]],
        [{ regions: [region('src/a.js', 7, 9)] }, []],
        [{ entities: [small] }, []],
        [{ diagnostics: [index(1), index(1)] }, [[1, 'diagnostic-input']]],
        [
          { files: [a], diagnostics: [index(1)] },
          [
            [1, 'diagnostic-input'],
            [0, 'scope'],
          ],
        ],
        [{ files: [a], diagnostics: [index(0)] }, [[0, 'diagnostic-input']]],
      ])
        for (const level of ['summary', 'contract', 'examples']) {
          const { page, summary } = assertPage(
            await context(task, { level }, { view: 'detail' }),
          );
          const violations = page.records.filter(
            ({ section }) => section === 'violation',
          );
          // Violations open the list, before every other essential item.
          expect(page.records.slice(0, expected.length)).toEqual(violations);
          expect(violations.map(({ body }) => body)).toEqual(
            expected.map(([position]) => stubs[position]),
          );
          for (const [position, item] of violations.entries())
            expect(item).toMatchObject({
              basis: 'enforced',
              binding: 'revision',
              subject: { diagnostic: expected[position][0] },
              selection: { class: 'essential', via: expected[position][1] },
            });
          expect(summary.violations).toEqual({
            state: 'listed',
            total: 2,
            errors: 2,
            inScope: expected.length,
          });
          expect(summary.inputs.diagnostics).toEqual({
            given: task.diagnostics?.length ?? 0,
          });
        }
      const past = await context({ diagnostics: [index(2)] });
      expect(past.failure.reason).toBe('index-out-of-range');
      const read = (diagnostic, via) =>
        project.dispatch('records.read', {
          rev,
          address: {
            kind: 'context-item',
            section: 'violation',
            subject: { diagnostic },
            selection: { class: 'essential', via },
          },
          page: { offset: 0, limit: 4096 },
        });
      const item = JSON.parse((await read(0, 'scope')).result.chunk);
      expect(item.body).toEqual(stubs[0]);
      for (const [diagnostic, via] of [
        [2, 'scope'],
        [2, 'diagnostic-input'],
        [0, 'always'],
      ])
        expect((await read(diagnostic, via)).failure.reason).toBe(
          'index-out-of-range',
        );
    },
  );
});

test('a tight budget splits the violations of a task and never drops one', async () => {
  const names = Array.from({ length: 32 }, (_, i) => `page${i + 10}.js`);
  await withProject(
    definition(null),
    Object.fromEntries(names.map((name, i) => [name, broken(i + 2)])),
    async ({ project, context, diagnostics }) => {
      expect(diagnostics).toHaveLength(names.length);
      const task = { files: names.map((name) => file(`src/${name}`)) };
      for (const view of ['compact', 'detail'])
        for (const budget of [
          { bytes: 1024 },
          { bytes: 1024, items: 1 },
          { bytes: 100000 },
        ]) {
          const first = await context(task, { budget }, { view });
          const { summary } = first.result;
          expect(summary.violations).toEqual({
            state: 'listed',
            total: 32,
            errors: 32,
            inScope: 32,
          });
          const whole = view === 'detail' && budget.bytes > 1024;
          expect(summary.essential.state).toBe(whole ? 'complete' : 'split');
          expect(summary.next).toBe(whole ? 'none' : 'continue');
          const { records } = await walk(project, first);
          expect(records.slice(0, 32).map(({ body }) => body.index)).toEqual(
            names.map((_, i) => i),
          );
        }
    },
  );
});

test('a context reads the evidence of a revision and never validates it', async () => {
  const project = await open(definition(null), { 'page.js': broken(3) });
  try {
    const rev = await project.revision();
    const input = { rev, budget: { bytes: 100000 } };
    const context = (task) => project.dispatch('context', { ...input, task });
    const { summary } = assertPage(await context({ entities: [small] }));
    expect(summary.violations).toEqual({ state: 'not-validated' });
    expect(summary.sections.violation).toEqual({
      state: 'unavailable',
      reason: 'not-validated',
    });
    for (const task of [
      { diagnostics: [index(0)] },
      { files: [file(PAGE)] },
      { entities: [small], diagnostics: [index(9)] },
    ])
      expect((await context(task)).failure.reason).toBe('not-validated');
    await project.dispatch('check', { rev });
    const listed = assertPage(await context({ entities: [small] })).summary;
    expect(listed.violations).toMatchObject({ state: 'listed', total: 1 });
    // Validation adds evidence. It does not make another list.
    expect(listed.cursor).toBe(summary.cursor);

    const split = await project.dispatch('context', {
      ...input,
      task: { files: [file(PAGE)] },
      budget: { bytes: 1024, items: 1 },
    });
    project.write('page.js', imports + box("token('spacing.sm')"));
    await project.session.applyChanges(emptyMutation(rev));
    expect(
      (await follow(project.dispatch, split.references[0])).failure.reason,
    ).toBe('revision-mismatch');
    const read = await readReferenced(project.dispatch, {
      operation: 'records.read',
      view: 'compact',
      input: {
        rev: await project.revision(),
        address: {
          kind: 'context-item',
          section: 'violation',
          subject: { diagnostic: 0 },
          selection: { class: 'essential', via: 'diagnostic-input' },
        },
        page: { offset: 0, limit: 100 },
      },
    });
    expect(read.response.failure.reason).toBe('not-validated');
  } finally {
    await project.close();
  }
});

// CE-07.3: a value that the cascade cannot hold is refused at each entry.
test('check, context and a property query agree on a refused fallback, list and importance', async () => {
  const system = definition(null);
  system.tokens.spacing.probe = {
    value: ['4px', '-4px'],
    visibility: 'public',
  };
  const refused = [
    ["paddingTop: token('spacing.probe')", 'token-value-out-of-domain'],
    ["display: 'grid !important'", 'important'],
    ["display: 'revert-layer'", 'css-wide-keyword'],
    ["all: 'unset'", undefined],
    ["display: ['block', 'grid']", 'not-in-domain'],
  ];
  const lines = refused.map(
    ([text], at) => `export const s${at} = create({ box: { ${text} } });`,
  );
  await withProject(
    system,
    { 'page.js': imports + lines.join('\n') },
    async ({ project, rev, context, diagnostics }) => {
      expect(diagnostics.map((entry) => entry.context.reason).sort()).toEqual(
        refused.map(([, reason]) => reason).sort(),
      );
      const { page } = assertPage(await context({ files: [file(PAGE)] }));
      expect(
        page.records
          .filter(({ section }) => section === 'violation')
          .map(({ body }) => body.index)
          .sort(),
      ).toEqual(diagnostics.map((_entry, at) => at));

      const found = await project.dispatch('query', {
        rev,
        filter: {
          kinds: ['token'],
          property: { key: 'paddingTop', show: 'all' },
        },
      });
      const probe = found.result.page.records.find(
        ({ entity }) => entity.token === 'spacing.probe',
      );
      expect(probe).toMatchObject({
        status: { compatibility: 'incompatible' },
        why: expect.arrayContaining([
          expect.objectContaining({ reason: 'token-value-out-of-domain' }),
        ]),
      });
    },
  );
});
