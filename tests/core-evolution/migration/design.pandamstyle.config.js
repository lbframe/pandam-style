/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The design system of the two migrated reference pages (CE-15.0).

import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'ce150-migration@1',
  tokens: {
    colors: {
      ink: { value: '#1f2421' },
      canvas: { value: '#f6f7f3' },
      paper: { value: '#ffffff' },
      sidebar: { value: '#eef1ea' },
      navHover: { value: '#e3e8dc' },
      navCurrent: { value: '#dce5d6' },
      line: { value: '#e3e6de' },
      accent: { value: '#3e563f' },
      online: { value: '#2f7d4b' },
      accentHover: { value: '#304431' },
      control: { value: '#b9c0b3' },
      controlHover: { value: '#8a9284' },
      muted: { value: '#697067' },
      quiet: { value: '#f4f6f0' },
      danger: { value: '#a83c37' },
      systemText: { value: 'CanvasText' },
      systemGray: { value: 'GrayText' },
      systemMark: { value: 'Mark' },
      // The next three serve src/Extras.jsx only.
      shade: { value: 'rgb(31 36 33 / 0.2)' },
      tint: { value: { default: '#eef1ea', narrow: '#dce5d6' } },
      panel: { value: '#ffffff' },
    },
    spacing: {
      zero: { value: '0' },
      xs: { value: '4px' },
      snug: { value: '6px' },
      sm: { value: '8px' },
      md: { value: '12px' },
      lg: { value: '16px' },
      xl: { value: '24px' },
    },
    sizes: {
      zero: { value: '0' },
      full: { value: '100%' },
      viewport: { value: '100vh' },
      dot: { value: '6px' },
      'icon-xs': { value: '14px' },
      'nav-item': { value: '32px' },
      'touch-target': { value: '44px' },
      'feed-item': { value: '64px' },
      sidebar: { value: '232px' },
      rail: { value: '76px' },
      titlebar: { value: '40px' },
      toast: { value: '420px' },
      control: { value: '36px' },
      textarea: { value: '72px' },
      check: { value: '24px' },
      checkbox: { value: '16px' },
      form: { value: '46ch' },
    },
    radii: { control: { value: '6px' }, round: { value: '50%' } },
    fontFamilies: {
      base: { value: 'system-ui, sans-serif' },
      code: { value: 'ui-monospace, monospace' },
    },
    fontSizes: {
      sm: { value: '12px' },
      md: { value: '14px' },
      lg: { value: '18px' },
      xl: { value: '20px' },
    },
    fontWeights: { strong: { value: '600' } },
    lineHeights: { base: { value: '1.5' } },
    letterSpacings: { code: { value: '0.04em' } },
    opacities: { disabled: { value: '0.6' } },
    durations: {
      pulse: { value: '2s' },
      spin: { value: '800ms' },
      spinReduced: { value: '2400ms' },
    },
    easings: { steady: { value: 'linear' } },
    zIndices: { sticky: { value: '1' }, toast: { value: '10' } },
    transforms: {
      pressed: { value: 'translateY(1px)' },
      turn: { value: 'rotate(360deg)' },
    },
    borderWidths: { hairline: { value: '1px' }, focus: { value: '2px' } },
  },
  themes: {
    dusk: { tokens: { colors: { panel: { value: '#1f2421' } } } },
  },
  conditions: {
    hover: ':hover',
    active: ':active',
    focusVisible: ':focus-visible',
    currentPage: '[aria-current="page"]',
    invalid: '[aria-invalid="true"]',
    readOnly: ':read-only',
    disabled: ':disabled, [aria-disabled="true"]',
    placeholder: '::placeholder',
    fileButton: '::file-selector-button',
    narrow: '@media (max-width: 900px)',
    coarsePointer: '@media (pointer: coarse)',
    reducedMotion: '@media (prefers-reduced-motion: reduce)',
    forcedColors: '@media (forced-colors: active)',
    moreContrast: '@media (prefers-contrast: more)',
  },
  resources: {
    shell: {
      kind: 'tracks',
      value: [token('sizes.sidebar'), { min: 0, max: '1fr' }],
    },
    'shell-rail': {
      kind: 'tracks',
      value: [token('sizes.rail'), { min: 0, max: '1fr' }],
    },
    'shell-rows': {
      kind: 'tracks',
      value: [token('sizes.titlebar'), { min: 0, max: '1fr' }],
    },
    pulse: {
      kind: 'keyframes',
      value: { from: { opacity: 1 }, to: { opacity: 0.4 } },
    },
    spin: {
      kind: 'keyframes',
      value: { to: { transform: token('transforms.turn') } },
    },
    raised: {
      kind: 'shadow',
      value: [
        {
          x: token('spacing.zero'),
          y: token('spacing.xs'),
          blur: token('spacing.md'),
          color: token('colors.shade'),
        },
      ],
    },
    sheen: {
      kind: 'gradient',
      value: [
        {
          direction: '90deg',
          colors: [token('colors.tint'), token('colors.panel')],
        },
      ],
    },
    focusRing: {
      kind: 'declarations',
      value: {
        _focusVisible: {
          outlineWidth: token('borderWidths.focus'),
          outlineStyle: 'solid',
          outlineColor: token('colors.accent'),
          outlineOffset: '2px',
        },
      },
    },
  },
  // `Mark` (colors.systemMark) under forced-colors. The policy takes the hashed
  // name of the token, which is the one that the diagnostic prints.
  enhancements: [
    {
      feature: 'value:--x1v26g0l/mark',
      fallback: {
        kind: 'degrade',
        note: 'Safari has neither Mark nor forced colors',
      },
    },
  ],
  recipes: {
    button: {
      base: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: token('spacing.sm'),
        minHeight: {
          base: token('sizes.control'),
          coarsePointer: token('sizes.touch-target'),
        },
        paddingInline: token('spacing.lg'),
        borderWidth: token('borderWidths.hairline'),
        borderStyle: 'solid',
        borderColor: {
          base: 'transparent',
          forcedColors: { disabled: token('colors.systemGray') },
        },
        borderRadius: token('radii.control'),
        color: {
          base: token('colors.paper'),
          forcedColors: { disabled: token('colors.systemGray') },
        },
        backgroundColor: {
          base: token('colors.accent'),
          hover: token('colors.accentHover'),
        },
        cursor: { base: 'pointer', disabled: 'not-allowed' },
        opacity: { disabled: token('opacities.disabled') },
        touchAction: 'manipulation',
        // `:active` is stronger than `:disabled`: the rest state is repeated.
        transform: {
          active: token('transforms.pressed'),
          disabled: { base: 'none', active: 'none' },
        },
        $use: ['$resource', 'focusRing'],
      },
      variants: {},
    },
    // The text of `body`, on the background of each page.
    page: {
      base: {
        margin: token('spacing.zero'),
        fontFamily: token('fontFamilies.base'),
        fontSize: token('fontSizes.md'),
        lineHeight: token('lineHeights.base'),
        color: token('colors.ink'),
      },
      variants: {
        surface: {
          canvas: { backgroundColor: token('colors.canvas') },
          paper: { backgroundColor: token('colors.paper') },
        },
      },
    },
  },
  propertyDomains: {
    WebkitAppRegion: { values: ['drag', 'no-drag'] },
    animationIterationCount: { values: ['infinite'] },
    accentColor: { tokens: ['colors'] },
    borderColor: {
      tokens: ['colors'],
      values: ['transparent', 'currentColor'],
    },
    borderStyle: { values: ['none', 'solid'] },
    borderTopColor: { tokens: ['colors'], values: ['transparent'] },
    color: { tokens: ['colors'], values: ['inherit'] },
    cursor: { values: ['pointer', 'not-allowed'] },
    fill: { values: ['currentColor'] },
    flexWrap: { values: ['wrap'] },
    fontFamily: { tokens: ['fontFamilies'], values: ['inherit'] },
    fontSize: { tokens: ['fontSizes'], values: ['inherit'] },
    fontWeight: { tokens: ['fontWeights'], values: ['inherit'] },
    gridColumn: { values: ['1 / -1'] },
    outlineOffset: { values: ['2px'] },
    outlineStyle: { values: ['solid'] },
    lineHeight: { tokens: ['lineHeights'], values: ['inherit'] },
    marginBlockStart: { tokens: ['spacing'], values: ['auto'] },
    overflow: { values: ['auto', 'hidden'] },
    overflowWrap: { values: ['anywhere'] },
    overflowY: { values: ['auto'] },
    overscrollBehavior: { values: ['contain'] },
    resize: { values: ['vertical'] },
    scrollbarGutter: { values: ['stable'] },
    textDecorationLine: { values: ['none'] },
    textOverflow: { values: ['ellipsis'] },
    touchAction: { values: ['manipulation'] },
    transform: { tokens: ['transforms'], values: ['none'] },
    userSelect: { values: ['none', 'all'] },
    position: { values: ['sticky', 'fixed'] },
  },
};
