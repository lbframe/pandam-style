/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-12.3 (#76): the stylesheet declares the variables that something reads, and
 * each of them. `docs/research/ce-12.3-design-note.md` has the proof and the
 * kinds that stay whole. `PMS_SELECTIVE_CASES` widens the random run.
 */

'use strict';

const postcss = require('postcss');
const {
  complete,
  compiler,
  makeProject,
  publish,
} = require('./selective-cases');
const { randomOf } = require('./incremental-matrix');

const { token } = compiler;
const CASES = Number(process.env.PMS_SELECTIVE_CASES ?? 12);

/** The selection made again from the complete stylesheet, with another parser. */
function selected(css, namesInCode) {
  const root = postcss.parse(css);
  const read = new Set(namesInCode);
  const note = (text) => {
    for (const [name] of text.matchAll(/--[\w-]+/g)) read.add(name);
  };
  root.walkAtRules(({ params }) => note(params));
  root.walkRules((rule) => note(rule.selector));
  root.walkDecls(({ prop, value }) => {
    if (!prop.startsWith('--')) note(value);
  });
  for (let size = -1; size !== read.size; ) {
    size = read.size;
    root.walkDecls(({ prop, value }) => {
      if (read.has(prop)) note(value);
    });
  }
  const live = {};
  root.walkDecls((node) => {
    if (!node.prop.startsWith('--') || !read.has(node.prop)) return;
    (live[node.parent.selector] ??= []).push(`${node.prop}:${node.value}`);
  });
  return live;
}
const declared = (css) => {
  const all = {};
  postcss.parse(css).walkDecls(({ prop, value, parent }) => {
    if (prop.startsWith('--'))
      (all[parent.selector] ??= []).push(`${prop}:${value}`);
  });
  return all;
};
const withoutVariables = (css) => {
  const root = postcss.parse(css);
  root.walkComments((node) => node.remove());
  root.walkDecls((node) => {
    if (node.prop.startsWith('--')) node.remove();
  });
  // A block that has nothing left can leave another one empty around it.
  for (let found = true; found; ) {
    found = false;
    root.walk((node) => {
      if (node.nodes?.length !== 0) return;
      node.remove();
      found = true;
    });
  }
  return root.toString().replace(/\s+/g, ' ').trim();
};

test.each([false, true])(
  'random systems: the complete stylesheet without what nothing reads, layers %s',
  async (useCSSLayers) => {
    let removed = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const project = makeProject(seed);
      const { css, code, others } = await publish(project, { useCSSLayers });
      expect(others).toEqual([css, css]);
      const full = complete(project, useCSSLayers);
      const names = code.match(/--[A-Za-z_][\w-]*/g) ?? [];
      const found = declared(css);
      expect({ seed, found }).toEqual({
        seed,
        found: selected(full.css, names),
      });
      expect(withoutVariables(css)).toBe(withoutVariables(full.css));
      expect(css).not.toMatch(/\{\s*\}/);
      removed +=
        Object.values(declared(full.css)).flat().length -
        Object.values(found).flat().length;
    }
    expect(removed).toBeGreaterThan(CASES);
  },
  60000,
);

// The full aggregation and the state of a session are two ways to one text. Each
// step changes files, the definition and the code, rebuilds or not, and is
// published or taken back.
test('the state of a session gives the full selection after each step', () => {
  const names = Array.from({ length: 9 }, (_, i) => `--t${i}`);
  for (let seed = 1; seed <= 40; seed++) {
    const { int, chance, pick } = randomOf(seed);
    const variables = (selector, values) => ({
      selector,
      level: 0,
      atRule: '',
      declarations: Object.entries(values).map(([k, v]) => `${k}:${v};`),
    });
    const declaring = (key, selector, values, priority) => {
      const parts = variables(selector, values);
      const ltr = `${selector}{${parts.declarations.join('')}}`;
      return [key, { ltr, rtl: null, variables: parts }, priority];
    };
    // A value reads a variable with a lower number.
    const valueOf = (i) =>
      i > 0 && chance(0.4) ? `var(--t${int(i)})` : `${int(99)}px`;
    const values = (some) =>
      Object.fromEntries(
        names.flatMap((name, i) => (some(i) ? [[name, valueOf(i)]] : [])),
      );
    // The text of a class follows from its name.
    const atom = (i) => [
      `x${i}`,
      {
        ltr: `.x${i}{padding:var(--t${i % 9})}`,
        rtl: i % 5 === 0 ? `.x${i}{margin:var(--t${(i + 4) % 9})}` : null,
      },
      3000,
    ];
    const design = () => [
      declaring(
        'g',
        ':root, .g',
        values(() => true),
        0.1,
      ),
      declaring(
        'n',
        '.n, .n:root',
        { '--t0': '0', ...values(() => chance(0.5)) },
        0.5,
      ),
      ...(chance(0.5)
        ? [
            [
              'k',
              {
                ltr: `@keyframes k${int(9)}{0%{gap:var(${pick(names)})}}`,
                rtl: null,
              },
              0,
            ],
          ]
        : []),
    ];
    const file = () => Array.from({ length: int(3) }, () => atom(int(18)));
    const state = compiler.createCssState({ useLayers: false });
    let input = { files: new Map(), design: design(), code: new Set() };
    let published = input;
    for (let step = 0; step < 25; step++) {
      input = { ...published };
      if (chance(0.7)) {
        input.files = new Map(input.files);
        if (chance(0.3)) input.files.delete(`f${int(4)}`);
        else input.files.set(`f${int(4)}`, file());
      }
      if (chance(0.3)) input.design = design();
      if (chance(0.3)) input.code = new Set(chance(0.5) ? [pick(names)] : []);
      state.apply({
        fileRules: input.files,
        designSystemRules: input.design,
        variablesInCode: input.code,
        fallback: chance(0.3) ? 'test' : null,
      });
      const { css } = state.serialize();
      const rules = [...input.design, ...[...input.files.values()].flat()];
      expect(css).toBe(
        compiler.processStylexRules(rules, {
          useLayers: false,
          liveVariables: compiler.liveVariablesOf(rules, input.code),
        }),
      );
      const whole = compiler.processStylexRules(rules, { useLayers: false });
      expect({ seed, step, found: declared(css) }).toEqual({
        seed,
        step,
        found: selected(whole, input.code),
      });
      if (chance(0.6)) {
        state.commit();
        published = input;
      }
    }
  }
});

// Each token has the name of its reader, and nothing else reads it.
const READERS = {
  page: {},
  arm: {},
  unusedRecipe: {},
  variant: {},
  compound: {},
  slot: {},
  state: {},
  global: {},
  layer: {},
  frame: {},
  pattern: {},
  constant: {},
  template: {},
};
const spacing = Object.fromEntries(
  Object.keys(READERS).map((name, i) => [
    name,
    { value: `${i + 1}px`, visibility: 'public' },
  ]),
);
const of = (name) => token(`spacing.${name}`);
const definition = {
  systemId: 'selective',
  tokens: {
    spacing: {
      ...spacing,
      nobody: { value: { base: '71px', wide: '72px' } },
    },
    colors: { nobody: { value: '#123456' }, shadow: { value: '#654321' } },
  },
  themes: {
    // Each reader has a value of its own in the theme.
    night: {
      tokens: {
        spacing: Object.fromEntries(
          [...Object.keys(READERS), 'nobody'].map((name, i) => [
            name,
            { value: `${i + 101}px` },
          ]),
        ),
      },
    },
    empty: { tokens: { colors: { nobody: { value: '#abcdef' } } } },
  },
  conditions: {
    wide: '@media (min-width: 700px)',
    wider: '@media (min-width: 1100px)',
  },
  propertyDomains: { opacity: { values: [0.4] } },
  resources: {
    lift: {
      kind: 'shadow',
      value: [{ x: 0, y: of('layer'), color: token('colors.shadow') }],
    },
    grow: {
      kind: 'keyframes',
      value: { from: { padding: of('frame') }, to: { opacity: 0.4 } },
    },
    text: {
      kind: 'global',
      value: { elements: ['p'], style: { margin: of('global') } },
    },
  },
  recipes: {
    never: { base: { padding: of('unusedRecipe') } },
    box: {
      slots: ['root', 'part'],
      base: { part: { gap: of('slot') } },
      variants: {
        size: { s: { root: { padding: of('variant') } }, l: { root: {} } },
        on: { true: { root: {} } },
      },
      compoundVariants: [
        { size: 'l', on: true, css: { root: { margin: of('compound') } } },
      ],
    },
    steps: {
      responsive: ['wide', 'wider'],
      variants: { size: { s: { margin: of('state') }, l: { opacity: 0.4 } } },
    },
  },
};
const PAGE = `
import { create, patterns, props, token } from '../out/design.js';
const s = create({
  a: { padding: token('spacing.page'), margin: { base: token('spacing.page'), wide: token('spacing.arm') } },
  b: { boxShadow: ['$resource', 'lift'], animationName: ['$resource', 'grow'] },
});
export const kept = token('spacing.constant');
export const all = [props(s.a), props(s.b), props(patterns.stack({ gap: token('spacing.pattern') }))];
`;
// Two pages keep a token: the names of each one count.
const OTHER = `
import { token } from '../out/design.js';
export const text = \`calc(\${token('spacing.template')} * 2)\`;
`;

describe('what reads a variable', () => {
  let css;
  let system;
  const variable = (id) => system.varsByToken[id].slice(4, -1);
  beforeAll(async () => {
    const project = { definition, source: PAGE, other: OTHER };
    const { others, ...published } = await publish(project);
    css = published.css;
    expect(others).toEqual([css, css]);
    system = compiler.buildDesignSystem(definition);
  });

  test.each(Object.keys(READERS))('%s, in the base and in a theme', (name) => {
    const values = [
      spacing[name].value,
      definition.themes.night.tokens.spacing[name].value,
    ];
    for (const value of values)
      expect(css).toContain(`${variable(`spacing.${name}`)}:${value};`);
  });

  test('nothing: no declaration, no condition and no rule of a theme', () => {
    expect(css).not.toContain(variable('spacing.nobody'));
    expect(css).not.toContain(variable('colors.nobody'));
    expect(css).not.toMatch(/71px|72px|171px|abcdef/);
    // The theme keeps its class for the page.
    const { className } = system.props(system.themes.empty);
    const own = className
      .split(' ')
      .find((name) => name !== system.themeClasses.base);
    expect(own).toBeDefined();
    expect(css).not.toContain(`.${own}`);
  });

  test.each([false, true])(
    'no variable at all, layers %s',
    async (useCSSLayers) => {
      const source =
        "import { create, props } from '../out/design.js';\nconst s = create({ a: { display: 'flex' } });\nexport const a = props(s.a);\n";
      const alone = {
        systemId: 'alone',
        tokens: { spacing: { a: { value: '1px' } } },
        themes: { light: { tokens: {} } },
        conditions: {},
        recipes: {},
      };
      const { css: sheet } = await publish(
        { definition: alone, source },
        { useCSSLayers },
      );
      const [, ...lines] = sheet.trim().split('\n');
      const rules = lines.join('\n').trim();
      expect(rules).toMatch(
        useCSSLayers
          ? /^@layer priority1, priority2;\n@layer priority2\{\n\.\w+\{display:flex\}\n\}$/
          : /^\.\w+:not\(#\\#\)\{display:flex\}$/,
      );
    },
  );
});

describe('the pure selection', () => {
  const rule = (...declarations) => ({
    selector: ':root',
    level: 0,
    atRule: '',
    declarations,
  });
  const from = (read, ...rules) =>
    [...compiler.liveVariables(rules, (name) => read.includes(name))].sort();

  test('the value of a variable that stays can read another one', () => {
    const chain = rule(
      '--a:var(--b);',
      '--b:calc(1px + var(--c));',
      '--c:1px;',
      '--d:var(--a);',
    );
    expect(from(['--a'], chain)).toEqual(['--a', '--b', '--c']);
    expect(from(['--c'], chain)).toEqual(['--c']);
    // The order in which they are declared does not matter.
    expect(
      from(
        ['--a'],
        rule('--c:var(--d);', '--b:var(--c);', '--a:var(--b);', '--d:1px;'),
      ),
    ).toEqual(['--a', '--b', '--c', '--d']);
    expect(
      from(['--a'], rule('--a:1px;', '--b:2px;'), rule('--a:var(--b);')),
    ).toEqual(['--a', '--b']);
  });

  test('a name counts wherever a text has it', () => {
    const names = (text) => [...compiler.variableNames(text)];
    expect(names('.a{margin:var(--xa) var(--xb,var(--xa))}')).toEqual([
      '--xa',
      '--xb',
    ]);
    expect(names('@container style(--xa: 1px){.a{margin:0}}')).toEqual([
      '--xa',
    ]);
    expect(names('const a = i--; b--')).toEqual([]);
    expect(names('"var(--pre-1x_y)"')).toEqual(['--pre-1x_y']);
  });

  test('the text of the other direction counts too', () => {
    expect([
      ...compiler.variablesReadBy({
        ltr: '.a{left:0}',
        rtl: '.a{right:var(--xa)}',
        priority: 1,
      }),
    ]).toEqual(['--xa']);
  });
});
