/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.1 (#68): recipes with responsive selections, without a browser. What
 * Chromium computes is in `responsive-render-test.js`.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { definitionWith, openAgentProject } = require('./agent-helpers');
const {
  differential,
  loadCompiler,
  measure,
  openProject,
} = require('./session-helpers');

const compiler = loadCompiler();
const { token } = compiler;
const REPO = path.resolve(__dirname, '../../../..');
const open = (value) => ({ value, visibility: 'public' });
const ref = (name) => ['$resource', name];

const CONDITIONS = {
  sm: '@media (min-width: 30rem)',
  md: '@media (min-width: 48rem)',
  lg: '@media (width >= 64rem)',
  boxed: '@container card (min-width: 20rem)',
  wideBox: '@container card (min-width: 30rem)',
  otherBox: '@container (min-width: 30rem)',
  px: '@media (min-width: 900px)',
  same: '@media (min-width: 48em)',
  max: '@media (max-width: 48rem)',
  range: '@media (min-width: 10rem) and (max-width: 20rem)',
  screen: '@media screen and (min-width: 48rem)',
  dark: '@media (prefers-color-scheme: dark)',
  hover: ':hover',
  before: '::before',
  states: ':focus, :active',
  grid: '@supports (display: grid)',
  cardOn: { marker: 'card', relation: 'ancestor', selector: '[data-on]' },
  both: { all: ['md', 'hover'] },
};
const RESOURCES = {
  inter: {
    kind: 'fontFace',
    value: { family: 'Inter', faces: [{ src: [{ local: 'Inter' }] }] },
  },
  pulse: { kind: 'keyframes', value: { '50%': { opacity: 0.5 } } },
  attention: { kind: 'animation', value: [{ animationName: ref('pulse') }] },
  raised: { kind: 'transform', value: [{ translateY: token('spacing.a') }] },
  glow: {
    kind: 'gradient',
    value: [
      {
        type: 'radial',
        colors: [
          token('colors.ink'),
          { color: token('colors.ink'), at: '60%' },
        ],
      },
    ],
  },
  hero: {
    kind: 'background',
    value: [{ image: ref('glow'), blend: 'screen', repeat: 'no-repeat' }],
  },
  banner: {
    kind: 'asset',
    value: { url: 'https://cdn.example.com/banner.webp' },
  },
  picture: { kind: 'background', value: [{ image: ref('banner') }] },
  glass: { kind: 'filter', value: [{ blur: '8px' }] },
  edge: { kind: 'border', value: [{ borderStyle: 'solid' }] },
  surface: {
    kind: 'declarations',
    value: { border: ref('edge'), display: 'flex' },
  },
  shell: { kind: 'tracks', value: ['232px', { min: 0, max: '1fr' }] },
  areas: { kind: 'areas', value: [['nav', 'main']] },
  dots: { kind: 'dashArray', value: [1, 4] },
  notch: {
    kind: 'clipShape',
    value: [
      {
        polygon: [
          [0, 0],
          ['100%', 0],
          ['50%', '100%'],
        ],
      },
    ],
  },
  round: { kind: 'floatShape', value: [{ circle: '50%' }] },
  alternates: { kind: 'fontFeatures', value: [['ss01', 1]] },
  grade: { kind: 'fontVariations', value: [['GRAD', 88]] },
  french: { kind: 'quotes', value: [['«', '»']] },
  dot: { kind: 'hyphen', value: ['\u00b7'] },
  arrow: { kind: 'svgMarker', value: [{ id: 'arrow' }] },
  bars: {
    kind: 'scrollbarColors',
    value: [{ thumb: token('colors.ink'), track: token('colors.accent') }],
  },
  section: { kind: 'counter', value: { start: 0, step: 1 } },
  chapter: { kind: 'counterGroup', value: [ref('section')] },
  number: {
    kind: 'content',
    value: [
      { counters: ref('section'), separator: '.', style: 'decimal' },
      ' {:;} ',
    ],
  },
};
const system = (recipes, more = {}) =>
  compiler.buildDesignSystem({
    systemId: 'ce101',
    markers: ['card'],
    conditions: CONDITIONS,
    tokens: {
      spacing: { a: open('4px'), b: open('8px') },
      colors: {
        ink: open('#111'),
        accent: open({
          default: ['#3b5bdb', 'oklch(0.55 0.2 264)'],
          md: 'red',
        }),
      },
      sizes: { page: open(['100vh', '100dvh']) },
      durations: { quick: open('150ms') },
      fontFamilies: { body: open([ref('inter'), 'serif']) },
    },
    resources: { inter: RESOURCES.inter },
    recipes,
    ...more,
  });
const BUTTON = {
  base: { display: 'inline-flex' },
  variants: {
    size: {
      sm: { padding: token('spacing.a') },
      lg: { padding: token('spacing.b'), _hover: { opacity: 0.8 } },
    },
    tone: { loud: { color: token('colors.ink') }, quiet: { color: null } },
    flag: { true: { opacity: 0.5 }, false: { opacity: 1 } },
  },
  defaultVariants: { size: 'sm' },
  compoundVariants: [{ size: 'lg', tone: 'loud', css: { overflow: 'hidden' } }],
};
const RESPONSIVE = { ...BUTTON, responsive: ['lg', 'md'] };

/** The entries of a style of `create()`. */
const entriesOf = (style) =>
  Object.entries(style).filter(([key]) => key !== '$$css');
const errorsOf = (run) => {
  try {
    run();
  } catch (error) {
    return error.diagnostics ?? [error];
  }
  return [];
};

// ------------------------------------------------------------- vocabulary ---

const FAMILIES = {
  'a frame animation': {
    animationName: { base: ref('pulse'), dark: 'none' },
    animationDuration: token('durations.quick'),
  },
  'an animation record': { animation: ref('attention') },
  'a transform': { transform: { hover: ref('raised'), base: 'none' } },
  'a gradient': { backgroundImage: ref('glow') },
  'layers with blending': { background: ref('hero') },
  'a file': { background: ref('picture') },
  'generated content': { _before: { content: ref('number') } },
  counters: {
    counterReset: ref('chapter'),
    counterIncrement: ref('section'),
  },
  'a font family with a file': { fontFamily: token('fontFamilies.body') },
  'font settings': {
    fontFeatureSettings: ref('alternates'),
    fontVariationSettings: ref('grade'),
    quotes: ref('french'),
  },
  filters: { filter: ref('glass'), backdropFilter: ref('glass') },
  'a set of declarations': { $use: ref('surface') },
  grids: {
    gridTemplateColumns: ref('shell'),
    gridTemplateAreas: ref('areas'),
  },
  shapes: {
    clipPath: ref('notch'),
    shapeOutside: ref('round'),
    strokeDasharray: ref('dots'),
  },
  'a hyphen, a marker and a scrollbar': {
    hyphenateCharacter: ref('dot'),
    marker: ref('arrow'),
    markerEnd: ref('arrow'),
    scrollbarColor: ref('bars'),
  },
  'fallback values': {
    height: token('sizes.page'),
    color: { base: token('colors.accent'), hover: token('colors.ink') },
  },
  'bundles of text': { lineClamp: 2, textOverflow: 'ellipsis' },
  'sides and values': {
    padding: [token('spacing.a'), token('spacing.b')],
    paddingLeft: token('spacing.b'),
    margin: token('spacing.a'),
  },
  'a prefixed property': { userSelect: 'none' },
  'conditions of each kind': {
    opacity: {
      base: 0.1,
      md: 0.2,
      dark: 0.3,
      boxed: 0.4,
      grid: 0.5,
      states: 0.6,
      cardOn: 0.7,
      both: 0.8,
      sm: { hover: 0.9 },
    },
  },
};
const DOMAINS = {
  opacity: { values: Array.from({ length: 10 }, (_, i) => (i + 1) / 10) },
  lineClamp: { values: [2] },
  textOverflow: { values: ['ellipsis'] },
  userSelect: { values: ['none'] },
};

const rulesOf = (injected, name) =>
  Object.entries(injected)
    .filter(([key]) => key.split(':')[0] === name)
    .map(([, { ltr, rtl, priority }]) => ({ ltr, rtl, priority }));

describe('the vocabulary of a recipe is the one of create()', () => {
  const names = Object.keys(FAMILIES);
  const recipes = Object.fromEntries(
    names.flatMap((name, index) => {
      const css = FAMILIES[name];
      return Object.entries({
        base: { base: css },
        branch: { variants: { on: { true: css } } },
        slot: { slots: ['root'], base: { root: css } },
        compound: {
          variants: { on: { true: {} }, off: { true: {} } },
          compoundVariants: [{ on: 'true', off: 'true', css }],
        },
      }).map(([place, recipe]) => [
        `${place}${index}`,
        {
          ...recipe,
          ...(recipe.variants === undefined ? {} : { responsive: ['md'] }),
        },
      ]);
    }),
  );
  const built = system(recipes, {
    resources: RESOURCES,
    resourceOrigins: ['https://cdn.example.com'],
    propertyDomains: DOMAINS,
  });

  test.each(names)('%s', (name) => {
    const index = names.indexOf(name);
    const { compiled, injected } = built.create({ a: FAMILIES[name] });
    const entries = entriesOf(compiled.a);
    expect(entries.length).toBeGreaterThan(0);
    const own = (place) => built.recipes[`${place}${index}`];
    expect(own('base')().entries).toEqual(entries);
    expect(own('slot')().root.entries).toEqual(entries);
    expect(own('branch')({ on: true }).entries).toEqual(entries);
    expect(own('compound')({ on: true, off: true }).entries).toEqual(entries);

    // Each state has the same rules inside its range.
    const ranges = [
      '@media not all and (min-width: 48rem){',
      '@media (min-width: 48rem){',
    ];
    const { classes } = own('branch').spec.responsive;
    for (const [, className] of entries) {
      const rules = rulesOf(injected, className);
      expect(rules.length).toBeGreaterThan(0);
      classes[className].forEach((copy, state) => {
        const inside = (text) =>
          text == null
            ? text
            : `${ranges[state]}${text.replaceAll(className, copy)}}`;
        expect(rulesOf(built.injected, copy)).toEqual(
          rules.map(({ ltr, rtl, priority }) => ({
            ltr: inside(ltr),
            rtl: inside(rtl),
            priority,
          })),
        );
      });
    }
    expect(own('branch')({ on: { md: true } }).entries).toEqual(
      entries.map(([key, className]) => [
        key,
        classes[className][1],
        expect.any(Number),
      ]),
    );
  });
});

// ------------------------------------------------------------- selections ---

describe('a selection', () => {
  const built = system({ plain: BUTTON, wide: RESPONSIVE });
  const { plain, wide } = built.recipes;

  test('a static one is that of the recipe without the option', () => {
    const values = {
      size: [undefined, 'sm', 'lg'],
      tone: [undefined, 'loud', 'quiet'],
      flag: [undefined, true, false, 'false'],
    };
    let compared = 0;
    for (const size of values.size)
      for (const tone of values.tone)
        for (const flag of values.flag) {
          expect(wide({ size, tone, flag })).toEqual(
            plain({ size, tone, flag }),
          );
          compared++;
        }
    expect(compared).toBe(36);
  });

  test('a map with one value in all states is the static selection', () => {
    expect(wide({ size: { base: 'lg', lg: 'lg' } })).toEqual(
      plain({ size: 'lg' }),
    );
    expect(wide({ size: { default: 'lg' } })).toEqual(plain({ size: 'lg' }));
    // Without `base`, the default of the axis.
    expect(wide({ size: { md: 'sm' } })).toEqual(plain({ size: 'sm' }));
  });

  test('false is a value, and compounds match by state', () => {
    const last = (selection) => plain(selection).entries.at(-1);
    const { classes } = wide.spec.responsive;
    const [key, off] = last({ flag: false });
    const [, on] = last({ flag: true });
    expect(wide({ flag: { base: false, md: true } }).entries.at(-1)).toEqual([
      key,
      [off, classes[on][1], classes[on][2]].join(' '),
      0,
    ]);
    const [compound, hidden] = last({ size: 'lg', tone: 'loud' });
    expect(
      wide({ size: { md: 'lg' }, tone: { lg: 'loud' } }).entries.at(-1),
    ).toEqual([compound, classes[hidden][2], 1]);
  });

  test('a later style replaces all states, and an earlier one stays below', () => {
    const { compiled } = built.create({
      a: { padding: token('spacing.b'), color: token('colors.ink') },
    });
    const [padding, color] = entriesOf(compiled.a);
    const names = (props) => props.className.split(' ');
    const selection = wide({ size: { base: 'sm', md: 'lg' } });
    expect(names(built.props(selection, compiled.a))).toContain(padding[1]);
    expect(built.props(selection, compiled.a)).toEqual(
      built.props(wide({ size: { md: 'sm' } }), selection, compiled.a),
    );
    const own = selection.entries.find(([key]) => key === padding[0]);
    expect(names(built.props(selection, compiled.a))).not.toEqual(
      expect.arrayContaining([own[1].split(' ')[0]]),
    );
    // A removal in some states cannot keep the earlier class in the others.
    const partial = wide({ tone: { md: 'quiet' } });
    expect(() => built.props(compiled.a, partial)).toThrow(
      expect.objectContaining({
        code: 'PMS_UNVERIFIED_PROPS_SOURCE',
        rule: 'runtime.props-partial-state',
      }),
    );
    expect(names(built.props(partial, compiled.a))).toContain(color[1]);
  });

  test('two partial selections of one property do not meet', () => {
    const partial = wide({ tone: { md: 'loud' } });
    expect(() => built.props(partial, partial)).toThrow(
      /cannot keep this earlier style/,
    );
    const { compiled } = built.create({ a: { color: token('colors.accent') } });
    expect(built.props(compiled.a, partial).className.split(' ')).toContain(
      entriesOf(compiled.a)[0][1],
    );
  });

  test('refused maps', () => {
    const of = (selection) => {
      const [{ code, rule, message, context }] = errorsOf(() =>
        wide(selection),
      );
      return [
        code,
        rule,
        message.replace(`${code}: `, ''),
        context.condition ?? context.value,
      ];
    };
    const map = ['PMS_UNKNOWN_CONDITION', 'recipe.responsive-map'];
    const value = ['PMS_INVALID_VARIANT_VALUE', 'recipe.bounded-domain'];
    const takes = 'It takes base, md, lg.';
    const own = (key) => JSON.parse(`{"${key}":"sm"}`);
    expect(of({ size: {} })).toEqual([
      ...map,
      `The map of wide.size is empty. ${takes}`,
      undefined,
    ]);
    expect(of({ size: { base: 'sm', default: 'lg' } })[2]).toBe(
      `The map of wide.size has both base and default. ${takes}`,
    );
    for (const name of ['sm', 'absent', 'hover', '__proto__', 'constructor'])
      expect(of({ size: own(name) })).toEqual([
        ...map,
        `The map of wide.size cannot use "${name}". ${takes}`,
        name,
      ]);
    for (const name of ['xl', '__proto__', 'constructor', 'toString'])
      expect(of({ size: { md: name } }).slice(0, 2)).toEqual(value);
    expect(of({ size: { md: null } }).slice(0, 2)).toEqual(value);
    expect(of({ size: { md: { base: 'sm' } } }).slice(0, 2)).toEqual(value);
    expect(of({ size: ['sm'] }).slice(0, 2)).toEqual(value);
    expect(of(JSON.parse('{"__proto__":{"md":"sm"}}'))[0]).toBe(
      'PMS_INVALID_VARIANT_KEY',
    );
    // Without the option, the refusal of the base.
    const [error] = errorsOf(() => plain({ size: { md: 'lg' } }));
    expect(error).toMatchObject({
      code: 'PMS_INVALID_VARIANT_VALUE',
      message: expect.stringContaining(
        'Value for plain.size must be a finite scalar.',
      ),
    });
  });
});

// ------------------------------------------------------------- definition ---

describe('a definition', () => {
  const problem = (responsive, recipe = BUTTON) => {
    const [first] = errorsOf(() => system({ r: { ...recipe, responsive } }));
    return first && [first.code, first.rule, first.context.reason];
  };
  const RULE = 'definition.recipes.responsive';
  const INVALID = 'PMS_INVALID_RECIPE';

  test.each([
    ['no list', 'md', INVALID, 'shape'],
    ['an empty list', [], INVALID, 'shape'],
    ['a repeated name', ['md', 'md'], INVALID, 'shape'],
    ['a number', [1], INVALID, 'shape'],
    ['an unknown name', ['absent'], 'PMS_UNKNOWN_CONDITION', 'unknown'],
    ['a hostile name', ['__proto__'], 'PMS_UNKNOWN_CONDITION', 'unknown'],
    ['an inherited name', ['constructor'], 'PMS_UNKNOWN_CONDITION', 'unknown'],
    ['a state', ['hover'], INVALID, 'not-a-minimum-width'],
    ['a scheme', ['dark'], INVALID, 'not-a-minimum-width'],
    ['a maximum', ['max'], INVALID, 'not-a-minimum-width'],
    ['a range', ['range'], INVALID, 'not-a-minimum-width'],
    ['a media type', ['screen'], INVALID, 'not-a-minimum-width'],
    ['an intersection', ['both'], INVALID, 'not-a-minimum-width'],
    ['a relation', ['cardOn'], INVALID, 'not-a-minimum-width'],
    ['the viewport and a container', ['md', 'boxed'], INVALID, 'other-axis'],
    ['two containers', ['boxed', 'otherBox'], INVALID, 'other-axis'],
    ['two units', ['md', 'px'], INVALID, 'other-unit'],
    ['equal widths', ['md', 'same'], INVALID, 'same-width'],
  ])('refuses %s', (_, responsive, code, reason) => {
    expect(problem(responsive)).toEqual([code, RULE, reason]);
  });

  test('refuses the option without variants, and a private recipe says no name', () => {
    expect(problem(['md'], { base: {} })).toEqual([
      INVALID,
      RULE,
      'no-variants',
    ]);
    const [{ message, context }] = errorsOf(() =>
      system({
        secret: { ...BUTTON, visibility: 'private', responsive: ['max'] },
      }),
    );
    expect(JSON.stringify([message, context])).not.toMatch(/secret|"max"/);
  });

  test('sorts by width, and a container is one axis', () => {
    const specOf = (responsive) =>
      system({ r: { ...BUTTON, responsive } }).recipes.r.spec.responsive;
    expect(specOf(['lg', 'sm', 'md'])).toEqual(specOf(['sm', 'md', 'lg']));
    expect(specOf(['lg', 'sm', 'md']).conditions).toEqual(['sm', 'md', 'lg']);
    expect(specOf(['wideBox', 'boxed']).conditions).toEqual([
      'boxed',
      'wideBox',
    ]);
  });

  test('refuses a seventh condition and too many rules, with the numbers', () => {
    const widths = Object.fromEntries(
      Array.from({ length: 7 }, (_, i) => [
        `w${i}`,
        `@media (min-width: ${20 + i}rem)`,
      ]),
    );
    const names = Object.keys(widths);
    // Each value of the axis has 10 classes of its own.
    const wide = (values, count) =>
      system(
        {
          r: {
            variants: {
              size: Object.fromEntries(
                Array.from({ length: values }, (_, i) => [
                  `v${i}`,
                  Object.fromEntries(
                    names
                      .concat('base', 'hover', 'dark')
                      .map((name) => [name, (i + 1) / 1000])
                      .map(([name, value]) => [`_${name}`, { opacity: value }])
                      .filter(([name]) => name !== '_base')
                      .concat([['opacity', (i + 1) / 1000]]),
                  ),
                ]),
              ),
            },
            responsive: names.slice(0, count),
          },
        },
        {
          conditions: { ...CONDITIONS, ...widths },
          propertyDomains: {
            opacity: {
              values: Array.from({ length: values }, (_, i) => (i + 1) / 1000),
            },
          },
        },
      );
    expect(errorsOf(() => wide(1, 7))[0]).toMatchObject({
      code: INVALID,
      rule: RULE,
      message: expect.stringMatching(
        / 7 responsive conditions .* limit is 6\./,
      ),
      context: { reason: 'limit', entity: { recipe: 'r' } },
    });
    expect(
      Object.keys(wide(20, 4).recipes.r.spec.responsive.classes),
    ).toHaveLength(200);
    const { value: result, counters } = measure(() =>
      errorsOf(() => wide(21, 4)),
    );
    expect(result[0]).toMatchObject({
      code: INVALID,
      rule: RULE,
      message: expect.stringMatching(
        / 1050 rules for its 5 states and the limit is 1000\. Remove a responsive condition, or move to the base /,
      ),
      context: { reason: 'rule-limit', entity: { recipe: 'r' } },
    });
    // The refusal comes before the work.
    expect(counters.recipe_state_rules ?? 0).toBe(0);
  });
});

// ------------------------------------------------- a page, types and agents ---

const HEADER =
  "import { create, props, recipes, token } from '../generated/design.pandamstyle';\n";
const PAGE = 'src/probe.js';
// The stylesheet that the hosts publish, kept from one revision to the next.
const publishVariant = 'session_incremental_publish_css';
const responsiveDefinition = (fixture, edit = () => {}) =>
  definitionWith(fixture, (definition) => {
    definition.conditions = { ...definition.conditions, md: CONDITIONS.md };
    definition.recipes.button.responsive = ['md'];
    edit(definition);
  });

describe('a page', () => {
  let project;
  const compile = (source) => {
    fs.writeFileSync(project.src(PAGE), HEADER + source);
    return project.revise();
  };
  beforeAll(() => {
    const base = openProject('valid', { trackRevisions: true });
    base.session.close?.();
    // Conditions inside the ranges: their order is not the one of the text.
    const definition = responsiveDefinition(base, ({ conditions, recipes }) => {
      conditions.tiny = '@media (min-width: 200px)';
      conditions.narrow = '@media (max-width: 400px)';
      const { sm, md } = recipes.button.variants.size;
      sm.opacity = { base: 0.5, wide: 0.6, tiny: 0.7, reducedMotion: 0.8 };
      md.opacity = { narrow: 0.4, wide: 0.7, tiny: 0.6, hover: 0.9 };
    });
    project = {
      ...base,
      definition,
      session: compiler.createProjectSession({
        definition,
        publishVariant,
        roots: base.roots,
        outDir: base.outDir,
        designSystemFile: base.config.designSystemFile,
        engineOptions: base.config.engineOptions,
      }),
      revise() {
        this.session.applyChanges({});
        const validation = this.session.validate();
        if (validation.ok) this.session.compile();
        return validation;
      },
    };
  });
  afterAll(() => project.session.close?.());

  test('a literal map leaves only names of classes', () => {
    const validation = compile(
      "export const b = props(recipes.button({ size: { base: 'sm', md: 'md' } }));",
    );
    expect(
      validation.diagnostics.filter((d) => d.severity === 'error'),
    ).toEqual([]);
    const css = fs.readFileSync(
      path.join(project.outDir, 'styles.css'),
      'utf8',
    );
    expect(css).toContain('@media (min-width: 48rem){');
    const files = fs
      .readdirSync(project.outDir, { recursive: true })
      .filter((file) => file.endsWith('probe.js'));
    expect(files).toHaveLength(1);
    const code = fs.readFileSync(path.join(project.outDir, files[0]), 'utf8');
    expect(code).not.toMatch(/recipes\.button|@media|style=|48rem/);
  });

  test('the session orders the rules as the compiler does', () => {
    const { ok } = compile(
      'const s = create({ a: { opacity: { base: 0.5, tiny: 0.8, wide: 0.6 } } });\nexport const B = (p) => props(recipes.button(p), s.a);',
    );
    expect(ok).toBe(true);
    const built = compiler.buildDesignSystem(project.definition);
    const page = built.create({
      a: { opacity: { base: 0.5, tiny: 0.8, wide: 0.6 } },
    });
    const injected = { ...built.injected, ...page.injected };
    const linesOf = (css) => css.split('\n').filter((line) => line !== '');
    const own = linesOf(
      compiler.processStylexRules(
        Object.entries(injected).map(([key, { priority, ...rule }]) => [
          key,
          rule,
          priority,
        ]),
        { useLayers: false },
      ),
    );
    const published = linesOf(
      fs.readFileSync(path.join(project.outDir, 'styles.css'), 'utf8'),
    );
    const copies = own.filter((line) => line.includes('48rem'));
    expect(copies.length).toBeGreaterThan(20);
    const rules = own.filter((line) => /^[.@]/.test(line));
    expect(published.filter((line) => rules.includes(line))).toEqual(
      rules.filter((line) => published.includes(line)),
    );
    for (const line of copies) expect(published).toContain(line);
  });

  test.each([
    [
      'size: { base: "sm", hover: "md" }',
      'hover: "md"',
      'PMS_UNKNOWN_CONDITION',
    ],
    ['size: { base: "sm", nope: "md" }', 'nope: "md"', 'PMS_UNKNOWN_CONDITION'],
    ['size: { base: "sm", md: "xl" }', 'md: "xl"', 'PMS_INVALID_VARIANT_VALUE'],
    ['size: {}', '{}', 'PMS_UNKNOWN_CONDITION'],
    [
      'size: { base: "sm", default: "md" }',
      '{ base: "sm"',
      'PMS_UNKNOWN_CONDITION',
    ],
  ])('refuses %s at its place', (axis, place, code) => {
    const source = `export const b = recipes.button({\n  ${axis} });`;
    const { ok, diagnostics } = compile(source);
    expect(ok).toBe(false);
    const [record] = diagnostics.filter((d) => d.severity === 'error');
    expect(record.code).toBe(code);
    const { line, column } = record.location;
    if (line === undefined) throw new Error(JSON.stringify(record));
    expect([line, column]).toEqual([3, `  ${axis}`.indexOf(place) + 1]);
  });

  test('a computed key is the constant that it names', () => {
    const built = (constants, selection) => {
      const validation = compile(
        `${constants}\nexport const a = props(recipes.button(${selection}));`,
      );
      expect(validation.diagnostics).toEqual([]);
      const file = fs
        .readdirSync(project.outDir, { recursive: true })
        .find((name) => name.endsWith('probe.js'));
      const code = fs.readFileSync(path.join(project.outDir, file), 'utf8');
      return code.slice(code.indexOf('export const a'));
    };
    for (const [constants, computed, literal] of [
      // The name of each constant is also a key that the selection could have.
      ["const md = 'base';", "{ size: { [md]: 'sm' } }", "{ size: 'sm' }"],
      [
        "const k = 'md';",
        "{ size: { base: 'sm', [k]: 'md' } }",
        "{ size: { base: 'sm', md: 'md' } }",
      ],
      [
        "const variant = 'size';",
        "{ [variant]: 'sm', variant: 'secondary' }",
        "{ size: 'sm', variant: 'secondary' }",
      ],
      [
        "const KEYS = { axis: 'size', at: 'md' };",
        "{ [KEYS.axis]: { base: 'sm', [`${KEYS.at}`]: 'md' } }",
        "{ size: { base: 'sm', md: 'md' } }",
      ],
      ['', "{ ['size']: { ['md']: 'sm' } }", "{ size: { md: 'sm' } }"],
    ])
      expect([computed, built(constants, computed)]).toEqual([
        computed,
        built('', literal),
      ]);
  });

  test('a computed key that is no constant, or no condition, is refused there', () => {
    const refusalOf = (line) => {
      const { diagnostics } = compile(line);
      expect(diagnostics).toHaveLength(1);
      const [{ code, rule, context, location }] = diagnostics;
      return [
        code,
        rule,
        context.problem ?? context.condition ?? context.value,
        line.slice(location.column - 1).split(/[\]:]/)[0],
      ];
    };
    const call = (selection) => `props(recipes.button(${selection}))`;
    const NOT_STATIC = ['PMS_NON_STATIC_VALUE', 'static-resolution'];
    for (const [parameter, selection, key] of [
      ['md', "{ size: { base: 'sm', [md]: 'md' } }", 'md'],
      ['size', "{ [size]: 'sm' }", 'size'],
      ['p', "{ variant: 'primary', [p.axis]: 'sm' }", 'p.axis'],
    ])
      expect(
        refusalOf(`export const A = (${parameter}) => ${call(selection)};`),
      ).toEqual([...NOT_STATIC, 'computed-key', key]);
    const constant = (text) => `const md = '${text}'; export const a = `;
    expect(
      refusalOf(
        constant('huge') + call("{ size: { base: 'sm', [md]: 'md' } }"),
      ),
    ).toEqual([
      'PMS_UNKNOWN_CONDITION',
      'recipe.responsive-map',
      'huge',
      '[md',
    ]);
    expect(
      refusalOf(constant('base') + call("{ size: { [md]: 'xl' } }")),
    ).toEqual([
      'PMS_INVALID_VARIANT_VALUE',
      'recipe.bounded-domain',
      'xl',
      '[md',
    ]);
  });

  test('a computed key beside a value of the props stays for the guard', () => {
    for (const selection of [
      "{ [axis]: 'sm', variant }",
      '{ size: { base: size, [axis]: size } }',
    ])
      expect(
        compile(
          `export const B = ({ axis, size, variant }) => props(recipes.button(${selection}));`,
        ).diagnostics,
      ).toEqual([]);
  });

  test('a value of the props stays for the bounded guard', () => {
    const { ok } = compile(
      'export const B = ({ size }) => props(recipes.button({ size: { base: "sm", md: size } }));',
    );
    expect(ok).toBe(true);
  });
});

describe('the generated module', () => {
  const core = require('../../../core/src/index.js');
  const NAMES = /\bdefine\w*RecipeSelector\b/g;
  const moduleOf = (recipes) => {
    const text = compiler.generateDesignSystemModule({
      designSystem: system(recipes),
    });
    const [line] = /^import \{.*$/m.exec(text);
    return {
      imports: line.match(NAMES),
      // Each recipe with the function that makes its selector.
      made: Array.from(text.matchAll(/\*\/ (define\w+)\((\{.*\})\);$/gm)).map(
        ([, name, spec]) => [name, JSON.parse(spec)],
      ),
    };
  };

  test('imports the runtime of the states only for a recipe that uses it', () => {
    const without = moduleOf({ plain: BUTTON });
    expect(without.imports).toEqual(['defineRecipeSelector']);
    expect(without.made.map(([name]) => name)).toEqual([
      'defineRecipeSelector',
    ]);
    const { imports, made } = moduleOf({ plain: BUTTON, wide: RESPONSIVE });
    expect(imports).toEqual([
      'defineRecipeSelector',
      'defineResponsiveRecipeSelector',
    ]);
    expect(made.map(([name, spec]) => [spec.recipeId, name])).toEqual([
      ['plain', 'defineRecipeSelector'],
      ['wide', 'defineResponsiveRecipeSelector'],
    ]);
  });

  test('selects as the compiler does', () => {
    const { recipes } = system({ plain: BUTTON, wide: RESPONSIVE });
    const { made } = moduleOf({ plain: BUTTON, wide: RESPONSIVE });
    const [plain, wide] = made.map(([name, spec]) => core[name](spec));
    const map = { size: { md: 'lg' }, tone: { lg: 'loud' } };
    expect(wide(map)).toEqual(recipes.wide(map));
    expect(() => plain(map)).toThrow('must be a finite scalar');
  });
});

describe('the generated types', () => {
  test('accept and refuse what the compiler does', () => {
    const cases = [
      ["wide({ size: 'sm' })", true],
      ["wide({ size: { base: 'sm', md: 'lg' } })", true],
      ["wide({ size: { default: 'sm', md: 'lg' } })", true],
      ["wide({ size: { md: 'lg' }, tone: { lg: 'loud' } })", true],
      ['wide({ flag: { base: false, lg: true } })', true],
      ['wide()', true],
      ['wide({ size: {} })', false],
      ["wide({ size: { base: 'sm', default: 'lg' } })", false],
      ["wide({ size: { sm: 'lg' } })", false],
      ["wide({ size: { md: 'xl' } })", false],
      ['wide({ size: { md: null } })', false],
      ["wide({ absent: { md: 'lg' } })", false],
      ["plain({ size: 'sm' })", true],
      ["plain({ size: { base: 'sm', md: 'lg' } })", false],
    ];
    const built = system({ plain: BUTTON, wide: RESPONSIVE });
    for (const [call, isAccepted] of cases) {
      // eslint-disable-next-line no-new-func
      const run = new Function('plain', 'wide', `return ${call};`);
      expect([
        call,
        errorsOf(() => run(built.recipes.plain, built.recipes.wide)).length ===
          0,
      ]).toEqual([call, isAccepted]);
    }
    fs.mkdirSync(path.join(REPO, 'out-pandamstyle'), { recursive: true });
    const root = fs.mkdtempSync(path.join(REPO, 'out-pandamstyle/ce101-'));
    try {
      const declarations = compiler.generateDesignSystemDeclarations(
        built.snapshot,
      );
      fs.writeFileSync(
        path.join(root, 'design.pandamstyle.d.ts'),
        declarations,
      );
      const file = path.join(root, 'page.ts');
      fs.writeFileSync(
        file,
        [
          "import { manifest, recipes } from './design.pandamstyle';",
          'const { plain, wide } = recipes;',
          "const names: readonly ['md', 'lg'] = manifest.recipes.wide.responsive;",
          'void names;',
          ...cases.flatMap(([call, isAccepted]) => [
            ...(isAccepted
              ? []
              : ['// @ts-expect-error The compiler refuses it.']),
            `${call};`,
          ]),
          '',
        ].join('\n'),
      );
      const { status, stdout } = spawnSync(
        path.join(REPO, 'node_modules/.bin/tsc'),
        [
          ...['--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022'],
          ...['--module', 'ESNext', '--moduleResolution', 'node', file],
        ],
        { cwd: REPO, encoding: 'utf8' },
      );
      expect([status, stdout]).toEqual([0, '']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('a system without the option has nothing of it', () => {
    const { snapshot, recipes, injected } = system({ plain: BUTTON });
    const text = [
      compiler.generateDesignSystemDeclarations(snapshot),
      JSON.stringify(snapshot.tooling.manifest),
      JSON.stringify(recipes.plain.spec),
      JSON.stringify(injected),
    ].join();
    expect(text).not.toMatch(
      /RecipeStates|responsive"?: ?(?:readonly )?\[|within/,
    );
  });
});

describe('an agent', () => {
  let project;
  beforeAll(async () => {
    const base = openProject('valid');
    project = await openAgentProject('valid', {
      definition: responsiveDefinition(base),
    });
  });
  afterAll(() => project?.close());

  test('sees the conditions of a recipe as it sees its axes', async () => {
    const rev = await project.revision();
    const button = { kind: 'address', address: { recipe: 'button' } };
    const seen = {};
    for (const [operation, input] of [
      ['describe', { rev, entity: button }],
      ['query', { rev, text: 'button' }],
      [
        'context',
        {
          rev,
          task: {
            entities: [button],
            objective: { intent: 'audit', text: 'button' },
          },
          level: 'contract',
          budget: { bytes: 100000 },
        },
      ],
    ])
      seen[operation] = JSON.stringify(
        (await project.dispatch(operation, input, { view: 'detail' })) ?? null,
      );
    expect(seen.describe).toContain('"responsive":["md"]');
    expect(seen.context).toContain('"responsive":["md"]');
    expect(seen.query).toContain('"recipe":"button"');
  });
});

// ------------------------------------------------------------ incremental ---

describe('an edit of the definition', () => {
  test('gives what a cold build gives', () => {
    const harness = openProject('valid', {
      trackRevisions: true,
      publishVariant,
    });
    fs.writeFileSync(
      harness.src(PAGE),
      `${HEADER}export const b = props(recipes.button({ variant: 'primary' }));\nexport const B = (p) => props(recipes.button(p));`,
    );
    const { definitionPath } = harness;
    const text = fs.readFileSync(definitionPath, 'utf8');
    const shared = fs.readFileSync(harness.sharedDefinitionPath, 'utf8');
    expect(text.length + shared.length).toBeGreaterThan(0);
    const target = shared.includes("defaultVariants: { variant: 'primary'")
      ? harness.sharedDefinitionPath
      : definitionPath;
    const original = fs.readFileSync(target, 'utf8');
    const anchor = "      defaultVariants: { variant: 'primary', size: 'md' },";
    const wide = "    wide: '@media (min-width: 768px)',";
    expect(original).toContain(anchor);
    expect(original).toContain(wide);
    const widths = `${wide}\n    huge: '@media (min-width: 1200px)',`;
    const withRecipe = (line, conditions = widths) =>
      original.replace(anchor, `${anchor}\n${line}`).replace(wide, conditions);
    const compound = (value) =>
      `      responsive: ['wide', 'huge'],\n      compoundVariants: [{ size: 'sm', variant: 'primary', css: { opacity: ${value} } }],`;
    const cssOf = () =>
      fs.readFileSync(path.join(harness.outDir, 'styles.css'), 'utf8');
    const steps = [
      ['no option', original, true],
      ['one condition', withRecipe("      responsive: ['wide'],"), true],
      ['two', withRecipe("      responsive: ['wide', 'huge'],"), true],
      ['an unknown one', withRecipe("      responsive: ['absent'],"), false],
      ['a compound', withRecipe(compound(0.5)), true],
      ['another compound', withRecipe(compound(0.8)), true],
      [
        'another width',
        withRecipe(compound(0.8), widths.replace('1200px', '1300px')),
        true,
      ],
      [
        'another branch',
        withRecipe(compound(0.8)).replace(
          "padding: token('spacing.sm')",
          "padding: token('spacing.lg')",
        ),
        true,
      ],
      ['one condition again', withRecipe("      responsive: ['wide'],"), true],
      ['no option again', original, true],
    ];
    const sheets = [];
    try {
      for (const [label, next, isAccepted] of steps) {
        fs.writeFileSync(target, next);
        const { findings, validation } = differential(harness, label, {
          definition: harness.reloadDefinition(),
        });
        expect([label, validation.ok, findings]).toEqual([
          label,
          isAccepted,
          [],
        ]);
        sheets.push(isAccepted ? cssOf() : null);
      }
    } finally {
      fs.writeFileSync(target, original);
      harness.session.close?.();
    }
    expect(sheets.at(-1)).toBe(sheets[0]);
    expect(sheets[8]).toBe(sheets[1]);
    expect(new Set(sheets).size).toBe(8);
  });
});
