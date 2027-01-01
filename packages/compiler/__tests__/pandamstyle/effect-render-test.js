/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.2 (#60): what the compiler and `props` paint, pixel by pixel, against
 * the same request written as plain CSS.
 *
 * A case is a box with one to four background layers, a mask, blend modes, a
 * filter list, shadows and an opacity, and an element inside it with a filter
 * or a backdrop filter of its own. The request is drawn by a seeded generator
 * and written twice: as the resources of a definition, and as the CSS that an
 * author writes, with the `background` and `mask` shorthands. A part of the
 * cases takes another list, or none, in a wide window or in a right-to-left
 * box, and each is painted in two themes, two directions, a narrow and a wide
 * box and two windows.
 *
 * The plain CSS is written here, not derived from the compiler's tables.
 * `PMS_EFFECT_CASES` widens the run (72 by default), `PMS_EFFECT_SEED` changes
 * it.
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
const CASES = Number(process.env.PMS_EFFECT_CASES ?? 72);
const WIDE = '@media (min-width: 1000px)';

// token -> [base value, value in the dark theme]
const COLORS = {
  red: ['#e02010', '#601010'],
  blue: ['rgb(20 60 220 / 0.7)', 'rgb(120 160 255 / 0.4)'],
  gold: ['#f0c020', '#806000'],
  clear: ['transparent', 'transparent'],
  ink: ['#102030', '#e0e8f0'],
  half: ['rgb(0 0 0 / 0.5)', 'rgb(255 255 255 / 0.5)'],
};
const SPACES = { a: '3px', b: '9px', back: '-5px' };

let seed = Number(process.env.PMS_EFFECT_SEED ?? 0x60);
const next = (bound) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 8) % bound;
};
const pick = (list) => list[next(list.length)];
const maybe = (percent, make) => (next(100) < percent ? make() : undefined);

// ---------------------------------------------------------------------------
// Requests. Each maker returns `{ value, css }`: the structure of the
// definition, and a function from the theme index to the CSS of an author.

const text = (value) => ({ value, css: () => String(value) });
const color = (names = Object.keys(COLORS)) => {
  const name = pick(names);
  return { value: token(`colors.${name}`), css: (t) => COLORS[name][t] };
};
const space = (names = Object.keys(SPACES)) => {
  const name = pick(names);
  return { value: token(`spacing.${name}`), css: () => SPACES[name] };
};
const offset = () =>
  next(3) === 0 ? space() : text(pick(['0', '7px', '-4px', '20%', '100%']));
const extent = () =>
  next(3) === 0
    ? space(['a', 'b'])
    : text(pick(['auto', '0.5em', '11px', '40%', '100%']));

function position() {
  const axis = (near, far) => {
    const kind = next(4);
    if (kind === 0) return { ...text(pick([near, far, 'center'])), word: true };
    const by = offset();
    if (kind === 1) return by;
    const side = pick([near, far]);
    return { value: { [side]: by.value }, css: by.css, side };
  };
  const x = axis('left', 'right');
  const y = axis('top', 'bottom');
  const edges = x.side != null || y.side != null;
  // An author writes an edge with its offset on both axes.
  const long = (part, near, t) => {
    if (part.word) {
      return part.value === 'center' ? `${near} 50%` : `${part.value} 0px`;
    }
    return `${part.side ?? near} ${part.css(t)}`;
  };
  return {
    value: { x: x.value, y: y.value },
    css: (t) =>
      edges
        ? `${long(x, 'left', t)} ${long(y, 'top', t)}`
        : `${x.css(t)} ${y.css(t)}`,
  };
}

function gradient(colors) {
  const type = pick(['linear', 'linear', 'radial', 'conic']);
  const repeating = next(4) === 0;
  const value = { type, repeating };
  const words = [];
  if (type === 'linear') {
    const direction = pick([undefined, 'to right', 'to top left', '35deg']);
    if (direction != null) {
      value.direction = direction;
      words.push(() => direction);
    }
  } else {
    if (type === 'radial') {
      value.shape = pick([undefined, 'circle', 'ellipse']);
      value.extent = pick([undefined, 'closest-side', 'farthest-corner']);
      const start = [value.shape, value.extent].filter(Boolean).join(' ');
      if (start !== '') words.push(() => start);
    } else if (next(2) === 0) {
      value.from = pick(['45deg', '0.25turn']);
      words.push(() => `from ${value.from}`);
    }
    if (next(2) === 0) {
      const center = position();
      value.center = center.value;
      words.push((t) => `at ${center.css(t)}`);
    }
  }
  const last = type === 'conic' ? '120deg' : pick(['60%', '14px']);
  const stops = Array.from({ length: 2 + next(3) }, (_, i) => {
    const own = color(colors);
    if (i === 0 || next(2) === 0) return own;
    return {
      value: { color: own.value, at: ['30%', '45%'] },
      css: (t) => `${own.css(t)} 30% 45%`,
    };
  });
  if (repeating) {
    const own = color(colors);
    stops.push({
      value: { color: own.value, at: last },
      css: (t) => `${own.css(t)} ${last}`,
    });
  }
  value.colors = stops.map((stop) => stop.value);
  return {
    value,
    css: (t) =>
      `${repeating ? 'repeating-' : ''}${type}-gradient(${[
        ...(words.length === 0 ? [] : [words.map((w) => w(t)).join(' ')]),
        ...stops.map((stop) => stop.css(t)),
      ].join(', ')})`,
  };
}

const BLENDS =
  'multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity'.split(
    ' ',
  );
const BOXES = ['border-box', 'padding-box', 'content-box'];

function size() {
  if (next(3) === 0) return text(pick(['auto', 'cover', 'contain']));
  const width = extent();
  const height = extent();
  return {
    value: { width: width.value, height: height.value },
    css: (t) => `${width.css(t)} ${height.css(t)}`,
  };
}
function repeat() {
  if (next(2) === 0) {
    return text(
      pick(['repeat', 'no-repeat', 'space', 'round', 'repeat-x', 'repeat-y']),
    );
  }
  const [x, y] = [0, 0].map(() =>
    pick(['repeat', 'no-repeat', 'space', 'round']),
  );
  return { value: { x, y }, css: () => `${x} ${y}` };
}

/** Layers of a kind: `{ value, css }`, `css` being the author's shorthand. */
function layers(kind, count) {
  const mask = kind === 'mask';
  const list = Array.from({ length: count }, (_, index) => {
    const last = index === count - 1;
    const parts = {
      image: gradient(mask ? ['ink', 'clear', 'half', 'red'] : undefined),
      position: maybe(60, position),
      size: maybe(60, size),
      repeat: maybe(50, repeat),
      origin: maybe(40, () => text(pick(BOXES))),
      clip: maybe(40, () => text(pick(mask ? [...BOXES, 'no-clip'] : BOXES))),
      ...(mask
        ? {
            composite: maybe(50, () =>
              text(pick(['add', 'subtract', 'intersect', 'exclude'])),
            ),
          }
        : {
            attachment: maybe(20, () => text(pick(['scroll', 'local']))),
            blend: maybe(50, () => text(pick(BLENDS))),
            color: last ? maybe(60, color) : undefined,
          }),
    };
    const value = Object.fromEntries(
      Object.entries(parts)
        .filter(([, part]) => part != null)
        .map(([name, part]) => [name, part.value]),
    );
    const css = (t) => {
      const own = (name) => parts[name]?.css(t);
      // One box sets both the origin and the clip, so both are written.
      const origin = own('origin') ?? (mask ? 'border-box' : 'padding-box');
      return [
        own('image'),
        `${own('position') ?? '0% 0%'} / ${own('size') ?? 'auto'}`,
        own('repeat'),
        own('attachment'),
        origin,
        own('clip') ?? 'border-box',
        own('composite'),
        own('color'),
      ]
        .filter(Boolean)
        .join(' ');
    };
    return { value, css, blend: parts.blend?.value ?? 'normal' };
  });
  return {
    value: list.map((layer) => layer.value),
    css: (t) => [
      `${kind}: ${list.map((layer) => layer.css(t)).join(', ')}`,
      ...(mask
        ? []
        : [
            `background-blend-mode: ${list.map((layer) => layer.blend).join(', ')}`,
          ]),
    ],
  };
}

function filters(property) {
  const makers = [
    () => ['blur', next(2) === 0 ? space(['a']) : text('1.5px')],
    () => ['brightness', text(pick([0.6, 1.4, '80%']))],
    () => ['contrast', text(pick([0.5, 1.6]))],
    () => ['saturate', text(pick([0.2, 2.5, '180%']))],
    () => ['grayscale', text(pick([0.4, 1]))],
    () => ['invert', text(pick([0.3, '100%']))],
    () => ['opacity', text(pick([0.35, '80%']))],
    () => ['sepia', text(pick([0.7, 1]))],
    () => ['hueRotate', text(pick(['70deg', '-0.2turn']))],
    () => ['dropShadow', shadow(false)],
  ];
  const list = Array.from({ length: 1 + next(3) }, () => pick(makers)());
  return {
    value: list.map(([name, part]) => ({ [name]: part.value })),
    css: (t) => [
      `${property}: ${list
        .map(
          ([name, part]) =>
            `${name.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`)}(${part.css(t)})`,
        )
        .join(' ')}`,
    ],
  };
}

function shadow(box) {
  const own = color(['ink', 'red', 'blue', 'half']);
  const [x, y] = [space(), space()];
  const blur = maybe(60, () => space(['a', 'b']));
  const spread = box ? maybe(50, () => space()) : undefined;
  const inset = box && next(3) === 0;
  return {
    value: {
      x: x.value,
      y: y.value,
      color: own.value,
      ...(blur == null ? {} : { blur: blur.value }),
      ...(spread == null ? {} : { spread: spread.value }),
      ...(inset ? { inset } : {}),
    },
    css: (t) =>
      [
        inset ? 'inset' : null,
        x.css(t),
        y.css(t),
        blur?.css(t) ?? '0px',
        ...(spread == null ? [] : [spread.css(t)]),
        own.css(t),
      ]
        .filter(Boolean)
        .join(' '),
  };
}
function shadows(property) {
  const list = Array.from({ length: 1 + next(3) }, () =>
    shadow(property === 'box-shadow'),
  );
  return {
    value: list.map((item) => item.value),
    css: (t) => [`${property}: ${list.map((item) => item.css(t)).join(', ')}`],
  };
}

// ---------------------------------------------------------------------------
// Cases.

const resources = {
  noBackground: { kind: 'background', value: ['none'] },
  noMask: { kind: 'mask', value: ['none'] },
  noFilter: { kind: 'filter', value: ['none'] },
  noShadow: { kind: 'shadow', value: ['none'] },
};
const NONE = {
  background: ['background: none', 'background-blend-mode: normal'],
  mask: ['mask: none'],
  filter: ['filter: none'],
  backdropFilter: ['backdrop-filter: none'],
  boxShadow: ['box-shadow: none'],
  textShadow: ['text-shadow: none'],
};
const KIND = {
  background: ['background', 'noBackground'],
  mask: ['mask', 'noMask'],
  filter: ['filter', 'noFilter'],
  backdropFilter: ['filter', 'noFilter'],
  boxShadow: ['shadow', 'noShadow'],
  textShadow: ['shadow', 'noShadow'],
};
const MAKERS = {
  background: () => layers('background', 1 + next(4)),
  mask: () => layers('mask', 1 + next(3)),
  filter: () => filters('filter'),
  backdropFilter: () => filters('backdrop-filter'),
  boxShadow: () => shadows('box-shadow'),
  textShadow: () => shadows('text-shadow'),
};
let names = 0;

/** One property of a case, under up to one condition: `{ style, plain }`. */
function property(key) {
  const [kind, undo] = KIND[key];
  const use = (made) => {
    const name = `r${names++}`;
    resources[name] = { kind, value: made.value };
    return ['$resource', name];
  };
  const base = MAKERS[key]();
  const condition = pick([null, null, 'wide', 'rtl']);
  const plain = [{ condition: null, css: base.css }];
  if (condition == null) return { style: use(base), plain };
  const other = next(3) === 0 ? null : MAKERS[key]();
  plain.push({ condition, css: other?.css ?? (() => NONE[key]) });
  return {
    style: {
      default: use(base),
      [condition]: other == null ? ['$resource', undo] : use(other),
    },
    plain,
  };
}

function makeStyle(keys) {
  const style = {};
  const plain = [];
  for (const key of keys) {
    const made = property(key);
    style[key] = made.style;
    plain.push(...made.plain);
  }
  return { style, plain };
}

const cases = Array.from({ length: CASES }, (_, index) => {
  // Every property comes first in turn; the others join at random.
  const all = Object.keys(MAKERS);
  const first = all[index % all.length];
  const keys = all.filter((key) => key === first || next(100) < 25);
  const outer = makeStyle(keys);
  const inner = makeStyle(
    ['background', 'filter', 'backdropFilter'].filter(() => next(100) < 40),
  );
  for (const part of [outer, inner]) {
    if (next(4) === 0) {
      const value = pick([...BLENDS, 'plus-lighter']);
      part.style.mixBlendMode = value;
      part.plain.push({
        condition: null,
        css: () => [`mix-blend-mode: ${value}`],
      });
    }
    if (next(4) === 0) {
      const value = pick([0.35, 0.6]);
      part.style.opacity = { default: value, wide: 0.9 };
      part.plain.push(
        { condition: null, css: () => [`opacity: ${value}`] },
        { condition: 'wide', css: () => ['opacity: 0.9'] },
      );
    }
  }
  if (next(5) === 0) {
    outer.style.isolation = 'isolate';
    outer.plain.push({ condition: null, css: () => ['isolation: isolate'] });
  }
  return { outer, inner };
});

const colorTokens = (theme) =>
  Object.fromEntries(
    Object.entries(COLORS).map(([name, values]) => [
      name,
      { value: values[theme] },
    ]),
  );
const system = compiler.buildDesignSystem({
  systemId: 'ce052-render',
  tokens: {
    colors: colorTokens(0),
    spacing: Object.fromEntries(
      Object.entries(SPACES).map(([name, value]) => [name, { value }]),
    ),
  },
  themes: { dark: { tokens: { colors: colorTokens(1) } } },
  conditions: { wide: WIDE, rtl: ':dir(rtl)' },
  propertyDomains: {
    mixBlendMode: { values: [...BLENDS, 'plus-lighter'] },
    isolation: { values: ['isolate'] },
    color: { values: ['transparent'] },
  },
  resources: {
    ...resources,
    clipped: {
      kind: 'background',
      value: [
        {
          image: {
            direction: 'to right',
            colors: [token('colors.red'), token('colors.gold')],
          },
          clip: 'text',
        },
      ],
    },
  },
});

// The tokens and the theme: no style is compiled yet.
const VARIABLES = system.renderCss();

const COLUMNS = 6;
const TILE = [150, 100];

async function paint(shown, states, flags = []) {
  const sheet = system.create(
    Object.fromEntries(
      shown.flatMap(({ outer, inner }, i) => [
        [`o${i}`, outer.style],
        [`i${i}`, inner.style],
      ]),
    ),
  );
  const classOf = (name) =>
    props(
      JSON.parse(
        JSON.stringify(toStyleRef(sheet.compiled[name], 'ce052-render')),
      ),
    ).className ?? '';
  const rules = Object.entries(sheet.injected).map(([key, rule]) => [
    key,
    rule,
    rule.priority,
  ]);
  const emitted = compiler.processStylexRules(rules, { useLayers: false });

  const plain = shown.flatMap(({ outer, inner }, i) =>
    [
      ['o', outer],
      ['i', inner],
    ].flatMap(([side, part]) =>
      [0, 1].flatMap((t) =>
        [null, 'rtl', 'wide'].map((condition) => {
          const body = part.plain
            .filter((entry) => entry.condition === condition)
            .flatMap((entry) => entry.css(t))
            .join('; ');
          const selector = `[data-theme="${t}"] .p${side}${i}${condition === 'rtl' ? ':dir(rtl)' : ''}`;
          const rule = `${selector} { ${body} }`;
          return condition === 'wide' ? `${WIDE} { ${rule} }` : rule;
        }),
      ),
    ),
  );
  const tiles = shown.map((_, i) => [
    (i % COLUMNS) * TILE[0],
    Math.floor(i / COLUMNS) * TILE[1],
    ...TILE,
  ]);
  const body = shown
    .map(
      (one, i) =>
        `<section style="left:${tiles[i][0]}px;top:${tiles[i][1]}px"><div class="box" data-key="o${i}">${one.label ?? 'Aa'}<p data-key="i${i}">Bb</p></div></section>`,
    )
    .join('');
  const html = `<!doctype html><meta charset="utf-8"><style>
body { margin: 0; font: 22px/24px serif; }
section { position: absolute; width: ${TILE[0]}px; height: ${TILE[1]}px; box-sizing: border-box; overflow: hidden; isolation: isolate; padding: 12px;
  background: repeating-linear-gradient(45deg, #9ab 0 6px, #fff 6px 13px); }
.box { box-sizing: border-box; height: 74px; width: 118px; padding: 7px; border: 5px dashed rgb(0 90 60 / 0.6); }
.narrow .box { width: 47px; }
p { margin: 0; height: 22px; padding: 2px; border: 1px solid; }
${VARIABLES}
${emitted}
${plain.join('\n')}
</style><body>${body}<script>
const classes = ${JSON.stringify(
    Object.fromEntries(
      shown.flatMap((_, i) => [`o${i}`, `i${i}`]).map((k) => [k, classOf(k)]),
    ),
  )};
const themes = ${JSON.stringify(['', system.props(system.themes.dark).className])};
const boxes = [...document.querySelectorAll('[data-key]')];
window.ready = document.fonts.ready;
window.show = (side, { dir, narrow, theme }) => {
  document.body.dir = dir;
  document.body.dataset.theme = theme;
  document.body.className = (narrow ? 'narrow ' : '') + themes[theme];
  for (const box of boxes) {
    const own = side === 'ours' ? classes[box.dataset.key] : side === 'plain' ? 'p' + box.dataset.key : '';
    box.className = (box.matches('p') ? '' : 'box ') + own;
  }
};
// A background list is repeated or cut to the number of images, so 'scroll' and
// 'scroll, scroll' are one value for two images.
const listOf = (text) => text.split(/, (?![^(]*[)])/);
const layered = /^background-(attachment|blend-mode|clip|origin|position|repeat|size)/;
window.computed = () =>
  [...document.querySelectorAll('section')].map((section) =>
    [...section.querySelectorAll('[data-key]')]
      .map((box) => {
        const style = getComputedStyle(box);
        const images = listOf(style.backgroundImage.replace(/[(](?:[^()]|[(][^()]*[)])*[)]/g, '')).length;
        return [...style].map((name) => {
          const value = style.getPropertyValue(name);
          const list = listOf(value);
          return name + ':' + (layered.test(name)
            ? Array.from({ length: images }, (_, i) => list[i % list.length]).join(', ')
            : value);
        }).join(';');
      })
      .join('|'),
  );
</script>`;
  const scratch = fs.mkdtempSync(path.join(os.homedir(), 'pms-ce052-'));
  try {
    const page = path.join(scratch, 'page.html');
    fs.writeFileSync(page, html);
    const spec = path.join(scratch, 'spec.json');
    fs.writeFileSync(
      spec,
      JSON.stringify({
        page,
        size: [COLUMNS * TILE[0], Math.ceil(shown.length / COLUMNS) * TILE[1]],
        tiles,
        states,
        rounding: ROUNDING,
        flags,
      }),
    );
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'cdp-paint.mjs'), BROWSER, spec],
      { encoding: 'utf8', timeout: 110000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0) {
      throw new Error(child.stderr || String(child.error));
    }
    return { readings: JSON.parse(child.stdout), plain };
  } finally {
    // A helper process of the browser may still be writing its profile. Only
    // the asynchronous form retries when a directory fills up again.
    await fs.promises.rm(scratch, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 100,
    });
  }
}

// The rasterizer rounds the same page differently from one capture to the next:
// 2 to 4 of 255 levels were measured, and at least 247 for a part that was not
// painted yet. Between two boxes a few levels are this noise only when the
// browser gave them the same styles: a wrong rule can be as faint (7 % of the
// declarations, when one is left out).
const ROUNDING = 8;
const isSame = ([pixels, largest, , sameStyles]) =>
  pixels === 0 || (largest <= ROUNDING && sameStyles);

const STATES = ['ltr', 'rtl'].flatMap((dir) =>
  [false, true].flatMap((narrow) =>
    [0, 1].map((theme) => ({
      // Two windows, so that each condition is on and off with each direction.
      viewport: [narrow === (theme === 0) ? 1200 : 940, 800],
      state: { dir, narrow, theme },
    })),
  ),
);

test(`${CASES} cases paint the pixels of the plain CSS in ${STATES.length} states`, async () => {
  const BATCH = 72;
  const different = [];
  let visible = 0;
  for (let from = 0; from < cases.length; from += BATCH) {
    const shown = cases.slice(from, from + BATCH);
    const { readings, plain } = await paint(shown, STATES);
    expect(readings).toHaveLength(shown.length * STATES.length);
    // The rasterizer can paint the same page with a few other pixels in another
    // run of the browser. A wrong rule differs in every run, so a picture counts
    // as different only when it is so in three.
    for (let run = 0; run < 2 && !readings.every(isSame); run++) {
      const again = (await paint(shown, STATES)).readings;
      for (const [at, reading] of again.entries())
        if (reading[0] < readings[at][0]) readings[at] = reading;
    }
    for (const [at, reading] of readings.entries()) {
      const [pixels, largest, changed, sameStyles] = reading;
      if (changed > 0) visible++;
      if (isSame(reading)) continue;
      const index = at % shown.length;
      different.push({
        index: from + index,
        ...STATES[Math.floor(at / shown.length)],
        pixels,
        largest,
        sameStyles,
        plain: plain.filter((rule) =>
          new RegExp(`\\.p[oi]${index}[ :]`).test(rule),
        ),
      });
    }
  }
  process.stdout.write(
    `effects: ${cases.length * STATES.length} pictures, ${visible} changed by the style, ${different.length} different\n`,
  );
  expect(different.slice(0, 3)).toEqual([]);
  // The comparison is not empty: the styles do paint.
  expect(visible).toBeGreaterThan(cases.length * STATES.length * 0.95);
}, 120000);

test('text painted with a clipped gradient stays visible in forced colors', async () => {
  const clipped = {
    label: 'Clipped text',
    outer: {
      style: { background: ['$resource', 'clipped'], color: 'transparent' },
      plain: [{ condition: null, css: () => ['color: CanvasText'] }],
    },
    inner: { style: {}, plain: [] },
  };
  const states = [
    { viewport: [940, 800], state: { dir: 'ltr', narrow: false, theme: 0 } },
  ];
  // With colors the gradient shows through the text; in forced colors the same
  // text is painted in the system color, as text without the effect is.
  const [colors] = (await paint([clipped], states)).readings;
  const [forced] = (await paint([clipped], states, ['--force-high-contrast']))
    .readings;
  expect(colors[0]).toBeGreaterThan(100);
  expect(forced.slice(0, 2)).toEqual([0, 0]);
}, 120000);
