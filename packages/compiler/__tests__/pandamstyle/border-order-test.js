/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #595: two border requests that set one longhand have one order, the more
 * specific one, however they meet: in one style, by `props`, in a recipe, under
 * a condition, in a `declarations` resource or from a package. What Chromium
 * computes is in `border-cascade-test.js`.
 */

const fs = require('fs');
const path = require('path');

const {
  differential,
  loadCompiler,
  openProject,
} = require('./session-helpers');

const compiler = loadCompiler();
const STYLES = ['none', 'solid', 'dashed'];

// "Which declaration wins" of docs/reference/property-values.md, the weakest
// first. Each one sets a style on the top side in some writing mode.
const record = (key) => (style) => ({ [key]: [{ borderStyle: style }] });
const LEVELS = [
  { border: record('border') },
  {
    borderBlock: record('borderBlock'),
    borderInline: record('borderInline'),
  },
  { borderStyle: (style) => ({ borderStyle: style }) },
  { borderInlineStyle: (style) => ({ borderInlineStyle: [style, style] }) },
  {
    borderBlockStart: record('borderBlockStart'),
    borderInlineStart: record('borderInlineStart'),
    borderInlineEnd: record('borderInlineEnd'),
    borderBlockEnd: record('borderBlockEnd'),
  },
  {
    borderTop: record('borderTop'),
    borderRight: record('borderRight'),
    borderBottom: record('borderBottom'),
    borderLeft: record('borderLeft'),
  },
  { borderBlockStyle: (style) => ({ borderBlockStyle: [style, style] }) },
];
// Every pair of two levels: the weaker one is `solid`, the stronger `dashed`.
const PAIRS = LEVELS.flatMap((weaker, i) =>
  LEVELS.slice(i + 1).flatMap((stronger) =>
    Object.entries(weaker).flatMap(([low, solid]) =>
      Object.entries(stronger).map(([high, dashed]) => [
        `${low} < ${high}`,
        solid('solid'),
        dashed('dashed'),
      ]),
    ),
  ),
);

const definition = (extra = {}) => ({
  systemId: 'border-order',
  conditions: { hover: ':hover', wide: '@media (min-width: 40rem)' },
  propertyDomains: {
    borderStyle: { values: STYLES },
    ...Object.fromEntries(
      [
        ...['BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd'],
        ...['Top', 'Right', 'Bottom', 'Left'],
      ].map((side) => [`border${side}Style`, { values: STYLES }]),
    ),
  },
  ...extra,
});

// What the project reads of a package: its identity.
const FILES = { package: () => ({ name: '@acme/brand', version: '1.0.0' }) };

/** The styles that the classes set, in the order in which they apply. */
function applied(system, className) {
  const own = className.split(' ');
  const text = system.renderCss();
  return own
    .map((name) => ({ at: text.lastIndexOf(`.${name}`), name }))
    .sort((a, b) => a.at - b.at)
    .map(({ name }) => {
      expect(text).toContain(`.${name}`);
      const rule = text.slice(text.lastIndexOf(`.${name}`));
      return /style:(solid|dashed)/.exec(rule.slice(0, rule.indexOf('}')))[1];
    });
}

const both = (a, b) => [
  [a, b],
  [b, a],
];

test.each(PAIRS)('%s in each way to join them', (_name, solid, dashed) => {
  const recipe = (base, variants = {}, compoundVariants = []) => ({
    base,
    variants,
    ...(compoundVariants.length === 0 ? {} : { compoundVariants }),
  });
  const recipes = Object.fromEntries(
    both(solid, dashed).flatMap(([a, b], i) => [
      [`base${i}`, recipe(a, { on: { yes: b } })],
      [`axes${i}`, recipe({}, { one: { yes: a }, two: { yes: b } })],
      [
        `compound${i}`,
        recipe({}, { one: { yes: a } }, [{ one: 'yes', css: b }]),
      ],
    ]),
  );
  const set = { kind: 'declarations', value: { ...dashed, ...solid } };
  const brand = {
    format: 1,
    url: 'file:///brand/index.js',
    recipes: { box: recipe(dashed, { on: { yes: solid } }) },
    resources: { set },
  };
  const system = compiler.buildDesignSystem(
    definition({ recipes, resources: { set }, packages: { brand } }),
    {},
    { files: FILES },
  );
  const under = (style) =>
    Object.fromEntries(
      Object.entries(style).map(([key, value]) => [key, { hover: value }]),
    );
  const { compiled } = system.create({
    solid,
    dashed,
    inOrder: { ...solid, ...dashed },
    reversed: { ...dashed, ...solid },
    set: { $use: ['$resource', 'set'] },
    packaged: { $use: ['$resource', 'brand.set'] },
    wide: { _wide: { ...dashed, ...solid } },
    hover: { ...under(dashed), ...under(solid) },
    solidHover: under(solid),
    dashedHover: under(dashed),
  });
  const classes = (...refs) => system.props(...refs).className;
  const select = { on: 'yes' };
  const ways = {
    inOrder: classes(compiled.inOrder),
    reversed: classes(compiled.reversed),
    props: classes(compiled.solid, compiled.dashed),
    propsReversed: classes(compiled.dashed, compiled.solid),
    set: classes(compiled.set),
    packaged: classes(compiled.packaged),
    wide: classes(compiled.wide),
    hover: classes(compiled.hover),
    hoverProps: classes(compiled.dashedHover, compiled.solidHover),
    recipeOfPackage: classes(system.recipes['brand.box'](select)),
    ...Object.fromEntries(
      [0, 1].flatMap((i) => [
        [`base${i}`, classes(system.recipes[`base${i}`](select))],
        [
          `axes${i}`,
          classes(system.recipes[`axes${i}`]({ one: 'yes', two: 'yes' })),
        ],
        [
          `compound${i}`,
          classes(system.recipes[`compound${i}`]({ one: 'yes' })),
        ],
      ]),
    ),
  };
  expect(
    Object.entries(ways)
      .map(([way, className]) => [way, applied(system, className).join(' ')])
      .filter(([, order]) => order !== 'solid dashed'),
  ).toEqual([]);
});

test('a condition decides before the level of the request', () => {
  // The smallest difference between two conditions: `:first-child` and
  // `:first-of-type` of another element, 0.01.
  const system = compiler.buildDesignSystem(
    definition({
      markers: ['card'],
      conditions: Object.fromEntries(
        ['first-child', 'first-of-type'].map((state, i) => [
          i === 0 ? 'lighter' : 'heavier',
          { marker: 'card', relation: 'ancestor', selector: `:${state}` },
        ]),
      ),
    }),
  );
  const { compiled } = system.create({
    a: {
      borderTop: { lighter: [{ borderStyle: 'solid' }] },
      borderStyle: { heavier: 'dashed' },
      borderBlockStart: { heavier: [{ borderStyle: 'dashed' }] },
    },
  });
  expect(applied(system, system.props(compiled.a).className)).toEqual([
    'solid',
    'dashed',
    'dashed',
  ]);
});

test('application-order: a shorthand removes each longhand that it covers', () => {
  // By name: what each family has of sides, and how it writes them.
  const sides = {
    Block: ['BlockStart', 'BlockEnd', 'Top', 'Bottom'],
    Inline: ['InlineStart', 'InlineEnd', 'Left', 'Right'],
  };
  const families = [
    ...['margin', 'padding'].map((name) => [(side) => `${name}${side}`]),
    [
      (side) =>
        /Block|Inline|^$/.test(side) ? `inset${side}` : side.toLowerCase(),
    ],
    ...['Width', 'Style', 'Color'].map((part) => [
      (side) => `border${side}${part}`,
    ]),
  ];
  const left = [];
  let count = 0;
  for (const [nameOf] of families) {
    const covered = { ...sides, '': Object.values(sides).flat() };
    for (const [axis, names] of Object.entries(covered)) {
      for (const side of names) {
        const [longhand, shorthand] = [nameOf(side), nameOf(axis)];
        const [compiled] = compiler.lowerAtomicStyles(
          { a: { [longhand]: '1px' }, b: { [shorthand]: '2px' } },
          compiler.normalizeEngineOptions({
            styleResolution: 'application-order',
          }),
        );
        const merged = { ...compiled.a, ...compiled.b };
        const classes = Object.entries(merged)
          .filter(([key, value]) => key !== '$$css' && value !== null)
          .map(([, value]) => value);
        count++;
        if (classes.length !== 1) left.push(`${longhand} + ${shorthand}`);
      }
    }
  }
  expect(count).toBe(96);
  expect(left).toEqual([]);
});

test('without a side record, no order changes', () => {
  // The names at the level of a shorthand, in the order of their text.
  const system = compiler.buildDesignSystem(
    definition({
      tokens: {
        colors: { c: { value: '#123456', visibility: 'public' } },
        radii: { r: { value: '4px', visibility: 'public' } },
      },
    }),
  );
  const { injected } = system.create({
    a: {
      borderStyle: 'solid',
      borderRadius: compiler.token('radii.r'),
      borderInlineColor: compiler.token('colors.c'),
      borderColor: compiler.token('colors.c'),
    },
    b: { border: [{ borderStyle: 'solid' }] },
  });
  const sheet = Object.values(injected).map(({ priority }) => priority);
  expect(sheet.sort()).toEqual([1000, 2000, 2000, 2000, 2000]);
});

test('an edit that adds or removes a stronger record publishes as a full build does', () => {
  // The variant that keeps the sheet and places the rules of an edit in it.
  const project = openProject('valid', {
    publishVariant: 'session_incremental_publish_css',
  });
  const source = fs.readFileSync(project.sharedDefinitionPath, 'utf8');
  expect(source).toContain('conditions: {');
  fs.writeFileSync(
    project.sharedDefinitionPath,
    source.replace(
      'conditions: {',
      `propertyDomains: ${JSON.stringify(definition().propertyDomains)}, conditions: {`,
    ),
  );
  const file = project.src('src', 'borders.js');
  const agree = (style, changes = {}) => {
    fs.writeFileSync(
      file,
      `import { create } from '../generated/design.pandamstyle';\nexport const s = create({ a: ${JSON.stringify(style)} });\n`,
    );
    const { findings, validation } = differential(project, 'borders', {
      changedFiles: [file],
      ...changes,
    });
    expect(findings).toEqual([]);
    expect(validation.ok).toBe(true);
    const css = fs.readFileSync(
      path.join(project.outDir, 'styles.css'),
      'utf8',
    );
    return [css.indexOf('border-style:solid'), css.indexOf('border-top')];
  };
  const weak = { borderStyle: 'solid' };
  const strong = { borderTop: [{ borderStyle: 'dashed' }] };
  agree(weak, { definition: project.reloadDefinition() });
  for (const style of [
    { ...strong, ...weak },
    { ...weak, ...strong },
  ]) {
    const [part, side] = agree(style);
    expect(part).toBeGreaterThan(-1);
    expect(side).toBeGreaterThan(part);
    expect(agree(weak)[1]).toBe(-1);
  }
});
