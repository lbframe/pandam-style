/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-09.1 (#65): the computed values of the reset, of global rules and of
 * classes on one document, against the same declarations as plain CSS. The plain
 * sheet comes from `cascade-model.js` and from the text below, never from the
 * compiler: first the reset, then the elements, then the classes as ids.
 *
 * `PMS_GLOBAL_CASES` widens the generated run, from `PMS_GLOBAL_FIRST`.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadCompiler } = require('./session-helpers');
const { CONDITIONS, plainCss, PROPERTIES } = require('./cascade-model');

const compiler = loadCompiler();
const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const CASES = Number(process.env.PMS_GLOBAL_CASES ?? 60);
const FIRST = Number(process.env.PMS_GLOBAL_FIRST ?? 1);

const WIDE = ['inherit', 'initial', 'unset', 'revert'];
const COLORS = { red: '#c80000', green: '#008000', ink: '#102030' };
const THEMED = { red: '#c86464', ink: '#e0e0f0' };
const SPACES = { sm: '3px', md: '8px', lg: '13px' };
const values = (table) =>
  Object.fromEntries(
    Object.entries(table).map(([name, value]) => [name, { value }]),
  );
const definition = {
  systemId: 'ce091-cascade',
  tokens: { colors: values(COLORS), spacing: values(SPACES) },
  themes: { night: { tokens: { colors: values(THEMED) } } },
  conditions: Object.fromEntries(
    CONDITIONS.map(({ name, css }) => [name, css]),
  ),
  propertyDomains: Object.fromEntries(
    Object.keys(PROPERTIES).map((property) => [
      property,
      { values: WIDE, tokens: [property === 'color' ? 'colors' : 'spacing'] },
    ]),
  ),
};
const sheet = (injected, useLayers) =>
  compiler.processStylexRules(
    Object.entries(injected).map(([key, { priority, ...rule }]) => [
      key,
      rule,
      priority,
    ]),
    { useLayers },
  );

// ------------------------------------------------------------- the browser ---

const READ = [
  'color',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'boxSizing',
  'display',
  'fontFamily',
  'listStyleType',
  'cursor',
];

/** The computed values of every `[data-read]` element, and of `pseudo` on it. */
function computed(documents, pseudo = null) {
  const html = `<!doctype html><body><script>
const documents=${JSON.stringify(documents).replaceAll('<', '\\u003c')};
const read=()=>JSON.stringify(documents.map(text=>{
  const frame=document.createElement('iframe');
  frame.style.cssText='width:600px;height:400px;border:0';
  document.body.append(frame);
  const inner=frame.contentDocument;
  inner.open();inner.write(text);inner.close();
  for(const input of inner.querySelectorAll('[data-mixed]')) input.indeterminate=true;
  const out=[...inner.querySelectorAll('[data-read]')].map(element=>{
    const style=frame.contentWindow.getComputedStyle(element,${JSON.stringify(pseudo)});
    return ${JSON.stringify(READ)}.map(name=>style[name]);
  });
  frame.remove();
  return out;
}));
</script>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-global-'));
  try {
    const job = path.join(dir, 'job.json');
    const pages = [{ html, steps: [{ read: 'read()' }] }];
    fs.writeFileSync(job, JSON.stringify({ pages }));
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, job],
      { encoding: 'utf8', timeout: 180000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(
        `CE-09.1 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(JSON.parse(child.stdout)[0][0]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// --------------------------------------------------------- generated cases ---

function randomOf(seed) {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NODES = ['root', 'body', 'section', 'h2', 'p', 'a', 'ul', 'li', 'input'];
const FLOWS = [
  '',
  'direction:rtl',
  'writing-mode:vertical-rl',
  'writing-mode:vertical-lr;direction:rtl',
];
// The defaults of a browser that the reset changes are written by hand.
const PLAIN_RESET = `*,*::before,*::after{box-sizing:border-box}
body,h1,h2,h3,h4,h5,h6,p,blockquote,figure,pre,dl,dd,ul,ol,menu{margin:0}
img,svg,video,canvas{display:block;max-width:100%}
img,video{height:auto}
button,input,select,textarea{font-family:inherit;font-size:inherit;font-weight:inherit;font-style:inherit;line-height:inherit;letter-spacing:inherit}`;
const PLAIN_TOKENS = [
  [':root', { ...COLORS, ...SPACES }],
  ['.night', THEMED],
]
  .map(
    ([selector, table]) =>
      `${selector}{${Object.entries(table)
        .map(([name, value]) => `--${name}:${value};`)
        .join('')}}`,
  )
  .join('\n');

const textOf = ([kind, name]) => [kind === 'wide' ? name : `var(--${name})`];
const authored = ([kind, name]) =>
  kind === 'wide'
    ? name
    : token(`${kind === 'color' ? 'colors' : 'spacing'}.${name}`);
const compiledForm = (style) =>
  Object.fromEntries(
    Object.entries(style).map(([property, arms]) => [
      property,
      Object.fromEntries(
        Object.entries(arms).map(([name, value]) => [name, authored(value)]),
      ),
    ]),
  );

function generatedStyle(random, free = () => true) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const style = {};
  for (const property of Object.keys(PROPERTIES)) {
    if (random() < 0.5) continue;
    const kind = property === 'color' ? 'color' : 'space';
    for (let i = 0; i < 1 + Math.floor(random() * 3); i++) {
      const name = random() < 0.4 ? 'default' : pick(CONDITIONS).name;
      if (!free(property, name)) continue;
      (style[property] ??= {})[name] =
        random() < 0.2
          ? ['wide', pick(WIDE)]
          : [kind, pick(Object.keys(kind === 'color' ? COLORS : SPACES))];
    }
  }
  return style;
}

/** Global rules on random elements, without two values for one place. */
function generatedRules(random) {
  const taken = new Set();
  return Array.from({ length: 2 + Math.floor(random() * 4) }, () => {
    const elements = NODES.filter(() => random() < 0.35);
    if (elements.length === 0) elements.push('p');
    const places = (property, name) =>
      elements.map((element) => `${element} ${property} ${name}`);
    const style = generatedStyle(random, (...place) =>
      places(...place).every((key) => !taken.has(key)),
    );
    for (const [property, arms] of Object.entries(style))
      for (const name of Object.keys(arms))
        places(property, name).forEach((key) => taken.add(key));
    return { elements, style };
  });
}

const markup = (attributes, theme, flow) => {
  const at = (name) => `${attributes[name] ?? ''} data-read`;
  return (
    `<html ${at('root')}><body ${at('body')}><div style="container-type:size;width:300px;height:200px;line-height:20px;${flow}" class="${theme}">` +
    `<section ${at('section')}><h2 ${at('h2')}>x</h2><p ${at('p')} aria-busy="true">x <a ${at('a')} href="#">x</a></p>` +
    `<ul ${at('ul')}><li ${at('li')}>x</li></ul>` +
    `<input ${at('input')} data-mixed type="checkbox" checked disabled required aria-busy="true" aria-disabled="true"></section></div></body></html>`
  );
};

test('global rules, the reset and classes compute as the plain declarations, themes and directions included', () => {
  const documents = [];
  const seeds = [];
  for (let seed = FIRST; seed < FIRST + CASES; seed++) {
    const random = randomOf(seed);
    const isReset = random() < 0.5;
    const rules = generatedRules(random);
    const classes = Object.fromEntries(
      NODES.filter(() => random() < 0.4).map((name) => [
        name,
        generatedStyle(random),
      ]),
    );
    const isThemed = random() < 0.5;
    const flow = FLOWS[seed % FLOWS.length];
    const system = compiler.buildDesignSystem({
      ...definition,
      ...(isReset ? { reset: 'base' } : {}),
      resources: Object.fromEntries(
        rules.map(({ elements, style }, index) => [
          `rule${index}`,
          { kind: 'global', value: { elements, style: compiledForm(style) } },
        ]),
      ),
    });
    const { compiled, injected } = system.create(
      Object.fromEntries(
        Object.entries(classes).map(([name, style]) => [
          name,
          compiledForm(style),
        ]),
      ),
    );
    const attributes = {};
    const ids = {};
    for (const name of Object.keys(classes)) {
      attributes[name] =
        `class="${system.props(compiled[name]).className ?? ''}"`;
      ids[name] = `id="${name}"`;
    }
    const theme = system.props(system.themes.night).className;
    const all = { ...system.injected, ...injected };
    for (const useLayers of [true, false])
      documents.push(
        `<!doctype html><style>${sheet(all, useLayers)}</style>${markup(attributes, isThemed ? theme : '', flow)}`,
      );
    const elementCss = NODES.map((name) => {
      const own = rules.filter(({ elements }) => elements.includes(name));
      return plainCss(
        name === 'root' ? ':root' : name,
        own.map(({ style }) => style),
        textOf,
      );
    });
    const classCss = Object.entries(classes).map(([name, style]) =>
      plainCss(`#${name}`, [style], textOf),
    );
    documents.push(
      `<!doctype html><style>${[PLAIN_TOKENS, isReset ? PLAIN_RESET : '', ...elementCss, ...classCss].join('\n')}</style>${markup(ids, isThemed ? 'night' : '', flow)}`,
    );
    seeds.push({ seed, isReset, rules, classes, isThemed, flow });
  }
  const report = computed(documents);
  const wrong = [];
  seeds.forEach((facts, i) => {
    const [layered, lowered, plain] = report.slice(i * 3, i * 3 + 3);
    for (const [form, actual] of Object.entries({ layered, lowered }))
      NODES.forEach((node, at) => {
        if (JSON.stringify(actual[at]) !== JSON.stringify(plain[at]))
          wrong.push({ form, node, row: actual[at], plain: plain[at], facts });
      });
  });
  expect(wrong.slice(0, 2).map((row) => JSON.stringify(row))).toEqual([]);
  expect(report).toHaveLength(CASES * 3);
  for (const rows of report)
    expect(rows.map((row) => row.length)).toEqual(NODES.map(() => READ.length));
  expect(
    new Set(report.map((row) => JSON.stringify(row))).size,
  ).toBeGreaterThan(CASES / 2);
}, 300000);

// ----------------------------------------------------------- written cases ---

const RED = 'rgb(200, 0, 0)';
const GREEN = 'rgb(0, 128, 0)';
const INK = 'rgb(16, 32, 48)';

/** The `field` of each `[data-read]`, layered then lowered. */
const both = (
  injected,
  body,
  { css = '', after = '', pseudo, field = 'color' } = {},
) =>
  computed(
    [true, false].map(
      (useLayers) =>
        `<!doctype html><style>${css}${sheet(injected, useLayers)}${after}</style>${body}`,
    ),
    pseudo,
  ).map((rows) => rows.map((row) => row[READ.indexOf(field)]));

test('a third party meets the global rules and the classes as documented', () => {
  const system = compiler.buildDesignSystem({
    ...definition,
    reset: 'base',
    resources: {
      text: {
        kind: 'global',
        value: { elements: ['p'], style: { color: token('colors.green') } },
      },
    },
  });
  const { compiled, injected } = system.create({
    s: { color: token('colors.ink') },
  });
  const { className } = system.props(compiled.s);
  const body = `<p data-read>x</p><p class="${className}" data-read>x</p>`;
  const vendor = `p{color:${RED}}`;
  const cases = [
    // [before our stylesheet, after it, layered, lowered]
    ['', '', [GREEN, INK], [GREEN, INK]],
    [vendor, '', [RED, RED], [RED, INK]],
    ['', vendor, [RED, RED], [RED, INK]],
    [`@layer vendor{${vendor}}`, '', [GREEN, INK], [GREEN, INK]],
    ['', `@layer vendor{${vendor}}`, [RED, RED], [GREEN, INK]],
    // The project puts the other library below ours.
    ['@layer vendor;', `@layer vendor{${vendor}}`, [GREEN, INK], [GREEN, INK]],
  ];
  for (const [css, after, layered, lowered] of cases)
    expect([
      css,
      after,
      ...both({ ...system.injected, ...injected }, body, { css, after }),
    ]).toEqual([css, after, layered, lowered]);
}, 120000);

test('fonts, counters, pseudo-elements and the direction of the root reach the browser', () => {
  const ref = (name) => ['$resource', name];
  const system = compiler.buildDesignSystem({
    ...definition,
    conditions: { ...definition.conditions, before: '::before' },
    tokens: {
      ...definition.tokens,
      fontFamilies: { body: { value: [ref('face'), 'serif'] } },
    },
    resources: {
      face: {
        kind: 'fontFace',
        value: { family: 'Probe', faces: [{ src: [{ local: 'Probe' }] }] },
      },
      steps: {
        kind: 'counterStyle',
        value: { system: 'cyclic', symbols: ['→'], suffix: ' ' },
      },
      page: {
        kind: 'global',
        value: {
          elements: ['root'],
          style: { fontFamily: token('fontFamilies.body') },
        },
      },
      quotes: {
        kind: 'global',
        value: {
          elements: ['p'],
          style: { _before: { color: token('colors.red') } },
        },
      },
      lists: {
        kind: 'global',
        value: { elements: ['ul'], style: { listStyleType: ref('steps') } },
      },
    },
  });
  const { injected } = system;
  const [name] = /pms-cs-\w+/.exec(system.renderCss());
  expect(both(injected, '<p data-read>x</p>', { field: 'fontFamily' })).toEqual(
    [['Probe, serif'], ['Probe, serif']],
  );
  expect(
    both(injected, '<ul><li data-read>x</li></ul>', {
      field: 'listStyleType',
    }),
  ).toEqual([[name], [name]]);
  const quote = '<p data-read>x</p><style>p::before{content:"q"}</style>';
  expect(both(injected, quote, { pseudo: '::before' })).toEqual([[RED], [RED]]);
  const { compiled, injected: own } = system.create({
    s: { _before: { color: token('colors.green') } },
  });
  expect(
    both(
      { ...injected, ...own },
      quote.replace('<p', `<p class="${system.props(compiled.s).className}"`),
      { pseudo: '::before' },
    ),
  ).toEqual([[GREEN], [GREEN]]);
  // Only the option gives a value to each direction.
  const mirrored = compiler.buildDesignSystem(
    {
      ...definition,
      propertyDomains: { cursor: { values: ['e-resize'] } },
      resources: {
        page: {
          kind: 'global',
          value: { elements: ['root', 'p'], style: { cursor: 'e-resize' } },
        },
      },
    },
    { enableLegacyValueFlipping: true },
  );
  for (const [direction, cursor] of [
    ['ltr', 'e-resize'],
    ['rtl', 'w-resize'],
  ])
    expect(
      both(
        mirrored.injected,
        `<script>document.documentElement.dir='${direction}';document.documentElement.dataset.read=''</script><p data-read>x</p>`,
        { field: 'cursor' },
      ),
    ).toEqual([
      [cursor, cursor],
      [cursor, cursor],
    ]);
}, 120000);
