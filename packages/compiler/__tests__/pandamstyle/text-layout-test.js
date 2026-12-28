/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-06.1 (#57): line layout of what the compiler and `props` render, against
 * the same requests written as plain CSS, left-to-right, right-to-left,
 * `vertical-rl` and `vertical-lr`, in a narrow and a wide window, with a
 * pinned font (`block-font.js`: 10px a character, 20px a line).
 *
 * Each scene records every element box, every line box of every text, and what
 * overflows. The cases are each approved value of the text rows and of the two
 * properties that `main` already had (`textAlign`, `whiteSpace`), on prose, a
 * long unbroken word, preformatted code, inline markup, ideographs, Hebrew and
 * soft hyphens; then `PMS_TEXT_LAYOUT_CASES` seeded combinations of them (150
 * by default), with a wide-window condition.
 *
 * The plain CSS is written here, not derived from the compiler's rows.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadCompiler } = require('./session-helpers');
const { BLOCK_FONT_FACE } = require('./block-font');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const RANDOM_CASES = Number(process.env.PMS_TEXT_LAYOUT_CASES ?? 150);
const WIDE = '@media (min-width: 700px)';
const NARROW = '@media not all and (min-width: 700px)';

const MODES = {
  ltr: 'writing-mode:horizontal-tb;direction:ltr',
  rtl: 'writing-mode:horizontal-tb;direction:rtl',
  'vertical-rl': 'writing-mode:vertical-rl;direction:ltr',
  'vertical-lr': 'writing-mode:vertical-lr;direction:ltr',
};
const VIEWPORTS = ['360,640', '1280,800'];

const CONTENT = {
  prose:
    'the quick brown fox jumps over the lazy dog, and then it keeps running until the evening comes back to the hills',
  long: 'see pneumonoultramicroscopicsilicovolcanoconiosisandmoreandmore now https://example.test/a/very/long/path/without/spaces',
  code: 'function f(a) {\n    return    a + 1;\n}\n\n// a comment line that goes on well past the width of the box\n\tif (x) {  y();  }  ',
  inline:
    'one <em>two words</em> three <b>four  five six</b>\nseven eight <em>nine ten</em> eleven twelve thirteen',
  cjk: '\u4e00\u4e01\u4e02\u4e03\u4e04\u4e05\u4e06\u4e07\u4e08\u4e09 abc \u4e0a\u4e0b\u4e0c\u4e0d\u4e0e\u4e0f\u4e10\u4e11\u4e12\u4e13\u4e14\u4e15\u4e16\u4e17\u4e18\u4e19\u4e1a\u4e1b',
  hebrew:
    '\u05d0\u05d1\u05d2\u05d3 \u05d4\u05d5\u05d6\u05d7\u05d8 \u05d9\u05da\u05db \u05dc\u05dd\u05de\u05df\u05e0\u05e1\u05e2 \u05e3\u05e4\u05e5 \u05e6\u05e7\u05e8\u05e9\u05ea \u05d0\u05d1\u05d2\u05d3\u05d4\u05d5 \u05d6\u05d7',
  shy: 'an extra\u00adordinari\u00adly well\u2010known re-entry of the self-evident co\u00adoperation',
};

// The box that a case styles (`.box`), by fixture.
const FIXTURES = {
  fixed: (cls, content) => `<div class="box ${cls}">${content}</div>`,
  fluid: (cls, content) =>
    `<div class="fluid"><div class="box ${cls}">${content}</div></div>`,
  // An inline box beside bigger text, for `vertical-align`.
  line: (cls) =>
    `<div class="box"><i>Ab</i><span class="${cls}">cd</span><i>ef</i></div>`,
  cell: (cls) =>
    `<table><tbody><tr><td class="${cls}">ab</td><td style="block-size:90px">cd</td></tr></tbody></table>`,
};
const BASE_CSS =
  '.box{inline-size:200px;outline:1px solid}.fluid{inline-size:60vmin}.fluid>.box{inline-size:auto}' +
  'i{font-style:normal;font-size:40px;line-height:50px}em{font-style:normal}b{font-weight:400}' +
  'td{inline-size:60px;outline:1px solid}table{border-spacing:0}';

const PLAIN_CLAMP = (lines) =>
  `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${lines};overflow:hidden`;
/** The declarations an author writes in plain CSS for one request. */
function plain(key, value) {
  if (key === 'lineClamp') {
    return value === 'none'
      ? 'display:block;overflow:visible;-webkit-line-clamp:none'
      : PLAIN_CLAMP(value);
  }
  if (key === 'textOverflow' && value === 'ellipsis') {
    return 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
  }
  return `${key.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`)}:${value}`;
}
// The documented order of the rules: a bundle is under every declaration of
// the author, `text-wrap` under `white-space`, which is one step under its own
// longhands. A declaration under a condition gains 200 over the same one
// without, so a conditional `white-space` is over a `text-wrap-mode` without a
// condition.
const PRIORITY = {
  lineClamp: 1000,
  textOverflow: 1000,
  textWrap: 2000,
  overflow: 2000,
  whiteSpaceCollapse: 3001,
  textWrapMode: 3001,
};
const priorityOf = (key, branch) =>
  (PRIORITY[key] ?? 3000) + (branch === 'wide' ? 200 : 0);

const VALUES = {
  textAlign: ['start', 'end', 'left', 'right', 'center', 'justify'],
  whiteSpace: ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line'],
  whiteSpaceCollapse: [
    'collapse',
    'preserve',
    'preserve-breaks',
    'break-spaces',
  ],
  textWrapMode: ['wrap', 'nowrap'],
  textWrap: ['wrap', 'nowrap', 'balance', 'stable', 'pretty'],
  textWrapStyle: ['auto', 'balance', 'stable', 'pretty'],
  wordBreak: ['normal', 'break-all', 'keep-all', 'break-word', 'auto-phrase'],
  overflowWrap: ['normal', 'break-word', 'anywhere'],
  hyphens: ['none', 'manual', 'auto'],
  textIndent: ['2em', '-1em', '10%'],
  textOverflow: ['ellipsis', 'clip'],
  lineClamp: [1, 2, 3, 'none'],
};
const VERTICAL_ALIGN = [
  'baseline',
  'sub',
  'super',
  'top',
  'text-top',
  'middle',
  'bottom',
  'text-bottom',
  '6px',
  '-25%',
];

const one = (fixture, content, style) => ({ fixture, content, style });

function fixedCases() {
  const cases = [];
  for (const [key, values] of Object.entries(VALUES)) {
    for (const value of values) {
      for (const content of Object.keys(CONTENT)) {
        cases.push(one('fixed', content, { [key]: value }));
      }
      cases.push(one('fluid', 'prose', { [key]: value }));
    }
  }
  for (const value of VERTICAL_ALIGN) {
    cases.push(one('line', 'prose', { verticalAlign: value }));
  }
  for (const value of ['top', 'middle', 'bottom', 'baseline']) {
    cases.push(one('cell', 'prose', { verticalAlign: value }));
  }
  for (const content of Object.keys(CONTENT)) {
    // What an agent writes to keep a long text inside its box.
    cases.push(
      one('fixed', content, { lineClamp: 2, overflowWrap: 'anywhere' }),
    );
    cases.push(one('fixed', content, { lineClamp: 3, whiteSpace: 'pre' }));
    cases.push(one('fixed', content, { lineClamp: 3, whiteSpace: 'pre-wrap' }));
    cases.push(
      one('fluid', content, { lineClamp: { default: 2, wide: 'none' } }),
    );
    cases.push(
      one('fixed', content, {
        textOverflow: { default: 'ellipsis', wide: 'clip' },
      }),
    );
    // A declaration of the author wins over a bundle.
    cases.push(
      one('fixed', content, { textOverflow: 'ellipsis', whiteSpace: 'normal' }),
    );
    cases.push(
      one('fixed', content, { textOverflow: 'ellipsis', overflow: 'visible' }),
    );
    cases.push(one('fixed', content, { lineClamp: 2, display: 'none' }));
    cases.push(
      one('fixed', content, { whiteSpace: 'pre', textWrap: 'balance' }),
    );
    cases.push(
      one('fixed', content, { whiteSpace: 'pre', textWrapMode: 'wrap' }),
    );
    cases.push(
      one('fixed', content, {
        textWrapMode: 'wrap',
        whiteSpace: { default: 'pre-line', wide: 'nowrap' },
      }),
    );
    cases.push(
      one('fixed', content, {
        whiteSpace: 'nowrap',
        whiteSpaceCollapse: 'preserve',
      }),
    );
  }
  return cases;
}

function randomCases(count) {
  let seed = 0x57;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  const keys = Object.keys(VALUES);
  const contents = Object.keys(CONTENT);
  const pick = (list) => list[next(list.length)];
  return Array.from({ length: count }, () => {
    const style = {};
    let bundled = false;
    for (let k = 2 + next(3); k > 0; k--) {
      const key = pick(keys);
      // Two bundles declare the same properties at one level: not combined.
      if (PRIORITY[key] === 1000) {
        if (bundled) continue;
        bundled = true;
      }
      const value = pick(VALUES[key]);
      style[key] =
        next(3) === 0 ? { default: value, wide: pick(VALUES[key]) } : value;
    }
    return one(pick(['fixed', 'fluid']), pick(contents), style);
  });
}

/** The plain rules of a case, under the class `selector`. */
function plainCss(style, selector) {
  return Object.entries(style)
    .flatMap(([key, value]) => {
      const branches = typeof value === 'object' ? value : { default: value };
      // A condition cannot remove the declarations of `ellipsis`: a value
      // that leaves it declares nothing where the ellipsis does not hold.
      const leaves =
        key === 'textOverflow' &&
        branches.wide !== undefined &&
        branches.default !== branches.wide;
      return Object.entries(branches).map(([branch, own]) => {
        const rule = `${selector}{${plain(key, own)}}`;
        const where = branch === 'wide' ? WIDE : leaves ? NARROW : undefined;
        return {
          priority: priorityOf(key, branch),
          css: where === undefined ? rule : `${where}{${rule}}`,
        };
      });
    })
    .sort((a, b) => a.priority - b.priority)
    .map(({ css }) => css)
    .join('');
}

function designSystem() {
  const propertyDomains = Object.fromEntries(
    Object.entries(VALUES).map(([key, values]) => [key, { values }]),
  );
  propertyDomains.verticalAlign = { values: VERTICAL_ALIGN };
  propertyDomains.overflow = { values: ['hidden', 'visible'] };
  // The patterns keep their displays.
  propertyDomains.display = {
    values: ['flex', 'inline-flex', 'grid', 'none'],
  };
  return compiler.buildDesignSystem({
    systemId: 'ce061-layout',
    tokens: {},
    conditions: { wide: WIDE },
    propertyDomains,
  });
}

function render(cases) {
  const ds = designSystem();
  const result = compiler.compileStyles({
    registry: ds.registry,
    varsByToken: ds.varsByToken,
    namespaces: Object.fromEntries(cases.map((c, i) => [`n${i}`, c.style])),
  });
  // The sheet a project publishes, in its own order.
  const sheet = compiler.processStylexRules(
    Object.entries(result.injected).map(([key, rule]) => [
      key,
      rule,
      rule.priority,
    ]),
    { useLayers: false },
  );
  const scenes = cases.map((c, i) => {
    const className = props(
      JSON.parse(
        JSON.stringify(toStyleRef(result.compiled[`n${i}`], 'ce061-layout')),
      ),
    ).className;
    const fixture = FIXTURES[c.fixture];
    const content = CONTENT[c.content];
    return [
      fixture(className, content),
      fixture('plain', content),
      plainCss(c.style, '.plain.plain.plain'),
    ];
  });
  return { scenes, sheet };
}

/** Lays every scene out twice in one page and returns what differs. */
function measure({ scenes, sheet }, viewport, asserted) {
  const html = `<!doctype html><meta charset="utf-8"><style>
    ${BLOCK_FONT_FACE}
    body{margin:0;font:20px/20px PmsBlock}
    </style><style>@layer fixture {${BASE_CSS}}</style><style id="case"></style><div id="host"></div><script>
    const scenes = ${JSON.stringify(scenes)};
    const asserted = ${JSON.stringify(asserted)};
    const modes = ${JSON.stringify(MODES)};
    const sheet = ${JSON.stringify(sheet)};
    const host = document.getElementById('host');
    const round = (v) => Math.round(v * 100) / 100;
    const rect = (r) => [r.x, r.y, r.width, r.height].map(round).join(',');
    function show(mode, markup, css) {
      document.getElementById('case').textContent = css;
      host.innerHTML = '<div class="root" style="' + modes[mode] + '">' + markup + '</div>';
    }
    function layout(mode, markup, css) {
      show(mode, markup, css);
      const out = [...host.querySelectorAll('.root, .root *')].map((el) =>
        [rect(el.getBoundingClientRect()), el.scrollWidth, el.scrollHeight, el.clientWidth, el.clientHeight].join(' '));
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        range.selectNodeContents(node);
        out.push([...range.getClientRects()].map(rect).join(' '));
      }
      return out;
    }
    // The line boxes of a box's text, and by how much it overflows.
    function read(mode, markup, css) {
      show(mode, markup, css);
      const el = host.querySelector('.box:not(.fluid)');
      const vertical = mode.startsWith('vertical');
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = new Set([...range.getClientRects()].map((r) => Math.round((vertical ? r.x : r.y) / 20)));
      const box = el.getBoundingClientRect();
      return {
        inline: round(vertical ? box.height : box.width),
        block: round(vertical ? box.width : box.height),
        inlineOverflow: vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth,
        blockOverflow: vertical ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight,
        lines: lines.size,
      };
    }
    async function run() {
      await document.fonts.load('20px PmsBlock');
      const probe = document.createElement('span');
      probe.textContent = 'abcdefghij';
      host.append(probe);
      const advance = round(probe.getBoundingClientRect().width);
      const different = [];
      let count = 0;
      let compared = 0;
      let moved = 0;
      for (const mode of Object.keys(modes)) {
        for (let i = 0; i < scenes.length; i++) {
          const [ours, theirs, plainCss] = scenes[i];
          const a = layout(mode, ours, sheet);
          const b = layout(mode, theirs, plainCss);
          compared += a.length;
          if (JSON.stringify(a) !== JSON.stringify(b)) {
            count++;
            if (different.length < 5) different.push([mode, i, a, b]);
          }
          if (JSON.stringify(b) !== JSON.stringify(layout(mode, theirs, ''))) moved++;
        }
      }
      const facts = {};
      for (const [name, i] of Object.entries(asserted)) {
        facts[name] = Object.fromEntries(
          Object.keys(modes).map((mode) => [mode, read(mode, scenes[i][0], sheet)]));
      }
      const bytes = new TextEncoder().encode(JSON.stringify({ advance, compared, moved, different, count, facts }));
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      document.title = 'R' + btoa(binary);
    }
    run();
  </script>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-text-layout-'));
  try {
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(file, html);
    const child = spawnSync(
      BROWSER,
      [
        '--headless',
        '--disable-gpu',
        `--window-size=${viewport}`,
        '--virtual-time-budget=600000',
        `--user-data-dir=${path.join(dir, 'profile')}`,
        '--dump-dom',
        `file://${file}`,
      ],
      { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0) {
      throw new Error(child.stderr || String(child.error));
    }
    const title = child.stdout.match(/<title>R([^<]*)<\/title>/);
    if (title == null) throw new Error('the page did not finish its layout');
    return JSON.parse(Buffer.from(title[1], 'base64').toString('utf8'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

jest.setTimeout(900000);

// Cases whose line boxes are stated, not only compared.
const ASSERTED = {
  proseAsIs: one('fixed', 'prose', { textAlign: 'start' }),
  proseClamp2: one('fixed', 'prose', { lineClamp: 2 }),
  proseClamp3: one('fixed', 'prose', { lineClamp: 3 }),
  proseUnclamped: one('fixed', 'prose', { lineClamp: 'none' }),
  proseEllipsis: one('fixed', 'prose', { textOverflow: 'ellipsis' }),
  longAsIs: one('fixed', 'long', { overflowWrap: 'normal' }),
  longAnywhere: one('fixed', 'long', { overflowWrap: 'anywhere' }),
  longBreakWord: one('fixed', 'long', { overflowWrap: 'break-word' }),
  longBreakAll: one('fixed', 'long', { wordBreak: 'break-all' }),
  longClampAnywhere: one('fixed', 'long', {
    lineClamp: 2,
    overflowWrap: 'anywhere',
  }),
  longEllipsis: one('fixed', 'long', { textOverflow: 'ellipsis' }),
  codePre: one('fixed', 'code', { whiteSpace: 'pre' }),
  codePreWrap: one('fixed', 'code', { whiteSpace: 'pre-wrap' }),
  codePreClamp3: one('fixed', 'code', { lineClamp: 3, whiteSpace: 'pre' }),
  clampHidden: one('fixed', 'prose', { lineClamp: 2, display: 'none' }),
  narrowClamp: one('fluid', 'prose', {
    lineClamp: { default: 2, wide: 'none' },
  }),
};

const asserted = Object.values(ASSERTED);
const cases = [...asserted, ...fixedCases(), ...randomCases(RANDOM_CASES)];
const rendered = render(cases);
const indexes = Object.fromEntries(Object.keys(ASSERTED).map((k, i) => [k, i]));

describe.each(VIEWPORTS)('in a %s window', (viewport) => {
  let result;
  beforeAll(() => {
    result = measure(rendered, viewport, indexes);
    // Counts of the run, for the record.
    process.stdout.write(
      `text layout ${viewport}: ${cases.length} cases (${RANDOM_CASES} seeded), ` +
        `${cases.length * Object.keys(MODES).length} scenes, ` +
        `${result.compared} boxes and texts, ` +
        `${result.moved} scenes where the case changes the layout, ` +
        `${result.count} differences\n`,
    );
  });

  test('the lines match plain CSS', () => {
    expect(
      result.different.map(([mode, i, ours, theirs]) => ({
        mode,
        case: cases[i],
        ours,
        theirs,
      })),
    ).toEqual([]);
    expect(result.count).toBe(0);
    // Most cases must change the layout, or the comparison shows nothing.
    expect(result.moved).toBeGreaterThan(cases.length);
    // The pinned font is the one measured.
    expect(result.advance).toBe(100);
  });

  test.each(Object.keys(MODES))('clamp and ellipsis in %s', (mode) => {
    const at = (name) => result.facts[name][mode];
    expect(at('proseAsIs').lines).toBeGreaterThan(3);
    // A clamp shows its number of lines, and no more.
    expect(at('proseClamp2')).toMatchObject({ inline: 200, block: 40 });
    expect(at('proseClamp3')).toMatchObject({ inline: 200, block: 60 });
    expect(at('proseClamp2').blockOverflow).toBeGreaterThan(0);
    expect(at('codePreClamp3').block).toBe(60);
    expect(at('proseUnclamped')).toEqual(at('proseAsIs'));
    // An ellipsis keeps one line, clipped to its box.
    for (const name of ['proseEllipsis', 'longEllipsis']) {
      expect(at(name)).toMatchObject({ inline: 200, block: 20, lines: 1 });
      expect(at(name).inlineOverflow).toBeGreaterThan(0);
    }
    expect(at('clampHidden')).toMatchObject({ inline: 0, block: 0 });
  });

  test.each(Object.keys(MODES))(
    'long words and code stay or wrap as written in %s',
    (mode) => {
      const at = (name) => result.facts[name][mode];
      // Nothing is broken that the author did not ask to break.
      expect(at('longAsIs').inlineOverflow).toBeGreaterThan(0);
      expect(at('codePre').inlineOverflow).toBeGreaterThan(0);
      for (const name of [
        'longAnywhere',
        'longBreakWord',
        'longBreakAll',
        'longClampAnywhere',
        'codePreWrap',
      ]) {
        expect({ name, over: at(name).inlineOverflow }).toEqual({
          name,
          over: 0,
        });
      }
      expect(at('longClampAnywhere').block).toBe(40);
      expect(at('codePreWrap').lines).toBeGreaterThan(at('codePre').lines);
    },
  );

  test('a condition of the window changes the clamp', () => {
    const wide = Number(viewport.split(',')[0]) >= 700;
    for (const mode of Object.keys(MODES)) {
      const { block, blockOverflow } = result.facts.narrowClamp[mode];
      if (wide) expect(blockOverflow).toBe(0);
      else expect(block).toBe(40);
    }
  });
});
