/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.3 (#61): what the compiler and `props` render on native controls,
 * against the same requests written as plain CSS: a button, a text field, a
 * text area, a checkbox, a select and a range, each normal, disabled and
 * read-only.
 *
 * Each scene records the computed interaction styles of every control; what a
 * double click and a mouse drag select; what a click reaches; the size after a
 * drag of the resize handle; whether a touch drag scrolls; and the focus ring
 * at each stop of the Tab key. The scenes are each approved value, then
 * `PMS_INTERACTION_CASES` seeded combinations (20 by default), with values
 * under `:disabled` and `:read-only`.
 *
 * The plain CSS is written here, not derived from the compiler's rows.
 * `PMS_CHROMIUM` names the browser. With `PMS_ELECTRON`, the executable of an
 * Electron, the same file runs in Electron (under a display server).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadCompiler } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const ELECTRON = process.env.PMS_ELECTRON;
const BROWSER = ELECTRON ?? process.env.PMS_CHROMIUM ?? 'chromium';
const RANDOM_CASES = Number(process.env.PMS_INTERACTION_CASES ?? 20);

const VALUES = {
  cursor: ['pointer', 'default', 'not-allowed', 'text', 'grab', 'col-resize'],
  userSelect: ['none', 'text', 'all', 'auto'],
  pointerEvents: ['none', 'auto'],
  touchAction: [
    'auto',
    'none',
    'manipulation',
    'pan-x',
    'pan-y',
    'pan-x pan-y',
  ],
  resize: ['none', 'both', 'horizontal', 'vertical', 'block', 'inline'],
  appearance: ['none', 'auto', 'textfield', 'menulist-button'],
  accentColor: ['auto', 'CanvasText'],
  caretColor: ['auto', 'transparent'],
  colorScheme: ['normal', 'light', 'dark', 'only light'],
  fieldSizing: ['fixed', 'content'],
  WebkitAppRegion: ['drag', 'no-drag'],
};
const kebab = (key) => key.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);

// `WebkitAppRegion` needs the qualified Electron profile to be declared.
const { record: ELECTRON_TARGETS } = compiler.targets.resolveTargets({
  profiles: ['pandamstyle:electron@1'],
});
const definition = {
  systemId: 'ce053',
  tokens: { colors: { c: { value: '#b00020', visibility: 'public' } } },
  conditions: { off: ':disabled', fixed: ':read-only' },
  propertyDomains: Object.fromEntries(
    Object.entries(VALUES).map(([key, values]) => [
      key,
      key === 'caretColor' || key === 'accentColor'
        ? { values, tokens: ['colors'] }
        : { values },
    ]),
  ),
};
const system = compiler.buildDesignSystem(
  definition,
  {},
  { targets: ELECTRON_TARGETS },
);

function cases() {
  const fixed = Object.entries(VALUES).flatMap(([key, values]) =>
    values.map((value) => ({ [key]: value })),
  );
  let seed = 0x53;
  const next = (bound) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % bound;
  };
  const keys = Object.keys(VALUES);
  const any = (key) => VALUES[key][next(VALUES[key].length)];
  const random = Array.from({ length: RANDOM_CASES }, () => {
    const style = {};
    for (let k = 2 + next(4); k > 0; k--) {
      const key = keys[next(keys.length)];
      const state = [null, 'off', 'fixed'][next(3)];
      style[key] =
        state == null ? any(key) : { default: any(key), [state]: any(key) };
    }
    return style;
  });
  return [...fixed, ...random];
}

/** The plain CSS of one request, for the class `cls`. */
function plain(cls, style) {
  const blocks = { '': [], ':disabled': [], ':read-only': [] };
  const states = { default: '', off: ':disabled', fixed: ':read-only' };
  for (const [key, value] of Object.entries(style)) {
    const branches = typeof value === 'object' ? value : { default: value };
    for (const [state, own] of Object.entries(branches)) {
      const names = key === 'userSelect' ? ['-webkit-user-select'] : [];
      for (const name of [...names, kebab(key)]) {
        blocks[states[state]].push(`${name}:${own}`);
      }
    }
  }
  // `:disabled` wins over `:read-only`, as the compiler orders them.
  return [':read-only', ':disabled']
    .map((state) => [state, blocks[state]])
    .reduce(
      (css, [state, list]) =>
        list.length === 0
          ? css
          : `${css}.${cls}.${cls}${state}{${list.join(';')}}`,
      blocks[''].length === 0 ? '' : `.${cls}{${blocks[''].join(';')}}`,
    );
}

function compile(all) {
  const namespaces = Object.fromEntries(all.map((s, i) => [`n${i}`, s]));
  const { compiled, injected } = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces,
  });
  const sheet = compiler.processStylexRules(
    Object.entries(injected).map(([key, rule]) => [key, rule, rule.priority]),
    { useLayers: false },
  );
  const scenes = all.map((style, i) => ({
    ours: props(
      JSON.parse(JSON.stringify(toStyleRef(compiled[`n${i}`], 'ce053'))),
    ).className,
    plain: `p${i}`,
    css: plain(`p${i}`, style),
  }));
  return { sheet, scenes };
}

const CONTROLS = {
  button: (a) => `<button ${a}>Go</button>`,
  text: (a) => `<input ${a} type="text" value="word">`,
  area: (a) => `<textarea ${a}>word</textarea>`,
  check: (a) => `<input ${a} type="checkbox">`,
  select: (a) => `<select ${a}><option>one</option></select>`,
  range: (a) => `<input ${a} type="range">`,
};
const STATES = { normal: '', disabled: 'disabled', readonly: 'readonly' };

function page({ sheet, scenes }) {
  return `<!doctype html><meta charset="utf-8"><style>
body{margin:0;font:16px/20px monospace}
.row{display:flex;gap:4px;height:64px;align-items:flex-start}
.row>*{margin:0}
textarea,.box{width:90px;height:40px}
.upright{writing-mode:vertical-rl;position:absolute;left:400px;top:300px}
input[type=text]{width:80px}
.box{overflow:auto;border:1px solid}
.none{-webkit-user-select:none;user-select:none;white-space:nowrap}
.under,.over{position:absolute;left:0;top:300px;width:80px;height:30px}
#scroller{position:absolute;left:200px;top:300px;width:100px;height:80px;overflow:auto}
</style><style>${sheet}</style><style id="plain"></style><button id="start">s</button><div id="host"></div><script>
const scenes = ${JSON.stringify(scenes)};
const controls = {${Object.entries(CONTROLS).map(([name, make]) => `${name}:(a)=>\`${make('${a}')}\``)}};
const states = ${JSON.stringify(STATES)};
const host = document.getElementById('host');
const start = document.getElementById('start');
let clicks = [];
const centre = (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
function show(scene, side) {
  const { [side]: cls, css } = scenes[scene];
  document.getElementById('plain').textContent = side === 'plain' ? css : '';
  clicks = [];
  host.innerHTML = Object.entries(states).map(([state, attr]) =>
    '<div class="row">' + Object.entries(controls).map(([name, make]) =>
      make('id="' + state + '-' + name + '" class="' + cls + '" ' + attr)).join('') + '</div>').join('')
    + '<div class="none">aaaa <span id="styled" class="' + cls + '">bbbb</span> cccc</div>'
    + '<div id="box" class="box ' + cls + '">bb</div>'
    + '<textarea id="upright" class="upright ' + cls + '">word</textarea>'
    + '<button id="under" class="under">u</button><div id="over" class="over ' + cls + '"></div>'
    + '<div id="scroller" class="' + cls + '"><div style="width:400px;height:400px">s</div></div>';
  // The child of an unselectable line takes the styles of the case itself.
  for (const el of host.querySelectorAll('[id]')) {
    el.addEventListener('click', () => clicks.push(el.id));
  }
  window.scrollTo(0, 0);
  const styled = document.getElementById('styled').getBoundingClientRect();
  const line = host.querySelector('.none').getBoundingClientRect();
  const y = styled.y + styled.height / 2;
  const unit = styled.width / 4;
  const corner = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.right - 4, y: r.bottom - 4 }; };
  return {
    words: [{ x: line.x + 2 * unit, y }, centre(document.getElementById('styled'))],
    line: { from: { x: styled.x + 1, y }, to: { x: styled.right + 3 * unit, y } },
    clicks: [centre(document.getElementById('over')), centre(document.getElementById('normal-button')),
      centre(document.getElementById('disabled-button')), centre(document.getElementById('normal-check')),
      centre(document.getElementById('disabled-check'))],
    // The third text area is written vertically.
    handles: [corner('normal-area'), corner('box'), corner('upright')],
    // Above and before the scrollbars.
    scroller: (({ x, y }) => ({ x: x + 40, y: y + 30 }))(document.getElementById('scroller').getBoundingClientRect()),
    stops: 14,
  };
}
const PROPERTIES = ${JSON.stringify([...Object.keys(VALUES).map(kebab), '-webkit-user-select', 'width', 'height'])};
function computed() {
  return [...host.querySelectorAll('[id]')].map((el) => {
    const style = getComputedStyle(el);
    return el.id + ' ' + PROPERTIES.map((p) => style.getPropertyValue(p)).join('|');
  });
}
const sizeOf = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.width + 'x' + r.height; };
function state() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
    clicks,
    checked: ['normal-check', 'disabled-check'].map((id) => document.getElementById(id).checked),
    sizes: [sizeOf('normal-area'), sizeOf('box'), sizeOf('upright')],
    scrolled: [document.getElementById('scroller').scrollLeft > 0, document.getElementById('scroller').scrollTop > 0],
  }))));
}
function focus() {
  const el = document.activeElement;
  const style = getComputedStyle(el);
  return el.id + ' ' + el.matches(':focus-visible') + ' ' + style.outlineStyle + ' ' + style.outlineWidth;
}
</script>`;
}

/** Runs every scene twice in one browser. */
async function run(all) {
  const rendered = compile(all);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-interaction-'));
  try {
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(file, page(rendered));
    const spec = path.join(dir, 'spec.json');
    fs.writeFileSync(
      spec,
      JSON.stringify({
        page: file,
        scenes: all.length,
        electron:
          ELECTRON == null ? null : path.join(__dirname, 'electron-window.cjs'),
      }),
    );
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'cdp-interaction.mjs'), BROWSER, spec],
      { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0) {
      throw new Error(child.stderr || String(child.error));
    }
    return JSON.parse(child.stdout);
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

jest.setTimeout(900000);

const all = cases();
const index = (style) =>
  all.findIndex((one) => JSON.stringify(one) === JSON.stringify(style));

describe('native controls', () => {
  let product;
  let records;
  /** What `props` rendered for one fixed case. */
  const ours = (style) => records[2 * index(style)];
  const computedOf = (record, id) =>
    record.computed.find((line) => line.startsWith(`${id} `));

  beforeAll(async () => {
    ({ product, records } = await run(all));
  });

  test('every scene behaves as the plain CSS', () => {
    const different = [];
    let compared = 0;
    all.forEach((style, i) => {
      const [a, b] = [records[2 * i], records[2 * i + 1]];
      compared += a.computed.length + a.words.length + a.focus.length + 4;
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        different.push([style, a, b]);
      }
    });
    process.stdout.write(
      `interaction ${product}: ${all.length} cases (${RANDOM_CASES} seeded), ` +
        `${compared} readings, ${different.length} differences\n`,
    );
    expect(different.slice(0, 2)).toEqual([]);
    expect(records).toHaveLength(2 * all.length);
  });

  test('user-select: text selects inside an unselectable parent', () => {
    const text = ours({ userSelect: 'text' });
    expect(text.words.map((w) => w.trim())).toEqual(['', 'bbbb']);
    expect(text.dragged).toContain('bb');
    expect(text.dragged).not.toContain('cccc');
    const none = ours({ userSelect: 'none' });
    expect(none.words).toEqual(['', '']);
    expect(none.dragged).toBe('');
  });

  test('pointer-events: none lets a real click through', () => {
    expect(ours({ pointerEvents: 'none' }).state.clicks[0]).toBe('under');
    expect(ours({ pointerEvents: 'auto' }).state.clicks[0]).toBe('over');
  });

  test('resize: a real drag of the handle resizes as approved', () => {
    const sizes = Object.fromEntries(
      VALUES.resize.map((v) => [v, ours({ resize: v }).state.sizes]),
    );
    const [area, box] = sizes.none;
    const grew = (from, to) =>
      from.split('x').map((n, axis) => Number(to.split('x')[axis]) > Number(n));
    expect(
      Object.fromEntries(
        VALUES.resize.map((v) => [
          v,
          [grew(area, sizes[v][0]), grew(box, sizes[v][1])],
        ]),
      ),
    ).toEqual({
      none: [
        [false, false],
        [false, false],
      ],
      both: [
        [true, true],
        [true, true],
      ],
      horizontal: [
        [true, false],
        [true, false],
      ],
      vertical: [
        [false, true],
        [false, true],
      ],
      block: [
        [false, true],
        [false, true],
      ],
      inline: [
        [true, false],
        [true, false],
      ],
    });
  });

  test('resize: block and inline follow a vertical writing mode', () => {
    const size = (v) =>
      ours({ resize: v }).state.sizes[2].split('x').map(Number);
    const [width, height] = size('none');
    const grew = (v) => [size(v)[0] > width, size(v)[1] > height];
    expect({ block: grew('block'), inline: grew('inline') }).toEqual({
      block: [true, false],
      inline: [false, true],
    });
  });

  test('touch-action: a touch drag scrolls only where it may', () => {
    const scrolled = Object.fromEntries(
      VALUES.touchAction.map((v) => [
        v,
        ours({ touchAction: v }).state.scrolled,
      ]),
    );
    // [sideways, down]
    expect(scrolled).toEqual({
      auto: [true, true],
      none: [false, false],
      manipulation: [true, true],
      'pan-x': [true, false],
      'pan-y': [false, true],
      'pan-x pan-y': [true, true],
    });
  });

  test('a cursor reaches every control in every state', () => {
    const record = ours({ cursor: 'not-allowed' });
    for (const state of Object.keys(STATES)) {
      for (const name of Object.keys(CONTROLS)) {
        expect(computedOf(record, `${state}-${name}`)).toContain(
          `${state}-${name} not-allowed|`,
        );
      }
    }
  });

  test('appearance: none keeps focus, the focus ring and the clicks', () => {
    const native = ours({ appearance: 'auto' });
    const bare = ours({ appearance: 'none' });
    expect(bare.focus).toEqual(native.focus);
    // Disabled controls take no focus; the others show a ring.
    const stops = bare.focus.map((line) => line.split(' ')[0]);
    expect(stops).toEqual(
      expect.arrayContaining(
        Object.keys(CONTROLS).flatMap((name) => [
          `normal-${name}`,
          `readonly-${name}`,
        ]),
      ),
    );
    expect(stops.filter((id) => id.startsWith('disabled-'))).toEqual([]);
    for (const line of bare.focus.filter((l) =>
      /^(normal|readonly)-/.test(l),
    )) {
      expect(line).toMatch(/ true (?!none)/);
    }
  });

  test('the engine computes the drag region of the Electron extension', () => {
    for (const value of VALUES.WebkitAppRegion) {
      expect(
        computedOf(ours({ WebkitAppRegion: value }), 'box').split('|'),
      ).toContain(value);
    }
  });

  // What the compiler cannot give back, as in plain CSS (design note).
  test('appearance: none collapses a checkbox that has no size', () => {
    const native = ours({ appearance: 'auto' });
    const bare = ours({ appearance: 'none' });
    expect(native.state.checked).toEqual([true, false]);
    expect(bare.state.checked).toEqual([false, false]);
    expect(computedOf(bare, 'normal-check')).toMatch(/\|0px\|0px$/);
  });
});
