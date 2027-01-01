/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-13.4 (#81): one case for each value, condition, function, unit and
// resource that a definition can have and that the default targets admit. A case
// has the CSS that the compiler gives, and the same request as an author writes
// it. `qualify-engines.mjs` compares both in each engine.
//
// The values come from the property catalog of the compiler, and the outcomes
// from its catalog of targets. The names and the text of the plain CSS are
// written here.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const kebab = (key) =>
  key
    .replace(/^Webkit/, '-webkit')
    .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const COLORS = {
  color: '#0b5fff',
  'rgb_hexadecimal_notation alpha': '#0b5fff80',
  'named-color': 'rebeccapurple',
  transparent: 'transparent',
  currentcolor: 'currentColor',
  'system-color': 'CanvasText',
  rgb: 'rgb(12 34 56 / 0.5)',
  rgba: 'rgba(12, 34, 56, 0.5)',
  hsl: 'hsl(210 60% 40%)',
  hsla: 'hsla(210, 60%, 40%, 0.5)',
  hwb: 'hwb(210 20% 30%)',
  lab: 'lab(50% 40 -20)',
  lch: 'lch(50% 60 210)',
  oklab: 'oklab(0.6 0.1 -0.1)',
  oklch: 'oklch(0.6 0.15 210)',
  'color()': 'color(display-p3 0.2 0.5 0.9)',
  'color-mix': 'color-mix(in oklab, #ff0000 30%, #0000ff)',
  'light-dark': 'light-dark(#112233, #ddeeff)',
};
const UNITS =
  'px cm mm in pt pc Q em rem ex ch cap ic lh rlh vw vh vi vb vmin vmax svw svh dvw dvh lvw lvh cqw cqh cqi cqb cqmin cqmax';
const LENGTHS = {
  ...Object.fromEntries(UNITS.split(' ').map((unit) => [unit, `2.5${unit}`])),
  percentage: '12.5%',
  calc: 'calc(100% - 13px)',
  'calc nested': 'calc((1em + 3px) * 2)',
  min: 'min(40px, 10%)',
  max: 'max(4px, 3%)',
  clamp: 'clamp(4px, 5%, 90px)',
};
const EASINGS = {
  keyword: 'ease-in-out',
  'cubic-bezier': 'cubic-bezier(0.2, 0, 0, 1.4)',
  steps: 'steps(3, jump-end)',
  linear: 'linear(0, 0.4 30%, 1)',
};

// One value of each property that has a grammar and no literal in the catalog.
const SAMPLES = {
  transitionDuration: '150ms',
  transitionDelay: '0.2s',
  animationDuration: '150ms',
  animationDelay: '0.2s',
  order: 2,
  orphans: 3,
  widows: 3,
  gridRowStart: 2,
  gridRowEnd: 'span 2',
  gridColumnStart: 2,
  gridColumnEnd: 'span 2',
  gridRow: '2 / 4',
  gridColumn: '1 / -1',
  textIndent: '2em',
  outlineOffset: '2px',
  borderSpacing: '4px',
  borderImageSlice: 30,
  borderImageOutset: '2px',
  objectPosition: '20% 30%',
  shapeMargin: '4px',
  shapeImageThreshold: 0.5,
  fillOpacity: 0.5,
  strokeOpacity: 0.5,
  strokeWidth: '2px',
  strokeDashoffset: '3px',
  strokeMiterlimit: 6,
  transformOrigin: '20% 30%',
  perspectiveOrigin: '20% 30%',
  tabSize: 4,
  textEmphasisPosition: 'under right',
  zoom: 1.5,
  containIntrinsicSize: 'auto 60px',
  containIntrinsicWidth: '70px',
  containIntrinsicHeight: 'auto 20px',
  containIntrinsicInlineSize: '90px',
  containIntrinsicBlockSize: '35px',
  page: 'cover',
  WebkitTextStrokeWidth: '3px',
  WebkitTextStroke: '2px',
  fontSizeAdjust: 0.4,
  textBoxEdge: 'cap alphabetic',
  textBox: 'trim-both cap alphabetic',
  cx: '10px',
  cy: '12px',
  x: '7px',
  y: '9px',
  r: '14px',
  rx: '4px',
  ry: '6px',
  baselineShift: '5px',
  floodOpacity: 0.4,
  stopOpacity: 0.4,
  willChange: 'opacity, transform',
  ...Object.fromEntries(
    ' Top Right Bottom Left Block BlockStart BlockEnd Inline InlineStart InlineEnd'
      .split(' ')
      .map((side) => [`scrollMargin${side}`, '4px']),
  ),
};

const SELECTORS = [
  ...'active any-link autofill checked default defined disabled empty enabled first-child first-of-type focus focus-visible focus-within fullscreen hover in-range indeterminate invalid last-child last-of-type link modal only-child only-of-type open optional out-of-range placeholder-shown popover-open read-only read-write required root target user-invalid user-valid valid visited'
    .split(' ')
    .map((name) => `:${name}`),
  ':dir(rtl)',
  ':lang(fr)',
  ':lang(fr, de)',
  ':has(:checked)',
  ':has(> i)',
  ':is(:disabled, [data-on])',
  ':where([data-on])',
  ':not([data-on])',
  ':not(:first-child, [data-on])',
  ':nth-child(2n + 1)',
  ':nth-child(2 of [data-on])',
  ':nth-last-child(2n)',
  ':nth-of-type(2)',
  ':nth-last-of-type(2)',
  '[data-on]',
  '[data-on="yes"]',
  '[data-on="YES" i]',
  '[data-on^="y"]',
  '[dir="rtl"] &',
  '::before',
  '::after',
  '::marker',
  '::placeholder',
  '::selection',
  '::backdrop',
  '::first-line',
  '::first-letter',
  '::file-selector-button',
  '::details-content',
  ':hover::before',
];
const MEDIA = {
  orientation: 'portrait landscape',
  'any-hover': 'none hover',
  hover: 'none hover',
  'any-pointer': 'none coarse fine',
  pointer: 'none coarse fine',
  update: 'none slow fast',
  scripting: 'none enabled',
  'display-mode': 'browser standalone fullscreen',
  'color-gamut': 'srgb p3 rec2020',
  'dynamic-range': 'standard high',
  'prefers-color-scheme': 'light dark',
  'prefers-reduced-motion': 'no-preference reduce',
  'prefers-reduced-transparency': 'no-preference reduce',
  'prefers-reduced-data': 'no-preference reduce',
  'prefers-contrast': 'no-preference more less',
  'inverted-colors': 'none inverted',
  'forced-colors': 'none active',
};
const AT_RULES = [
  ...Object.entries(MEDIA).flatMap(([name, values]) =>
    values.split(' ').map((value) => `@media (${name}: ${value})`),
  ),
  '@media print',
  '@media (min-width: 30rem)',
  '@media (width >= 480px)',
  '@media (400px <= width <= 2000px)',
  '@media (max-height: 100px)',
  '@media (min-aspect-ratio: 1/1)',
  '@media (min-resolution: 1dppx)',
  '@media (min-resolution: 90dpi)',
  '@media (min-color: 4)',
  '@media (monochrome: 0)',
  '@media (min-width: 30rem) and (hover: hover)',
  '@media (min-width: 9000px) or (max-width: 8000px)',
  '@media not (min-width: 9000px)',
  '@supports (display: grid)',
  '@supports not (display: grid)',
  '@supports (color: light-dark(red, red))',
  '@supports selector(:has(a))',
  '@container (min-width: 100px)',
  '@container (width > 9000px)',
  '@container box (min-width: 100px)',
  '@container (orientation: landscape)',
  '@container style(--on: yes)',
  '@container scroll-state(stuck: top)',
  '@starting-style',
];

/** Resources: `[feature, kind, value, property, plain CSS, other domains]`. */
const resources = (token) => {
  const ink = token('colors.ink');
  const INK = '#0b5fff';
  const back = token('colors.back');
  const BACK = '#ffcc00';
  const stops = [ink, { color: back, at: '60%' }];
  const STOPS = `${INK}, ${BACK} 60%`;
  const gradient = (name, value, css) => [
    name,
    'background',
    [{ image: { colors: stops, ...value } }],
    'background',
    `background: ${css}`,
  ];
  const one = (kind, property, name, value, css) => [
    name,
    kind,
    value,
    property,
    `${kebab(property)}: ${css}`,
  ];
  return [
    gradient(
      'linear-gradient',
      { type: 'linear', direction: 'to top left' },
      `linear-gradient(to top left, ${STOPS})`,
    ),
    gradient(
      'repeating-linear-gradient',
      { type: 'linear', repeating: true, direction: '35deg' },
      `repeating-linear-gradient(35deg, ${STOPS})`,
    ),
    gradient(
      'radial-gradient',
      { type: 'radial', shape: 'circle', extent: 'closest-side' },
      `radial-gradient(circle closest-side, ${STOPS})`,
    ),
    gradient(
      'repeating-radial-gradient',
      { type: 'radial', repeating: true },
      `repeating-radial-gradient(${STOPS})`,
    ),
    gradient(
      'conic-gradient',
      { type: 'conic', from: '0.25turn' },
      `conic-gradient(from 0.25turn, ${STOPS})`,
    ),
    gradient(
      'repeating-conic-gradient',
      { type: 'conic', repeating: true },
      `repeating-conic-gradient(${STOPS})`,
    ),
    one(
      'mask',
      'mask',
      'mask',
      [
        {
          image: { colors: stops, direction: 'to right' },
          size: { width: '11px', height: '40%' },
          repeat: 'no-repeat',
        },
      ],
      `linear-gradient(to right, ${STOPS}) 0% 0% / 11px 40% no-repeat`,
    ),
    [
      'mask-composite',
      'mask',
      [
        { image: { colors: stops }, composite: 'subtract' },
        { image: { colors: [back, ink] } },
      ],
      'mask',
      `mask-image: linear-gradient(${STOPS}), linear-gradient(${BACK}, ${INK}); mask-composite: subtract, add`,
    ],
    ...[
      ['blur', '1.5px'],
      ['brightness', 1.4],
      ['contrast', 0.5],
      ['saturate', 1.8],
      ['grayscale', 0.4],
      ['invert', '30%'],
      ['opacity', 0.35],
      ['sepia', 0.7],
      ['hueRotate', '70deg'],
    ].map(([name, value]) =>
      one(
        'filter',
        'filter',
        `filter ${name}`,
        [{ [name]: value }],
        `${kebab(name)}(${value})`,
      ),
    ),
    one(
      'filter',
      'filter',
      'filter drop-shadow',
      [{ dropShadow: { x: token('spacing.s'), y: 0, color: ink } }],
      `drop-shadow(4px 0 0px ${INK})`,
    ),
    one(
      'filter',
      'backdropFilter',
      'backdrop-filter',
      [{ blur: '8px' }, { saturate: 1.8 }],
      'blur(8px) saturate(1.8)',
    ),
    ...[
      ['translate', { translateX: token('spacing.s') }, 'translateX(4px)'],
      ['translateY', { translateY: '-50%' }, 'translateY(-50%)'],
      ['scale', { scale: 0.98 }, 'scale(0.98)'],
      ['scaleX', { scaleX: -1 }, 'scaleX(-1)'],
      ['rotate', { rotate: '1deg' }, 'rotate(1deg)'],
      ['rotateX', { rotateX: '0.1turn' }, 'rotateX(0.1turn)'],
      ['rotateY', { rotateY: '20deg' }, 'rotateY(20deg)'],
      ['skewX', { skewX: '3deg' }, 'skewX(3deg)'],
      ['perspective', { perspective: '300px' }, 'perspective(300px)'],
    ].map(([name, value, css]) =>
      one('transform', 'transform', `transform ${name}`, [value], css),
    ),
    one(
      'shadow',
      'boxShadow',
      'box-shadow',
      [{ x: 0, y: token('spacing.s'), color: ink, inset: true }],
      `inset 0 4px 0 ${INK}`,
    ),
    one(
      'shadow',
      'textShadow',
      'text-shadow',
      [{ x: 0, y: token('spacing.s'), color: ink }],
      `0 4px 0 ${INK}`,
    ),
    one(
      'tracks',
      'gridTemplateColumns',
      'minmax',
      ['40px', { min: 0, max: '1fr' }],
      '40px minmax(0, 1fr)',
    ),
    one(
      'tracks',
      'gridTemplateColumns',
      'repeat auto-fill',
      [{ repeat: 'auto-fill', tracks: ['30px'] }],
      'repeat(auto-fill, 30px)',
    ),
    one(
      'tracks',
      'gridTemplateColumns',
      'fit-content',
      [{ fitContent: '50px' }, 'auto'],
      'fit-content(50px) auto',
    ),
    one(
      'areas',
      'gridTemplateAreas',
      'grid-template-areas',
      [
        ['nav', 'main'],
        ['nav', '.'],
      ],
      '"nav main" "nav ."',
    ),
    one(
      'quotes',
      'quotes',
      'quotes',
      [
        ['«', '»'],
        ['“', '”'],
      ],
      '"«" "»" "“" "”"',
    ),
    ...[
      ['inset', ['4px', '10%', 0, '1em'], 'inset(4px 10% 0 1em)'],
      ['circle', '40%', 'circle(40%)'],
      ['ellipse', ['40%', '20px'], 'ellipse(40% 20px)'],
      [
        'polygon',
        [
          [0, 0],
          ['100%', 0],
          ['50%', '100%'],
        ],
        'polygon(0 0, 100% 0, 50% 100%)',
      ],
    ].map(([name, value, css]) =>
      one('clipShape', 'clipPath', name, [{ [name]: value }], css),
    ),
    one(
      'floatShape',
      'shapeOutside',
      'shape-outside',
      [{ circle: '50%', box: 'margin-box' }],
      'circle(50%) margin-box',
    ),
    one('dashArray', 'strokeDasharray', 'dashes', [1, 4], '1, 4'),
    one(
      'scrollbarColors',
      'scrollbarColor',
      'scrollbar-color',
      [{ thumb: ink, track: back }],
      `${INK} ${BACK}`,
    ),
    one('hyphen', 'hyphenateCharacter', 'hyphen', ['\u00b7'], '"\u00b7"'),
    ...['marker', 'markerStart', 'markerMid', 'markerEnd'].map((property) =>
      one(
        'svgMarker',
        property,
        `svg ${kebab(property)}`,
        [{ id: 'arrow' }],
        'url("#arrow")',
      ),
    ),
  ];
};

// What `docs/reference/property-values.md` gives for one value.
const DOCUMENTED = {
  'text-overflow: ellipsis':
    'overflow: hidden; white-space: nowrap; text-overflow: ellipsis',
  // It undoes `ellipsis`.
  'text-overflow: clip':
    'overflow: revert; white-space: revert; text-overflow: clip',
};
// Safari has no other name for these, or had none.
const PREFIXED = /^(user-select|backdrop-filter): /;
const authored = (declaration) =>
  DOCUMENTED[declaration] ??
  (PREFIXED.test(declaration)
    ? `-webkit-${declaration}; ${declaration}`
    : declaration);

// A width is 0 without its style.
const CONTEXT = {
  ...Object.fromEntries(
    ' -top -right -bottom -left -block -block-start -block-end -inline -inline-start -inline-end'
      .split(' ')
      .map((side) => [`border${side}-width`, `border${side}-style: solid`]),
  ),
  'outline-width': 'outline-style: solid',
  'column-rule-width': 'column-rule-style: solid',
};
// Each property knows one of these. An engine drops the others.
const OTHERS = [
  '1px',
  '2',
  'red',
  '1px 1px',
  'red red',
  '1deg',
  'other',
  '"abcd"',
  '"abcd" 2',
  'url("#other")',
  'circle(1px)',
  'slashed-zero',
  'ruby',
];
/** What the element can have before the class of a case, in the order to try. */
const before = (property, values = []) => [
  CONTEXT[property] ?? '',
  ...[...values, ...OTHERS].map(
    (value) =>
      `${CONTEXT[property] ?? ''}; ${authored(`${property}: ${value}`)}`,
  ),
];

// The compiler writes this one after the class, with the same meaning. The
// values show that, and the text has to be this one.
const COMPILED = { '[dir="rtl"] &': ':is([dir="rtl"] *)' };

/** What a definition cannot have, and no document claims. */
export const REFUSED = [
  ':modal',
  '::details-content',
  '@supports (color: light-dark(red, red))',
  '@starting-style',
];

const BASE = {
  systemId: 'engines@1',
  tokens: {
    colors: { ink: { value: '#0b5fff' }, back: { value: '#ffcc00' } },
    spacing: { s: { value: '4px' } },
  },
};

const messageOf = (error) =>
  (error.diagnostics ?? [error])
    .map(({ message }) => message)
    .join(' ')
    .slice(0, 160);

/**
 * `{ cases, refused, notAdmitted, resolution }`. A case is `{ id, admitted,
 * features, className, css, lost, plain, compiled, without }`. `plain` is a
 * function of a class name. `compiled` is too, for a rule that the compiler
 * writes with another text. `lost` is `css` without the rule that the case is
 * about. The element has one of the declarations of `without` before the class
 * of the case: another value, so that the loss of the initial value is seen too.
 * `refused` is what a definition cannot have, `notAdmitted` what the targets
 * refuse, or do not know, by feature.
 */
export function engineCases(profile = 'pandamstyle:default@1') {
  const compiler = require('../../.pms-test-support/compiler-inspection.cjs');
  const { targets, token } = compiler;
  const { record: resolution } = targets.resolveTargets({
    profiles: [profile],
  });
  const cases = [];
  const refused = [];
  const notAdmitted = new Map();

  // One system approves each literal value: a pattern needs several of them.
  const literals = compiler
    .descriptorKeys()
    .map((key) => {
      const { standard, status } = compiler.descriptorOf(key);
      const values = Object.hasOwn(SAMPLES, key)
        ? [SAMPLES[key]]
        : status === 'platform' && !profile.startsWith('pandamstyle:electron')
          ? []
          : (standard?.values ?? []);
      return [key, { values, tokens: standard?.tokens ?? [] }];
    })
    .filter(([, { values }]) => values.length > 0);
  const everyValue = compiler.buildDesignSystem(
    {
      ...BASE,
      propertyDomains: Object.fromEntries(
        literals.map(([key, own]) => {
          const tokens = own.tokens.filter((name) =>
            Object.hasOwn(BASE.tokens, name),
          );
          return [
            key,
            { values: [...own.values], ...(tokens[0] && { tokens }) },
          ];
        }),
      ),
    },
    {},
    { targets: resolution },
  );
  const tokensOnly = everyValue.renderCss();

  const rules = (system, style) => {
    const sheet = system.create({ a: style });
    const css = compiler.processStylexRules(
      Object.entries(sheet.injected).map(([key, rule]) => [
        key,
        rule,
        rule.priority,
      ]),
      { useLayers: false },
    );
    return { sheet, text: targets.applyTransforms(css) };
  };
  const add = (
    id,
    definition,
    style,
    plain,
    { kept, without = [''], compiled } = {},
  ) => {
    let system = definition === null ? everyValue : null;
    let sheet;
    let text;
    let lost;
    let variables;
    try {
      system ??= compiler.buildDesignSystem({ ...BASE, ...definition });
      // Before `create`: the tokens and the resources, and no style.
      variables = definition === null ? tokensOnly : system.renderCss();
      ({ sheet, text } = rules(system, style));
      lost = kept ? rules(system, kept).text : '';
    } catch (error) {
      refused.push({ id, message: messageOf(error) });
      return;
    }
    const features = [];
    for (const { record } of [
      ...targets.featuresOfCss(text),
      ...targets.featuresOfCss(plain('x')),
    ]) {
      const [{ state }] = targets.profileOutcomes(record, resolution);
      if (!features.some(({ feature }) => feature === record.feature))
        features.push({ feature: record.feature, state });
    }
    const missing = features.filter(
      ({ state }) => state === 'incompatible' || state === 'unknown',
    );
    for (const { feature, state } of missing) notAdmitted.set(feature, state);
    cases.push({
      id,
      // Whether the targets take it. The rest is compared too.
      admitted: missing.length === 0,
      features: features.map(({ feature }) => feature),
      className: system.props(sheet.compiled.a).className ?? '',
      css: `${variables}\n${text}`,
      lost: `${variables}\n${lost}`,
      plain,
      compiled,
      without,
    });
  };

  // Each literal value of the catalog of properties.
  for (const [key, own] of literals)
    for (const value of own.values)
      add(
        `${kebab(key)}: ${value}`,
        null,
        { [key]: value },
        (name) => `.${name} { ${authored(`${kebab(key)}: ${value}`)} }`,
        {
          without: before(
            kebab(key),
            own.values.filter((other) => other !== value),
          ),
        },
      );

  // Each function and unit, as the value of a token.
  const values = (category, list, key) => {
    for (const [name, value] of Object.entries(list))
      add(
        `${category} ${name}`,
        {
          tokens: {
            ...BASE.tokens,
            [category]: { ...BASE.tokens[category], v: { value } },
          },
          propertyDomains: { [key]: { tokens: [category] } },
        },
        { [key]: token(`${category}.v`) },
        (own) => `.${own} { ${kebab(key)}: ${value} }`,
        { without: before(kebab(key)) },
      );
  };
  values('colors', COLORS, 'backgroundColor');
  values('spacing', LENGTHS, 'marginTop');
  values('sizes', LENGTHS, 'width');
  values('easings', EASINGS, 'transitionTimingFunction');

  // Each condition.
  for (const condition of [...SELECTORS, ...AT_RULES]) {
    const atRule = condition.startsWith('@');
    add(
      condition,
      { conditions: { when: condition } },
      { color: { base: token('colors.ink'), when: token('colors.back') } },
      (name) => {
        const base = `.${name} { color: #0b5fff }`;
        const own = 'color: #ffcc00';
        if (atRule) return `${base} ${condition} { .${name} { ${own} } }`;
        const selector = condition.includes('&')
          ? condition.replace('&', `.${name}`)
          : `.${name}${condition}`;
        return `${base} ${selector} { ${own} }`;
      },
      {
        kept: { color: token('colors.ink') },
        compiled:
          COMPILED[condition] &&
          ((name) =>
            `.${name} {} .${name}${COMPILED[condition]} { color: #ffcc00 }`),
      },
    );
  }

  for (const [name, kind, value, key, css] of resources(token))
    add(
      `${kind}: ${name}`,
      { resources: { r: { kind, value } } },
      { [key]: ['$resource', 'r'] },
      (own) => `.${own} { ${authored(css)} }`,
    );

  return { cases, refused, notAdmitted, resolution };
}
