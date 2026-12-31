/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The words that the eight pages of CE-14.1 add to the design system of
// design.pandamstyle.config.js. A property whose domain both files need is
// approved there.

import { token } from '@pandamstyle/compiler/config';

const focus = (color, width, offset) => ({
  outlineWidth: token(`borderWidths.${width}`),
  outlineStyle: 'solid',
  outlineColor: color,
  outlineOffset: offset,
});

export const tokens = {
  colors: {
    prose: { value: '#242b24' },
    edge: { value: '#c4cabe' },
    frame: { value: '#d6dbd0' },
    rule: { value: '#e8ebe3' },
    wash: { value: '#edf2e8' },
    selected: { value: '#e3ebdc' },
    link: { value: '#2f5b3a' },
    visited: { value: '#4b3a6b' },
    infoLine: { value: '#c9d6c2' },
    dangerLine: { value: '#e3b6b2' },
    dangerInk: { value: '#7d2a26' },
    dangerWash: { value: '#fbefed' },
    successInk: { value: '#1f5132' },
    successWash: { value: '#dcefe2' },
    warningInk: { value: '#6b4c12' },
    warningWash: { value: '#faf3e6' },
    neutralInk: { value: '#3b423a' },
    systemHighlight: { value: 'Highlight' },
    systemHighlightText: { value: 'HighlightText' },
    // The theme `dark` changes these four.
    action: { value: '#3e563f' },
    actionHover: { value: '#304431' },
    onAction: { value: '#ffffff' },
  },
  spacing: {
    hair: { value: '2px' },
    compact: { value: '10px' },
    xxl: { value: '32px' },
    section: { value: '64px' },
  },
  sizes: {
    cell: { value: '120px' },
    'cell-key': { value: '160px' },
    row: { value: '28px' },
    'grid-viewport': { value: '640px' },
    'grid-viewport-height': { value: '240px' },
    measure: { value: '62ch' },
    'title-measure': { value: '24ch' },
    'empty-measure': { value: '46ch' },
    'icon-sm': { value: '16px' },
    'icon-md': { value: '18px' },
    dismiss: { value: '24px' },
    card: { value: '360px' },
    'vertical-block': { value: '280px' },
    'icon-button': { value: '32px' },
    qr: { value: '220px' },
    media: { value: '320px' },
    'chart-width': { value: '240px' },
    'chart-height': { value: '80px' },
    mask: { value: '64px' },
    masthead: { value: '56px' },
    panel: { value: '420px' },
    'card-column': { value: '200px' },
    'control-md': { value: '36px' },
    'control-sm': { value: '28px' },
    badge: { value: '20px' },
    // `card` in the vocabulary of the component library, which is taken here.
    'card-panel': { value: '320px' },
    busy: { value: '12px' },
    'switch-width': { value: '32px' },
    hidden: { value: '1px' },
  },
  radii: {
    small: { value: '4px' },
    menu: { value: '8px' },
    card: { value: '12px' },
    pill: { value: '999px' },
  },
  fontFamilies: { prose: { value: 'Georgia, serif' } },
  fontSizes: {
    chart: { value: '6px' },
    dense: { value: '13px' },
    lead: { value: '15px' },
    title: { value: '16px' },
    prose: { value: '17px' },
    heading: { value: '24px' },
    'display-compact': { value: '28px' },
    display: { value: '40px' },
  },
  fontWeights: {
    regular: { value: '400' },
    medium: { value: '500' },
    bold: { value: '700' },
  },
  lineHeights: {
    display: { value: '1.15' },
    dense: { value: '1.4' },
    prose: { value: '1.6' },
  },
  letterSpacings: { eyebrow: { value: '0.08em' } },
  opacities: { faded: { value: '0.5' } },
  durations: {
    instant: { value: '0s' },
    quick: { value: '120ms' },
    shimmer: { value: '1.2s' },
  },
  zIndices: {
    'sticky-column': { value: '1' },
    'sticky-header': { value: '2' },
    'sticky-corner': { value: '3' },
  },
  borderWidths: { ring: { value: '3px' }, bar: { value: '4px' } },
  ratios: { wide: { value: '16 / 9' } },
  shadows: {
    masthead: { value: '0 1px 0 #e3e6de' },
    card: { value: '0 1px 2px rgba(0, 0, 0, 0.08)' },
  },
};

export const themes = {
  dark: {
    tokens: {
      colors: {
        action: { value: '#9cc59f' },
        actionHover: { value: '#9cc59f' },
        onAction: { value: '#13200f' },
      },
    },
  },
};

export const markers = ['row', 'switch'];

export const conditions = {
  busy: '[aria-busy="true"]',
  // `disabled` is also `aria-disabled`.
  nativeDisabled: ':disabled',
  visited: ':visited',
  marker: '::marker',
  after: '::after',
  rtl: ':dir(rtl)',
  compact: '@media (max-width: 650px)',
  print: '@media print',
  touchOnly: '@media (hover: none) and (pointer: coarse)',
  rowHover: { marker: 'row', relation: 'ancestor', selector: ':hover' },
  selected: {
    marker: 'row',
    relation: 'ancestor',
    selector: '[aria-selected="true"]',
  },
  peerChecked: {
    marker: 'switch',
    relation: 'previous-sibling',
    selector: ':checked',
  },
  peerFocusVisible: {
    marker: 'switch',
    relation: 'previous-sibling',
    selector: ':focus-visible',
  },
};

export const resources = {
  hero: {
    kind: 'gradient',
    value: [
      {
        direction: '180deg',
        colors: [
          { color: token('colors.wash'), at: '0%' },
          { color: token('colors.paper'), at: '100%' },
        ],
      },
    ],
  },
  plain: { kind: 'gradient', value: ['none'] },
  text: {
    kind: 'fontFeatures',
    value: [
      ['kern', 1],
      ['liga', 1],
    ],
  },
  notice: {
    kind: 'tracks',
    value: [token('sizes.icon-sm'), { min: 0, max: '1fr' }, 'auto'],
  },
  shimmer: {
    kind: 'keyframes',
    value: { from: { opacity: 1 }, to: { opacity: token('opacities.faded') } },
  },
  'arrow-forward': { kind: 'content', value: ['→'] },
  'arrow-forward-rtl': { kind: 'content', value: ['←'] },
  media: { kind: 'asset', value: { file: './public/media.svg', svg: true } },
  'media-mask': {
    kind: 'mask',
    value: [
      { image: ['$resource', 'media'], size: 'contain', repeat: 'no-repeat' },
    ],
  },
  cards: {
    kind: 'tracks',
    value: [
      {
        repeat: 'auto-fill',
        tracks: [{ min: token('sizes.card-column'), max: '1fr' }],
      },
    ],
  },
  'card-rows': { kind: 'tracks', value: ['auto', '1fr', 'auto'] },
  dashes: { kind: 'dashArray', value: [4, 4] },
  away: { kind: 'clipShape', value: [{ inset: ['50%'] }] },
};

export const recipes = {
  libraryButton: {
    base: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: token('borderWidths.hairline'),
      borderStyle: 'solid',
      borderRadius: token('radii.control'),
      fontWeight: token('fontWeights.strong'),
      cursor: 'pointer',
      transitionProperty: 'backgroundColor, borderColor',
      transitionDuration: token('durations.quick'),
      transitionTimingFunction: 'ease-in-out',
      _focusVisible: focus(token('colors.action'), 'focus', '2px'),
    },
    variants: {
      tone: {
        primary: {
          borderColor: token('colors.action'),
          color: token('colors.onAction'),
          backgroundColor: {
            base: token('colors.action'),
            hover: token('colors.actionHover'),
          },
        },
        secondary: {
          borderColor: token('colors.edge'),
          color: token('colors.ink'),
          backgroundColor: token('colors.paper'),
        },
        danger: {
          borderColor: token('colors.danger'),
          color: token('colors.paper'),
          backgroundColor: token('colors.danger'),
        },
      },
      size: {
        md: {
          minHeight: token('sizes.control-md'),
          paddingInline: [token('spacing.lg')],
          fontSize: token('fontSizes.md'),
        },
        sm: {
          minHeight: token('sizes.control-sm'),
          paddingInline: [token('spacing.compact')],
          fontSize: token('fontSizes.sm'),
        },
      },
    },
    defaultVariants: { tone: 'primary', size: 'md' },
  },
  badge: {
    base: {
      display: 'inline-flex',
      alignItems: 'center',
      height: token('sizes.badge'),
      paddingInline: [token('spacing.sm')],
      borderRadius: token('radii.pill'),
      fontSize: token('fontSizes.sm'),
      fontWeight: token('fontWeights.strong'),
      whiteSpace: 'nowrap',
    },
    variants: {
      tone: {
        neutral: {
          color: token('colors.neutralInk'),
          backgroundColor: token('colors.rule'),
        },
        success: {
          color: token('colors.successInk'),
          backgroundColor: token('colors.successWash'),
        },
        warning: {
          color: token('colors.warningInk'),
          backgroundColor: token('colors.warningWash'),
        },
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
  card: {
    slots: ['root', 'header', 'title', 'body', 'footer'],
    base: {
      root: {
        boxSizing: 'border-box',
        display: 'grid',
        gridTemplateRows: ['$resource', 'card-rows'],
        maxWidth: token('sizes.card-panel'),
        borderWidth: token('borderWidths.hairline'),
        borderStyle: 'solid',
        borderColor: token('colors.line'),
        borderRadius: token('radii.card'),
        overflow: 'hidden',
      },
      header: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: [token('spacing.md'), token('spacing.lg')],
        borderBottomWidth: token('borderWidths.hairline'),
        borderBottomStyle: 'solid',
        borderBottomColor: token('colors.line'),
      },
      title: {
        margin: token('spacing.zero'),
        fontSize: token('fontSizes.title'),
      },
      body: { padding: token('spacing.lg') },
      footer: {
        display: 'flex',
        justifyContent: 'flex-end',
        padding: [token('spacing.md'), token('spacing.lg')],
        backgroundColor: token('colors.quiet'),
      },
    },
    variants: {},
  },
  notice: {
    base: {
      display: 'grid',
      gridTemplateColumns: ['$resource', 'notice'],
      alignItems: 'start',
      gap: token('spacing.sm'),
      padding: token('spacing.md'),
      borderWidth: token('borderWidths.hairline'),
      borderStyle: 'solid',
      borderRadius: token('radii.control'),
    },
    variants: {
      tone: {
        info: {
          borderColor: {
            base: token('colors.infoLine'),
            forcedColors: token('colors.systemText'),
          },
          backgroundColor: token('colors.wash'),
        },
        danger: {
          borderColor: {
            base: token('colors.dangerLine'),
            forcedColors: token('colors.systemText'),
          },
          color: token('colors.dangerInk'),
          backgroundColor: token('colors.dangerWash'),
        },
      },
    },
    defaultVariants: { tone: 'info' },
  },
};

/** Approvals that only these eight pages need. */
export const propertyDomains = {
  alignItems: {
    values: [
      'center',
      'start',
      'flex-start',
      'flex-end',
      'stretch',
      'baseline',
    ],
  },
  animationDirection: { values: ['alternate'] },
  backgroundColor: { tokens: ['colors'], values: ['transparent'] },
  borderCollapse: { values: ['separate'] },
  borderInlineEndColor: { tokens: ['colors'], values: ['transparent'] },
  borderSpacing: { values: ['0'] },
  breakAfter: { values: ['avoid'] },
  breakInside: { values: ['avoid'] },
  captionSide: { values: ['top'] },
  columnCount: { values: [1, 2] },
  columnRuleColor: { tokens: ['colors'] },
  columnRuleStyle: { values: ['solid'] },
  columnRuleWidth: { tokens: ['borderWidths'] },
  display: {
    values: [
      'block',
      'inline',
      'inline-block',
      'flex',
      'inline-flex',
      'grid',
      'inline-grid',
      'none',
      'contents',
    ],
  },
  dominantBaseline: { values: ['middle'] },
  forcedColorAdjust: { values: ['none'] },
  height: { tokens: ['sizes'], values: ['auto'] },
  hyphens: { values: ['auto'] },
  imageRendering: { values: ['pixelated'] },
  lineBreak: { values: ['strict'] },
  marginInlineEnd: { tokens: ['spacing'], values: ['auto'] },
  marginInlineStart: { tokens: ['spacing'], values: ['auto'] },
  maxWidth: { tokens: ['sizes'], values: ['none'] },
  mixBlendMode: { values: ['multiply'] },
  objectFit: { values: ['cover', 'contain'] },
  objectPosition: { values: ['50% 30%'] },
  outlineColor: { tokens: ['colors'], values: ['currentColor'] },
  placeItems: { values: ['center'] },
  rubyPosition: { values: ['over'] },
  scrollMarginTop: { tokens: ['spacing'] },
  stroke: { tokens: ['colors'], values: ['currentColor'] },
  strokeLinecap: { values: ['round'] },
  strokeLinejoin: { values: ['round'] },
  strokeWidth: { values: [2] },
  tableLayout: { values: ['fixed'] },
  tabSize: { values: [2] },
  textAlign: { values: ['start', 'center', 'end', 'justify'] },
  textCombineUpright: { values: ['all'] },
  textDecorationThickness: { values: ['1px'] },
  textOrientation: { values: ['mixed'] },
  textRendering: { values: ['optimizeLegibility'] },
  textTransform: { values: ['uppercase'] },
  textUnderlineOffset: { values: ['3px'] },
  textWrap: { values: ['balance', 'pretty'] },
  transitionProperty: {
    values: ['backgroundColor', 'backgroundColor, borderColor'],
  },
  transitionTimingFunction: { values: ['ease-in-out'] },
  unicodeBidi: { values: ['isolate'] },
  vectorEffect: { values: ['non-scaling-stroke'] },
  verticalAlign: { values: ['middle'] },
  whiteSpace: { values: ['nowrap', 'pre', 'pre-line'] },
  width: { tokens: ['sizes'], values: ['max-content'] },
  writingMode: { values: ['vertical-rl'] },
};

/** What Safari or Firefox lacks at the floor of the default targets. */
export const webEnhancements = [
  {
    // Used under forced-colors. The policy names the token as the diagnostic
    // prints it.
    feature: 'value:token(colors.systemMark)/mark',
    fallback: {
      kind: 'degrade',
      note: 'Safari has neither Mark nor forced colors',
    },
  },
  {
    feature: 'combination:selector:::marker+property:font-weight',
    fallback: { kind: 'degrade', note: 'Safari keeps the weight of the item' },
  },
  {
    feature: 'value:break-after/avoid',
    fallback: { kind: 'degrade', note: 'a heading may end a printed page' },
  },
  {
    feature: 'value:text-wrap/pretty',
    fallback: { kind: 'degrade', note: 'the lines break as without it' },
  },
];
