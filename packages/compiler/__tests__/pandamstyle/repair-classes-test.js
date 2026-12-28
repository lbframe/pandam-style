/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-07.2: the repair classes whose site the producer records, through
 * `repair.propose` and `repair.simulate`: condition names, structural values,
 * tokens and slots. Imports stay refused. `repair-operations-test.js` covers
 * the operations themselves with a variant value.
 */

import fs from 'node:fs';
import { observe, sha256 } from './agent-audit-support.js';
import { emptyMutation, openAgentProject, request } from './agent-helpers.js';
import { hasLoaderHooks } from '../../src/project/candidate/loader-proof.js';

jest.setTimeout(90_000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const page = 'src/page.tsx';
const PRIVATE = 'repairProbe';
const header =
  "import { create, patterns, props, recipes as r, token as t } from '../generated/design.pandamstyle';\n";
const box = (body) =>
  `${header}export const s = create({ box: { ${body} } });\n`;
const crlf = (text) => text.replaceAll('\n', '\r\n');

function edit(definition) {
  definition.tokens.spacing[PRIVATE] = { value: '16px', visibility: 'private' };
  // The declared value of `spacing.md`.
  definition.tokens.spacing.twin = { value: '16px', visibility: 'public' };
  definition.conditions['focus-visible'] = ':focus-visible';
  definition.recipes.card = {
    slots: ['root', 'title'],
    base: { root: { display: 'grid' }, title: { display: 'block' } },
  };
}

async function openRepairs(sources) {
  const project = await openAgentProject('valid', {
    prepare(fixture) {
      for (const [file, text] of Object.entries(sources))
        fs.writeFileSync(fixture.src(file), text);
    },
  });
  const definition = project.definition();
  edit(definition);
  await project.session.applyChanges({
    ...emptyMutation(await project.revision()),
    definition,
  });
  const capability = project.binding.mintCapability({
    grants: ['consult', 'simulate'],
  });
  const call = (operation, input, extra) =>
    project.binding.dispatch(request(operation, input, extra), { capability });
  const check = async () => {
    const rev = await project.revision();
    await project.session.validate(rev);
    const { result } = await call('check', { rev }, { view: 'detail' });
    return { rev, document: result.document };
  };
  return {
    project,
    call,
    check,
    async propose(rev, diagnostics, extra = {}) {
      return call('repair.propose', { rev, diagnostics, ...extra });
    },
    async save(file, text) {
      fs.writeFileSync(project.fixture.src(file), text);
      await project.session.applyChanges(
        emptyMutation(await project.revision()),
      );
      return check();
    },
  };
}

const spliced = (source, [{ start, end, text }]) =>
  source.slice(0, start) + text + source.slice(end);

// Name of the form -> [source, kind of the site, authored text, its first
// replacement], or [source, reason of the refusal].
const PLACEHOLDER = 'fix-is-placeholder';
const forms = {
  // Condition names. A map and a block can start with the same underscore.
  'condition-map-of-calls': [
    box("gap: { base: t('spacing.sm'), _hover: t('spacing.md') }"),
    'condition-key',
    '_hover',
    'hover',
  ],
  'condition-map-of-a-constant': [
    `${header}const g = t('spacing.md');\nexport const s = create({ box: { gap: { _hovr: g } } });\n`,
    'condition-key',
    '_hovr',
    'hover',
  ],
  'condition-block': [
    box("_hovr: { display: 'flex' }"),
    'condition-key',
    '_hovr',
    '_hover',
  ],
  'condition-block-of-a-constant': [
    `${header}const b = { display: 'flex' };\nexport const s = create({ box: { _hovr: b } });\n`,
    'condition-key',
    '_hovr',
    '_hover',
  ],
  'condition-quoted': [
    box('"_hovr": { display: "flex" }'),
    'condition-key',
    '"_hovr"',
    '"_hover"',
  ],
  'condition-crlf': [
    crlf(box("_hovr: { display: 'flex' }")),
    'condition-key',
    '_hovr',
    '_hover',
  ],
  'condition-of-a-pattern': [
    `${header}export const s = patterns.stack({ gap: { base: t('spacing.sm'), _hover: t('spacing.md') } });\n`,
    'condition-key',
    '_hover',
    'hover',
  ],
  'condition-in-a-function': [
    `${header}export const f = () => create({ box: { _hovr: { display: 'flex' } } });\n`,
    'no-safe-anchor',
  ],
  'condition-spread': [
    `${header}const b = { _hovr: { display: 'flex' } };\nexport const s = create({ box: { ...b } });\n`,
    PLACEHOLDER,
  ],
  'condition-computed': [box("['_hovr']: { display: 'flex' }"), PLACEHOLDER],

  // Structural values.
  value: [box("display: 'flx'"), 'declaration-value', "'flx'", "'flex'"],
  'value-double-quoted': [
    box('display: "flx"'),
    'declaration-value',
    '"flx"',
    '"flex"',
  ],
  'value-template': [
    box('display: `flx`'),
    'declaration-value',
    '`flx`',
    "'flex'",
  ],
  'value-as-const': [
    box("display: 'flx' as const"),
    'declaration-value',
    "'flx'",
    "'flex'",
  ],
  'value-crlf': [
    crlf(box("display: 'flx'")),
    'declaration-value',
    "'flx'",
    "'flex'",
  ],
  'value-after-astral-text': [
    `${header}// \u{1F600}\nexport const s = create({ box: { display: 'flx' } });\n`,
    'declaration-value',
    "'flx'",
    "'flex'",
  ],
  'value-in-a-map': [
    box("display: { base: 'block', hover: 'flx' }"),
    'declaration-value',
    "'flx'",
    "'flex'",
  ],
  'value-in-a-block': [
    box("_hover: { display: 'flx' }"),
    'declaration-value',
    "'flx'",
    "'flex'",
  ],
  'value-cast': [box("display: 'flx' as any"), PLACEHOLDER],
  'value-constant': [
    `${header}const d = 'flx';\nexport const s = create({ box: { display: d } });\n`,
    PLACEHOLDER,
  ],
  'value-spread': [box("...{ display: 'flx' }"), PLACEHOLDER],
  // The spread can write the same key, and the edit would then change nothing.
  'value-beside-a-spread': [
    box("display: 'flx', ...{ padding: t('spacing.md') }"),
    PLACEHOLDER,
  ],
  'value-computed': [box("['display']: 'flx'"), PLACEHOLDER],
  'value-that-is-a-call': [box("display: t('spacing.md')"), PLACEHOLDER],
  // Finite numeric domains offer exact-span edits using admitted values.
  'value-of-finite-opacity': [
    box('opacity: 0.33'),
    'declaration-value',
    '0.33',
    '0',
  ],
  'value-of-finite-flex': [box('flex: 13'), 'declaration-value', '13', '0'],
  'value-of-finite-flex-grow': [
    box('flexGrow: -4'),
    'declaration-value',
    '-4',
    '0',
  ],
  'value-of-finite-flex-shrink': [
    box('flexShrink: 1.5'),
    'declaration-value',
    '1.5',
    '0',
  ],
  'pattern-value': [
    `${header}export const s = patterns.grid({ columns: 99 });\n`,
    'pattern-argument',
    '99',
    '1',
  ],
  'pattern-name': [
    `${header}export const s = patterns.stack({ align: 'middle' });\n`,
    'pattern-argument',
    "'middle'",
    "'start'",
  ],
  'pattern-constant': [
    `${header}const c = 99;\nexport const s = patterns.grid({ columns: c });\n`,
    PLACEHOLDER,
  ],

  // Tokens.
  token: [
    box("padding: t('spacing.absent')"),
    'token-path',
    "'spacing.absent'",
    "'spacing.lg'",
  ],
  'token-of-another-category': [
    box("padding: t('radii.md')"),
    'token-path',
    "'radii.md'",
    "'spacing.lg'",
  ],
  'token-of-a-namespace-import': [
    "import * as p from '../generated/design.pandamstyle';\nexport const s = p.create({ box: { padding: p.token('spacing.absent') } });\n",
    'token-path',
    "'spacing.absent'",
    "'spacing.lg'",
  ],
  'token-in-a-map': [
    box("padding: { base: t('spacing.md'), hover: t('spacing.absent') }"),
    'token-path',
    "'spacing.absent'",
    "'spacing.lg'",
  ],
  'token-in-a-block': [
    crlf(box("_hover: { padding: t('spacing.absent') }")),
    'token-path',
    "'spacing.absent'",
    "'spacing.lg'",
  ],
  'token-of-a-pattern': [
    `${header}export const s = patterns.stack({ gap: t("spacing.absent") });\n`,
    'token-path',
    '"spacing.absent"',
    '"spacing.lg"',
  ],
  'token-constant': [
    `${header}const g = t('spacing.absent');\nexport const s = create({ box: { padding: g } });\n`,
    PLACEHOLDER,
  ],
  'token-path-constant': [
    `${header}const g = 'spacing.absent';\nexport const s = create({ box: { padding: t(g) } });\n`,
    PLACEHOLDER,
  ],
  'token-local-alias': [
    `${header}const k = t;\nexport const s = create({ box: { padding: k('spacing.absent') } });\n`,
    PLACEHOLDER,
  ],
  'token-outside-a-declaration': [
    `${header}export const g = t('spacing.absent');\n`,
    PLACEHOLDER,
  ],

  // Slots.
  slot: [
    `${header}export const c = props(r.card().absent);\n`,
    'slot-name',
    'absent',
    'root',
  ],
  'slot-of-a-constant': [
    crlf(
      `${header}const c = r.card();\nexport const d = props(c.root, c.absent);\n`,
    ),
    'slot-name',
    'absent',
    'root',
  ],
  'slot-of-a-namespace-import': [
    "import * as p from '../generated/design.pandamstyle';\nexport const c = p.props(p.recipes.card().absent);\n",
    'slot-name',
    'absent',
    'root',
  ],
  'slot-in-jsx': [
    `${header}const c = r.card();\nexport const F = () => <div {...props(c.absent)} />;\n`,
    'no-safe-anchor',
  ],
  'slot-computed': [
    `${header}export const c = props(r.card()['absent']);\n`,
    PLACEHOLDER,
  ],

  // Imports. The compiler validates no removal, whatever still reads the name.
  'import-unused': ["import '@stylexjs/stylex';\n", PLACEHOLDER],
  'import-read-by-jsx': [
    "import x from '@stylexjs/stylex';\nexport const F = () => <x.Box />;\n",
    PLACEHOLDER,
  ],
  'import-read-by-a-type': [
    "import x from '@stylexjs/stylex';\nexport type X = typeof x;\n",
    PLACEHOLDER,
  ],
};

test('each authored form gets edits of its exact node, or a closed reason', async () => {
  const fileOf = (form) => `src/${form}.tsx`;
  const repairs = await openRepairs(
    Object.fromEntries(
      Object.entries(forms).map(([form, [source]]) => [fileOf(form), source]),
    ),
  );
  try {
    const { rev, document } = await repairs.check();
    const { diagnostics } = document;
    expect(diagnostics.map(({ source }) => source.file).sort()).toEqual(
      Object.keys(forms).map(fileOf).sort(),
    );
    // No record of any view says where the producer read the value.
    expect(JSON.stringify(document)).not.toContain('"via"');
    const seen = {};
    for (const [index, { source: at, severity }] of diagnostics.entries()) {
      const response = await repairs.propose(rev, [index]);
      const [entry] = response.result.page.records;
      const form = at.file.slice('src/'.length, -'.tsx'.length);
      const [source] = forms[form];
      // Every repair starts from a refused revision: nothing was emitted that
      // an output could be compared with.
      expect(severity).toBe('error');
      if (entry.status !== 'proposed') {
        expect(entry.next.length).toBeGreaterThan(0);
        expect(entry).not.toHaveProperty('alternatives');
        seen[form] = [source, entry.reason];
        continue;
      }
      const { alternatives, regions } = entry;
      const [{ start, end }] = regions;
      const authored = source.slice(start, end);
      expect(entry).toMatchObject({
        source: { path: at.file, sha256: sha256(source) },
        regions: [{ sha256: sha256(authored) }],
        decision: 'caller',
        equivalence: 'none',
        effects: { visualIntent: 'unverified' },
      });
      expect(alternatives.entries.length).toBeGreaterThan(1);
      for (const { edits } of alternatives.entries) {
        expect(edits).toHaveLength(1);
        expect(edits[0]).toMatchObject({ start, end });
      }
      const [{ choice, edits }] = alternatives.entries;
      seen[form] = [source, choice.kind, authored, edits[0].text];
    }
    expect(seen).toEqual(forms);
    expect(document.ok).toBe(false);
  } finally {
    await repairs.project.close();
  }
});

test('a condition that is no identifier gets quotes, and every offered name is an edit', async () => {
  const source = box("_hovr: { display: 'flex' }");
  const repairs = await openRepairs({
    [page]: source,
    'src/map.tsx': box('display: { base: "block", hovr: "flex" }'),
  });
  try {
    const { rev } = await repairs.check();
    const { records } = (await repairs.propose(rev, [0, 1])).result.page;
    const texts = records.map(({ source: { path }, alternatives }) => [
      path,
      alternatives.total,
      alternatives.truncated,
      alternatives.entries.map(({ edits }) => edits[0].text),
    ]);
    expect(texts.sort()).toEqual([
      [
        'src/map.tsx',
        5,
        false,
        ['hover', 'disabled', 'wide', 'reducedMotion', "'focus-visible'"],
      ],
      [
        page,
        5,
        false,
        ['_hover', '_disabled', '_wide', '_reducedMotion', "'_focus-visible'"],
      ],
    ]);
  } finally {
    await repairs.project.close();
  }
});

test('equal requests have equal bytes, a private name equals an absent one, and a denied region gets no edit', async () => {
  const sourceOf = (name) => box(`padding: t('spacing.${name}')`);
  const repairs = await openRepairs({ [page]: sourceOf(PRIVATE) });
  try {
    const before = await repairs.check();
    const state = await observe(repairs.project, before.rev);
    const first = await repairs.propose(before.rev, [0]);
    expect(first.outcome).toBe('success');
    expect(JSON.stringify(await repairs.propose(before.rev, [0, 0]))).toBe(
      JSON.stringify(first),
    );
    const text = JSON.stringify(first);
    expect(text).not.toContain(PRIVATE);
    const [entry] = first.result.page.records;
    const names = entry.alternatives.entries.map(({ choice }) => choice.value);
    // Both names of one declared value are offered, and neither is preferred.
    expect(names).toEqual(
      ['lg', 'md', 'sm', 'twin', 'xl', 'xs', 'zero'].map(
        (name) => `spacing.${name}`,
      ),
    );
    expect(entry).toMatchObject({ decision: 'caller', equivalence: 'none' });
    expect(entry.next[0]).toEqual({ step: 'choose-candidate' });

    const outside = await repairs.propose(before.rev, [0], {
      scope: ['src/other.tsx'],
    });
    expect(outside.result.page.records).toMatchObject([
      { status: 'unsupported', reason: 'out-of-scope' },
    ]);
    fs.writeFileSync(
      repairs.project.fixture.src(page),
      `${sourceOf(PRIVATE)}// mine\n`,
    );
    const drifted = await repairs.propose(before.rev, [0]);
    expect(drifted.result.page.records).toMatchObject([
      { status: 'unsupported', reason: 'source-changed' },
    ]);
    fs.writeFileSync(repairs.project.fixture.src(page), sourceOf(PRIVATE));
    expect(await observe(repairs.project, before.rev)).toEqual(state);

    const absent = await repairs.save(page, sourceOf('absentProbe'));
    const [other] = (await repairs.propose(absent.rev, [0])).result.page
      .records;
    expect({
      ...other.alternatives,
      entries: other.alternatives.entries.map(({ choice }) => choice.value),
    }).toEqual({ ...entry.alternatives, entries: names });
  } finally {
    await repairs.project.close();
  }
});

test('one shared cause gets no edit that others would read, and a literal of equal value gets no token', async () => {
  const repairs = await openRepairs({
    'src/shared.tsx': `${header}const g = t('spacing.absent');\nexport const s = create({ a: { padding: g }, b: { gap: g } });\n`,
    'src/equal.tsx': box("padding: '16px'"),
    'src/twice.tsx': `${header}export const s = create({ a: { _hovr: { display: 'flex' } }, b: { _hovr: { display: 'grid' } } });\n`,
  });
  try {
    const { rev, document } = await repairs.check();
    const indexes = document.diagnostics.map((_, index) => index);
    const { records } = (await repairs.propose(rev, indexes)).result.page;
    const of = (file) =>
      records.filter(
        ({ diagnostic }) =>
          document.diagnostics[diagnostic].source.file === file,
      );
    for (const [file, count] of [
      ['src/shared.tsx', 2],
      ['src/equal.tsx', 1],
    ]) {
      expect(of(file)).toHaveLength(count);
      for (const entry of of(file)) {
        expect(entry).toMatchObject({
          status: 'unsupported',
          reason: PLACEHOLDER,
        });
        expect(entry).not.toHaveProperty('equivalence');
      }
    }
    // One wrong name written twice is two sites, with an edit for each.
    const [a, b] = of('src/twice.tsx');
    expect([a.status, b.status]).toEqual(['proposed', 'proposed']);
    expect(a.target.id).not.toBe(b.target.id);
    expect(a.regions[0].start).not.toBe(b.regions[0].start);
  } finally {
    await repairs.project.close();
  }
});

qualifiedTest.each([
  ['condition in a map', forms['condition-map-of-calls'][0]],
  ['condition in a block', forms['condition-block'][0]],
  ['structural value', forms.value[0]],
  ['pattern value', forms['pattern-value'][0]],
  ['token', forms['token-of-another-category'][0]],
  ['slot', forms['slot-of-a-constant'][0]],
])(
  'the simulation of a %s has the verdict of the applied file and changes nothing',
  async (_, source) => {
    const repairs = await openRepairs({ [page]: source });
    try {
      const { rev } = await repairs.check();
      const state = await observe(repairs.project, rev);
      const [entry] = (await repairs.propose(rev, [0])).result.page.records;
      const { entries } = entry.alternatives;
      const chosen = [entries[0], entries[entries.length - 1]];
      const verdicts = [];
      for (const { alternativeId, changeHash } of chosen) {
        const simulated = await repairs.call('repair.simulate', {
          rev,
          selection: { diagnostic: 0, alternativeId },
          changeHash,
        });
        expect(simulated).toMatchObject({
          outcome: 'success',
          result: {
            proposalId: expect.any(String),
            target: entry.target,
            effects: {
              target: { state: 'resolved', evidence: 'revision-accepted' },
              revealedOrIntroduced: { total: 0 },
            },
            decision: 'caller',
            equivalence: 'none',
          },
        });
        verdicts.push(simulated.result.verdict);
      }
      expect(await observe(repairs.project, rev)).toEqual(state);
      for (const [index, { edits }] of chosen.entries()) {
        const { document } = await repairs.save(page, spliced(source, edits));
        expect({
          ok: document.ok,
          complete: document.completeness.status === 'complete',
        }).toEqual(verdicts[index]);
      }
    } finally {
      await repairs.project.close();
    }
  },
);

qualifiedTest(
  'a changed file is stale for a simulation, whether it is the target or not',
  async () => {
    const other = 'src/other.tsx';
    const repairs = await openRepairs({
      [page]: forms.token[0],
      [other]: box("display: 'flex'"),
    });
    try {
      const { rev } = await repairs.check();
      const [entry] = (await repairs.propose(rev, [0])).result.page.records;
      const [{ alternativeId, changeHash }] = entry.alternatives.entries;
      for (const file of [page, other]) {
        const path = repairs.project.fixture.src(file);
        const text = fs.readFileSync(path);
        fs.writeFileSync(path, `${text}// mine\n`);
        expect(
          await repairs.call('repair.simulate', {
            rev,
            selection: { diagnostic: 0, alternativeId },
            changeHash,
          }),
        ).toMatchObject({
          outcome: 'stale-revision',
          failure: { reason: 'base-diverged' },
          result: { proposalId: null, next: [{ step: 'refresh-diagnostics' }] },
        });
        fs.writeFileSync(path, text);
      }
    } finally {
      await repairs.project.close();
    }
  },
);

qualifiedTest(
  'an edit that another error hides is recorded once and refused the second time',
  async () => {
    const repairs = await openRepairs({
      [page]: box("padding: t('spacing.absent'), display: 'flx'"),
    });
    try {
      const { rev, document } = await repairs.check();
      const index = document.diagnostics.findIndex(
        ({ code }) => code === 'PMS_UNKNOWN_TOKEN',
      );
      const proposed = await repairs.propose(rev, [index]);
      const [{ alternatives }] = proposed.result.page.records;
      const [{ alternativeId, changeHash }] = alternatives.entries;
      const input = {
        rev,
        selection: { diagnostic: index, alternativeId },
        changeHash,
      };
      expect(await repairs.call('repair.simulate', input)).toMatchObject({
        outcome: 'constraint-violation',
        result: {
          proposalId: null,
          effects: { target: { state: 'unknown' } },
          attempt: { recorded: true },
          next: [{ step: 'edit-source' }],
        },
      });
      expect(JSON.stringify(await repairs.propose(rev, [index]))).toBe(
        JSON.stringify(proposed),
      );
      expect(await repairs.call('repair.simulate', input)).toMatchObject({
        failure: { reason: 'repair-attempt-repeated' },
      });
    } finally {
      await repairs.project.close();
    }
  },
);
