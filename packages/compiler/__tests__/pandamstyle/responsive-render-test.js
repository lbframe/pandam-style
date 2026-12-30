/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-10.1 (#68): what Chromium computes for a responsive selection. The model is
 * the static selection: at each width, the element has the computed values of
 * the selection of its state, which the test finds with numbers of its own. Both
 * elements are in one document and take the same earlier and later styles.
 *
 * Recipes, selections and styles are drawn by a seeded generator.
 * `PMS_RESPONSIVE_CASES` widens the run (40 recipes by default) and
 * `PMS_RESPONSIVE_SEED` changes it.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadCompiler } = require('./session-helpers');

const compiler = loadCompiler();
const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const CASES = Number(process.env.PMS_RESPONSIVE_CASES ?? 40);
const FIRST = Number(process.env.PMS_RESPONSIVE_SEED ?? 1);
const SELECTIONS = 3;
const open = (value) => ({ value, visibility: 'public' });
const ref = (name) => ['$resource', name];

// ------------------------------------------------------------ the browser ---

function browse(html, read, media) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-responsive-'));
  try {
    const job = path.join(dir, 'job.json');
    const steps = [{ media }, { read }];
    fs.writeFileSync(job, JSON.stringify({ pages: [{ html, steps }] }));
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, job],
      { encoding: 'utf8', timeout: 180000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(
        `CE-10.1 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(child.stdout)[0][0];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const sheet = (injected, useLayers) =>
  compiler.processStylexRules(
    Object.entries(injected).map(([key, { priority, ...rule }]) => [
      key,
      rule,
      priority,
    ]),
    { useLayers },
  );

// ---------------------------------------------------------- the generator ---

let state = 0;
const next = () => {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(next() * list.length)];

// A width in pixels for each condition, by chain.
const CHAINS = {
  rem: { r1: 320, r2: 480, r3: 640 },
  px: { p1: 400.5, p2: 520 },
  box: { b1: 320, b2: 404 },
};
const CONDITIONS = {
  r1: '@media (min-width: 20rem)',
  r2: '@media (min-width: 30rem)',
  r3: '@media (width >= 40rem)',
  p1: '@media (min-width: 400.5px)',
  p2: '@media (min-width: 520px)',
  b1: '@container box (min-width: 20rem)',
  b2: '@container box (min-width: 25.25rem)',
  dark: '@media (prefers-color-scheme: dark)',
  grid: '@supports (display: grid)',
  narrow: '@media (max-width: 500px)',
  first: ':first-child',
  on: '[data-on]',
};
const SPACE = ['spacing.a', 'spacing.b', 'spacing.c'].map((id) => token(id));
const COLOR = ['colors.a', 'colors.b', 'colors.c'].map((id) => token(id));
const VALUES = {
  padding: [...SPACE, [SPACE[0], SPACE[2]]],
  paddingInline: SPACE,
  paddingLeft: SPACE,
  paddingInlineStart: SPACE,
  margin: SPACE,
  marginBlock: [...SPACE, [SPACE[1], SPACE[0]]],
  marginRight: SPACE,
  marginInlineEnd: SPACE,
  borderColor: [...COLOR, [COLOR[0], COLOR[1]]],
  borderInlineColor: [...COLOR, [COLOR[1], COLOR[2]]],
  borderTopColor: COLOR,
  gap: [...SPACE, [SPACE[1], SPACE[2]]],
  color: COLOR,
  backgroundColor: COLOR,
  background: [ref('paint'), ref('blend')],
  opacity: [0.2, 0.5, 0.8],
  overflow: ['visible', 'hidden', 'auto'],
  overflowX: ['hidden', 'scroll'],
  userSelect: ['none', 'text'],
  lineClamp: ['none', 2, 3],
  textOverflow: ['clip', 'ellipsis'],
  display: ['block', 'flex', 'inline-block'],
  $use: [ref('set')],
};
const READ =
  `paddingTop paddingRight paddingBottom paddingLeft marginTop marginRight
  marginBottom marginLeft borderTopColor borderRightColor borderBottomColor
  borderLeftColor rowGap columnGap color backgroundColor backgroundImage
  backgroundBlendMode opacity overflowX overflowY userSelect
  webkitLineClamp webkitBoxOrient textOverflow whiteSpaceCollapse textWrapMode
  display`.split(/\s+/);

const domains = {
  opacity: { values: VALUES.opacity },
  overflow: { values: VALUES.overflow },
  overflowX: { values: VALUES.overflowX },
  userSelect: { values: VALUES.userSelect },
  lineClamp: { values: VALUES.lineClamp },
  textOverflow: { values: VALUES.textOverflow },
  // The patterns of the compiler use the last two.
  display: { values: [...VALUES.display, 'inline-flex', 'grid'] },
};

function randomStyle(size, nulls) {
  const style = {};
  for (let i = 0; i < size; i++) {
    const property = pick(Object.keys(VALUES));
    const value = () =>
      nulls && property !== '$use' && next() < 0.12
        ? null
        : pick(VALUES[property]);
    if (property === '$use' || next() < 0.6) style[property] = value();
    else {
      const arms = {};
      if (next() < 0.7) arms.base = value();
      for (let k = 0; k < 1 + next(); k++)
        arms[pick(Object.keys(CONDITIONS))] = value();
      style[property] = arms;
    }
  }
  if (next() < 0.25)
    style._mark = { content: ref(pick(['x', 'y'])), opacity: pick([0.2, 0.5]) };
  return style;
}
const styleOf = (slots, size, nulls) =>
  slots === undefined
    ? randomStyle(size, nulls)
    : Object.fromEntries(
        slots
          .filter(() => next() < 0.8)
          .map((slot) => [slot, randomStyle(size, nulls)]),
      );

const DOMAINS = [['sm', 'md', 'lg'], ['true', 'false'], ['x', 'y'], ['true']];
function randomRecipe() {
  const chain = pick(Object.keys(CHAINS));
  const names = Object.keys(CHAINS[chain]);
  const responsive = names.filter(() => next() < 0.8);
  if (responsive.length === 0) responsive.push(pick(names));
  const slots = next() < 0.4 ? ['root', 'part'] : undefined;
  const variants = {};
  for (const [index, axis] of ['size', 'flag', 'tone'].entries())
    if (index === 0 || next() < 0.7)
      variants[axis] = Object.fromEntries(
        pick(DOMAINS).map((value) => [value, styleOf(slots, 2, true)]),
      );
  const defaultVariants = {};
  for (const [axis, values] of Object.entries(variants))
    if (next() < 0.5) defaultVariants[axis] = pick(Object.keys(values));
  const compoundVariants = [];
  const seen = new Set();
  for (let i = 0; i < 2 && Object.keys(variants).length > 1; i++) {
    const when = Object.fromEntries(
      Object.entries(variants)
        .filter(() => next() < 0.8)
        .map(([axis, values]) => [axis, pick(Object.keys(values))]),
    );
    const key = JSON.stringify(when);
    if (key === '{}' || seen.has(key)) continue;
    seen.add(key);
    compoundVariants.push({ ...when, css: styleOf(slots, 2, true) });
  }
  return {
    chain,
    recipe: {
      base: styleOf(slots, 3, false),
      variants,
      defaultVariants,
      compoundVariants,
      responsive: responsive.sort(() => next() - 0.5),
      ...(slots === undefined ? {} : { slots }),
    },
  };
}

/** A selection with a map on one axis at least. */
function randomSelection({ variants, responsive }) {
  const axes = Object.keys(variants);
  const always = pick(axes);
  const selection = {};
  for (const axis of axes) {
    const values = Object.keys(variants[axis]);
    if (axis === always || next() < 0.5) {
      const map = {};
      if (next() < 0.7) map[pick(['base', 'default'])] = pick(values);
      for (const name of responsive) if (next() < 0.7) map[name] = pick(values);
      if (Object.keys(map).length === 0) map[pick(responsive)] = pick(values);
      selection[axis] = map;
    } else if (next() < 0.7) selection[axis] = pick(values);
  }
  return selection;
}

/** The model: the selection of the state that a width is in. */
function staticAt(selection, sizes, width) {
  const reached = Object.entries(sizes)
    .filter(([, size]) => width >= size)
    .sort(([, a], [, b]) => a - b)
    .map(([name]) => name);
  return Object.fromEntries(
    Object.entries(selection).flatMap(([axis, value]) => {
      if (typeof value !== 'object') return [[axis, value]];
      const found = ['default', 'base', ...reached]
        .filter((name) => name in value)
        .at(-1);
      return found === undefined ? [] : [[axis, value[found]]];
    }),
  );
}

// On each side of each boundary and exactly on it. A container has fractions;
// Chromium takes the last 1/64 px under a boundary for the boundary, in a query
// and in its negation alike.
const WIDTHS = {
  viewport: [319, 320, 400, 401, 479, 480, 481, 519, 520, 639, 640, 700],
  box: [200, 319.96875, 320, 403.96875, 404, 404.015625, 600],
};

function build() {
  const cases = [];
  const recipes = {};
  for (let seed = FIRST; seed < FIRST + CASES; seed++) {
    state = (seed * 2654435761) >>> 0;
    const { chain, recipe } = randomRecipe();
    recipes[`r${seed}`] = recipe;
    const own = [];
    for (let i = 0; i < SELECTIONS; i++)
      own.push({
        selection: randomSelection(recipe),
        earlier: next() < 0.4 ? randomStyle(3, true) : null,
        later: next() < 0.5 ? randomStyle(3, true) : null,
      });
    cases.push(
      ...own.map((facts) => ({ id: `r${seed}`, chain, recipe, ...facts })),
    );
  }
  const system = compiler.buildDesignSystem({
    systemId: 'ce101',
    tokens: {
      spacing: { a: open('3px'), b: open('8px'), c: open('13px') },
      colors: {
        a: open('#c80000'),
        b: open('#008000'),
        c: {
          value: { base: '#0000c8', dark: '#c8c8ff' },
          visibility: 'public',
        },
      },
    },
    themes: {
      night: { tokens: { colors: { a: { value: '#ffc8c8' } } } },
    },
    conditions: { ...CONDITIONS, mark: '::before' },
    propertyDomains: domains,
    resources: {
      x: { kind: 'content', value: ['x'] },
      y: { kind: 'content', value: ['y'] },
      paint: {
        kind: 'background',
        value: [{ color: token('colors.a') }],
      },
      blend: {
        kind: 'background',
        value: [
          {
            image: { colors: [token('colors.a'), token('colors.b')] },
            blend: 'multiply',
          },
        ],
      },
      set: {
        kind: 'declarations',
        value: { opacity: 0.5, paddingTop: token('spacing.b') },
      },
    },
    recipes,
  });
  return { system, cases };
}

/** The class of each slot of one element, or null for a refused composition. */
function classesOf(system, id, selection, { earlier, later }) {
  const result = system.recipes[id](selection);
  const parts = result.kind === undefined ? Object.values(result) : [result];
  return parts.map(
    (part) => system.props(earlier, part, later).className ?? '',
  );
}

/** What a wrong element shows, with the rules that only one side has. */
function explain({ index, slot, width, actual, expected }, rows, cases, rules) {
  const { index: at, bounds, own, states } = rows[index];
  const mine = own[slot].split(' ');
  const model =
    states[bounds.filter((bound) => width >= bound).length][slot].split(' ');
  const text = (names) =>
    Object.entries(rules)
      .filter(([key]) => names.includes(key.split(':')[0]))
      .map(([, { ltr, priority }]) => `${priority} ${ltr}`);
  const [a, b] = [actual, expected].map((values) => values.split('|'));
  return {
    recipe: cases[at].id,
    selection: JSON.stringify(cases[at].selection),
    width,
    differs: READ.filter((_, i) => a[i] !== b[i]).join(),
    responsive: text(mine.filter((name) => !model.includes(name))),
    static: text(model.filter((name) => !mine.includes(name))),
  };
}

test('at every width an element is exactly what its static selection gives', () => {
  const { system, cases } = build();
  const rows = [];
  let refused = 0;
  const injected = { ...system.injected };
  for (const [index, facts] of cases.entries()) {
    const sheets = Object.fromEntries(
      ['earlier', 'later'].flatMap((name) =>
        facts[name] === null ? [] : [[name, facts[name]]],
      ),
    );
    const created = system.create(sheets);
    Object.assign(injected, created.injected);
    const styles = {
      earlier: created.compiled.earlier ?? null,
      later: created.compiled.later ?? null,
    };
    const { chain, recipe, selection } = facts;
    const sizes = Object.fromEntries(
      Object.entries(CHAINS[chain]).filter(([name]) =>
        recipe.responsive.includes(name),
      ),
    );
    let own;
    try {
      own = classesOf(system, facts.id, selection, styles);
    } catch (error) {
      // The one composition that no class can say.
      if (error.rule !== 'runtime.props-partial-state') throw error;
      expect(facts.earlier).not.toBeNull();
      refused++;
      continue;
    }
    const bounds = Object.values(sizes).sort((a, b) => a - b);
    const states = [0, ...bounds].map((width) =>
      classesOf(system, facts.id, staticAt(selection, sizes, width), styles),
    );
    rows.push({ index, box: chain === 'box', bounds, own, states });
  }
  expect(refused).toBeLessThan(cases.length / 4);

  const element = (classes) =>
    `<div><div class="box">${classes.map((name) => `<p data-on class="${name}">text of a part</p>`).join('</div><div class="box">')}</div></div>`;
  const body = rows
    .map(
      ({ own, states }) =>
        `<section>${[own, ...states].map(element).join('')}</section>`,
    )
    .join('');
  const [theme] = [system.props(system.themes.night).className];
  const documents = [];
  for (const useLayers of [true, false])
    for (const dir of ['ltr', 'rtl'])
      documents.push(
        `<!doctype html><html dir="${dir}"><style>.box{container:box/inline-size;width:var(--w,300px)}</style><style>${sheet(injected, useLayers)}</style><body class="${dir === 'rtl' ? theme : ''}">${body}`,
      );
  const read = `(() => {
    const rows = ${JSON.stringify(rows.map(({ bounds, box }) => ({ bounds, box })))};
    const names = ${JSON.stringify(READ)};
    const documents = ${JSON.stringify(documents).replaceAll('<', '\\u003c')};
    let compared = 0;
    const wrong = [], seen = new Set();
    for (const [at, text] of documents.entries()) {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'border:0;height:400px;width:900px';
      document.body.append(frame);
      const inner = frame.contentDocument;
      inner.open(); inner.write(text); inner.close();
      const view = frame.contentWindow;
      const sections = [...inner.querySelectorAll('section')].map((section) =>
        [...section.children].map((one) => [...one.querySelectorAll('p')]));
      const valuesOf = (element) => ['', '::before'].map((pseudo) => {
        const style = view.getComputedStyle(element, pseudo);
        if (pseudo !== '') return style.content + style.opacity;
        return names.map((name) => style[name]).join('|');
      }).join('#');
      const check = (box, width) => {
        for (const [index, row] of rows.entries()) {
          if (row.box !== box) continue;
          const state = row.bounds.filter((bound) => width >= bound).length;
          const [own, ...states] = sections[index];
          own.forEach((element, slot) => {
            const [actual, expected] = [element, states[state][slot]].map(valuesOf);
            compared += names.length + 1;
            seen.add(expected);
            if (actual !== expected) wrong.push({ at, index, width, slot, actual, expected });
          });
        }
      };
      for (const width of ${JSON.stringify(WIDTHS.viewport)}) {
        frame.style.width = width + 'px';
        if (view.innerWidth !== width) throw new Error('width ' + view.innerWidth);
        check(false, width);
      }
      frame.style.width = '900px';
      for (const width of ${JSON.stringify(WIDTHS.box)}) {
        inner.body.style.setProperty('--w', width + 'px');
        check(true, width);
      }
      frame.remove();
    }
    return JSON.stringify({ compared, distinct: seen.size, count: wrong.length, wrong: wrong.slice(0, 1) });
  })()`;
  for (const scheme of ['light', 'dark']) {
    const report = JSON.parse(
      browse('<!doctype html><body>', read, [
        { name: 'prefers-color-scheme', value: scheme },
      ]),
    );
    if (process.env.PMS_RESPONSIVE_REPORT)
      process.stderr.write(
        `${JSON.stringify({ scheme, recipes: CASES, selections: rows.length, refused, ...report, wrong: undefined })}\n`,
      );
    expect(
      report.wrong.map((row) => explain(row, rows, cases, injected)),
    ).toEqual([]);
    expect(report.count).toBe(0);
    expect(report.compared).toBeGreaterThan(CASES * 1000);
    expect(report.distinct).toBeGreaterThan(CASES);
  }
}, 240000);
