/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - catalog data of the layout rows that no design system has by
 * default (CE-04.1). `descriptors.js` builds one row from each entry. It has
 * no import, so the compat-data generator reads the same names.
 *
 * Each row has no compiler default: it is admitted only when a definition
 * approves a member through `propertyDomains`. Its approvable values are the
 * keyword and numeric branches of `grammar`, plus `opaqueValues`. A branch
 * that names CSS the compiler does not admit stays opaque, so approving such a
 * value is `grammar-unsupported` and not a claim that CSS lacks it.
 */

// One keyword for each of align-*, justify-* and place-*: a `place*` row takes
// the keywords that both of its longhands take.
const SELF = 'center | start | end | flex-start | flex-end';
const SELF_POSITION = `${SELF} | self-start | self-end`;
const DISTRIBUTION = 'space-between | space-around | space-evenly | stretch';
const BASELINES = ['first baseline', 'last baseline'];
const OVERFLOW_SELF = '<overflow-position> <self-position>';

export const LAYOUT_ROWS = Object.freeze([
  {
    key: 'visibility',
    grammar: 'visible | hidden | collapse',
    family: 'display-box',
  },
  {
    key: 'contentVisibility',
    grammar: 'visible | auto | hidden',
    family: 'containment',
  },
  {
    key: 'contain',
    grammar:
      'none | strict | content | size | inline-size | layout | style | paint | [ size | inline-size ] || layout || style || paint',
    family: 'containment',
  },
  { key: 'isolation', grammar: 'auto | isolate', family: 'position' },
  { key: 'flexWrap', grammar: 'nowrap | wrap | wrap-reverse', family: 'flex' },
  { key: 'order', grammar: '<integer>', family: 'flex' },
  {
    key: 'alignContent',
    grammar: `normal | ${SELF} | ${DISTRIBUTION} | baseline | <baseline-position> | <overflow-position> <content-position>`,
    family: 'alignment',
    opaqueValues: BASELINES,
  },
  {
    key: 'justifyItems',
    grammar: `normal | stretch | baseline | ${SELF_POSITION} | left | right | ${OVERFLOW_SELF} | legacy && [ left | right | center ]`,
    family: 'alignment',
  },
  {
    key: 'justifySelf',
    grammar: `auto | normal | stretch | baseline | ${SELF_POSITION} | left | right | ${OVERFLOW_SELF}`,
    family: 'alignment',
  },
  {
    key: 'placeItems',
    grammar: `normal | stretch | baseline | ${SELF_POSITION} | <'align-items'> <'justify-items'>`,
    family: 'alignment',
    longhands: ['align-items', 'justify-items'],
  },
  {
    key: 'placeContent',
    grammar: `normal | ${SELF} | ${DISTRIBUTION} | <'align-content'> <'justify-content'>`,
    family: 'alignment',
    longhands: ['align-content', 'justify-content'],
  },
  {
    key: 'placeSelf',
    grammar: `auto | normal | stretch | baseline | ${SELF_POSITION} | <'align-self'> <'justify-self'>`,
    family: 'alignment',
    longhands: ['align-self', 'justify-self'],
  },
]);

/** The CSS names of these rows. */
export function layoutPropertyNames() {
  return LAYOUT_ROWS.map(({ key }) =>
    key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  );
}
