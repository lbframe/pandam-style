/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - canonical property descriptors (CE-02).
 *
 * The only property authority of the compiler. One record per property the
 * compiler describes:
 *
 *   key, css      authoring key (camelCase) and emitted CSS name
 *   aliases       refused historical spellings with this canonical replacement
 *   status        'standard' | 'platform'
 *   platform      CE-01.1 platform id of a platform extension, else null
 *   grammar       CSS value definition, transcribed from the specification
 *                 (narrowed where policy says so: `opacity`, `flex`). Its
 *                 closed subset (policy/grammar.js) decides which keywords
 *                 and numeric literals an author may approve
 *   scalar        CE-02.2: { constraints, count } a numeric token value must
 *                 satisfy on this row, per whitespace-separated component;
 *                 null on rows whose token categories carry no number.
 *                 `keywords` (size rows) or `identifiers`, when present, are
 *                 the identifiers a token value may hold on this row;
 *                 `without` names the parts of a shadow that it may not
 *   opaqueValues  CE-02.2: the reviewed `standard` values that only an
 *                 opaque grammar branch matches (exact strings)
 *   contexts      applicable contexts; 'element' only until CE-07
 *   standard      the maximum domain a design system may approve
 *   default       the domain admitted without an override: Alpha 1's
 *   form          'longhand' | 'shorthand' | 'rejected-composite'
 *   longhands     CSS longhands a shorthand sets (parity-tested against the
 *                 engine expansion)
 *   family        CE-00.1 registry family
 *   conflicts     derived: shorthand rows that set or reset this row
 *   composite     optional closed tuple or component record and its resets, or
 *                 the bundle of declarations a value needs (CE-06.1)
 *   direction     { axis: 'inline' | 'block', side: 'start' | 'end' | null }
 *                 | { corner } (logical) | { physical } | null
 *   targetFeature target feature key of the emitted property
 *
 * A domain has three members: `values` (finite literal values; numeric 0 is
 * the same value as '0'), `tokens` (token categories) and `resources`
 * (resource kinds, empty until CE-03). Every domain is finite: CE-02.2
 * replaced the four Alpha 1 continuous ranges (`opacity`, `flex`, `flexGrow`,
 * `flexShrink`) with finite default values. `standard` also carries
 * `numeric`, the numeric constraints compiled from the grammar, which decide
 * the numeric literals an author may approve.
 *
 * Platform-extension rows are recognition-only in CE-02.1: they have no
 * domain and every use is rejected. A standard row with an empty `default` is
 * opt-in (CE-04.1): it has no domain until a design system approves one.
 *
 * The catalog is a private Map. Only `descriptorOf` and `descriptorKeys` reach
 * it, and only modules under design-system/policy/ import them: every other
 * module reads the effective rows of a design system (policy/domains.js).
 */

import { createHash } from 'crypto';
import { compileGrammar } from './grammar';
import { TEXT_ROWS } from './text-domains';
import {
  EXTRA_SIZE_PROPERTIES,
  scalarTokenCategory,
} from './scalar-token-bindings';
import {
  BORDER_SIDES,
  COMPOSITE_ALIASES,
  compositeForm,
  compositeMembers,
  resourceKinds,
} from './composite-forms';
import { LAYOUT_ROWS } from './layout-domains';
import { GRID_ROWS } from './grid-domains';
import { SURFACE_ROWS } from './surface-domains';
import { INTERACTION_ROWS } from './interaction-domains';
import { MEDIA_ROWS } from './media-domains';
import { EFFECT_ROWS } from './effect-domains';
import { MOTION_ROWS } from './motion-domains';
import { TYPOGRAPHY_ROWS } from './typography-domains';

export const CATALOG_VERSION = 10;

/**
 * The fields of an effective row (the snapshot's `properties.descriptors`)
 * that count toward compilation identity. Policy, types and diagnostics read
 * only these; anything a later change adds to a row (such as AG-03.1 `meta`)
 * is neither read nor hashed.
 */
export const ENFORCED_FIELDS = Object.freeze([
  'key',
  'css',
  'aliases',
  'status',
  'platform',
  'grammar',
  'contexts',
  'domain',
  'origin',
  'form',
  'longhands',
  'family',
  'conflicts',
  'composite',
  'direction',
  'targetFeature',
]);

/** The fields of a catalog row: the effective fields' sources. */
const CATALOG_FIELDS = Object.freeze([
  'key',
  'css',
  'aliases',
  'status',
  'platform',
  'grammar',
  'contexts',
  'standard',
  'default',
  'scalar',
  'opaqueValues',
  'form',
  'longhands',
  'family',
  'conflicts',
  'composite',
  'direction',
  'targetFeature',
]);

// Grammar texts repeat across longhands, including the numeric constraints
// of their token categories. Only compiler-owned texts enter this table.
const grammars = new Map();
function catalogGrammar(text) {
  let grammar = grammars.get(text);
  if (grammar == null) {
    grammar = compileGrammar(text);
    grammars.set(text, grammar);
  }
  return grammar;
}

const ELEMENT = Object.freeze(['element']);
const NONE = Object.freeze([]);

const kebab = (key) =>
  key
    .replace(/^(Webkit|Moz)/, (m) => `-${m.toLowerCase()}`)
    .replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

function domain({ values = NONE, tokens = NONE } = {}) {
  return { values: [...values], tokens: [...tokens], resources: [] };
}

/**
 * The numeric constraint a token value must satisfy on a row, per component,
 * and the number of whitespace-separated components the row accepts (CSS Box
 * 4 and CSS Logical 1 shorthand forms). `text` uses the numeric types of the
 * grammar subset only.
 */
function scalar(text, minCount = 1, maxCount = minCount, identifiers = null) {
  const compiled = catalogGrammar(text);
  if (compiled.keywords.length > 0 || compiled.opaque.length > 0) {
    throw new Error(`a scalar holds numeric types only: ${text}`);
  }
  return {
    constraints: compiled.numeric,
    count: [minCount, maxCount],
    ...(identifiers == null ? {} : { identifiers }),
  };
}

// The identifiers a token value may hold on a margin or an inset, and on a gap.
const AUTO = ['auto'];
const NORMAL = ['normal'];

const NON_NEGATIVE = '<length-percentage [0,\u221E]>';
const SIGNED = '<length-percentage>';
const LENGTH = '<length [0,\u221E]>';
const OPACITY = '<number [0,1]> | <percentage [0,100]>';
const TABLE_DISPLAYS = [
  'table',
  'inline-table',
  'table-caption',
  'table-row',
  'table-cell',
  'table-column',
  'table-column-group',
  'table-row-group',
  'table-header-group',
  'table-footer-group',
];
const COLOR_VALUES = [
  'currentColor',
  'transparent',
  'Canvas',
  'CanvasText',
  'ButtonFace',
  'ButtonText',
  'Highlight',
  'HighlightText',
];

// Each row: [key, grammar, family, { std, def, form, longhands, direction }].
// `def` is the Alpha 1 domain; `std` adds what a design system may approve.
// Every `def` member is repeated in `std` by `row()`.
const COLOR = (key, grammar, family, extra = {}) => [
  key,
  grammar,
  family,
  {
    def: { tokens: ['colors'] },
    std: { values: COLOR_VALUES, tokens: ['colors'] },
    opaqueValues: COLOR_VALUES,
    ...extra,
  },
];
// CE-05.4: `fill` and `stroke` also take `none` where approved.
const PAINT_VALUES = [...COLOR_VALUES, 'none'];
const PAINT = {
  std: { values: PAINT_VALUES, tokens: ['colors'] },
  opaqueValues: PAINT_VALUES,
};
const SPACING = (key, grammar, family, values, extra = {}) => [
  key,
  grammar,
  family,
  {
    def: { tokens: ['spacing'] },
    std: { values, tokens: ['spacing'] },
    ...extra,
  },
];
const SIZE_KEYWORDS = ['auto', 'min-content', 'max-content', 'fit-content'];
const INTRINSIC = 'min-content | max-content | fit-content';
// One grammar for every width and height row; only the initial keyword differs.
const sizeGrammar = (initial) =>
  `${initial} | ${NON_NEGATIVE} | ${INTRINSIC} | stretch | fit-content(${NON_NEGATIVE})`;
// Keywords a page writes but a token never holds: target facts are read from
// the declaration's value, not from the custom property behind it.
const LITERAL_ONLY = ['stretch', 'content'];
const ALPHA1_SIZES = [
  '1px',
  '16px',
  '20px',
  '24px',
  '28px',
  '32px',
  '36px',
  '40px',
];
const DURATION = (key, grammar) => [
  key,
  grammar,
  key.startsWith('animation') ? 'animations' : 'transitions',
  { def: { tokens: ['durations'] }, std: { tokens: ['durations'] } },
];
const EASING = (key) => [
  key,
  '<easing-function>#',
  key.startsWith('animation') ? 'animations' : 'transitions',
  {
    def: { tokens: ['easings'] },
    std: {
      values: [
        'linear',
        'ease',
        'ease-in',
        'ease-out',
        'ease-in-out',
        'step-start',
        'step-end',
      ],
      tokens: ['easings'],
    },
  },
];
const SET = (key, grammar, family, def, std = [], extra = {}) => [
  key,
  grammar,
  family,
  {
    def: { values: def },
    ...extra,
    std: { ...(extra.std ?? {}), values: extra.std?.values ?? std },
  },
];
const COMPOSITE = (key, grammar, family, longhands) => [
  key,
  grammar,
  family,
  { form: 'rejected-composite', longhands },
];
const PLATFORM = (key, grammar, family, platform) => [
  key,
  grammar,
  family,
  { status: 'platform', platform },
];

const side = (axis, s) => ({ axis, side: s });
const physical = (p) => ({ physical: p });
const corner = (c) => ({ corner: c });
const shorthand = (longhands, direction = null) => ({
  form: 'shorthand',
  longhands,
  direction,
});
const sides = (prefix, suffix = '') =>
  ['top', 'right', 'bottom', 'left'].map((s) => `${prefix}${s}${suffix}`);

const LENGTH_PERCENTAGE_0 = '<length-percentage [0,\u221E]>';
// A logical longhand takes the values of its physical one.
const PADDING = LENGTH_PERCENTAGE_0;
const MARGIN = '<length-percentage> | auto';
const INSET = 'auto | <length-percentage>';
// A side shorthand: the single value of its longhand, or several of them.
const sideGrammar = (single, longhand, last) =>
  `${single} | <'${longhand}'>{2${last === 2 ? '' : `,${last}`}}`;
const PADDING_SIDES = (last) => sideGrammar(PADDING, 'padding-top', last);
const MARGIN_SIDES = (last) => sideGrammar(MARGIN, 'margin-top', last);
const RADIUS = '<length-percentage [0,\u221E]>{1,2}';

// CE-02.2 finite defaults of the former ranges: opacity in steps of 0.05 and
// the flex factors as the integers 0 to 12. A design system approves other
// values of `standard` through `propertyDomains`.
const OPACITY_GRID = Array.from({ length: 21 }, (_, i) => (i * 5) / 100);
const FLEX_INTEGERS = Array.from({ length: 13 }, (_, i) => i);

const ROWS = [
  // Colors (Alpha 1: token category `colors`).
  COLOR('color', '<color>', 'text-basic'),
  COLOR('backgroundColor', '<color>', 'backgrounds'),
  COLOR('borderColor', '<color>{1,4}', 'borders', {
    ...shorthand(sides('border-', '-color')),
  }),
  COLOR('borderTopColor', '<color>', 'borders', {
    direction: physical('top'),
  }),
  COLOR('borderRightColor', '<color>', 'borders', {
    direction: physical('right'),
  }),
  COLOR('borderBottomColor', '<color>', 'borders', {
    direction: physical('bottom'),
  }),
  COLOR('borderLeftColor', '<color>', 'borders', {
    direction: physical('left'),
  }),
  COLOR('borderInlineColor', "<'border-top-color'>{1,2}", 'borders', {
    ...shorthand(
      ['border-inline-start-color', 'border-inline-end-color'],
      side('inline', null),
    ),
  }),
  COLOR('borderBlockColor', "<'border-top-color'>{1,2}", 'borders', {
    ...shorthand(
      ['border-block-start-color', 'border-block-end-color'],
      side('block', null),
    ),
  }),
  COLOR('outlineColor', 'auto | <color>', 'outlines'),
  COLOR('textDecorationColor', '<color>', 'text-basic'),
  COLOR('caretColor', 'auto | <color>', 'form-controls'),
  COLOR('fill', '<paint>', 'svg-icon-paint', PAINT),
  COLOR('stroke', '<paint>', 'svg-icon-paint', PAINT),

  // Spacing (Alpha 1: token category `spacing`).
  SPACING('padding', PADDING_SIDES(4), 'spacing', ['0'], {
    ...shorthand(sides('padding-')),
  }),
  SPACING('paddingTop', LENGTH_PERCENTAGE_0, 'spacing', ['0'], {
    direction: physical('top'),
  }),
  SPACING('paddingRight', LENGTH_PERCENTAGE_0, 'spacing', ['0'], {
    direction: physical('right'),
  }),
  SPACING('paddingBottom', LENGTH_PERCENTAGE_0, 'spacing', ['0'], {
    direction: physical('bottom'),
  }),
  SPACING('paddingLeft', LENGTH_PERCENTAGE_0, 'spacing', ['0'], {
    direction: physical('left'),
  }),
  SPACING('paddingInline', PADDING_SIDES(2), 'spacing', ['0'], {
    ...shorthand(
      ['padding-inline-start', 'padding-inline-end'],
      side('inline', null),
    ),
  }),
  SPACING('paddingInlineStart', PADDING, 'spacing', ['0'], {
    direction: side('inline', 'start'),
  }),
  SPACING('paddingInlineEnd', PADDING, 'spacing', ['0'], {
    direction: side('inline', 'end'),
  }),
  SPACING('paddingBlock', PADDING_SIDES(2), 'spacing', ['0'], {
    ...shorthand(
      ['padding-block-start', 'padding-block-end'],
      side('block', null),
    ),
  }),
  SPACING('paddingBlockStart', PADDING, 'spacing', ['0'], {
    direction: side('block', 'start'),
  }),
  SPACING('paddingBlockEnd', PADDING, 'spacing', ['0'], {
    direction: side('block', 'end'),
  }),
  SPACING('margin', MARGIN_SIDES(4), 'spacing', ['0', 'auto'], {
    ...shorthand(sides('margin-')),
  }),
  SPACING('marginTop', '<length-percentage> | auto', 'spacing', ['0', 'auto'], {
    direction: physical('top'),
  }),
  SPACING(
    'marginRight',
    '<length-percentage> | auto',
    'spacing',
    ['0', 'auto'],
    { direction: physical('right') },
  ),
  SPACING(
    'marginBottom',
    '<length-percentage> | auto',
    'spacing',
    ['0', 'auto'],
    { direction: physical('bottom') },
  ),
  SPACING(
    'marginLeft',
    '<length-percentage> | auto',
    'spacing',
    ['0', 'auto'],
    { direction: physical('left') },
  ),
  SPACING('marginInlineStart', MARGIN, 'spacing', ['0', 'auto'], {
    direction: side('inline', 'start'),
  }),
  SPACING('marginInlineEnd', MARGIN, 'spacing', ['0', 'auto'], {
    direction: side('inline', 'end'),
  }),
  SPACING('marginBlock', MARGIN_SIDES(2), 'spacing', ['0', 'auto'], {
    ...shorthand(
      ['margin-block-start', 'margin-block-end'],
      side('block', null),
    ),
  }),
  SPACING('marginBlockStart', MARGIN, 'spacing', ['0', 'auto'], {
    direction: side('block', 'start'),
  }),
  SPACING('marginBlockEnd', MARGIN, 'spacing', ['0', 'auto'], {
    direction: side('block', 'end'),
  }),
  SPACING('top', 'auto | <length-percentage>', 'position', ['0', 'auto'], {
    direction: physical('top'),
  }),
  SPACING('right', 'auto | <length-percentage>', 'position', ['0', 'auto'], {
    direction: physical('right'),
  }),
  SPACING('bottom', 'auto | <length-percentage>', 'position', ['0', 'auto'], {
    direction: physical('bottom'),
  }),
  SPACING('left', 'auto | <length-percentage>', 'position', ['0', 'auto'], {
    direction: physical('left'),
  }),
  SPACING('insetInlineStart', INSET, 'position', ['0', 'auto'], {
    direction: side('inline', 'start'),
  }),
  SPACING('insetInlineEnd', INSET, 'position', ['0', 'auto'], {
    direction: side('inline', 'end'),
  }),
  SPACING('insetBlockStart', INSET, 'position', ['0', 'auto'], {
    direction: side('block', 'start'),
  }),
  SPACING('insetBlockEnd', INSET, 'position', ['0', 'auto'], {
    direction: side('block', 'end'),
  }),
  SPACING('textUnderlineOffset', 'auto | <length-percentage>', 'text-basic', [
    'auto',
    '0',
  ]),
  SPACING('gap', "<'row-gap'> <'column-gap'>?", 'spacing', ['0', 'normal'], {
    ...shorthand(['row-gap', 'column-gap']),
  }),
  SPACING('rowGap', `normal | ${LENGTH_PERCENTAGE_0}`, 'spacing', [
    '0',
    'normal',
  ]),
  SPACING('columnGap', `normal | ${LENGTH_PERCENTAGE_0}`, 'spacing', [
    '0',
    'normal',
  ]),

  // Radii (Alpha 1: token category `radii`).
  [
    'borderRadius',
    `${LENGTH_PERCENTAGE_0}{1,4} [ / ${LENGTH_PERCENTAGE_0}{1,4} ]?`,
    'borders',
    {
      def: { tokens: ['radii'] },
      std: { values: ['0'], tokens: ['radii'] },
      ...shorthand([
        'border-top-left-radius',
        'border-top-right-radius',
        'border-bottom-right-radius',
        'border-bottom-left-radius',
      ]),
    },
  ],
  ...[
    ['borderTopLeftRadius', physical('top-left')],
    ['borderTopRightRadius', physical('top-right')],
    ['borderBottomLeftRadius', physical('bottom-left')],
    ['borderBottomRightRadius', physical('bottom-right')],
    ['borderStartStartRadius', corner('start-start')],
    ['borderStartEndRadius', corner('start-end')],
    ['borderEndStartRadius', corner('end-start')],
    ['borderEndEndRadius', corner('end-end')],
  ].map(([key, direction]) => [
    key,
    RADIUS,
    'borders',
    {
      def: { tokens: ['radii'] },
      std: { values: ['0'], tokens: ['radii'] },
      direction,
    },
  ]),

  // Typography.
  [
    'fontFamily',
    '[ <family-name> | <generic-family> ]#',
    'text-basic',
    {
      def: { tokens: ['fontFamilies'] },
      std: {
        values: ['serif', 'sans-serif', 'monospace', 'system-ui'],
        tokens: ['fontFamilies'],
      },
    },
  ],
  [
    'fontSize',
    `<absolute-size> | <relative-size> | ${LENGTH_PERCENTAGE_0} | math`,
    'text-basic',
    {
      def: { tokens: ['fontSizes'] },
      std: {
        values: [
          'xx-small',
          'x-small',
          'small',
          'medium',
          'large',
          'x-large',
          'xx-large',
          'smaller',
          'larger',
        ],
        tokens: ['fontSizes'],
      },
    },
  ],
  [
    'fontWeight',
    '<font-weight-absolute> | bolder | lighter',
    'text-basic',
    {
      def: { tokens: ['fontWeights'] },
      std: {
        values: ['normal', 'bold', 'bolder', 'lighter'],
        tokens: ['fontWeights'],
      },
    },
  ],
  [
    'lineHeight',
    `normal | <number [0,\u221E]> | ${LENGTH_PERCENTAGE_0}`,
    'text-basic',
    {
      def: { tokens: ['lineHeights'] },
      std: { values: ['normal'], tokens: ['lineHeights'] },
    },
  ],
  [
    'letterSpacing',
    'normal | <length-percentage>',
    'text-basic',
    {
      def: { tokens: ['letterSpacings'] },
      std: { values: ['normal'], tokens: ['letterSpacings'] },
    },
  ],

  // Shadows.
  [
    'boxShadow',
    'none | <shadow>#',
    'effects',
    {
      def: { tokens: ['shadows'] },
      std: { values: ['none'], tokens: ['shadows'] },
    },
  ],
  [
    'textShadow',
    'none | <shadow-t>#',
    'text-basic',
    {
      def: { tokens: ['shadows'] },
      std: { values: ['none'], tokens: ['shadows'] },
    },
  ],

  // Motion.
  // The single value that a definition can approve, then the list of CSS.
  DURATION('transitionDuration', '<time [0s,\u221E]> | <time [0s,\u221E]>#'),
  DURATION('transitionDelay', '<time> | <time>#'),
  EASING('transitionTimingFunction'),
  DURATION(
    'animationDuration',
    '<time [0s,\u221E]> | [ auto | <time [0s,\u221E]> ]#',
  ),
  DURATION('animationDelay', '<time> | <time>#'),
  EASING('animationTimingFunction'),

  // Finite literal sets (Alpha 1 `STRUCTURAL`).
  SET(
    'gridTemplateColumns',
    'none | <track-list> | <auto-track-list> | subgrid <line-name-list>?',
    'grid',
    [1, 2, 3, 4, 5, 6].map((n) => `repeat(${n}, minmax(0, 1fr))`),
    ['none'],
  ),
  SET(
    'display',
    '[ <display-outside> || <display-inside> ] | <display-listitem> | <display-internal> | <display-box> | <display-legacy>',
    'display-box',
    ['flex', 'inline-flex', 'block', 'inline-block', 'grid', 'none'],
    ['inline', 'inline-grid', 'contents', 'flow-root', ...TABLE_DISPLAYS],
  ),
  SET('flexDirection', 'row | row-reverse | column | column-reverse', 'flex', [
    'row',
    'row-reverse',
    'column',
    'column-reverse',
  ]),
  SET(
    'alignItems',
    'normal | stretch | <baseline-position> | [ <overflow-position>? <self-position> ]',
    'alignment',
    ['flex-start', 'flex-end', 'center', 'baseline', 'stretch'],
    [
      'normal',
      'start',
      'end',
      'self-start',
      'self-end',
      'first baseline',
      'last baseline',
    ],
  ),
  SET(
    'justifyContent',
    'normal | <content-distribution> | <overflow-position>? [ <content-position> | left | right ]',
    'alignment',
    ['flex-start', 'flex-end', 'center', 'space-between', 'space-around'],
    ['normal', 'start', 'end', 'space-evenly', 'stretch', 'left', 'right'],
  ),
  SET(
    'boxSizing',
    'content-box | border-box',
    'sizing',
    ['border-box'],
    ['content-box'],
  ),
  SET(
    'width',
    sizeGrammar('auto'),
    'sizing',
    ['100%', 'fit-content', ...ALPHA1_SIZES],
    SIZE_KEYWORDS,
    { std: { values: SIZE_KEYWORDS, tokens: ['sizes', 'spacing'] } },
  ),
  SET(
    'height',
    sizeGrammar('auto'),
    'sizing',
    [...ALPHA1_SIZES.slice(1), '1px', '100%'],
    SIZE_KEYWORDS,
    { std: { values: SIZE_KEYWORDS, tokens: ['sizes', 'spacing'] } },
  ),
  SET(
    'minWidth',
    sizeGrammar('auto'),
    'sizing',
    ['0', ...ALPHA1_SIZES.slice(1), '100%'],
    SIZE_KEYWORDS,
    { std: { values: SIZE_KEYWORDS, tokens: ['sizes', 'spacing'] } },
  ),
  SET(
    'maxWidth',
    sizeGrammar('none'),
    'sizing',
    ['100%', '240px', '320px'],
    ['none', 'min-content', 'max-content', 'fit-content'],
    {
      std: {
        values: ['none', 'min-content', 'max-content', 'fit-content'],
        tokens: ['sizes', 'spacing'],
      },
    },
  ),
  ...EXTRA_SIZE_PROPERTIES.map((key) => {
    const max = key.startsWith('max');
    return SET(
      key,
      sizeGrammar(max ? 'none' : 'auto'),
      'sizing',
      max ? ['none'] : ['auto'],
      ['min-content', 'max-content', 'fit-content'],
      { std: { tokens: ['sizes', 'spacing'] } },
    );
  }),
  SET(
    'position',
    'static | relative | absolute | sticky | fixed',
    'position',
    ['relative', 'absolute'],
    ['static', 'sticky', 'fixed'],
  ),
  SET('inset', sideGrammar(INSET, 'top', 4), 'position', ['0'], ['auto'], {
    std: { values: ['auto'], tokens: ['spacing'] },
    ...shorthand(['top', 'right', 'bottom', 'left']),
  }),
  SET(
    'overflow',
    "<'overflow-block'>{1,2}",
    'overflow-scroll',
    ['hidden'],
    ['visible', 'clip', 'scroll', 'auto'],
    shorthand(['overflow-x', 'overflow-y']),
  ),
  SET(
    'clipPath',
    '<clip-source> | [ <basic-shape> || <geometry-box> ] | none',
    'clipping',
    ['inset(50%)'],
    ['none'],
  ),
  SET(
    'userSelect',
    'auto | text | none | contain | all',
    'interaction',
    ['none'],
    ['auto', 'text', 'all'],
  ),
  SET(
    'whiteSpace',
    "normal | pre | pre-wrap | pre-line | <'white-space-collapse'> || <'text-wrap-mode'>",
    'text-basic',
    ['nowrap'],
    ['normal', 'pre', 'pre-wrap', 'pre-line', 'break-spaces'],
  ),
  SET(
    'backgroundClip',
    '<bg-clip>#',
    'backgrounds',
    ['padding-box'],
    ['border-box', 'content-box', 'text'],
  ),
  SET(
    'borderWidth',
    '<line-width>{1,4}',
    'borders',
    ['1px'],
    ['0', 'thin', 'medium', 'thick'],
    shorthand(sides('border-', '-width')),
  ),
  SET(
    'borderStyle',
    '<line-style>{1,4}',
    'borders',
    ['solid'],
    [
      'none',
      'hidden',
      'dotted',
      'dashed',
      'double',
      'groove',
      'ridge',
      'inset',
      'outset',
    ],
    shorthand(sides('border-', '-style')),
  ),
  SET(
    'pointerEvents',
    'auto | bounding-box | visiblePainted | visibleFill | visibleStroke | visible | painted | fill | stroke | all | none',
    'interaction',
    ['none'],
    ['auto'],
  ),
  SET(
    'filter',
    'none | <filter-value-list>',
    'effects',
    ['grayscale(1)'],
    ['none'],
  ),
  SET(
    'transform',
    'none | <transform-list>',
    'transforms',
    ['translateY(1px)'],
    ['none'],
  ),
  SET(
    'textAlign',
    'start | end | left | right | center | justify | match-parent',
    'text-basic',
    ['left', 'start'],
    ['end', 'right', 'center', 'justify', 'match-parent'],
  ),
  SET(
    'textDecorationLine',
    'none | [ underline || overline || line-through || blink ] | spelling-error | grammar-error',
    'text-basic',
    ['underline'],
    ['none', 'overline', 'line-through'],
  ),
  // CE-08.1: a name needs its `@keyframes` rule, so only a resource gives one.
  SET(
    'animationName',
    '[ none | <keyframes-name> ]#',
    'keyframes',
    [],
    ['none'],
  ),
  SET(
    'animationIterationCount',
    'infinite | <number [0,\u221E]>',
    'animations',
    ['infinite'],
  ),
  SET(
    'alignSelf',
    'auto | normal | stretch | <baseline-position> | <overflow-position>? <self-position>',
    'alignment',
    ['flex-start'],
    [
      'auto',
      'normal',
      'stretch',
      'baseline',
      'center',
      'flex-end',
      'start',
      'end',
      'self-start',
      'self-end',
      'first baseline',
      'last baseline',
    ],
  ),
  SET(
    'transitionProperty',
    'none | <single-transition-property>#',
    'transitions',
    ['all', 'none'],
  ),
  SET('marginInline', MARGIN_SIDES(2), 'spacing', ['auto'], ['0'], {
    std: { values: ['0'], tokens: ['spacing'] },
    ...shorthand(
      ['margin-inline-start', 'margin-inline-end'],
      side('inline', null),
    ),
  }),

  // Finite numeric domains (CE-02.2), replacing Alpha 1's continuous
  // `STRUCTURAL_NUMBER_RANGES`. The grammar is the policy's: `opacity` takes
  // a number in [0, 1] (percentages are follow-up work), and `flex` its
  // single-number form (the full shorthand belongs to CE-02.3).
  SET('opacity', '<number [0,1]>', 'effects', OPACITY_GRID),
  SET('zIndex', 'auto | <stack-level>', 'position', ['auto']),
  SET('outlineWidth', '<line-width> | thin | medium | thick', 'outlines', [
    'thin',
    'medium',
    'thick',
  ]),
  SET('aspectRatio', 'auto | <ratio>', 'media-objects', ['auto']),
  SET(
    'flex',
    'none | <number [0,\u221E]>',
    'flex',
    FLEX_INTEGERS,
    [],
    shorthand(['flex-grow', 'flex-shrink', 'flex-basis']),
  ),
  SET('flexGrow', '<number [0,\u221E]>', 'flex', FLEX_INTEGERS),
  SET('flexShrink', '<number [0,\u221E]>', 'flex', FLEX_INTEGERS),
  SET(
    'flexBasis',
    `auto | content | ${NON_NEGATIVE} | ${INTRINSIC} | stretch`,
    'flex',
    ['auto', '0%', '0'],
    [],
    { std: { tokens: ['spacing'] }, tokenKeywords: AUTO },
  ),

  SET(
    'fontStyle',
    'normal | italic | oblique',
    'text-basic',
    ['normal', 'italic'],
    ['oblique'],
  ),
  ...['Block', 'Inline'].map((axis) => [
    `inset${axis}`,
    INSET,
    'position',
    {
      form: 'rejected-composite',
      longhands: ['start', 'end'].map(
        (part) => `inset-${axis.toLowerCase()}-${part}`,
      ),
      direction: side(axis.toLowerCase(), null),
    },
  ]),
  ...Object.keys(BORDER_SIDES)
    .filter((key) => key !== 'border')
    .map((key) =>
      COMPOSITE(key, '<line-width> || <line-style> || <color>', 'borders', []),
    ),
  ...[
    'Top',
    'Right',
    'Bottom',
    'Left',
    'BlockStart',
    'BlockEnd',
    'InlineStart',
    'InlineEnd',
  ].flatMap((suffix) => {
    const direction =
      suffix.startsWith('Block') || suffix.startsWith('Inline')
        ? side(
            suffix.replace(/Start|End/, '').toLowerCase(),
            suffix.endsWith('Start') ? 'start' : 'end',
          )
        : physical(suffix.toLowerCase());
    return [
      SET(
        `border${suffix}Width`,
        '<length [0,\u221E]> | thin | medium | thick',
        'borders',
        ['1px', '0', 'thin', 'medium', 'thick'],
        [],
        { direction },
      ),
      SET(
        `border${suffix}Style`,
        'none | hidden | dotted | dashed | solid | double | groove | ridge | inset | outset',
        'borders',
        ['none', 'solid'],
        [],
        { direction },
      ),
      ...(direction.physical == null
        ? [COLOR(`border${suffix}Color`, '<color>', 'borders', { direction })]
        : []),
    ];
  }),
  ...['Block', 'Inline'].flatMap((axis) =>
    ['Width', 'Style'].map((part) =>
      COMPOSITE(
        `border${axis}${part}`,
        '<line-width> | <line-style>',
        'borders',
        ['start', 'end'].map(
          (end) => `border-${axis.toLowerCase()}-${end}-${part.toLowerCase()}`,
        ),
      ),
    ),
  ),

  // CE-04.1 and CE-04.2: opt-in layout rows (policy/layout-domains.js) and
  // grid rows (policy/grid-domains.js).
  ...[...LAYOUT_ROWS, ...GRID_ROWS].map((entry) => [
    entry.key,
    entry.grammar,
    entry.family,
    {
      def: {},
      std: {
        values: [
          ...catalogGrammar(entry.grammar).keywords,
          ...(entry.opaqueValues ?? NONE),
        ],
        tokens: entry.tokens,
      },
      opaqueValues: entry.opaqueValues ?? NONE,
      ...(entry.scalar == null ? {} : { scalar: tokenScalar(entry) }),
      ...(entry.longhands == null ? {} : shorthand(entry.longhands)),
    },
  ]),

  // Composite forms, refused (Alpha 1 `COMPOSITE_FORMS`).
  COMPOSITE('background', '<bg-layer>#? , <final-bg-layer>', 'backgrounds', [
    'background-color',
    'background-image',
    'background-position',
    'background-size',
    'background-repeat',
    'background-attachment',
    'background-origin',
    'background-clip',
  ]),
  COMPOSITE('border', '<line-width> || <line-style> || <color>', 'borders', [
    'border-width',
    'border-style',
    'border-color',
  ]),
  COMPOSITE(
    'font',
    "[ [ <'font-style'> || <font-variant-css2> || <'font-weight'> || <font-width-css3> ]? <'font-size'> [ / <'line-height'> ]? <'font-family'># ] | <system-family-name>",
    'text-basic',
    [
      'font-style',
      'font-variant',
      'font-weight',
      'font-stretch',
      'font-size',
      'line-height',
      'font-family',
    ],
  ),
  COMPOSITE('animation', '<single-animation>#', 'animations', [
    'animation-name',
    'animation-duration',
    'animation-timing-function',
    'animation-delay',
    'animation-iteration-count',
    'animation-direction',
    'animation-fill-mode',
    'animation-play-state',
  ]),
  COMPOSITE('transition', '<single-transition>#', 'transitions', [
    'transition-property',
    'transition-duration',
    'transition-timing-function',
    'transition-delay',
  ]),

  // CE-06.1: opt-in text rows (policy/text-domains.js).
  ...TEXT_ROWS.map((entry) => [
    entry.key,
    entry.grammar,
    entry.family,
    {
      def: {},
      std: {
        values: catalogGrammar(entry.grammar).keywords,
        tokens: entry.tokens,
      },
      ...(entry.scalar == null ? {} : { scalar: scalar(entry.scalar) }),
      ...(entry.bundle == null ? {} : { bundle: entry.bundle }),
      ...(entry.longhands == null ? {} : shorthand(entry.longhands)),
    },
  ]),

  // CE-05.1: opt-in border, outline and table rows
  // (policy/surface-domains.js).
  ...SURFACE_ROWS.map((entry) => [
    entry.key,
    entry.grammar,
    entry.family,
    {
      def: {},
      std: {
        values: [
          ...catalogGrammar(entry.grammar).keywords,
          ...(entry.colors ? COLOR_VALUES : NONE),
        ],
        tokens: entry.colors ? ['colors'] : entry.tokens,
      },
      opaqueValues: entry.colors ? COLOR_VALUES : NONE,
      ...(entry.scalar == null ? {} : { scalar: scalar(...entry.scalar) }),
      ...(entry.longhands == null ? {} : shorthand(entry.longhands)),
    },
  ]),

  // CE-05.3: opt-in interaction and control rows (interaction-domains.js).
  ...INTERACTION_ROWS.map((entry) => [
    entry.key,
    entry.grammar,
    entry.family,
    {
      def: {},
      std: {
        values: [
          ...(entry.values ?? [
            ...catalogGrammar(entry.grammar).keywords,
            ...(entry.opaqueValues ?? NONE),
          ]),
          ...(entry.colors ? COLOR_VALUES : NONE),
        ],
        tokens: entry.colors ? ['colors'] : NONE,
      },
      opaqueValues: [
        ...(entry.opaqueValues ?? NONE),
        ...(entry.colors ? COLOR_VALUES : NONE),
      ],
      ...(entry.closed ? { closed: true } : {}),
    },
  ]),

  // CE-05.4: opt-in media, shape and SVG paint rows (policy/media-domains.js).
  ...MEDIA_ROWS.map((entry) => [
    entry.key,
    entry.grammar,
    entry.family,
    {
      def: {},
      std: {
        values: [
          ...catalogGrammar(entry.grammar).keywords,
          ...(entry.colors ? COLOR_VALUES : (entry.opaqueValues ?? NONE)),
        ],
        tokens: entry.colors ? ['colors'] : entry.tokens,
      },
      opaqueValues: entry.colors ? COLOR_VALUES : (entry.opaqueValues ?? NONE),
      ...(entry.scalar == null ? {} : { scalar: scalar(...entry.scalar) }),
      ...(entry.longhands == null ? {} : shorthand(entry.longhands)),
    },
  ]),

  // CE-05.2: opt-in background and blending rows (policy/effect-domains.js).
  ...EFFECT_ROWS.map((entry) => [
    entry.key,
    entry.grammar,
    entry.family,
    { def: {}, std: { values: catalogGrammar(entry.grammar).keywords } },
  ]),

  // CE-08.2 and CE-06.2: opt-in motion and transform rows
  // (policy/motion-domains.js), then typography, list and writing-mode rows
  // (policy/typography-domains.js).
  ...[...MOTION_ROWS, ...TYPOGRAPHY_ROWS].map((entry) => [
    entry.key,
    entry.grammar,
    entry.family,
    {
      def: {},
      std: {
        values: [
          ...catalogGrammar(entry.grammar).keywords,
          ...(entry.opaqueValues ?? NONE),
          ...(entry.colors ? COLOR_VALUES : NONE),
        ],
        tokens: entry.colors ? ['colors'] : entry.tokens,
      },
      opaqueValues: entry.colors ? COLOR_VALUES : (entry.opaqueValues ?? NONE),
      ...(entry.scalar == null ? {} : { scalar: scalar(...entry.scalar) }),
      ...(entry.longhands == null ? {} : shorthand(entry.longhands)),
    },
  ]),

  // Platform extensions (CE-01.1 D-BP-03 platform ids). `WebkitAppRegion`
  // (CE-05.3) and `WebkitFontSmoothing` (CE-14.1) are opt-in, for the
  // qualified Electron profile only; `WebkitUserDrag` is recognition-only.
  [
    'WebkitAppRegion',
    'drag | no-drag',
    'interaction',
    {
      status: 'platform',
      platform: 'electron',
      def: {},
      std: { values: ['drag', 'no-drag'] },
    },
  ],
  PLATFORM(
    'WebkitUserDrag',
    'auto | element | none',
    'interaction',
    'electron',
  ),
  [
    'WebkitFontSmoothing',
    'auto | none | antialiased | subpixel-antialiased',
    'font-rendering',
    {
      status: 'platform',
      platform: 'electron',
      def: {},
      std: { values: ['auto', 'none', 'antialiased', 'subpixel-antialiased'] },
    },
  ],
];

const union = (a, b) => [...new Set([...a, ...b])];

// The token constraint of an opt-in row that names its own (CE-04.3). A
// `sizes` value that is one keyword is judged by `keywords`, a `spacing` one
// by `identifiers`: both are the keywords the row takes.
function tokenScalar({ scalar: text, count, identifiers = null, tokens }) {
  return {
    ...scalar(text, 1, count ?? 1, identifiers),
    ...(tokens.includes('sizes') ? { keywords: identifiers ?? NONE } : {}),
  };
}

// CE-02.2: the numeric constraint of a token value per row, and the number
// of whitespace-separated components the row accepts. Every row whose token
// categories can carry a number has one; a catalog test enforces it.
const SCALARS = {
  padding: scalar(NON_NEGATIVE, 1, 4),
  paddingTop: scalar(NON_NEGATIVE),
  paddingRight: scalar(NON_NEGATIVE),
  paddingBottom: scalar(NON_NEGATIVE),
  paddingLeft: scalar(NON_NEGATIVE),
  paddingInline: scalar(NON_NEGATIVE, 1, 2),
  paddingInlineStart: scalar(NON_NEGATIVE),
  paddingInlineEnd: scalar(NON_NEGATIVE),
  paddingBlock: scalar(NON_NEGATIVE, 1, 2),
  paddingBlockStart: scalar(NON_NEGATIVE),
  paddingBlockEnd: scalar(NON_NEGATIVE),
  margin: scalar(SIGNED, 1, 4, AUTO),
  marginTop: scalar(SIGNED, 1, 1, AUTO),
  marginRight: scalar(SIGNED, 1, 1, AUTO),
  marginBottom: scalar(SIGNED, 1, 1, AUTO),
  marginLeft: scalar(SIGNED, 1, 1, AUTO),
  marginInline: scalar(SIGNED, 1, 2, AUTO),
  marginInlineStart: scalar(SIGNED, 1, 1, AUTO),
  marginInlineEnd: scalar(SIGNED, 1, 1, AUTO),
  marginBlock: scalar(SIGNED, 1, 2, AUTO),
  marginBlockStart: scalar(SIGNED, 1, 1, AUTO),
  marginBlockEnd: scalar(SIGNED, 1, 1, AUTO),
  top: scalar(SIGNED, 1, 1, AUTO),
  right: scalar(SIGNED, 1, 1, AUTO),
  bottom: scalar(SIGNED, 1, 1, AUTO),
  left: scalar(SIGNED, 1, 1, AUTO),
  inset: scalar(SIGNED, 1, 4, AUTO),
  insetInlineStart: scalar(SIGNED, 1, 1, AUTO),
  insetInlineEnd: scalar(SIGNED, 1, 1, AUTO),
  insetBlockStart: scalar(SIGNED, 1, 1, AUTO),
  insetBlockEnd: scalar(SIGNED, 1, 1, AUTO),
  textUnderlineOffset: scalar(SIGNED, 1, 1, AUTO),
  gap: scalar(NON_NEGATIVE, 1, 2, NORMAL),
  rowGap: scalar(NON_NEGATIVE, 1, 1, NORMAL),
  columnGap: scalar(NON_NEGATIVE, 1, 1, NORMAL),
  borderRadius: scalar(NON_NEGATIVE, 1, 4),
  borderTopLeftRadius: scalar(NON_NEGATIVE, 1, 2),
  borderTopRightRadius: scalar(NON_NEGATIVE, 1, 2),
  borderBottomLeftRadius: scalar(NON_NEGATIVE, 1, 2),
  borderBottomRightRadius: scalar(NON_NEGATIVE, 1, 2),
  borderStartStartRadius: scalar(NON_NEGATIVE, 1, 2),
  borderStartEndRadius: scalar(NON_NEGATIVE, 1, 2),
  borderEndStartRadius: scalar(NON_NEGATIVE, 1, 2),
  borderEndEndRadius: scalar(NON_NEGATIVE, 1, 2),
  fontSize: scalar(NON_NEGATIVE),
  fontWeight: scalar('<number [1,1000]>'),
  lineHeight: scalar(`<number [0,\u221E]> | ${NON_NEGATIVE}`),
  letterSpacing: scalar(SIGNED),
  transitionDuration: scalar('<time [0s,\u221E]>'),
  transitionDelay: scalar('<time>'),
  animationDuration: scalar('<time [0s,\u221E]>'),
  animationDelay: scalar('<time>'),
  // What a shadow resource may not hold there, a token may not either (#529).
  textShadow: {
    constraints: [],
    count: [1, 1],
    without: resourceKinds.shadow.named.textShadow,
  },
};

// Non-numeric shapes reuse the verdict memo, but supply shape facts instead
// of scalar components. These properties have no legacy token categories.
const TYPED_SCALARS = {
  sizes: scalar(NON_NEGATIVE),
  opacities: scalar(OPACITY),
  zIndices: scalar('<integer>'),
  borderWidths: scalar(LENGTH),
  ratios: { constraints: [], count: [1, 1] },
  transforms: { constraints: [], count: [1, 1] },
  filters: { constraints: [], count: [1, 1] },
};

// CE-02.2: the reviewed `standard` values that only an opaque grammar branch
// matches (a property reference, a multiplier, a function or another data
// type). They are admitted as exact strings, never by grammar. A catalog test
// checks that this table is exactly the residue of `standard.values` that no
// keyword or numeric branch matches.
const OPAQUE_VALUES = {
  gap: ['0', 'normal'],
  borderRadius: ['0'],
  borderTopLeftRadius: ['0'],
  borderTopRightRadius: ['0'],
  borderBottomLeftRadius: ['0'],
  borderBottomRightRadius: ['0'],
  borderStartStartRadius: ['0'],
  borderStartEndRadius: ['0'],
  borderEndStartRadius: ['0'],
  borderEndEndRadius: ['0'],
  fontFamily: ['serif', 'sans-serif', 'monospace', 'system-ui'],
  fontSize: [
    'xx-small',
    'x-small',
    'small',
    'medium',
    'large',
    'x-large',
    'xx-large',
    'smaller',
    'larger',
  ],
  fontWeight: ['normal', 'bold'],
  transitionTimingFunction: [
    'linear',
    'ease',
    'ease-in',
    'ease-out',
    'ease-in-out',
    'step-start',
    'step-end',
  ],
  animationTimingFunction: [
    'linear',
    'ease',
    'ease-in',
    'ease-out',
    'ease-in-out',
    'step-start',
    'step-end',
  ],
  gridTemplateColumns: [
    'repeat(1, minmax(0, 1fr))',
    'repeat(2, minmax(0, 1fr))',
    'repeat(3, minmax(0, 1fr))',
    'repeat(4, minmax(0, 1fr))',
    'repeat(5, minmax(0, 1fr))',
    'repeat(6, minmax(0, 1fr))',
  ],
  display: [
    'flex',
    'inline-flex',
    'block',
    'inline-block',
    'grid',
    'none',
    'inline',
    'inline-grid',
    'contents',
    'flow-root',
    ...TABLE_DISPLAYS,
  ],
  alignItems: [
    'flex-start',
    'flex-end',
    'center',
    'baseline',
    'start',
    'end',
    'self-start',
    'self-end',
    'first baseline',
    'last baseline',
  ],
  justifyContent: [
    'flex-start',
    'flex-end',
    'center',
    'space-between',
    'space-around',
    'start',
    'end',
    'space-evenly',
    'stretch',
    'left',
    'right',
  ],
  overflow: ['hidden', 'visible', 'clip', 'scroll', 'auto'],
  clipPath: ['inset(50%)'],
  whiteSpace: ['nowrap', 'break-spaces'],
  backgroundClip: ['padding-box', 'border-box', 'content-box', 'text'],
  borderWidth: ['1px', '0', 'thin', 'medium', 'thick'],
  borderStyle: [
    'solid',
    'none',
    'hidden',
    'dotted',
    'dashed',
    'double',
    'groove',
    'ridge',
    'inset',
    'outset',
  ],
  filter: ['grayscale(1)'],
  transform: ['translateY(1px)'],
  textDecorationLine: ['underline', 'overline', 'line-through'],
  animationName: ['none'],
  alignSelf: [
    'flex-start',
    'baseline',
    'center',
    'flex-end',
    'start',
    'end',
    'self-start',
    'self-end',
    'first baseline',
    'last baseline',
  ],
  transitionProperty: ['all'],
};

const aliasesByKey = new Map();
for (const [alias, key] of COMPOSITE_ALIASES) {
  if (!aliasesByKey.has(key)) aliasesByKey.set(key, []);
  aliasesByKey.get(key).push(alias);
}

function row([key, grammar, family, spec]) {
  const css = kebab(key);
  const status = spec.status ?? 'standard';
  const form = spec.form ?? 'longhand';
  // A platform row has a domain only where its entry declares one (CE-05.3).
  const admitted =
    form !== 'rejected-composite' &&
    (status === 'standard' || spec.def != null);
  const compiled = admitted ? catalogGrammar(grammar) : null;
  const typedCategory = scalarTokenCategory(key);
  const scalarPolicy =
    spec.scalar ?? SCALARS[key] ?? TYPED_SCALARS[typedCategory] ?? null;
  const def = admitted
    ? domain({
        ...spec.def,
        ...(typedCategory == null
          ? {}
          : { tokens: union(spec.def?.tokens ?? NONE, [typedCategory]) }),
      })
    : null;
  const std = admitted
    ? {
        ...domain({
          values: union(def.values, spec.std?.values ?? NONE),
          tokens: union(def.tokens, spec.std?.tokens ?? NONE),
        }),
        numeric: compiled.numeric,
        ...(spec.closed ? { closed: true } : {}),
      }
    : null;
  const composite =
    spec.bundle == null
      ? compositeForm(key, spec.longhands)
      : { kind: 'bundle', ...spec.bundle };
  return {
    key,
    css,
    aliases: aliasesByKey.get(key) ?? NONE,
    status,
    platform: spec.platform ?? null,
    grammar,
    contexts: ELEMENT,
    standard: std,
    default: def,
    scalar: !admitted
      ? null
      : typedCategory === 'sizes'
        ? {
            ...scalarPolicy,
            keywords:
              spec.tokenKeywords ??
              compiled.keywords.filter((k) => !LITERAL_ONLY.includes(k)),
          }
        : scalarPolicy,
    opaqueValues: admitted
      ? (spec.opaqueValues ?? OPAQUE_VALUES[key] ?? NONE)
      : NONE,
    form,
    longhands: spec.longhands ?? null,
    family,
    conflicts: NONE,
    composite,
    direction: spec.direction ?? null,
    targetFeature:
      status === 'platform'
        ? `platform:${spec.platform}/${css}`
        : `property:${css}`,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const CATALOG = (() => {
  const rows = ROWS.map(row);
  const byCss = new Map(rows.map((r) => [r.css, r.key]));
  const conflicts = new Map();
  for (const r of rows) {
    const components =
      r.composite != null
        ? compositeMembers(r.composite)
        : (r.longhands?.map((css) => byCss.get(css)) ?? NONE);
    for (const key of components) {
      if (key == null) continue;
      if (!conflicts.has(key)) conflicts.set(key, []);
      conflicts.get(key).push(r.key);
    }
  }
  const map = new Map();
  for (const r of rows) {
    if (map.has(r.key)) throw new Error(`duplicate descriptor ${r.key}`);
    if (conflicts.has(r.key)) r.conflicts = conflicts.get(r.key).sort();
    map.set(r.key, deepFreeze(r));
  }
  return map;
})();
const KEYS = Object.freeze([...CATALOG.keys()]);

/** The descriptor of an authoring key, or null. Policy-internal. */
export function descriptorOf(key) {
  return typeof key === 'string' ? (CATALOG.get(key) ?? null) : null;
}

export function compositeAliasOf(key) {
  return COMPOSITE_ALIASES.get(key) ?? null;
}

/**
 * The compiled grammar subset of a described key (policy/grammar.js):
 * `{ keywords, numeric, opaque }`, or null. Policy-internal.
 */
export function grammarOf(key) {
  const descriptor = descriptorOf(key);
  return descriptor == null ? null : catalogGrammar(descriptor.grammar);
}

/** Every described authoring key, in catalog order. Policy-internal. */
export function descriptorKeys() {
  return KEYS;
}

let platformExtensionsMemo = null;

/**
 * CSS name -> CE-01.1 platform id of each platform-extension row. The target
 * catalog scopes these properties to profiles that announce the platform.
 */
export function platformExtensions() {
  if (platformExtensionsMemo == null) {
    const out = Object.create(null);
    for (const r of CATALOG.values())
      if (r.status === 'platform') out[r.css] = r.platform;
    platformExtensionsMemo = Object.freeze(out);
  }
  return platformExtensionsMemo;
}

// Sort only object keys. Arrays keep their authored order and the native
// serializer writes all literals in one pass. Shared constraints and units
// are visited once per digest, even when many rows have the same grammar.
export function digestOfRows(rows, fields) {
  const seen = new WeakMap();
  function canonical(value) {
    if (value == null || typeof value !== 'object') return value;
    if (seen.has(value)) return seen.get(value);
    const copy = Array.isArray(value)
      ? value.map(canonical)
      : project(value, Object.keys(value).sort());
    seen.set(value, copy);
    return copy;
  }
  function project(row, keys) {
    const out = {};
    for (const key of keys) out[key] = canonical(row[key]);
    return out;
  }
  const keys = [...fields].sort();
  const text = JSON.stringify(rows.map((row) => project(row, keys)));
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

let catalogDigestMemo = null;

/** Digest of the compiler-owned catalog (every row, every catalog field). */
export function catalogDigest() {
  if (catalogDigestMemo == null) {
    catalogDigestMemo = digestOfRows([...CATALOG.values()], CATALOG_FIELDS);
  }
  return catalogDigestMemo;
}
