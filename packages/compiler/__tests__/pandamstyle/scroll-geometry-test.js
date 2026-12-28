/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-04.3 (#56): what the compiler and `props` render against the same
 * declarations written as plain CSS, left-to-right, right-to-left,
 * `vertical-rl` and `vertical-lr`, in a narrow and a wide window.
 *
 * Each scene records element boxes, computed overflow and scroll properties,
 * the element hit around a clipped box, the positions of a scroll container
 * after real key events and after `scrollTo`, and the sticky and fixed boxes
 * once it has scrolled.
 *
 * The cases are every approved value of the CE-04.3 rows, the 25 pairs of the
 * two overflow axes, then `PMS_SCROLL_CASES` seeded combinations (40 by
 * default). The browser is driven over its DevTools pipe, which needs no
 * package.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { loadCompiler } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const RANDOM_CASES = Number(process.env.PMS_SCROLL_CASES ?? 40);

const MODES = {
  ltr: 'writing-mode:horizontal-tb;direction:ltr',
  rtl: 'writing-mode:horizontal-tb;direction:rtl',
  'vertical-rl': 'writing-mode:vertical-rl;direction:ltr',
  'vertical-lr': 'writing-mode:vertical-lr;direction:ltr',
};
const VIEWPORTS = [
  [360, 640],
  [1280, 800],
];

const open = (value) => ({ value, visibility: 'public' });
const TOKENS = {
  spacing: { s: open('7px'), m: open('19px'), n: open('-11px') },
  sizes: { m: open('6rem') },
};
const s = token('spacing.s');
const m = token('spacing.m');
const n = token('spacing.n');
const size = token('sizes.m');
const PLAIN = new Map([
  [s, '7px'],
  [m, '19px'],
  [n, '-11px'],
  [size, '6rem'],
]);
const CONDITIONS = { card: '@container card (min-width: 200px)' };

const kebab = (key) => key.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);

const OVERFLOW = ['visible', 'hidden', 'clip', 'scroll', 'auto'];
const LOGICAL = ['BlockStart', 'BlockEnd', 'InlineStart', 'InlineEnd'];
const PHYSICAL = ['Top', 'Right', 'Bottom', 'Left'];

const IMAGE =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='60'%3E%3Crect width='120' height='60'/%3E%3C/svg%3E";
const cells = (from) =>
  [0, 1, 2, 3, 4, 5]
    .map((i) => `<i class="cell${from === i ? ' item ITEM' : ''}">${i}</i>`)
    .join('');
const WORDS = 'alpha beta gamma delta epsilon zeta eta theta iota kappa ';

// The fixtures: plain CSS that no case changes, and the markup around the box
// that a case styles (`BOX`) and one of its descendants (`ITEM`).
const FIXTURES = {
  // A scroll container that overflows on both axes.
  scroll: {
    css: '.box{inline-size:200px;block-size:120px;position:relative;margin:20px;outline:1px solid}.cell{inline-size:90px;block-size:50px;outline:1px solid}.wide{inline-size:420px;block-size:10px}',
    html: `<div class="box BOX" tabindex="0">${cells(3)}<div class="wide">w</div></div><i>after</i>`,
  },
  // Snap points: every cell snaps unless the case says otherwise.
  snap: {
    css: '.box{inline-size:150px;block-size:110px;overflow:auto;position:relative}.track{inline-size:700px;display:flex;flex-wrap:wrap;gap:10px}.cell{inline-size:130px;block-size:80px;scroll-snap-align:start;outline:1px solid}',
    html: `<div class="box BOX" tabindex="0"><div class="track">${cells(2)}</div></div>`,
  },
  // The box sits between a scroll container and the item.
  stuck: {
    css: '.scroll{overflow:auto;inline-size:220px;block-size:130px;position:relative;margin:25px}.pad{inline-size:60px;block-size:40px}.box{inline-size:150px;block-size:90px;outline:1px solid}.item{inline-size:40px;block-size:20px;outline:1px solid}.long{inline-size:600px;block-size:600px}',
    html: '<div class="scroll" tabindex="0"><div class="pad"></div><div class="box BOX"><div class="pad"></div><div class="item ITEM">s</div></div><div class="long">l</div></div>',
  },
  clip: {
    css: '.wrap{padding:40px}.box{inline-size:80px;block-size:50px;padding:6px;border:4px solid;margin:0}.item{inline-size:150px;block-size:110px;background:#ccc}',
    html: '<div class="wrap"><div class="box BOX"><div class="item ITEM">c</div></div></div>',
  },
  replaced: {
    css: '.box{inline-size:100px;block-size:70px;position:relative;margin:30px}.item{inline-size:80px;block-size:40px;border:6px solid;padding:9px;margin:5px}',
    html: `<div class="box BOX"><img class="item ITEM" alt="" src="${IMAGE}"></div>`,
  },
  table: {
    css: '.box{inline-size:260px}.row{display:table-row}.row>i{display:table-cell;outline:1px solid;padding:3px}.cap{display:table-caption;outline:1px solid}',
    html: '<div class="box BOX" style="display:table"><div class="cap">caption</div><div class="row"><i class="item ITEM">one very long cell of words in a row</i><i>2</i><i></i></div><div class="row"><i>a</i><i></i><i>ccc</i></div></div>',
  },
  // The table display values themselves.
  display: {
    css: '.box>i,.item>i{outline:1px solid;padding:3px}',
    html: '<div class="box BOX"><i class="item ITEM">one</i><i>two words</i><i>three</i></div><i>after</i>',
  },
  columns: {
    css: '.box{inline-size:300px;block-size:150px;column-gap:10px}p{margin:0}.item{background:#ddd}',
    html: `<div class="box BOX"><p>${WORDS}</p><p class="item ITEM">${WORDS}</p><p>${WORDS.repeat(2)}</p></div>`,
  },
  container: {
    css: '.wrap{inline-size:240px;block-size:240px}.item{inline-size:30px;block-size:30px;outline:1px solid}',
    html: '<div class="wrap"><div class="box BOX"><div class="item ITEM">q</div></div></div>',
  },
};

function declarationsText(style) {
  return Object.entries(style)
    .map(([key, value]) => `${kebab(key)}:${PLAIN.get(value) ?? value}`)
    .join(';');
}
const single = (fixture, target, style) => ({
  fixture,
  [target]: style,
});

function fixedCases() {
  const cases = [];
  const add = (fixture, target, key, values) => {
    for (const value of values) {
      cases.push(single(fixture, target, { [key]: value }));
    }
  };

  // Mixed axes: `visible` computes to `auto`, `clip` to `hidden`, when the
  // other axis scrolls.
  for (const overflowX of OVERFLOW) {
    for (const overflowY of OVERFLOW) {
      cases.push(single('scroll', 'box', { overflowX, overflowY }));
    }
  }
  for (const key of ['overflowBlock', 'overflowInline', 'overflow']) {
    add('scroll', 'box', key, OVERFLOW);
  }
  for (const overflow of ['hidden', 'auto']) {
    for (const key of ['overflowX', 'overflowY', 'overflowInline']) {
      cases.push(single('scroll', 'box', { overflow, [key]: 'clip' }));
    }
  }
  for (const key of ['', 'X', 'Y', 'Block', 'Inline']) {
    for (const value of ['auto', 'contain', 'none']) {
      cases.push(
        single('scroll', 'box', {
          overflow: 'auto',
          [`overscrollBehavior${key}`]: value,
        }),
      );
    }
  }
  for (const value of ['auto', 'stable', 'stable both-edges']) {
    cases.push(
      single('scroll', 'box', { overflow: 'auto', scrollbarGutter: value }),
    );
  }
  for (const value of ['auto', 'smooth']) {
    cases.push(
      single('scroll', 'box', { overflow: 'auto', scrollBehavior: value }),
    );
  }

  for (const axis of ['x', 'y', 'block', 'inline', 'both']) {
    for (const strictness of ['', ' mandatory', ' proximity']) {
      cases.push(
        single('snap', 'box', { scrollSnapType: `${axis}${strictness}` }),
      );
    }
  }
  cases.push(single('snap', 'box', { scrollSnapType: 'none' }));
  const both = { scrollSnapType: 'both mandatory' };
  const points = ['none', 'start', 'end', 'center'];
  for (const block of points) {
    for (const inline of points) {
      const value = block === inline ? block : `${block} ${inline}`;
      cases.push({
        fixture: 'snap',
        box: both,
        item: { scrollSnapAlign: value },
      });
    }
  }
  for (const value of ['normal', 'always']) {
    cases.push({
      fixture: 'snap',
      box: both,
      item: { scrollSnapStop: value },
    });
  }
  const suffixes = [...PHYSICAL, ...LOGICAL];
  for (const suffix of ['', 'Block', 'Inline', ...suffixes]) {
    for (const value of [m, n]) {
      cases.push({
        fixture: 'snap',
        box: both,
        item: { [`scrollMargin${suffix}`]: value },
      });
    }
    for (const value of [m, '10%', 'auto']) {
      cases.push(
        single('snap', 'box', {
          ...both,
          [`scrollPadding${suffix}`]: value,
        }),
      );
    }
  }

  // Sticky and fixed inside a scroll container, and what contains them.
  for (const position of ['sticky', 'fixed', 'absolute']) {
    for (const inset of ['insetBlockStart', 'insetInlineStart', 'bottom']) {
      const item = { position, [inset]: s };
      cases.push(single('stuck', 'item', item));
      for (const key of ['overflow', 'overflowX', 'overflowBlock']) {
        for (const value of ['hidden', 'clip', 'auto']) {
          cases.push({ fixture: 'stuck', item, box: { [key]: value } });
        }
      }
      for (const value of ['size', 'inline-size']) {
        cases.push({
          fixture: 'stuck',
          item,
          box: { containerType: value },
        });
      }
    }
  }

  for (const value of OVERFLOW) {
    cases.push(single('clip', 'box', { overflow: value }));
  }
  for (const margin of [
    'content-box',
    'padding-box',
    'border-box',
    m,
    '12px',
  ]) {
    cases.push(
      single('clip', 'box', { overflow: 'clip', overflowClipMargin: margin }),
    );
    cases.push(
      single('replaced', 'item', {
        overflow: 'clip',
        overflowClipMargin: margin,
      }),
    );
  }
  add('replaced', 'item', 'overflow', OVERFLOW);

  add('table', 'box', 'tableLayout', ['auto', 'fixed']);
  add('table', 'box', 'captionSide', ['top', 'bottom']);
  add('table', 'box', 'emptyCells', ['show', 'hide']);
  for (const value of [
    'table',
    'inline-table',
    'table-row',
    'table-cell',
    'table-caption',
    'table-row-group',
    'table-header-group',
    'table-footer-group',
    'table-column',
    'table-column-group',
  ]) {
    add('display', 'box', 'display', [value]);
    add('display', 'item', 'display', [value]);
  }

  add('columns', 'box', 'columnCount', ['auto', 1, 3]);
  add('columns', 'box', 'columnWidth', ['auto', '90px', size, m]);
  add('columns', 'box', 'columns', ['auto', 2, '90px']);
  for (const value of ['auto', 'balance']) {
    cases.push(single('columns', 'box', { columnCount: 3, columnFill: value }));
  }
  const three = { columnCount: 3 };
  for (const value of ['none', 'all']) {
    cases.push({
      fixture: 'columns',
      box: three,
      item: { columnSpan: value },
    });
  }
  for (const key of ['breakBefore', 'breakAfter', 'breakInside']) {
    const values =
      key === 'breakInside'
        ? ['auto', 'avoid', 'avoid-page', 'avoid-column']
        : [
            'auto',
            'avoid',
            'avoid-page',
            'page',
            'left',
            'right',
            'recto',
            'verso',
            'avoid-column',
            'column',
          ];
    for (const value of values) {
      cases.push({
        fixture: 'columns',
        box: three,
        item: { [key]: value },
      });
    }
  }
  for (const key of ['orphans', 'widows']) {
    for (const value of [1, 4]) {
      cases.push({ fixture: 'columns', box: three, item: { [key]: value } });
    }
  }

  // Named containers, queried by a canonical condition.
  for (const containerType of ['normal', 'size', 'inline-size']) {
    for (const containerName of ['card', 'other', 'none']) {
      cases.push({
        fixture: 'container',
        box: { containerType, containerName },
        item: { inlineSize: { default: '40px', card: '90px' } },
        itemPlain:
          'inline-size:40px}@container card (min-width: 200px){.p-item.p-item.p-item{inline-size:90px',
      });
    }
  }
  return cases;
}

/** Seeded combinations of the declarations of two or three cases. */
function randomCases(count, pool) {
  let seed = 0x5eed;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  const byFixture = new Map();
  for (const c of pool) {
    if (c.fixture === 'container') continue;
    if (!byFixture.has(c.fixture)) byFixture.set(c.fixture, []);
    byFixture.get(c.fixture).push(c);
  }
  const fixtures = [...byFixture.keys()];
  // One value per longhand: a later declaration would win by priority, not by
  // source order as it does in the plain rule.
  const family = (key) =>
    /^(overflow(?!Clip)|overscroll|scrollMargin|scrollPadding|column)/.exec(
      key,
    )?.[1] ?? (/^(inset|bottom)/.test(key) ? 'inset' : key);
  return Array.from({ length: count }, (_, i) => {
    const fixture = fixtures[i % fixtures.length];
    const list = byFixture.get(fixture);
    const out = { fixture };
    for (let taken = 2 + next(2); taken > 0; taken--) {
      const pick = list[next(list.length)];
      for (const target of ['box', 'item']) {
        const style = pick[target];
        if (
          style == null ||
          Object.keys(style).some((key) =>
            Object.keys(out[target] ?? {}).some(
              (other) => family(other) === family(key),
            ),
          )
        ) {
          continue;
        }
        out[target] = { ...out[target], ...style };
      }
    }
    return out;
  });
}

function designSystem(cases) {
  const values = {};
  for (const c of cases) {
    for (const style of [c.box, c.item]) {
      for (const [key, value] of Object.entries(style ?? {})) {
        if (typeof value === 'symbol') continue;
        const set = (values[key] ??= new Set());
        if (typeof value === 'object') {
          if (value.default != null) {
            for (const nested of Object.values(value)) set.add(nested);
          }
        } else set.add(value);
      }
    }
  }
  const propertyDomains = {};
  for (const [key, set] of Object.entries(values)) {
    // A declaration that only holds token references approves no literal.
    if (set.size > 0) propertyDomains[key] = { values: [...set] };
  }
  for (const base of ['scrollMargin', 'scrollPadding']) {
    for (const suffix of ['', 'Block', 'Inline', ...PHYSICAL, ...LOGICAL]) {
      const key = base + suffix;
      propertyDomains[key] = { ...propertyDomains[key], tokens: ['spacing'] };
    }
  }
  for (const key of ['overflowClipMargin', 'insetBlockStart', 'bottom']) {
    propertyDomains[key] = { ...propertyDomains[key], tokens: ['spacing'] };
  }
  propertyDomains.insetInlineStart = {
    ...propertyDomains.insetInlineStart,
    tokens: ['spacing'],
  };
  propertyDomains.columnWidth = {
    ...propertyDomains.columnWidth,
    tokens: ['sizes', 'spacing'],
  };
  // An override keeps what the patterns emit.
  propertyDomains.display = {
    values: [
      ...new Set([
        ...(propertyDomains.display?.values ?? []),
        'flex',
        'grid',
        'inline-flex',
      ]),
    ],
  };
  propertyDomains.position = { values: ['sticky', 'fixed', 'absolute'] };
  return compiler.buildDesignSystem({
    systemId: 'ce043-geometry',
    tokens: TOKENS,
    conditions: CONDITIONS,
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
            JSON.stringify(toStyleRef(result.compiled[name], 'ce043-geometry')),
          ),
        ).className;
  const scenes = cases.map((c, i) => {
    const { html } = FIXTURES[c.fixture];
    const fill = (box, item) =>
      html.replace('BOX', box).replace('ITEM', item ?? '');
    const plainCss = ['box', 'item']
      .filter((target) => c[target] != null)
      // The class is tripled so the case wins over the fixture, as the
      // compiled rules do in a layer above it.
      .map(
        (target) =>
          `.p-${target}.p-${target}.p-${target}{${c[`${target}Plain`] ?? declarationsText(c[target])}}`,
      )
      .join('');
    return [
      c.fixture,
      fill(className(`box${i}`), className(`item${i}`)),
      fill(c.box == null ? '' : 'p-box', c.item == null ? '' : 'p-item'),
      plainCss,
    ];
  });
  return {
    scenes,
    compiledCss: `${ds.renderCss()}\n${compiler.renderCss(result.injected)}`,
  };
}

/** A browser on its DevTools pipe: messages end with a NUL byte. */
async function launch([width, height]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-scroll-'));
  const child = spawn(
    BROWSER,
    [
      '--headless',
      '--disable-gpu',
      '--disable-smooth-scrolling',
      // Frames as fast as they are drawn: each key waits for stable ones.
      '--disable-frame-rate-limit',
      '--disable-gpu-vsync',
      '--no-first-run',
      `--user-data-dir=${path.join(dir, 'profile')}`,
      `--window-size=${width},${height}`,
      '--remote-debugging-pipe',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] },
  );
  const pending = new Map();
  let stderr = '';
  let buffer = '';
  let id = 0;
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  child.on('exit', () => {
    for (const { reject } of pending.values()) reject(new Error(stderr));
  });
  child.stdio[4].setEncoding('utf8');
  child.stdio[4].on('data', (chunk) => {
    const parts = (buffer + chunk).split('\0');
    buffer = parts.pop();
    for (const part of parts) {
      const message = JSON.parse(part);
      const waiting = pending.get(message.id);
      if (waiting == null) continue;
      pending.delete(message.id);
      if (message.error != null) {
        waiting.reject(new Error(message.error.message));
      } else waiting.resolve(message.result);
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      child.stdio[3].write(
        `${JSON.stringify({ id, method, params, sessionId })}\0`,
      );
    });
  const close = async () => {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await exited;
    // A helper process of the browser may still be writing its profile. Only
    // the asynchronous form retries when a directory fills up again.
    await fs.promises.rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 100,
    });
  };
  return { send, close, dir };
}

/** Asks again until there is an answer: a loaded machine takes its time. */
async function until(read) {
  const end = Date.now() + 30000;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error('the page did not load');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// Runs in the page. `show` lays a scene out; `observe` reads it.
const PAGE = `
  const host = document.getElementById('host');
  const layer = (css) => '@layer fixture {' + css + '}';
  const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
  window.show = async (mode, fixture, markup, css) => {
    document.getElementById('fixture').textContent = layer(base[fixture]);
    document.getElementById('case').textContent = css;
    host.innerHTML = '';
    host.innerHTML = '<div class="root" style="' + modes[mode] + '">' + markup + '</div>';
    window.scrollTo(0, 0);
    for (const image of host.querySelectorAll('img')) await image.decode();
    await frame();
  };
  window.scroller = () =>
    host.querySelector('.scroll') ?? host.querySelector('.box[tabindex]');
  // Without smooth scrolling a key or a snap is done by the next frame.
  window.settle = async () => {
    await frame();
    await frame();
    const el = scroller();
    return el.scrollLeft + ',' + el.scrollTop;
  };
  const round = (v) => Math.round(v * 100) / 100;
  const COMPUTED = ['overflow-x', 'overflow-y', 'overscroll-behavior-x',
    'overscroll-behavior-y', 'scroll-behavior', 'scrollbar-gutter',
    'scroll-snap-type', 'scroll-snap-align', 'scroll-snap-stop',
    'table-layout', 'caption-side', 'empty-cells', 'column-count',
    'column-width', 'column-fill', 'column-span', 'break-before',
    'break-after', 'break-inside', 'orphans', 'widows', 'container-type',
    'container-name', 'overflow-clip-margin', 'position', 'display'];
  window.observe = () => {
    const all = [...host.querySelectorAll('.root, .root *')];
    const boxes = all.map((el) => [...el.getClientRects()]
      .map((r) => [r.x, r.y, r.width, r.height].map(round).join(','))
      .join(';') + ' ' + el.clientWidth + 'x' + el.clientHeight + ' ' +
      el.scrollWidth + 'x' + el.scrollHeight);
    const computed = [...host.querySelectorAll('.box, .item')].map((el) => {
      const style = getComputedStyle(el);
      return COMPUTED.map((name) => style.getPropertyValue(name)).join('|');
    });
    // What is hit around the box: a clipped descendant is not.
    const box = host.querySelector('.box').getBoundingClientRect();
    const hits = [];
    for (const dx of [-14, 3, 40, 88, 105, 140]) {
      for (const dy of [-14, 3, 30, 62, 80, 105]) {
        const hit = document.elementFromPoint(box.x + dx, box.y + dy);
        hits.push(hit == null ? '-' : all.indexOf(hit));
      }
    }
    return { boxes, computed, hits };
  };
`;

const KEYS = {
  ArrowDown: 40,
  ArrowRight: 39,
  ArrowLeft: 37,
  PageDown: 34,
  ArrowUp: 38,
  End: 35,
  Home: 36,
};

/** One browser for each writing mode, side by side. */
async function measure(rendered, viewport) {
  const results = await Promise.all(
    Object.keys(MODES).map((mode) => measureMode(rendered, viewport, mode)),
  );
  const sum = (key) => results.reduce((all, r) => all + r[key], 0);
  return {
    scenes: sum('scenes'),
    boxes: sum('boxes'),
    keyed: sum('keyed'),
    moved: sum('moved'),
    different: results.flatMap((r) => r.different),
    controls: Object.assign({}, ...results.map((r) => r.controls)),
  };
}

async function measureMode({ scenes, compiledCss }, viewport, only) {
  const base = Object.fromEntries(
    Object.entries(FIXTURES).map(([name, f]) => [name, f.css]),
  );
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;font:14px/1.3 monospace}i{display:block;font-style:normal}
    </style><style id="fixture"></style><style id="case"></style><div id="host"></div><script>
    const base = ${JSON.stringify(base)};
    const modes = ${JSON.stringify(MODES)};
    ${PAGE}</script>`;
  const browser = await launch(viewport);
  try {
    const file = path.join(browser.dir, 'page.html');
    fs.writeFileSync(file, html);
    const { targetId } = await browser.send('Target.createTarget', {
      url: `file://${file}`,
      newWindow: true,
      width: viewport[0],
      height: viewport[1],
    });
    const { sessionId } = await browser.send('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const send = (method, params) => browser.send(method, params, sessionId);
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails != null) {
        throw new Error(JSON.stringify(exceptionDetails));
      }
      return result.value;
    };
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await until(() => evaluate('typeof window.show === "function"'));
    const press = async (key) => {
      const event = {
        key,
        code: key,
        windowsVirtualKeyCode: KEYS[key],
        nativeVirtualKeyCode: KEYS[key],
      };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    };
    const scene = async (mode, fixture, markup, css) => {
      await evaluate(
        `show(${JSON.stringify(mode)}, ${JSON.stringify(fixture)}, ${JSON.stringify(markup)}, ${JSON.stringify(css)})`,
      );
      const out = await evaluate('observe()');
      if (await evaluate('scroller() != null')) {
        const positions = [];
        await evaluate('scroller().focus({preventScroll: true})');
        const inline = mode === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
        const block =
          mode === 'vertical-rl'
            ? 'ArrowLeft'
            : mode === 'vertical-lr'
              ? 'ArrowRight'
              : 'ArrowDown';
        const across = mode.startsWith('vertical') ? 'ArrowDown' : inline;
        for (const key of [block, across, 'PageDown', 'End', 'Home']) {
          await press(key);
          positions.push(await evaluate('settle()'));
        }
        // `scrollTo` snaps at once, and a smooth container has not moved yet.
        const sign = mode === 'rtl' || mode === 'vertical-rl' ? -1 : 1;
        for (const [x, y] of [
          [37, 61],
          [150, 100],
        ]) {
          positions.push(
            await evaluate(
              `(() => { const el = scroller(); el.scrollTo(${sign * x}, ${y}); return el.scrollLeft + ',' + el.scrollTop; })()`,
            ),
          );
          positions.push(await evaluate('settle()'));
        }
        // Sticky and fixed boxes, once scrolled.
        out.scrolled = (await evaluate('observe()')).boxes;
        out.positions = positions;
      }
      return out;
    };

    const different = [];
    const report = { scenes: 0, boxes: 0, keyed: 0, moved: 0 };
    const none = new Map();
    for (const mode of [only]) {
      for (let i = 0; i < scenes.length; i++) {
        const [fixture, ours, plain, plainCss] = scenes[i];
        const a = await scene(mode, fixture, ours, compiledCss);
        const b = await scene(mode, fixture, plain, plainCss);
        report.scenes++;
        report.boxes += a.boxes.length + (a.scrolled?.length ?? 0);
        report.keyed += a.positions == null ? 0 : 1;
        if (JSON.stringify(a) !== JSON.stringify(b)) {
          different.push({ mode, i, a, b });
        }
        const key = `${mode}:${fixture}`;
        if (!none.has(key)) {
          const bare = plain.replace(/ p-(box|item)/g, ' ');
          none.set(key, JSON.stringify(await scene(mode, fixture, bare, '')));
        }
        if (JSON.stringify(b) !== none.get(key)) report.moved++;
      }
    }

    // Controls: the comparison sees a physical axis in a vertical writing
    // mode, a keyboard scroll, a snap point and a clip.
    const styled = (fixture) =>
      FIXTURES[fixture].html.replace('BOX', 'p-box').replace('ITEM', 'p-item');
    const see = async (mode, fixture, css) =>
      JSON.stringify(
        await scene(mode, fixture, styled(fixture), `.p-box.p-box{${css}}`),
      );
    const controls = {};
    for (const [name, mode, fixture, one, other] of [
      [
        'axis',
        'vertical-rl',
        'scroll',
        'overflow-block:hidden',
        'overflow-y:hidden',
      ],
      ['keyboard', 'ltr', 'scroll', 'overflow:auto', 'overflow:clip'],
      ['snap', 'ltr', 'snap', 'scroll-snap-type:both mandatory', ''],
      [
        'clip',
        'ltr',
        'clip',
        'overflow:clip',
        'overflow:clip;overflow-clip-margin:12px',
      ],
    ].filter((control) => control[1] === only)) {
      controls[name] =
        (await see(mode, fixture, one)) !== (await see(mode, fixture, other));
    }
    return { ...report, different, controls };
  } finally {
    await browser.close();
  }
}

jest.setTimeout(900000);

const fixed = fixedCases();
const cases = [...fixed, ...randomCases(RANDOM_CASES, fixed)];
let rendered;

test.each(VIEWPORTS)(
  'scrolling and boxes match plain CSS in a %ix%i window',
  async (width, height) => {
    rendered ??= render(cases);
    const result = await measure(rendered, [width, height]);
    // Counts of the run, for the record.
    process.stdout.write(
      `scroll geometry ${width}x${height}: ${cases.length} cases ` +
        `(${RANDOM_CASES} seeded), ${result.scenes} scenes, ` +
        `${result.keyed} with keyboard scrolling, ${result.boxes} element ` +
        `boxes, ${result.moved} scenes where the case changes something, ` +
        `${result.different.length} differences\n`,
    );
    expect(result.controls).toEqual({
      axis: true,
      keyboard: true,
      snap: true,
      clip: true,
    });
    expect(
      result.different
        .slice(0, 3)
        .map(({ mode, i, a, b }) => ({ mode, case: cases[i], a, b })),
    ).toEqual([]);
    expect(result.different).toHaveLength(0);
    // Most cases must change something, or the comparison shows nothing.
    expect(result.moved).toBeGreaterThan(result.scenes / 2);
  },
);

test.each(Object.keys(MODES))(
  'mixed overflow axes compute as plain CSS does, %s',
  async (mode) => {
    const pairs = OVERFLOW.flatMap((x) => OVERFLOW.map((y) => [x, y]));
    const mixed = pairs.map(([overflowX, overflowY]) =>
      single('scroll', 'box', { overflowX, overflowY }),
    );
    const { scenes, compiledCss } = render(mixed);
    const plainCss = scenes
      .map(([, , , css], i) => css.replace(/\.p-box/g, `.p${i}`))
      .join('');
    const ours = scenes.map(([, markup]) => markup).join('');
    const plain = scenes
      .map(([, , markup], i) => markup.replace('p-box', `p${i}`))
      .join('');
    const browser = await launch([360, 640]);
    let computed;
    try {
      const file = path.join(browser.dir, 'mixed.html');
      fs.writeFileSync(
        file,
        `<!doctype html><style>${compiledCss}\n${plainCss}</style><div style="${MODES[mode]}">${ours}${plain}</div><script>
          document.title = JSON.stringify([...document.querySelectorAll('.box')]
            .map((el) => [getComputedStyle(el).overflowX, getComputedStyle(el).overflowY]));
        </script>`,
      );
      const { targetId } = await browser.send('Target.createTarget', {
        url: `file://${file}`,
      });
      const { sessionId } = await browser.send('Target.attachToTarget', {
        targetId,
        flatten: true,
      });
      const title = await until(async () => {
        const { result } = await browser.send(
          'Runtime.evaluate',
          { expression: 'document.title', returnByValue: true },
          sessionId,
        );
        return result.value.startsWith('[') && result.value;
      });
      computed = JSON.parse(title);
    } finally {
      await browser.close();
    }
    const first = computed.slice(0, pairs.length);
    expect(first).toEqual(computed.slice(pairs.length));
    pairs.forEach(([x, y], i) => {
      for (const [value, other, seen] of [
        [x, y, first[i][0]],
        [y, x, first[i][1]],
      ]) {
        const scrolls = !['visible', 'clip'].includes(other);
        const expected = scrolls && value === 'visible' ? ['auto'] : [value];
        // CSS Overflow 3 also computes `clip` to `hidden` there; engines
        // differ, and the plain rule above is the reference.
        if (scrolls && value === 'clip') expected.push('hidden');
        expect(expected).toContain(seen);
      }
    });
  },
);
