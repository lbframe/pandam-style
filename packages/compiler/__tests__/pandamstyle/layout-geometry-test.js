/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.1 (#51): element boxes of what the compiler and `props` render,
 * against the same declarations written as plain CSS, left-to-right,
 * right-to-left, `vertical-rl` and `vertical-lr`, in a narrow and a wide
 * window.
 *
 * The cases are every approved keyword of the layout rows, every logical and
 * physical side, fixed and sticky positioning, `inline-grid`, intrinsic sizes,
 * ratios and the flex tuples, then `PMS_LAYOUT_CASES` seeded combinations of
 * them (120 by default).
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
const RANDOM_CASES = Number(process.env.PMS_LAYOUT_CASES ?? 120);

const MODES = {
  ltr: 'writing-mode:horizontal-tb;direction:ltr',
  rtl: 'writing-mode:horizontal-tb;direction:rtl',
  'vertical-rl': 'writing-mode:vertical-rl;direction:ltr',
  'vertical-lr': 'writing-mode:vertical-lr;direction:ltr',
};
const VIEWPORTS = ['360,640', '1280,800'];

const open = (value) => ({ value, visibility: 'public' });
const TOKENS = {
  spacing: { s: open('7px'), m: open('19px'), n: open('-11px') },
  sizes: { m: open('6rem') },
  ratios: { video: open('16 / 9') },
};
const sizeToken = token('sizes.m');
const ratio = token('ratios.video');
const s = token('spacing.s');
const m = token('spacing.m');
const n = token('spacing.n');
// What a token reference reads as in the plain stylesheet.
const PLAIN = new Map([
  [s, '7px'],
  [m, '19px'],
  [n, '-11px'],
  [sizeToken, '6rem'],
  [ratio, '16 / 9'],
]);

const kebab = (key) => key.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);

const LOGICAL = ['BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd'];
const PHYSICAL = ['Top', 'Right', 'Bottom', 'Left'];
const SIZE_ROWS = [
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'inlineSize',
  'blockSize',
  'minInlineSize',
  'minBlockSize',
  'maxInlineSize',
  'maxBlockSize',
];
const SIZE_VALUES = [
  '40px',
  '50%',
  'min-content',
  'max-content',
  'fit-content',
  sizeToken,
];
const SELF = ['center', 'start', 'end', 'flex-start', 'flex-end'];
const OWN = [...SELF, 'self-start', 'self-end'];
const SPREAD = ['space-between', 'space-around', 'space-evenly'];
const BASELINES = ['baseline', 'first baseline', 'last baseline'];
const ALIGNMENT = {
  // [the element it styles, its keywords]
  alignItems: ['box', ['normal', 'stretch', ...BASELINES, ...OWN]],
  alignContent: [
    'box',
    ['normal', 'stretch', ...BASELINES, ...SELF, ...SPREAD],
  ],
  justifyContent: [
    'box',
    ['normal', 'stretch', ...SELF, 'left', 'right', ...SPREAD],
  ],
  justifyItems: [
    'box',
    ['normal', 'stretch', 'baseline', ...OWN, 'left', 'right'],
  ],
  placeItems: ['box', ['normal', 'stretch', 'baseline', ...OWN]],
  placeContent: ['box', ['normal', 'stretch', ...SELF, ...SPREAD]],
  alignSelf: ['item', ['auto', 'stretch', ...BASELINES, ...OWN]],
  justifySelf: [
    'item',
    ['auto', 'stretch', 'baseline', ...OWN, 'left', 'right'],
  ],
  placeSelf: ['item', ['auto', 'stretch', 'baseline', ...OWN]],
};

// The fixtures: plain CSS that no case changes, and the markup around the box
// that a case styles (`.box`) and one of its children (`.item`).
const ITEMS =
  '<i>one</i><i class="item">two words here</i><i style="font-size:28px">3</i>';
const FIXTURES = {
  block: {
    css: '.root{inline-size:300px;block-size:240px;position:relative}.box{outline:1px solid}',
    html: (box, item) =>
      `<div class="box ${box}"><i class="item ${item}">some longer words to wrap</i></div><i>after</i>`,
  },
  flex: {
    css: '.root{position:relative}.box{display:flex;flex-wrap:wrap;inline-size:260px;block-size:220px}i{padding:3px;outline:1px solid}',
    html: (box, item) =>
      `<div class="box ${box}">${ITEMS.replace('item', `item ${item}`)}<i style="inline-size:120px">four</i><i style="inline-size:130px">five</i></div>`,
  },
  grid: {
    css: '.root{position:relative}.box{display:grid;grid-template-columns:70px 90px;grid-auto-rows:60px;inline-size:260px;block-size:220px}i{outline:1px solid}',
    html: (box, item) =>
      `<div class="box ${box}">${ITEMS.replace('item', `item ${item}`)}</div>`,
  },
  inline: {
    css: '.root{inline-size:320px}.box{grid-template-columns:40px 50px;outline:1px solid}',
    html: (box, item) =>
      `<span>before </span><span class="box ${box}"><i class="item ${item}">a</i><i>bb</i><i>c</i></span><span> after</span>`,
  },
  position: {
    css: '.root{position:relative;inline-size:300px;block-size:200px;margin:30px}.box{inline-size:60px;block-size:40px;outline:1px solid}',
    html: (box) => `<div class="box ${box}">box</div>`,
  },
  sticky: {
    css: '.scroll{overflow:auto;inline-size:200px;block-size:120px;position:relative}.box{inline-size:50px;block-size:30px;outline:1px solid}.pad{inline-size:80px;block-size:50px}.long{inline-size:80px;block-size:500px}',
    html: (box) =>
      `<div class="scroll"><div class="pad"></div><div class="box ${box}">s</div><div class="long"></div></div>`,
  },
};

/** One case: a fixture, the styles of its `box` and `item`, and plain CSS. */
function declarationsText(style) {
  return Object.entries(style)
    .map(([key, value]) => `${kebab(key)}:${PLAIN.get(value) ?? value}`)
    .join(';');
}
const single = (fixture, target, style, plain = declarationsText(style)) => ({
  fixture,
  [target]: style,
  [`${target}Plain`]: plain,
});

function keywordCases() {
  const cases = [];
  for (const [key, [target, values]] of Object.entries(ALIGNMENT)) {
    for (const value of values) {
      for (const fixture of ['flex', 'grid']) {
        cases.push(single(fixture, target, { [key]: value }));
      }
    }
  }
  for (const value of ['nowrap', 'wrap', 'wrap-reverse']) {
    cases.push(single('flex', 'box', { flexWrap: value }));
  }
  for (const value of [-1, 0, 2]) {
    cases.push(single('flex', 'item', { order: value }));
  }
  for (const value of ['row', 'row-reverse', 'column', 'column-reverse']) {
    cases.push(single('flex', 'box', { flexDirection: value }));
  }
  for (const value of ['visible', 'hidden', 'collapse']) {
    cases.push(single('flex', 'item', { visibility: value }));
  }
  for (const value of ['visible', 'hidden', 'auto']) {
    cases.push(single('block', 'item', { contentVisibility: value }));
  }
  for (const value of [
    'none',
    'strict',
    'content',
    'size',
    'inline-size',
    'layout',
    'style',
    'paint',
  ]) {
    cases.push(single('block', 'item', { contain: value }));
    cases.push(single('flex', 'box', { contain: value }));
  }
  // Containment makes the box the containing block of a fixed child.
  for (const value of ['none', 'strict', 'content', 'layout', 'paint']) {
    for (const position of ['fixed', 'absolute']) {
      cases.push({
        ...single('flex', 'box', { contain: value }),
        ...single('flex', 'item', { position, insetBlockStart: s }),
      });
    }
  }
  for (const value of ['auto', 'isolate']) {
    cases.push(single('flex', 'box', { isolation: value }));
  }
  for (const value of ['flex', 'inline-flex', 'grid', 'inline-grid']) {
    cases.push(single('inline', 'box', { display: value }));
  }
  for (const value of ['inline', 'block', 'inline-block', 'contents', 'none']) {
    cases.push(single('inline', 'box', { display: value }));
    cases.push(single('flex', 'item', { display: value }));
  }
  cases.push(single('flex', 'box', { display: 'flow-root' }));
  for (const value of ['content-box', 'border-box']) {
    cases.push(
      single('block', 'box', {
        boxSizing: value,
        inlineSize: '50%',
        paddingInlineStart: m,
      }),
    );
  }
  return cases;
}

function sizeCases() {
  const cases = [];
  for (const key of SIZE_ROWS) {
    const initial = key.startsWith('max') ? 'none' : 'auto';
    for (const value of [...SIZE_VALUES, initial]) {
      cases.push(single('block', 'item', { [key]: value }));
      cases.push(single('flex', 'item', { [key]: value }));
    }
  }
  // The sizes that a consumer of Alpha 2 asked for (REQ-09).
  for (const key of ['width', 'minWidth', 'maxWidth', 'height']) {
    for (const value of ['6px', '12px', '18px', '220px', '420px', '46ch']) {
      cases.push(single('block', 'item', { [key]: value }));
    }
  }
  cases.push(single('block', 'item', { width: '62ch' }));
  for (const value of [
    'auto',
    'content',
    '0',
    '0%',
    '40px',
    '50%',
    'min-content',
    'max-content',
    'fit-content',
  ]) {
    cases.push(single('flex', 'item', { flexBasis: value, flexGrow: 1 }));
    cases.push(single('flex', 'item', { flexBasis: value }));
  }
  for (const key of ['inlineSize', 'blockSize']) {
    cases.push(
      single('block', 'item', {
        aspectRatio: ratio,
        [key]: '50%',
      }),
    );
  }
  // `flex: none`, the approved tuple and their longhands reset alike.
  cases.push(
    single('flex', 'item', { flex: 'none' }, 'flex:none'),
    single('flex', 'item', { flex: [1, 1, '0%'] }, 'flex:1 1 0%'),
    single('flex', 'item', { flex: 1 }, 'flex:1'),
    single(
      'flex',
      'item',
      { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
      'flex:none',
    ),
    single(
      'flex',
      'item',
      { flexGrow: 1, flexShrink: 1, flexBasis: '0%' },
      'flex:1 1 0%',
    ),
  );
  return cases;
}

function sideCases() {
  const cases = [];
  for (const side of [...LOGICAL, ...PHYSICAL]) {
    for (const value of [s, n, 'auto']) {
      cases.push(single('flex', 'item', { [`margin${side}`]: value }));
    }
    cases.push(single('block', 'box', { [`margin${side}`]: m }));
    cases.push(single('flex', 'item', { [`padding${side}`]: m }));
    const inset = LOGICAL.includes(side) ? `inset${side}` : side.toLowerCase();
    for (const value of [m, n, '10%', 'auto']) {
      for (const position of ['absolute', 'fixed', 'relative']) {
        cases.push(single('position', 'box', { position, [inset]: value }));
      }
    }
    for (const value of [s, 'auto']) {
      cases.push(
        single('sticky', 'box', { position: 'sticky', [inset]: value }),
      );
    }
  }
  for (const value of ['static', 'relative', 'absolute', 'fixed', 'sticky']) {
    cases.push(
      single('position', 'box', { position: value, insetBlockStart: m }),
    );
  }
  for (const axis of ['Block', 'Inline']) {
    const sides = `${axis.toLowerCase()}`;
    cases.push(
      single(
        'flex',
        'item',
        { [`margin${axis}`]: [s, m] },
        `margin-${sides}:7px 19px`,
      ),
      single(
        'flex',
        'item',
        { [`padding${axis}`]: [s, m] },
        `padding-${sides}:7px 19px`,
      ),
      single(
        'position',
        'box',
        { position: 'absolute', [`inset${axis}`]: [s, m] },
        `position:absolute;inset-${sides}:7px 19px`,
      ),
    );
  }
  return cases;
}

/** Seeded combinations: two or three declarations on the box and the item. */
function randomCases(count, pool) {
  let seed = 0x5eed;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  const byFixture = new Map();
  for (const c of pool) {
    if (!byFixture.has(c.fixture)) byFixture.set(c.fixture, []);
    byFixture.get(c.fixture).push(c);
  }
  const fixtures = [...byFixture.keys()];
  return Array.from({ length: count }, (_, i) => {
    const fixture = fixtures[i % fixtures.length];
    const list = byFixture.get(fixture);
    const out = { fixture };
    for (let taken = 2 + next(2); taken > 0; taken--) {
      const pick = list[next(list.length)];
      for (const target of ['box', 'item']) {
        const style = pick[target];
        // One value per property: a later declaration would win by priority,
        // not by source order as it does in the plain rule.
        if (
          style == null ||
          Object.keys(style).some((key) => overlaps(out[target], key))
        ) {
          continue;
        }
        out[target] = { ...out[target], ...style };
        const plain = `${target}Plain`;
        out[plain] =
          out[plain] == null ? pick[plain] : `${out[plain]};${pick[plain]}`;
      }
    }
    return out;
  });
}

// A shorthand and its longhands, or two names of one computed value.
const FAMILIES =
  /^(flex|margin|padding|inset|top|right|bottom|left|place|align|justify|width|height|min|max|inlineSize|blockSize)/;
const familyOf = (key) => {
  const head = FAMILIES.exec(key)?.[1] ?? key;
  if (/^(top|right|bottom|left)$/.test(head)) return 'inset';
  if (/^(align|justify)$/.test(head)) return 'place';
  if (/^(width|height|min|max|inlineSize|blockSize)$/.test(head)) return 'size';
  return head;
};
const overlaps = (style, key) =>
  style != null &&
  Object.keys(style).some((other) => familyOf(other) === familyOf(key));

function designSystem(cases) {
  const values = {};
  for (const c of cases) {
    for (const style of [c.box, c.item]) {
      for (const [key, value] of Object.entries(style ?? {})) {
        // Token references, tuples and `flex` need no approved literal.
        if (typeof value === 'object' || key === 'flex') continue;
        (values[key] ??= new Set()).add(value);
      }
    }
  }
  // Every row takes the tokens of the cases, and the values they use.
  const propertyDomains = {};
  for (const [key, set] of Object.entries(values)) {
    propertyDomains[key] = { values: [...set] };
  }
  const spacing = [
    ...LOGICAL.flatMap((side) => [
      `margin${side}`,
      `padding${side}`,
      `inset${side}`,
    ]),
    ...PHYSICAL.flatMap((side) => [
      `margin${side}`,
      `padding${side}`,
      side.toLowerCase(),
    ]),
  ];
  for (const key of spacing) {
    propertyDomains[key] = { ...propertyDomains[key], tokens: ['spacing'] };
  }
  for (const key of SIZE_ROWS) {
    propertyDomains[key] = { ...propertyDomains[key], tokens: ['sizes'] };
  }
  propertyDomains.aspectRatio = { tokens: ['ratios'] };
  // An override keeps what the patterns emit.
  const emitted = {
    alignItems: ['stretch', 'flex-start', 'flex-end', 'center', 'baseline'],
    justifyContent: ['flex-start', 'flex-end', 'center', ...SPREAD.slice(0, 2)],
    display: ['flex', 'grid'],
    flexDirection: ['row', 'column'],
  };
  for (const [key, list] of Object.entries(emitted)) {
    propertyDomains[key] = {
      values: [...new Set([...(propertyDomains[key]?.values ?? []), ...list])],
    };
  }
  return compiler.buildDesignSystem({
    systemId: 'ce041-geometry',
    tokens: TOKENS,
    propertyDomains,
  });
}

function render(cases) {
  const ds = designSystem(cases);
  const namespaces = {};
  cases.forEach((c, i) => {
    for (const target of ['box', 'item']) {
      if (c[target] != null) namespaces[`${target}${i}`] = c[target];
    }
  });
  const result = compiler.compileStyles({
    registry: ds.registry,
    varsByToken: ds.varsByToken,
    namespaces,
  });
  const className = (name) =>
    result.compiled[name] == null
      ? ''
      : props(
          JSON.parse(
            JSON.stringify(toStyleRef(result.compiled[name], 'ce041-geometry')),
          ),
        ).className;
  const scenes = cases.map((c, i) => {
    const fixture = FIXTURES[c.fixture];
    const plainCss = ['box', 'item']
      .filter((target) => c[target] != null)
      // The class is doubled so the case wins over the fixture, as the
      // compiled rules do in a layer above it.
      .map(
        (target) =>
          `.p-${target}.p-${target}.p-${target}{${c[`${target}Plain`]}}`,
      )
      .join('');
    return [
      c.fixture,
      fixture.html(className(`box${i}`), className(`item${i}`)),
      fixture.html(
        c.box == null ? '' : 'p-box',
        c.item == null ? '' : 'p-item',
      ),
      plainCss,
    ];
  });
  return {
    scenes,
    compiledCss: `${ds.renderCss()}\n${compiler.renderCss(result.injected)}`,
  };
}

/** Lays every scene out twice in one page and returns the boxes that differ. */
function measure({ scenes, compiledCss }, viewport) {
  const base = Object.fromEntries(
    Object.entries(FIXTURES).map(([name, f]) => [name, f.css]),
  );
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;font:14px/1.3 monospace}i{display:block;font-style:normal}
    </style><style id="fixture"></style><style id="case"></style><div id="host"></div><script>
    const scenes = ${JSON.stringify(scenes)};
    const base = ${JSON.stringify(base)};
    const modes = ${JSON.stringify(MODES)};
    const compiled = ${JSON.stringify(compiledCss)};
    const host = document.getElementById('host');
    const layer = (css) => '@layer fixture {' + css + '}';
    function boxes(mode, fixture, markup, css) {
      document.getElementById('fixture').textContent = layer(base[fixture]);
      document.getElementById('case').textContent = css;
      host.innerHTML = '<div class="root" style="' + modes[mode] + '">' + markup + '</div>';
      for (const scroll of host.querySelectorAll('.scroll')) {
        scroll.scrollTop = 90;
        scroll.scrollLeft = mode === 'vertical-rl' || mode === 'rtl' ? -90 : 90;
      }
      return [...host.querySelectorAll('.root, .root *')].map((el) => {
        const r = el.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100) / 100).join(',') +
          ' ' + getComputedStyle(el).visibility;
      });
    }
    const different = [];
    let compared = 0;
    let moved = 0;
    for (const mode of Object.keys(modes)) {
      for (let i = 0; i < scenes.length; i++) {
        const [fixture, ours, plain, plainCss] = scenes[i];
        const a = boxes(mode, fixture, ours, compiled);
        const b = boxes(mode, fixture, plain, plainCss);
        compared += a.length;
        if (JSON.stringify(a) !== JSON.stringify(b)) different.push([mode, i, a, b]);
        const none = boxes(mode, fixture, plain, '');
        if (JSON.stringify(b) !== JSON.stringify(none)) moved++;
      }
    }
    // Controls: in a vertical writing mode the end of the block axis is not the
    // bottom, and a sticky box moves. The comparison must see both.
    const side = (css) => JSON.stringify(boxes('vertical-rl', 'flex',
      FIXTURES_HTML, '.p-item.p-item{' + css + '}'));
    const stuck = (css) => JSON.stringify(boxes('ltr', 'sticky',
      STICKY_HTML, '.p-box.p-box{' + css + '}'));
    const control = side('margin-block-end:19px') !== side('margin-bottom:19px') &&
      stuck('position:sticky;top:7px') !== stuck('position:static');
    document.title = 'R' + btoa(JSON.stringify({ compared, moved, control, different: different.slice(0, 5), count: different.length }));
  </script>`
    .replace('FIXTURES_HTML', JSON.stringify(FIXTURES.flex.html('', 'p-item')))
    .replace('STICKY_HTML', JSON.stringify(FIXTURES.sticky.html('p-box')));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-geometry-'));
  try {
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(file, html);
    const child = spawnSync(
      BROWSER,
      [
        '--headless',
        '--disable-gpu',
        `--window-size=${viewport}`,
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

const fixed = [...keywordCases(), ...sizeCases(), ...sideCases()];
const cases = [...fixed, ...randomCases(RANDOM_CASES, fixed)];
const rendered = render(cases);

test.each(VIEWPORTS)('boxes match plain CSS in a %s window', (viewport) => {
  const result = measure(rendered, viewport);
  const scenes = cases.length * Object.keys(MODES).length;
  // Counts of the run, for the record.
  process.stdout.write(
    `layout geometry ${viewport}: ${cases.length} cases (${RANDOM_CASES} seeded), ` +
      `${scenes} scenes, ${result.compared} element boxes, ` +
      `${result.moved} scenes where the case changes a box, ` +
      `${result.count} differences\n`,
  );
  expect(result.control).toBe(true);
  expect(
    result.different.map(([mode, i, ours, plain]) => ({
      mode,
      case: cases[i],
      ours,
      plain,
    })),
  ).toEqual([]);
  expect(result.count).toBe(0);
  // Most cases must change the layout, or the comparison shows nothing.
  expect(result.moved).toBeGreaterThan(scenes / 2);
});
