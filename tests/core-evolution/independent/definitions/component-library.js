/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { token } from '@pandamstyle/compiler/config';

export default {
  systemId: 'component-library@1',
  tokens: {
    colors: {
      ink: { value: '#1f2421' },
      paper: { value: '#ffffff' },
      sidebar: { value: '#eef1ea' },
      quiet: { value: '#f4f6f0' },
      line: { value: '#e3e6de' },
      edge: { value: '#c4cabe' },
      rule: { value: '#e8ebe3' },
      danger: { value: '#a83c37' },
      neutralInk: { value: '#3b423a' },
      successInk: { value: '#1f5132' },
      successWash: { value: '#dcefe2' },
      warningInk: { value: '#6b4c12' },
      warningWash: { value: '#faf3e6' },
      action: { value: '#3e563f' },
      actionHover: { value: '#304431' },
      onAction: { value: '#ffffff' },
    },
    spacing: {
      zero: { value: '0' },
      sm: { value: '8px' },
      compact: { value: '10px' },
      md: { value: '12px' },
      lg: { value: '16px' },
      xl: { value: '24px' },
    },
    sizes: {
      badge: { value: '20px' },
      'control-sm': { value: '28px' },
      'control-md': { value: '36px' },
      'card-panel': { value: '320px' },
    },
    radii: {
      control: { value: '6px' },
      card: { value: '12px' },
      pill: { value: '999px' },
    },
    fontFamilies: { base: { value: 'system-ui, sans-serif' } },
    fontSizes: {
      sm: { value: '12px' },
      md: { value: '14px' },
      title: { value: '16px' },
    },
    fontWeights: { strong: { value: '600' } },
    lineHeights: { base: { value: '1.5' } },
    durations: { quick: { value: '120ms' } },
    borderWidths: { hairline: { value: '1px' }, focus: { value: '2px' } },
  },
  themes: {
    dark: {
      tokens: {
        colors: {
          action: { value: '#9cc59f' },
          actionHover: { value: '#9cc59f' },
          onAction: { value: '#13200f' },
        },
      },
    },
  },
  conditions: { hover: ':hover', focusVisible: ':focus-visible' },
  resources: {
    'card-rows': { kind: 'tracks', value: ['auto', '1fr', 'auto'] },
  },
  recipes: {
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
        _focusVisible: {
          outlineWidth: token('borderWidths.focus'),
          outlineStyle: 'solid',
          outlineColor: token('colors.action'),
          outlineOffset: '2px',
        },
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
  },
  propertyDomains: {
    borderStyle: { values: ['solid'] },
    cursor: { values: ['pointer'] },
    flexWrap: { values: ['wrap'] },
    outlineOffset: { values: ['2px'] },
    outlineStyle: { values: ['solid'] },
    overflow: { values: ['hidden'] },
    transitionProperty: { values: ['backgroundColor, borderColor'] },
    transitionTimingFunction: { values: ['ease-in-out'] },
    whiteSpace: { values: ['nowrap'] },
  },
};
