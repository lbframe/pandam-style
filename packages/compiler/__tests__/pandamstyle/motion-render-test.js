/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-08.2 (#64): what Chromium computes for the transforms, the animations and
 * the transitions of a definition, beside the same request written as plain
 * CSS; then what an edit leaves, and what each operation of an agent answers.
 *
 * The requests are drawn by a seeded generator and written twice, here: the
 * plain CSS does not come from a table of the compiler. No test waits: an
 * animation is paused and set to a time through the Web Animations API.
 * `PMS_MOTION_CASES` widens the run (60 by default), `PMS_MOTION_SEED` changes
 * it.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  compiler,
  definitionWith,
  emptyMutation,
  openAgentProject,
  request,
  sha256,
} = require('./agent-helpers');
const { evaluateDefinitionText } = require('./pms-helpers');
const { openProject } = require('./session-helpers');
const { version } = require('../../package.json');
const { hasLoaderHooks } = require('../../src/project/candidate/loader-proof');

const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const CASES = Number(process.env.PMS_MOTION_CASES ?? 60);
const open = (value) => ({ value, visibility: 'public' });
const ref = (name) => ['$resource', name];

let seed = Number(process.env.PMS_MOTION_SEED ?? 0x64);
const next = (bound) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 8) % bound;
};
const pick = (list) => list[next(list.length)];

/** Runs the pages in Chromium: one list of read values for each page. */
function run(pages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-motion-'));
  try {
    const job = path.join(dir, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ pages }));
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, job],
      { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(
        `CE-08.2 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(child.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const sheet = (injected, useLayers) =>
  compiler.processStylexRules(
    Object.entries(injected).map(([key, { priority, ...rule }]) => [
      key,
      rule,
      priority,
    ]),
    { useLayers },
  );
const REDUCE = [{ name: 'prefers-reduced-motion', value: 'reduce' }];
const NO_PREFERENCE = [
  { name: 'prefers-reduced-motion', value: 'no-preference' },
];

// ------------------------------------------------------------ the requests ---

const SPACES = { a: '12px', back: '-7px', em: '1.5em' };
const EASES = {
  out: 'cubic-bezier(0, 0, 0.2, 1)',
  jump: 'steps(3, jump-both)',
};
const TIMES = { long: '1s', short: '400ms' };

/** A length of a function: a literal or a token, with its plain text. */
const lengthOf = (literals) => {
  if (next(3) > 0) {
    const text = pick(literals);
    return [text, text];
  }
  const name = pick(Object.keys(SPACES));
  return [token(`spacing.${name}`), SPACES[name]];
};
const ANGLES = ['30deg', '-0.1turn', '1rad', '200deg'];
const FACTORS = [0.5, 1.25, -1, 0, 2];
const PLACES = ['10px', '-25%', '50%', '2em', '0'];
const FUNCTIONS = {
  translate: () => {
    if (next(2) === 0) {
      const [value, css] = lengthOf(PLACES);
      return [value, css];
    }
    const [x, y] = [lengthOf(PLACES), lengthOf(PLACES)];
    return [[x[0], y[0]], `${x[1]}, ${y[1]}`];
  },
  translateX: () => lengthOf(PLACES),
  translateY: () => lengthOf(PLACES),
  translateZ: () => lengthOf(['10px', '-2em']),
  scale: () => {
    const [x, y] = [pick(FACTORS), pick(FACTORS)];
    return next(2) === 0 ? [x, `${x}`] : [[x, y], `${x}, ${y}`];
  },
  scaleX: () => pick(FACTORS.map((n) => [n, `${n}`])),
  scaleY: () => pick(FACTORS.map((n) => [n, `${n}`])),
  scaleZ: () => pick(FACTORS.map((n) => [n, `${n}`])),
  rotate: () => pick(ANGLES.map((n) => [n, n])),
  rotateX: () => pick(ANGLES.map((n) => [n, n])),
  rotateY: () => pick(ANGLES.map((n) => [n, n])),
  rotateZ: () => pick(ANGLES.map((n) => [n, n])),
  skewX: () => pick(['10deg', '-0.05turn'].map((n) => [n, n])),
  skewY: () => pick(['10deg', '-0.05turn'].map((n) => [n, n])),
  perspective: () => lengthOf(['300px', '40em']).map((v) => v),
};
function transformList() {
  const parts = Array.from({ length: 1 + next(4) }, () => {
    const name = pick(Object.keys(FUNCTIONS));
    let [value, css] = FUNCTIONS[name]();
    // A perspective is never negative.
    if (name === 'perspective' && css.startsWith('-'))
      [value, css] = ['300px', '300px'];
    return [{ [name]: value }, `${name}(${css})`];
  });
  return {
    value: parts.map(([value]) => value),
    css: parts.map(([, css]) => css).join(' '),
  };
}

// The finite values that the definition approves: [authoring value, CSS].
const same = (...values) => values.map((value) => [value, String(value)]);
const APPROVED = {
  translate: same('none', '20px', '-50%', '10% -8px', 0),
  rotate: same('none', '20deg', 'x 40deg', 'y 0.1turn'),
  scale: same('none', 0.5, 1.5, '-1 1', '2 0.5'),
  transformOrigin: same('center', 'left top', '10px 80%', '0 0'),
  transformStyle: same('flat', 'preserve-3d'),
  perspective: same('none', '250px'),
  perspectiveOrigin: same('left top', '20% 30px'),
  backfaceVisibility: same('visible', 'hidden'),
  animationDirection: same('normal', 'reverse', 'alternate'),
  animationFillMode: same('none', 'forwards', 'backwards', 'both'),
  animationIterationCount: same(1, 2.5, 'infinite'),
  animationComposition: same('replace', 'add', 'accumulate'),
  animationDelay: same('100ms', '-250ms'),
  transitionProperty: [
    ['all', 'all'],
    ['none', 'none'],
    ['transform', 'transform'],
    ['opacity, translate', 'opacity, translate'],
    ['marginLeft, scale, opacity', 'margin-left, scale, opacity'],
    ['margin, rotate', 'margin, rotate'],
  ],
  transitionDelay: same('100ms', '-100ms'),
  animationTimingFunction: same(
    'linear',
    'ease-in',
    'cubic-bezier(0.4, -0.5, 0.6, 1.5)',
    'steps(4, jump-start)',
  ),
};
const cssName = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const tokenOf = (category, values) => {
  const name = pick(Object.keys(values));
  return [token(`${category}.${name}`), values[name]];
};

/** Styles and plain CSS written side by side, as `[property, value, css]`. */
const resources = {};
const plainFrames = [];
const requests = [];
const listOf = () => {
  const { value, css } = transformList();
  const name = `list${Object.keys(resources).length}`;
  resources[name] = { kind: 'transform', value };
  return [ref(name), css];
};
const SOME = ['translate', 'rotate', 'scale'];
function transformRequest() {
  const entries = [
    ['transform', ...(next(6) === 0 ? ['none', 'none'] : listOf())],
  ];
  for (const key of [
    ...SOME,
    'transformOrigin',
    'transformStyle',
    'perspective',
    'perspectiveOrigin',
    'backfaceVisibility',
  ])
    if (next(2) === 0) entries.push([key, ...pick(APPROVED[key])]);
  return entries;
}
function animationRequest(index) {
  const frame = () => {
    const entries = [
      ['opacity', ...pick(same(0, 0.5, 1))],
      ['transform', ...(next(4) === 0 ? ['none', 'none'] : listOf())],
    ];
    for (const key of SOME)
      if (next(3) === 0) entries.push([key, ...pick(APPROVED[key])]);
    if (next(3) === 0)
      entries.push([
        'animationTimingFunction',
        ...pick(APPROVED.animationTimingFunction),
      ]);
    return entries;
  };
  const steps = [['from', frame()]];
  if (next(2) === 0) steps.push(['30%', frame()]);
  if (next(4) > 0) steps.push(['to', frame()]);
  resources[`move${index}`] = {
    kind: 'keyframes',
    value: Object.fromEntries(
      steps.map(([at, entries]) => [at, styleOf(entries)]),
    ),
  };
  plainFrames.push(
    `@keyframes plain${index}{${steps.map(([at, entries]) => `${at}{${textOf(entries)}}`).join('')}}`,
  );
  const entries = [
    ['animationName', ref(`move${index}`), `plain${index}`],
    ['animationDuration', ...tokenOf('durations', TIMES)],
    ['animationTimingFunction', ...tokenOf('easings', EASES)],
  ];
  for (const key of [
    'animationDirection',
    'animationFillMode',
    'animationIterationCount',
    'animationDelay',
  ])
    if (next(2) === 0) entries.push([key, ...pick(APPROVED[key])]);
  // Half of them in one tuple, which has the same longhands.
  if (next(2) === 0) {
    const composed = next(2) === 0;
    return [
      ['animation', [styleOf(entries)], null, entries],
      ...(composed
        ? [['animationComposition', ...pick(APPROVED.animationComposition)]]
        : []),
      ...(next(2) === 0 ? [['transform', ...listOf()]] : []),
    ];
  }
  return [...entries, ['transform', ...listOf()]];
}
const TURNED = '[data-state="turned"]';
function transitionRequest() {
  const entries = [
    ['transitionProperty', ...pick(APPROVED.transitionProperty)],
    ['transitionDuration', ...tokenOf('durations', TIMES)],
    ['transitionTimingFunction', ...tokenOf('easings', EASES)],
  ];
  if (next(2) === 0)
    entries.push(['transitionDelay', ...pick(APPROVED.transitionDelay)]);
  return next(2) === 0
    ? entries
    : [['transition', [styleOf(entries)], null, entries]];
}
function styleOf(entries) {
  return Object.fromEntries(entries.map(([key, value]) => [key, value]));
}
function textOf(entries) {
  return entries
    .map(([key, , css, parts]) =>
      css === null ? textOf(parts) : `${cssName(key)}:${css}`,
    )
    .join(';');
}

/** What a request declares when the user asks for less motion. */
const lessOf = (entries) =>
  entries.flatMap(([key]) =>
    ['animation', 'transition'].includes(key)
      ? [[key, 'none', 'none']]
      : ['animationName', 'transitionProperty', 'transform', ...SOME].includes(
            key,
          ) && next(4) > 0
        ? [[key, 'none', 'none']]
        : [],
  );
for (let index = 0; index < CASES; index += 1) {
  const kind = ['transform', 'animation', 'transition'][index % 3];
  const base =
    kind === 'transform'
      ? transformRequest()
      : kind === 'animation'
        ? animationRequest(index)
        : transitionRequest();
  const less = lessOf(base);
  // What the attribute changes, for a transition to have a start and an end.
  const turned =
    kind !== 'transition'
      ? []
      : [
          ['opacity', ...pick(same(0, 0.5))],
          ['marginLeft', token('spacing.a'), SPACES.a],
          ['transform', ...listOf()],
          ...SOME.map((key) => [key, ...pick(APPROVED[key])]),
        ];
  requests.push({ kind, base, less, turned, rtl: next(2) === 0 });
}

const system = compiler.buildDesignSystem({
  systemId: 'motion-browser',
  tokens: {
    spacing: Object.fromEntries(
      Object.entries(SPACES).map(([name, value]) => [name, open(value)]),
    ),
    easings: Object.fromEntries(
      Object.entries(EASES).map(([name, value]) => [name, open(value)]),
    ),
    durations: Object.fromEntries(
      Object.entries(TIMES).map(([name, value]) => [name, open(value)]),
    ),
  },
  conditions: {
    turned: TURNED,
    reduced: '@media (prefers-reduced-motion: reduce)',
  },
  resources,
  propertyDomains: Object.fromEntries(
    Object.entries(APPROVED).map(([key, values]) => [
      key,
      {
        values: values.map(([value]) => value),
        ...(key === 'animationTimingFunction' ? { tokens: ['easings'] } : {}),
      },
    ]),
  ),
});
/** One style: each property with its base value and those of its conditions. */
const compiledStyle = ({ base, less, turned }) => {
  const style = {};
  for (const [entries, condition] of [
    [base, 'base'],
    [turned, 'turned'],
    [less, 'reduced'],
  ])
    for (const [key, value] of entries) (style[key] ??= {})[condition] = value;
  return style;
};
// The media query comes last in the order of conditions, over the attribute.
const plainStyle = ({ base, less, turned }, index) =>
  `.p${index}{${textOf(base)}}.p${index}${TURNED}{${textOf(turned)}}` +
  `@media (prefers-reduced-motion: reduce){.p${index},.p${index}${TURNED}{${textOf(less)}}}`;

const TIMELINE = [-50, 0, 120, 333, 700, 1000, 2600];
const FIELDS = [
  'opacity',
  'marginLeft',
  'transform',
  ...SOME,
  'transformOrigin',
  'transformStyle',
  'perspective',
  'perspectiveOrigin',
  'backfaceVisibility',
  'animationDuration',
  'animationDelay',
  'animationDirection',
  'animationFillMode',
  'animationIterationCount',
  'animationComposition',
  'transitionProperty',
  'transitionDuration',
  'transitionDelay',
  'transitionTimingFunction',
];
// Every element at each time of its animations, which it holds paused.
const READ = `(() => {
  const all = [...document.querySelectorAll('[data-read]')];
  const values = (element) => {
    const style = getComputedStyle(element);
    const { x, y, width, height } = element.getBoundingClientRect();
    return [...${JSON.stringify(FIELDS)}.map((name) => style[name]),
      ...[x, y, width, height].map((n) => Math.round(n * 100) / 100)];
  };
  return JSON.stringify(all.map((element) => {
    if (element.dataset.turn != null) {
      getComputedStyle(element).opacity;
      element.dataset.state = 'turned';
    }
    const running = element.getAnimations();
    const names = running.map((a) => a.transitionProperty ?? 'animation').sort();
    const timeline = running.length === 0 ? [0] : ${JSON.stringify(TIMELINE)};
    return [names, timeline.map((time) => {
      for (const animation of running) { animation.pause(); animation.currentTime = time; }
      return values(element);
    })];
  }));
})()`;

test(`${CASES} requests compute the values of the plain CSS, with and without reduced motion`, () => {
  const styles = Object.fromEntries(
    requests.map((request, index) => [`s${index}`, compiledStyle(request)]),
  );
  const { compiled, injected } = system.create(styles);
  const rules = { ...system.injected, ...injected };
  const page = (css, classOf) =>
    '<!doctype html><style>body{margin:0;font-size:10px}' +
    // Held from the start: one that ended before the read would be missing.
    '[data-read]{width:120px;height:50px;animation-play-state:paused!important}' +
    `${css}</style>` +
    requests
      .map(
        ({ rtl, kind }, index) =>
          `<div dir="${rtl ? 'rtl' : 'ltr'}"><div data-read ${kind === 'transition' ? 'data-turn' : ''} class="${classOf(index)}"><i>x</i></div></div>`,
      )
      .join('');
  const own = (index) => system.props(compiled[`s${index}`]).className;
  const html = [
    page(sheet(rules, true), own),
    page(sheet(rules, false), own),
    page(
      plainFrames.join('') + requests.map(plainStyle).join(''),
      (index) => `p${index}`,
    ),
  ];
  const report = run(
    [NO_PREFERENCE, REDUCE].flatMap((media) =>
      html.map((text) => ({
        html: text,
        steps: [{ media }, { run: 'location.hash' }, { read: READ }],
      })),
    ),
  ).map(([text]) => JSON.parse(text));
  const compared = [];
  for (const [media, offset] of [
    ['no preference', 0],
    ['reduce', 3],
  ]) {
    const [layered, lowered, plain] = report.slice(offset, offset + 3);
    expect(plain).toHaveLength(CASES);
    requests.forEach((request, index) => {
      const at = [media, index, textOf(request.base)];
      expect([at, layered[index]]).toEqual([at, plain[index]]);
      expect([at, lowered[index]]).toEqual([at, plain[index]]);
      compared.push(2 * plain[index][1].length * plain[index][1][0].length);
    });
  }
  // The comparison sees motion, and less of it where the user asks for less.
  const moving = (rows) => rows.filter(([names]) => names.length > 0).length;
  const [full, , , less] = report;
  expect(moving(full)).toBeGreaterThan(CASES / 3);
  expect(moving(less)).toBeLessThan(moving(full) / 2);
  expect(new Set(full.map((row) => JSON.stringify(row[1]))).size).toBe(CASES);
  if (process.env.PMS_MOTION_CASES != null)
    process.stdout.write(
      `${compared.reduce((sum, n) => sum + n)} compared values\n`,
    );
}, 90000);

// ------------------------------------------------------ the case of the issue

test('a disabled control does not move under the pointer, and an enabled one does', () => {
  const design = compiler.buildDesignSystem({
    systemId: 'motion-disabled',
    tokens: {
      durations: { quick: open('150ms') },
      transforms: { up: open('translateY(-2px)') },
    },
    conditions: {
      hover: ':hover',
      active: ':active',
      disabled: ':disabled',
      reducedMotion: '@media (prefers-reduced-motion: reduce)',
    },
    resources: {
      turn: { kind: 'transform', value: [{ rotate: '180deg' }] },
      press: { kind: 'transform', value: [{ scale: 0.5 }] },
      pulse: { kind: 'keyframes', value: { to: { opacity: 0.5 } } },
    },
    propertyDomains: {
      translate: { values: ['none', '0 -4px'] },
      scale: { values: ['none', 1.5] },
    },
    recipes: {
      button: {
        base: {
          transform: {
            base: ref('turn'),
            hover: token('transforms.up'),
            active: ref('press'),
            disabled: 'none',
          },
          translate: {
            hover: '0 -4px',
            disabled: 'none',
            reducedMotion: 'none',
          },
          scale: { active: 1.5, disabled: 'none' },
          animationName: { base: ref('pulse'), reducedMotion: 'none' },
          animationDuration: token('durations.quick'),
        },
      },
    },
  });
  const plain = `
    @keyframes own{to{opacity:.5}}
    button{transform:rotate(180deg);animation-name:own;animation-duration:.15s}
    button:hover{transform:translateY(-2px);translate:0 -4px}
    button:active{transform:scale(.5);scale:1.5}
    button:disabled{transform:none;translate:none;scale:none}
    @media (prefers-reduced-motion: reduce){button,button:hover,button:disabled{translate:none;animation-name:none}}`;
  const { className } = design.props(design.recipes.button());
  const page = (css, attribute) => `<!doctype html><style>${css}
    button{padding:20px;margin:60px;border:0;display:block}</style>
    <button id="on" ${attribute}>on</button><button id="off" disabled ${attribute}>off</button>`;
  const read = {
    read: `JSON.stringify(['#on', '#off'].map((id) => {
      const style = getComputedStyle(document.querySelector(id));
      return ['transform', 'translate', 'scale'].map((name) => style[name]).concat(style.animationName === 'none');
    }))`,
  };
  const steps = [NO_PREFERENCE, REDUCE].flatMap((media) => [
    { media },
    read,
    ...['#on', '#off'].flatMap((id) => [
      { hover: id },
      read,
      { press: id },
      read,
      { release: id },
    ]),
    { run: 'document.activeElement.blur()' },
  ]);
  const html = [
    page(sheet(design.injected, true), `class="${className}"`),
    page(sheet(design.injected, false), `class="${className}"`),
    page(plain, ''),
  ];
  const [layered, lowered, own] = run(
    html.map((text) => ({ html: text, steps })),
  ).map((values) => values.map((text) => JSON.parse(text)));
  expect(own).toHaveLength(10);
  expect(layered).toEqual(own);
  expect(lowered).toEqual(own);
  // Nothing moves the disabled button, whatever the pointer does.
  for (const [, off] of own.slice(0, 5))
    expect(off).toEqual(['none', 'none', 'none', false]);
  const [rest, hovered, pressed] = own.map(([on]) => on);
  expect(rest.slice(1)).toEqual(['none', 'none', false]);
  expect(hovered).toEqual([
    'matrix(1, 0, 0, 1, 0, -2)',
    '0px -4px',
    'none',
    false,
  ]);
  expect(pressed[2]).toBe('1.5');
  // Less motion takes away what the definition says, and no more.
  expect(own[6][0]).toEqual([
    'matrix(1, 0, 0, 1, 0, -2)',
    'none',
    'none',
    true,
  ]);
}, 90000);

// -------------------------------------------------------------- the edits ---

const page = 'src/moving.js';
const pageOf = (style) =>
  `import { create, token } from '../generated/design.pandamstyle';\nexport const s = create({ root: { ${style} } });\n`;
const MOVING = `
  animation: { base: ['$resource', 'enter'], reducedMotion: 'none' },
  transform: { base: ['$resource', 'turn'], hover: 'none' },
  transitionProperty: 'opacity, transform',
  transitionDuration: token('durations.glide'),
  translate: { base: '1px 2px', reducedMotion: 'none' }`;
const motionInput = (base, change = () => {}) => {
  base.tokens.durations = { ...base.tokens.durations, glide: open('150ms') };
  base.tokens.spacing = { ...base.tokens.spacing, shift: open('6px') };
  base.conditions = {
    ...base.conditions,
    reducedMotion: '@media (prefers-reduced-motion: reduce)',
  };
  base.resources = {
    ...base.resources,
    own: { kind: 'keyframes', value: { from: { transform: ref('turn') } } },
    enter: {
      kind: 'animation',
      value: [
        {
          animationName: ref('own'),
          animationDuration: token('durations.glide'),
          animationFillMode: 'both',
        },
      ],
    },
    turn: {
      kind: 'transform',
      value: [{ translateX: token('spacing.shift') }, { rotate: '9deg' }],
    },
  };
  base.propertyDomains = {
    ...base.propertyDomains,
    animationFillMode: { values: ['both', 'forwards'] },
    transitionProperty: { values: ['all', 'none', 'opacity, transform'] },
    translate: { values: ['none', '1px 2px'] },
  };
  change(base);
  return base;
};
const frameNames = (css) =>
  [...css.matchAll(/@keyframes ([\w-]+)/g)].map(([, name]) => name).sort();
const usedNames = (css) =>
  [
    ...new Set(
      [...css.matchAll(/animation-name:(pms-kf-\w+)/g)].map(([, name]) => name),
    ),
  ].sort();

test('an edit of a token, a bundle, a frame or a transform is a fresh build, and a refused one changes nothing', async () => {
  const project = await openAgentProject('valid', {
    definition: definitionWith(openProject('valid'), motionInput),
  });
  const css = () =>
    fs.readFileSync(path.join(project.fixture.outDir, 'styles.css'), 'utf8');
  const publish = async (change, style) => {
    if (style != null)
      fs.writeFileSync(project.fixture.src(page), pageOf(style));
    await project.session.applyChanges({
      ...emptyMutation(await project.revision()),
      definition: motionInput(project.definition(), change),
    });
    const revision = await project.revision();
    const verdict = await project.session.validate(revision);
    if (verdict.ok) await project.session.compile(revision);
    return verdict;
  };
  /** Every generated file but those that name a revision. */
  const filesOf = (dir) =>
    fs
      .readdirSync(dir, { recursive: true })
      .filter((name) => /\.(?:css|js|ts)$|^manifest\.json$/.test(name))
      .sort()
      .map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]);
  const expectFresh = async (change) => {
    const clean = openProject('valid');
    fs.copyFileSync(project.fixture.src(page), clean.src(page));
    const session = clean.openPublicSession({
      definition: definitionWith(clean, (base) => motionInput(base, change)),
    });
    try {
      const { revision } = await session.initialize();
      expect((await session.validate(revision)).ok).toBe(true);
      await session.compile(revision);
      const files = filesOf(clean.outDir);
      expect(files.length).toBeGreaterThan(3);
      expect(filesOf(project.fixture.outDir)).toEqual(files);
    } finally {
      await session.close();
    }
  };
  const accept = async (change, style) => {
    expect((await publish(change, style)).diagnostics).toEqual([]);
    await expectFresh(change);
    expect(frameNames(css())).toEqual(usedNames(css()));
    return css();
  };
  const refuse = async (change, expected, style) => {
    const kept = filesOf(project.fixture.outDir);
    const { ok, diagnostics } = await publish(change, style);
    expect(ok).toBe(false);
    expect(diagnostics.map(({ code }) => code)).toEqual(
      diagnostics.map(() => expected),
    );
    expect(filesOf(project.fixture.outDir)).toEqual(kept);
  };
  try {
    const first = await accept(() => {}, MOVING);
    expect(first).toContain('150ms');
    const [name] = frameNames(first);

    // A token is a variable: no rule changes with its value.
    const slower = await accept((base) => {
      base.tokens.durations.glide = open('900ms');
      base.tokens.spacing.shift = open('-6px');
    });
    expect(slower).not.toContain('150ms');
    expect(frameNames(slower)).toEqual([name]);

    const bundle = await accept((base) => {
      base.resources.enter.value[0].animationFillMode = 'forwards';
    });
    expect(bundle).toContain('animation-fill-mode:forwards');
    expect(bundle).not.toContain('animation-fill-mode:both');

    // A transform that a frame uses is a part of its rule and of its name.
    const turned = await accept((base) => {
      base.resources.turn.value[1].rotate = '8deg';
    });
    expect(turned).not.toContain('9deg');
    expect(frameNames(turned)).not.toContain(name);

    const framed = await accept((base) => {
      base.resources.own.value.from.opacity = 0.5;
    });
    expect(frameNames(framed)).not.toContain(name);

    // The refused edits: an ignored property, a name, an approval taken away,
    // a token taken away.
    await refuse((base) => {
      base.resources.own.value.from.transitionProperty = 'all';
    }, 'PMS_INVALID_RESOURCE');
    await refuse((base) => {
      base.resources.turn.value.push({ spin: '1deg' });
    }, 'PMS_INVALID_RESOURCE');
    await refuse((base) => {
      delete base.propertyDomains.translate;
    }, 'PMS_UNSUPPORTED_PROPERTY');
    await refuse((base) => {
      delete base.tokens.spacing.shift;
    }, 'PMS_MISSING_RESOURCE');
    await accept(() => {});

    // Without the last animation, `none` has nothing to undo.
    const still = (base) => {
      delete base.resources.own;
      delete base.resources.enter;
    };
    const none = "animationName: 'none'";
    expect(frameNames(await accept(() => {}, none))).toEqual([]);
    await refuse(still, 'PMS_UNSUPPORTED_PROPERTY');
    const removed = await accept(still, "translate: 'none'");
    expect(removed).not.toContain('animation');
    await refuse(still, 'PMS_UNSUPPORTED_PROPERTY', none);
    expect(await accept(() => {}, none)).toContain('animation-name:none');
  } finally {
    await project.close();
  }
}, 90000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;
const HIDDEN = 'hiddenMotionSentinel';
const HINT =
  'animationName takes a resource of the kind \\"keyframes\\": declare it';

// [style, code, what the message says, a value that is accepted instead]
const WRONG = [
  [
    "animation: [{ animationName: 'spin' }]",
    'PMS_UNSUPPORTED_PROPERTY',
    HINT,
    "animation: [{ animationName: 'none' }]",
  ],
  [
    "transform: 'rotate(9deg)'",
    'PMS_FORBIDDEN_VALUE',
    'is not allowed for transform',
    "transform: ['$resource', 'turn']",
  ],
  [
    "translate: '1px 2px;color:red'",
    'PMS_FORBIDDEN_VALUE',
    'unsafe-text',
    "translate: '1px 2px'",
  ],
  [
    "transitionProperty: 'opacity'",
    'PMS_FORBIDDEN_VALUE',
    'transitionProperty',
    "transitionProperty: 'opacity, transform'",
  ],
  [
    "scale: 'none'",
    'PMS_UNSUPPORTED_PROPERTY',
    'Property not covered by the profile: scale.',
    "translate: 'none'",
  ],
];

qualifiedTest(
  'each operation refuses the same values for the same reason, and offers what is approved',
  async () => {
    const legacy = 'src/legacy.js';
    const project = await openAgentProject('valid', {
      definition: definitionWith(openProject('valid'), (base) =>
        motionInput(base, () => {
          base.resources[HIDDEN] = {
            kind: 'transform',
            visibility: 'private',
            value: [{ rotate: '77deg' }],
          };
        }),
      ),
      prepare: (fixture) =>
        fs.writeFileSync(fixture.src(legacy), 'export const old = 1;\n'),
    });
    try {
      const capability = project.binding.mintCapability({
        grants: ['consult', 'simulate', 'mutate-sources', 'run-checks'],
      });
      const call = (operation, input) =>
        project.dispatch(operation, input, {}, { capability });
      const rev = await project.revision();
      expect((await project.session.validate(rev)).ok).toBe(true);

      for (const response of [
        await call('context', {
          rev,
          task: { objective: { text: 'translate and turn an element' } },
          budget: { bytes: 100000 },
        }),
        await call('query', { rev, text: 'turn' }),
        await call('query', { rev, text: 'translate' }),
      ]) {
        expect(response.outcome).toBe('success');
        expect(JSON.stringify(response)).not.toContain(HIDDEN);
        expect(JSON.stringify(response)).not.toContain('77deg');
      }

      const before = fs.readFileSync(project.fixture.src(legacy), 'utf8');
      const change = (text) => ({
        path: legacy,
        expectedSha256: sha256(before),
        edits: [{ start: 0, end: before.length, text }],
      });
      const candidate = async (text) => {
        const { result } = await call('candidate.create', {
          rev,
          changes: [{ kind: 'edit', ...change(text) }],
        });
        const { candidateId, changeHash } = result.receipt;
        const checked = await call('candidate.check', {
          candidateId,
          changeHash,
        });
        const read = await call('candidate.read', {
          candidateId,
          part: 'diagnostics',
        });
        await call('candidate.discard', { candidateId });
        return [checked, JSON.stringify(read)];
      };
      const migration = (text) =>
        call('migration.plan', {
          rev,
          fromVersion: 'none',
          toVersion: version,
          scope: [legacy],
          changes: [change(text)],
          gaps: [],
        });
      for (const [wrong, code, message] of WRONG) {
        const [checked, read] = await candidate(pageOf(wrong));
        expect([wrong, checked.result?.verdict?.ok ?? false]).toEqual([
          wrong,
          false,
        ]);
        expect(read).toContain(code);
        expect(read).toContain(message);
        const plan = await migration(pageOf(wrong));
        expect(plan.outcome).not.toBe('success');
        expect(JSON.stringify(plan)).toContain(code);
      }
      const right = pageOf(
        [...new Set(WRONG.slice(0, 4).map(([, , , style]) => style))].join(
          ', ',
        ),
      );
      const [, accepted] = await candidate(right);
      expect(accepted).not.toContain('PMS_');
      expect((await migration(right)).result).toMatchObject({
        verdict: { ok: true, complete: true },
        diagnostics: { total: 0 },
      });

      // The page itself, and what a repair proposes for it.
      for (const [wrong, code, message] of WRONG) {
        fs.writeFileSync(project.fixture.src(legacy), pageOf(wrong));
        await project.session.applyChanges({
          ...emptyMutation(await project.revision()),
          changed: [legacy],
        });
        const revision = await project.revision();
        const { diagnostics } = await project.session.validate(revision);
        expect(diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
          code,
        ]);
        expect(JSON.stringify(diagnostics)).toContain(message);
        const repair = JSON.stringify(
          await call('repair.propose', { rev: revision, diagnostics: [0] }),
        );
        expect(repair).toContain(code);
        expect(repair).not.toContain(HIDDEN);
      }
    } finally {
      await project.close();
    }
  },
  90000,
);

qualifiedTest(
  'an extension of the definition is refused as the definition is',
  async () => {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'pms-motion-extend-')),
    );
    const name = 'design.config.mjs';
    const file = path.join(root, name);
    const text = `import { token } from '@pandamstyle/compiler/config';
export default {
  systemId: 'motion-extension',
  tokens: { durations: { quick: { value: '150ms', visibility: 'public' } } },
  resources: {
    pulse: { kind: 'keyframes', value: { to: { opacity: 0.5 } } },
  },
};
`;
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
    fs.writeFileSync(file, text);
    fs.writeFileSync(path.join(root, 'src/page.js'), 'export const a = 1;\n');
    const session = compiler.createPublicProjectSession({
      projectId: 'motion-extension',
      rootDir: root,
      definition: evaluateDefinitionText(file),
      roots: ['src'],
      outDir: '.pandamstyle',
      designSystemFile: 'design.pandamstyle.js',
    });
    try {
      const { revision: rev } = await session.initialize();
      expect((await session.validate(rev)).ok).toBe(true);
      await session.compile(rev);
      const binding = await compiler.createAgentBinding({
        session,
        definitionFile: file,
        applySources: async () => {
          throw new Error('This test applies nothing.');
        },
      });
      const capability = binding.mintCapability({
        grants: [
          'consult',
          'extend-design-system',
          'simulate',
          'mutate-sources',
        ],
      });
      const call = (operation, input) =>
        binding.dispatch(request(operation, input), { capability });
      const body = {
        intent: 'Give the design system its motion.',
        missingConcept: 'A motion resource.',
        affectedUsages: ['src/page.js'],
        alternatives: ['Nothing moves today.'],
        gapType: 'missing-vocabulary',
        proposal: {
          target: { token: 'durations.slow' },
          summary: 'Add a slow duration.',
        },
        expectedVerification: ['Compile the definition.'],
      };
      const check = async (after) => {
        const { requestDigest } = (
          await call('extend.request', { rev, request: body })
        ).result;
        await call('extend.propose', {
          rev,
          request: body,
          requestDigest,
          unresolvedReason: null,
        });
        const { sha256: proposalDigest } = compiler.recordInfo([
          'pandamstyle-extension-proposal-v1',
          requestDigest,
        ]);
        return call('extend.check', {
          rev,
          request: body,
          requestDigest,
          proposalDigest,
          edit: {
            path: name,
            expectedSha256: sha256(text),
            edits: [{ start: 0, end: text.length, text: after }],
          },
        });
      };
      const added = (entry) =>
        text
          .replace('resources: {', `resources: {\n    ${entry}`)
          .replace(
            'durations: {',
            "durations: { slow: { value: '1s', visibility: 'public' },",
          );
      const right = await check(
        added("turn: { kind: 'transform', value: [{ rotate: '9deg' }] },"),
      );
      expect(right.outcome).toBe('success');
      // The answer gives the code and the rule of the definition.
      for (const entry of [
        "own: { kind: 'keyframes', value: { to: { transitionDuration: token('durations.quick') } } },",
        "turn: { kind: 'transform', value: [{ rotate: '9deg) scale(9' }] },",
        "still: { kind: 'animation', value: [{ animationName: 'spin' }] },",
      ]) {
        const wrong = await check(added(entry));
        expect(wrong.outcome).toBe('constraint-violation');
        expect(wrong.result.diagnostics).toMatchObject({
          total: 1,
          entries: [
            { code: 'PMS_INVALID_RESOURCE', rule: 'definition.resources' },
          ],
        });
      }
      expect(fs.readFileSync(file, 'utf8')).toBe(text);
    } finally {
      await session.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
  90000,
);
