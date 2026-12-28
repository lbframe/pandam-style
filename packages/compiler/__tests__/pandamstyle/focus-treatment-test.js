/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-05.1 (#59): what keyboard focus paints on native controls, in Chromium,
 * with forced colours emulated and not. A control is reached with a real Tab
 * key, and the pixels that change on its edge and around it are counted: all
 * but the middle, where a text field paints its caret.
 *
 * Three treatments are compiled: none (the browser's ring), a system-owned
 * ring written as a `declarations` resource under `:focus-visible`, and a
 * treatment made only of a shadow, which the browser's ring completes. The
 * last one is hand-written CSS, `outline: none` with the same shadow, which no
 * style of the compiler can express: it shows that the measure sees a focus
 * treatment disappear.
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

const open = (value) => ({ value, visibility: 'public' });
const ref = (id) => ['$resource', id];
const definition = {
  systemId: 'ce051-focus',
  tokens: {
    colors: { ring: open('#ff00ff') },
    borderWidths: { ring: open('3px') },
    shadows: { glow: open('0 0 0 4px #00ff00') },
  },
  conditions: { focus: ':focus-visible' },
  resources: {
    ring: {
      kind: 'declarations',
      value: {
        outlineStyle: { focus: 'solid' },
        outlineWidth: { focus: token('borderWidths.ring') },
        outlineColor: { focus: token('colors.ring') },
        outlineOffset: { focus: '2px' },
      },
    },
    glow: {
      kind: 'declarations',
      value: { boxShadow: { focus: token('shadows.glow') } },
    },
  },
  propertyDomains: {
    outlineStyle: { values: ['solid', 'auto'] },
    outlineOffset: { values: ['2px'] },
  },
};

const CONTROLS = {
  button: (attributes) => `<button ${attributes}>Save</button>`,
  link: (attributes) => `<a href="#x" ${attributes}>Docs</a>`,
  text: (attributes) => `<input type="text" value="a" ${attributes}>`,
  checkbox: (attributes) => `<input type="checkbox" ${attributes}>`,
  select: (attributes) => `<select ${attributes}><option>One</option></select>`,
};
// A link has no `disabled` attribute: without `href` it leaves the Tab order.
const STATES = {
  normal: () => '',
  disabled: (control) =>
    control === 'link' ? 'aria-disabled="true"' : 'disabled',
  readonly: (control) =>
    control === 'text' ? 'readonly' : 'aria-readonly="true"',
};
const TREATMENTS = ['browser', 'ring', 'shadow', 'removed'];

const CASES = TREATMENTS.flatMap((treatment) =>
  Object.keys(CONTROLS).flatMap((control) =>
    Object.keys(STATES).map((state) => ({ treatment, control, state })),
  ),
);
const focusable = ({ state }) => state !== 'disabled';

function page() {
  const system = compiler.buildDesignSystem(definition);
  const result = compiler.compileStyles({
    registry: system.registry,
    varsByToken: system.varsByToken,
    namespaces: {
      ring: { $use: ref('ring') },
      shadow: { $use: ref('glow') },
    },
  });
  const classes = Object.fromEntries(
    ['ring', 'shadow'].map((name) => [
      name,
      props(
        JSON.parse(
          JSON.stringify(toStyleRef(result.compiled[name], 'ce051-focus')),
        ),
      ).className,
    ]),
  );
  const sheet = compiler.processStylexRules(
    Object.entries(result.injected).map(([key, rule]) => [
      key,
      rule,
      rule.priority,
    ]),
    { useLayers: false },
  );
  const html = CASES.map(({ treatment, control, state }) => {
    const name =
      treatment === 'removed' ? 'removed' : (classes[treatment] ?? '');
    let markup = CONTROLS[control](`${STATES[state](control)} class="${name}"`);
    if (control === 'link' && state === 'disabled') {
      markup = markup.replace('href="#x" ', '');
    }
    return `<span id="before" tabindex="0"></span>${markup}`;
  });
  return [
    '<!doctype html><meta charset="utf-8"><style>',
    system.renderCss(),
    sheet,
    'body{margin:0;background:#fff}#stage{padding:40px;display:flex;gap:80px}',
    '#before{outline:0 none;inline-size:1px}',
    'input[type=text]{padding:10px}',
    '.removed:focus-visible{outline:none;box-shadow:0 0 0 4px #00ff00}',
    '</style><div id="stage"></div><script>',
    `const cases=${JSON.stringify(html)};`,
    'const stage=document.getElementById("stage");let box;',
    'function show(i){document.activeElement?.blur();stage.innerHTML=cases[i];',
    'const el=stage.lastElementChild;const r=el.getBoundingClientRect();',
    'box={x:Math.floor(r.x)-10,y:Math.floor(r.y)-10,width:Math.ceil(r.width)+20,height:Math.ceil(r.height)+20,inner:r};',
    'return {x:box.x,y:box.y,width:box.width,height:box.height};}',
    'async function pixels(data){const img=new Image();img.src="data:image/png;base64,"+data;await img.decode();',
    'const c=document.createElement("canvas");c.width=img.width;c.height=img.height;const g=c.getContext("2d");g.drawImage(img,0,0);return g.getImageData(0,0,c.width,c.height);}',
    'async function read(a,b){const one=await pixels(a),two=await pixels(b);const r=box.inner;const colors={};let painted=0;',
    'for(let y=0;y<one.height;y++)for(let x=0;x<one.width;x++){const px=box.x+x,py=box.y+y;',
    'if(px>=r.left+6&&px<r.right-6&&py>=r.top+6&&py<r.bottom-6)continue;',
    'const i=(y*one.width+x)*4;if([0,1,2].every((n)=>one.data[i+n]===two.data[i+n]))continue;painted++;',
    'const hex="#"+[0,1,2].map((n)=>two.data[i+n].toString(16).padStart(2,"0")).join("");colors[hex]=(colors[hex]??0)+1;}',
    'const el=stage.lastElementChild;const s=getComputedStyle(el);',
    'return {focused:document.activeElement===el,painted,ring:colors["#ff00ff"]??0,glow:colors["#00ff00"]??0,',
    'outline:[s.outlineStyle,s.outlineWidth,s.outlineOffset].join(" "),forced:matchMedia("(forced-colors: active)").matches};}',
    '</script>',
  ].join('');
}

async function measure() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-focus-'));
  try {
    const file = path.join(directory, 'page.html');
    fs.writeFileSync(file, page());
    const spec = path.join(directory, 'spec.json');
    fs.writeFileSync(
      spec,
      JSON.stringify({
        browser: BROWSER,
        page: file,
        cases: CASES.length,
        profile: path.join(directory, 'profile'),
      }),
    );
    const run = spawnSync(
      process.execPath,
      [path.join(__dirname, 'cdp-focus.mjs'), spec],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 240000 },
    );
    if (run.status !== 0) {
      throw new Error(
        `CE-05.1 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${run.stderr || run.error}`,
      );
    }
    return JSON.parse(run.stdout);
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

let readings;
beforeAll(async () => {
  readings = await measure();
  if (process.env.PMS_FOCUS_REPORT) {
    fs.writeFileSync(
      process.env.PMS_FOCUS_REPORT,
      CASES.map((c, i) =>
        [
          c.treatment,
          c.control,
          c.state,
          ...['none', 'active'].map((f) => JSON.stringify(readings[f][i])),
        ].join(' '),
      ).join('\n'),
    );
  }
}, 300000);

const select = (treatment, forced) =>
  CASES.map((c, i) => ({ ...c, ...readings[forced][i] })).filter(
    (c) => c.treatment === treatment,
  );
const name = ({ control, state }) => `${control} ${state}`;

describe.each(['none', 'active'])('forced-colors: %s', (forced) => {
  test('Tab reaches every control that is not disabled', () => {
    for (const treatment of TREATMENTS) {
      const found = select(treatment, forced);
      expect(found).toHaveLength(15);
      expect(found[0].forced).toBe(forced === 'active');
      expect(found.filter((c) => c.focused).map(name)).toEqual(
        found.filter(focusable).map(name),
      );
      // A disabled control is not reached, and nothing is painted on it.
      expect(
        found.filter((c) => !focusable(c) && c.painted > 0).map(name),
      ).toEqual([]);
    }
  });

  test.each(['browser', 'ring', 'shadow'])(
    'the %s treatment paints around every focused control',
    (treatment) => {
      expect(
        select(treatment, forced)
          .filter((c) => c.focused && c.painted === 0)
          .map(name),
      ).toEqual([]);
    },
  );

  test('the system ring is the outline that is painted', () => {
    for (const one of select('ring', forced).filter((c) => c.focused)) {
      expect([name(one), one.outline]).toEqual([name(one), 'solid 3px 2px']);
      // Forced colours repaint it with a system colour.
      expect([name(one), one.ring > 0]).toEqual([name(one), forced === 'none']);
    }
  });
});

test('a shadow is the browser ring plus the shadow, and only the ring in forced colours', () => {
  for (const one of select('shadow', 'none').filter((c) => c.focused)) {
    expect([name(one), one.glow > 0]).toEqual([name(one), true]);
  }
  for (const one of select('shadow', 'active').filter((c) => c.focused)) {
    expect([name(one), one.glow, one.painted > 0]).toEqual([
      name(one),
      0,
      true,
    ]);
  }
});

test('a hand-written `outline: none` with a shadow disappears in forced colours', () => {
  const visible = select('removed', 'none').filter((c) => c.focused);
  const forced = select('removed', 'active').filter((c) => c.focused);
  expect(visible.filter((c) => c.glow === 0).map(name)).toEqual([]);
  expect(forced.filter((c) => c.painted > 0).map(name)).toEqual([]);
});
