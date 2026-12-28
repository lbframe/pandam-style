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
      systemText: { value: 'CanvasText' },
    },
    spacing: {
      zero: { value: '0' },
      xs: { value: '4px' },
      snug: { value: '6px' },
      sm: { value: '8px' },
      md: { value: '12px' },
      lg: { value: '16px' },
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
    },
    radii: { control: { value: '6px' }, round: { value: '50%' } },
    fontFamilies: { base: { value: 'system-ui, sans-serif' } },
    fontSizes: {
      sm: { value: '12px' },
      md: { value: '14px' },
      lg: { value: '18px' },
    },
    fontWeights: { strong: { value: '600' } },
    lineHeights: { base: { value: '1.5' } },
    durations: { pulse: { value: '2s' } },
    zIndices: { sticky: { value: '1' }, toast: { value: '10' } },
    transforms: { pressed: { value: 'translateY(1px)' } },
    borderWidths: { hairline: { value: '1px' }, focus: { value: '2px' } },
  },
  conditions: {
    hover: ':hover',
    active: ':active',
    focusVisible: ':focus-visible',
    currentPage: '[aria-current="page"]',
    narrow: '@media (max-width: 900px)',
    coarsePointer: '@media (pointer: coarse)',
    reducedMotion: '@media (prefers-reduced-motion: reduce)',
    forcedColors: '@media (forced-colors: active)',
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
  },
  recipes: {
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
    color: { tokens: ['colors'], values: ['inherit'] },
    cursor: { values: ['pointer'] },
    fill: { values: ['currentColor'] },
    gridColumn: { values: ['1 / -1'] },
    outlineOffset: { values: ['2px'] },
    outlineStyle: { values: ['solid'] },
    marginBlockStart: { tokens: ['spacing'], values: ['auto'] },
    overflow: { values: ['auto', 'hidden'] },
    overflowY: { values: ['auto'] },
    overscrollBehavior: { values: ['contain'] },
    scrollbarGutter: { values: ['stable'] },
    textDecorationLine: { values: ['none'] },
    textOverflow: { values: ['ellipsis'] },
    position: { values: ['sticky', 'fixed'] },
  },
};
