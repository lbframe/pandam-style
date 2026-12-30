/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-03.3 (#55): conditional token values and nested themes.
 *
 * `expectedValue` is a second, small reading of a definition: it walks the
 * authored maps and themes for one state of the conditions. It shares no code
 * with the compiler. The generated cases compare it with the emitted rules, in
 * the cascade order of the stylesheet, and with computed styles in Chromium.
 *
 * `PMS_CONDITIONAL_TOKEN_CASES` widens both runs.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const { loadCompiler, makeCounter, openProject } = require('./session-helpers');
const {
  definitionWith,
  emptyMutation,
  openAgentProject,
} = require('./agent-helpers');

const compiler = loadCompiler();
const { token } = compiler;
const CASES = Number(process.env.PMS_CONDITIONAL_TOKEN_CASES ?? 60);
const open = (value) => ({ value, visibility: 'public' });

const conditions = {
  dark: '@media (prefers-color-scheme: dark)',
  light: '@media (prefers-color-scheme: light)',
  w200: '@media (min-width: 200px)',
  w500: '@media (min-width: 500px)',
  w800: '@media (min-width: 800px)',
  m700: '@media (max-width: 700px)',
  m400: '@media (max-width: 400px)',
  rem: '@media (min-width: 40rem)',
  tall: '@media (orientation: portrait)',
  grid: '@supports (display: grid)',
  never: '@supports (display: no-such-value)',
  both: { all: ['w500', 'grid'] },
  hover: ':hover',
  open: '[data-open] &',
  box: '@container (min-width: 10rem)',
  hoverDark: { all: ['dark', 'hover'] },
};
const system = (colors, themes = {}, extra = {}) => ({
  systemId: 'ce033',
  tokens: { colors },
  themes,
  conditions,
  ...extra,
});
const build = (...args) => compiler.buildDesignSystem(system(...args));
const failure = (...args) => {
  try {
    build(...args);
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error.diagnostics;
  }
  throw new Error('expected a refusal');
};
const themed = (colors) => ({ tokens: { colors } });

// ------------------------------------------------------- independent model ---

const isMark = (value) =>
  value !== null &&
  typeof value === 'object' &&
  Object.getOwnPropertySymbols(value).length === 1;
const targetOf = (value) =>
  value[Object.getOwnPropertySymbols(value)[0]].replace('colors.', '');
const texts = (name) =>
  typeof conditions[name] === 'string'
    ? [conditions[name]]
    : conditions[name].all.flatMap(texts);
const width = (rules) => {
  const mins = [];
  const maxes = [];
  const around = [];
  let media = 0;
  for (const rule of [...rules].sort()) {
    if (rule.startsWith('@media')) media++;
    const bound = /\((min|max)-width: (\d+)(px|rem)\)/.exec(rule);
    if (bound == null) {
      around.push(rule);
    } else {
      const [, side, size, unit] = bound;
      (side === 'min' ? mins : maxes).push(
        Number(size) * (unit === 'rem' ? 16 : 1),
      );
      around.push('@media');
    }
  }
  if (mins.length + maxes.length === 0) return null;
  if (media > 1) around.sort().reverse();
  return {
    around: around.join('{'),
    // The test vocabulary has single bounds. Minima precede maxima.
    bounds: [
      ...mins.sort((a, b) => a - b).map((min) => [0, min]),
      ...maxes.sort((a, b) => b - a).map((max) => [1, -max]),
    ],
  };
};
// The rank of an arm among the arms of its map that match: the heavier path,
// then the width (1rem is 16px), then the later one.
function outranks(a, b) {
  const weigh = ({ rules }) =>
    rules.reduce(
      (sum, rule) => sum + (rule.startsWith('@media') ? 200 : 30),
      0,
    );
  if (weigh(a) !== weigh(b)) return weigh(a) > weigh(b);
  const [x, y] = [width(a.rules), width(b.rules)];
  if (x == null || y == null) return x == null && (y != null || a.at > b.at);
  if (x.bounds.length !== y.bounds.length)
    return x.bounds.length < y.bounds.length;
  if (x.around !== y.around) return x.around.localeCompare(y.around) > 0;
  for (let i = 0; i < x.bounds.length; i++) {
    const [sideA, sizeA] = x.bounds[i];
    const [sideB, sizeB] = y.bounds[i];
    const difference = sideA - sideB || sizeA - sizeB;
    if (difference !== 0) return difference > 0;
  }
  return a.at > b.at;
}

function expectedValue(definition, theme, name, holds) {
  const declared = (from, id) => {
    for (
      let at = from;
      at !== 'base';
      at = definition.themes[at].extends ?? 'base'
    ) {
      const entry = definition.themes[at].tokens.colors[id];
      if (entry != null) return { entry, scope: from };
    }
    return { entry: definition.tokens.colors[id], scope: 'base' };
  };
  const read = (from, id) => {
    const { entry, scope } = declared(from, id);
    if (entry.ref != null) return read(scope, entry.ref.replace('colors.', ''));
    let best = null;
    let at = 0;
    const visit = (value, rules) => {
      if (typeof value === 'string' || isMark(value)) {
        const arm = { value, rules, at: at++ };
        if (rules.every(holds) && (best == null || outranks(arm, best)))
          best = arm;
        return;
      }
      for (const [key, child] of Object.entries(value))
        visit(child, key === 'default' ? rules : [...rules, ...texts(key)]);
    };
    visit(entry.value, []);
    return isMark(best.value) ? read(scope, targetOf(best.value)) : best.value;
  };
  return read(theme, name);
}

// ---------------------------------------------------------- generated cases ---

function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f'];
const THEMES = ['one', 'two', 'three', 'four'];
// Two names that styles, and so tokens, refuse on one path.
const APART = [
  ['dark', 'light'],
  ['m400', 'w500'],
  ['m400', 'w800'],
  ['m400', 'both'],
  ['m700', 'w800'],
  ['w500', 'both'],
  ['grid', 'both'],
];
const fits = (name, path) =>
  path.every(
    (other) =>
      other !== name &&
      !APART.some((pair) => pair.includes(name) && pair.includes(other)),
  );
const USED = Object.keys(conditions).filter(
  (name) => !['hover', 'open', 'box', 'hoverDark'].includes(name),
);

/** One seeded definition. `share` is the share of conditional values. */
function generate(seed, share) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  let shade = seed * 64;
  const literal = () =>
    `#${((shade++ * 2654435 + 1193046) & 0xffffff).toString(16).padStart(6, '0')}`;
  // A token refers only to tokens before it, so most themes have no cycle.
  const leaf = (index) =>
    index > 0 && next() < 0.55
      ? token(`colors.${NAMES[Math.floor(next() * index)]}`)
      : literal();
  const map = (index, path = []) => {
    const out = { default: leaf(index) };
    for (let n = 1 + Math.floor(next() * 3); n > 0; n--) {
      const name = pick(USED.filter((option) => fits(option, path)));
      out[name] =
        path.length < 2 && next() < 0.3
          ? map(index, [...path, name])
          : leaf(index);
    }
    return out;
  };
  const entry = (index) => {
    if (next() < share) return open(map(index));
    const value = leaf(index);
    return isMark(value)
      ? { ref: `colors.${targetOf(value)}`, visibility: 'public' }
      : open(value);
  };
  const colors = {};
  NAMES.forEach((name, index) => (colors[name] = entry(index)));
  const themes = {};
  THEMES.forEach((theme, position) => {
    const own = {};
    NAMES.forEach((name, index) => {
      if (next() < 0.4) own[name] = entry(index);
    });
    themes[theme] = {
      extends: position > 0 && next() < 0.5 ? THEMES[position - 1] : 'base',
      tokens: { colors: own },
    };
  });
  return system(colors, themes);
}

/** The first cases within the size limits. No other refusal is expected. */
function generatedCases(count, share) {
  const cases = [];
  for (let seed = 1; cases.length < count && seed <= count * 2; seed++) {
    const definition = generate(seed, share);
    try {
      cases.push({ definition, built: compiler.buildDesignSystem(definition) });
    } catch (error) {
      const reasons = error.diagnostics.map(({ context }) => context.reason);
      if (reasons.some((reason) => !['branch-limit', 'depth'].includes(reason)))
        throw error;
    }
  }
  expect(cases).toHaveLength(count);
  return cases;
}

/** The emitted variable rules, in the cascade order of the stylesheet. */
const parsed = new WeakMap();
function rulesOf(built) {
  if (!parsed.has(built))
    parsed.set(
      built,
      built
        .renderCss()
        .split('\n')
        .map((line) => {
          const parts = line.split('{');
          const [selector, body] = parts.slice(-2);
          return {
            rules: parts.slice(0, -2),
            selectors: selector.split(', '),
            values: new Map(
              [...body.matchAll(/(--[\w-]+):([^;]+);/g)].map((m) => [
                m[1],
                m[2],
              ]),
            ),
          };
        }),
    );
  return parsed.get(built);
}

/** Reads the emitted variables as a browser would, for one element. */
function cascade(built, theme, name, holds) {
  const variable = built.varsByToken[`colors.${name}`].slice(4, -1);
  const classes = built.themeClasses[theme].split(' ').map((c) => `.${c}`);
  let value;
  for (const { rules, selectors, values } of rulesOf(built))
    if (
      values.has(variable) &&
      selectors.some((part) => classes.includes(part)) &&
      rules.every(holds)
    )
      value = values.get(variable);
  return value;
}

test('generated definitions resolve as an independent reading of them', () => {
  const states = [
    [100, 'light'],
    [450, 'light'],
    [600, 'dark'],
    [750, 'light'],
    [1200, 'dark'],
  ].map(([size, scheme]) => (rule) => {
    const query = /\((min|max)-width: (\d+)(px|rem)\)/.exec(rule);
    if (query != null) {
      const bound = Number(query[2]) * (query[3] === 'rem' ? 16 : 1);
      return query[1] === 'min' ? size >= bound : size <= bound;
    }
    if (rule.includes('color-scheme')) return rule.includes(scheme);
    if (rule.includes('orientation')) return size < 700;
    return !rule.includes('no-such-value');
  });
  let compared = 0;
  let conditional = 0;
  for (const share of [0, 0.6]) {
    for (const { definition, built } of generatedCases(CASES, share)) {
      if (built.renderCss().includes('@')) conditional += 1;
      for (const theme of ['base', ...THEMES])
        for (const name of NAMES)
          for (const holds of states) {
            const actual = cascade(built, theme, name, holds);
            const expected = expectedValue(definition, theme, name, holds);
            compared += 1;
            if (actual !== expected)
              throw new Error(
                JSON.stringify({ theme, name, actual, expected, definition }),
              );
          }
    }
  }
  expect(compared).toBe(CASES * 2 * 5 * 6 * 5);
  expect(conditional).toBeGreaterThan(CASES / 2);
});

test('nested and combined themes compute the expected colors in Chromium', () => {
  const cases = generatedCases(Math.ceil(CASES / 2), 0.6);
  const plain = generatedCases(Math.ceil(CASES / 6), 0);
  const all = [...cases, ...plain];
  const frames = [];
  const expectations = [];
  // Theme inside a theme inside a theme, a reset inside a theme, and two
  // themes on one element, of which the later one applies.
  const trees = [
    [['one'], ['two'], ['three']],
    [['four'], ['base'], ['two']],
    [
      ['three', 'one'],
      ['one', 'four'],
      ['two', 'base'],
    ],
    [['two'], [], ['one']],
  ];
  all.forEach(({ built }, index) => {
    const { compiled } = built.create(
      Object.fromEntries(
        NAMES.map((name) => [name, { color: token(`colors.${name}`) }]),
      ),
    );
    const leaves = (theme) =>
      NAMES.map((name) => {
        expectations.at(-1).push([index, theme, name]);
        return `<i class="${built.props(compiled[name]).className}"></i>`;
      }).join('');
    expectations.push([]);
    const body = trees
      .map((levels) => {
        let current = 'base';
        let open_ = '';
        for (const names of levels) {
          if (names.length > 0) current = names.at(-1);
          const { className = '' } = built.props(
            ...names.map((name) => built.themes[name]),
          );
          open_ += `<div class="${className}">${leaves(current)}`;
        }
        return open_ + '</div>'.repeat(levels.length);
      })
      .join('');
    frames.push(
      `<!doctype html><style>${built.renderCss()}</style><body>${body}`,
    );
  });
  const queries = [...new Set(USED.flatMap(texts))];
  const html = `<!doctype html><title></title><body><script>
const frames=${JSON.stringify(frames).replaceAll('<', '\\u003c')};
const queries=${JSON.stringify(queries)};
const out=[];
for(const width of [150,450,600,750,1000]){
  for(const text of frames){
    const frame=document.createElement('iframe');
    frame.style.cssText='width:'+width+'px;height:600px;border:0';
    document.body.append(frame);
    const inner=frame.contentDocument;
    inner.open();inner.write(text);inner.close();
    const view=frame.contentWindow;
    const holds=queries.map(q=>q.startsWith('@media')?view.matchMedia(q.slice(7)).matches:view.CSS.supports(q.slice(10)));
    out.push([holds,[...inner.querySelectorAll('i')].map(el=>view.getComputedStyle(el).color)]);
    frame.remove();
  }
}
document.title=JSON.stringify(out);
</script>`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-token-browser-'));
  let report;
  try {
    const file = path.join(profile, 'cases.html');
    fs.writeFileSync(file, html);
    const child = spawnSync(
      process.env.PMS_CHROMIUM ?? 'chromium',
      [
        '--headless',
        '--disable-gpu',
        '--dump-dom',
        `--user-data-dir=${profile}`,
        pathToFileURL(file).href,
      ],
      { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(child.stderr || String(child.error));
    const title = child.stdout.match(/<title>(.*?)<\/title>/s)?.[1];
    if (!title) throw new Error(child.stderr.slice(0, 500));
    report = JSON.parse(title);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
  const rgb = (hex) =>
    `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;
  let compared = 0;
  const states = new Set();
  report.forEach(([held, colors], position) => {
    const holds = (rule) => held[queries.indexOf(rule)];
    states.add(held.join());
    const rows = expectations[position % all.length];
    expect(colors).toHaveLength(rows.length);
    rows.forEach(([index, theme, name], at) => {
      const { definition } = all[index];
      const expected = rgb(expectedValue(definition, theme, name, holds));
      compared += 1;
      if (colors[at] !== expected)
        throw new Error(
          JSON.stringify({
            theme,
            name,
            actual: colors[at],
            expected,
            definition,
          }),
        );
    });
  });
  expect(states.size).toBe(5);
  expect(compared).toBe(all.length * 5 * trees.length * 3 * NAMES.length);
}, 90000);

// -------------------------------------------------------------- definitions ---

test('a condition map is a token value with a default and a stable order', () => {
  const css = (value) => build({ a: open(value) }).renderCss();
  const plain = css('#111111');
  // One unconditional arm is an ordinary value.
  expect(css({ default: '#111111' })).toBe(plain);
  expect(css({ base: '#111111' })).toBe(plain);
  expect(
    build({ z: open('#111111'), a: open({ default: token('colors.z') }) })
      .manifest,
  ).toEqual(
    build({ z: open('#111111'), a: { ref: 'colors.z', visibility: 'public' } })
      .manifest,
  );
  // Width decides before the written order, which decides between the others.
  const wide = { default: '#111111', w800: '#888888', w500: '#555555' };
  expect(css(wide)).toBe(
    css({ default: '#111111', w500: '#555555', w800: '#888888' }),
  );
  expect(css({ default: '#1', dark: '#2', tall: '#3' })).not.toBe(
    css({ default: '#1', tall: '#3', dark: '#2' }),
  );
  // Token paths with a segment named `value` are still groups.
  expect(
    Object.keys(
      build({
        a: { value: open('#123') },
        b: { value: { default: open('#456') } },
      }).manifest.tokens,
    ),
  ).toEqual(['colors.a.value', 'colors.b.value.default']);
});

test('a target with a deeper condition does not outrank a later arm of its alias', () => {
  const definition = system({
    target: open({ default: '#000001', w500: { grid: '#000002' } }),
    alias: open({ default: token('colors.target'), dark: '#000003' }),
  });
  const built = compiler.buildDesignSystem(definition);
  expect(cascade(built, 'base', 'alias', () => true)).toBe('#000003');
  expect(
    cascade(built, 'base', 'alias', (rule) => !rule.includes('dark')),
  ).toBe('#000002');
});

test('the last of many base branches stays below a theme', () => {
  const many = {
    w200: '#000002',
    w500: '#000003',
    rem: '#000004',
    dark: '#000005',
    tall: { grid: '#000006' },
    dynamic: '#000007',
  };
  const built = build(
    { a: open({ default: '#000001', ...many }) },
    { flat: themed({ a: { value: '#000008' } }) },
    {
      conditions: { ...conditions, dynamic: '@media (dynamic-range: high)' },
    },
  );
  expect(cascade(built, 'base', 'a', () => true)).toBe('#000006');
  expect(cascade(built, 'flat', 'a', () => true)).toBe('#000008');
});

test('a dynamic range arm is not dropped as a contradiction', () => {
  const definition = system(
    {
      z: open({ default: '#000001', standard: '#000002' }),
      a: open({ default: '#000003', high: token('colors.z') }),
    },
    {},
    {
      conditions: {
        high: '@media (dynamic-range: high)',
        standard: '@media (dynamic-range: standard)',
      },
    },
  );
  const built = compiler.buildDesignSystem(definition);
  expect(cascade(built, 'base', 'a', () => true)).toBe('#000002');
});

const REFUSED = [
  ['no default', { dark: '#1' }, 'FORBIDDEN_VALUE', 'shape', 'no-default', []],
  [
    'null',
    { default: '#1', dark: null },
    'FORBIDDEN_VALUE',
    'shape',
    'shape',
    ['dark'],
  ],
  [
    'empty',
    { default: '#1', dark: {} },
    'FORBIDDEN_VALUE',
    'shape',
    'shape',
    ['dark'],
  ],
  [
    'selector',
    { default: '#1', hover: '#2' },
    'UNKNOWN_CONDITION',
    'condition',
    'condition-kind',
    ['hover'],
  ],
  [
    'ancestor',
    { default: '#1', dark: { default: '#3', open: '#2' } },
    'UNKNOWN_CONDITION',
    'condition',
    'condition-kind',
    ['dark', 'open'],
  ],
  [
    'container',
    { default: '#1', box: '#2' },
    'UNKNOWN_CONDITION',
    'condition',
    'condition-kind',
    ['box'],
  ],
  [
    'mixed intersection',
    { default: '#1', hoverDark: '#2' },
    'UNKNOWN_CONDITION',
    'condition',
    'condition-kind',
    ['hoverDark'],
  ],
  [
    'unknown',
    { default: '#1', secretName: '#2' },
    'UNKNOWN_CONDITION',
    'condition',
    'unknown',
    [{ index: 1 }],
  ],
  [
    'raw',
    { default: '#1', '@media print': '#2' },
    'UNKNOWN_CONDITION',
    'condition',
    'unknown',
    [{ index: 1 }],
  ],
  [
    'two bases',
    { default: '#1', base: '#2' },
    'UNKNOWN_CONDITION',
    'condition',
    'duplicate',
    ['base'],
  ],
  [
    'repeated',
    { default: '#1', w500: { both: '#2' } },
    'UNKNOWN_CONDITION',
    'condition',
    'duplicate',
    ['w500', 'both'],
  ],
  [
    'contradiction',
    { default: '#1', dark: { light: '#2' } },
    'UNKNOWN_CONDITION',
    'condition',
    'contradiction',
    ['dark', 'light'],
  ],
];

test.each(REFUSED)(
  'refuses %s, with its place, in a token and in a theme',
  (_name, value, code, rule, reason, conditionPath) => {
    const expected = {
      code: `PMS_${code}`,
      rule: `definition.tokens.${rule}`,
      context: { token: { token: 'colors.a' }, reason, conditionPath },
    };
    expect(failure({ a: open(value) })).toEqual([
      expect.objectContaining({
        ...expected,
        context: expect.objectContaining({
          ...expected.context,
          entity: { token: 'colors.a' },
        }),
      }),
    ]);
    expect(failure({ a: open('#1') }, { t: themed({ a: { value } }) })).toEqual(
      [
        expect.objectContaining({
          ...expected,
          context: expect.objectContaining({
            ...expected.context,
            entity: { theme: 't' },
          }),
        }),
      ],
    );
    // A private token shows neither its name nor the names in its map.
    const [hidden] = failure({
      hiddenSentinel: { value, visibility: 'private' },
    });
    expect(JSON.stringify(hidden)).not.toMatch(/hiddenSentinel|secretName/);
    expect(hidden.context.token).toMatchObject({ visibility: 'private' });
    expect(
      hidden.context.conditionPath.every((step) => typeof step === 'object'),
    ).toBe(true);
  },
);

test('refuses unsafe text, a bad target, too many branches and a deep join in a branch', () => {
  const at = (value, extra = {}) => failure({ a: open(value), ...extra })[0];
  expect(at({ default: '#1', dark: 'red;}' })).toMatchObject({
    code: 'PMS_FORBIDDEN_VALUE',
    rule: 'value-safety.breakout',
    context: { offset: 3, conditionPath: ['dark'] },
  });
  expect(at({ default: '#1', dark: token('colors.absent') })).toMatchObject({
    code: 'PMS_UNKNOWN_TOKEN',
    context: { entity: { token: 'colors.a' }, conditionPath: ['dark'] },
  });
  const crossed = system({
    a: open({ default: '#1', dark: token('spacing.s') }),
  });
  crossed.tokens.spacing = { s: open('1px') };
  expect(() => compiler.buildDesignSystem(crossed)).toThrow(
    expect.objectContaining({
      diagnostics: [
        expect.objectContaining({
          code: 'PMS_INVALID_TOKEN_CATEGORY',
          context: expect.objectContaining({
            reference: { token: 'spacing.s' },
            conditionPath: ['dark'],
          }),
        }),
      ],
    }),
  );
  const steps = Object.fromEntries(
    Array.from({ length: 65 }, (_, i) => [
      `s${i}`,
      `@media (min-width: ${i + 1}px)`,
    ]),
  );
  const list = (names) => ({
    default: '#1',
    ...Object.fromEntries(names.map((name) => [name, '#2'])),
  });
  const many = system(
    { a: open(list(Object.keys(steps))) },
    {},
    { conditions: steps },
  );
  expect(() => compiler.buildDesignSystem(many)).toThrow(
    expect.objectContaining({
      diagnostics: [
        expect.objectContaining({
          rule: 'definition.tokens.condition',
          context: expect.objectContaining({ reason: 'branch-limit' }),
        }),
      ],
    }),
  );
  const nest = (names, leaf) =>
    names.reduceRight(
      (inner, name) => ({ default: '#1', [name]: inner }),
      leaf,
    );
  const names = Object.keys(steps);
  const deep = system(
    {
      a: open(nest(names.slice(0, 5), token('colors.b'))),
      b: open(nest(names.slice(5, 10), '#2')),
    },
    {},
    { conditions: steps },
  );
  expect(() => compiler.buildDesignSystem(deep)).toThrow(
    expect.objectContaining({
      diagnostics: [
        expect.objectContaining({
          rule: 'definition.tokens.condition',
          context: expect.objectContaining({ reason: 'depth' }),
        }),
      ],
    }),
  );
});

test('cycles through branches and themes are refused with their path', () => {
  const names = (diagnostics) =>
    diagnostics[0].context.cycle.map((step) => step.token ?? step.visibility);
  const base = failure({
    a: open({ default: '#1', dark: token('colors.hiddenSentinel') }),
    hiddenSentinel: {
      value: { default: '#2', light: token('colors.c') },
      visibility: 'private',
    },
    c: { ref: 'colors.a', visibility: 'public' },
  });
  expect(base[0].code).toBe('PMS_TOKEN_CYCLE');
  expect(names(base)).toEqual(['colors.a', 'private', 'colors.c', 'colors.a']);
  expect(JSON.stringify(base)).not.toContain('hiddenSentinel');
  const theme = failure(
    { a: open('#1'), b: open('#2') },
    {
      t: themed({ b: { value: { default: '#3', w500: token('colors.a') } } }),
      u: {
        extends: 't',
        tokens: {
          colors: { a: { value: { default: '#4', dark: token('colors.b') } } },
        },
      },
    },
  );
  expect(theme[0]).toMatchObject({
    code: 'PMS_THEME_TOKEN_CYCLE',
    context: { entity: { theme: 'u' } },
  });
  expect(names(theme)).toEqual(['colors.a', 'colors.b', 'colors.a']);
});

test('a chain of conditional references is resolved once for each token', () => {
  const colors = { t0: open('#000000') };
  const own = { t0: { value: '#000001' } };
  for (let i = 1; i <= 40; i++) {
    const both = {
      default: token(`colors.t${i - 1}`),
      dark: token(`colors.t${i - 1}`),
    };
    colors[`t${i}`] = open(both);
    own[`t${i}`] = { value: both };
  }
  const built = build(colors, { t: themed(own) });
  expect(cascade(built, 't', 't40', () => true)).toBe('#000001');
}, 10000);

// ------------------------------------------------------------------- checks ---

test('value checks and resource checks read every branch of every theme', () => {
  const spacing = (value, themeValue) => ({
    ...system({ c: open('#111111') }),
    tokens: { colors: { c: open('#111111') }, spacing: { s: open(value) } },
    themes:
      themeValue == null
        ? {}
        : { t: { tokens: { spacing: { s: { value: themeValue } } } } },
  });
  const pad = (definition) =>
    compiler
      .buildDesignSystem(definition)
      .create({ x: { padding: token('spacing.s') } });
  const bad = { default: '4px', dark: '-4px' };
  expect(() => pad(spacing({ default: '4px', dark: '8px' }))).not.toThrow();
  for (const [definition, place] of [
    [spacing(bad), 'its value under @media (prefers-color-scheme: dark)'],
    [
      spacing('4px', bad),
      'its value in theme t under @media (prefers-color-scheme: dark)',
    ],
  ])
    expect(() => pad(definition)).toThrow(
      expect.objectContaining({
        diagnostics: [
          expect.objectContaining({
            code: 'PMS_FORBIDDEN_VALUE',
            message: expect.stringContaining(place),
          }),
        ],
      }),
    );
  const shadow = (color, y, themes = {}) =>
    compiler.buildDesignSystem({
      ...system({ c: open(color) }, themes),
      tokens: { colors: { c: open(color) }, spacing: { y: open(y) } },
      resources: {
        lift: {
          kind: 'shadow',
          value: [{ x: 0, y: token('spacing.y'), color: token('colors.c') }],
        },
      },
    });
  const two = { default: '#111111', w500: { dark: 'red blue' } };
  expect(() =>
    shadow({ default: '#111111', dark: '#222222' }, '1px'),
  ).not.toThrow();
  const reason = (value) =>
    expect.objectContaining({
      diagnostics: [
        expect.objectContaining({
          code: 'PMS_INVALID_RESOURCE',
          context: expect.objectContaining({ reason: value }),
        }),
      ],
    });
  expect(() => shadow(two, '1px')).toThrow(reason('single-color-required'));
  expect(() =>
    shadow('#111111', '1px', { t: themed({ c: { value: two } }) }),
  ).toThrow(reason('single-color-required'));
  expect(() => shadow('#111111', { default: '1px', dark: '2%' })).toThrow(
    reason('length-required'),
  );
  expect(() =>
    shadow('#111111', { default: '1px', dark: 'calc(1px + 1px)' }),
  ).toThrow(reason('length-required'));
});

test('a theme keeps every token that its finite selection can reach', () => {
  const base = { default: '#000001', dark: '#000002' };
  const built = build(
    { a: open(base), b: { ref: 'colors.a', visibility: 'public' } },
    {
      same: themed({ a: { value: { ...base } } }),
      flat: themed({ a: { value: '#000001' } }),
      back: { extends: 'flat', ...themed({ a: { value: base } }) },
    },
    {
      recipes: {
        tone: {
          base: {},
          variants: { on: { yes: { color: token('colors.b') }, no: {} } },
          defaultVariants: { on: 'no' },
        },
      },
    },
  );
  // Equal to the base, branches included: no rule, only the reset class.
  expect(built.themeClasses.same).toBe(built.themeClasses.base);
  expect(built.themeClasses.back).toBe(built.themeClasses.base);
  // Equal to the default arm only: the override stays.
  expect(built.themeClasses.flat).not.toBe(built.themeClasses.base);
  expect(cascade(built, 'flat', 'a', () => true)).toBe('#000001');
  const css = built.renderCss();
  const variable = built.varsByToken['colors.b'];
  expect(css).toContain(`color:${variable}`);
  expect(css.split(`${variable.slice(4, -1)}:`)).toHaveLength(3);
});

test('manifest, types and documents name public facts only', () => {
  const built = build(
    {
      hiddenSentinel: {
        value: { default: '#1', w500: '#2' },
        visibility: 'private',
      },
      a: open({
        default: token('colors.hiddenSentinel'),
        dark: { grid: '#3' },
      }),
      b: { ref: 'colors.a', visibility: 'public' },
      c: open('#4'),
    },
    {
      t: themed({
        c: { value: { default: token('colors.hiddenSentinel'), dark: '#5' } },
      }),
    },
  );
  expect(built.manifest.tokens).toEqual({
    'colors.a': { category: 'colors', conditions: ['dark', 'grid'] },
    'colors.b': { category: 'colors' },
    'colors.c': { category: 'colors' },
  });
  const types = compiler.generateDesignSystemDeclarations(built.snapshot);
  expect(types).toContain('"colors.a": "#1" | "#2" | "#3";');
  expect(types).toContain('"colors.c": "#1" | "#2" | "#5";');
  expect(types).toContain('readonly conditions: readonly ["dark", "grid"]');
  expect(types + JSON.stringify(built.manifest)).not.toContain(
    'hiddenSentinel',
  );
});

// ------------------------------------------------------------- compatibility ---

const UNCHECKED_FIELDS = [
  'type CheckedConditionMap<Value, Branch> = { [Key in keyof Branch]: Key extends ConditionKey ? Branch[Key] extends Value ? Branch[Key] : CheckedConditionMap<Value, Branch[Key]> : never };',
  'type CheckedRule<Rule> = { [Key in keyof Rule]: Key extends StyleProperty ? Rule[Key] extends PropertyValue<Key> ? Rule[Key] : CheckedConditionMap<PropertyValue<Key>, Rule[Key]> : Key extends ConditionBlock ? CheckedRule<Rule[Key]> : never };',
];

test('definitions without a condition map give the bytes of the base commit', () => {
  // Computed by this test on dd154194, which it runs on unchanged. The version
  // and the digest of the property catalog change with every new row.
  // `renderCss` did not have the order of the stylesheet then (#504), so its text
  // is put together here from the rules, as it was.
  // CE-08.1: without the domain of `animationName` in the types and the manifest,
  // both digests are the same.
  const inPriorityOrder = (injected) =>
    Object.entries(injected)
      .sort(([, a], [, b]) => (a.priority ?? 0) - (b.priority ?? 0))
      .map(([key, rule]) => compiler.renderCss({ [key]: rule }))
      .join('\n');
  const vocabulary = /(catalogVersion\W+)\d+(\W+digest\W+)sha256:\w+/g;
  const hash = createHash('sha256');
  for (const mode of [
    'property-specificity',
    'application-order',
    'legacy-expand-shorthands',
  ])
    for (let seed = 1; seed <= 60; seed++) {
      const definition = generate(seed, 0);
      const built = compiler.buildDesignSystem(definition, {
        styleResolution: mode,
      });
      const { compiled, injected } = built.create({
        x: {
          color: { default: token('colors.a'), dark: token('colors.b') },
          _hover: { backgroundColor: token('colors.f') },
        },
      });
      hash.update(
        JSON.stringify([
          built.registry.registryDigest,
          inPriorityOrder(built.injected),
          built.manifest,
          built.themeClasses,
          Object.entries(built.injected).map(([key, rule]) => [key, rule]),
          compiled,
          injected,
          compiler.generateDesignSystemDeclarations(built.snapshot),
        ])
          .replace(vocabulary, '$1-$2-')
          // CE-07.3: a removal is a value of every property.
          .replace(' | null;\\nexport type Pms', ';\\nexport type Pms')
          // CE-12.1: the types check the fields of a record. No other line of
          // the declarations changes.
          .replace(
            /type Fields<.*?type CheckedRule<.*?;\\n/,
            () => `${UNCHECKED_FIELDS.join('\\n')}\\n`,
          ),
      );
    }
  expect(hash.digest('hex')).toBe(
    '19b3f6e6efa48859e3f8ea5ec765566bc4f9f70c0837abd8afdb61379c612674',
  );
});

// ------------------------------------------------------------------ sessions ---

test('an edit of a branch revalidates only what depends on it, and private branches stay hidden', async () => {
  const input = (base) => {
    base.conditions = { ...base.conditions, night: conditions.dark };
    Object.assign(base.tokens.spacing, {
      hiddenSentinel: { value: '3px', visibility: 'private' },
      gapA: open({ default: '4px', night: '5px' }),
      gapB: open({
        default: token('spacing.gapA'),
        night: token('spacing.hiddenSentinel'),
      }),
      gapC: open('6px'),
    });
    base.tokens.colors.lineA = open({ default: '#101010', night: '#202020' });
    base.resources = {
      usesA: {
        kind: 'shadow',
        value: [
          { x: 0, y: token('spacing.gapB'), color: token('colors.lineA') },
        ],
      },
      usesC: {
        kind: 'shadow',
        value: [
          { x: 0, y: token('spacing.gapC'), color: token('colors.lineA') },
        ],
      },
    };
    return base;
  };
  const base = openProject('valid');
  const project = await openAgentProject('valid', {
    definition: definitionWith(base, input),
  });
  try {
    const header =
      "import { create, token } from '../generated/design.pandamstyle';\n";
    const file = (name, style) =>
      fs.writeFileSync(
        project.fixture.src(`src/${name}.js`),
        `${header}export const s = create({ root: { ${style} } });`,
      );
    file('pads', "padding: token('spacing.gapA')");
    file('alias', "padding: token('spacing.gapB')");
    file('other', "padding: token('spacing.gapC')");
    file('shadowA', "boxShadow: ['$resource', 'usesA']");
    file('shadowC', "boxShadow: ['$resource', 'usesC']");
    const publish = async (definition) => {
      const collector = makeCounter();
      const dispose = compiler.installPerfCollector(collector);
      try {
        await project.session.applyChanges({
          ...emptyMutation(await project.revision()),
          ...(definition == null ? {} : { definition }),
        });
        const verdict = await project.session.validate(
          await project.revision(),
        );
        if (verdict.ok) await project.session.compile(await project.revision());
        return { verdict, counts: collector.counts };
      } finally {
        dispose();
      }
    };
    const css = () =>
      fs.readFileSync(path.join(project.fixture.outDir, 'styles.css'), 'utf8');
    expect((await publish()).verdict.ok).toBe(true);
    const edit = (change) => {
      const next = input(project.definition());
      change(next.tokens.spacing);
      return next;
    };

    // Only the shadow that reaches the edited branch is compiled again.
    const next = edit((spacing) => (spacing.gapA.value.default = '7px'));
    const { verdict, counts } = await publish(next);
    expect(verdict.ok).toBe(true);
    expect(counts.files_recompiled).toBe(1);
    const incremental = css();
    const clean = openProject('valid');
    for (const name of ['pads', 'alias', 'other', 'shadowA', 'shadowC'])
      fs.copyFileSync(
        project.fixture.src(`src/${name}.js`),
        clean.src(`src/${name}.js`),
      );
    const fresh = clean.openPublicSession({ definition: next });
    try {
      const current = await fresh.initialize();
      expect((await fresh.validate(current.revision)).ok).toBe(true);
      await fresh.compile(current.revision);
      expect(
        fs.readFileSync(path.join(clean.outDir, 'styles.css'), 'utf8'),
      ).toBe(incremental);
    } finally {
      await fresh.close();
    }

    // A branch that makes the value invalid reaches the uses of the token and
    // of its alias, and not the others.
    const refused = await publish(
      edit((spacing) => (spacing.gapA.value.night = '-5px')),
    );
    expect(refused.verdict.ok).toBe(false);
    expect(
      refused.verdict.diagnostics.map(({ location }) =>
        path.basename(location.file),
      ),
    ).toEqual(['pads.js']);
    expect((await publish(input(project.definition()))).verdict.ok).toBe(true);

    const rev = await project.revision();
    const page = { offset: 0, limit: 64 };
    const reached = await project.dispatch('impact', {
      rev,
      entity: { kind: 'address', address: { token: 'spacing.gapA' } },
      scope: 'shared-definition',
      page,
    });
    expect(reached.outcome).toBe('success');
    const sites = (answer) =>
      answer.result.page.records.flatMap(({ file: at }) => at ?? []);
    expect(sites(reached)).toEqual(['src/alias.js', 'src/pads.js']);
    const answers = [
      reached,
      await project.dispatch('impact', {
        rev,
        entity: { kind: 'address', address: { token: 'spacing.gapB' } },
        scope: 'shared-definition',
        page,
      }),
      await project.dispatch('context', {
        rev,
        task: { objective: { text: 'gap spacing' } },
        budget: { bytes: 100000 },
      }),
      await project.dispatch('query', { rev, text: 'gap spacing' }),
    ];
    for (const answer of answers) {
      expect(answer.outcome).toBe('success');
      expect(JSON.stringify(answer)).not.toContain('hiddenSentinel');
    }
  } finally {
    await project.close();
  }
});
