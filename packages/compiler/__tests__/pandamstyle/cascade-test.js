/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-07.3 (#62): removals, CSS-wide keywords, `!important`, `all` and the order
 * of two conditions. The generated cases compare what a page gives through
 * `create` and `props` with the same declarations as plain CSS
 * (`cascade-model.js`), in the computed styles of Chromium. Fallback values have
 * their own suite, `fallback-values-test.js`.
 *
 * `PMS_CASCADE_CASES` widens the generated run, from `PMS_CASCADE_FIRST`.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  differential,
  loadCompiler,
  measure,
  openProject,
} = require('./session-helpers');
const { CONDITIONS, plainCss, PROPERTIES } = require('./cascade-model');

const compiler = loadCompiler();
const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const CASES = Number(process.env.PMS_CASCADE_CASES ?? 60);
const FIRST = Number(process.env.PMS_CASCADE_FIRST ?? 1);
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];
const open = (value) => ({ value, visibility: 'public' });
const WIDE = ['inherit', 'initial', 'unset', 'revert'];
// A property has another value than its initial one with at least one of these.
const SAMPLES = [
  ...[
    '7px',
    '7',
    '0.5',
    '70%',
    '3s',
    'rgb(1, 2, 3)',
    '"x"',
    'x',
    'under right',
  ],
  ...['1px 1px rgb(1, 2, 3)', 'linear-gradient(red, blue)', '"wght" 1'],
  'red blue',
  ...`dashed none center hidden column round fixed nowrap linear border-box strict
    stable auto all break-word both evenodd multiply inset(50%) padding-box
    grayscale(1) translateY(1px) underline italic bidi-override isolate wrap always
    smooth bottom hide avoid size preserve collapse content crisp-edges rtl
    non-scaling-stroke alphabetic fill reverse paused add allow-discrete preserve-3d
    double optimizeSpeed capitalize from-font small-caps sub historical-forms under
    inside vertical-rl upright normal 45deg ordinal ruby url(data:,x) left clone
    exact end alpha dark trim-both text`.split(/\s+/),
];

const COLORS = {
  red: ['#c80000'],
  green: ['#008000'],
  // The last one that the browser knows: the second, then the first.
  mint: ['#101010', 'oklch(0.8 0.1 160)'],
  lost: ['#202020', 'color(no-such-space 1 0 0)'],
  three: ['#303030', 'rgb(10 20 30)', 'color(no-such-space 0 1 0)'],
};
const SPACES = {
  sm: ['3px'],
  md: ['8px'],
  lg: ['13px', '1.5lh'],
};
const valueOf = (list) => open(list.length === 1 ? list[0] : list);
const listTokens = (lists) =>
  Object.fromEntries(
    Object.entries(lists).map(([name, list]) => [name, valueOf(list)]),
  );
const definition = {
  systemId: 'ce073',
  tokens: { colors: listTokens(COLORS), spacing: listTokens(SPACES) },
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
const system = compiler.buildDesignSystem(definition);
const textOf = ([kind, name]) =>
  kind === 'wide' ? [name] : (kind === 'color' ? COLORS : SPACES)[name];
const authored = (value) =>
  value === null
    ? null
    : value[0] === 'wide'
      ? value[1]
      : token(`${value[0] === 'color' ? 'colors' : 'spacing'}.${value[1]}`);

const tuplesOf = (injected) =>
  Object.entries(injected).map(([key, { priority, ...rule }]) => [
    key,
    rule,
    priority,
  ]);
const sheet = (injected, useLayers) =>
  compiler.processStylexRules(tuplesOf(injected), { useLayers });

// ------------------------------------------------------------- the browser ---

function browse(pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-cascade-'));
  try {
    const job = path.join(dir, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ pages }));
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, job],
      { encoding: 'utf8', timeout: 180000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(
        `CE-07.3 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(child.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const READ = [
  'color',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
];

/** The computed values of every `[data-read]` element of each document. */
function computed(documents) {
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
    const style=frame.contentWindow.getComputedStyle(element);
    return ${JSON.stringify(READ)}.map(name=>style[name]);
  });
  frame.remove();
  return out;
}));
</script>`;
  const [[text]] = browse([{ html, steps: [{ read: 'read()' }] }]);
  return JSON.parse(text);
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

function generatedStyles(random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const names = [null, null, ...CONDITIONS.map(({ name }) => name)];
  return Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
    const style = {};
    for (const property of Object.keys(PROPERTIES)) {
      if (random() < 0.35) continue;
      const arms = {};
      for (let i = 0; i < 1 + Math.floor(random() * 3); i++) {
        const kind = property === 'color' ? 'color' : 'space';
        const chance = random();
        arms[pick(names) ?? 'default'] =
          chance < 0.2
            ? null
            : chance < 0.35
              ? ['wide', pick(WIDE)]
              : [kind, pick(Object.keys(kind === 'color' ? COLORS : SPACES))];
      }
      style[property] = arms;
    }
    return style;
  });
}
const compiledForm = (style) =>
  Object.fromEntries(
    Object.entries(style).map(([property, arms]) => [
      property,
      Object.fromEntries(
        Object.entries(arms).map(([name, value]) => [name, authored(value)]),
      ),
    ]),
  );

const FLOWS = [
  '',
  'direction:rtl',
  'writing-mode:vertical-rl',
  'writing-mode:vertical-lr;direction:rtl',
];
// The parent is a box; the child has every state that needs no pointer.
const tree = (parent, child, flow) =>
  `<section style="container-type:size;width:300px;height:200px;line-height:20px;color:#444;${flow}">` +
  `<div ${parent} data-read><input ${child} data-read data-mixed type="checkbox" checked disabled required aria-busy="true" aria-disabled="true"></div></section>`;

test('props and the plain declarations compute the same values, inheritance and direction included', () => {
  const documents = [];
  const seeds = [];
  for (let seed = FIRST; seed < FIRST + CASES; seed++) {
    const random = randomOf(seed);
    const [parent, child] = [generatedStyles(random), generatedStyles(random)];
    const named = {};
    parent.forEach((style, i) => (named[`p${i}`] = compiledForm(style)));
    child.forEach((style, i) => (named[`c${i}`] = compiledForm(style)));
    const { compiled, injected } = system.create(named);
    const classOf = (letter, styles) =>
      `class="${system.props(...styles.map((_, i) => compiled[letter + i])).className ?? ''}"`;
    const flow = FLOWS[seed % FLOWS.length];
    const ours = tree(classOf('p', parent), classOf('c', child), flow);
    const plain =
      plainCss('#p', parent, textOf) + '\n' + plainCss('#c', child, textOf);
    const rules = { ...system.injected, ...injected };
    for (const useLayers of [true, false])
      documents.push(
        `<!doctype html><style>${sheet(rules, useLayers)}</style>${ours}`,
      );
    documents.push(
      `<!doctype html><style>${plain}</style>${tree('id="p"', 'id="c"', flow)}`,
    );
    seeds.push({ seed, parent, child, flow });
  }
  const report = computed(documents);
  let compared = 0;
  const wrong = [];
  seeds.forEach((facts, i) => {
    const [layered, lowered, plain] = report.slice(i * 3, i * 3 + 3);
    expect(plain).toHaveLength(2);
    for (const [form, actual] of Object.entries({ layered, lowered }))
      if (JSON.stringify(actual) !== JSON.stringify(plain))
        wrong.push({ form, actual, plain, ...facts });
    compared += 2 * 2 * READ.length;
  });
  expect(wrong.slice(0, 2).map((row) => JSON.stringify(row))).toEqual([]);
  expect(compared).toBe(CASES * 20);
  // The cases are not all alike.
  expect(
    new Set(report.map((row) => JSON.stringify(row))).size,
  ).toBeGreaterThan(CASES / 2);
}, 180000);

// The composite rows that take a literal beside their tuple.
const WIDE_COMPOSITES = [
  'margin',
  'marginBlock',
  'marginInline',
  'inset',
  'flex',
  'borderWidth',
  'borderStyle',
  'borderColor',
  'borderBlockColor',
  'borderInlineColor',
  'borderRadius',
];
const NOT_WIDE = ['lineClamp', 'outline', 'outlineStyle', 'textOverflow'];
test('the four keywords of CSS compute as plain CSS on every property', () => {
  const plain = compiler.buildDesignSystem({ systemId: 'ce073-wide' });
  const rows = Object.values(plain.snapshot.properties.descriptors).filter(
    ({ key, status, composite }) =>
      status !== 'platform' &&
      (composite == null || WIDE_COMPOSITES.includes(key)) &&
      !NOT_WIDE.includes(key),
  );
  const approving = (list) => ({
    systemId: 'ce073-wide',
    propertyDomains: Object.fromEntries(
      list.map(({ key, domain }) => [
        key,
        { values: [...(domain?.values ?? []), ...WIDE] },
      ]),
    ),
  });
  // These rows take none of the four: a definition cannot approve one.
  for (const key of NOT_WIDE)
    expect(() => compiler.buildDesignSystem(approving([{ key }]))).toThrow(
      'is not a value of',
    );
  const wide = compiler.buildDesignSystem(approving(rows));
  const cases = rows.flatMap((row) =>
    WIDE.map((keyword) => ({ row, keyword })),
  );
  const { compiled, injected } = wide.create(
    Object.fromEntries(
      cases.map(({ row, keyword }, i) => [`s${i}`, { [row.key]: keyword }]),
    ),
  );
  const job = cases.map(({ row, keyword }, i) => ({
    name: row.css,
    keyword,
    // A value that the keyword must undo, or take from the parent.
    samples: [...(row.standard?.values ?? []), ...SAMPLES].map(String),
    className: wide.props(compiled[`s${i}`]).className,
  }));
  // The value is on the child, in a layer below; for `inherit`, on the parent.
  const html = `<!doctype html><style>@layer first{section,b{border-style:solid}}@layer below;</style><style id="below"></style><style>${sheet({ ...wide.injected, ...injected }, true)}</style><body><section><b></b></section><script>
const job=${JSON.stringify(job)};
const below=document.querySelector('#below'),parent=document.querySelector('section'),child=parent.firstChild;
const of=(element,name)=>getComputedStyle(element).getPropertyValue(name);
const all=(element)=>{const style=getComputedStyle(element);return Object.fromEntries([...style].map(name=>[name,style.getPropertyValue(name)]))};
const read=()=>JSON.stringify(job.map(({name,samples,className,keyword})=>{
  const first=of(parent,name);
  const value=samples.find(one=>{parent.style.setProperty(name,one);const other=of(parent,name)!==first;parent.removeAttribute('style');return other});
  if(value!==undefined){
    if(keyword==='inherit'){parent.style.setProperty(name,value);below.textContent='@layer below{b{'+name+':initial}}';}
    else below.textContent='@layer below{b{'+name+':'+value+'}}';
  }
  const without=of(child,name);
  child.className=className;const ours=all(child);
  child.className='';child.style.setProperty(name,keyword);const plain=all(child);
  const told=of(child,name)!==without;
  child.removeAttribute('style');parent.removeAttribute('style');below.textContent='';
  return [Object.keys(plain).filter(key=>plain[key]!==ours[key]),told];
}));
</script>`;
  const [[text]] = browse([{ html, steps: [{ read: 'read()' }] }]);
  const report = JSON.parse(text);
  expect(
    cases.filter((_, i) => report[i][0].length > 0).map(({ row }) => row.key),
  ).toEqual([]);
  // Where a lost rule would show nothing: an element inherits no `content`.
  expect(
    cases
      .filter((_, i) => !report[i][1])
      .map(({ row, keyword }) => `${row.key}: ${keyword}`),
  ).toEqual(['content: inherit']);
}, 60000);

test('a slot keeps its default and its conflicts as plain CSS', () => {
  const space = (name) => token(`spacing.${name}`);
  const built = compiler.buildDesignSystem({
    ...definition,
    recipes: {
      card: {
        slots: ['root', 'label'],
        base: {
          root: { marginLeft: space('sm'), color: token('colors.red') },
          label: { marginLeft: space('md'), color: token('colors.green') },
        },
        variants: {
          size: {
            small: { root: { marginLeft: space('md') } },
            large: {
              root: {
                marginLeft: { default: space('sm'), checked: space('md') },
              },
              label: { marginLeft: space('sm') },
            },
          },
          tone: {
            plain: {},
            strong: { label: { color: token('colors.red') } },
          },
        },
        compoundVariants: [
          {
            size: 'small',
            tone: 'strong',
            css: { root: { marginLeft: space('sm') } },
          },
        ],
        defaultVariants: { size: 'small', tone: 'plain' },
      },
    },
  });
  // [selection, a later style, plain CSS of the root and of the label]
  const own = { marginLeft: space('md') };
  const cases = [
    [
      undefined,
      null,
      'margin-left:8px;color:#c80000',
      'margin-left:8px;color:#008000',
    ],
    [
      { size: undefined },
      null,
      'margin-left:8px;color:#c80000',
      'margin-left:8px;color:#008000',
    ],
    [
      { tone: 'strong' },
      null,
      'margin-left:3px;color:#c80000',
      'margin-left:8px;color:#c80000',
    ],
    [
      { tone: 'strong' },
      own,
      'margin-left:8px;color:#c80000',
      'margin-left:8px;color:#c80000',
    ],
    [
      { size: 'large' },
      null,
      'margin-left:3px;color:#c80000',
      'margin-left:3px;color:#008000',
    ],
  ];
  const { compiled, injected } = built.create({ own });
  const rules = { ...built.injected, ...injected };
  const part = (attribute) => `<div ${attribute} data-read></div>`;
  const documents = cases.flatMap(([selection, later, root, label]) => {
    const slots = built.recipes.card(selection);
    const ours =
      part(
        `class="${built.props(slots.root, later && compiled.own).className}"`,
      ) + part(`class="${built.props(slots.label).className}"`);
    return [
      ...[true, false].map(
        (useLayers) =>
          `<!doctype html><style>${sheet(rules, useLayers)}</style>${ours}`,
      ),
      `<!doctype html>${part(`style="${root}"`)}${part(`style="${label}"`)}`,
    ];
  });
  const report = computed(documents);
  cases.forEach((_, i) => {
    const [layered, lowered, plain] = report.slice(i * 3, i * 3 + 3);
    expect([i, layered]).toEqual([i, plain]);
    expect([i, lowered]).toEqual([i, plain]);
  });
}, 60000);

test('a page keeps its values when the system is extended after it', () => {
  const style = {
    color: {
      default: token('colors.green'),
      checked: token('colors.red'),
    },
    marginTop: token('spacing.md'),
  };
  const more = {
    ...definition,
    tokens: {
      colors: { added: open('#123456'), ...definition.tokens.colors },
      spacing: { ...definition.tokens.spacing, added: open('99px') },
    },
    conditions: { added: '[data-added]', ...definition.conditions },
    themes: { later: { tokens: { colors: { green: open('#00ff00') } } } },
  };
  const before = system.create({ style });
  const extended = compiler.buildDesignSystem(more);
  const after = extended.create({
    style,
    other: { color: token('colors.added'), marginTop: token('spacing.added') },
  });
  const body = `<div class="${system.props(before.compiled.style).className}" data-read></div>`;
  const page = (injected) =>
    `<!doctype html><style>${sheet(injected, true)}</style>${body}`;
  const [old, now] = computed([
    page({ ...system.injected, ...before.injected }),
    page({ ...extended.injected, ...after.injected }),
  ]);
  expect(old).toEqual([['rgb(0, 128, 0)', '8px', '0px', '0px', '0px']]);
  expect(now).toEqual(old);
}, 60000);

const RED = 'rgb(200, 0, 0)';
const GREEN = 'rgb(0, 128, 0)';

test('disabled wins over hover, focus and active in a browser, with both of its arms', () => {
  const built = compiler.buildDesignSystem({
    systemId: 'ce073-disabled',
    tokens: {
      colors: { red: open(RED), green: open(GREEN), ink: open('#111') },
    },
    conditions: {
      hover: ':hover',
      focus: ':focus-visible',
      active: ':active',
      disabled: ':disabled, [aria-disabled="true"]',
    },
  });
  const T = (name) => token(`colors.${name}`);
  const { compiled, injected } = built.create({
    plain: {
      color: {
        default: T('ink'),
        disabled: T('green'),
        hover: T('red'),
        focus: T('red'),
        active: T('red'),
      },
    },
    both: {
      color: {
        default: T('ink'),
        active: T('ink'),
        disabled: { default: T('green'), active: T('red') },
      },
    },
  });
  const pages = [];
  for (const useLayers of [true, false]) {
    const button = (id, name, attribute) =>
      `<button id="${id}" ${attribute} class="${built.props(compiled[name]).className}">x</button>`;
    const read = (id) => ({
      read: `getComputedStyle(document.querySelector('#${id}')).color`,
    });
    pages.push({
      html:
        `<!doctype html><style>button{padding:9px}${sheet({ ...built.injected, ...injected }, useLayers)}</style>` +
        '<button id="start" tabindex="1">start</button>' +
        button('native', 'plain', 'disabled') +
        button('aria', 'plain', 'aria-disabled="true"') +
        button('live', 'plain', '') +
        button('both', 'both', 'aria-disabled="true"'),
      steps: [
        ...['native', 'aria', 'live', 'both'].map(read),
        ...['native', 'aria', 'live'].flatMap((id) => [
          { hover: `#${id}` },
          read(id),
        ]),
        { tab: '#aria' },
        read('aria'),
        ...['native', 'aria', 'live', 'both'].flatMap((id) => [
          { hover: `#${id}` },
          { press: `#${id}` },
          read(id),
          { release: `#${id}` },
        ]),
      ],
    });
  }
  const INK = 'rgb(17, 17, 17)';
  const expected = [
    ...[GREEN, GREEN, INK, GREEN],
    ...[GREEN, GREEN, RED],
    GREEN,
    ...[GREEN, GREEN, RED, RED],
  ];
  expect(browse(pages)).toEqual([expected, expected]);
}, 60000);

test('a rule of a third party wins as documented, and an important one always does', () => {
  const { compiled, injected } = system.create({
    s: { color: token('colors.green'), marginTop: token('spacing.md') },
  });
  const own = system.props(compiled.s).className;
  const foreign = [
    ['.third{color:rgb(200, 0, 0)}', RED, GREEN],
    // A lowered layer weighs as an id for each layer below it.
    ['#third{color:rgb(200, 0, 0)}', RED, GREEN],
    [`${'#third'.repeat(9)}{color:rgb(200, 0, 0)}`, RED, RED],
    ['.third{color:rgb(200, 0, 0) !important}', RED, RED],
    ['@layer vendor{.third{color:rgb(200, 0, 0)}}', null, GREEN],
    ['@layer vendor{.third{color:rgb(200, 0, 0) !important}}', RED, RED],
  ];
  const documents = foreign.flatMap(([css]) =>
    [true, false].map(
      (useLayers) =>
        `<!doctype html><style>${css}${sheet({ ...system.injected, ...injected }, useLayers)}</style>` +
        `<p id="third" class="third ${own}" data-read></p>`,
    ),
  );
  const colors = computed(documents).map(([[color]]) => color);
  foreign.forEach(([css, layered, lowered], i) => {
    // An earlier foreign layer loses to our layers.
    expect([css, ...colors.slice(i * 2, i * 2 + 2)]).toEqual([
      css,
      layered ?? GREEN,
      lowered,
    ]);
  });
}, 60000);

// ---------------------------------------------------------------- removals ---

const refusalsOf = (work) => {
  try {
    work();
  } catch (error) {
    if (error.diagnostics == null) throw error;
    return error.diagnostics;
  }
  return [];
};

const composites = {
  systemId: 'ce073-null',
  tokens: {
    colors: { a: open('#111') },
    spacing: { s: open('4px') },
    borderWidths: { w: open('1px') },
  },
  conditions: { hover: ':hover', wide: '@media (min-width: 1px)' },
  propertyDomains: { borderStyle: { values: ['solid'] } },
  resources: {
    area: { kind: 'shadow', value: [{ x: 0, y: 0, color: token('colors.a') }] },
  },
};
const line = [
  {
    borderWidth: token('borderWidths.w'),
    borderStyle: 'solid',
    borderColor: token('colors.a'),
  },
];

// #529: `text-shadow` has no spread and no `inset`, and loses the whole
// declaration to one. A token of `shadows` can hold both.
test('textShadow takes the tokens of shadows that a browser takes, wherever a value is', () => {
  const lists = [
    '0 0 red',
    'red 0 0 1px',
    '0 1px 2px rgb(0 0 0 / 0.5)',
    'none',
    '0 0 calc(1px + 1px) red',
    '1px 1px red, 0 0 1em blue, red 1px 0 0',
    '0 0 1px 1px red',
    '0 0 1px 0 red',
    'red 0 0 1px -1px',
    '0 0 1px calc(1px + 1px) red',
    'inset 0 0 1px red',
    '0 0 1px red INSET',
    'inset 0 0 1px 1px red',
    '0 0 1px red, 0 0 1px 1px red',
    '0 0 1px red, inset 0 0 red',
  ];
  const [[supported]] = browse([
    {
      html: '<!doctype html><p></p>',
      steps: [
        {
          read: `${JSON.stringify(lists)}.map((value) => ['box-shadow', 'text-shadow'].map((name) => CSS.supports(name, value)))`,
        },
      ],
    },
  ]);
  const refusalsOf = (extra, style) => {
    try {
      compiler
        .buildDesignSystem({
          systemId: 'shadows',
          conditions: { dark: '@media (prefers-color-scheme: dark)' },
          ...extra,
        })
        .create({ n: style });
      return [];
    } catch (error) {
      return error.diagnostics.map(({ code, rule, context }) => [
        code,
        rule,
        context.property,
        context.tokenId,
        context.reason,
        context.cause,
      ]);
    }
  };
  const open = (value) => ({ shadows: { a: { value, visibility: 'public' } } });
  const plain = '0 0 9px red';
  lists.forEach((value, i) => {
    const places = [
      { tokens: open(value) },
      { tokens: open([plain, value]) },
      { tokens: open({ default: plain, dark: value }) },
      {
        tokens: open(plain),
        themes: { t: { tokens: { shadows: { a: { value } } } } },
      },
    ];
    for (const place of places) {
      const [box, text] = ['boxShadow', 'textShadow'].map((property) =>
        refusalsOf(place, { [property]: token('shadows.a') }),
      );
      expect([value, box]).toEqual([value, []]);
      expect(supported[i]).toEqual([true, text.length === 0]);
      if (text.length > 0)
        expect(text).toEqual([
          [
            'PMS_FORBIDDEN_VALUE',
            'category-strict',
            'textShadow',
            'shadows.a',
            'token-value-out-of-domain',
            /inset/i.test(value) ? 'inset' : 'spread',
          ],
        ]);
    }
  });
  // The definition is a user too: a recipe, a frame and a global rule.
  const style = { textShadow: token('shadows.a') };
  const uses = {
    recipe: { recipes: { r: { base: style } } },
    frame: {
      resources: {
        k: { kind: 'keyframes', visibility: 'public', value: { to: style } },
      },
    },
    global: {
      resources: {
        g: { kind: 'global', value: { elements: ['body'], style } },
      },
    },
  };
  for (const [name, use] of Object.entries(uses)) {
    const cause = (value) =>
      refusalsOf({ tokens: open(value), ...use }, {}).length > 0;
    expect([name, cause(plain), cause(`${plain} inset`)]).toEqual([
      name,
      false,
      true,
    ]);
  }
}, 60000);

test('null removes one property under one condition, for every value a page can write', () => {
  const built = compiler.buildDesignSystem(composites);
  const cases = {
    color: token('colors.a'),
    margin: token('spacing.s'),
    marginLeft: token('spacing.s'),
    border: line,
    borderTop: line,
    borderInlineWidth: [token('borderWidths.w')],
    boxShadow: ['$resource', 'area'],
    display: 'flex',
    opacity: 0.5,
  };
  for (const [property, value] of Object.entries(cases)) {
    const { compiled } = built.create({
      set: { [property]: { default: value, hover: value } },
      base: { [property]: null },
      hover: { _hover: { [property]: null } },
      both: { [property]: { default: null, hover: null } },
    });
    const count = (...names) =>
      (built.props(...names.map((name) => compiled[name])).className ?? '')
        .split(' ')
        .filter(Boolean).length;
    expect([property, count('set')]).toEqual([property, 2]);
    expect([property, count('set', 'base')]).toEqual([property, 1]);
    expect([property, count('set', 'hover')]).toEqual([property, 1]);
    expect([property, count('set', 'both')]).toEqual([property, 0]);
    // What comes after the removal is there again.
    expect([property, count('set', 'both', 'set')]).toEqual([property, 2]);
  }
});

test('null in a mode that expands shorthands removes the longhands too', () => {
  for (const styleResolution of MODES) {
    const built = compiler.buildDesignSystem(composites, { styleResolution });
    const { compiled } = built.create({
      long: { marginTop: token('spacing.s') },
      none: { margin: null },
    });
    expect(built.props(compiled.long, compiled.none)).toEqual(
      styleResolution === 'property-specificity'
        ? built.props(compiled.long)
        : {},
    );
  }
});

test('null in a recipe takes away what the base declares', () => {
  const built = compiler.buildDesignSystem({
    ...composites,
    resources: {
      set: { kind: 'declarations', value: { color: token('colors.a') } },
      unset: { kind: 'declarations', value: { color: null } },
    },
    recipes: {
      box: {
        base: { color: token('colors.a'), display: 'flex' },
        variants: { tone: { plain: { color: null }, full: {} } },
        defaultVariants: { tone: 'full' },
      },
      parts: {
        slots: ['root'],
        base: { root: { $use: ['$resource', 'set'] } },
        variants: {
          tone: { plain: { root: { $use: ['$resource', 'unset'] } } },
        },
      },
    },
  });
  const size = (reference) =>
    (built.props(reference).className ?? '').split(' ').filter(Boolean).length;
  expect(size(built.recipes.box())).toBe(2);
  expect(size(built.recipes.box({ tone: 'plain' }))).toBe(1);
  expect(size(built.recipes.parts().root)).toBe(1);
  expect(size(built.recipes.parts({ tone: 'plain' }).root)).toBe(0);
});

test('null stays refused where there is no declaration to remove', () => {
  const built = compiler.buildDesignSystem(composites);
  const codes = (style) =>
    refusalsOf(() => built.create({ s: style })).map(({ code, context }) => [
      code,
      context.reason ?? null,
    ]);
  expect(codes({ borderInlineWidth: [null] })).toEqual([
    ['PMS_FORBIDDEN_VALUE', 'null-value'],
    ['PMS_FORBIDDEN_VALUE', 'null-value'],
  ]);
  expect(codes({ color: undefined })).toEqual([
    ['PMS_FORBIDDEN_VALUE', 'null-value'],
  ]);
  // No value, composite or resource of this system declares it.
  expect(codes({ gridArea: null })).toEqual([
    ['PMS_UNSUPPORTED_PROPERTY', null],
  ]);
  expect(codes({ all: null })).toEqual([['PMS_UNSUPPORTED_PROPERTY', null]]);
  for (const value of [null, { default: '#111', dark: null }])
    expect(
      refusalsOf(() =>
        compiler.buildDesignSystem({
          ...composites,
          tokens: { ...composites.tokens, sizes: { a: open(value) } },
        }),
      ).length,
    ).toBeGreaterThan(0);
});

// ------------------------------------------------- `all` and `!important` ---

test('all and an important value have one reason in a style and in a definition', () => {
  const styles = (style) =>
    refusalsOf(() => system.create({ s: style })).map(
      ({ context, message }) => [context.reason ?? null, message],
    );
  const definitions = (extra) =>
    refusalsOf(() =>
      compiler.buildDesignSystem({ ...composites, ...extra }),
    ).map(({ context, message }) => [context.reason ?? null, message]);

  const LAYERS = expect.stringContaining('No declaration can be important');
  expect(styles({ color: '#111 !important' })).toEqual([['important', LAYERS]]);
  expect(styles({ display: 'flex!important' })).toEqual([
    ['important', LAYERS],
  ]);
  expect(styles({ display: 'flex ! IMPORTANT' })).toEqual([
    ['important', LAYERS],
  ]);
  expect(
    definitions({ propertyDomains: { width: { values: ['1px !important'] } } }),
  ).toEqual([['important', LAYERS]]);
  // A token, an arm, a theme, a fallback, a condition, a recipe, a resource.
  const bad = '#111 !important';
  const recipe = { recipes: { r: { base: { display: 'flex !important' } } } };
  const token_ = (value) => ({
    tokens: { ...composites.tokens, colors: { a: open(value) } },
  });
  for (const extra of [
    token_(bad),
    token_({ default: '#111', wide: bad }),
    token_(['#111', bad]),
    { themes: { t: { tokens: { colors: { a: { value: bad } } } } } },
    { conditions: { wide: '@media (min-width: 1px !important)' } },
    recipe,
    {
      resources: {
        set: { kind: 'declarations', value: { display: 'flex !important' } },
      },
    },
  ]) {
    const reasons = definitions(extra).map(([reason]) => reason);
    expect([JSON.stringify(extra), reasons.includes('important')]).toEqual([
      JSON.stringify(extra),
      true,
    ]);
  }

  const RESET = expect.stringContaining('`all` is not admitted');
  expect(styles({ all: 'unset' })).toEqual([[null, RESET]]);
  expect(
    definitions({ propertyDomains: { all: { values: ['unset'] } } }),
  ).toEqual([[null, RESET]]);
});

// #520: a property that stays refused names the supported way at each entry.
test.each([
  ['clip', 'rect(0,0,0,0)', ['`visuallyHidden`', "`clipPath: 'inset(50%)'`"]],
  ...['outline', 'outlineStyle'].map((key) => [
    key,
    'none',
    [
      'Nothing removes the focus ring',
      "`outline: [{ outlineStyle: 'solid' }]`",
    ],
  ]),
  ...['WebkitTapHighlightColor', '-webkit-tap-highlight-color'].map((key) => [
    key,
    'transparent',
    ['`:active`', 'on `html` in a stylesheet of the application'],
  ]),
])('the refusals of %s: %s name what to write', (key, value, ways) => {
  const style = { [key]: value };
  const approved = { outlineStyle: { values: ['solid'] } };
  const build = (extra) => () =>
    compiler.buildDesignSystem({ systemId: 'ways', ...extra });
  for (const propertyDomains of [undefined, approved])
    for (const refused of [
      () => build({ propertyDomains })().create({ s: style }),
      build({ propertyDomains, recipes: { r: { base: style } } }),
      build({
        propertyDomains,
        resources: { set: { kind: 'declarations', value: style } },
      }),
      build({
        propertyDomains,
        resources: {
          rule: { kind: 'global', value: { elements: ['a'], style } },
        },
      }),
      build({ propertyDomains: { [key]: { values: [value] } } }),
    ]) {
      const [{ message }] = refusalsOf(refused);
      for (const way of ways) expect(message).toContain(way);
      expect(message).not.toMatch(/ {2}|undefined/);
    }
  // A style that has neither keeps its message.
  const [other] = refusalsOf(() => build({})().create({ s: { zoom: 1 } }));
  expect(other.message).toBe('Property not covered by the profile: zoom.');
});

test('what the refusals name compiles', () => {
  const ways = compiler.buildDesignSystem({
    systemId: 'ways',
    patterns: ['visuallyHidden'],
    conditions: { pressed: ':active', keyboard: ':focus-visible' },
    propertyDomains: { outlineStyle: { values: ['solid'] } },
  });
  const { injected } = ways.create({
    clipped: { clipPath: 'inset(50%)' },
    ring: { outline: { keyboard: [{ outlineStyle: 'solid' }] } },
    pressed: { opacity: { pressed: 0.5 } },
  });
  const css = compiler.renderCss(injected);
  for (const text of ['clip-path:inset(50%)', 'outline-style:solid', ':active'])
    expect(css).toContain(text);
});

// --------------------------------------------- the order of two conditions ---

const conditionsOf = (list) =>
  Object.fromEntries(list.map((css, i) => [`c${i}`, css]));
const PALETTE = Object.fromEntries(
  Array.from({ length: 24 }, (_, i) => [`v${i}`, open(`#0000${10 + i}`)]),
);

/** The conditions of `list`, in the order of the stylesheet. */
function placed(list, valueAt, styleResolution) {
  const built = compiler.buildDesignSystem(
    {
      systemId: 'ce073-order',
      tokens: { colors: PALETTE },
      conditions: conditionsOf(list),
    },
    { styleResolution },
  );
  const { injected } = built.create(
    Object.fromEntries(
      list.map((_, i) => [
        `s${i}`,
        { color: { [`c${i}`]: token(`colors.v${valueAt(i)}`) } },
      ]),
    ),
  );
  const order = [];
  for (const row of compiler.renderCss(injected).split('\n')) {
    const at = list.findIndex((css) =>
      css.startsWith('@')
        ? row.startsWith(`${css}{`)
        : row.replace(/^\.[\w-]+/, '').startsWith(`${css}{`),
    );
    if (at >= 0) order.push(list[at]);
  }
  return order;
}

// Each list is written in the documented order.
const ORDERED = {
  supports: [
    '@supports (display: flex)',
    '@supports (display: grid)',
    '@supports selector(:has(a))',
  ],
  media: [
    '@media screen',
    '@media (min-aspect-ratio: 4/3)',
    '@media (min-aspect-ratio: 16/9)',
    '@media (min-height: 90px)',
    '@media (min-height: 300px)',
    '@media (min-height: 30rem)',
    '@media (max-height: 900px)',
    '@media (max-height: 700px)',
    '@media (min-resolution: 1.5dppx)',
    '@media (min-resolution: 192dpi)',
    '@media (orientation: landscape)',
    '@media (any-hover: hover)',
    '@media (hover: hover)',
    '@media (pointer: fine)',
    '@media (color-gamut: srgb)',
    '@media (color-gamut: p3)',
    '@media (prefers-color-scheme: dark)',
    '@media (prefers-reduced-motion: reduce)',
    '@media (prefers-contrast)',
    '@media (prefers-contrast: more)',
    '@media (forced-colors: active)',
    '@media print',
  ],
  container: [
    '@container (min-height: 300px)',
    '@container (min-width: 300px)',
    '@container card (min-width: 400px)',
    '@container (min-inline-size: 450px)',
    '@container (max-width: 900px)',
    '@container style(--a: b)',
    '@container scroll-state(stuck: top)',
  ],
  attributes: ['[aria-busy="true"]', '[aria-disabled="true"]', '[data-open]'],
  'pseudo-classes': [':checked', ':indeterminate'],
};

test.each(Object.entries(ORDERED))(
  'the order of two %s conditions is fixed, whatever they declare',
  (_name, list) => {
    const size = list.length;
    for (const styleResolution of MODES)
      for (const valueAt of [
        (i) => i,
        (i) => size - 1 - i,
        (i) => (i * 5 + 3) % (size % 5 === 0 ? size + 1 : size),
      ]) {
        expect(placed(list, valueAt, styleResolution)).toEqual(list);
        // The order in which the definition declares them does not matter.
        expect(placed([...list].reverse(), valueAt, styleResolution)).toEqual(
          list,
        );
      }
  },
);

test('two queries of one width take the order of their other feature', () => {
  const list = [
    '@media (min-width: 500px)',
    '@media (min-width: 500px) and (prefers-contrast: more)',
    '@media (min-width: 500px) and (forced-colors: active)',
    '@media (forced-colors: active)',
  ];
  for (const valueAt of [(i) => i, (i) => 3 - i])
    expect(placed(list, valueAt)).toEqual(list);
});

// ---------------------------------------------- the order of guarded states ---

// From light to heavy, as docs/reference/property-values.md states it.
const STATES = [
  ':hover',
  ':focus-within',
  ':focus',
  ':focus-visible',
  ':active',
  ':disabled',
];
// Every place where the element itself can have the state. The weights see 40.
const GUARDS = {
  'a negation after it': (state) => `${state}:not([aria-busy="true"])`,
  'a negation before it': (state) => `:not([aria-busy="true"])${state}`,
  'a negated state': (state) => `${state}:not(:active:disabled)`,
  'an attribute': (state) => `${state}[data-kind="a"]`,
  'a state in a text': (state) => `${state}:not([data-kind=":active"])`,
  'a list of one': (state) => `:is(${state})`,
  'a list': (state) => `:is(${state}, :checked[data-kind], [data-a])`,
  ':where()': (state) => `:where( ${state} )`,
  'a complex selector': (state) => `:is([data-a]:disabled > ${state})`,
  'a double negation': (state) => `:not(:not(${state}))`,
  'a negated list': (state) => `:not(:is(:not(${state}), [data-a]))`,
  'the state beside it': (state) => `${state}:has([data-a]:disabled)`,
  'two arms': (state) => `${state}:not([data-a]), ${state}:not([data-b])`,
  'a recent selector': (state) =>
    `${state}:not([data-a]), ${state}:not([data-b], [data-c])`,
};

/** The names of `conditions` in the order of the sheet, and their weights. */
function placedByName(conditions, { values, styleResolution, markers }) {
  const names = Object.keys(conditions);
  const built = compiler.buildDesignSystem(
    {
      systemId: 'ce073-states',
      tokens: {
        colors: Object.fromEntries(
          names.map((_, i) => [`v${i}`, open(`#0${10000 + i}`)]),
        ),
      },
      conditions,
      ...(markers == null ? {} : { markers }),
    },
    { styleResolution },
  );
  const { injected } = built.create(
    Object.fromEntries(
      names.map((name, i) => [
        name,
        { color: { [name]: token(`colors.v${values(i, names.length)}`) } },
      ]),
    ),
  );
  const rules = Object.entries(injected).map(([key, rule]) => [
    key,
    rule,
    rule.priority,
  ]);
  const orderIn = (css) => {
    const at = names.map((_, i) =>
      css.indexOf(
        `var(${built.varsByToken[`colors.v${values(i, names.length)}`].slice(4, -1)})`,
      ),
    );
    expect(at).not.toContain(-1);
    return names
      .map((name, i) => [at[i], name])
      .sort(([one], [two]) => one - two)
      .map(([, name]) => name);
  };
  const orders = [
    compiler.renderCss(injected),
    compiler.processStylexRules(rules, { useLayers: true }),
    compiler.processStylexRules(rules, { useLayers: false }),
  ].map(orderIn);
  expect(orders[1]).toEqual(orders[0]);
  expect(orders[2]).toEqual(orders[0]);
  return {
    order: orders[0],
    weights: new Set(rules.map(([, , priority]) => priority)),
  };
}
const VALUE_ORDERS = [
  (i) => i,
  (i, size) => size - 1 - i,
  // A permutation: no size used here is a multiple of 11.
  (i, size) => (i * 11 + 3) % size,
];
/** `names` is written from the condition that loses to the one that wins. */
function expectOrder(conditions, names, { levels = 1, ...options } = {}) {
  for (const styleResolution of MODES)
    for (const values of VALUE_ORDERS)
      for (const written of [names, [...names].reverse()]) {
        const { order, weights } = placedByName(
          Object.fromEntries(written.map((name) => [name, conditions[name]])),
          { values, styleResolution, ...options },
        );
        expect([weights.size, order]).toEqual([levels, names]);
      }
}
const guarded = (guard) =>
  Object.fromEntries(STATES.map((state, i) => [`s${i}`, guard(state)]));

test.each(
  Object.entries({
    ...GUARDS,
    'an attribute before it': (state) => `[data-kind="a"]${state}`,
    'a pseudo-element after it': (state) => `${state}:not([data-a])::before`,
    'an element inside': (state) => `:has(${state})`,
    'an element inside, complex': (state) =>
      `:has(> [data-a]${state} [data-b])`,
    'a numbered element': (state) => `:nth-child(2n + 1 of ${state})`,
  }),
)('%s does not change the order of the states', (_name, guard) => {
  expectOrder(guarded(guard), Object.keys(guarded(guard)));
});

test('a state under one guard keeps its place against each state under another', () => {
  // An attribute that must hold is heavier than each state.
  const guards = Object.values(GUARDS).filter(
    (guard) => !guard(':x').startsWith(':x['),
  );
  const conditions = {};
  STATES.forEach((state, i) =>
    guards.forEach((guard, k) => (conditions[`s${i}g${k}`] = guard(state))),
  );
  for (const values of VALUE_ORDERS) {
    const { order, weights } = placedByName(conditions, { values });
    expect(weights.size).toBe(1);
    // All the forms of a lighter state come before those of a heavier one.
    const states = order.map((name) => Number(name[1]));
    expect(states).toEqual([...states].sort((a, b) => a - b));
  }
});

test('nested conditions, markers and the states around an element keep the order', () => {
  const nested = Object.fromEntries(
    STATES.map((state, i) => [`s${i}`, { all: ['checked', `t${i}`] }]),
  );
  const parts = Object.fromEntries(
    STATES.map((state, i) => [`t${i}`, `${state}:not([data-a])`]),
  );
  const names = Object.keys(nested);
  for (const styleResolution of MODES)
    for (const flip of [false, true]) {
      const built = compiler.buildDesignSystem(
        {
          systemId: 'ce073-nested',
          tokens: { colors: PALETTE },
          conditions: { checked: ':checked', ...parts },
        },
        { styleResolution },
      );
      const { injected } = built.create({
        n: {
          color: {
            checked: Object.fromEntries(
              names.map((_, i) => [
                `t${i}`,
                token(`colors.v${flip ? 9 - i : i}`),
              ]),
            ),
          },
        },
      });
      const css = compiler.renderCss(injected);
      const at = STATES.map((state) => css.indexOf(`${state}:not(`));
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
    }

  for (const relation of ['ancestor', 'sibling-before', 'child'])
    expectOrder(
      Object.fromEntries(
        STATES.map((state, i) => [
          `s${i}`,
          { marker: 'card', relation, selector: `:is(${state})` },
        ]),
      ),
      names,
      { markers: ['card'] },
    );

  // The state of the element decides first, then the one of another element, and
  // of two states of the element the heavier one.
  expectOrder(
    {
      negated: ':not(:active)',
      hover: ':hover:not(:disabled)',
      around: ':hover:has(:active)',
      two: ':hover:focus:not([data-a])',
      visible: ':focus-visible:not(:active)',
      list: ':is(:hover, :active)',
    },
    ['negated', 'hover', 'around', 'two', 'visible', 'list'],
  );
});

// #530: which attributes must hold, inside a functional pseudo-class.
const HELD = '[data-held]';
const INSIDE = {
  has: (state) => `:has(${state})`,
  'has a child': (state) => `:has(> ${state}:not([data-b]))`,
  is: (state) => `:is(${state})`,
  where: (state) => `:where(${state})`,
  nested: (state) => `:is(:where(${state}))`,
  negated: (state) => `:not(:not(${state}))`,
  'has a list': (state) => `:has(:is(${state}))`,
};
test.each(Object.entries(INSIDE))(
  'an attribute that must hold in %s wins over each state there',
  (_name, inside) => {
    const states = {
      none: `:not(${HELD})`,
      hover: ':hover',
      // One arm has it: it need not hold, and the state decides.
      either: `:is(:active, ${HELD})`,
      disabled: ':disabled',
      // Two attributes weigh as one, then the text decides.
      two: `:is(${HELD}[data-b], ${HELD}[data-c])`,
      attribute: HELD,
      attributeState: `:focus${HELD}`,
    };
    expectOrder(
      Object.fromEntries(
        Object.entries(states).map(([name, state]) => [name, inside(state)]),
      ),
      Object.keys(states),
      // On the element itself, an attribute has a level of its own (#578).
      { levels: inside('').startsWith(':has(') ? 1 : 2 },
    );
  },
);

test('an attribute inside a functional pseudo-class wins in a browser', () => {
  const states = [':checked', ':required', ':disabled'];
  const forms = Object.entries(INSIDE);
  const documents = [];
  for (const useLayers of [true, false])
    for (const [, inside] of forms) {
      const conditions = {
        held: inside(HELD),
        ...Object.fromEntries(
          states.map((state, i) => [`s${i}`, inside(state)]),
        ),
      };
      const built = compiler.buildDesignSystem({ ...definition, conditions });
      const { compiled, injected } = built.create({
        n: {
          color: Object.fromEntries(
            Object.keys(conditions).map((name) => [
              name,
              token(`colors.${name === 'held' ? 'green' : 'red'}`),
            ]),
          ),
        },
      });
      const cls = built.props(compiled.n).className;
      const input = (extra) =>
        `<input type="checkbox" checked required disabled data-held ${extra}>`;
      documents.push(
        `<!doctype html><style>${compiler.renderCss(built.injected)}${sheet(injected, useLayers)}</style>` +
          (inside('').startsWith(':has(')
            ? `<div class="${cls}" data-read>${input('')}</div>`
            : input(`class="${cls}" data-read`)),
      );
    }
  expect(computed(documents).map(([[color]]) => color)).toEqual(
    documents.map(() => 'rgb(0, 128, 0)'),
  );
});

// #578: one meaning has one weight, wherever its attribute is written.
const WRITINGS = {
  attribute: [HELD, `:is(${HELD})`, `:where(${HELD})`, `:not(:not(${HELD}))`],
  'an attribute and a state': [
    `${HELD}:checked`,
    `:checked${HELD}`,
    `:is(${HELD}):checked`,
    `:checked:is(${HELD})`,
  ],
  'an attribute and two states': [
    `${HELD}:checked:required`,
    `:checked${HELD}:required`,
    `:checked:required${HELD}`,
  ],
  'an attribute and a guard': [
    `${HELD}:not([data-b])`,
    `:not([data-b])${HELD}`,
  ],
  'a text with colons': ['[data-text=":a:b"]', '[data-text]'],
};
const weigh = (selector) => {
  const { injected } = compiler
    .buildDesignSystem({ ...definition, conditions: { it: selector } })
    .create({ n: { color: { it: token('colors.red') } } });
  return Object.values(injected).map(({ priority }) => priority);
};
test('an attribute has one weight in each place of a selector', () => {
  const [plain] = weigh(HELD);
  for (const [name, selectors] of Object.entries(WRITINGS))
    for (const selector of selectors) {
      expect([name, selector, weigh(selector)]).toEqual([
        name,
        selector,
        [plain],
      ]);
      const nested = weigh(`${selector}::before`);
      expect(nested).toEqual([plain + 5000]);
    }
  // Above each state, and below a pseudo-element with or without a state.
  expect(plain).toBeGreaterThan(weigh(':checked:required:disabled')[0]);
  const [element] = weigh('::before');
  expect(plain).toBeLessThan(element);
  for (const state of [':hover', ':hover:not(:disabled)', ':has(p)', HELD])
    expect(weigh(`${state}::before`)[0]).toBeGreaterThan(element);
  // It need not hold in these: the weight is the one of a function.
  for (const selector of [
    `:is(:hover, ${HELD})`,
    `:not(${HELD})`,
    `:hover:not(${HELD})`,
    `:is(${HELD} *)`,
  ])
    expect(weigh(selector)).toEqual(weigh(':not(:disabled)'));
});

test('an attribute wins in a browser wherever it is written, and a state after it', () => {
  const documents = [];
  const expected = [];
  const page = (conditions, order, attributes) => {
    for (const useLayers of [true, false]) {
      const built = compiler.buildDesignSystem({ ...definition, conditions });
      const { compiled, injected } = built.create({
        n: {
          color: Object.fromEntries(
            order.map((name) => [
              name,
              token(`colors.${name === 'wins' ? 'green' : 'red'}`),
            ]),
          ),
        },
      });
      documents.push(
        `<!doctype html><style>${compiler.renderCss(built.injected)}${sheet(injected, useLayers)}</style>` +
          `<input type="checkbox" checked required disabled data-text=":a:b" ${attributes} class="${built.props(compiled.n).className}" data-read>`,
      );
      expected.push('rgb(0, 128, 0)');
    }
  };
  // One attribute against a state that CSS counts as much, or more.
  for (const selectors of Object.values(WRITINGS))
    for (const wins of selectors)
      page({ wins, a: ':disabled' }, ['wins', 'a'], 'data-held');
  // The state beside the attribute decides against the attribute alone.
  for (const wins of WRITINGS['an attribute and a state'])
    page({ wins, a: HELD }, ['wins', 'a'], 'data-held');
  expect(computed(documents).map(([[color]]) => color)).toEqual(expected);
});

// #575: `names` of the states of one element, from the one that loses.
test('the states of a related element take the order of the own states', () => {
  const on = '[aria-selected="true"]';
  const states = {
    negated: `:not(${on})`,
    hover: ':hover',
    active: ':active',
    disabled: ':disabled',
    attribute: on,
    guarded: `${on}:not(:disabled)`,
    two: `${on}[data-b]`,
    attributeHover: `${on}:hover`,
    attributeActive: `${on}:active:not([data-b])`,
  };
  const names = Object.keys(states);
  const relations = [
    'ancestor',
    'parent',
    'descendant',
    'child',
    'sibling-before',
    'previous-sibling',
    'sibling-after',
    'next-sibling',
  ];
  for (const relation of [null, ...relations])
    for (const styleResolution of MODES)
      for (const values of VALUE_ORDERS) {
        const conditions = Object.fromEntries(
          [...names]
            .reverse()
            .map((name) => [
              name,
              relation === null
                ? states[name]
                : { marker: 'card', relation, selector: states[name] },
            ]),
        );
        const { order } = placedByName(conditions, {
          values,
          styleResolution,
          markers: ['card'],
        });
        expect([relation, order]).toEqual([relation, names]);
      }
});

test('a guarded button shows hover, focus and active in the documented order', () => {
  const COLORS = ['rgb(200, 0, 0)', 'rgb(0, 128, 0)', 'rgb(0, 0, 200)'];
  const pages = [];
  const expected = [];
  // Each state takes each color once: the value decides nothing.
  for (const turn of [0, 1, 2])
    for (const useLayers of [true, false]) {
      const built = compiler.buildDesignSystem({
        systemId: 'ce073-guarded',
        tokens: {
          colors: Object.fromEntries(
            COLORS.map((color, i) => [`c${i}`, open(color)]),
          ),
        },
        conditions: {
          hover: ':hover:not(:disabled)',
          focus: ':focus-visible:not(:disabled)',
          active: ':active:not(:disabled)',
        },
      });
      const colorOf = (i) => (i + turn) % 3;
      const { compiled, injected } = built.create({
        s: {
          backgroundColor: Object.fromEntries(
            ['hover', 'focus', 'active'].map((name, i) => [
              name,
              token(`colors.c${colorOf(i)}`),
            ]),
          ),
        },
      });
      const read = {
        read: "getComputedStyle(document.querySelector('#b')).backgroundColor",
      };
      pages.push({
        html:
          `<!doctype html><style>${sheet({ ...built.injected, ...injected }, useLayers)}</style>` +
          `<button id="start" tabindex="1">start</button><button id="b" class="${built.props(compiled.s).className}">x</button>`,
        steps: [
          { hover: '#b' },
          read,
          { press: '#b' },
          read,
          { release: '#b' },
          { tab: '#b' },
          { hover: '#b' },
          read,
        ],
      });
      expected.push([0, 2, 1].map((i) => COLORS[colorOf(i)]));
    }
  expect(browse(pages)).toEqual(expected);
}, 60000);

test('an edit publishes guarded states as a full build does, and reads only its own rules', () => {
  const states = {
    guardedHover: ':hover:not([data-off])',
    guardedFocus: ':focus-visible:not([data-off])',
    guardedActive: ':active:not([data-off])',
  };
  const names = Object.keys(states);
  for (const useCSSLayers of [false, true]) {
    // The variant that keeps the sheet and places the rules of an edit in it.
    const publishVariant = 'session_incremental_publish_css';
    const project = openProject('valid', { useCSSLayers, publishVariant });
    project.setBuildOption('useCSSLayers', useCSSLayers);
    const source = fs.readFileSync(project.sharedDefinitionPath, 'utf8');
    expect(source).toContain('conditions: {');
    fs.writeFileSync(
      project.sharedDefinitionPath,
      source.replace(
        'conditions: {',
        `conditions: { ...${JSON.stringify(states)},`,
      ),
    );
    const definition = project.reloadDefinition();
    const page = (values, written) =>
      fs.writeFileSync(
        project.src('src/guarded-states.tsx'),
        "import { create } from '../generated/design.pandamstyle';\n" +
          `export const s = create({ box: { display: {${written
            .map((name) => ` ${name}: '${values[names.indexOf(name)]}'`)
            .join(',')} } } });\n`,
      );
    const published = () => {
      const css = fs.readFileSync(
        path.join(project.outDir, 'styles.css'),
        'utf8',
      );
      const at = names.map((name) => css.indexOf(states[name]));
      expect(at).not.toContain(-1);
      return names
        .map((name, i) => [at[i], name])
        .sort(([one], [two]) => one - two)
        .map(([, name]) => name);
    };
    const agree = (label, changes) => {
      const { findings, validation } = differential(project, label, changes);
      expect(findings).toEqual([]);
      expect(validation.ok).toBe(true);
      expect(published()).toEqual(names);
    };

    page(['flex', 'grid', 'block'], names);
    agree('start', { definition });
    page(['block', 'flex', 'grid'], [...names].reverse());
    agree('other values, written in reverse');

    page(['grid', 'block', 'flex'], names);
    const { value, counters } = measure(() => project.revise());
    expect(value.ok).toBe(true);
    expect(published()).toEqual(names);
    // The first build has read the rest of the sheet.
    expect(counters.css_rules_reused).toBeGreaterThan(20);
    expect(counters.css_rules_read).toBeLessThanOrEqual(
      counters.css_rules_added,
    );
    agree('nothing more to publish');
  }
}, 120000);

test('a sort reads each rule once, and the next sort reads none again', () => {
  const { injected } = system.create(
    Object.fromEntries(
      Object.keys(COLORS).map((name) => [
        name,
        {
          color: Object.fromEntries(
            CONDITIONS.map((entry) => [entry.name, token(`colors.${name}`)]),
          ),
        },
      ]),
    ),
  );
  const rules = tuplesOf(injected);
  const compare = compiler.createRuleComparator();
  const reads = (run) => measure(run).counters.css_rules_read ?? 0;
  expect(rules.length).toBeGreaterThan(20);
  expect(reads(() => [...rules].sort(compare))).toBe(rules.length);
  expect(
    reads(() => [...rules].reverse().sort(compiler.createRuleComparator())),
  ).toBe(0);
  // Another text under the same identity is another rule.
  const [key, style, priority] = rules[0];
  const text = style.ltr;
  style.ltr = `@media print{${text}}`;
  expect(reads(() => compare([key, style, priority], rules[1]))).toBe(1);
  style.ltr = text;
});

test('the comparator is a total order', () => {
  const chains = [
    ...Object.values(ORDERED).flat(),
    ':hover',
    ':disabled',
    '@media (min-width: 200px)',
    '@media (min-width: 30vw)',
    '@media (200px <= width <= 500px)',
    '@media (min-width: 9rem), print',
    '@media (min-width: 200px) and (prefers-contrast: more)',
    '@media (min-height: 30vh)',
    ...[':hover', ':active', ':focus:hover'].flatMap((state) =>
      Object.values(GUARDS)
        .slice(0, 11)
        .map((guard) => guard(state)),
    ),
  ];
  const random = randomOf(7);
  const rules = [];
  for (let i = 0; i < 90; i++) {
    const own = Array.from(
      { length: Math.floor(random() * 3) },
      () => chains[Math.floor(random() * chains.length)],
    );
    const states = own.filter((css) => !css.startsWith('@')).join('');
    const body = own
      .filter((css) => css.startsWith('@'))
      .reduce(
        (text, css) => `${css}{${text}}`,
        `.x${i}${states}{color:#${100 + Math.floor(random() * 4)}}`,
      );
    // One priority for all: only the comparator's own steps decide.
    rules.push([`x${i}`, { ltr: body, rtl: null }, 3200]);
  }
  const compare = compiler.createRuleComparator();
  const sign = (a, b) => Math.sign(compare(a, b));
  for (const a of rules)
    for (const b of rules) {
      expect(sign(a, b) + sign(b, a)).toBe(0);
      if (sign(a, b) >= 0) continue;
      for (const c of rules)
        if (sign(b, c) < 0 && sign(a, c) >= 0)
          throw new Error([a, b, c].map(([, { ltr }]) => ltr).join('\n'));
    }
});
