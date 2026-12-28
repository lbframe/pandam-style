/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-06.1 (#57): a value of a bundle row undoes what another value of the row
 * sets, under a condition as much as through `props`.
 *
 * `textOverflow` goes from `ellipsis` to `clip` and back under a media query,
 * the pointer and a container query, written as a value map and as a nested
 * block, on pages and in recipe variants. In every state the layout equals
 * plain CSS where the state without ellipsis declares nothing but
 * `text-overflow: clip`. A theme is absent: it overrides token values, and
 * `textOverflow` takes no token.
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
const DRIVER = path.join(__dirname, 'cdp-states.mjs');

// Each condition, the plain CSS that wraps a rule where it holds and where it
// does not, and whether it holds in a state.
const CONDITIONS = {
  wide: {
    css: '@media (min-width: 700px)',
    on: (s, d) => `@media (min-width: 700px){${s}{${d}}}`,
    off: (s, d) => `@media not all and (min-width: 700px){${s}{${d}}}`,
    holds: (state) => state.viewport[0] >= 700,
  },
  hover: {
    css: ':hover',
    on: (s, d) => `${s}:hover{${d}}`,
    off: (s, d) => `${s}:not(:hover){${d}}`,
    holds: (state) => state.hover,
  },
  boxed: {
    css: '@container (min-width: 150px)',
    on: (s, d) => `@container (min-width: 150px){${s}{${d}}}`,
    off: (s, d) => `@container not (min-width: 150px){${s}{${d}}}`,
    holds: (state) => parseInt(state.wrapper, 10) >= 150,
  },
};
const STATES = [
  [360, 640],
  [1280, 800],
].flatMap((viewport) =>
  ['100px', '300px'].flatMap((wrapper) =>
    [false, true].map((hover) => ({ viewport, wrapper, hover })),
  ),
);

const ELLIPSIS = 'overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
const CLIP = 'text-overflow:clip';
const DIRECTIONS = {
  // [the value without a condition, the value under it]
  drop: ['ellipsis', 'clip'],
  add: ['clip', 'ellipsis'],
};
const PLAIN = { ellipsis: ELLIPSIS, clip: CLIP };
// The declarations of the page itself, always or under the condition only.
const OWN = [
  { own: { overflow: 'visible' } },
  { own: { overflow: 'hidden' } },
  { own: { whiteSpace: 'pre-wrap' } },
  { own: { whiteSpace: 'nowrap' } },
  { ownWhen: { overflow: 'hidden' } },
  { ownWhen: { whiteSpace: 'pre' } },
];
// Where the box is: in normal text, in preserved text, or preformatted itself,
// where `white-space: normal` would differ from declaring nothing.
const CONTEXTS = {
  div: (cls, text) => `<div class="box ${cls}">${text}</div>`,
  prewrap: (cls, text) =>
    `<div class="keep"><div class="box ${cls}">${text}</div></div>`,
  pre: (cls, text) => `<pre class="box ${cls}">${text}</pre>`,
};
const TEXT =
  'the quick  brown fox\njumps over the lazy dog and keeps   running\nuntil the evening';

const kebab = (key) => key.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`);
const declarations = (style) =>
  Object.entries(style ?? {})
    .map(([key, value]) => `${kebab(key)}:${value}`)
    .join(';');

/** `value` under `condition`, as a value map or as a nested block. */
function written(writing, condition, base, value) {
  if (writing === 'block') {
    return {
      ...(base === undefined ? {} : { textOverflow: base }),
      [`_${condition}`]: { textOverflow: value },
    };
  }
  return {
    textOverflow:
      base === undefined
        ? { [condition]: value }
        : { default: base, [condition]: value },
  };
}

function scenes() {
  const out = [];
  for (const condition of Object.keys(CONDITIONS)) {
    for (const direction of Object.keys(DIRECTIONS)) {
      const [base, value] = DIRECTIONS[direction];
      for (const writing of ['map', 'block']) {
        for (const context of Object.keys(CONTEXTS)) {
          const style = written(writing, condition, base, value);
          out.push({ condition, direction, writing, context, style });
        }
        out.push({
          condition,
          direction,
          writing,
          context: 'div',
          recipe: `r_${condition}_${direction}_${writing}`,
        });
      }
      for (const { own, ownWhen } of OWN) {
        const style = written('map', condition, base, value);
        for (const [key, given] of Object.entries(own ?? {})) {
          style[key] = given;
        }
        for (const [key, given] of Object.entries(ownWhen ?? {})) {
          style[key] = { [condition]: given };
        }
        out.push({
          condition,
          direction,
          writing: 'map',
          context: 'div',
          own,
          ownWhen,
          style,
        });
      }
    }
  }
  return out;
}

/** The plain rules of a scene, written from the request. */
function plainCss({ condition, direction, own, ownWhen }) {
  const { on, off } = CONDITIONS[condition];
  const [base, value] = DIRECTIONS[direction];
  const bundle = '.plain.plain.plain';
  // Over the rules above, `:not(:hover)` included.
  const page = '.plain.plain.plain.plain.plain';
  return [
    off(bundle, PLAIN[base]),
    on(bundle, PLAIN[value]),
    own == null ? '' : `${page}{${declarations(own)}}`,
    ownWhen == null ? '' : on(page, declarations(ownWhen)),
  ].join('');
}

function render(list) {
  const recipes = Object.fromEntries(
    list
      .filter((scene) => scene.recipe != null)
      .map(({ recipe, condition, direction, writing }) => {
        const [base, value] = DIRECTIONS[direction];
        return [
          recipe,
          {
            base: { textOverflow: base },
            variants: {
              flip: {
                yes: written(writing, condition, undefined, value),
              },
            },
          },
        ];
      }),
  );
  const ds = compiler.buildDesignSystem({
    systemId: 'ce061-reset',
    tokens: {},
    conditions: Object.fromEntries(
      Object.entries(CONDITIONS).map(([name, { css }]) => [name, css]),
    ),
    propertyDomains: {
      textOverflow: { values: ['ellipsis', 'clip'] },
      overflow: { values: ['hidden', 'visible'] },
      whiteSpace: { values: ['nowrap', 'pre', 'pre-wrap'] },
    },
    recipes,
  });
  const result = compiler.compileStyles({
    registry: ds.registry,
    varsByToken: ds.varsByToken,
    namespaces: Object.fromEntries(
      list.flatMap((scene, i) =>
        scene.recipe == null ? [[`n${i}`, scene.style]] : [],
      ),
    ),
  });
  const sheet = compiler.processStylexRules(
    Object.entries({ ...ds.injected, ...result.injected }).map(
      ([key, rule]) => [key, rule, rule.priority],
    ),
    { useLayers: false },
  );
  return {
    sheet,
    scenes: list.map((scene, i) => {
      const style =
        scene.recipe == null
          ? JSON.parse(
              JSON.stringify(
                toStyleRef(result.compiled[`n${i}`], 'ce061-reset'),
              ),
            )
          : ds.recipes[scene.recipe]({ flip: 'yes' });
      const markup = CONTEXTS[scene.context];
      return {
        ours: [markup(props(style).className, TEXT), sheet],
        plain: [markup('plain', TEXT), plainCss(scene)],
      };
    }),
  };
}

function measure({ scenes: rendered }) {
  const sheet = rendered[0].ours[1];
  const html = `<!doctype html><meta charset="utf-8"><style>
    ${BLOCK_FONT_FACE}
    body{margin:0;font:20px/20px PmsBlock}
    </style><style>@layer fixture {
    .wrap{container-type:inline-size;padding:10px}.box{inline-size:200px;outline:1px solid}
    .keep{white-space:pre-wrap}pre{font:inherit;margin:0}
    }</style><style id="case"></style><div id="host"></div><script>
    const scenes = ${JSON.stringify(
      rendered.map(({ ours, plain }) => ({ ours: ours[0], plain })),
    )};
    const sheet = ${JSON.stringify(sheet)};
    const host = document.getElementById('host');
    const round = (v) => Math.round(v * 100) / 100;
    const rect = (r) => [r.x, r.y, r.width, r.height].map(round).join(',');
    window.show = (i, side, wrapper) => {
      const [markup, css] = side === 'ours' ? [scenes[i].ours, sheet] : scenes[i].plain;
      document.getElementById('case').textContent = css;
      host.innerHTML = '<div class="wrap" style="width:' + wrapper + '">' + markup + '</div>';
      const box = host.querySelector('.box').getBoundingClientRect();
      return { x: box.x + 5, y: box.y + 5 };
    };
    window.read = () => {
      const box = host.querySelector('.box');
      const range = document.createRange();
      range.selectNodeContents(box);
      const lines = [...range.getClientRects()];
      const style = getComputedStyle(box);
      return {
        lines: new Set(lines.map((r) => Math.round(r.y / 20))).size,
        boxes: [box, ...box.parentElement.children].map((el) =>
          [rect(el.getBoundingClientRect()), el.scrollWidth, el.scrollHeight, el.clientWidth, el.clientHeight].join(' ')),
        text: lines.map(rect).join(' '),
        style: [style.overflowX, style.overflowY, style.whiteSpace, style.textOverflow].join(' '),
        hovered: box.matches(':hover'),
      };
    };
    window.ready = document.fonts.load('20px PmsBlock');
  </script>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-text-reset-'));
  try {
    const page = path.join(dir, 'page.html');
    const spec = path.join(dir, 'spec.json');
    fs.writeFileSync(page, html);
    fs.writeFileSync(
      spec,
      JSON.stringify({ page, scenes: rendered.length, states: STATES }),
    );
    const child = spawnSync(process.execPath, [DRIVER, BROWSER, spec], {
      encoding: 'utf8',
      timeout: 600000,
      maxBuffer: 1 << 28,
    });
    if (child.status !== 0) {
      throw new Error(child.stderr || String(child.error));
    }
    return JSON.parse(child.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

jest.setTimeout(900000);

const LIST = scenes();
let results;
beforeAll(() => {
  const readings = measure(render(LIST));
  let next = 0;
  results = STATES.flatMap((state) =>
    LIST.map((scene) => ({
      scene,
      state,
      ours: readings[next++],
      plain: readings[next++],
    })),
  );
  // Counts of the run, for the record.
  process.stdout.write(
    `text reset: ${LIST.length} scenes, ${STATES.length} states, ` +
      `${results.length} comparisons, ` +
      `${results.filter((r) => JSON.stringify(r.ours) !== JSON.stringify(r.plain)).length} differences\n`,
  );
});

const label = ({ scene, state }) =>
  [
    scene.condition,
    scene.direction,
    scene.writing,
    scene.context,
    scene.recipe == null ? 'page' : 'recipe',
    declarations(scene.own),
    declarations(scene.ownWhen),
    `${state.viewport[0]}/${state.wrapper}${state.hover ? '/hover' : ''}`,
  ].join(' ');

describe.each(Object.keys(CONDITIONS))('under `%s`', (condition) => {
  describe.each(Object.keys(DIRECTIONS))('%s', (direction) => {
    const mine = () =>
      results.filter(
        ({ scene }) =>
          scene.condition === condition && scene.direction === direction,
      );

    test('every state lays out as plain CSS', () => {
      const different = mine().filter(
        (r) => JSON.stringify(r.ours) !== JSON.stringify(r.plain),
      );
      expect(different.map(label)).toEqual([]);
    });

    test('one cut line with the ellipsis, the whole text without', () => {
      const bare = mine().filter(
        ({ scene }) => scene.own == null && scene.ownWhen == null,
      );
      const wrong = bare.filter(({ scene, state, ours }) => {
        const holds = CONDITIONS[scene.condition].holds(state);
        const [base, value] = DIRECTIONS[scene.direction];
        const ellipsis = (holds ? value : base) === 'ellipsis';
        return ellipsis ? ours.lines !== 1 : ours.lines < 3;
      });
      expect(wrong.map(label)).toEqual([]);
      // Both states of the condition were reached.
      expect(
        new Set(bare.map(({ state }) => CONDITIONS[condition].holds(state)))
          .size,
      ).toBe(2);
    });
  });
});

test('the pointer hovers where a state says so', () => {
  expect(
    results
      .filter(({ state, ours }) => ours.hovered !== state.hover)
      .map(label),
  ).toEqual([]);
});
