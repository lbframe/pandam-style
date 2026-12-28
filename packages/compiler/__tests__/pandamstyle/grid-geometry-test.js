/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.2 (#52): track sizes and item boxes of what the compiler and `props`
 * render, against the same grid written as plain CSS, left-to-right,
 * right-to-left and `vertical-rl`, in a narrow and a wide window.
 *
 * Each approved value sits beside the CSS an author would write for it, so the
 * plain side does not come from the compiler. The cases are every track list,
 * area map, flow and placement alone, `subgrid`, the responsive replacements,
 * then `PMS_GRID_CASES` seeded combinations (160 by default). A second test
 * compares the four lines that sequences of placement declarations give, in the
 * three style resolution modes.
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
const RANDOM_CASES = Number(process.env.PMS_GRID_CASES ?? 160);
const SYSTEM = 'ce042-geometry';

const MODES = {
  ltr: 'writing-mode:horizontal-tb;direction:ltr',
  rtl: 'writing-mode:horizontal-tb;direction:rtl',
  'vertical-rl': 'writing-mode:vertical-rl;direction:ltr',
};
const VIEWPORTS = ['500,700', '1280,800'];
const WIDE = '@media (min-width: 60rem)';

// [name, definition value, plain CSS]
const card = token('sizes.card');
const step = token('spacing.step');
const fluid = { min: 0, max: '1fr' };
const TRACKS = [
  ['shell', ['232px', fluid], '232px minmax(0, 1fr)'],
  ['shellAuto', ['232px', '1fr'], '232px 1fr'],
  ['thirds', [{ repeat: 3, tracks: [fluid] }], 'repeat(3, minmax(0, 1fr))'],
  [
    'pairs',
    [{ repeat: 2, tracks: ['20px', '1fr'] }, step],
    'repeat(2, 20px 1fr) 13px',
  ],
  ['ratio', ['1fr', '2.5fr', '0fr'], '1fr 2.5fr 0fr'],
  ['percent', ['20%', '50%'], '20% 50%'],
  [
    'intrinsic',
    ['min-content', 'max-content', 'auto'],
    'min-content max-content auto',
  ],
  ['fit', [{ fitContent: '80px' }, '1fr'], 'fit-content(80px) 1fr'],
  [
    'bounded',
    [
      { min: 'min-content', max: '90px' },
      { min: '40px', max: 'max-content' },
    ],
    'minmax(min-content, 90px) minmax(40px, max-content)',
  ],
  [
    'fill',
    [{ repeat: 'auto-fill', tracks: [{ min: card, max: '1fr' }] }],
    'repeat(auto-fill, minmax(90px, 1fr))',
  ],
  [
    'collapse',
    [{ repeat: 'auto-fit', tracks: [{ min: card, max: '1fr' }] }],
    'repeat(auto-fit, minmax(90px, 1fr))',
  ],
  [
    'mixed',
    ['30px', { repeat: 'auto-fit', tracks: ['50px'] }, { min: 0, max: '20px' }],
    '30px repeat(auto-fit, 50px) minmax(0, 20px)',
  ],
  [
    'named',
    [
      { names: ['full-start'] },
      '30px',
      { names: ['body-start', 'mark'] },
      '1fr',
      { names: ['body-end'] },
      '30px',
      { names: ['full-end'] },
    ],
    '[full-start] 30px [body-start mark] 1fr [body-end] 30px [full-end]',
  ],
  ['none', ['none'], 'none'],
];
const AREAS = [
  [
    'page',
    [
      ['nav', 'main', 'main'],
      ['nav', 'foot', '.'],
    ],
    '"nav main main" "nav foot ."',
  ],
  ['stack', [['main'], ['nav'], ['foot']], '"main" "nav" "foot"'],
  ['none', ['none'], 'none'],
];
const AUTO = [
  ['short', ['24px'], '24px'],
  ['cycle', ['auto', '40px', 'min-content'], 'auto 40px min-content'],
  ['flexible', [{ min: '30px', max: '1fr' }], 'minmax(30px, 1fr)'],
];
const FLOWS = ['row', 'column', 'dense', 'row dense', 'column dense'];
const LINES = {
  gridColumn: [
    '1 / -1',
    'span 2',
    '2 / span 2',
    '-2',
    'body',
    'nav',
    'mark / span 2',
    'full-start / body-end',
  ],
  gridRow: ['span 2', '2', '1 / 3', 'nav', '3 / span 2'],
  gridArea: [
    'main',
    'nav',
    'foot',
    '2 / 1 / 3 / 3',
    'span 2 / span 2',
    '1 / 2',
  ],
  gridColumnStart: ['2', 'span 2', '-1', 'body', 'full-start', '1 mark'],
  gridColumnEnd: ['3', 'span 3', 'nav-end', 'body', 'auto'],
  gridRowStart: ['2', 'span 2', 'main-start', 'auto'],
  gridRowEnd: ['4', '-1', 'span 2'],
};
// A lone line number is a number in the definition and in a style.
const authored = (text) => (/^-?\d+$/.test(text) ? Number(text) : text);
const kebab = (key) => key.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);

const resources = {};
const pairs = (prefix, kind, rows) =>
  rows.map(([name, value, css]) => {
    resources[`${prefix}-${name}`] = { kind, value };
    return [['$resource', `${prefix}-${name}`], css];
  });
const VALUES = {
  gridTemplateColumns: pairs('t', 'tracks', TRACKS),
  gridTemplateAreas: pairs('m', 'areas', AREAS),
  gridAutoRows: pairs('a', 'autoTracks', AUTO),
  gridAutoFlow: FLOWS.map((flow) => [flow, flow]),
  rowGap: [[step, '13px']],
  columnGap: [[step, '13px']],
};
VALUES.gridTemplateRows = VALUES.gridTemplateColumns;
VALUES.gridAutoColumns = VALUES.gridAutoRows;
for (const [key, list] of Object.entries(LINES)) {
  VALUES[key] = list.map((text) => [authored(text), text]);
}
const SUBGRIDS = pairs('s', 'tracks', [
  ['plain', [{ subgrid: [] }], 'subgrid'],
  [
    'lines',
    [{ subgrid: [['in'], [], ['out', 'far']] }],
    'subgrid [in] [] [out far]',
  ],
]);

const propertyDomains = { gridAutoFlow: { values: FLOWS } };
for (const [key, list] of Object.entries(LINES)) {
  propertyDomains[key] = { values: list.map(authored) };
}
propertyDomains.gridColumn.values.push('in / out');
const definition = {
  systemId: SYSTEM,
  tokens: {
    spacing: { step: { value: '13px' } },
    sizes: { card: { value: '90px' } },
  },
  conditions: { wide: WIDE },
  resources,
  propertyDomains,
};

// The styled elements are the grid (`box`), its second child (`item`) and, for
// `subgrid`, a nested grid in that child (`inner` styles the child's child).
const ITEMS = [
  '<i>one</i>',
  '<i class="item ITEM">two words<b class="INNER">n1</b><b>n2 longer</b></i>',
  '<i>incomprehensibilities</i>',
  '<i style="font-size:24px">4</i>',
  '<i>five more words here</i>',
  '<i>6</i>',
].join('');
const FIXTURE_CSS =
  '.box{display:grid;block-size:330px}.root{inline-size:90%}i{outline:1px solid}b{display:block;font-weight:normal}';

const single = (target, key, [value, css], extra = {}) => ({
  [target]: { [key]: value, ...extra },
  [`${target}Plain`]: `${kebab(key)}:${css}`,
});
const plus = (a, b) => {
  const out = { ...a };
  for (const target of ['box', 'item', 'inner']) {
    if (b[target] == null) continue;
    out[target] = { ...a[target], ...b[target] };
    out[`${target}Plain`] = [a[`${target}Plain`], b[`${target}Plain`]]
      .filter((text) => text != null)
      .join(';');
  }
  return out;
};
const CONTAINER = [
  'gridTemplateColumns',
  'gridTemplateRows',
  'gridTemplateAreas',
  'gridAutoColumns',
  'gridAutoRows',
  'gridAutoFlow',
  'rowGap',
  'columnGap',
];
const byName = (key, name) =>
  VALUES[key].find(([value]) => value[1]?.endsWith(`-${name}`));

function fixedCases() {
  const cases = [];
  for (const key of CONTAINER) {
    for (const pair of VALUES[key]) cases.push(single('box', key, pair));
  }
  const layouts = [
    plus(
      single('box', 'gridTemplateAreas', byName('gridTemplateAreas', 'page')),
      single(
        'box',
        'gridTemplateColumns',
        byName('gridTemplateColumns', 'pairs'),
      ),
    ),
    single(
      'box',
      'gridTemplateColumns',
      byName('gridTemplateColumns', 'named'),
    ),
  ];
  for (const layout of layouts) {
    for (const key of Object.keys(LINES)) {
      for (const pair of VALUES[key]) {
        cases.push(plus(layout, single('item', key, pair)));
      }
    }
  }
  // Dense flow fills the hole that a span leaves.
  for (const flow of FLOWS) {
    cases.push(
      plus(
        plus(
          single(
            'box',
            'gridTemplateColumns',
            byName('gridTemplateColumns', 'thirds'),
          ),
          single('box', 'gridAutoFlow', [flow, flow]),
        ),
        single('item', 'gridColumn', ['2 / span 2', '2 / span 2']),
      ),
    );
  }
  for (const key of ['gridTemplateColumns', 'gridTemplateRows']) {
    for (const pair of SUBGRIDS) {
      const inner = { item: { display: 'grid' }, itemPlain: 'display:grid' };
      const spans = plus(
        single('item', 'gridColumn', ['1 / -1', '1 / -1']),
        single('item', 'gridRow', ['span 2', 'span 2']),
      );
      for (const layout of layouts) {
        const base = plus(
          plus(layout, inner),
          plus(spans, single('item', key, pair)),
        );
        cases.push(base);
        if (pair === SUBGRIDS[1] && key === 'gridTemplateColumns') {
          cases.push(
            plus(base, single('inner', 'gridColumn', ['in / out', 'in / out'])),
          );
        }
      }
    }
  }
  return cases;
}

/** One value below the condition, another above it, `none` included. */
function responsiveCases() {
  const cases = [];
  for (const key of [
    'gridTemplateColumns',
    'gridTemplateRows',
    'gridTemplateAreas',
  ]) {
    const list = VALUES[key];
    for (let i = 0; i < list.length; i++) {
      for (const [from, to] of [
        [list[i], list.at(-1)],
        [list.at(-1), list[i]],
        [list[i], list[(i + 1) % list.length]],
      ]) {
        cases.push({
          box: { [key]: { base: from[0], wide: to[0] } },
          boxPlain: `${kebab(key)}:${from[1]}`,
          boxWide: `${kebab(key)}:${to[1]}`,
        });
      }
    }
  }
  for (const key of ['gridArea', 'gridColumn', 'gridRow']) {
    const [first, second] = VALUES[key];
    cases.push({
      ...single('box', 'gridTemplateAreas', VALUES.gridTemplateAreas[0]),
      item: { [key]: { base: first[0], wide: second[0] } },
      itemPlain: `${kebab(key)}:${first[1]}`,
      itemWide: `${kebab(key)}:${second[1]}`,
    });
  }
  return cases;
}

function randomCases(count) {
  let seed = 0x5eed;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  const pick = (list) => list[next(list.length)];
  return Array.from({ length: count }, () => {
    let out = {};
    for (const key of CONTAINER) {
      if (next(2) === 0) out = plus(out, single('box', key, pick(VALUES[key])));
    }
    // One declaration per line: a shorthand, or longhands.
    const area = next(4) === 0;
    const keys = area
      ? ['gridArea']
      : ['Row', 'Column'].flatMap((axis) =>
          pick([
            [],
            [`grid${axis}`],
            [`grid${axis}Start`],
            [`grid${axis}Start`, `grid${axis}End`],
          ]),
        );
    for (const key of keys) {
      out = plus(out, single('item', key, pick(VALUES[key])));
    }
    return out;
  });
}

const refOf = (compiled) =>
  JSON.parse(JSON.stringify(toStyleRef(compiled, SYSTEM)));

function render(cases) {
  const ds = compiler.buildDesignSystem(definition);
  const namespaces = {};
  cases.forEach((c, i) => {
    for (const target of ['box', 'item', 'inner']) {
      if (c[target] != null) namespaces[`${target}${i}`] = c[target];
    }
  });
  const result = ds.create(namespaces);
  const className = (name) =>
    result.compiled[name] == null
      ? ''
      : props(refOf(result.compiled[name])).className;
  const markup = (box, item, inner) =>
    `<div class="box ${box}">${ITEMS.replace('ITEM', item).replace('INNER', inner)}</div>`;
  const scenes = cases.map((c, i) => [
    markup(className(`box${i}`), className(`item${i}`), className(`inner${i}`)),
    markup('p-box', 'p-item', 'p-inner'),
    ['box', 'item', 'inner']
      .flatMap((target) => {
        const selector = `.p-${target}.p-${target}`;
        return [
          `${selector}{${c[`${target}Plain`] ?? ''}}`,
          ...(c[`${target}Wide`] == null
            ? []
            : [`${WIDE}{${selector}{${c[`${target}Wide`]}}}`]),
        ];
      })
      .join(''),
  ]);
  return {
    scenes,
    compiledCss: `${ds.renderCss()}\n${compiler.renderCss(result.injected)}`,
  };
}

/** Runs a page that leaves its result, as JSON, in `result`. */
function browse(viewport, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-grid-'));
  try {
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(
      file,
      `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:14px/1.3 monospace}i{font-style:normal}</style><style id="case"></style><div id="host"></div><script>
      const host = document.getElementById('host');
      const sheet = document.getElementById('case');
      let result;
      ${script}
      document.title = 'R' + btoa(JSON.stringify(result));
      </script>`,
    );
    const child = spawnSync(
      BROWSER,
      [
        '--headless',
        '--disable-gpu',
        // Chromium refuses its sandbox to the root user of a container.
        ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
        `--window-size=${viewport}`,
        '--dump-dom',
        `file://${file}`,
      ],
      { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(child.stderr || String(child.error));
    const title = child.stdout.match(/<title>R([^<]*)<\/title>/);
    if (title == null) throw new Error('the page did not finish its layout');
    return JSON.parse(Buffer.from(title[1], 'base64').toString('utf8'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Lays every scene out twice in one page and returns the ones that differ. */
function measure({ scenes, compiledCss }, viewport) {
  return browse(
    viewport,
    `const scenes = ${JSON.stringify(scenes)};
    const compiled = ${JSON.stringify(compiledCss)};
    const modes = ${JSON.stringify(MODES)};
    const fixture = '@layer fixture {' + ${JSON.stringify(FIXTURE_CSS)} + '}';
    function layout(mode, markup, css) {
      sheet.textContent = fixture + css;
      host.innerHTML = '<div class="root" style="' + modes[mode] + '">' + markup + '</div>';
      return [...host.querySelectorAll('.root *')].map((el) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const grid = style.display.includes('grid')
          ? ' ' + style.gridTemplateColumns + ' | ' + style.gridTemplateRows
          : '';
        return [r.x, r.y, r.width, r.height, el.scrollWidth, el.scrollHeight]
          .map((v) => Math.round(v * 100) / 100).join(',') + grid;
      });
    }
    const different = [];
    let boxes = 0;
    let moved = 0;
    let overflowing = 0;
    for (const mode of Object.keys(modes)) {
      scenes.forEach(([ours, plain, css], i) => {
        const a = layout(mode, ours, compiled);
        const b = layout(mode, plain, css);
        const long = host.querySelectorAll('i')[2];
        if (long.scrollWidth > long.clientWidth || long.scrollHeight > long.clientHeight) overflowing++;
        boxes += a.length;
        if (JSON.stringify(a) !== JSON.stringify(b)) different.push([mode, i, a, b]);
        if (JSON.stringify(b) !== JSON.stringify(layout(mode, plain, ''))) moved++;
      });
    }
    result = { boxes, moved, overflowing, width: innerWidth, count: different.length, different: different.slice(0, 5) };`,
  );
}

jest.setTimeout(900000);

const cases = [
  ...fixedCases(),
  ...responsiveCases(),
  ...randomCases(RANDOM_CASES),
];
const rendered = render(cases);

test.each(VIEWPORTS)('tracks and boxes match plain CSS at %s', (viewport) => {
  const result = measure(rendered, viewport);
  const scenes = cases.length * Object.keys(MODES).length;
  // Counts of the run, for the record.
  process.stdout.write(
    `grid geometry ${viewport}: ${cases.length} cases (${RANDOM_CASES} seeded), ` +
      `${scenes} scenes, ${result.boxes} element boxes, ` +
      `${result.moved} scenes where the case changes a box, ` +
      `${result.overflowing} where the long word overflows, ` +
      `${result.count} differences\n`,
  );
  expect(
    result.different.map(([mode, i, ours, plain]) => ({
      mode,
      case: cases[i],
      ours,
      plain,
    })),
  ).toEqual([]);
  expect(result.count).toBe(0);
  // The two windows are on both sides of the condition.
  expect(result.width >= 960).toBe(viewport.startsWith('1280'));
  // Most cases must change the layout, or the comparison shows nothing.
  expect(result.moved).toBeGreaterThan(scenes / 2);
  expect(result.overflowing).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------

// One value of each placement property, and `auto`, which undoes it.
const PLACEMENTS = Object.entries(LINES).map(([key, [text]]) => [key, text]);
const RANK = (key) =>
  key === 'gridArea' ? 0 : key === 'gridRow' || key === 'gridColumn' ? 1 : 2;

test('sequences of placements give the lines of plain CSS in the three modes', () => {
  const values = PLACEMENTS.flatMap(([key, text]) => [
    [key, text],
    [key, 'auto'],
  ]);
  const domains = { gridAutoFlow: { values: FLOWS } };
  for (const [key, text] of PLACEMENTS) {
    domains[key] = { values: [authored(text), 'auto'] };
  }
  // Every pair of declarations, then every triple of distinct properties.
  const sequences = [
    ...values.flatMap((a) => values.map((b) => [a, b])),
    ...PLACEMENTS.flatMap((a) =>
      PLACEMENTS.flatMap((b) =>
        PLACEMENTS.filter((c) => a !== b && b !== c && a !== c).map((c) => [
          a,
          b,
          c,
        ]),
      ),
    ),
  ];
  const checks = [];
  let css = '';
  for (const styleResolution of [
    'property-specificity',
    'application-order',
    'legacy-expand-shorthands',
  ]) {
    const ds = compiler.buildDesignSystem(
      { ...definition, propertyDomains: domains },
      { styleResolution },
    );
    const { compiled, injected } = ds.create(
      Object.fromEntries(
        values.map(([key, text]) => [
          `${key}-${text}`,
          { [key]: authored(text) },
        ]),
      ),
    );
    css += `@scope (.${styleResolution}){${compiler.renderCss(injected)}}\n`;
    for (const sequence of sequences) {
      // One reference per declaration, composed in order by `props`.
      const { className } = props(
        ...sequence.map(([key, text]) => refOf(compiled[`${key}-${text}`])),
      );
      // Plain CSS applies in order. The default mode puts a more specific
      // property later, whatever the order of the references.
      const plain =
        styleResolution === 'property-specificity'
          ? [...sequence].sort(([a], [b]) => RANK(a) - RANK(b))
          : sequence;
      checks.push([
        styleResolution,
        className,
        plain.map(([key, text]) => `${kebab(key)}:${text}`).join(';'),
      ]);
    }
  }
  const result = browse(
    VIEWPORTS[1],
    `const checks = ${JSON.stringify(checks)};
    sheet.textContent = ${JSON.stringify(css)};
    const lines = (el) => {
      const s = getComputedStyle(el);
      return [s.gridRowStart, s.gridColumnStart, s.gridRowEnd, s.gridColumnEnd].join(' / ');
    };
    host.innerHTML = checks.map(([mode, name, plain]) =>
      '<p class="' + mode + '"><u class="' + name + '"></u><s style="' + plain + '"></s></p>').join('');
    const different = [];
    [...host.children].forEach((p, i) => {
      const [ours, plain] = [...p.children].map(lines);
      if (ours !== plain) different.push([...checks[i], ours, plain]);
    });
    result = { count: different.length, different: different.slice(0, 8) };`,
  );
  process.stdout.write(
    `grid placement order: ${checks.length} sequences, ${result.count} differences\n`,
  );
  expect(result).toEqual({ count: 0, different: [] });
});
