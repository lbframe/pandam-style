/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a new fact gives to the conformance check (CE-12.1). The rules are in
 * `docs/architecture/generated-projections.md`; this file holds the data that no
 * registration can tell: one value of each category of tokens and of each kind
 * of resource, and the differences between the surfaces that are intended.
 */

'use strict';

const { loadCompiler } = require('./session-helpers');

const { token } = loadCompiler();
const ref = (name) => ['$resource', name];
/** The one origin that the definitions of the check can load from. */
const ORIGIN = 'https://cdn.example.com';

/** One value that every row of the category can take. */
const CATEGORY_SAMPLES = {
  colors: '#123456',
  spacing: '4px',
  sizes: '40px',
  opacities: '0.5',
  zIndices: '2',
  borderWidths: '2px',
  ratios: '16 / 9',
  transforms: 'translateY(1px)',
  filters: 'blur(2px)',
  radii: '6px',
  shadows: '0 1px 2px #123456',
  fontFamilies: 'serif',
  fontSizes: '20px',
  fontWeights: '600',
  lineHeights: '1.5',
  letterSpacings: '1px',
  durations: '150ms',
  easings: 'ease-out',
};

/** One value of each kind. `name` is the resource that holds the example. */
const KIND_EXAMPLES = {
  shadow: [{ x: 0, y: token('spacing.a'), color: token('colors.a') }],
  gradient: [
    { direction: 'to left', colors: [token('colors.a'), token('colors.b')] },
  ],
  border: [
    {
      borderWidth: token('borderWidths.a'),
      borderStyle: 'solid',
      borderColor: token('colors.a'),
    },
  ],
  font: [
    { fontFamily: token('fontFamilies.a'), fontSize: token('fontSizes.a') },
  ],
  animation: [
    {
      animationDuration: token('durations.a'),
      animationName: ref('keyframesOne'),
    },
  ],
  declarations: { opacity: 0.5 },
  keyframes: { to: { opacity: 0.5 } },
  background: [{ color: token('colors.a') }],
  mask: [{ image: { colors: [token('colors.a'), token('colors.b')] } }],
  filter: [{ blur: '4px' }],
  transform: [{ translateX: '4px' }],
  tracks: [{ names: ['line'] }, 'auto'],
  autoTracks: ['auto'],
  // The name is also one of a property: one literal serves both grammars.
  areas: [['opacity']],
  clipShape: [{ circle: 'closest-side' }],
  floatShape: [{ circle: 'closest-side' }],
  dashArray: [1, 2],
  global: { elements: ['a'], style: { opacity: 0.5 } },
  fontFace: { family: 'Probe', faces: [{ src: [{ local: 'Probe' }] }] },
  counterStyle: { system: 'cyclic', symbols: ['-'] },
  asset: { url: `${ORIGIN}/one.png` },
  variable: { name: '--host-font', type: 'fontFamily' },
  fontFeatures: [['ss01', 1]],
  fontVariations: [['GRAD', 88]],
  quotes: [['<<', '>>']],
  counter: { start: 1, step: 2 },
  counterGroup: [{ counter: ref('counterOne'), value: 3 }],
  content: ['a', { counter: ref('counterOne') }],
  hyphen: ['-'],
  svgMarker: [{ id: 'arrow' }],
  scrollbarColors: [{ thumb: token('colors.a'), track: token('colors.b') }],
};

/** `[kind, value]`: the other shapes of a kind, one for each form of a member. */
const OTHER_EXAMPLES = [
  ['asset', { file: './images/one.png' }],
  ['asset', { file: 'one.svg', svg: true }],
  [
    'fontFace',
    {
      family: 'Files',
      faces: [
        {
          src: [
            { local: 'Files' },
            { file: 'one.woff2' },
            { url: `${ORIGIN}/one.woff2` },
          ],
          weight: [100, 900],
          stretch: [75, 125],
          style: 'oblique',
          display: 'swap',
          unicodeRange: ['U+0-FF'],
        },
        { src: [{ file: 'one.otf' }], weight: 950, stretch: 150 },
      ],
    },
  ],
  ['background', [{ image: ref('assetOne'), size: 'cover' }]],
  ['background', [{ image: ref('gradientOne') }]],
  ['mask', [{ image: ref('assetOne') }]],
  ['counter', {}],
  ['counterGroup', [ref('counterOne')]],
  [
    'content',
    [
      {
        counters: ref('counterOne'),
        separator: '.',
        style: ref('counterStyleOne'),
      },
      { counter: ref('counterOne'), style: 'decimal' },
      { quote: 'open' },
      { attr: 'title' },
      { image: ref('assetOne') },
      { alt: '' },
    ],
  ],
];

/**
 * The differences that are intended, one line each. A difference that no line
 * matches fails the test, and so does a line that matches none. `surface` is
 * `types` or `manifest`, `side` is what it does beside the compiler.
 */
const DIFFERENCES = [
  {
    surface: 'manifest',
    side: 'narrower',
    label: 'structure',
    rule: null,
    reason:
      'The manifest names a resource and its properties. The layers that a page can write are in the types and in the SDK: a list of them here would be a new schema without a reader.',
  },
];

/**
 * The same for the calls of `patterns` and `recipes`. `problems` are those that
 * the refusal of the compiler names.
 */
const CALL_DIFFERENCES = [
  {
    surface: 'types',
    side: 'wider',
    of: 'patterns',
    problems: ['conflicting-base-entries', 'empty-condition-map'],
    reason:
      'A parameter takes `PmsResponsive`, which a page also writes by name: a map whose arms are optional has the type of an empty one.',
  },
];

module.exports = {
  CALL_DIFFERENCES,
  CATEGORY_SAMPLES,
  DIFFERENCES,
  KIND_EXAMPLES,
  ORIGIN,
  OTHER_EXAMPLES,
};
