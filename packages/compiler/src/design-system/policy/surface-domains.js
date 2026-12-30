/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - catalog data of the border, outline, column-rule and table
 * rows that no design system has by default (CE-05.1). `descriptors.js` builds
 * one row from each entry. It has no import, so the compat-data generator reads
 * the same names.
 *
 * Each row has no compiler default: it is admitted only when a definition
 * approves a member through `propertyDomains`. Its approvable values are the
 * keyword and numeric branches of `grammar`.
 *
 * Focus: no row here can turn the browser's focus ring off. `outlineStyle`
 * has no `none` and no `hidden`, and it takes no CSS-wide keyword, nor does
 * the `outline` shorthand (`keepsRing`). The `outline` and `borderImage`
 * composite records are in `composite-forms.js`.
 */

export const SURFACE_ROWS = Object.freeze([
  {
    key: 'outlineStyle',
    grammar:
      'auto | dotted | dashed | solid | double | groove | ridge | inset | outset',
    family: 'outlines',
    keepsRing: true,
  },
  {
    key: 'outlineOffset',
    grammar: '<length>',
    family: 'outlines',
    tokens: ['spacing'],
    scalar: ['<length>', 1, 1],
  },
  {
    key: 'outline',
    grammar: "<'outline-width'> || <'outline-style'> || <'outline-color'>",
    family: 'outlines',
    longhands: ['outline-width', 'outline-style', 'outline-color'],
    keepsRing: true,
  },
  { key: 'borderCollapse', grammar: 'collapse | separate', family: 'tables' },
  {
    key: 'borderSpacing',
    grammar: '<length [0,\u221E]>',
    family: 'tables',
    tokens: ['spacing'],
    scalar: ['<length [0,\u221E]>', 1, 2],
  },
  // CE-14.1: the line between two columns. The `columnRule` shorthand resets
  // nothing else, so its longhands say all of it.
  {
    key: 'columnRuleWidth',
    grammar: '<length [0,\u221E]> | thin | medium | thick',
    family: 'multicol',
    tokens: ['borderWidths'],
    scalar: ['<length [0,\u221E]>', 1, 1],
  },
  {
    key: 'columnRuleStyle',
    grammar:
      'none | hidden | dotted | dashed | solid | double | groove | ridge | inset | outset',
    family: 'multicol',
  },
  {
    key: 'columnRuleColor',
    grammar: '<color>',
    family: 'multicol',
    colors: true,
  },
  {
    key: 'borderImageSource',
    grammar: 'none | <image>',
    family: 'border-images',
  },
  {
    key: 'borderImageSlice',
    grammar: '<number [0,\u221E]> | <percentage [0,\u221E]>',
    family: 'border-images',
  },
  {
    key: 'borderImageWidth',
    grammar: 'auto | <length-percentage [0,\u221E]> | <number [0,\u221E]>',
    family: 'border-images',
  },
  {
    key: 'borderImageOutset',
    grammar: '<length [0,\u221E]> | <number [0,\u221E]>',
    family: 'border-images',
  },
  {
    key: 'borderImageRepeat',
    grammar: 'stretch | repeat | round | space',
    family: 'border-images',
  },
  {
    key: 'borderImage',
    grammar:
      "<'border-image-source'> || <'border-image-slice'> || <'border-image-repeat'>",
    family: 'border-images',
    longhands: [
      'border-image-source',
      'border-image-slice',
      'border-image-width',
      'border-image-outset',
      'border-image-repeat',
    ],
  },
]);

/** The CSS names of these rows. */
export function surfacePropertyNames() {
  return SURFACE_ROWS.map(({ key }) =>
    key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  );
}
