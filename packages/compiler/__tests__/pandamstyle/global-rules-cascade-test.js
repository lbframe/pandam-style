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
  'backgroundImage',
  'content',
  'quotes',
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
  return inBrowser(html);
}

/** The value of `read()` in a page. */
function inBrowser(html) {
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
// Without the guards of the states: no node of a generated document has one.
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

// ------------------------------------------------- the reset and the states ---

/** What the browser's own sheet hides or places, as `[attributes, call, parent]`. */
const STATES = {
  none: [{}],
  hidden: [{ hidden: '' }],
  'hidden until found': [{ hidden: 'until-found' }],
  'closed popover': [{ popover: 'auto' }],
  'open popover': [{ popover: 'auto' }, 'showPopover'],
  'hidden open popover': [{ popover: 'auto', hidden: '' }, 'showPopover'],
  'in a closed dialog': [{}, null, 'dialog'],
  'in closed details': [{}, null, 'details'],
};

/**
 * For each element and state, the properties that the state changes on a page
 * without a reset, each with its value under every sheet, the first being none.
 * `computedStyleMap` gives computed values (`auto`), not the used sizes.
 */
const statesOf = (elements, sheets) =>
  inBrowser(`<!doctype html><body><script>
const [elements,states,sheets]=${JSON.stringify([elements, STATES, sheets]).replaceAll('<', '\\u003c')};
const read=()=>{
  const pages=sheets.map(text=>{
    const frame=document.createElement('iframe');
    document.body.append(frame);
    const inner=frame.contentDocument;
    inner.open();inner.write('<!doctype html><style>'+text+'</style><body>');inner.close();
    return (name,[attributes,call,parent])=>{
      const element=name==='body'?inner.body:inner.createElementNS(
        name==='svg'?'http://www.w3.org/2000/svg':'http://www.w3.org/1999/xhtml',name);
      const top=parent?inner.createElement(parent):element;
      if(parent) top.append(element);
      if(name!=='body') inner.body.append(top);
      for(const key in attributes) element.setAttribute(key,attributes[key]);
      if(call) element[call]?.();
      const out={visible:String(element.checkVisibility())};
      for(const [key,value] of element.computedStyleMap()) out[key]=value.join(',');
      for(const key in attributes) element.removeAttribute(key);
      if(name!=='body') top.remove();
      return out;
    };
  });
  const out={};
  for(const name of elements) for(const state in states){
    if(name==='body'&&states[state][2]) continue;
    const all=pages.map(page=>page(name,states[state]));
    const plain=pages[0](name,states.none);
    const row=out[name+', '+state]={};
    for(const key in all[0])
      if(state==='none'?new Set(all.map(values=>values[key])).size>1:all[0][key]!==plain[key])
        row[key]=all.map(values=>values[key]);
  }
  return JSON.stringify(out);
};
</script>`);

test('the reset undoes no state that the browser gives to an element', () => {
  const { injected } = compiler.buildDesignSystem({
    ...definition,
    reset: 'base',
  });
  // The elements come from the emitted reset. The others stand for its `*`.
  const elements = new Set(['div', 'dialog', 'details']);
  for (const { ltr } of Object.values(injected))
    for (const name of /^:where\(([a-z\d, ]+)\)/.exec(ltr)?.[1].split(', ') ??
      [])
      elements.add(name);
  expect(elements.size).toBe(3 + 16 + 4 + 4);
  // The size of a control, so an `em` of the browser is one length everywhere.
  const size = 'html{font-size:calc(40px / 3)}';
  const rows = statesOf(
    [...elements],
    ['', sheet(injected, true), sheet(injected, false), PLAIN_RESET].map(
      (css) => size + css,
    ),
  );
  const wrong = [];
  for (const [place, changed] of Object.entries(rows))
    for (const [property, [browser, ...reset]] of Object.entries(changed)) {
      const [layered, lowered, plain] = reset;
      const wanted = place.endsWith(', none') ? plain : browser;
      if (layered !== wanted || lowered !== wanted)
        wrong.push([place, property, wanted, layered, lowered].join(' | '));
    }
  expect(wrong).toEqual([]);
  // The states are on in the browser, and without one the reset applies.
  const valueOf = (place, property) => rows[place][property]?.slice(0, 3);
  const [none, auto] = [Array(3).fill('none'), Array(3).fill('auto')];
  for (const name of ['img', 'video', 'canvas'])
    for (const state of ['hidden', 'closed popover'])
      expect(valueOf(`${name}, ${state}`, 'display')).toEqual(none);
  for (const name of ['ul', 'menu', 'p', 'h1'])
    for (const state of ['closed popover', 'open popover'])
      expect(valueOf(`${name}, ${state}`, 'margin-left')).toEqual(auto);
  for (const state of ['in a closed dialog', 'in closed details'])
    expect(valueOf(`img, ${state}`, 'visible')).toEqual(Array(3).fill('false'));
  expect(valueOf('img, none', 'display')).toEqual(['inline', 'block', 'block']);
  expect(valueOf('p, none', 'margin-top')?.slice(1)).toEqual(['0px', '0px']);
}, 120000);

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

// #538: an address, a symbol, the value of an attribute and a text are strings.
test('no string of a rule changes its selector, its order or its value', () => {
  const ref = (name) => ['$resource', name];
  const at = 'https://cdn.example.com/a?x=';
  const system = compiler.buildDesignSystem({
    ...definition,
    conditions: {
      wide: '@media (min-width: 100px)',
      wider: '@media (min-width: 200px)',
      marked: '[data-mark="::a"]',
      before: '::before',
    },
    resourceOrigins: ['https://cdn.example.com'],
    resources: Object.fromEntries(
      ['{1}', '::before', '}z{', '{0::}'].map((mark, index) => [
        `x${index}`,
        { kind: 'asset', value: { url: at + mark } },
      ]),
    ),
  });
  const { compiled, injected } = system.create({
    one: { backgroundImage: ref('x0') },
    widths: {
      backgroundImage: { base: ref('x2'), wide: ref('x1'), wider: ref('x3') },
    },
    marked: {
      color: { default: token('colors.red'), marked: token('colors.green') },
    },
  });
  const on = (name) => `<p class="${system.props(compiled[name]).className}"`;
  const url = (mark) => `url("${at}${mark}")`;
  const rules = { ...system.injected, ...injected };
  for (const [name, mark] of [
    ['one', '{1}'],
    ['widths', '{0::}'],
  ])
    expect(
      both(rules, `${on(name)} data-read>x</p>`, { field: 'backgroundImage' }),
    ).toEqual([[url(mark)], [url(mark)]]);
  expect(
    both(rules, `${on('marked')} data-mark="::a" data-read>x</p>`),
  ).toEqual([[GREEN], [GREEN]]);
  // A text in `content`, in the rules that a lowering gives.
  const texts = ['}::after{', '.a, .b:root', '@media{x', "it's {", '\\"{::'];
  for (const text of texts) {
    const string = `"${text}"`;
    const rule = (ltr, priority) => ({ ltr, rtl: null, priority });
    const own = {
      xa: rule('.xa::before{content:"no"}', 8000),
      xb: rule(
        `@media (min-width: 100px){.xa.xa::before{content:${string}}}`,
        8200,
      ),
    };
    expect([
      text,
      both(own, '<p class="xa" data-read>x</p>', {
        field: 'content',
        pseudo: '::before',
      }),
    ]).toEqual([text, [[string], [string]]]);
  }
}, 120000);

// #538: the same for the texts that a resource of an author holds.
test('a text of quotes and of content keeps its value and its rank', () => {
  const ref = (name) => ['$resource', name];
  const texts = ['a::b', '.xabc, .xdef:root', '{', '}.x{', '@media{'];
  const system = compiler.buildDesignSystem({
    ...definition,
    conditions: { wide: '@media (min-width: 100px)' },
    resources: {
      noQuotes: { kind: 'quotes', value: [['no', 'no']] },
      noText: { kind: 'content', value: ['no'] },
      ...Object.fromEntries(
        texts.flatMap((text, index) => [
          [`quotes${index}`, { kind: 'quotes', value: [[text, 'z']] }],
          [`text${index}`, { kind: 'content', value: [text] }],
        ]),
      ),
    },
  });
  for (const [index, text] of texts.entries()) {
    const { compiled, injected } = system.create({
      marks: { quotes: { base: ref('noQuotes'), wide: ref(`quotes${index}`) } },
      words: { content: { base: ref('noText'), wide: ref(`text${index}`) } },
    });
    const rules = { ...system.injected, ...injected };
    for (const [name, field, value] of [
      ['marks', 'quotes', `"${text}" "z"`],
      ['words', 'content', `"${text}"`],
    ]) {
      const { className } = system.props(compiled[name]);
      const page = `<p class="${className}" data-read>x</p>`;
      expect([text, both(rules, page, { field })]).toEqual([
        text,
        [[value], [value]],
      ]);
    }
  }
}, 120000);

// #533: equal texts must ask the same. The other way round is not promised.
test('two conditions with one form match the same elements at each width', () => {
  let state = 533;
  const next = (size) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % size;
  };
  const pick = (list) => list[next(list.length)];
  const some = (make, separator, most = 3) =>
    [...new Set(Array.from({ length: 1 + next(most) }, make))].join(separator);
  const SIMPLE = [
    ':checked',
    ':disabled',
    ':required',
    ':first-child',
    '[data-a]',
    '[data-a="x"]',
    '[data-a=x]',
    "[data-a='y']",
  ];
  const compound = (depth) =>
    some(
      () =>
        depth > 0 && next(3) === 0
          ? `:${pick(['is', 'where', 'not'])}(${some(() => complex(depth - 1), ', ')})`
          : pick(SIMPLE),
      '',
    );
  const complex = (depth) =>
    next(4) === 0
      ? `${compound(depth)}${pick([' ', ' > ', '>', ' + ', ' ~ '])}${compound(depth)}`
      : compound(depth);
  const selector = () =>
    next(5) === 0
      ? `:has(${pick(['', '> ', '+ '])}${complex(1)})`
      : some(() => compound(2), ', ');
  const feature = () => {
    const size = pick([400, 500, 600]);
    return pick([
      `(min-width: ${size}px)`,
      `(max-width: ${size}px)`,
      `(width >= ${size}px)`,
      `(${size}px <= width)`,
      `(width < ${size}px)`,
      `(${size}px > width)`,
      `(400px <= width <= ${size}px)`,
      '(orientation: portrait)',
    ]);
  };
  const query = () =>
    pick(['', '', '', 'not ', 'screen and ', 'only screen and ']) +
    some(feature, pick([' and ', ' and ', ' or ']), 2);
  const media = () => {
    const text = some(query, ', ', 2);
    // `or` needs brackets beside a type or `not`.
    return /\bor\b/.test(text) && /not|screen/.test(text)
      ? `@media ${feature()}`
      : `@media ${text}`;
  };
  const conditions = Array.from({ length: 6000 }, (_, i) =>
    i % 2 === 0
      ? [selector()]
      : Array.from({ length: 1 + next(2) }, () => media()),
  );
  const forms = conditions.map(compiler.conditionForm);
  const input = (attributes) => `<input type="checkbox" ${attributes}>`;
  const states = ['checked', 'disabled', 'required', 'data-a', 'data-a="x"'];
  const inputs = Array.from({ length: 40 }, () =>
    input(states.filter(() => next(2) === 0).join(' ')),
  );
  const body = `<div>${inputs.slice(0, 20).join('')}<section data-a="y">${inputs.slice(20).join('')}</section></div>`;
  const matched = inBrowser(`<!doctype html><body><script>
const conditions=${JSON.stringify(conditions).replaceAll('<', '\\u003c')};
const read=()=>JSON.stringify([399,400,450,500,501,600,700].map(width=>{
  const frame=document.createElement('iframe');
  frame.style.cssText='width:'+width+'px;height:550px;border:0';
  document.body.append(frame);
  const inner=frame.contentDocument;
  inner.open();inner.write(${JSON.stringify(body).replaceAll('<', '\\u003c')});inner.close();
  const all=[...inner.querySelectorAll('*')];
  const out=conditions.map(list=>list[0][0]==='@'
    ?String(list.every(text=>frame.contentWindow.matchMedia(text.slice(7)).matches))
    :all.map(element=>Number(element.matches(list[0]))).join(''));
  frame.remove();
  return out;
}));
</script>`);
  const groups = new Map();
  forms.forEach((form, i) => {
    if (!groups.has(form)) groups.set(form, []);
    groups.get(form).push(i);
  });
  let spellings = 0;
  for (const [form, members] of groups) {
    const texts = new Set(members.map((i) => conditions[i].join(' {')));
    if (texts.size > 1) spellings += texts.size;
    const answers = new Set(
      members.map((i) => matched.map((answer) => answer[i]).join()),
    );
    expect([form, [...texts], answers.size]).toEqual([form, [...texts], 1]);
  }
  // Enough of them are written in several ways.
  expect(spellings).toBeGreaterThan(500);
  expect(new Set(matched.flat()).size).toBeGreaterThan(200);
}, 60000);
