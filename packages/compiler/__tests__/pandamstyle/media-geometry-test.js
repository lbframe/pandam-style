/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.4 (#53): what Chromium paints and hits for the compiler plus `props`,
 * against the same declarations written as plain CSS, left-to-right and
 * right-to-left.
 *
 * Each case is one cell of a page, on an image, a canvas, an HTML box or
 * inline SVG. A cell is compared twice: the pixels of a screenshot, and in the
 * page the computed values, `elementFromPoint` over the cell (clipped areas),
 * `isPointInStroke`, `isPointInFill` and `getPointAtLength` for a shape, and
 * the boxes of the text that wraps a float. A third page without the styles
 * counts the cells that a case changes.
 *
 * The cases are written ones, then `PMS_MEDIA_CASES` seeded combinations of the
 * SVG paint values (60 by default), some scaled under `non-scaling-stroke`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const { loadCompiler } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const RANDOM_CASES = Number(process.env.PMS_MEDIA_CASES ?? 60);

const CELL = 120;
const COLUMNS = 10;
const DIRECTIONS = ['ltr', 'rtl'];

const open = (value) => ({ value, visibility: 'public' });
const ref = (name) => ['$resource', name];
const s = token('spacing.s');
const red = token('colors.red');
const blue = token('colors.blue');
const half = token('opacities.half');
const video = token('ratios.video');
const TOKENS = {
  spacing: { s: open('8px') },
  colors: { red: open('#c00000'), blue: open('#0040c0') },
  opacities: { half: open('0.5') },
  ratios: { video: open('16 / 9') },
};
const PLAIN = new Map([
  [s, '8px'],
  [red, '#c00000'],
  [blue, '#0040c0'],
  [half, '0.5'],
  [video, '16 / 9'],
]);

// [the value of the resource, the plain CSS of it]
const CLIPS = {
  tri: [
    [
      {
        polygon: [
          [0, 0],
          ['100%', '20%'],
          ['30%', '100%'],
        ],
      },
    ],
    'polygon(0 0, 100% 20%, 30% 100%)',
  ],
  star: [
    [
      {
        polygon: [
          ['50%', 0],
          ['80%', '100%'],
          [0, '35%'],
          ['100%', '35%'],
          ['20%', '100%'],
        ],
        fillRule: 'evenodd',
      },
    ],
    'polygon(evenodd, 50% 0, 80% 100%, 0 35%, 100% 35%, 20% 100%)',
  ],
  inset: [
    [{ inset: [s, '20%', '4px'], round: ['16px', '4px'] }],
    'inset(8px 20% 4px round 16px 4px)',
  ],
  padbox: [[{ inset: ['2px'], box: 'padding-box' }], 'inset(2px) padding-box'],
  circle: [[{ circle: '40%', at: ['30%', s] }], 'circle(40% at 30% 8px)'],
  side: [[{ circle: 'closest-side' }], 'circle(closest-side)'],
  oval: [
    [{ ellipse: ['45%', '25%'], box: 'content-box' }],
    'ellipse(45% 25%) content-box',
  ],
  content: [[{ box: 'content-box' }], 'content-box'],
  fillbox: [
    [{ circle: 'farthest-side', at: [0, 0], box: 'fill-box' }],
    'circle(farthest-side at 0 0) fill-box',
  ],
  strokebox: [
    [{ inset: [0], round: ['50%'], box: 'stroke-box' }],
    'inset(0 round 50%) stroke-box',
  ],
  off: [['none'], 'none'],
};
const FLOATS = {
  fcircle: [[{ circle: '50%' }], 'circle(50%)'],
  fpoly: [
    [
      {
        polygon: [
          [0, 0],
          ['100%', 0],
          [0, '100%'],
        ],
      },
    ],
    'polygon(0 0, 100% 0, 0 100%)',
  ],
  finset: [
    [{ inset: [0, '40%', 0, 0], box: 'margin-box' }],
    'inset(0 40% 0 0) margin-box',
  ],
  fbox: [[{ box: 'content-box' }], 'content-box'],
};
const DASHES = {
  dots: [[1, 6], '1 6'],
  long: [['12px', s, 2], '12px 8px 2'],
  percent: [['10%', 4], '10% 4'],
  odd: [[9, 4, 2], '9 4 2'],
  none: [['none'], 'none'],
};
const resources = Object.fromEntries(
  [
    ['clipShape', CLIPS],
    ['floatShape', FLOATS],
    ['dashArray', DASHES],
  ].flatMap(([kind, list]) =>
    Object.entries(list).map(([name, [value]]) => [name, { kind, value }]),
  ),
);
const RESOURCE_CSS = new Map(
  [CLIPS, FLOATS, DASHES].flatMap((list) =>
    Object.entries(list).map(([name, [, css]]) => [name, css]),
  ),
);

const kebab = (key) => key.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
const plainOf = (style, theme) =>
  Object.entries(style)
    .map(([key, value]) => {
      const text = Array.isArray(value)
        ? RESOURCE_CSS.get(value[1])
        : (PLAIN.get(value) ?? value);
      // The theme doubles `spacing.s`.
      const themed = theme ? String(text).replace(/\b8px\b/g, '16px') : text;
      return `${kebab(key)}:${themed}`;
    })
    .join(';');

// ---------------------------------------------------------------------------
// Cells. `html(cls)` puts the class on the element under test.

const BOX =
  'style="width:70px;height:60px;border:6px solid #333;padding:9px;background:#0a0;margin:8px"';
const svg = (inner) =>
  `<svg width="100" height="100" viewBox="0 0 100 100">${inner}</svg>`;
const PATH = 'M10 80 L30 15 L48 75 L60 20 M15 92 H90';
const RING = 'M20 20 H80 V80 H20 Z M35 35 H65 V65 H35 Z';
// `HALF_PATH` under a scale of two covers what `PATH` covers.
const HALF_PATH = 'M5 40 L15 7.5 L24 37.5 L30 10 M7.5 46 H45';
const shape = (d, scale) => (cls) => {
  const path = `<path class="t ${cls}" d="${d}" fill="#7c7" stroke="#222" stroke-width="7"/>`;
  return svg(scale === 1 ? path : `<g transform="scale(${scale})">${path}</g>`);
};

const FIXTURES = {
  img: (cls) =>
    `<img class="t ${cls}" data-src style="width:60px;height:70px;border:5px solid #333;padding:4px;margin:6px">`,
  canvas: (cls) =>
    `<canvas class="t ${cls}" width="80" height="40" style="width:90px;height:90px;border:5px solid #333;margin:4px"></canvas>`,
  ratio: (cls) =>
    `<img class="t ${cls}" data-src style="width:100px;margin:6px;background:#999">`,
  box: (cls) => `<div class="t ${cls}" ${BOX}></div>`,
  svgbox: (cls) =>
    svg(
      `<rect class="t ${cls}" x="15" y="20" width="60" height="50" fill="#0a0" stroke="#333" stroke-width="12"/>`,
    ),
  float: (cls) =>
    `<div style="width:110px;font:12px/14px monospace"><div class="t ${cls}" style="float:inline-start;width:60px;height:60px;padding:4px;margin:2px;background:#cc0"></div>${'<span>word </span>'.repeat(14)}</div>`,
  svgtext: (cls) =>
    svg(
      `<text class="t ${cls}" x="10" y="50" font-size="30" font-family="monospace" fill="#0a0">Abg</text>`,
    ),
  path: shape(PATH, 1),
  path2: shape(HALF_PATH, 2),
  ring: shape(RING, 1),
  cliprule: (cls, id) =>
    svg(
      `<clipPath id="${id}"><path class="t ${cls}" d="M50 5 L80 95 L5 35 H95 L20 95 Z"/></clipPath><rect width="100" height="100" fill="#048" clip-path="url(#${id})"/>`,
    ),
};

const one = (fixture, style) => ({ fixture, style });
const each = (fixtures, property, values) =>
  fixtures.flatMap((fixture) =>
    values.map((value) => one(fixture, { [property]: value })),
  );

const POSITIONS = [
  'center',
  'top left',
  'bottom right',
  'right top',
  '25% 75%',
  '8px 0',
  '-6px 4px',
  'bottom',
  '80%',
];
const WRITTEN = [
  ...each(['img', 'canvas'], 'objectFit', [
    'fill',
    'contain',
    'cover',
    'none',
    'scale-down',
  ]),
  ...['cover', 'contain', 'none'].flatMap((objectFit) =>
    POSITIONS.map((objectPosition) =>
      one('img', { objectFit, objectPosition }),
    ),
  ),
  // The original cases: a fit and a ratio token together.
  ...['cover', 'contain'].map((objectFit) =>
    one('ratio', { objectFit, aspectRatio: video }),
  ),
  ...each(
    ['box', 'svgbox'],
    'clipPath',
    Object.keys(CLIPS).map((name) => ref(name)),
  ),
  ...each(['box', 'svgbox'], 'clipPath', ['inset(50%)', 'none']),
  ...each(['float'], 'shapeOutside', Object.keys(FLOATS).map(ref)),
  ...Object.keys(FLOATS).map((name) =>
    one('float', { shapeOutside: ref(name), shapeMargin: s }),
  ),
  ...each(['path', 'path2'], 'strokeDasharray', Object.keys(DASHES).map(ref)),
  ...each(['path'], 'strokeDasharray', [5, '7px', 'none']),
  ...each(['path', 'path2'], 'strokeWidth', [0, 1, 3, '5px', '6%', s]),
  ...[3, -5, '9px', s].map((strokeDashoffset) =>
    one('path', { strokeDasharray: ref('long'), strokeDashoffset }),
  ),
  ...each(['path', 'path2'], 'strokeLinecap', ['butt', 'round', 'square']),
  ...each(['path'], 'strokeLinejoin', ['miter', 'round', 'bevel']),
  ...each(['path'], 'strokeMiterlimit', [1, 2, 10]),
  ...each(['path2'], 'vectorEffect', ['none', 'non-scaling-stroke']),
  ...each(['path'], 'paintOrder', [
    'normal',
    'stroke',
    'stroke fill',
    'markers stroke fill',
  ]),
  ...each(['path'], 'fill', ['none', 'currentColor', red]),
  ...each(['path'], 'stroke', ['none', 'currentColor', blue]),
  ...each(['path'], 'fillOpacity', [0, 0.3, '60%', half]),
  ...each(['path'], 'strokeOpacity', [0, 0.3, '60%', half]),
  ...each(['ring'], 'fillRule', ['nonzero', 'evenodd']),
  ...each(['cliprule'], 'clipRule', ['nonzero', 'evenodd']),
  ...each(['svgtext'], 'dominantBaseline', [
    'middle',
    'central',
    'hanging',
    'alphabetic',
  ]),
  ...each(['svgtext'], 'fill', [red]),
  ...each(['svgtext'], 'strokeWidth', [3]),
  one('svgtext', { stroke: blue, strokeWidth: 3, paintOrder: 'stroke' }),
];

const SEEDED = {
  strokeWidth: [2, 4, '6px', '5%', s],
  strokeDasharray: Object.keys(DASHES).map(ref),
  strokeDashoffset: [4, -3, '6px'],
  strokeLinecap: ['butt', 'round', 'square'],
  strokeLinejoin: ['miter', 'round', 'bevel'],
  strokeMiterlimit: [1, 3, 8],
  vectorEffect: ['non-scaling-stroke'],
  fill: ['none', red],
  stroke: ['currentColor', blue],
  fillOpacity: [0.4, half],
  strokeOpacity: [0.7, half],
  paintOrder: ['stroke', 'stroke fill'],
};

// The same cells under a theme that moves the `spacing` token.
const THEMED = [
  ...['inset', 'circle'].map((name) => one('box', { clipPath: ref(name) })),
  one('float', { shapeOutside: ref('fcircle'), shapeMargin: s }),
  one('path', { strokeWidth: s }),
  one('path', { strokeDasharray: ref('long') }),
  one('path', { strokeDasharray: ref('long'), strokeDashoffset: s }),
].map((c) => ({ ...c, theme: true }));

function seededCases(count) {
  let seed = 0x54;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  const keys = Object.keys(SEEDED);
  return Array.from({ length: count }, (_, i) => {
    const style = {};
    for (let taken = 2 + next(4); taken > 0; taken--) {
      const key = keys[next(keys.length)];
      style[key] = SEEDED[key][next(SEEDED[key].length)];
    }
    return one(i % 2 === 0 ? 'path' : 'path2', style);
  });
}

// ---------------------------------------------------------------------------

function designSystem(cases) {
  const values = {};
  const tokens = {};
  for (const { style } of cases) {
    for (const [key, value] of Object.entries(style)) {
      if (Array.isArray(value)) continue;
      if (PLAIN.has(value)) {
        const category = [s, red, blue, half, video].indexOf(value);
        (tokens[key] ??= new Set()).add(
          ['spacing', 'colors', 'colors', 'opacities', 'ratios'][category],
        );
      } else (values[key] ??= new Set()).add(value);
    }
  }
  const propertyDomains = {};
  for (const key of new Set([...Object.keys(values), ...Object.keys(tokens)])) {
    propertyDomains[key] = {
      ...(values[key] == null ? {} : { values: [...values[key]] }),
      ...(tokens[key] == null ? {} : { tokens: [...tokens[key]] }),
    };
  }
  return compiler.buildDesignSystem({
    systemId: 'ce054-geometry',
    tokens: TOKENS,
    themes: { dense: { tokens: { spacing: { s: { value: '16px' } } } } },
    resources,
    propertyDomains,
  });
}

// An image of four colored quadrants and a ring, 80 by 40.
const DRAW = `function draw(canvas) {
  const g = canvas.getContext('2d');
  [['#d00', 0, 0], ['#00d', 40, 0], ['#0b0', 0, 20], ['#fb0', 40, 20]].forEach(([color, x, y]) => {
    g.fillStyle = color;
    g.fillRect(x, y, 40, 20);
  });
  g.strokeStyle = '#000';
  g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, 77, 37);
  g.beginPath();
  g.arc(20, 20, 9, 0, 7);
  g.stroke();
}`;

// Runs in the page once the images are decoded.
const PROBE = `function probe() {
  const PROPERTIES = ['object-fit','object-position','aspect-ratio','clip-path','clip-rule','shape-outside','shape-margin','fill','fill-opacity','fill-rule','stroke','stroke-opacity','stroke-width','stroke-dasharray','stroke-dashoffset','stroke-linecap','stroke-linejoin','stroke-miterlimit','vector-effect','paint-order','dominant-baseline'];
  return [...document.querySelectorAll('.cell')].map((cell) => {
    const target = cell.querySelector('.t');
    const origin = cell.getBoundingClientRect();
    const all = [cell, ...cell.querySelectorAll('*')];
    const computed = getComputedStyle(target);
    const hits = [];
    for (let y = 2; y < ${CELL}; y += 4) {
      for (let x = 2; x < ${CELL}; x += 4) {
        hits.push(all.indexOf(document.elementFromPoint(origin.x + x, origin.y + y)));
      }
    }
    let geometry = [];
    if (target instanceof SVGGeometryElement) {
      const root = target.ownerSVGElement;
      const length = target.getTotalLength();
      for (let y = 1; y < 100; y += 3) {
        for (let x = 1; x < 100; x += 3) {
          const point = root.createSVGPoint();
          point.x = x;
          point.y = y;
          geometry.push(+target.isPointInStroke(point) + 2 * +target.isPointInFill(point));
        }
      }
      for (let i = 0; i <= 10; i++) {
        const p = target.getPointAtLength((length * i) / 10);
        geometry.push(Math.round(p.x * 100), Math.round(p.y * 100));
      }
    }
    if (target instanceof SVGTextElement) {
      const box = target.getBBox();
      geometry.push(box.x, box.y, box.width, box.height);
    }
    const rects = [...cell.querySelectorAll('span')].map((span) => {
      const r = span.getBoundingClientRect();
      return [r.x - origin.x, r.y - origin.y];
    });
    return JSON.stringify([PROPERTIES.map((p) => computed.getPropertyValue(p)), hits, geometry, rects]);
  });
}`;

function page(cells, css, direction, script) {
  const height = Math.ceil(cells.length / COLUMNS) * CELL;
  const html = `<!doctype html><html dir="${direction}"><meta charset="utf-8"><style>
    @layer fixture{body{margin:0;width:${COLUMNS * CELL}px;height:${height}px}
    .grid{display:grid;grid-template-columns:repeat(${COLUMNS},${CELL}px);grid-auto-rows:${CELL}px}
    .cell{overflow:hidden;color:#909;position:relative}img,canvas{display:block}}
    </style><style>${css}</style><body><div class="grid">${cells
      .map((cell) => `<div class="cell">${cell}</div>`)
      .join('')}</div><script>
    ${DRAW}
    document.querySelectorAll('canvas').forEach(draw);
    const source = document.createElement('canvas');
    source.width = 80;
    source.height = 40;
    draw(source);
    const url = source.toDataURL();
    document.querySelectorAll('img').forEach((img) => (img.src = url));
    ${script}
    </script>`;
  return { html, width: COLUMNS * CELL, height };
}

async function chromium({ html, width, height }, mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-media-'));
  try {
    const file = path.join(dir, 'page.html');
    const shot = path.join(dir, 'page.png');
    fs.writeFileSync(file, html);
    const child = spawnSync(
      BROWSER,
      [
        '--headless',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        `--window-size=${width},${height}`,
        mode === 'pixels' ? `--screenshot=${shot}` : '--dump-dom',
        `file://${file}`,
      ],
      { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0) {
      throw new Error(child.stderr || String(child.error));
    }
    if (mode === 'pixels') return decode(fs.readFileSync(shot));
    const title = child.stdout.match(/<title>R([^<]*)<\/title>/);
    if (title == null) throw new Error('the page did not finish');
    return JSON.parse(Buffer.from(title[1], 'base64').toString('utf8'));
  } finally {
    // A helper process of the browser may still be writing its profile. Only
    // the asynchronous form retries when a directory fills up again.
    await fs.promises.rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 100,
    });
  }
}

/** The pixel rows of an 8-bit, non-interlaced RGB or RGBA PNG. */
function decode(png) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = png[25] === 6 ? 4 : 3;
  const data = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') {
      data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    }
  }
  const raw = zlib.inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const left = x < channels ? 0 : pixels[i - channels];
      const up = y === 0 ? 0 : pixels[i - stride];
      const corner =
        y === 0 || x < channels ? 0 : pixels[i - stride - channels];
      const p = left + up - corner;
      const nearest = [left, up, corner].reduce((best, v) =>
        Math.abs(p - v) < Math.abs(p - best) ? v : best,
      );
      const add = [0, left, up, (left + up) >> 1, nearest][filter];
      pixels[i] = (raw[y * (stride + 1) + 1 + x] + add) & 255;
    }
  }
  return { width, height, channels, stride, pixels };
}

/** The pixel bytes of cell `i`; in RTL the grid runs from the right. */
function cellPixels(image, i, direction) {
  const column = i % COLUMNS;
  const x = (direction === 'rtl' ? COLUMNS - 1 - column : column) * CELL;
  const y = Math.floor(i / COLUMNS) * CELL;
  return Buffer.concat(
    Array.from({ length: CELL }, (_, row) => {
      const start = (y + row) * image.stride + x * image.channels;
      return image.pixels.subarray(start, start + CELL * image.channels);
    }),
  );
}

// ---------------------------------------------------------------------------

jest.setTimeout(900000);

const cases = [...WRITTEN, ...THEMED, ...seededCases(RANDOM_CASES)];
const ds = designSystem(cases);
const compiled = compiler.compileStyles({
  registry: ds.registry,
  varsByToken: ds.varsByToken,
  namespaces: Object.fromEntries(cases.map((c, i) => [`n${i}`, c.style])),
});
const themeClass = ds.props(ds.themes.dense).className;
// Both sides have the wrapper; only the compiled one names the theme on it.
const themed = (c, html, className) =>
  c.theme ? `<div class="${className}">${html}</div>` : html;
const ours = cases.map((c, i) =>
  themed(
    c,
    FIXTURES[c.fixture](
      props(
        JSON.parse(
          JSON.stringify(
            toStyleRef(compiled.compiled[`n${i}`], 'ce054-geometry'),
          ),
        ),
      ).className,
      `clip${i}`,
    ),
    themeClass,
  ),
);
// The plain page has no theme: its values are written out.
const plain = cases.map((c, i) =>
  themed(c, FIXTURES[c.fixture](`p${i}`, `clip${i}`), ''),
);
const compiledCss = `${ds.renderCss()}\n${compiler.renderCss(compiled.injected)}`;
const plainCss = cases
  .map((c, i) => `.p${i}.p${i}.p${i}{${plainOf(c.style, c.theme)}}`)
  .join('\n');

// The `load` event waits for the images, whose source is set before it.
const PROBE_SCRIPT = `${PROBE}
addEventListener('load', () => {
  document.title = 'R' + btoa(JSON.stringify(probe()));
});`;

test.each(DIRECTIONS)('matches plain CSS, %s', async (direction) => {
  const sides = [];
  for (const [cells, css] of [
    [ours, compiledCss],
    [plain, plainCss],
    [plain, ''],
  ]) {
    sides.push({
      probe: await chromium(page(cells, css, direction, PROBE_SCRIPT), 'dom'),
      image: await chromium(page(cells, css, direction, ''), 'pixels'),
    });
  }
  const [a, b, none] = sides;
  const different = [];
  const changed = { pixels: 0, probe: 0 };
  cases.forEach((c, i) => {
    const pixels = (side) => cellPixels(side.image, i, direction);
    if (!pixels(a).equals(pixels(b))) different.push(['pixels', i, c]);
    if (a.probe[i] !== b.probe[i]) different.push(['probe', i, c]);
    if (!pixels(b).equals(pixels(none))) changed.pixels++;
    if (b.probe[i] !== none.probe[i]) changed.probe++;
  });
  // Counts of the run, for the record.
  process.stdout.write(
    `media geometry ${direction}: ${cases.length} cells (${RANDOM_CASES} seeded), ` +
      `${changed.pixels} with other pixels than unstyled, ` +
      `${changed.probe} with another probe, ${different.length} differences\n`,
  );
  expect(a.probe).toHaveLength(cases.length);
  expect(different.slice(0, 8)).toEqual([]);
  // Most cases must change what is painted, or the comparison shows nothing.
  expect(changed.pixels).toBeGreaterThan(cases.length / 2);
});
