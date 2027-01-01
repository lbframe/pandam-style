/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.1 (#59, #595): order and resets of borders, radii, outlines, table
 * borders and border images. What the compiler and `props` render is compared,
 * by computed value in Chromium, with the same requests written as plain CSS,
 * left-to-right, right-to-left, `vertical-rl` and `vertical-lr`.
 *
 * The plain CSS and its precedence are written here, not derived from the
 * compiler: `RANK` repeats "Which declaration wins" of
 * `docs/reference/property-values.md`. The cases are:
 *
 * - every ordered pair of border requests, each with values of its own, so that
 *   equal values hide nothing. The default mode has no difference. The pairs
 *   that differ in the two other modes are listed by name in
 *   `border-cascade-known.v1.json`; the same page says why;
 * - every ordered pair of the other families with a logical and a physical side,
 *   in the default mode;
 * - `PMS_BORDER_CASCADE_CASES` seeded groups of up to four requests (200 by
 *   default), with the rows of CE-05.1.
 *
 * `PMS_UPDATE_BORDER_CASCADE=1` rewrites the list.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadCompiler } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const RANDOM = Number(process.env.PMS_BORDER_CASCADE_CASES ?? 200);

const MODES = {
  ltr: 'writing-mode:horizontal-tb;direction:ltr',
  rtl: 'writing-mode:horizontal-tb;direction:rtl',
  'vertical-rl': 'writing-mode:vertical-rl;direction:ltr',
  'vertical-lr': 'writing-mode:vertical-lr;direction:ltr',
};

const STYLES = [
  ...['solid', 'dashed', 'dotted', 'double'],
  ...['groove', 'ridge', 'inset', 'outset', 'none'],
];
const open = (value) => ({ value, visibility: 'public' });
// The named ones, and one of each for every pair request (`c7`, `w7`).
const numbered = (letter, valueOf) =>
  Object.fromEntries(
    Array.from({ length: 64 }, (_, i) => [`${letter}${i}`, valueOf(i + 1)]),
  );
const COLORS = {
  red: '#ff0000',
  green: '#00ff00',
  blue: '#0000ff',
  ...numbered('c', (i) => `#${(i * 3).toString(16).padStart(2, '0')}4080`),
};
const WIDTHS = {
  thin: '2px',
  mid: '5px',
  big: '9px',
  ...numbered('w', (i) => `${i + 9}px`),
};
// The vocabulary of `main`, for the pairs.
const existing = {
  systemId: 'ce051-cascade',
  tokens: {
    colors: Object.fromEntries(
      Object.entries(COLORS).map(([k, v]) => [k, open(v)]),
    ),
    borderWidths: Object.fromEntries(
      Object.entries(WIDTHS).map(([k, v]) => [k, open(v)]),
    ),
    radii: { r: open('6px'), s: open('12px') },
    spacing: { gap: open('7px'), in: open('-3px') },
  },
  propertyDomains: {
    borderStyle: { values: STYLES },
    ...Object.fromEntries(
      [
        'Top',
        'Right',
        'Bottom',
        'Left',
        'BlockStart',
        'BlockEnd',
        'InlineStart',
        'InlineEnd',
      ].map((side) => [`border${side}Style`, { values: STYLES }]),
    ),
  },
};

const definition = {
  ...existing,
  resources: {
    fade: {
      kind: 'gradient',
      value: [{ colors: [token('colors.red'), token('colors.blue')] }],
    },
  },
  propertyDomains: {
    ...existing.propertyDomains,
    outlineStyle: { values: ['solid', 'dashed', 'auto'] },
    outlineOffset: { values: ['2px', '-4px'], tokens: ['spacing'] },
    borderCollapse: { values: ['collapse', 'separate'] },
    borderSpacing: { values: ['0', '4px'], tokens: ['spacing'] },
    borderImageSource: { values: ['none'] },
    borderImageSlice: { values: [1, '30%'] },
    borderImageWidth: { values: ['auto', '4px', 2] },
    borderImageOutset: { values: ['0', '2px', 1] },
    borderImageRepeat: { values: ['round', 'stretch'] },
  },
};

const color = (name) => [token(`colors.${name}`), COLORS[name]];
const width = (name) => [token(`borderWidths.${name}`), WIDTHS[name]];
const SIDES = ['top', 'right', 'bottom', 'left'];
const kebab = (key) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
const IMAGE = [
  'border-image-source',
  'border-image-slice',
  'border-image-width',
  'border-image-outset',
  'border-image-repeat',
];

// "Which declaration wins" of docs/reference/property-values.md, the weakest
// first.
const RANK = {
  shorthand: 1,
  border: 1,
  axis: 2,
  part: 3,
  inlinePart: 4,
  logicalSideRecord: 5,
  physicalSideRecord: 6,
  blockPart: 7,
  logical: 7,
  blockSide: 8,
  physical: 9,
};

/** One request: the style, the plain declarations, and its precedence. */
function request(key, value, rank, declarations) {
  return { key, style: { [key]: value }, rank: RANK[rank], declarations };
}

function record(key, rank, affected, [w, style, c], image = false) {
  const value = {};
  if (w) value.borderWidth = w[0];
  if (style) value.borderStyle = style;
  if (c) value.borderColor = c[0];
  const declarations = affected.flatMap((side) => [
    [`border-${side}-width`, w ? w[1] : 'initial'],
    [`border-${side}-style`, style ?? 'initial'],
    [`border-${side}-color`, c ? c[1] : 'initial'],
  ]);
  if (image) declarations.push(...IMAGE.map((name) => [name, 'initial']));
  return request(key, [value], rank, declarations);
}

function requests(mode) {
  const out = [];
  const add = (...list) => out.push(...list);
  let count = 0;
  const nextColor = () => color(`c${count++}`);
  const nextWidth = () => width(`w${count++}`);
  const parts = (style) => [nextWidth(), style, nextColor()];
  const isDefault = mode === 'property-specificity';
  const logicalSides = ['BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd'];
  if (isDefault) {
    for (const own of [parts('solid'), [null, 'dashed', null]]) {
      add(record('border', 'border', SIDES, own, true));
    }
    for (const axis of ['block', 'inline']) {
      const key = `border${axis[0].toUpperCase()}${axis.slice(1)}`;
      add(
        record(key, 'axis', [`${axis}-start`, `${axis}-end`], parts('inset')),
      );
    }
    for (const side of logicalSides) {
      add(
        record(
          `border${side}`,
          'logicalSideRecord',
          [kebab(side).slice(1)],
          parts('ridge'),
        ),
      );
    }
    for (const side of SIDES) {
      add(
        record(
          `border${side[0].toUpperCase()}${side.slice(1)}`,
          'physicalSideRecord',
          [side],
          parts('groove'),
        ),
      );
    }
  }
  const single = (key, rank, [value, css]) =>
    add(request(key, value, rank, [[kebab(key), css]]));
  // The shorthands of one part, and of that part on one axis.
  single('borderColor', 'part', nextColor());
  single('borderStyle', 'part', ['double', 'double']);
  single('borderWidth', 'part', nextWidth());
  single('borderInlineColor', 'inlinePart', nextColor());
  single('borderBlockColor', 'blockPart', nextColor());
  if (isDefault) {
    // Only this mode writes a tuple.
    for (const [axis, rank, style] of [
      ['Inline', 'inlinePart', 'outset'],
      ['Block', 'blockPart', 'inset'],
    ]) {
      const [value, css] = nextWidth();
      single(`border${axis}Width`, rank, [[value, value], css]);
      single(`border${axis}Style`, rank, [[style, style], style]);
    }
  }
  for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
    single(`border${side}Color`, 'physical', nextColor());
    single(`border${side}Style`, 'physical', ['solid', 'solid']);
    single(`border${side}Width`, 'physical', nextWidth());
  }
  for (const side of logicalSides) {
    const rank = side.startsWith('Block') ? 'blockSide' : 'logical';
    single(`border${side}Color`, rank, nextColor());
    single(`border${side}Style`, rank, ['dashed', 'dashed']);
    single(`border${side}Width`, rank, nextWidth());
  }
  return out;
}

// The other families with a logical and a physical side (#595), one value for
// each request. `corner` names are in the order of the plain shorthand.
const LOGICAL = ['BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd'];
const PHYSICAL = ['Top', 'Right', 'Bottom', 'Left'];
const sided = (name, physical = PHYSICAL.map((side) => name + side)) => [
  [name, 'shorthand'],
  [`${name}Block`, 'axis'],
  [`${name}Inline`, 'axis'],
  ...LOGICAL.map((side) => [name + side, 'logical']),
  ...physical.map((key) => [key, 'physical']),
];
const axes = (block, inline, height, width) => [
  [block, 'logical'],
  [inline, 'logical'],
  [height, 'physical'],
  [width, 'physical'],
];
const FAMILIES = {
  padding: sided('padding'),
  margin: sided('margin'),
  scrollMargin: sided('scrollMargin'),
  scrollPadding: sided('scrollPadding'),
  inset: sided('inset', ['top', 'right', 'bottom', 'left']),
  radius: [
    ['borderRadius', 'shorthand'],
    ...['StartStart', 'StartEnd', 'EndEnd', 'EndStart'].map((corner) => [
      `border${corner}Radius`,
      'logical',
    ]),
    ...['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((corner) => [
      `border${corner}Radius`,
      'physical',
    ]),
  ],
  size: axes('blockSize', 'inlineSize', 'height', 'width'),
  min: axes('minBlockSize', 'minInlineSize', 'minHeight', 'minWidth'),
  max: axes('maxBlockSize', 'maxInlineSize', 'maxHeight', 'maxWidth'),
  intrinsic: [
    ['containIntrinsicSize', 'shorthand'],
    ...axes(
      'containIntrinsicBlockSize',
      'containIntrinsicInlineSize',
      'containIntrinsicHeight',
      'containIntrinsicWidth',
    ),
  ],
  overflow: [
    ['overflow', 'shorthand'],
    ...axes('overflowBlock', 'overflowInline', 'overflowY', 'overflowX'),
  ],
  overscroll: [
    ['overscrollBehavior', 'shorthand'],
    ...axes(
      'overscrollBehaviorBlock',
      'overscrollBehaviorInline',
      'overscrollBehaviorY',
      'overscrollBehaviorX',
    ),
  ],
};
const KEYWORDS = {
  overflow: ['hidden', 'scroll', 'auto', 'scroll', 'auto'],
  overscroll: ['contain', 'none', 'auto', 'none', 'auto'],
};
// A computed value of each longhand that a family can set.
const FAMILY_READ = Object.values(FAMILIES).flatMap((rows) =>
  rows.filter(([, rank]) => rank === 'physical').map(([key]) => kebab(key)),
);
const LENGTHS = numbered('n', (i) => `${i + 9}px`);
const familyDesign = {
  systemId: 'ce051-families',
  tokens: Object.fromEntries(
    ['spacing', 'radii', 'sizes'].map((category) => [
      category,
      Object.fromEntries(Object.entries(LENGTHS).map(([k, v]) => [k, open(v)])),
    ]),
  ),
  propertyDomains: Object.fromEntries(
    Object.entries(FAMILIES).flatMap(([family, rows]) =>
      rows
        .filter(([key]) => /^(scroll|over|contain|inset$|margin)/.test(key))
        .map(([key]) => [
          key,
          KEYWORDS[family] == null
            ? { tokens: [family === 'intrinsic' ? 'sizes' : 'spacing'] }
            : { values: [...new Set(KEYWORDS[family])] },
        ]),
    ),
  ),
};

function familyPairs() {
  const all = [];
  const list = [];
  for (const [family, rows] of Object.entries(FAMILIES)) {
    const category =
      family === 'radius'
        ? 'radii'
        : ['size', 'min', 'max', 'intrinsic'].includes(family)
          ? 'sizes'
          : 'spacing';
    const own = rows.map(([key, rank], i) => {
      const word = KEYWORDS[family]?.[i];
      const length = token(`${category}.n${i}`);
      // An axis is a list, but for scrolling, which has no list.
      const isList = rank === 'axis' && !key.startsWith('scroll');
      const value = isList ? [length, length] : (word ?? length);
      return request(key, value, rank, [
        [kebab(key), word ?? LENGTHS[`n${i}`]],
      ]);
    });
    all.push(...own);
    for (const a of own) for (const b of own) if (a !== b) list.push([a, b]);
  }
  return { list, all };
}

// Requests of other families: they meet borders only through `border-image`.
function others(mode) {
  const single = (key, value, css = value, rank = 'logical') =>
    request(key, value, rank, [[kebab(key), css]]);
  const out = [
    single('borderTopLeftRadius', token('radii.s'), '12px', 'physical'),
    single('borderStartStartRadius', token('radii.r'), '6px'),
    single('borderStartEndRadius', token('radii.s'), '12px'),
    request('borderRadius', token('radii.r'), 'part', [
      ['border-radius', '6px'],
    ]),
    single('outlineStyle', 'dashed'),
    single('outlineColor', token('colors.green'), COLORS.green),
    single('outlineWidth', token('borderWidths.mid'), WIDTHS.mid),
    single('outlineOffset', '-4px'),
    single('outlineOffset', token('spacing.in'), '-3px'),
    single('borderCollapse', 'collapse'),
    single('borderSpacing', token('spacing.gap'), '7px'),
    single(
      'borderImageSource',
      ['$resource', 'fade'],
      `linear-gradient(${COLORS.red},${COLORS.blue})`,
    ),
    single('borderImageSlice', '30%'),
    single('borderImageWidth', 2),
    single('borderImageOutset', '2px'),
    single('borderImageRepeat', 'round'),
  ];
  if (mode !== 'property-specificity') return out;
  out.push(
    request('outline', [{ outlineStyle: 'solid' }], 'part', [
      ['outline-width', 'initial'],
      ['outline-style', 'solid'],
      ['outline-color', 'initial'],
    ]),
    request(
      'borderImage',
      [{ borderImageSource: 'none', borderImageSlice: 1 }],
      'part',
      [
        ['border-image-source', 'none'],
        ['border-image-slice', '1'],
        ['border-image-width', 'initial'],
        ['border-image-outset', 'initial'],
        ['border-image-repeat', 'initial'],
      ],
    ),
  );
  return out;
}

const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(
  (corner) => `border-${corner}-radius`,
);

/** The plain rules of a case. In the default mode: what a later request of a
 * key replaces, then by rank. In the two other modes a later request wins. */
function plainCss(list, selector, styleResolution) {
  if (styleResolution !== 'property-specificity') {
    return `${selector}{${list
      .flatMap((one) => one.declarations.map((d) => d.join(':')))
      .join(';')}}`;
  }
  const last = new Map();
  for (const one of list) {
    last.delete(one.key);
    last.set(one.key, one);
  }
  // The sort is stable: within a level the later request wins.
  return [...last.values()]
    .sort((a, b) => a.rank - b.rank)
    .map(
      (one) =>
        `${selector}{${one.declarations.map((d) => d.join(':')).join(';')}}`,
    )
    .join('');
}

// What names a request in the list: its key, and for the two forms of one key
// what sets them apart.
const label = (one) =>
  one.key === 'border' && one.style.border[0].borderColor == null
    ? 'border(style)'
    : one.key;

function pairs(mode) {
  const borders = requests(mode);
  const list = [];
  for (const a of borders) {
    for (const b of borders) if (a !== b) list.push([a, b]);
  }
  return { list, all: borders };
}

function groups(mode) {
  const all = [...requests(mode), ...others(mode)];
  const list = [];
  let seed = 0x59;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  while (list.length < RANDOM) {
    const one = Array.from(
      { length: 2 + next(3) },
      () => all[next(all.length)],
    );
    list.push(one);
  }
  return { list, all };
}

const READ = [
  ...SIDES.flatMap((s) =>
    ['width', 'style', 'color'].map((p) => `border-${s}-${p}`),
  ),
  ...CORNERS,
  ...IMAGE,
  'outline-width',
  'outline-style',
  'outline-color',
  'outline-offset',
  'border-collapse',
  'border-spacing',
];

async function compareInBrowser(
  styleResolution,
  design,
  { list, all },
  read = READ,
) {
  const system = compiler.buildDesignSystem(design);
  // One namespace per request, composed by `props` in the order of the case.
  const result = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: Object.fromEntries(all.map((one, i) => [`n${i}`, one.style])),
    options: { styleResolution },
  });
  const refs = all.map((_, i) =>
    JSON.parse(
      JSON.stringify(toStyleRef(result.compiled[`n${i}`], 'ce051-cascade')),
    ),
  );
  const sheet = compiler.processStylexRules(
    Object.entries(result.injected).map(([key, rule]) => [
      key,
      rule,
      rule.priority,
    ]),
    { useLayers: false },
  );
  const scenes = list.map((one, i) => ({
    ours: props(...one.map((r) => refs[all.indexOf(r)])).className,
    plain: plainCss(one, `.p${i}`, styleResolution),
  }));
  const html = [
    // A width shows only with a style, so each side has one of its own, below the classes.
    '<!doctype html><meta charset="utf-8"><style>div{border-style:dotted}',
    system.renderCss(),
    sheet,
    scenes.map((s) => s.plain).join(''),
    '</style><body style="color:#123456"><div id="stage"></div><pre id="out"></pre><script>',
    `const scenes=${JSON.stringify(scenes.map((s, i) => [s.ours, `p${i}`]))};`,
    `const modes=${JSON.stringify(MODES)};const names=${JSON.stringify(read)};`,
    'const stage=document.getElementById("stage");const out={};',
    'for(const [mode,css] of Object.entries(modes)){',
    'stage.innerHTML=scenes.map(([a,b])=>`<div style="${css}"><div class="${a}">x</div><div class="${b}">x</div></div>`).join("");',
    'out[mode]=[...stage.children].map((box)=>[...box.children].map((el)=>{const s=getComputedStyle(el);return names.map((n)=>s.getPropertyValue(n))}));}',
    'document.getElementById("out").textContent=btoa(JSON.stringify(out));',
    '</script>',
  ].join('');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-border-'));
  try {
    const page = path.join(directory, 'page.html');
    fs.writeFileSync(page, html);
    const run = spawnSync(
      BROWSER,
      [
        '--headless=new',
        '--disable-gpu',
        `--user-data-dir=${path.join(directory, 'profile')}`,
        '--dump-dom',
        `file://${page}`,
      ],
      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 240000 },
    );
    // An answer of many megabytes: an expression can use all its stack on it.
    const text = run.stdout ?? '';
    const [open, close] = ['<pre id="out">', '</pre>'];
    const start = text.indexOf(open) + open.length;
    const end = text.indexOf(close, start);
    if (start < open.length || end <= start) {
      throw new Error(
        `CE-05.1 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${run.error ?? run.stderr}`,
      );
    }
    const computed = JSON.parse(
      Buffer.from(text.slice(start, end), 'base64').toString(),
    );
    const differences = [];
    for (const [mode, boxes] of Object.entries(computed)) {
      boxes.forEach(([ours, plain], i) => {
        const names = read.filter((_, n) => ours[n] !== plain[n]);
        if (names.length > 0) {
          differences.push({
            mode,
            case: list[i].map(label).join(' + '),
            names,
          });
        }
      });
    }
    return differences;
  } finally {
    // A helper process of the browser can still write in its profile.
    await fs.promises.rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 100,
    });
  }
}

test('default mode: every pair of the other families is the plain CSS', async () => {
  const set = familyPairs();
  const found = await compareInBrowser(
    'property-specificity',
    familyDesign,
    set,
    FAMILY_READ,
  );
  process.stdout.write(
    `side families: ${set.list.length} pairs x ${Object.keys(MODES).length} writing modes, ${found.length} differences\n`,
  );
  expect(found.slice(0, 12)).toEqual([]);
}, 300000);

const KNOWN = path.join(__dirname, 'border-cascade-known.v1.json');
const STYLE_RESOLUTIONS = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];

/** One line a pair: the longhands that differ, in each writing mode. */
function named(differences) {
  const lines = new Map();
  for (const { mode, case: pair, names } of differences) {
    if (!lines.has(pair)) lines.set(pair, []);
    lines.get(pair).push(`${mode}: ${names.join(' ')}`);
  }
  return [...lines].map(([pair, list]) => `${pair} | ${list.join(' | ')}`);
}

test.each(STYLE_RESOLUTIONS)(
  '%s: the pairs that differ from plain CSS are the listed ones',
  async (styleResolution) => {
    const set = pairs(styleResolution);
    const found = named(await compareInBrowser(styleResolution, existing, set));
    process.stdout.write(
      `border cascade ${styleResolution}: ${set.list.length} pairs x ${Object.keys(MODES).length} writing modes, ${found.length} pairs differ\n`,
    );
    const known = fs.existsSync(KNOWN)
      ? JSON.parse(fs.readFileSync(KNOWN, 'utf8'))
      : {};
    if (process.env.PMS_UPDATE_BORDER_CASCADE === '1') {
      if (found.length > 0) known[styleResolution] = found;
      else delete known[styleResolution];
      fs.writeFileSync(KNOWN, `${JSON.stringify(known, null, 2)}\n`);
    }
    expect(found).toEqual(known[styleResolution] ?? []);
  },
  300000,
);

// Legacy `borderRadius` expands to logical corners, so an earlier physical
// corner stays. Outlines, tables and border images are exact in every mode.
const OTHER_INHERITED = {
  'property-specificity': [],
  'application-order': [],
  'legacy-expand-shorthands': ['border-top-left-radius'],
};
const SIDE_LONGHAND = /^border-(top|right|bottom|left)-(width|style|color)$/;

test.each(STYLE_RESOLUTIONS)(
  '%s: groups with the new rows render as the plain CSS does',
  async (styleResolution) => {
    const set = groups(styleResolution);
    const differences = await compareInBrowser(
      styleResolution,
      definition,
      set,
    );
    process.stdout.write(
      `border cascade ${styleResolution}: ${set.list.length} groups, ${differences.length} differences\n`,
    );
    const elsewhere = new Set(
      differences.flatMap(({ names }) =>
        names.filter((name) => !SIDE_LONGHAND.test(name)),
      ),
    );
    expect([...elsewhere]).toEqual(OTHER_INHERITED[styleResolution]);
    if (styleResolution === 'property-specificity') {
      expect(differences.slice(0, 12)).toEqual([]);
    }
  },
  300000,
);

test.each(STYLE_RESOLUTIONS)(
  '%s: each corner alone has the radius of the plain CSS',
  async (styleResolution) => {
    const all = [
      'TopLeft',
      'TopRight',
      'BottomRight',
      'BottomLeft',
      'StartStart',
      'StartEnd',
      'EndEnd',
      'EndStart',
    ].map((corner) =>
      request(`border${corner}Radius`, token('radii.s'), 'part', [
        [kebab(`border${corner}Radius`), '12px'],
      ]),
    );
    const set = { list: all.map((one) => [one]), all };
    expect(await compareInBrowser(styleResolution, existing, set)).toEqual([]);
  },
  60000,
);

test('the two sides of an axis in one value are those of the plain CSS', async () => {
  // Only this mode writes a tuple.
  const mode = 'property-specificity';
  const [thin, thick] = Object.keys(WIDTHS).map(width);
  const list = ['Block', 'Inline'].flatMap((axis) => {
    const pair = (part, start, end) =>
      request(`border${axis}${part}`, [start[0], end[0]], 'part', [
        [kebab(`border${axis}${part}`), `${start[1]} ${end[1]}`],
      ]);
    const styles = pair('Style', ['solid', 'solid'], ['dashed', 'dashed']);
    return [[styles], [styles, pair('Width', thin, thick)]];
  });
  const set = { list, all: [...new Set(list.flat())] };
  expect(await compareInBrowser(mode, existing, set)).toEqual([]);
}, 60000);
