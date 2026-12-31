/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-08.2 (#64): transitions, the longhands of an animation, transforms and
 * what undoes them. What a definition can approve and how it is written, what
 * is refused and why, in each place and in the three style resolution modes.
 * The browser and the edits are in `motion-render-test.js`.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadCompiler } = require('./session-helpers');
const { props } = require('../../../core/src/index.js');
const { toStyleRef } = require('../../src/artifacts/javascript/refs');

const compiler = loadCompiler();
const { token } = compiler;
const open = (value) => ({ value, visibility: 'public' });
const ref = (name) => ['$resource', name];
const HIDDEN = 'hiddenMotionSentinel';
const MODES = [
  'property-specificity',
  'application-order',
  'legacy-expand-shorthands',
];
const HINT =
  'animationName takes a resource of the kind "keyframes": declare it in `resources` and select it with ["$resource", "<name>"].';
const FADE = { kind: 'keyframes', value: { to: { opacity: 0.5 } } };

const definitionOf = (extra = {}) => ({
  systemId: 'motion',
  tokens: {
    durations: { quick: open('150ms') },
    easings: { out: open('ease-out') },
    spacing: { sm: open('4px'), back: open('-8px') },
    transforms: { up: open('translateY(-2px)') },
    colors: { ink: open('#123456') },
  },
  conditions: {
    hover: ':hover',
    active: ':active',
    disabled: ':disabled',
    reducedMotion: '@media (prefers-reduced-motion: reduce)',
  },
  ...extra,
});
const build = (extra, options) =>
  compiler.buildDesignSystem(definitionOf(extra), options);
const approve = (property, ...values) => ({
  propertyDomains: { [property]: { values } },
});
/** The rules of a page style, without the names of the classes. */
const rulesOf = (system, style) =>
  Object.values(system.create({ box: style }).injected).map(({ ltr }) =>
    ltr.replace(/\.x[a-z0-9]+/g, '.x'),
  );

/** How many classes `props` keeps of the named styles, in this order. */
const countOf = (system, styles, ...names) => {
  const { compiled } = system.create(styles);
  return props(
    ...names.map((name) =>
      JSON.parse(JSON.stringify(toStyleRef(compiled[name], 'motion'))),
    ),
  ).className.split(' ').length;
};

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

// ------------------------------------------------- the values of the rows ---

const ACCEPTED = [
  ['transitionProperty', 'all'],
  ['transitionProperty', 'none'],
  ['transitionProperty', 'opacity'],
  [
    'transitionProperty',
    'opacity, backgroundColor, insetInlineStart',
    'opacity,background-color,inset-inline-start',
  ],
  ['transitionProperty', 'margin'],
  ['transitionDuration', '200ms', '.2s'],
  ['transitionDelay', '-1s'],
  ['transitionTimingFunction', 'step-start'],
  ['transitionTimingFunction', 'steps(4)'],
  ['transitionTimingFunction', 'steps(2, jump-none)', 'steps(2,jump-none)'],
  [
    'transitionTimingFunction',
    'cubic-bezier(0.1, -0.7, 1, 1.5)',
    'cubic-bezier(.1,-0.7,1,1.5)',
  ],
  // CE-14.1: one easing for each name of `transitionProperty`.
  [
    'transitionTimingFunction',
    'cubic-bezier(0.2, 0, 0, 1), ease',
    'cubic-bezier(.2,0,0,1),ease',
  ],
  [
    'transitionTimingFunction',
    'ease, steps(2, end), ease',
    'ease,steps(2,end),ease',
  ],
  ['transitionBehavior', 'allow-discrete'],
  ['animationDuration', '1s'],
  ['animationDelay', '-250ms'],
  ['animationTimingFunction', 'steps(3, start)', 'steps(3,start)'],
  ['animationIterationCount', 'infinite'],
  ['animationIterationCount', 1.5],
  ['animationIterationCount', 0],
  ['animationDirection', 'alternate-reverse'],
  ['animationFillMode', 'both'],
  ['animationPlayState', 'paused'],
  ['animationComposition', 'accumulate'],
  ['translate', 'none'],
  ['translate', 0],
  ['translate', '-50%'],
  ['translate', '-50% 10px'],
  ['rotate', 'none'],
  ['rotate', '45deg'],
  ['rotate', 'x 0.5turn', 'x .5turn'],
  ['rotate', 'y -30deg'],
  ['scale', 'none'],
  ['scale', 0.95, '.95'],
  ['scale', '-1 1'],
  ['transformOrigin', 'center'],
  ['transformOrigin', 'left top'],
  ['transformOrigin', '10px 100%'],
  ['transformStyle', 'preserve-3d'],
  ['perspective', 'none'],
  ['perspective', '800px'],
  ['perspectiveOrigin', '50% 0'],
  ['backfaceVisibility', 'hidden'],
].map(([property, value, text = String(value)]) => [property, value, text]);
const cssName = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

test.each(ACCEPTED)('%s takes an approved %j', (property, value, text) => {
  const rule = `.x{${cssName(property)}:${text}}`;
  for (const styleResolution of MODES) {
    const system = build(approve(property, value), { styleResolution });
    expect(rulesOf(system, { [property]: value })).toEqual([rule]);
  }
  const inRecipe = build({
    ...approve(property, value),
    recipes: { box: { base: { [property]: value } } },
  });
  expect(inRecipe.renderCss().replace(/\.x[a-z0-9]+/g, '.x')).toContain(
    rule.slice(3, -1),
  );
});

const OPT_IN = [...new Set(ACCEPTED.map(([property]) => property))].filter(
  (key) => build().snapshot.properties.descriptors[key].domain == null,
);

test('the rows of this issue are vocabulary only where a definition approves them', () => {
  expect(OPT_IN).toEqual([
    'transitionBehavior',
    'animationDirection',
    'animationFillMode',
    'animationPlayState',
    'animationComposition',
    'translate',
    'rotate',
    'scale',
    'transformOrigin',
    'transformStyle',
    'perspective',
    'perspectiveOrigin',
    'backfaceVisibility',
  ]);
  const { manifest } = build().snapshot.tooling;
  for (const property of OPT_IN) {
    expect(manifest.properties.byProperty[property]).toBeUndefined();
    expect(
      refusalOf(() => build().create({ box: { [property]: 'none' } })),
    ).toMatchObject({
      code: 'PMS_UNSUPPORTED_PROPERTY',
      rule: 'supported-properties.not-admitted',
    });
  }
});

const NAMES_NOTE = 'it takes all, none, or different properties of the catalog';
const EASING_NOTE = 'it takes an easing keyword, cubic-bezier()';
const REFUSED = [
  [
    'transitionProperty',
    'background-color',
    'non-canonical',
    '"backgroundColor"',
  ],
  ['transitionProperty', 'opacity,color', 'non-canonical', '"opacity, color"'],
  ['transitionProperty', 'opacity, opacity', 'grammar-mismatch', NAMES_NOTE],
  ['transitionProperty', 'opacity, all', 'grammar-mismatch', NAMES_NOTE],
  ['transitionProperty', 'opacity, none', 'grammar-mismatch', NAMES_NOTE],
  ['transitionProperty', 'opacity,', 'grammar-mismatch', NAMES_NOTE],
  ['transitionProperty', 'bogus', 'grammar-mismatch', NAMES_NOTE],
  ['transitionProperty', 'WebkitAppRegion', 'grammar-mismatch', NAMES_NOTE],
  ['transitionProperty', 'constructor', 'grammar-mismatch', NAMES_NOTE],
  ['transitionProperty', '__proto__', 'grammar-mismatch', NAMES_NOTE],
  ['transitionProperty', '--accent', 'grammar-mismatch', NAMES_NOTE],
  ['transitionDuration', '-1s', 'out-of-bounds', ''],
  ['transitionDuration', '1s, 2s', 'grammar-unsupported', ''],
  ['transitionDelay', '1px', 'unit-not-applicable', ''],
  ['transitionTimingFunction', 'steps(0)', 'grammar-mismatch', EASING_NOTE],
  ['transitionTimingFunction', 'steps(1.5)', 'grammar-mismatch', EASING_NOTE],
  [
    'transitionTimingFunction',
    'steps(1, jump-none)',
    'grammar-mismatch',
    EASING_NOTE,
  ],
  ['transitionTimingFunction', 'steps(2, up)', 'grammar-mismatch', EASING_NOTE],
  [
    'transitionTimingFunction',
    'cubic-bezier(2, 0, 1, 1)',
    'grammar-mismatch',
    EASING_NOTE,
  ],
  [
    'transitionTimingFunction',
    'cubic-bezier(0, 0, 1)',
    'grammar-mismatch',
    EASING_NOTE,
  ],
  [
    'transitionTimingFunction',
    'cubic-bezier(0,0,1,1)',
    'non-canonical',
    '"cubic-bezier(0, 0, 1, 1)"',
  ],
  [
    'transitionTimingFunction',
    'ease,Linear',
    'non-canonical',
    '"ease, linear"',
  ],
  ['transitionTimingFunction', 'ease,', 'grammar-mismatch', EASING_NOTE],
  [
    'transitionTimingFunction',
    'ease, steps(0)',
    'grammar-mismatch',
    'for a transition a list of them',
  ],
  [
    'transitionTimingFunction',
    'ease, inherit',
    'grammar-mismatch',
    EASING_NOTE,
  ],
  [
    'transitionTimingFunction',
    Array(33).fill('ease').join(', '),
    'grammar-mismatch',
    EASING_NOTE,
  ],
  [
    'animationTimingFunction',
    'linear(0, 1)',
    'grammar-mismatch',
    'as a token in tokens.easings',
  ],
  ['animationTimingFunction', 'ease, linear', 'grammar-mismatch', EASING_NOTE],
  ['animationIterationCount', -1, 'out-of-bounds', ''],
  ['animationDirection', 'normal, reverse', 'grammar-mismatch', ''],
  ['translate', '1px 2px 3px', 'grammar-mismatch', ''],
  ['translate', '1px  2px', 'non-canonical', '"1px 2px"'],
  ['rotate', 'z 45deg', 'grammar-mismatch', ''],
  ['rotate', '1 0 0 45deg', 'grammar-mismatch', ''],
  ['rotate', '45deg x', 'grammar-mismatch', ''],
  ['rotate', 'X 45deg', 'non-canonical', '"x 45deg"'],
  ['scale', '1 2 3', 'grammar-mismatch', ''],
  ['scale', '110%', 'unit-not-applicable', ''],
  ['transformOrigin', 'left left', 'grammar-mismatch', ''],
  ['transformOrigin', '0 0 5px', 'grammar-unsupported', ''],
  ['perspective', '-1px', 'out-of-bounds', ''],
  ['perspective', '10%', 'unit-not-applicable', ''],
  ['backfaceVisibility', 'none', 'grammar-mismatch', ''],
];

test.each(REFUSED)(
  '%s refuses the approval of %j: %s',
  (key, value, rule, text) => {
    const refusal = refusalOf(() => build(approve(key, value)));
    expect(refusal).toMatchObject({
      code: 'PMS_INVALID_PROPERTY_DOMAIN',
      rule: `property-domains.${rule}`,
      context: { property: key, value },
    });
    expect(refusal.message).toContain(text);
  },
);

const HOSTILE = [
  'none;color:red',
  'none}*{color:red',
  'none/**/',
  'none !important',
  'var(--x)',
  'url(https://example.test/a)',
  'expression(1)',
  '1px\\9',
  '</style>',
  '1px\n2px',
  '"none"',
  'inherit, none',
  'steps(1;color:red)',
  'cubic-bezier(0, 0, 1, 1)}',
  'steps(4) steps(4)',
  'opacity, --x',
  'opacity\u0000',
  'calc(1px + 1%)',
];
test('no row takes text that would leave its value', () => {
  const rows = [...new Set(ACCEPTED.map(([property]) => property))];
  expect(rows).toHaveLength(21);
  for (const property of rows)
    for (const value of HOSTILE) {
      expect(refusalOf(() => build(approve(property, value))).code).toBe(
        'PMS_INVALID_PROPERTY_DOMAIN',
      );
      // A page cannot write it either, approved row or not.
      const page = refusalOf(() =>
        build(
          approve(property, ACCEPTED.find(([key]) => key === property)[1]),
        ).create({ box: { [property]: value } }),
      );
      expect(page.code).toMatch(/^PMS_(?:FORBIDDEN_VALUE|UNSAFE_VALUE)$/);
    }
});

// ------------------------------------------------------ the transform list ---

const transformOf = (value, extra) =>
  build({
    ...extra,
    resources: { own: { kind: 'transform', value }, ...extra?.resources },
  });
const SM = token('spacing.sm');

test.each([
  [
    [{ translate: ['10px', '-50%'] }, { rotate: '45deg' }, { scale: 0.98 }],
    'translate(10px,-50%) rotate(45deg) scale(.98)',
  ],
  [
    [{ scale: 0.98 }, { rotate: '45deg' }, { translate: ['10px', '-50%'] }],
    'scale(.98) rotate(45deg) translate(10px,-50%)',
  ],
  [[{ translate: 0 }, { translate: ['1px'] }], 'translate(0) translate(1px)'],
  [
    [{ translateX: '50%' }, { translateY: '1em' }, { translateZ: '-3px' }],
    'translateX(50%) translateY(1em) translateZ(-3px)',
  ],
  [
    [{ scale: [1, -1] }, { scaleX: 2 }, { scaleY: 0 }, { scaleZ: 1 }],
    'scale(1,-1) scaleX(2) scaleY(0) scaleZ(1)',
  ],
  [
    [{ rotateX: '1deg' }, { rotateY: '0.5turn' }, { rotateZ: '-3rad' }],
    'rotateX(1deg) rotateY(.5turn) rotateZ(-3rad)',
  ],
  [[{ skewX: '3deg' }, { skewY: '-3deg' }], 'skewX(3deg) skewY(-3deg)'],
  [
    [{ perspective: '100px' }, { rotateY: '30deg' }],
    'perspective(100px) rotateY(30deg)',
  ],
  [['none'], 'none'],
])('%j is %s', (value, text) => {
  for (const styleResolution of MODES)
    expect(
      rulesOf(
        build(
          { resources: { own: { kind: 'transform', value } } },
          { styleResolution },
        ),
        { transform: ref('own') },
      ),
    ).toEqual([`.x{transform:${text}}`]);
});

test('a length of a function can be a spacing token, with its sign', () => {
  const [rule] = rulesOf(
    transformOf([
      { translate: [token('spacing.back'), SM] },
      { translateZ: SM },
      { perspective: SM },
    ]),
    { transform: ref('own') },
  );
  expect(rule).toMatch(
    /^\.x\{transform:translate\(var\(--\w+\),var\(--\w+\)\) translateZ\(var\(--\w+\)\) perspective\(var\(--\w+\)\)\}$/,
  );
});

test.each([
  [[], 'transform-count', ''],
  [
    Array.from({ length: 33 }, () => ({ rotate: '1deg' })),
    'transform-count',
    '',
  ],
  [[{}], 'transform-function', '[0]'],
  [[{ rotate: '1deg', scale: 1 }], 'transform-function', '[0]'],
  [[{ matrix: 1 }], 'transform-function', '[0]'],
  [[{ rotate3d: '1deg' }], 'transform-function', '[0]'],
  [['none', 'none'], 'transform-function', '[0]'],
  [[{ rotate: '1deg' }, 'none'], 'transform-function', '[1]'],
  [[{ constructor: '1deg' }], 'transform-function', '[0]'],
  [
    [{ translate: ['1px', '2px', '3px'] }],
    'transform-arguments',
    '[0].translate',
  ],
  [[{ translate: [] }], 'transform-arguments', '[0].translate'],
  [[{ rotate: ['1deg'] }], 'number', '[0].rotate'],
  [[{ rotate: 45 }], 'number-not-length', '[0].rotate'],
  [[{ rotate: '1px' }], 'unit-not-applicable', '[0].rotate'],
  [[{ rotate: SM }], 'number', '[0].rotate'],
  [[{ scale: '110%' }], 'unit-not-applicable', '[0].scale'],
  [[{ scale: Infinity }], 'non-finite', '[0].scale'],
  [[{ translateZ: '10%' }], 'unit-not-applicable', '[0].translateZ'],
  [[{ translate: 'calc(1px + 1px)' }], 'number', '[0].translate'],
  [[{ translate: 'var(--x)' }], 'number', '[0].translate'],
  [[{ rotate: '1deg) scale(9' }], 'number', '[0].rotate'],
  [[{ perspective: '-1px' }], 'out-of-bounds', '[0].perspective'],
  [[{ perspective: token('spacing.back') }], null, '[0].perspective'],
  [[{ translate: token('colors.ink') }], null, '[0].translate'],
])('the list %j is refused: %s', (value, reason, where) => {
  const refusal = refusalOf(() => transformOf(value));
  expect(refusal.context.resource).toBe('own');
  if (reason != null)
    expect(refusal).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      rule: 'definition.resources',
      context: { reason },
    });
  expect(refusal.message).toContain(where);
});

test('a transform resource gives transform only, and a page writes no list', () => {
  const system = transformOf([{ rotate: '1deg' }]);
  expect(
    refusalOf(() => system.create({ box: { filter: ref('own') } })).code,
  ).toBe('PMS_RESOURCE_KIND');
  expect(
    refusalOf(() => system.create({ box: { transform: [{ rotate: '1deg' }] } }))
      .code,
  ).toMatch(/^PMS_/);
  expect(
    refusalOf(() => system.create({ box: { transform: 'rotate(1deg)' } })).code,
  ).toBe('PMS_FORBIDDEN_VALUE');
});

// ------------------------------------------------------- none, and resets ---

const REDUCED = { base: ref('fade'), reducedMotion: 'none' };
test.each(MODES)('%s: none needs no resource beside one', (styleResolution) => {
  const system = build(
    { resources: { fade: FADE, own: { kind: 'transform', value: ['none'] } } },
    { styleResolution },
  );
  expect(rulesOf(system, { animationName: 'none' })).toEqual([
    '.x{animation-name:none}',
  ]);
  const reduced = rulesOf(system, { animationName: REDUCED });
  expect(reduced).toHaveLength(3);
  expect(reduced[1]).toBe(
    '@media (prefers-reduced-motion: reduce){.x.x{animation-name:none}}',
  );
  expect(
    rulesOf(system, { transform: { base: ref('own'), disabled: 'none' } }),
  ).toEqual(['.x{transform:none}', '.x:disabled{transform:none}']);
});

test('none is one fact of the table, for the author and for the compiler', () => {
  const resources = { fade: FADE };
  const own = build({ resources });
  const written = build({ resources, ...approve('animationName', 'none') });
  const { snapshot } = own;
  expect(snapshot.properties).toBe(written.snapshot.properties);
  expect(
    snapshot.tooling.manifest.properties.byProperty.animationName.values,
  ).toEqual(['none']);
  // What the author wrote stays what the author wrote.
  expect(own.registry.propertyDomains).toEqual({});
  // Without a resource of the kind there is nothing to undo.
  expect(
    build().snapshot.tooling.manifest.properties.byProperty.animationName,
  ).toBeUndefined();
  expect(
    refusalOf(() => build().create({ box: { animationName: 'none' } })),
  ).toMatchObject({
    code: 'PMS_UNSUPPORTED_PROPERTY',
    message: `Property not covered by the profile: animationName. ${HINT}`,
  });
  // An entry of the author is the whole list of literals.
  const wide = build({ resources, ...approve('animationName', 'inherit') });
  expect(rulesOf(wide, { animationName: ref('fade') })).toHaveLength(2);
  expect(
    refusalOf(() => wide.create({ box: { animationName: 'none' } })),
  ).toMatchObject({ code: 'PMS_UNSUPPORTED_PROPERTY' });
});

test('a tuple takes none, and so does an animation resource', () => {
  const system = build({
    resources: {
      fade: FADE,
      still: { kind: 'animation', value: [{ animationName: 'none' }] },
    },
  });
  const [direct] = rulesOf(system, { animation: [{ animationName: 'none' }] });
  expect(direct).toContain('animation-name:none;');
  expect(rulesOf(system, { animation: ref('still') })).toEqual([direct]);
  expect(
    rulesOf(system, {
      animation: {
        base: [
          {
            animationName: ref('fade'),
            animationDuration: token('durations.quick'),
          },
        ],
        reducedMotion: 'none',
      },
    }),
  ).toHaveLength(3);
});

test('a literal name has one sentence in a tuple, in every place', () => {
  const resources = { fade: FADE };
  const style = { animation: [{ animationName: 'spin' }] };
  const sentence = `"spin" is not a value that animationName takes. ${HINT}`;
  const page = refusalOf(() => build({ resources }).create({ box: style }));
  expect(page.message).toBe(sentence);
  for (const css of [
    { base: style },
    { variants: { on: { yes: style } } },
    { slots: ['root'], base: { root: style } },
  ]) {
    const refusal = refusalOf(() =>
      build({ resources, recipes: { box: css } }),
    );
    expect(refusal.rule).toBe(
      'definition.recipes.css.supported-properties.not-admitted',
    );
    expect(refusal.message).toContain(HINT);
    expect(refusal.message).toContain('recipe "box"');
  }
});

test('a private animation admits none for a recipe and names nothing', () => {
  const hidden = { [HIDDEN]: { ...FADE, visibility: 'private' } };
  const system = build({
    resources: hidden,
    recipes: {
      box: {
        base: { animationName: { base: ref(HIDDEN), reducedMotion: 'none' } },
      },
    },
  });
  const outputs = [
    system.renderCss(),
    JSON.stringify(system.snapshot.tooling.manifest),
    compiler.generateDesignSystemDeclarations(system.snapshot),
    compiler.generateDesignSystemModule({ designSystem: system }),
  ];
  for (const text of outputs) expect(text).not.toContain(HIDDEN);
  expect(outputs[0]).toContain('animation-name:none');
  // The page may undo what the recipe set, and cannot select it.
  expect(rulesOf(system, { animationName: 'none' })).toHaveLength(1);
  const [asPrivate, asMissing] = [
    system,
    build({ resources: { fade: FADE } }),
  ].map((built) =>
    refusalOf(() => built.create({ box: { animationName: ref(HIDDEN) } })),
  );
  expect(asPrivate).toEqual(asMissing);
});

test('a private transform appears in no projection, and a refusal does not name it', () => {
  const hidden = {
    [HIDDEN]: {
      kind: 'transform',
      visibility: 'private',
      value: [{ rotate: '1deg' }],
    },
  };
  const system = build({
    resources: hidden,
    recipes: { box: { base: { transform: ref(HIDDEN) } } },
  });
  for (const text of [
    system.renderCss(),
    JSON.stringify(system.snapshot.tooling.manifest),
    compiler.generateDesignSystemDeclarations(system.snapshot),
    compiler.generateDesignSystemModule({ designSystem: system }),
  ])
    expect(text).not.toContain(HIDDEN);
  const refusal = refusalOf(() =>
    build({
      resources: {
        ...hidden,
        shown: {
          kind: 'keyframes',
          value: { to: { transform: ref(HIDDEN) } },
        },
      },
    }),
  );
  expect(refusal.code).toBe('PMS_PRIVATE_RESOURCE');
  expect(JSON.stringify(refusal)).not.toContain(HIDDEN);
});

// ----------------------------------------------------- tuples and records ---

const fieldsOf = (system, property) =>
  Object.keys(
    system.snapshot.properties.descriptors[property].composite.fields,
  );
test('a tuple offers the approved fields and resets the others', () => {
  const both = {
    animationFillMode: { values: ['both'] },
    animationDirection: { values: ['alternate'] },
    transitionBehavior: { values: ['allow-discrete'] },
  };
  const resources = { fade: FADE };
  const plain = build({ resources });
  const wide = build({ resources, propertyDomains: both });
  expect(fieldsOf(build(), 'animation')).toEqual([
    'animationDuration',
    'animationDelay',
    'animationTimingFunction',
    'animationIterationCount',
  ]);
  expect(fieldsOf(plain, 'animation')).toContain('animationName');
  expect(fieldsOf(wide, 'animation')).toEqual([
    ...fieldsOf(plain, 'animation'),
    'animationDirection',
    'animationFillMode',
  ]);
  const value = [
    {
      animationName: ref('fade'),
      animationDuration: token('durations.quick'),
      animationFillMode: 'both',
      animationDirection: 'alternate',
    },
  ];
  const [rule] = rulesOf(wide, { animation: value });
  expect(rule).toContain('animation-direction:alternate;');
  expect(rule).toContain('animation-fill-mode:both;');
  expect(rule).toContain('animation-play-state:initial;');
  // The same longhands are declared, whatever the definition approves.
  const names = (text) =>
    [...text.matchAll(/[{;]([a-z-]+):/g)].map(([, name]) => name).sort();
  const [narrow] = rulesOf(plain, {
    animation: [{ animationName: ref('fade') }],
  });
  expect(names(rule)).toEqual(names(narrow));
  expect(names(rule)).not.toContain('animation-composition');

  expect(
    refusalOf(() =>
      plain.create({ box: { animation: [{ animationFillMode: 'both' }] } }),
    ),
  ).toMatchObject({
    code: 'PMS_UNSUPPORTED_PROPERTY',
    rule: 'supported-properties.not-admitted',
    context: {
      property: 'animationFillMode',
      componentPath: ['0', 'animationFillMode'],
    },
  });
  expect(
    refusalOf(() =>
      wide.create({ box: { animation: [{ animationComposition: 'add' }] } }),
    ),
  ).toMatchObject({
    code: 'PMS_UNSUPPORTED_PROPERTY_FORM',
    message:
      'Invalid animation composite: unknown component animationComposition.',
  });
  expect(
    rulesOf(wide, {
      transition: [
        { transitionProperty: 'all', transitionBehavior: 'allow-discrete' },
      ],
    })[0],
  ).toContain('transition-behavior:allow-discrete');
});

test('a longhand wins over a tuple in either order, and a tuple over a tuple', () => {
  const system = build({
    resources: { fade: FADE },
    propertyDomains: { animationFillMode: { values: ['both', 'none'] } },
  });
  const tuple = [{ animationName: ref('fade'), animationFillMode: 'both' }];
  const count = (a, b) => countOf(system, { a, b }, 'a', 'b');
  expect(count({ animation: tuple }, { animationFillMode: 'none' })).toBe(2);
  expect(count({ animationFillMode: 'none' }, { animation: tuple })).toBe(2);
  const { injected } = system.create({
    box: { animation: tuple, animationFillMode: 'none' },
  });
  const priorityOf = (text) =>
    Object.values(injected).find(({ ltr }) => ltr.includes(text)).priority;
  expect(priorityOf('{animation-fill-mode:none}')).toBeGreaterThan(
    priorityOf('animation-fill-mode:both;'),
  );
  expect(count({ animation: tuple }, { animation: 'none' })).toBe(1);
});

test('transform and the individual properties do not reset each other', () => {
  const system = transformOf([{ rotate: '1deg' }], {
    propertyDomains: {
      translate: { values: ['none', '1px 2px'] },
      rotate: { values: ['none', '3deg'] },
      scale: { values: ['none', 2] },
    },
  });
  const styles = {
    all: {
      transform: ref('own'),
      translate: '1px 2px',
      rotate: '3deg',
      scale: 2,
    },
    noTransform: { transform: 'none' },
    noTranslate: { translate: 'none' },
    removed: { transform: null, scale: null },
  };
  const classes = (...names) => countOf(system, styles, ...names);
  expect(classes('all')).toBe(4);
  expect(classes('all', 'noTransform')).toBe(4);
  expect(classes('all', 'noTransform', 'noTranslate')).toBe(4);
  expect(classes('all', 'removed')).toBe(2);
});

// -------------------------------------------------------------- the frames ---

const frameOf = (to, extra = {}) =>
  build({
    ...extra,
    resources: {
      fade: FADE,
      ...extra.resources,
      own: { kind: 'keyframes', value: { to } },
    },
  });
test.each([
  ['animationName', 'spin'],
  ['animationName', ref('fade')],
  ['animation', [{ animationName: 'spin' }]],
  ['animation', 'none'],
  ['animationDuration', token('durations.quick')],
  ['animationIterationCount', 'infinite'],
  ['animationFillMode', 'both'],
  ['transition', 'none'],
  ['transitionProperty', 'all'],
  ['transitionDuration', token('durations.quick')],
  ['transitionBehavior', 'normal'],
])('a frame refuses %s %j, which CSS ignores there', (property, value) => {
  const refusal = refusalOf(() => frameOf({ [property]: value }));
  expect(refusal).toMatchObject({
    code: 'PMS_INVALID_RESOURCE',
    rule: 'definition.resources',
    context: { resource: 'own', reason: 'keyframe-motion', property },
  });
  expect(refusal.message).toContain(
    `CSS ignores ${property} in a frame. Declare it in the style that uses the animation.`,
  );
  expect(refusal.message).not.toContain('declare it in `resources`');
});

test('a frame refuses them from a declaration set too, and keeps what CSS reads', () => {
  const set = {
    kind: 'declarations',
    value: { transitionDuration: token('durations.quick') },
  };
  expect(
    refusalOf(() => frameOf({ $use: ref('set') }, { resources: { set } })),
  ).toMatchObject({
    context: { reason: 'keyframe-motion', property: 'transitionDuration' },
  });
  const system = frameOf(
    {
      animationTimingFunction: 'steps(3)',
      animationComposition: 'add',
      transform: ref('turn'),
      translate: '1px 2px',
    },
    {
      resources: { turn: { kind: 'transform', value: [{ rotate: '9deg' }] } },
      propertyDomains: {
        animationComposition: { values: ['add'] },
        animationTimingFunction: { values: ['steps(3)'] },
        translate: { values: ['1px 2px'] },
      },
    },
  );
  const frames = rulesOf(system, { animationName: ref('own') }).at(-1);
  expect(frames).toMatch(
    /animation-composition:add;animation-timing-function:steps\(3\);transform:rotate\(9deg\);translate:1px 2px/,
  );
});

test('a frame refuses an easing token, whose variable Chromium ignores there', () => {
  const style = { animationTimingFunction: token('easings.out') };
  const set = { kind: 'declarations', value: style };
  for (const refusal of [
    refusalOf(() => frameOf(style)),
    refusalOf(() => frameOf({ $use: ref('set') }, { resources: { set } })),
  ]) {
    expect(refusal).toMatchObject({
      code: 'PMS_INVALID_RESOURCE',
      context: {
        reason: 'keyframe-easing-token',
        property: 'animationTimingFunction',
      },
    });
    expect(refusal.message).toContain(
      'Approve the easing itself in propertyDomains.animationTimingFunction',
    );
  }
});

// ---------------------------------------------------- the generated module ---

test('a definition that uses none of it has none of it', () => {
  const declarations = compiler.generateDesignSystemDeclarations(
    build().snapshot,
  );
  for (const property of [...OPT_IN, 'animationName'])
    expect(declarations).not.toMatch(new RegExp(`\\b${property}\\b`));
});

test('the types take and refuse what the compiler does', () => {
  const system = build({
    resources: {
      fade: FADE,
      turn: { kind: 'transform', value: [{ rotate: '9deg' }] },
      [HIDDEN]: { ...FADE, visibility: 'private' },
    },
    propertyDomains: {
      animationFillMode: { values: ['both'] },
      translate: { values: ['none', '-50% 0'], tokens: ['spacing'] },
      scale: { values: ['none', 0.95] },
      transitionProperty: { values: ['none', 'opacity, transform'] },
    },
  });
  // `t` gives a reference to a token, or its spelling in the source.
  const acceptedWith = (t) => [
    { animationName: 'none' },
    { animationName: { base: ref('fade'), reducedMotion: 'none' } },
    {
      animation: [{ animationName: ref('fade'), animationFillMode: 'both' }],
    },
    { animation: [{ animationName: 'none' }] },
    { transform: { base: ref('turn'), disabled: 'none' } },
    {
      translate: {
        base: t('spacing.sm'),
        hover: '-50% 0',
        disabled: 'none',
      },
    },
    { scale: 0.95 },
    {
      transition: [
        {
          transitionProperty: 'opacity, transform',
          transitionDuration: t('durations.quick'),
        },
      ],
    },
  ];
  const refused = [
    { animationName: 'spin' },
    { animationName: ref(HIDDEN) },
    { animationName: ref('turn') },
    { animation: [{ animationName: 'spin' }] },
    { animation: [{ animationDirection: 'reverse' }] },
    { transform: ref('fade') },
    { transform: 'rotate(9deg)' },
    { translate: '1px' },
    { scale: 1 },
    { rotate: 'none' },
    { transitionProperty: 'opacity' },
  ];
  const write = (style) =>
    `create({ root: ${JSON.stringify(style).replace(/\{"token":("[\w.]+")\}/g, 'token($1)')} });`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-motion-types-'));
  try {
    fs.symlinkSync(
      path.resolve(__dirname, '../../../../node_modules'),
      path.join(dir, 'node_modules'),
      'dir',
    );
    fs.writeFileSync(
      path.join(dir, 'design.d.ts'),
      compiler.generateDesignSystemDeclarations(system.snapshot),
    );
    fs.writeFileSync(
      path.join(dir, 'use.ts'),
      [
        "import { create, token } from './design';",
        ...acceptedWith((id) => ({ token: id })).map(write),
        ...refused.flatMap((style) => [
          '// @ts-expect-error the compiler refuses it',
          write(style),
        ]),
      ].join('\n'),
    );
    const checked = spawnSync(
      process.execPath,
      [
        require.resolve('typescript/bin/tsc'),
        '--noEmit',
        '--strict',
        '--module',
        'nodenext',
        '--target',
        'es2022',
        path.join(dir, 'use.ts'),
      ],
      { encoding: 'utf8' },
    );
    expect([checked.stdout, checked.status]).toEqual(['', 0]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // The same styles, read by the compiler.
  for (const style of acceptedWith(token)) system.create({ root: style });
  for (const style of refused)
    expect(refusalOf(() => system.create({ root: style })).code).toMatch(
      /^PMS_/,
    );
});

// ------------------------------------------------------------- the targets ---

test('the default targets run them all but transitionBehavior', () => {
  const resolution = compiler.targets.resolveTargets().record;
  const featuresOf = (property, value) => {
    const system = build(approve(property, value));
    const { errors } = compiler.targets.evaluateTargets({
      resolution,
      sources: Object.values(
        system.create({ box: { [property]: value } }).injected,
      ).map(({ ltr, generatedResets }) => ({
        owner: { role: 'page', file: 'page.js' },
        css: ltr,
        generatedResets,
      })),
    });
    return errors.map(({ context }) => context.feature).sort();
  };
  for (const [property, value] of ACCEPTED)
    expect([property, value, featuresOf(property, value)]).toEqual([
      property,
      value,
      property === 'transitionBehavior'
        ? [
            'property:transition-behavior',
            'value:transition-behavior/allow-discrete',
          ]
        : [],
    ]);
  // A tuple resets it, which asks nothing of a browser without it.
  const { injected } = build().create({
    box: { transition: [{ transitionProperty: 'all' }] },
  });
  const [{ ltr, generatedResets }] = Object.values(injected);
  expect(ltr).toContain('transition-behavior:initial');
  expect(generatedResets).toContain('transition-behavior');
});
