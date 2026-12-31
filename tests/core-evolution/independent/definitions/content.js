/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

export default {
  systemId: 'content@1',
  tokens: {
    colors: {
      prose: { value: '#242b24' },
      paper: { value: '#ffffff' },
      wash: { value: '#edf2e8' },
      quiet: { value: '#f4f6f0' },
      rule: { value: '#e8ebe3' },
      infoLine: { value: '#c9d6c2' },
      muted: { value: '#697067' },
      accent: { value: '#3e563f' },
      accentHover: { value: '#304431' },
      link: { value: '#2f5b3a' },
      visited: { value: '#4b3a6b' },
    },
    spacing: {
      zero: { value: '0' },
      md: { value: '12px' },
      lg: { value: '16px' },
      xl: { value: '24px' },
      xxl: { value: '32px' },
      section: { value: '64px' },
    },
    sizes: { measure: { value: '62ch' }, 'title-measure': { value: '24ch' } },
    radii: { control: { value: '6px' }, pill: { value: '999px' } },
    fontFamilies: {
      prose: { value: 'Georgia, serif' },
      code: { value: 'ui-monospace, monospace' },
    },
    fontSizes: {
      dense: { value: '13px' },
      md: { value: '14px' },
      prose: { value: '17px' },
      heading: { value: '24px' },
      'display-compact': { value: '28px' },
      display: { value: '40px' },
    },
    fontWeights: { strong: { value: '600' } },
    lineHeights: { display: { value: '1.15' }, prose: { value: '1.6' } },
    letterSpacings: { eyebrow: { value: '0.08em' } },
    borderWidths: {
      hairline: { value: '1px' },
      ring: { value: '3px' },
      bar: { value: '4px' },
    },
  },
  conditions: {
    hover: ':hover',
    focusVisible: ':focus-visible',
    visited: ':visited',
    marker: '::marker',
    compact: '@media (max-width: 650px)',
    print: '@media print',
  },
  resources: {
    text: {
      kind: 'fontFeatures',
      value: [
        ['kern', 1],
        ['liga', 1],
      ],
    },
  },
  propertyDomains: {
    borderInlineStartStyle: { values: ['solid'] },
    breakAfter: { values: ['avoid'] },
    breakInside: { values: ['avoid'] },
    columnCount: { values: [1, 2] },
    columnRuleColor: { tokens: ['colors'] },
    columnRuleStyle: { values: ['solid'] },
    columnRuleWidth: { tokens: ['borderWidths'] },
    display: {
      values: ['flex', 'inline-flex', 'grid', 'inline-block', 'none'],
    },
    fontStyle: { values: ['italic'] },
    hyphens: { values: ['auto'] },
    listStyleType: { values: ['decimal'] },
    marginInlineEnd: { tokens: ['spacing'], values: ['auto'] },
    marginInlineStart: { tokens: ['spacing'], values: ['auto'] },
    maxWidth: { tokens: ['sizes'], values: ['none'] },
    outlineOffset: { values: ['3px'] },
    outlineStyle: { values: ['solid'] },
    overflowX: { values: ['auto'] },
    scrollMarginTop: { tokens: ['spacing'] },
    tabSize: { values: [2] },
    textAlign: { values: ['center'] },
    textDecorationLine: { values: ['none', 'underline'] },
    textDecorationThickness: { values: ['1px'] },
    textRendering: { values: ['optimizeLegibility'] },
    textTransform: { values: ['uppercase'] },
    textUnderlineOffset: { values: ['3px'] },
    textWrap: { values: ['balance', 'pretty'] },
    whiteSpace: { values: ['pre'] },
  },
  enhancements: [
    {
      feature: 'combination:selector:::marker+property:font-weight',
      fallback: { kind: 'degrade' },
    },
    { feature: 'value:break-after/avoid', fallback: { kind: 'degrade' } },
    { feature: 'value:text-wrap/pretty', fallback: { kind: 'degrade' } },
  ],
};
