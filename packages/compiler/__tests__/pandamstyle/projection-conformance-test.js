/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.1: the compiler, the types and the manifest give one verdict on every
 * fact, and a new row, kind or composite cannot forget a projection. The cases
 * come from the registrations (`projection-cases.js`), so this file names none.
 *
 * `PMS_PROJECTION_WIDE=plain,private` runs more values for each fact on these
 * systems, so that two processes can share the wide run. With
 * `PMS_PROJECTION_TYPESCRIPT=<path>` another TypeScript reads the forms.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  FILES,
  HIDDEN,
  buildAll,
  checkTypes,
  callSource,
  compare,
  compareCalls,
  compareForms,
  compilerVerdict,
  contractGaps,
  definitions,
  kinds,
  resourceCases,
  rowsWithoutLiteral,
  sourceOf,
  writeExampleFiles,
} = require('./projection-cases');
const {
  SDK_FORMS_HEADER,
  STYLE_FORMS,
  exportedPage,
  exportedTypes,
  sdkFormOf,
} = require('./projection-forms');
const { definitionWith, openAgentProject } = require('./agent-helpers');
const {
  CALL_DIFFERENCES,
  DIFFERENCES,
  KIND_EXAMPLES,
  ORIGIN,
} = require('./projection-contract');
const {
  differential,
  loadCompiler,
  openProject,
} = require('./session-helpers');

const compiler = loadCompiler();
const { resourceKinds, token } = compiler;
const WIDE = process.env.PMS_PROJECTION_WIDE?.split(',');
// The rows of `opt-in` are also in `approved`.
const NARROW = [
  'resources',
  'plain',
  'packages',
  'approved',
  'narrowed',
  'private',
  'platform',
];
const COUNTS = WIDE
  ? { values: 12, foreign: 8, names: 8 }
  : { values: 1, foreign: 1, names: 1, everyRow: false };

const typescript = require(
  process.env.PMS_PROJECTION_TYPESCRIPT ?? 'typescript',
);

let systems;
beforeAll(() => {
  systems = buildAll();
});
const systemOf = (name) => systems.find((entry) => entry.name === name);

/** The definition of a project holds a resource of this kind. */
const SDK_HEADER =
  "import type { ResourceDefinition } from '@pandamstyle/compiler'; import { token } from '@pandamstyle/compiler/config'; declare const use: (value: ResourceDefinition) => void;";

function sdkVerdicts(definitions) {
  const { messages, faults } = checkTypes([
    {
      header: SDK_HEADER,
      lines: definitions.map((value) => `use(${sourceOf(value)});`),
    },
  ]);
  expect(faults).toEqual([]);
  return definitions.map((_, line) => messages[0].get(line) ?? null);
}

describe('one verdict on every fact', () => {
  test('the compiler, the types and the manifest agree', () => {
    const { counts, faults, unexplained, unused } = compare(
      (WIDE ?? NARROW).map(systemOf),
      COUNTS,
      DIFFERENCES,
    );
    expect(faults).toEqual([]);
    expect(unexplained.slice(0, 20)).toEqual([]);
    if (WIDE != null) {
      process.stdout.write(`${JSON.stringify(counts)}\n`);
      return;
    }
    expect(unused).toEqual([]);
    // The generator has not stopped to generate.
    expect(counts.accepted).toBeGreaterThan(1500);
    expect(counts.cases - counts.accepted).toBeGreaterThan(3000);
  }, 600000);

  // A page can annotate a style, spread it or take it from a function. The
  // types then see a union with optional members, and not a literal.
  test.each([false, true])(
    'the exported types take each accepted style (exact optional: %s)',
    (exactOptionalPropertyTypes) => {
      const { cases, faults, refused, seen } = compareForms(
        (WIDE ?? (exactOptionalPropertyTypes ? ['resources'] : NARROW)).map(
          systemOf,
        ),
        { ...COUNTS, values: 1, foreign: 1, names: 1 },
        {
          typescript,
          exactOptionalPropertyTypes,
          count: WIDE == null ? 1 : Object.keys(STYLE_FORMS).length,
        },
      );
      if (WIDE != null) process.stdout.write(`${cases} forms\n`);
      expect(faults).toEqual([]);
      expect(refused.slice(0, 20)).toEqual([]);
      // Only the form with an `undefined` is out of the exact run.
      expect(Object.keys(STYLE_FORMS).length - seen.size).toBe(
        exactOptionalPropertyTypes ? 1 : 0,
      );
      expect(cases).toBeGreaterThan(500);
    },
    600000,
  );

  test('patterns and selections of recipes have one verdict too', () => {
    const { accepted, faults, partings, refusals, unused } = compareCalls(
      (WIDE ?? ['plain', 'packages', 'patterns']).map(systemOf),
      CALL_DIFFERENCES,
    );
    expect(faults).toEqual([]);
    expect(partings.slice(0, 20)).toEqual([]);
    expect(unused).toEqual([]);
    expect(accepted.length).toBeGreaterThan(100);
    expect(refusals.length).toBeGreaterThan(300);
    for (const { call, refusal } of refusals) {
      const said = JSON.stringify(refusal);
      expect([callSource(call), said.includes('raw error')]).toEqual([
        callSource(call),
        false,
      ]);
      // A private name is there only when the page wrote it.
      if (!callSource(call).includes(HIDDEN))
        expect([callSource(call), said.includes(HIDDEN)]).toEqual([
          callSource(call),
          false,
        ]);
    }
  }, 120000);

  test.each(['resources', 'patterns'])(
    'a page can write every other exported type of `%s`',
    (name) => {
      const { snapshot } = systemOf(name).system;
      const design = compiler.generateDesignSystemDeclarations(snapshot);
      const page = exportedPage(design, snapshot.tooling.manifest);
      const text = page.lines.join('\n');
      // A new exported type needs a line in `exportedPage`.
      expect(
        exportedTypes(design).filter(
          (id) => !new RegExp(`\\b${id}\\b`).test(text),
        ),
      ).toEqual([]);
      for (const exactOptionalPropertyTypes of [false, true]) {
        const { messages, faults } = checkTypes([{ design, ...page }], {
          typescript,
          exactOptionalPropertyTypes,
        });
        expect(faults).toEqual([]);
        expect(
          [...messages[0]].map(([line, why]) => [page.lines[line], why]),
        ).toEqual([]);
      }
    },
  );

  test('every value that a refusal offers is accepted', () => {
    const wrong = [];
    let offered = 0;
    for (const { name, system } of systems)
      for (const key of Object.keys(system.snapshot.properties.descriptors)) {
        const [found] = compilerVerdict(system, { [key]: 'zz' }) ?? [];
        if (found?.code !== 'PMS_FORBIDDEN_VALUE') continue;
        const { admitted = [], candidates = [] } = found.context;
        for (const value of [
          ...admitted.slice(0, 3),
          ...candidates.slice(0, 3).map((id) => token(id)),
        ]) {
          offered += 1;
          if (compilerVerdict(system, { [key]: value }) != null)
            wrong.push(`${name}: ${key} ${sourceOf(value)}`);
        }
      }
    expect(wrong).toEqual([]);
    expect(offered).toBeGreaterThan(1000);
  });
});

describe('the contract of an extension', () => {
  test('no registration forgets a projection', () => {
    const named = kinds().filter((kind) => Object.hasOwn(KIND_EXAMPLES, kind));
    const verdicts = sdkVerdicts(
      named.map((kind) => ({ kind, value: KIND_EXAMPLES[kind] })),
    );
    const sdkRefuses = (kind) => verdicts[named.indexOf(kind)];
    expect(contractGaps({ sdkRefuses })).toEqual([]);
  });

  test('each grammar has a literal in the cases', () => {
    // A name is a line for `LITERALS` in projection-cases.js.
    expect(rowsWithoutLiteral()).toEqual([]);
  });

  test('the SDK refuses no resource that the compiler takes', () => {
    const cases = resourceCases();
    const verdicts = sdkVerdicts(
      cases.map(({ kind, value }) => ({ kind, value })),
    );
    const at = ({ kind, value }) => `${kind} ${sourceOf(value)}`;
    const refused = cases.filter(({ refusal }) => refusal != null);
    expect(refused.filter(({ isExample }) => isExample)).toEqual([]);
    // A definition is refused where the fault is, never by an error of its own.
    expect(
      refused.filter(({ refusal }) => refusal.code == null).map(at),
    ).toEqual([]);
    expect(
      cases
        .filter(({ refusal }, i) => refusal == null && verdicts[i] != null)
        .map(at),
    ).toEqual([]);
    expect(refused.length).toBeGreaterThan(400);
    expect(cases.length - refused.length).toBeGreaterThan(100);
    // The same through the exported types, and each definition of this check.
    const lines = [
      ...cases.filter(({ refusal }) => refusal == null).map(sdkFormOf),
      ...systems.map(
        ({ definition }) =>
          `{ const d: Definition = ${sourceOf(definition)}; defineConfig(d); defineConfig({ ...d }); }`,
      ),
    ];
    for (const exactOptionalPropertyTypes of [false, true]) {
      const { messages, faults } = checkTypes(
        [{ header: SDK_FORMS_HEADER, lines }],
        { typescript, exactOptionalPropertyTypes },
      );
      expect(faults).toEqual([]);
      expect(
        [...messages[0]].map(([line, why]) => [lines[line], why]).slice(0, 5),
      ).toEqual([]);
    }
  }, 120000);

  test('a future kind, category or layer that forgets one is named', () => {
    const accepts = () => null;
    const registered = {
      ...resourceKinds,
      future: { properties: ['futureProperty'] },
    };
    expect(contractGaps({ registered, sdkRefuses: accepts })).toEqual([
      'kind future: no value in KIND_EXAMPLES',
    ]);
    const examples = { ...KIND_EXAMPLES, future: [{ a: 1 }] };
    const [refusal] = sdkVerdicts([{ kind: 'future', value: examples.future }]);
    expect(refusal).toContain('future');
    registered.future.layers = { fields: ['a'], types: [], type: 'Future' };
    expect(
      contractGaps({
        registered,
        examples,
        tokenCategories: ['futures'],
        sdkRefuses: (kind) => (kind === 'future' ? 'refuses it' : null),
      }),
    ).toEqual([
      'category futures: no value in CATEGORY_SAMPLES',
      'kind future: ResourceDefinition in packages/compiler/types/index.d.ts refuses it',
      'kind future: layers.types do not declare layers.type',
      'kind future: layers.types have no field a',
    ]);
  });

  test('the SDK names no kind that a definition cannot write', () => {
    const external = Object.keys(resourceKinds).filter(
      (kind) => resourceKinds[kind].external,
    );
    expect(external.length).toBeGreaterThan(0);
    for (const refusal of sdkVerdicts(
      external.map((kind) => ({ kind, value: ['$resource', 'one'] })),
    ))
      expect(refusal).not.toBeNull();
  });

  test('the parameters of the patterns are those of the SDK', () => {
    // A system with all of them: the five, and the ones that it names.
    const { patterns } = systemOf('patterns').system.snapshot.tooling.manifest;
    expect(Object.keys(patterns)).toEqual([
      ...compiler.PATTERN_IDS,
      ...compiler.OPTIONAL_PATTERN_IDS,
    ]);
    const lines = Object.entries(patterns).flatMap(([id, { parameters }]) => [
      `same<keyof Known[${JSON.stringify(id)}], ${Object.keys(parameters)
        .map((name) => JSON.stringify(name))
        .join(' | ')}>(true);`,
    ]);
    lines.push(
      `same<PatternStylesId, ${Object.keys(patterns)
        .map((id) => JSON.stringify(id))
        .join(' | ')}>(true);`,
      `same<OptionalPatternId, ${compiler.OPTIONAL_PATTERN_IDS.map((id) =>
        JSON.stringify(id),
      ).join(' | ')}>(true);`,
    );
    // Each call that a page can write, in a recipe.
    const { accepted: calls } = compareCalls([systemOf('patterns')]);
    for (const { of, id, options } of calls)
      if (of === 'patterns')
        lines.push(
          `patternStyles(${JSON.stringify(id)}, ${sourceOf(options)});`,
        );
    const { messages, faults } = checkTypes([
      {
        header:
          "import { patternStyles, token, type OptionalPatternId, type OptionalPatternParameters, type PatternStylesId, type PatternStylesParameters } from '@pandamstyle/compiler/config'; type Known = PatternStylesParameters & OptionalPatternParameters; declare const same: <A, B>(value: [A] extends [B] ? ([B] extends [A] ? true : false) : false) => void;",
        lines,
      },
    ]);
    expect(faults).toEqual([]);
    expect([...messages[0]].map(([line, why]) => [lines[line], why])).toEqual(
      [],
    );
  });
});

describe('what a consumer output holds', () => {
  test('no private name, and no resource of the system', () => {
    const system = Object.keys(resourceKinds).filter(
      (kind) =>
        !resourceKinds[kind].external &&
        resourceKinds[kind].properties.length === 0,
    );
    expect(system.length).toBeGreaterThan(0);
    for (const entry of systems) {
      const { snapshot } = entry.system;
      const outputs = {
        module: compiler.generateDesignSystemModule({
          designSystem: entry.system,
        }),
        types: compiler.generateDesignSystemDeclarations(snapshot),
        manifest: JSON.stringify(snapshot.tooling.manifest),
        candidates: JSON.stringify(snapshot.tooling.candidateDomains),
        repairs: JSON.stringify(snapshot.tooling.repairDomains),
      };
      const hidden = [
        HIDDEN,
        ...system.map((kind) => `${kind}One`),
        // Each resource of this definition is private.
        ...(entry.name === 'private'
          ? kinds().map((kind) => `${kind}One`)
          : []),
      ];
      for (const [output, text] of Object.entries(outputs))
        for (const name of hidden)
          expect([entry.name, output, name, text.includes(name)]).toEqual([
            entry.name,
            output,
            name,
            false,
          ]);
    }
  });

  test('no private name in a refusal or in the stylesheet', () => {
    const { system } = systemOf('private');
    const names = [
      HIDDEN,
      ...Object.keys(definitions().private.resources),
      ...kinds().flatMap((kind) => JSON.stringify(KIND_EXAMPLES[kind])),
    ].filter((name) => /One$|other\d|hidden/.test(name));
    expect(names.length).toBeGreaterThan(kinds().length);
    const css = system.renderCss();
    const said = Object.keys(system.snapshot.properties.descriptors)
      .concat(kinds().flatMap((kind) => resourceKinds[kind].properties))
      .map((key) =>
        JSON.stringify(compilerVerdict(system, { [key]: ['zz'] }) ?? []),
      )
      .join('\n');
    for (const name of names)
      expect([name, css.includes(name), said.includes(name)]).toEqual([
        name,
        false,
        false,
      ]);
  });

  test.each(['resources', 'private', 'patterns'])(
    'an agent learns no private name of `%s`',
    async (name) => {
      const own = definitions()[name];
      const project = await openAgentProject('valid', {
        definition: definitionWith(openProject('valid'), (valid) => {
          for (const [category, tokens] of Object.entries(own.tokens))
            valid.tokens[category] = { ...tokens, ...valid.tokens[category] };
          valid.resourceOrigins = own.resourceOrigins;
          valid.resources = own.resources;
          valid.recipes = { ...own.recipes, ...valid.recipes };
          if (own.patterns == null) return;
          valid.patterns = own.patterns;
          valid.markers = [...(valid.markers ?? []), ...(own.markers ?? [])];
          valid.conditions = { ...own.conditions, ...valid.conditions };
          valid.propertyDomains = {
            ...valid.propertyDomains,
            ...own.propertyDomains,
          };
        }),
        prepare: ({ project: root }) => writeExampleFiles(root),
      });
      try {
        const rev = await project.revision();
        expect((await project.session.validate(rev)).diagnostics).toEqual([]);
        const texts = [
          HIDDEN,
          ...kinds(),
          ...Object.keys(own.tokens),
          'One',
          'image',
          ...Object.keys(own.recipes),
          ...(own.patterns ?? []),
        ];
        const answers = [];
        for (const text of texts)
          answers.push(
            await project.dispatch('query', { rev, text }),
            await project.dispatch('context', {
              rev,
              task: { objective: { text } },
              budget: { bytes: 100000 },
            }),
          );
        const shown = answers.map((answer) => {
          expect(answer).toMatchObject({ outcome: 'success' });
          // An answer gives the question back.
          return JSON.stringify(answer.result);
        });
        // The answers do hold public names. Those of a resource are in the
        // types and the manifest alone.
        expect(shown.some((text) => text.includes('"colors.a"'))).toBe(true);
        for (const id of Object.keys(own.resources))
          if (own.resources[id].visibility === 'private')
            expect([id, shown.some((text) => text.includes(id))]).toEqual([
              id,
              false,
            ]);
        // The first two questions hold the word itself, but no whole name.
        const secret = new RegExp(`\\.${HIDDEN}|${HIDDEN}[A-Z]`);
        shown.forEach((text, index) => {
          expect(text).not.toMatch(secret);
          if (index > 1) expect(text).not.toContain(HIDDEN);
        });
        if (own.patterns != null)
          for (const name of ['stepped', 'steppedCard', ...own.patterns])
            expect(shown.some((text) => text.includes(name))).toBe(true);
      } finally {
        await project.close();
      }
    },
    120000,
  );

  test('each public kind of a page is in the types and the manifest', () => {
    const { system } = systemOf('resources');
    const { resources } = system.snapshot.tooling.manifest;
    const types = compiler.generateDesignSystemDeclarations(system.snapshot);
    for (const kind of kinds().filter(
      (name) => resourceKinds[name].properties.length > 0,
    )) {
      expect(resources[`${kind}One`]).toMatchObject({ kind });
      expect(types).toContain(`"${kind}One"`);
    }
  });
});

describe('an edit gives the projections of a full build', () => {
  const generated = (project) =>
    ['design.pandamstyle.js', 'design.pandamstyle.d.ts', 'manifest.json'].map(
      (name) => fs.readFileSync(path.join(project.outDir, name), 'utf8'),
    );

  test('through a kind, a row, a composite field and their removal', () => {
    const project = openProject('valid');
    try {
      expect(
        differential(project, 'first', { initial: true }).findings,
      ).toEqual([]);
      const first = generated(project);
      const text = fs.readFileSync(project.definitionPath, 'utf8');
      const steps = [
        `resources: { lift: { kind: 'shadow', value: [
          { x: 0, y: token('spacing.xs'), color: token('colors.surface.primary') },
        ] } },`,
        `resources: {
          step: { kind: 'counter', value: {} },
          image: { kind: 'asset', value: ${JSON.stringify(KIND_EXAMPLES.asset)} },
          mark: { kind: 'content', value: [{ image: ['$resource', 'image'] }] },
        },
        resourceOrigins: ['${ORIGIN}'],
        propertyDomains: { content: { values: ['none'] } },`,
        "propertyDomains: { animationDirection: { values: ['reverse'] } },",
        "propertyDomains: { textShadow: { tokens: ['shadows'] } },",
        '',
      ];
      const seen = new Set([first.join()]);
      for (const step of steps) {
        fs.writeFileSync(
          project.definitionPath,
          text.replace('export default {', `export default {\n  ${step}`),
        );
        const { findings, validation } = differential(project, 'edit', {
          definition: project.reloadDefinition(),
        });
        expect(validation.diagnostics).toEqual([]);
        expect(findings).toEqual([]);
        seen.add(generated(project).join());
      }
      expect(seen.size).toBe(steps.length);
      expect(generated(project)).toEqual(first);
    } finally {
      project.session.close();
    }
  }, 120000);
});

/** Runs `create` where a test expects a refusal, and returns the diagnostics. */
const refusalOf = (styles) => {
  try {
    systemOf('resources').system.create(styles);
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error.diagnostics;
  }
  throw new Error('accepted');
};
const accepted = (name, style) =>
  compilerVerdict(systemOf(name).system, style) == null;

class Instance {
  opacity = 1;
}
const cycle = {};
cycle.base = cycle;
let nested = {};
for (let i = 0; i < 20000; i++) nested = { _hover: nested };
const failing = () => {
  throw new Error('text of the author');
};
const HOSTILE = {
  bigint: 10n,
  symbol: Symbol('s'),
  function: failing,
  date: new Date(0),
  map: new Map([[1, 2]]),
  instance: new Instance(),
  inherited: Object.create({ opacity: 1 }),
  getter: Object.defineProperty({}, 'base', { enumerable: true, get: failing }),
  proxy: new Proxy(
    {},
    { ownKeys: failing, get: failing, getPrototypeOf: failing },
  ),
  list: [10n],
  map_of_bigint: { base: 10n },
  cycle,
  // Deeper than the stack: the copy of `create` cannot read it.
  deep: nested,
};

describe('what no type can stop (#536, note 3)', () => {
  test.each(Object.keys(HOSTILE))('%s has a diagnostic', (name) => {
    const value = HOSTILE[name];
    const places = [
      ...['color', 'opacity', 'padding', 'animation', 'boxShadow', '$use'].map(
        (key) => ({ box: { [key]: value } }),
      ),
      { box: { _hover: value } },
      { box: value },
      value,
    ];
    for (const styles of places) {
      const text = JSON.stringify(refusalOf(styles));
      expect(text).not.toContain('text of the author');
    }
  });

  test('a definition with a cycle is refused where the cycle is', () => {
    const { definition } = systemOf('plain');
    const recipes = { one: { base: cycle } };
    let found;
    try {
      compiler.snapshotDefinition({ ...definition, recipes });
    } catch (error) {
      found = error.diagnostics;
    }
    expect(found).toMatchObject([
      {
        rule: 'definition.shape',
        context: {
          reason: 'cycle',
          field: ['recipes', { index: 0 }, 'base', { index: 0 }],
        },
      },
    ]);
    // One object in two places is no cycle.
    const shared = { opacity: 1 };
    expect(
      compiler.snapshotDefinition({
        ...definition,
        recipes: { one: { base: shared }, two: { base: shared } },
      }).recipes,
    ).toEqual({ one: { base: shared }, two: { base: shared } });
  });

  // Each place of a definition that holds declarations, and the path to it.
  const inRecipe = (recipe) => ({ recipes: { one: recipe } });
  const inResource = (kind, value) => ({ one: { kind, value } });
  test.each([
    ['base', (css) => inRecipe({ base: css })],
    ['a variant', (css) => inRecipe({ variants: { a: { b: css } } })],
    ['a slot', (css) => inRecipe({ slots: ['root'], base: { root: css } })],
    [
      'a compound',
      (css) =>
        inRecipe({
          variants: { a: { b: { opacity: 1 } } },
          compoundVariants: [{ a: 'b', css }],
        }),
    ],
    ['a set', (css) => ({ resources: inResource('declarations', css) })],
    ['a frame', (css) => ({ resources: inResource('keyframes', { to: css }) })],
    [
      'a global rule',
      (css) => ({
        resources: inResource('global', { elements: ['b'], style: css }),
      }),
    ],
  ])('%s of a definition refuses what is no style', (place, at) => {
    const { definition } = systemOf('plain');
    const value = compiler.token('spacing.md');
    const refused = [
      // A recipe can have `base: null`, which is no base.
      ...(place === 'base' ? [] : [null]),
      'text',
      [1],
      value,
      { _hover: value },
      { _hover: null },
      { $use: 'x' },
      { $use: null },
    ].map((css) => {
      try {
        compiler.buildDesignSystem(
          compiler.snapshotDefinition({ ...definition, ...at(css) }),
        );
        return 'accepted';
      } catch (error) {
        // An error without diagnostics is the defect.
        return error.diagnostics?.map(({ rule }) => rule) ?? error.message;
      }
    });
    for (const rules of refused)
      expect(rules).toEqual([expect.stringMatching(/^definition\./)]);
  });

  test('a page has one located diagnostic for each', () => {
    const project = openProject('valid');
    const file = path.join(project.project, 'src/hostile.ts');
    const head =
      "import { create, token } from '../generated/design.pandamstyle';\n";
    const at = (line) =>
      project
        .revise({ changedFiles: [file], ...line })
        .diagnostics.map(({ code, rule, location }) => [
          code,
          rule,
          location?.line,
        ]);
    const written = [
      ["{ box: { $use: 'x' as never } }", 'registry.resources'],
      ['{ box: null as never }', 'static-resolution'],
      ["{ box: token('spacing.md') as any }", 'static-resolution'],
      [
        "{ box: { _hover: token('spacing.md') as any } }",
        'conditions.intersection',
      ],
      ['{ box: { color: 10n as any } }', 'static-resolution'],
      ["{ box: { color: Symbol('s') as any } }", 'static-resolution'],
      ['{ box: { color: new Date() as any } }', 'static-resolution'],
      ['{ box: { color: [1, , 2] as any } }', 'category-strict'],
      ["{ box: { $use: ['$resource'] as any } }", 'registry.resources'],
      ['{ [Symbol.iterator]: { opacity: 1 } }', 'static-resolution'],
    ];
    try {
      expect(project.revise({ initial: true }).ok).toBe(true);
      fs.writeFileSync(
        file,
        head +
          written
            .map(([styles], i) => `export const s${i} = create(${styles});\n`)
            .join(''),
      );
      const found = at({ changedFiles: [], addedFiles: [file] });
      expect(found.map(([, rule, line]) => [rule, line])).toEqual(
        written.map(([, rule], i) => [rule, i + 2]),
      );
    } finally {
      project.session.close();
    }
  });
});

describe('the repaired differences', () => {
  test('null removes what only a resource supplies', () => {
    const { system } = systemOf('resources');
    const { descriptors } = system.snapshot.properties;
    const only = Object.values(system.snapshot.tooling.manifest.resources)
      .flatMap(({ properties }) => properties)
      .filter((key) => !Object.hasOwn(descriptors, key) && key !== '$use');
    expect(only.length).toBeGreaterThan(5);
    for (const key of only) {
      expect([key, accepted('resources', { [key]: null })]).toEqual([
        key,
        true,
      ]);
      expect([key, accepted('plain', { [key]: null })]).toEqual([key, false]);
      expect([key, accepted('private', { [key]: null })]).toEqual([key, false]);
    }
  });

  test('that null has the refusal of the resource in a historical mode', () => {
    const { definition } = systemOf('resources');
    const older = compiler.buildDesignSystem(
      definition,
      { styleResolution: 'application-order' },
      { files: FILES },
    );
    const verdictOf = (key, value) =>
      compilerVerdict(older, { [key]: value })?.[0].rule ?? null;
    for (const [name, { properties }] of Object.entries(
      older.snapshot.tooling.manifest.resources,
    ))
      for (const key of properties)
        if (key !== '$use')
          expect([key, verdictOf(key, null)]).toEqual([
            key,
            verdictOf(key, ['$resource', name]),
          ]);
  });

  test('a list shows the fields of its row alone (#536, note 2)', () => {
    const { system } = systemOf('resources');
    const design = compiler.generateDesignSystemDeclarations(system.snapshot);
    const animation = (fields) =>
      `create({ box: { animation: [{ animationDuration: token('durations.a'), ${fields} }] } });`;
    const { messages, faults } = checkTypes([
      {
        design,
        lines: [
          animation("animationName: ['$resource', 'keyframesOne']"),
          animation("animationDirection: 'reverse'"),
          animation(
            "animationName: ['$resource', 'keyframesOne'], animationDirection: 'reverse'",
          ),
          'create({ box: { color: {} } });',
        ],
      },
    ]);
    expect(faults).toEqual([]);
    expect([...messages[0].keys()]).toEqual([1, 2, 3]);
  });
});
