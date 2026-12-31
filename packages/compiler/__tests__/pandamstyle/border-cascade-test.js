/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.1 (#59): order and resets of borders, radii, outlines, table borders
 * and border images. What the compiler and `props` render is compared, by
 * computed value in Chromium, with the same requests written as plain CSS,
 * left-to-right, right-to-left, `vertical-rl` and `vertical-lr`.
 *
 * The plain CSS and its precedence (`RANK`) are written here, not derived from
 * the compiler: the priority levels of `main`, and the later request wins
 * within a level. The cases are:
 *
 * - every ordered pair of border requests, in vocabulary that `main` has. The
 *   pairs that `main` renders unlike the plain CSS are listed by name in
 *   `border-cascade-known.v1.json` (issue #488, and CE-02.3 for the two modes
 *   without records). A new difference fails, and so does a removed one;
 * - `PMS_BORDER_CASCADE_CASES` seeded groups of up to four requests (200 by
 *   default), with the rows of CE-05.1. A group holds no two requests of one
 *   level that set a common longhand, as their order is the one of #488.
 *
 * `PMS_UPDATE_BORDER_CASCADE=1` rewrites the list. It was written by this
 * file on `main` at 5395aceb, where the pair tests run unchanged.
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

const open = (value) => ({ value, visibility: 'public' });
const COLORS = { red: '#ff0000', green: '#00ff00', blue: '#0000ff' };
const WIDTHS = { thin: '2px', mid: '5px', big: '9px' };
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
    borderStyle: { values: ['solid', 'dashed', 'none'] },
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
      ].map((side) => [
        `border${side}Style`,
        { values: ['solid', 'dashed', 'dotted', 'none'] },
      ]),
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

// The priority levels of `main`, the lowest first: 1000, 2000, 3000, the
// block-side longhands just above, then 4000.
const RANK = {
  border: 1,
  axisRecord: 1,
  part: 2,
  logicalSideRecord: 2,
  physicalSideRecord: 2,
  blockPart: 3,
  logical: 3,
  blockSide: 4,
  physical: 5,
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
  const full = [width('mid'), 'solid', color('red')];
  const other = [width('big'), 'dashed', color('green')];
  if (mode === 'property-specificity') {
    for (const parts of [full, [null, 'dashed', null]]) {
      add(record('border', 'border', SIDES, parts, true));
    }
    add(
      record('borderBlock', 'axisRecord', ['block-start', 'block-end'], other),
      record(
        'borderInline',
        'axisRecord',
        ['inline-start', 'inline-end'],
        other,
      ),
    );
    for (const side of ['BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd']) {
      add(
        record(
          `border${side}`,
          'logicalSideRecord',
          [kebab(side).slice(1)],
          [width('big'), 'dotted', color('blue')].map((v) =>
            v === 'dotted' ? 'solid' : v,
          ),
        ),
      );
    }
    for (const side of SIDES) {
      const name = side[0].toUpperCase() + side.slice(1);
      add(
        record(
          `border${name}`,
          'physicalSideRecord',
          [side],
          [width('thin'), 'solid', color('green')],
        ),
      );
    }
  }
  // The shorthands of one part, and the logical colour shorthands.
  add(
    request('borderColor', color('blue')[0], 'part', [
      ['border-color', COLORS.blue],
    ]),
    request('borderStyle', 'dashed', 'part', [['border-style', 'dashed']]),
    request('borderWidth', width('thin')[0], 'part', [
      ['border-width', WIDTHS.thin],
    ]),
    request('borderInlineColor', color('red')[0], 'part', [
      ['border-inline-color', COLORS.red],
    ]),
    request('borderBlockColor', color('green')[0], 'blockPart', [
      ['border-block-color', COLORS.green],
    ]),
  );
  for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
    const css = `border-${side.toLowerCase()}`;
    add(
      request(`border${side}Color`, color('red')[0], 'physical', [
        [`${css}-color`, COLORS.red],
      ]),
      request(`border${side}Style`, 'dotted', 'physical', [
        [`${css}-style`, 'dotted'],
      ]),
      request(`border${side}Width`, width('big')[0], 'physical', [
        [`${css}-width`, WIDTHS.big],
      ]),
    );
  }
  for (const side of ['BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd']) {
    const css = `border${kebab(side)}`;
    const rank = side.startsWith('Block') ? 'blockSide' : 'logical';
    add(
      request(`border${side}Color`, color('green')[0], rank, [
        [`${css}-color`, COLORS.green],
      ]),
      request(`border${side}Style`, 'solid', rank, [[`${css}-style`, 'solid']]),
      request(`border${side}Width`, width('mid')[0], rank, [
        [`${css}-width`, WIDTHS.mid],
      ]),
    );
  }
  return out;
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

const LONGHANDS = {
  'border-color': SIDES.map((s) => `border-${s}-color`),
  'border-style': SIDES.map((s) => `border-${s}-style`),
  'border-width': SIDES.map((s) => `border-${s}-width`),
  'border-inline-color': [
    'border-inline-start-color',
    'border-inline-end-color',
  ],
  'border-block-color': ['border-block-start-color', 'border-block-end-color'],
  'border-radius': ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(
    (c) => `border-${c}-radius`,
  ),
};
/** The longhands a request sets, with logical names mapped in `mode`. */
function sets(one, mode) {
  const side = {
    ltr: ['top', 'bottom', 'left', 'right'],
    rtl: ['top', 'bottom', 'right', 'left'],
    'vertical-rl': ['right', 'left', 'top', 'bottom'],
    'vertical-lr': ['left', 'right', 'top', 'bottom'],
  }[mode];
  const logical = ['block-start', 'block-end', 'inline-start', 'inline-end'];
  return one.declarations
    .flatMap(([name]) => LONGHANDS[name] ?? [name])
    .map((name) =>
      logical.reduce((n, l, i) => n.replace(`-${l}-`, `-${side[i]}-`), name),
    );
}

function hasOrder(list) {
  return list.every((a, i) =>
    list.slice(i + 1).every(
      (b) =>
        a.key === b.key ||
        a.rank !== b.rank ||
        Object.keys(MODES).every((mode) => {
          const own = sets(a, mode);
          return !sets(b, mode).some((name) => own.includes(name));
        }),
    ),
  );
}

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
    if (hasOrder(one)) list.push(one);
  }
  return { list, all };
}

const READ = [
  ...SIDES.flatMap((s) =>
    ['width', 'style', 'color'].map((p) => `border-${s}-${p}`),
  ),
  ...LONGHANDS['border-radius'],
  ...IMAGE,
  'outline-width',
  'outline-style',
  'outline-color',
  'outline-offset',
  'border-collapse',
  'border-spacing',
];

async function compareInBrowser(styleResolution, design, { list, all }) {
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
    '<!doctype html><meta charset="utf-8"><style>',
    system.renderCss(),
    sheet,
    scenes.map((s) => s.plain).join(''),
    '</style><body style="color:#123456"><div id="stage"></div><pre id="out"></pre><script>',
    `const scenes=${JSON.stringify(scenes.map((s, i) => [s.ours, `p${i}`]))};`,
    `const modes=${JSON.stringify(MODES)};const names=${JSON.stringify(READ)};`,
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
    const found = /<pre id="out">([^<]+)<\/pre>/.exec(run.stdout ?? '');
    if (found == null) {
      throw new Error(
        `CE-05.1 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${run.error ?? run.stderr}`,
      );
    }
    const read = JSON.parse(Buffer.from(found[1], 'base64').toString());
    const differences = [];
    for (const [mode, boxes] of Object.entries(read)) {
      boxes.forEach(([ours, plain], i) => {
        const names = READ.filter((_, n) => ours[n] !== plain[n]);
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
      known[styleResolution] = found;
      fs.writeFileSync(KNOWN, `${JSON.stringify(known, null, 2)}\n`);
    }
    expect(found).toEqual(known[styleResolution]);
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
