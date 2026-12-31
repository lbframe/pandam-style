/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-08.1 (#63): an animation name is the name of an emitted `@keyframes` rule.
 * What gives a name, what refuses one, which rules are emitted, how they are
 * named, what a frame refuses, and what an edit leaves. The browser reads a
 * paused animation at a fixed time beside the same animation as plain CSS.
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
  sha256,
} = require('./agent-helpers');
const { openProject } = require('./session-helpers');
const { version } = require('../../package.json');
const { hasLoaderHooks } = require('../../src/project/candidate/loader-proof');

const { token } = compiler;
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const ref = (name) => ['$resource', name];
const open = (value) => ({ value, visibility: 'public' });
const HIDDEN = 'hiddenKeyframesSentinel';
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];
const FADE = { from: { opacity: 0 }, to: { opacity: 1 } };
const HINT =
  'animationName takes a resource of the kind "keyframes": declare it in `resources` and select it with ["$resource", "<name>"].';

const definitionOf = (extra = {}) => ({
  systemId: 'keyframes',
  tokens: {
    colors: { ink: open('#123456'), paper: open('#fedcba') },
    spacing: { sm: open('4px'), md: open('8px') },
    durations: { slow: open('1s') },
  },
  themes: { dark: { tokens: { colors: { ink: { value: '#abcdef' } } } } },
  conditions: { hover: ':hover' },
  ...extra,
  resources: { fade: { kind: 'keyframes', value: FADE }, ...extra.resources },
});
const build = (extra, options) =>
  compiler.buildDesignSystem(definitionOf(extra), options);

const emittedNames = (css) =>
  [...css.matchAll(/@keyframes ([\w-]+)/g)].map(([, name]) => name).sort();
const usedNames = (css) => [
  ...new Set(
    [...css.matchAll(/animation-name:([^;}]+)/g)]
      .map(([, name]) => name)
      .filter((name) => name !== 'initial' && name !== 'none'),
  ),
];
/** The names of a stylesheet, each of which has one rule, and no other rule. */
function resolvedNames(css) {
  const emitted = emittedNames(css);
  expect(usedNames(css).sort()).toEqual(emitted);
  expect(new Set(emitted).size).toBe(emitted.length);
  return emitted;
}

function refusalOf(run) {
  try {
    run();
  } catch (error) {
    if (error.diagnostics == null) throw error;
    expect(error.diagnostics).toHaveLength(1);
    return error.diagnostics[0];
  }
  throw new Error('Expected a refusal.');
}

// -------------------------------------------------------------- the names ---

const TUPLE = [
  { animationName: ref('fade'), animationDuration: token('durations.slow') },
];
const BUNDLES = {
  attention: { kind: 'animation', value: TUPLE },
  alias: { kind: 'keyframes', value: ref('fade') },
  panel: { kind: 'declarations', value: { animationName: ref('fade') } },
  nested: { kind: 'declarations', value: { $use: ref('panel') } },
};
const recipes = (css) => ({
  resources: BUNDLES,
  recipes: { box: css },
});

test.each([
  ['a style', { animationName: ref('fade') }],
  ['a condition', { animationName: { hover: ref('fade') } }],
  ['a block', { _hover: { animationName: ref('fade') } }],
  ['a tuple', { animation: TUPLE }],
  ['an animation resource', { animation: ref('attention') }],
  ['an alias', { animationName: ref('alias') }],
  ['a declaration set', { $use: ref('panel') }],
  ['a set in a set', { $use: ref('nested') }],
])('%s brings the rule of its name', (_name, style) => {
  const [name] = resolvedNames(build({ resources: BUNDLES }).renderCss() || '');
  expect(name).toBeUndefined();
  const page = build({ resources: BUNDLES });
  const { injected } = page.create({ box: style });
  expect(resolvedNames(page.renderCss())).toHaveLength(1);
  // The rule is a part of what the file contributes, not of the system.
  expect(Object.values(injected).map(({ ltr }) => ltr)).toContain(
    page.injected[emittedNames(page.renderCss())[0]].ltr,
  );
  for (const css of [
    { base: style },
    { variants: { on: { yes: style } } },
    {
      variants: { on: { yes: {} } },
      compoundVariants: [{ on: 'yes', css: style }],
    },
    { slots: ['root', 'label'], base: { label: style } },
  ])
    expect(resolvedNames(build(recipes(css)).renderCss())).toEqual(
      emittedNames(page.renderCss()),
    );
});

test.each(MODES)('%s gives a name its rule', (styleResolution) => {
  const system = build({}, { styleResolution });
  system.create({ box: { animationName: ref('fade') } });
  expect(resolvedNames(system.renderCss())).toHaveLength(1);
});

test('a resource that no declaration uses adds nothing to the stylesheet', () => {
  const extra = {
    resources: {
      ...BUNDLES,
      slide: { kind: 'keyframes', value: { to: { opacity: 0.5 } } },
    },
  };
  const { resources: _resources, ...without } = definitionOf(extra);
  expect(build(extra).renderCss()).toBe(
    compiler.buildDesignSystem(without).renderCss(),
  );
  // A name that a later declaration of the same style replaces is not used.
  const system = build(extra);
  system.create({ box: { $use: ref('panel'), animationName: ref('slide') } });
  expect(system.renderCss()).toMatch(/@keyframes [\w-]+\{100%\{opacity:0?\.5/);
  expect(resolvedNames(system.renderCss())).toHaveLength(1);
});

const nameOf = (value, change = (extra) => extra) => {
  const system = build(
    change({ resources: { own: { kind: 'keyframes', value } } }),
  );
  system.create({ box: { animationName: ref('own') } });
  return resolvedNames(system.renderCss())[0];
};
const STEPS = {
  from: { opacity: 0, color: token('colors.ink') },
  '50%': { opacity: 0.5 },
  to: { opacity: 1 },
};

test('a name depends on the emitted frames only', () => {
  const name = nameOf(STEPS);
  expect(name).toMatch(/^pms-kf-[0-9a-f]{20}$/);
  // The same frames in another order, with the other offsets and spellings.
  expect(
    nameOf({
      '100%': { opacity: 1 },
      '50.0%': { opacity: 0.5 },
      '0%': { color: token('colors.ink'), opacity: 0 },
    }),
  ).toBe(name);
  // Other resources, their order and a private name change nothing.
  expect(
    nameOf(STEPS, ({ resources }) => ({
      resources: {
        [HIDDEN]: { kind: 'keyframes', visibility: 'private', value: STEPS },
        first: { kind: 'keyframes', value: { to: { opacity: 0 } } },
        ...resources,
      },
    })),
  ).toBe(name);
  expect(nameOf({ ...STEPS, to: { opacity: 0.95 } })).not.toBe(name);
  expect(nameOf({ ...STEPS, '50%': { opacity: 0.55 } })).not.toBe(name);
});

test('equal animations of a page and of recipes are one rule', () => {
  const system = build({
    resources: {
      twin: { kind: 'keyframes', value: { '100%': FADE.to, '0%': FADE.from } },
      [HIDDEN]: { kind: 'keyframes', visibility: 'private', value: FADE },
    },
    recipes: {
      a: { base: { animationName: ref(HIDDEN) } },
      b: { base: { animationName: ref('twin') } },
    },
  });
  system.create({ box: { animationName: ref('fade') } });
  expect(resolvedNames(system.renderCss())).toHaveLength(1);
});

// ----------------------------------------------------------- the refusals ---

// CE-08.2 lets a style write `none` beside a resource: motion-domains-test.js.
test.each(['spin', 'pulse', 'pms-kf-0', 'spin, pulse'])(
  'the literal %s is refused in every place, with the way to declare it',
  (literal) => {
    const style = { animationName: literal };
    for (const styleResolution of MODES)
      expect(
        refusalOf(() => build({}, { styleResolution }).create({ box: style })),
      ).toMatchObject({
        code: 'PMS_UNSUPPORTED_PROPERTY',
        rule: 'supported-properties.not-admitted',
        message: `"${literal}" is not a value that animationName takes. ${HINT}`,
        context: { property: 'animationName', disposition: 'system-resource' },
      });
    expect(
      refusalOf(() =>
        build().create({ box: { animation: [{ animationName: literal }] } }),
      ),
    ).toMatchObject({
      code: 'PMS_UNSUPPORTED_PROPERTY',
      rule: 'supported-properties.not-admitted',
      message: `"${literal}" is not a value that animationName takes. ${HINT}`,
      context: { property: 'animationName', disposition: 'system-resource' },
    });
    for (const css of [
      { base: style },
      { variants: { on: { yes: style } } },
      { slots: ['root'], base: { root: style } },
    ]) {
      const { code, rule, message, context } = refusalOf(() =>
        build({ recipes: { box: css } }),
      );
      expect([code, rule]).toEqual([
        'PMS_UNSUPPORTED_PROPERTY',
        'definition.recipes.css.supported-properties.not-admitted',
      ]);
      expect(message).toContain(HINT);
      expect(message).toContain('animationName of recipe "box"');
      expect(context.path.at(-1)).toBe('animationName');
    }
    const inSet = refusalOf(() =>
      build({ resources: { set: { kind: 'declarations', value: style } } }),
    );
    expect(inSet).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      context: { resource: 'set', property: 'animationName' },
    });
    expect(inSet.message).toContain(HINT);
  },
);

test('a domain cannot approve a name, and approves what names no rule', () => {
  const approve = (...values) => ({
    propertyDomains: { animationName: { values } },
  });
  for (const name of ['spin', 'pulse', 'fade', 'none, none'])
    expect(refusalOf(() => build(approve('none', name)))).toMatchObject({
      code: 'PMS_INVALID_PROPERTY_DOMAIN',
      rule: 'property-domains.grammar-unsupported',
      message: `"${name}" cannot be approved for animationName: no \`@keyframes\` rule has this name. ${HINT} That needs no entry here.`,
      context: { property: 'animationName', value: name },
    });
  const wide = ['none', 'inherit', 'initial', 'unset', 'revert'];
  const system = build(approve(...wide));
  for (const animationName of wide) system.create({ box: { animationName } });
  expect(system.renderCss()).toContain('animation-name:none');
  expect(emittedNames(system.renderCss())).toEqual([]);
});

test('the hint is the one of every property that only a resource supplies', () => {
  for (const [property, kind] of [
    ['backdropFilter', 'filter'],
    ['backgroundImage', 'gradient'],
    ['gridTemplateAreas', 'areas'],
  ])
    expect(
      refusalOf(() => build().create({ box: { [property]: 'x' } })),
    ).toMatchObject({
      message: expect.stringContaining(
        `${property} takes a resource of the kind "${kind}"`,
      ),
      context: { disposition: 'system-resource' },
    });
  expect(
    refusalOf(() => build().create({ box: { resize: 'both' } })),
  ).toMatchObject({
    message: 'Property not covered by the profile: resize.',
    context: { disposition: 'canonical-property' },
  });
});

test.each([
  ['an offset over 100%', { '101%': {} }, 'PMS_INVALID_RESOURCE', null],
  ['a negative offset', { '-1%': {} }, 'PMS_INVALID_RESOURCE', null],
  ['an offset without a unit', { 50: {} }, 'PMS_INVALID_RESOURCE', null],
  ['a list of offsets', { '0%, 50%': {} }, 'PMS_INVALID_RESOURCE', null],
  ['a range name', { 'entry 0%': {} }, 'PMS_INVALID_RESOURCE', null],
  ['from with 0%', { from: {}, '0%': {} }, 'PMS_INVALID_RESOURCE', null],
  ['to with 100%', { to: {}, '100%': {} }, 'PMS_INVALID_RESOURCE', null],
  ['50% with 50.0%', { '50%': {}, '50.0%': {} }, 'PMS_INVALID_RESOURCE', null],
  ['no frame', {}, 'PMS_INVALID_RESOURCE', null],
  ['a frame that is no record', { to: 'x' }, 'PMS_INVALID_RESOURCE', null],
  [
    'an important value',
    { to: { display: 'none !important' } },
    'PMS_INVALID_RESOURCE',
    'important',
  ],
  [
    'a condition of a value',
    { to: { opacity: { default: 0, hover: 1 } } },
    'PMS_INVALID_RESOURCE',
    'keyframe-condition',
  ],
  [
    'a condition block',
    { to: { _hover: { opacity: 0 } } },
    'PMS_INVALID_RESOURCE',
    'keyframe-condition',
  ],
  [
    'an animation name',
    { to: { animationName: ref('fade') } },
    'PMS_INVALID_RESOURCE',
    'keyframe-motion',
  ],
  [
    'an animation name in a tuple',
    { to: { animation: ref('attention') } },
    'PMS_INVALID_RESOURCE',
    'keyframe-motion',
  ],
  [
    'a value out of its domain',
    { to: { opacity: 0.123 } },
    'PMS_INVALID_RESOURCE',
    'not-in-domain',
  ],
  [
    'a token of another category',
    { to: { color: token('spacing.sm') } },
    'PMS_RESOURCE_KIND',
    'category-strict',
  ],
  [
    'an undeclared token',
    { to: { color: token('colors.nope') } },
    'PMS_MISSING_RESOURCE',
    null,
  ],
  [
    'an undeclared resource',
    { to: { boxShadow: ref('nope') } },
    'PMS_MISSING_RESOURCE',
    null,
  ],
])('a frame refuses %s', (_name, value, code, reason) => {
  const refusal = refusalOf(() =>
    build({ resources: { ...BUNDLES, own: { kind: 'keyframes', value } } }),
  );
  expect(refusal).toMatchObject({
    code,
    rule: 'definition.resources',
    context: { resource: 'own' },
  });
  expect(refusal.context.reason ?? null).toBe(reason);
});

test('a frame refuses a removal', () => {
  expect(
    refusalOf(() =>
      build({
        resources: {
          own: { kind: 'keyframes', value: { to: { opacity: null } } },
        },
      }),
    ),
  ).toMatchObject({
    code: 'PMS_INVALID_RESOURCE',
    context: { resource: 'own' },
  });
});

test('the spin and the pulse of an earlier project are resources', () => {
  // The way that docs/agent-migration.md gives.
  const system = build({
    tokens: { transforms: { turn: { value: 'rotate(360deg)' } } },
    themes: {},
    resources: {
      spin: {
        kind: 'keyframes',
        value: { to: { transform: compiler.token('transforms.turn') } },
      },
      pulse: { kind: 'keyframes', value: { '50%': { opacity: 0.5 } } },
    },
  });
  for (const name of ['spin', 'pulse'])
    system.create({ box: { animationName: ref(name) } });
  expect(resolvedNames(system.renderCss())).toHaveLength(2);
  expect(system.renderCss()).toMatch(/\{100%\{transform:var\(--\w+\)\}\}/);
});

test('null removes a name where a resource can supply one', () => {
  const system = build();
  const { compiled } = system.create({
    on: { animationName: ref('fade') },
    off: { animationName: null },
  });
  const { props } = system;
  expect(props(compiled.on).className).toMatch(/\S/);
  expect(props(compiled.on, compiled.off).className ?? '').toBe('');
  expect(resolvedNames(system.renderCss())).toHaveLength(1);
});

test('a private animation serves a recipe, and its name appears nowhere', () => {
  const own = (animationName) => ({
    resources: {
      [HIDDEN]: {
        kind: 'keyframes',
        visibility: 'private',
        value: { to: { opacity: 0.25 } },
      },
    },
    recipes: { box: { base: { animationName } } },
  });
  const system = build(own(ref(HIDDEN)));
  expect(resolvedNames(system.renderCss())).toHaveLength(1);
  // The same frames under another private name: nothing tells them apart.
  const renamed = own(ref('other'));
  renamed.resources = { other: renamed.resources[HIDDEN] };
  expect(build(renamed).renderCss()).toBe(system.renderCss());
  for (const text of [
    system.renderCss(),
    compiler.generateDesignSystemModule({ designSystem: system }),
    compiler.generateDesignSystemDeclarations(system.snapshot),
  ])
    expect(text).not.toContain(HIDDEN);

  // A public resource has a public body, so it cannot hold a private one.
  for (const [kind, value] of [
    ['animation', [{ animationName: ref(HIDDEN) }]],
    ['declarations', { animationName: ref(HIDDEN) }],
    ['keyframes', ref(HIDDEN)],
  ]) {
    const refusal = refusalOf(() => {
      const extra = own(ref('fade'));
      extra.resources.shown = { kind, value };
      build(extra);
    });
    expect(refusal).toMatchObject({
      code: 'PMS_PRIVATE_RESOURCE',
      context: { resource: 'shown' },
    });
    expect(JSON.stringify(refusal)).not.toContain(HIDDEN);
  }
  // A page gets the answer of a name that nothing declares.
  const [asPrivate, asMissing] = [system, build()].map((built) =>
    refusalOf(() => built.create({ box: { animationName: ref(HIDDEN) } })),
  );
  expect(asPrivate).toEqual(asMissing);
  expect(asPrivate.code).toBe('PMS_MISSING_RESOURCE');
});

test('the facts of the targets follow the animation, not its declaration', () => {
  const resolution = compiler.targets.resolveTargets().record;
  const featuresOf = (extra) =>
    compiler
      .buildDesignSystem(definitionOf(extra), {}, { targets: resolution })
      .snapshot.targetFacts.features.map(({ feature }) => feature);
  const turn = {
    resources: {
      turn: { kind: 'keyframes', value: { to: { textWrap: 'balance' } } },
    },
    propertyDomains: { textWrap: { values: ['balance'] } },
  };
  expect(featuresOf(turn)).not.toContain('property:text-wrap');
  expect(
    featuresOf({
      ...turn,
      recipes: { box: { base: { animationName: ref('turn') } } },
    }),
  ).toEqual(expect.arrayContaining(['property:text-wrap']));
});

// ------------------------------------------------------------- the browser ---

/** What Chromium computes for `fields` of each `[data-read]` of each page. */
function computed(pages, fields) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-keyframes-'));
  try {
    const job = path.join(dir, 'job.json');
    const read = `JSON.stringify([...document.querySelectorAll('[data-read]')].map((element) => {
      const style = getComputedStyle(element);
      return ${JSON.stringify(fields)}.map((name) => style[name]);
    }))`;
    fs.writeFileSync(
      job,
      JSON.stringify({
        pages: pages.map((html) => ({ html, steps: [{ read }] })),
      }),
    );
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, job],
      { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 26 },
    );
    if (child.status !== 0)
      throw new Error(
        `CE-08.1 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(child.stdout).map(([text]) => JSON.parse(text));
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
// A linear animation of one second, held at a quarter of its time.
const HELD =
  'animation-duration:1s;animation-timing-function:linear;animation-fill-mode:both;animation-play-state:paused;animation-delay:-0.25s;width:200px';

test('a paused animation has the values of the same plain CSS, in light and in dark', () => {
  const system = compiler.buildDesignSystem({
    systemId: 'keyframes-browser',
    tokens: {
      colors: {
        ink: open('rgb(0, 40, 80)'),
        paper: open('rgb(200, 240, 120)'),
        listed: open([
          'rgb(1, 2, 3)',
          'rgb(80 160 240)',
          'color(no-such 1 0 0)',
        ]),
      },
      spacing: {
        step: open({ default: '40px', wide: '80px', never: '4px' }),
        none: open('0px'),
      },
    },
    themes: {
      dark: {
        tokens: {
          colors: {
            ink: { value: 'rgb(240, 200, 160)' },
            listed: { value: ['rgb(9, 9, 9)', 'rgb(40 80 120)'] },
          },
        },
      },
    },
    conditions: {
      wide: '@media (min-width: 10px)',
      never: '@media (max-width: 1px)',
    },
    resources: {
      move: {
        kind: 'keyframes',
        value: {
          to: {
            color: token('colors.paper'),
            backgroundColor: token('colors.listed'),
            marginLeft: token('spacing.step'),
            opacity: 1,
          },
          from: {
            color: token('colors.ink'),
            backgroundColor: token('colors.ink'),
            marginLeft: token('spacing.none'),
            opacity: 0,
          },
        },
      },
    },
  });
  const { compiled, injected } = system.create({
    box: { animationName: ref('move') },
  });
  const rules = { ...system.injected, ...injected };
  const plain = ({ ink, listed }) =>
    `@keyframes own{from{color:${ink};background-color:${ink};margin-left:0px;opacity:0}to{color:rgb(200,240,120);background-color:${listed};margin-left:80px;opacity:1}}[data-read]{animation-name:own}`;
  const page = (css, attribute) =>
    `<!doctype html><style>[data-read]{${HELD}}${css}</style><div data-read ${attribute}></div>`;
  const THEMES = {
    base: { ink: 'rgb(0,40,80)', listed: 'rgb(80,160,240)' },
    dark: { ink: 'rgb(240,200,160)', listed: 'rgb(40,80,120)' },
  };
  const pages = Object.entries(THEMES).flatMap(([theme, values]) => {
    const { className } = system.props(system.themes[theme], compiled.box);
    return [
      page(sheet(rules, true), `class="${className}"`),
      page(sheet(rules, false), `class="${className}"`),
      page(plain(values), ''),
    ];
  });
  const report = computed(pages, [
    'color',
    'backgroundColor',
    'marginLeft',
    'opacity',
  ]);
  const at = { base: report.slice(0, 3), dark: report.slice(3) };
  expect(at.base[2]).toEqual([
    ['rgb(50, 90, 90)', 'rgb(20, 70, 120)', '20px', '0.25'],
  ]);
  expect(at.dark[2]).toEqual([
    ['rgb(230, 210, 150)', 'rgb(190, 170, 150)', '20px', '0.25'],
  ]);
  for (const [layered, lowered, own] of Object.values(at))
    expect([layered, lowered]).toEqual([own, own]);
}, 90000);

test('a frame gives a shorthand and its longhands the values of a style', () => {
  const [a, b, c] = ['spacing.a', 'spacing.b', 'spacing.c'].map(token);
  const styles = [
    { marginLeft: a, margin: b },
    { margin: b, marginLeft: a },
    { marginInlineStart: c, marginLeft: a, margin: b },
    { marginLeft: a, marginInlineStart: c },
    { marginBlockStart: c, marginBlock: a, margin: b },
    { paddingTop: a, padding: b },
    { padding: b, paddingBlockStart: c, paddingTop: a },
    {
      borderLeftColor: token('colors.red'),
      border: [
        {
          borderWidth: token('borderWidths.line'),
          borderStyle: 'solid',
          borderColor: token('colors.ink'),
        },
      ],
    },
  ];
  const system = compiler.buildDesignSystem({
    systemId: 'keyframes-order',
    tokens: {
      spacing: { a: open('10px'), b: open('20px'), c: open('30px') },
      colors: { ink: open('rgb(1, 2, 3)'), red: open('rgb(200, 0, 0)') },
      borderWidths: { line: open('2px') },
    },
    resources: Object.fromEntries(
      styles.map((style, i) => [
        `k${i}`,
        { kind: 'keyframes', value: { from: style, to: style } },
      ]),
    ),
  });
  const named = Object.fromEntries(
    styles.flatMap((style, i) => [
      [`s${i}`, style],
      [`a${i}`, { animationName: ref(`k${i}`) }],
    ]),
  );
  const { compiled, injected } = system.create(named);
  const boxes = styles
    .flatMap((_, i) => [`s${i}`, `a${i}`])
    .map(
      (name) =>
        `<div data-read class="${system.props(compiled[name]).className}"></div>`,
    );
  const fields = ['Top', 'Right', 'Bottom', 'Left'].flatMap((side) => [
    `margin${side}`,
    `padding${side}`,
    `border${side}Color`,
    `border${side}Width`,
  ]);
  const pages = [true, false].map(
    (useLayers) =>
      `<!doctype html><style>[data-read]{${HELD}}${sheet({ ...system.injected, ...injected }, useLayers)}</style>${boxes.join('')}`,
  );
  for (const rows of computed(pages, fields)) {
    expect(rows).toHaveLength(styles.length * 2);
    styles.forEach((style, i) =>
      expect([style, rows[i * 2 + 1]]).toEqual([style, rows[i * 2]]),
    );
    expect(new Set(rows.map(String)).size).toBeGreaterThan(4);
  }
}, 90000);

// #474: two or three declarations of one family in each order, so that a
// longhand comes before and after each shorthand that covers it.
const FAMILIES = {
  padding: {
    keys: [
      'padding',
      'paddingInline',
      'paddingBlock',
      'paddingLeft',
      'paddingTop',
      'paddingInlineStart',
      'paddingInlineEnd',
      'paddingBlockStart',
    ],
    values: ['a', 'b', 'c'].map((name) => token(`spacing.${name}`)),
  },
  borderColor: {
    keys: [
      'borderColor',
      'borderInlineColor',
      'borderBlockColor',
      'borderLeftColor',
      'borderTopColor',
      'borderInlineStartColor',
      'borderInlineEndColor',
    ],
    values: ['ink', 'red', 'sea'].map((name) => token(`colors.${name}`)),
  },
  borderRadius: {
    keys: ['borderRadius', 'borderTopLeftRadius', 'borderStartStartRadius'],
    values: ['s', 'm', 'l'].map((name) => token(`radii.${name}`)),
  },
  scrollMargin: {
    keys: ['scrollMargin', 'scrollMarginLeft', 'scrollMarginInlineStart'],
    values: ['a', 'b', 'c'].map((name) => token(`spacing.${name}`)),
  },
  overflow: {
    keys: ['overflow', 'overflowX', 'overflowY'],
    values: ['hidden', 'auto', 'scroll'],
  },
};
/** Each ordered pair of a family, and each ordered triple of a small one. */
const ORDERS = Object.values(FAMILIES).flatMap(({ keys, values }) => {
  const others = (used) => keys.filter((key) => !used.includes(key));
  const pairs = keys.flatMap((a) => others([a]).map((b) => [a, b]));
  const triples = pairs
    .flatMap((pair) => others(pair).map((c) => [...pair, c]))
    .filter((_, i) => keys.length < 4 || i % 7 === 0);
  return [...pairs, ...triples].map((list) =>
    Object.fromEntries(list.map((key, i) => [key, values[i]])),
  );
});
const ORDER_TOKENS = {
  spacing: { a: open('10px'), b: open('20px'), c: open('30px') },
  colors: {
    ink: open('rgb(1, 2, 3)'),
    red: open('rgb(200, 0, 0)'),
    sea: open('rgb(0, 90, 200)'),
  },
  radii: { s: open('2px'), m: open('6px'), l: open('11px') },
};
const ORDER_DOMAINS = {
  ...Object.fromEntries(
    FAMILIES.overflow.keys.map((key) => [
      key,
      { values: FAMILIES.overflow.values },
    ]),
  ),
  ...Object.fromEntries(
    FAMILIES.scrollMargin.keys.map((key) => [key, { tokens: ['spacing'] }]),
  ),
};
const SIDES = ['Top', 'Right', 'Bottom', 'Left'];

test(`${ORDERS.length} frames give what the same style gives, in the three modes`, () => {
  const fields = [
    ...SIDES.flatMap((side) => [
      `padding${side}`,
      `border${side}Color`,
      `scrollMargin${side}`,
    ]),
    'borderTopLeftRadius',
    'borderTopRightRadius',
    'overflowX',
    'overflowY',
  ];
  const pages = MODES.map((styleResolution) => {
    const system = compiler.buildDesignSystem(
      {
        systemId: 'keyframes-modes',
        tokens: ORDER_TOKENS,
        propertyDomains: ORDER_DOMAINS,
        resources: Object.fromEntries(
          ORDERS.map((style, i) => [
            `k${i}`,
            { kind: 'keyframes', value: { from: style, to: style } },
          ]),
        ),
      },
      { styleResolution },
    );
    const { compiled, injected } = system.create(
      Object.fromEntries(
        ORDERS.flatMap((style, i) => [
          [`s${i}`, style],
          [`a${i}`, { animationName: ref(`k${i}`) }],
        ]),
      ),
    );
    const box = (name) =>
      `<div data-read class="${system.props(compiled[name]).className}"></div>`;
    const boxes = ORDERS.map((_, i) => box(`s${i}`) + box(`a${i}`)).join('');
    const css = sheet({ ...system.injected, ...injected }, true);
    return `<!doctype html><style>[data-read]{${HELD}}${css}</style>${[
      '',
      'dir="rtl"',
      'style="writing-mode:vertical-rl"',
    ]
      .map((attributes) => `<section ${attributes}>${boxes}</section>`)
      .join('')}`;
  });
  const wrong = computed(pages, fields).flatMap((rows, mode) => {
    expect(rows).toHaveLength(ORDERS.length * 6);
    return rows.flatMap((row, i) =>
      i % 2 === 0 && String(row) !== String(rows[i + 1])
        ? [[MODES[mode], ORDERS[(i / 2) % ORDERS.length], row, rows[i + 1]]]
        : [],
    );
  });
  expect(wrong.length === 0 ? [] : [wrong.length, wrong.slice(0, 3)]).toEqual(
    [],
  );
}, 90000);

test.each(MODES)(
  '%s: a declaration set gives what its declarations give at that place',
  (styleResolution) => {
    const { overflow: _overflow, ...families } = FAMILIES;
    const cases = Object.values(families).flatMap(({ keys, values }) =>
      ORDERS.filter((style) =>
        Object.keys(style).every((k) => keys.includes(k)),
      )
        .slice(0, 24)
        .flatMap((set) =>
          keys.flatMap((key) => {
            const own = [key, values[2]];
            return [
              [
                [own, ['$use', set]],
                [own, ...Object.entries(set)],
              ],
              [
                [['$use', set], own],
                [...Object.entries(set), own],
              ],
            ];
          }),
        ),
    );
    // A key that comes twice is where it is written last.
    const inPlace = (entries) => {
      const style = {};
      for (const [key, value] of entries) {
        delete style[key];
        style[key] = value;
      }
      return style;
    };
    const system = compiler.buildDesignSystem(
      {
        systemId: 'sets-modes',
        tokens: ORDER_TOKENS,
        propertyDomains: ORDER_DOMAINS,
        conditions: { hover: ':hover' },
        resources: Object.fromEntries(
          cases.map(([entries], i) => [
            `d${i}`,
            { kind: 'declarations', value: Object.fromEntries(entries).$use },
          ]),
        ),
      },
      { styleResolution },
    );
    const styles = {};
    for (const [i, [entries, plain]] of cases.entries()) {
      const used = Object.fromEntries(
        entries.map(([key, value]) => [
          key,
          key === '$use' ? ref(`d${i}`) : value,
        ]),
      );
      Object.assign(styles, {
        [`u${i}`]: used,
        [`p${i}`]: inPlace(plain),
        [`hu${i}`]: { _hover: used },
        [`hp${i}`]: { _hover: inPlace(plain) },
      });
    }
    const { compiled } = system.create(styles);
    // The default resolution takes no order from what is written.
    const read = (style) =>
      Object.entries(style)
        .filter(([, value]) => value !== null)
        .sort(([a], [b]) => (a < b ? -1 : 1));
    const wrong = cases.filter((_, i) =>
      ['', 'h'].some(
        (block) =>
          JSON.stringify(read(compiled[`${block}u${i}`])) !==
          JSON.stringify(read(compiled[`${block}p${i}`])),
      ),
    );
    expect(cases.length).toBeGreaterThan(500);
    expect(wrong.slice(0, 3)).toEqual([]);
  },
);

// ---------------------------------------------------------- the edits --------

const page = 'src/moving.js';
const pageOf = (style) =>
  `import { create } from '../generated/design.pandamstyle';\nexport const s = create({ root: { ${style} } });\n`;

test('an edit leaves no old rule, and a refused one keeps the accepted stylesheet', async () => {
  const input = (base, change = () => {}) => {
    base.tokens.colors.moving = open('#102030');
    base.resources = {
      ...base.resources,
      own: {
        kind: 'keyframes',
        value: { to: { opacity: 0.5, color: token('colors.moving') } },
      },
      spare: { kind: 'keyframes', value: { to: { opacity: 0.75 } } },
    };
    change(base);
    return base;
  };
  const project = await openAgentProject('valid', {
    definition: definitionWith(openProject('valid'), input),
  });
  const css = () =>
    fs.readFileSync(path.join(project.fixture.outDir, 'styles.css'), 'utf8');
  const publish = async (change, style) => {
    if (style != null)
      fs.writeFileSync(project.fixture.src(page), pageOf(style));
    await project.session.applyChanges({
      ...emptyMutation(await project.revision()),
      ...(change == null
        ? {}
        : { definition: input(project.definition(), change) }),
    });
    const revision = await project.revision();
    const verdict = await project.session.validate(revision);
    if (verdict.ok) await project.session.compile(revision);
    return verdict;
  };
  const fresh = async (change) => {
    const clean = openProject('valid');
    fs.copyFileSync(project.fixture.src(page), clean.src(page));
    const session = clean.openPublicSession({
      definition: definitionWith(clean, (base) => input(base, change)),
    });
    try {
      const { revision } = await session.initialize();
      expect((await session.validate(revision)).ok).toBe(true);
      await session.compile(revision);
      return fs.readFileSync(path.join(clean.outDir, 'styles.css'), 'utf8');
    } finally {
      await session.close();
    }
  };
  try {
    expect(
      (await publish(() => {}, "animationName: ['$resource', 'own']")).ok,
    ).toBe(true);
    const [first] = resolvedNames(css());
    expect(css()).toBe(await fresh());

    // A token is a variable: its value changes no frame, and so no name.
    const recolored = (base) => (base.tokens.colors.moving = open('#405060'));
    expect((await publish(recolored)).ok).toBe(true);
    expect(resolvedNames(css())).toEqual([first]);
    expect(css()).toContain('#405060');
    expect(css()).toBe(await fresh(recolored));

    const dimmed = (base) => (base.resources.own.value.to.opacity = 0.25);
    expect((await publish(dimmed)).ok).toBe(true);
    const [second] = resolvedNames(css());
    expect(second).not.toBe(first);
    expect(css()).toBe(await fresh(dimmed));

    // A renamed resource is a missing one until the page follows.
    const accepted = css();
    const renamed = (base) => {
      base.resources.moved = base.resources.own;
      delete base.resources.own;
    };
    const missing = await publish(renamed);
    expect(missing.diagnostics.map(({ code }) => code)).toEqual([
      'PMS_MISSING_RESOURCE',
    ]);
    expect(css()).toBe(accepted);
    expect(
      (await publish(renamed, "animationName: ['$resource', 'moved']")).ok,
    ).toBe(true);
    expect(resolvedNames(css())).toEqual([first]);

    // A literal is refused in the page, and the stylesheet stays.
    const kept = css();
    const literal = await publish(null, "animationName: 'spin'");
    expect(literal.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PMS_UNSUPPORTED_PROPERTY',
        message: expect.stringContaining(HINT),
        location: expect.objectContaining({ line: 2 }),
      }),
    ]);
    expect(css()).toBe(kept);
    // A definition with a refused frame does not replace the accepted one.
    const broken = await publish((base) => {
      renamed(base);
      base.resources.moved.value.to.opacity = '1 !important';
    }, "animationName: ['$resource', 'moved']");
    expect(broken.diagnostics).toEqual([
      expect.objectContaining({
        code: 'PMS_INVALID_RESOURCE',
        context: expect.objectContaining({ reason: 'important' }),
      }),
    ]);
    expect(css()).toBe(kept);

    // Without its last use, the rule goes.
    expect((await publish(renamed, 'opacity: 0.5')).ok).toBe(true);
    expect(emittedNames(css())).toEqual([]);
    const removed = (base) => {
      delete base.resources.own;
      delete base.resources.spare;
    };
    expect((await publish(removed)).ok).toBe(true);
    expect(css()).toBe(await fresh(removed));
  } finally {
    await project.close();
  }
}, 90000);

const qualifiedTest = hasLoaderHooks() ? test : test.skip;

qualifiedTest(
  'every operation of an agent refuses a literal name, and reads a resource',
  async () => {
    const legacy = 'src/legacy.js';
    const project = await openAgentProject('valid', {
      definition: definitionWith(openProject('valid'), (base) => {
        base.resources = {
          ...base.resources,
          turning: { kind: 'keyframes', value: FADE },
          [HIDDEN]: { kind: 'keyframes', visibility: 'private', value: FADE },
        };
      }),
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

      const context = await call('context', {
        rev,
        task: { objective: { text: 'turning animation' } },
        budget: { bytes: 100000 },
      });
      const query = await call('query', { rev, text: 'turning' });
      for (const response of [context, query]) {
        expect(response.outcome).toBe('success');
        expect(JSON.stringify(response)).not.toContain(HIDDEN);
        expect(JSON.stringify(response)).not.toMatch(/"(?:spin|pulse)"/);
      }

      // A migration batch that writes the literal, then the resource.
      const before = fs.readFileSync(project.fixture.src(legacy), 'utf8');
      const plan = (text) =>
        call('migration.plan', {
          rev,
          fromVersion: 'none',
          toVersion: version,
          scope: [legacy],
          changes: [
            {
              path: legacy,
              expectedSha256: sha256(before),
              edits: [{ start: 0, end: before.length, text }],
            },
          ],
          gaps: [],
        });
      const refused = await plan(pageOf("animationName: 'spin'"));
      expect(JSON.stringify(refused)).toContain('PMS_UNSUPPORTED_PROPERTY');
      expect(refused.outcome).not.toBe('success');
      const accepted = await plan(
        pageOf("animationName: ['$resource', 'turning']"),
      );
      expect(accepted.result).toMatchObject({
        verdict: { ok: true, complete: true },
        diagnostics: { total: 0 },
      });

      // The repair of the literal asks for a resource and invents no value.
      fs.writeFileSync(
        project.fixture.src(legacy),
        pageOf("animationName: 'spin'"),
      );
      await project.session.applyChanges({
        ...emptyMutation(rev),
        changed: [legacy],
      });
      const next = await project.revision();
      await project.session.validate(next);
      const repair = await call('repair.propose', {
        rev: next,
        diagnostics: [0],
      });
      expect(repair.result.totals).toMatchObject({
        proposed: 0,
        ambiguous: 0,
        unsupported: 1,
      });
      const [entry] = repair.result.page.records;
      expect(entry.code).toBe('PMS_UNSUPPORTED_PROPERTY');
      expect(JSON.stringify(entry)).toContain('system-resource-required');
      expect(JSON.stringify(entry)).not.toContain('compiler-capability');
    } finally {
      await project.close();
    }
  },
  90000,
);
