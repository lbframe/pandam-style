/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-06.2 (#66): fonts, decorations, lists, counters, generated content and
 * writing modes in Chromium, against the same requests as plain CSS. The plain
 * CSS is written here, never derived from the compiler.
 *
 * Each scene is laid out left-to-right, right-to-left (`dir`), and in both
 * vertical modes, with the native layers and with the lowered ones. It records
 * the box of every element, every line box of every text, and the computed
 * values of the element, of `::before` and of `::marker`. The font is the one
 * of `feature-font.js`: a width says which feature or axis is on.
 *
 * `PMS_TYPOGRAPHY_CASES` widens the seeded combinations (60 by default), and
 * `PMS_TYPOGRAPHY_SEED` chooses others.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadCompiler } = require('./session-helpers');
const { FEATURES, FEATURE_FONT_FACE } = require('./feature-font');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const CASES = Number(process.env.PMS_TYPOGRAPHY_CASES ?? 60);
const ref = (name) => ['$resource', name];

/** The value of `read()` in a page. */
function inBrowser(html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-typography-'));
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
        `CE-06.2 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(JSON.parse(child.stdout)[0][0]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------- the requests, both ways ---

/** The keywords and numbers: the plain CSS is the value itself. */
const LITERALS = {
  fontStretch: ['condensed', 'expanded', '125%'],
  fontStyle: ['oblique'],
  fontVariantNumeric: ['oldstyle-nums', 'tabular-nums slashed-zero', 'ordinal'],
  fontVariantCaps: ['small-caps', 'all-small-caps', 'titling-caps'],
  fontVariantLigatures: ['none', 'no-common-ligatures discretionary-ligatures'],
  fontVariantEastAsian: ['jis78 full-width', 'ruby'],
  fontVariantPosition: ['sub', 'super'],
  fontVariantAlternates: ['historical-forms'],
  fontFeatureSettings: ['normal'],
  fontVariationSettings: ['normal'],
  fontKerning: ['none', 'normal'],
  fontOpticalSizing: ['none'],
  fontSynthesisWeight: ['none'],
  fontSynthesisStyle: ['none'],
  fontSynthesisSmallCaps: ['none'],
  textDecorationLine: ['underline overline', 'line-through'],
  textDecorationStyle: ['wavy', 'double'],
  textDecorationThickness: ['3px', '20%', 'from-font'],
  textDecorationSkipInk: ['none'],
  textUnderlinePosition: ['under', 'under right'],
  textEmphasisStyle: ['open sesame', 'dot'],
  textEmphasisPosition: ['under left', 'over'],
  textTransform: ['uppercase', 'capitalize'],
  textRendering: ['geometricPrecision'],
  textAlignLast: ['center', 'justify', 'end'],
  lineBreak: ['anywhere', 'strict'],
  tabSize: [2, '50px'],
  wordSpacing: ['12px', '-3px'],
  listStyleType: ['none', 'upper-roman', 'hebrew', 'cjk-decimal'],
  listStylePosition: ['inside', 'outside'],
  quotes: ['none', 'auto'],
  counterReset: ['none'],
  writingMode: ['vertical-rl', 'vertical-lr', 'horizontal-tb'],
  textOrientation: ['upright', 'sideways'],
  textCombineUpright: ['all'],
  direction: ['rtl', 'ltr'],
  unicodeBidi: ['isolate-override', 'plaintext', 'bidi-override'],
  rubyPosition: ['under'],
};
const COUNTERS = {
  section: { kind: 'counter', value: {} },
  figure: { kind: 'counter', value: { start: 98, step: 3 } },
};
const HOSTILE =
  '"\\;}*{color:red}<b>\' /* */ url(x) attr(id)\nz \u200e\u2029\u05d0';
const cssText = (text) =>
  `"${[...text].map((c) => `\\${c.codePointAt(0).toString(16)} `).join('')}"`;
/** name -> [property, resource, plain CSS]. */
const STRUCTURES = {
  tags: [
    'fontFeatureSettings',
    {
      kind: 'fontFeatures',
      value: [
        ['ss01', 1],
        ['cv05', 1],
        ['kern', 0],
      ],
    },
    '"ss01","cv05","kern" off',
  ],
  axis: [
    'fontVariationSettings',
    { kind: 'fontVariations', value: [['GRAD', 50]] },
    '"GRAD" 50',
  ],
  marks: [
    'quotes',
    {
      kind: 'quotes',
      value: [
        ['\u00ab ', ' \u00bb'],
        ['\u2018', '\u2019'],
      ],
    },
    '"\u00ab " " \u00bb" "\u2018" "\u2019"',
  ],
  start: [
    'counterReset',
    { kind: 'counter', value: ref('figure') },
    'figure 98',
  ],
  add: [
    'counterIncrement',
    { kind: 'counter', value: ref('figure') },
    'figure 3',
  ],
  set: ['counterSet', { kind: 'counter', value: { start: 7 } }, 'own 7'],
  both: [
    'counterReset',
    {
      kind: 'counterGroup',
      value: [ref('section'), { counter: ref('figure'), value: -5 }],
    },
    'section figure -5',
  ],
};
/** The generated content, under `::before`. */
const CONTENT = {
  number: [[{ counter: ref('section') }, '. '], 'counter(section) ". "'],
  nested: [
    [{ counters: ref('section'), separator: '.', style: 'upper-roman' }, ' '],
    'counters(section,".",upper-roman) " "',
  ],
  starred: [
    [{ counter: ref('figure'), style: ref('stars') }],
    'counter(figure,stars)',
  ],
  spoken: [['\u2197 ', { alt: 'opens' }], '"\u2197 " / "opens"'],
  labelled: [[{ attr: 'data-label' }, ': '], 'attr(data-label) ": "'],
  quoted: [
    [{ quote: 'open' }, 'q', { quote: 'close' }],
    'open-quote "q" close-quote',
  ],
  hostile: [[HOSTILE], cssText(HOSTILE)],
  hebrew: [['\u05d0\u05d1 1'], '"\u05d0\u05d1 1"'],
};
const STARS =
  '@counter-style stars{system:cyclic;symbols:"*" "**" "***";suffix:""}';

const kebab = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
// Tokens, with another value in the theme.
const THEMED = {
  textDecorationThickness: [token('spacing.line'), 'var(--line)'],
  textEmphasisColor: [token('colors.mark'), 'var(--mark)'],
  lineHeight: [token('lineHeights.open'), 'var(--open)'],
  letterSpacing: [token('letterSpacings.wide'), 'var(--wide)'],
};

function plainOf(style, selector) {
  return Object.entries(style)
    .map(([key, value]) => {
      if (key === 'content')
        return `${selector}::before{content:${CONTENT[value.before[1]][1]}}`;
      const [themed, variable] = THEMED[key] ?? [];
      const text =
        themed === value
          ? variable
          : Array.isArray(value)
            ? (STRUCTURES[value[1]]?.[2] ?? 'stars')
            : value;
      return `${selector}{${kebab(key)}:${text}}`;
    })
    .join('');
}
const system = compiler.buildDesignSystem({
  systemId: 'ce062-render',
  tokens: {
    spacing: { line: { value: '2px' } },
    colors: { mark: { value: '#c80000' } },
    lineHeights: { open: { value: '1.9' } },
    letterSpacings: { wide: { value: '0.2em' } },
  },
  themes: {
    night: {
      tokens: {
        spacing: { line: { value: '5px' } },
        colors: { mark: { value: '#00c800' } },
        lineHeights: { open: { value: '2.6' } },
        letterSpacings: { wide: { value: '-1px' } },
      },
    },
  },
  conditions: { before: '::before' },
  resources: {
    ...COUNTERS,
    stars: {
      kind: 'counterStyle',
      value: { system: 'cyclic', symbols: ['*', '**', '***'], suffix: '' },
    },
    ...Object.fromEntries(
      Object.entries(STRUCTURES).map(([name, [, own]]) => [name, own]),
    ),
    ...Object.fromEntries(
      Object.entries(CONTENT).map(([name, [value]]) => [
        name,
        { kind: 'content', value },
      ]),
    ),
  },
  propertyDomains: {
    ...Object.fromEntries(
      Object.entries(LITERALS).map(([key, values]) => [key, { values }]),
    ),
    textDecorationThickness: {
      values: LITERALS.textDecorationThickness,
      tokens: ['spacing'],
    },
    textEmphasisColor: { tokens: ['colors'] },
  },
});

// -------------------------------------------------------------- the scenes ---

const TEXT = {
  latin: 'fi Office 0123 affine, the 1/2 quick brown fox jumps over it',
  cjk: '\u4e00\u4e01\u4e02\u3002\u4e03\u4e04 12 \u4e05\u4e06\uff0c\u4e07\u4e08\u4e09\u4e0a\u4e0b\u4e0c',
  hebrew:
    '\u05d0\u05d1\u05d2 (\u05d3\u05d4) 123 abc \u05d5\u05d6\u05d7 \u05d8\u05d9\u05da',
  // Of an installed font: both sides have the same one.
  arabic:
    '\u0627\u0644\u0633\u0644\u0627\u0645 123 \u0639\u0644\u064a\u0643\u0645',
  long: 'pneumonoultramicroscopicsilicovolcanoconiosisandmoreandmore',
};
const PRE = 'a\tb\n\t\tc  d\n';
const FIXTURES = {
  text: (cls, text) => `<p class="${cls}" data-label="L1">${text}</p>`,
  pre: (cls) => `<pre class="${cls}" data-label="L2">${PRE}</pre>`,
  list: (cls, text) =>
    `<ol><li class="${cls}" data-label="L3">${text}<ol><li class="${cls}">x</li><li>y</li></ol></li><li class="${cls}">z</li></ol>`,
  table: (cls, text) =>
    `<table><tbody><tr><td class="${cls}" data-label="L4">${text}</td><td>cell</td></tr></tbody></table>`,
  icon: (cls) =>
    `<div class="row"><svg width="16" height="16"></svg><span class="${cls}" data-label="L5">Open it</span></div>`,
  ruby: (cls) =>
    `<p><ruby class="${cls}">\u4e00\u4e01<rt>abc</rt></ruby> and <q class="${cls}">one <q>two</q></q></p>`,
  controls: (cls) =>
    `<p><button class="${cls}" data-label="L6">Press 12</button><input class="${cls}" value="typed 12"><select class="${cls}"><option>one</option></select><textarea class="${cls}">area 12</textarea></p>`,
};
const BASE_CSS =
  'p,pre,ol,.row{inline-size:260px;margin:4px 0}.row{display:flex;gap:4px}' +
  'td{inline-size:90px;outline:1px solid}input,select,button,textarea,pre{font:inherit}' +
  '.root{counter-reset:section 2 figure 9 own 1;--line:2px;--mark:#c80000;--open:1.9;--wide:0.2em}' +
  '.root.night{--line:5px;--mark:#00c800;--open:2.6;--wide:-1px}';

const one = (fixture, text, style) => ({ fixture, text, style });
const literal = Object.entries(LITERALS).flatMap(([key, values]) =>
  values.map((value) => ({ [key]: value })),
);
const structured = [
  ...Object.entries(STRUCTURES).map(([name, [key]]) => ({ [key]: ref(name) })),
  ...Object.keys(CONTENT).map((name) => ({ content: { before: ref(name) } })),
  { listStyleType: ref('stars') },
  {
    textDecorationThickness: THEMED.textDecorationThickness[0],
    textDecorationLine: 'line-through',
  },
  { textEmphasisColor: THEMED.textEmphasisColor[0], textEmphasisStyle: 'dot' },
  { lineHeight: THEMED.lineHeight[0] },
  { letterSpacing: THEMED.letterSpacing[0] },
];
const REQUESTS = [...literal, ...structured];

const fixedCases = REQUESTS.flatMap((style) => [
  ...Object.keys(TEXT).map((text) => one('text', text, style)),
  ...Object.keys(FIXTURES)
    .slice(1)
    .map((fixture) => one(fixture, 'latin', style)),
]);

function seededCases(count) {
  let seed = Number(process.env.PMS_TYPOGRAPHY_SEED ?? 0x66);
  const pick = (list) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return list[(seed >>> 8) % list.length];
  };
  return Array.from({ length: count }, () =>
    one(
      pick(Object.keys(FIXTURES)),
      pick(Object.keys(TEXT)),
      Object.assign({}, ...Array.from({ length: 5 }, () => pick(REQUESTS))),
    ),
  );
}

const READ = [
  ...new Set([
    ...Object.keys(LITERALS),
    'counterIncrement',
    'counterSet',
    'textEmphasisColor',
    'fontVariationSettings',
    'lineHeight',
    'letterSpacing',
  ]),
];

function pageOf(cases) {
  const { compiled, injected } = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: Object.fromEntries(cases.map((c, i) => [`n${i}`, c.style])),
  });
  const own = Object.entries({ ...system.injected, ...injected }).map(
    ([key, { priority, ...rule }]) => [key, rule, priority],
  );
  const names = Object.fromEntries(
    ['section', 'figure', 'set', 'stars'].map((name) => [
      name === 'stars'
        ? system.registry.resourceGraph.nodes.stars.cssName
        : system.registry.resourceGraph.nodes[name].cssName,
      name === 'set' ? 'own' : name,
    ]),
  );
  // The fixtures start the counters of both sides.
  const [section, figure, set] = Object.keys(names);
  const scenes = cases.map(({ style, fixture, text }, i) => {
    const { className } = props(
      JSON.parse(JSON.stringify(toStyleRef(compiled[`n${i}`], 'ce062-render'))),
    );
    return [
      FIXTURES[fixture](className, TEXT[text]),
      FIXTURES[fixture]('plain', TEXT[text]),
      plainOf(style, '.plain.plain'),
    ];
  });
  return {
    scenes,
    names,
    night: system.props(system.themes.night).className,
    start: `.root{counter-reset:${section} 2 ${figure} 9 ${set} 1!important}`,
    sheets: [true, false].map((useLayers) =>
      compiler.processStylexRules(own, { useLayers }),
    ),
  };
}

function measured(cases) {
  const page = pageOf(cases);
  const data = JSON.stringify({ ...page, read: READ }).replaceAll(
    '<',
    '\\u003c',
  );
  return inBrowser(`<!doctype html><meta charset="utf-8"><style>
${FEATURE_FONT_FACE}
body{margin:0;font:20px/30px PmsFeature}
</style><style>@layer fixture{${BASE_CSS}}</style><style id="own"></style><p id="host">loads the font</p><script>
const data=${data};
const sheet=document.getElementById('own');
const host=document.createElement('div');document.body.append(host);
const FLOWS={ltr:'',rtl:'',rl:'writing-mode:vertical-rl',lr:'writing-mode:vertical-lr'};
const round=v=>Math.round(v*100)/100;
const rect=r=>[r.x,r.y,r.width,r.height].map(round).join(',');
const names=text=>text.replace(/pms-c[ns]-[0-9a-f]+/g,name=>data.names[name]??name);
function show(markup,flow,theme){
  host.innerHTML='<div class="root '+theme+'" dir="'+(flow==='rtl'?'rtl':'ltr')+'" style="'+FLOWS[flow]+'">'+markup+'</div>';
  const out=[];
  for(const element of host.querySelectorAll('.root *')){
    out.push(rect(element.getBoundingClientRect())+' '+element.scrollWidth+' '+element.scrollHeight);
    if(element.classList.length===0) continue;
    for(const pseudo of [null,'::before','::marker']){
      const style=getComputedStyle(element,pseudo);
      out.push(names((pseudo===null?data.read:['content','width','fontFeatureSettings','quotes']).map(name=>style[name]).join('|')));
    }
  }
  const walker=document.createTreeWalker(host,NodeFilter.SHOW_TEXT);
  const range=document.createRange();
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    range.selectNodeContents(node);
    out.push([...range.getClientRects()].map(rect).join(' '));
  }
  return out.join('\\n');
}
function read(){
  document.getElementById('host').remove();
  const layouts={};let compared=0;const wrong=[];const acts=new Set();
  const each=(sheetText,run)=>{sheet.textContent=sheetText;return run()};
  const all=run=>data.scenes.map((scene,index)=>Object.keys(FLOWS).flatMap(flow=>['','night'].map(theme=>run(scene,index,flow,theme))));
  const plain=data.scenes.map(([, markup, css],index)=>each(css+${JSON.stringify(STARS)},()=>Object.keys(FLOWS).flatMap(flow=>['','night'].map(theme=>show(markup,flow,theme)))));
  const bare=each('',()=>all(([,markup],index,flow,theme)=>show(markup,flow,theme)));
  bare.forEach((own,index)=>{if(own.some((text,at)=>text!==plain[index][at])) acts.add(index)});
  data.sheets.forEach((text,layer)=>{
    const own=each(text+data.start,()=>all(([markup],index,flow,theme)=>show(markup,flow,theme&&theme+' '+data.night)));
    own.forEach((list,index)=>list.forEach((found,at)=>{
      compared+=1;
      if(found!==plain[index][at]&&wrong.length<20){
        const a=found.split('\\n'),b=plain[index][at].split('\\n');
        const line=a.findIndex((text,k)=>text!==b[k]);
        wrong.push({index,layer,at,own:a[line],plain:b[line]});
      }
    }));
  });
  return JSON.stringify({compared,wrong,acts:[...acts]});
}
</script>`);
}

// ---------------------------------------------------------------- the tests ---

test('every row and every resource renders as its plain CSS', () => {
  const cases = [...fixedCases, ...seededCases(CASES)];
  const { compared, wrong, acts } = measured(cases);
  expect(
    wrong.map((own) => ({ ...own, case: JSON.stringify(cases[own.index]) })),
  ).toEqual([]);
  // Two sheets, four flows, two themes.
  expect(compared).toBe(cases.length * 16);
  process.stdout.write(
    `typography: ${cases.length} scenes, ${acts.length} change something, ${compared} layouts\n`,
  );
  // Each request changes something in one of its scenes, so equality says it.
  const acting = new Set(
    acts.map((index) => JSON.stringify(cases[index].style)),
  );
  expect(
    REQUESTS.map((style) => JSON.stringify(style)).filter(
      (style) => !acting.has(style),
    ),
  ).toEqual(
    // The initial values, and a place without a mark.
    [
      { fontFeatureSettings: 'normal' },
      { fontVariationSettings: 'normal' },
      { textEmphasisPosition: 'over' },
      { listStylePosition: 'outside' },
      { quotes: 'auto' },
      { counterReset: 'none' },
    ].map((style) => JSON.stringify(style)),
  );
}, 180000);

test('the font answers each feature, each axis and each width by a number', () => {
  const styles = {
    plain: { fontKerning: 'normal' },
    tags: { fontFeatureSettings: ref('tags') },
    axis: { fontVariationSettings: ref('axis') },
    digits: { fontVariantNumeric: 'tabular-nums slashed-zero' },
    wide: { fontStretch: '125%' },
    narrow: { fontStretch: 'condensed' },
  };
  const { compiled, injected } = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: styles,
  });
  const css = compiler.processStylexRules(
    Object.entries(injected).map(([key, { priority, ...rule }]) => [
      key,
      rule,
      priority,
    ]),
    { useLayers: true },
  );
  const spans = Object.keys(styles).map(
    (name) =>
      `<span class="${props(JSON.parse(JSON.stringify(toStyleRef(compiled[name], 'ce062-render')))).className}">0123456789</span>`,
  );
  const widths = inBrowser(
    `<!doctype html><style>${FEATURE_FONT_FACE}${css}body{font:20px/30px PmsFeature}</style>${spans.join('<br>')}<script>const read=()=>JSON.stringify([...document.querySelectorAll('span')].map(s=>Math.round(s.getBoundingClientRect().width*10)/10))</script>`,
  );
  // Ten characters of 500 units at 20px: 100px, and 0.2px for each unit.
  const px = (units) => (500 + units) * 0.2;
  const on = ['calt', 'clig', 'kern', 'liga'].reduce(
    (sum, tag) => sum + FEATURES[tag],
    0,
  );
  expect(widths).toEqual([
    px(on),
    px(on + FEATURES.ss01 + FEATURES.cv05 - FEATURES.kern),
    px(on + 100),
    px(on + FEATURES.tnum + FEATURES.zero),
    px(on + 75),
    px(on - 75),
  ]);
}, 90000);

// An image of 24 by 12 pixels, as the file that a build publishes.
const DOT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="12"><rect width="24" height="12" fill="#c80000"/></svg>';
const DOT_URL = `data:image/svg+xml;base64,${Buffer.from(DOT).toString('base64')}`;

test('a transform, an image, a text and a feature meet in one rule', () => {
  const file = { name: 'assets/dot.svg', type: 'svg', sha256: '0'.repeat(64) };
  const style = {
    transform: ref('move'),
    backgroundImage: ref('dot'),
    listStyleImage: ref('dot'),
    fontFeatureSettings: ref('tags'),
    counterIncrement: ref('section'),
    content: { before: ref('badge') },
  };
  const crossed = compiler.buildDesignSystem(
    {
      systemId: 'ce062-crossed',
      tokens: {},
      conditions: { before: '::before' },
      propertyDomains: { listStyleImage: { values: ['none'] } },
      resources: {
        dot: { kind: 'asset', value: { file: 'dot.svg', svg: true } },
        move: {
          kind: 'transform',
          value: [{ translateX: '30px' }, { rotate: '90deg' }],
        },
        tags: STRUCTURES.tags[1],
        section: { kind: 'counter', value: { step: 4 } },
        badge: {
          kind: 'content',
          value: [
            { image: ref('dot') },
            ' ',
            { counter: ref('section') },
            { attr: 'data-label' },
            { alt: 'new' },
          ],
        },
        terms: { kind: 'global', value: { elements: ['dd'], style } },
      },
      recipes: { box: { base: style } },
    },
    {},
    { files: { file: () => file } },
  );
  const { compiled, injected } = crossed.create({ box: style });
  const rules = Object.entries({ ...crossed.injected, ...injected }).map(
    ([key, { priority, ...rule }]) => [key, rule, priority],
  );
  const markup = (page, recipe) =>
    `<ul><li class="${page}" data-label="a">fi 1</li><li class="${recipe}" data-label="b">fi 2</li></ul><dl><dd data-label="c">fi 3</dd></dl>`;
  const own = markup(
    crossed.props(compiled.box).className,
    crossed.props(crossed.recipes.box()).className,
  );
  const plain = `li,dd{transform:translateX(30px) rotate(90deg);background-image:url("${DOT_URL}");list-style-image:url("${DOT_URL}");font-feature-settings:"ss01","cv05","kern" off;counter-increment:s 4}
li::before,dd::before{content:url("${DOT_URL}") " " counter(s) attr(data-label) / "new"}`;
  const sheets = [true, false].map((useLayers) => {
    const css = compiler.processStylexRules(rules, { useLayers });
    // Each of the three has its declarations, and one file is in all of them.
    expect(css.split(`url("./${file.name}")`).length).toBeGreaterThan(6);
    return css.replaceAll(`./${file.name}`, DOT_URL);
  });
  const data = JSON.stringify({
    pages: [
      [plain, markup('', '')],
      ['', markup('', '')],
      ...sheets.map((css) => [css, own]),
    ],
  }).replaceAll('<', '\\u003c');
  const [expected, bare, ...found] = inBrowser(
    `<!doctype html><meta charset="utf-8"><style>${FEATURE_FONT_FACE}
@layer fixture{body{margin:0;font:20px/30px PmsFeature}dd{display:list-item}}</style><style id="own"></style><img src="${DOT_URL}"><div id="host">0</div><script>
const data=${data};
function read(){
  const names=text=>text.replace(/pms-cn-[0-9a-f]+/g,'s');
  const rect=({x,y,width,height})=>[x,y,width,height].map(v=>Math.round(v*100)/100).join(',');
  return JSON.stringify(data.pages.map(([css,markup])=>{
    document.getElementById('own').textContent=css;
    const host=document.getElementById('host');host.innerHTML=markup;
    return [...host.querySelectorAll('li,dd')].map(element=>{
      const style=getComputedStyle(element);
      const range=document.createRange();range.selectNodeContents(element);
      return [rect(element.getBoundingClientRect()),rect(range.getBoundingClientRect()),
        ...['transform','backgroundImage','listStyleImage','fontFeatureSettings','counterIncrement'].map(name=>names(style[name])),
        names(getComputedStyle(element,'::before').content)];
    });
  }));
}
</script>`,
  );
  expect(expected).toHaveLength(3);
  expect(found).toEqual([expected, expected]);
  for (const [index, scene] of expected.entries()) {
    expect(scene[7]).toMatch(/^url\(.*\) " " counter\(s\) .*\/ "new"$/);
    // Every part of the request changes its element.
    for (let part = 0; part < scene.length; part += 1)
      expect([part, scene[part] === bare[index][part]]).toEqual([part, false]);
  }
}, 90000);
