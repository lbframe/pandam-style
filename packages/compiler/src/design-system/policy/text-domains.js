/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - catalog data of the text rows that no design system has by
 * default (CE-06.1). `descriptors.js` builds one row from each entry. It has
 * no import, so the compat-data generator reads the same names.
 *
 * Each row has no compiler default: it is admitted only when a definition
 * approves a member through `propertyDomains`. Its approvable values are the
 * keyword and numeric branches of `grammar`. A keyword that no pinned support
 * statement records is left out: it would pass every target in silence.
 *
 * A `bundle` is a composite form (CE-02.3) for a value that has no effect
 * alone. `sets` maps the value, or `<integer>` for any number, to the other
 * declarations it needs; all of them lower to one class in the row's conflict
 * slot. `property` names the declaration that carries the value, where it is
 * not the row's own CSS; an entry that sets it itself replaces the value.
 *
 * A condition adds rules and removes none, so every value a definition can
 * approve has an entry that declares over what the other values set, and a
 * bundle row takes no CSS-wide keyword. An entry of `revert` only gives back:
 * a mode without bundles writes its value alone.
 */

export const TEXT_ROWS = Object.freeze([
  {
    key: 'verticalAlign',
    grammar:
      'baseline | sub | super | top | text-top | middle | bottom | text-bottom | <length-percentage>',
    family: 'text-basic',
  },
  {
    key: 'whiteSpaceCollapse',
    grammar:
      'collapse | preserve | preserve-breaks | preserve-spaces | break-spaces',
    family: 'text-basic',
  },
  { key: 'textWrapMode', grammar: 'wrap | nowrap', family: 'text-basic' },
  {
    key: 'textWrap',
    grammar: 'wrap | nowrap | balance | stable | pretty',
    family: 'text-basic',
    longhands: ['text-wrap-mode', 'text-wrap-style'],
  },
  {
    key: 'textWrapStyle',
    grammar: 'auto | balance | stable | pretty',
    family: 'text-basic',
  },
  {
    key: 'wordBreak',
    grammar: 'normal | break-all | keep-all | break-word | auto-phrase',
    family: 'text-basic',
  },
  {
    key: 'overflowWrap',
    grammar: 'normal | break-word | anywhere',
    family: 'text-basic',
  },
  { key: 'hyphens', grammar: 'none | manual | auto', family: 'text-basic' },
  {
    key: 'textOverflow',
    grammar: 'clip | ellipsis',
    family: 'text-basic',
    // The ellipsis shows where one unwrapped line is clipped. `clip` gives
    // both back with `revert`, which leaves the element as without them:
    // `normal` would collapse the spaces of preformatted text.
    bundle: {
      sets: {
        ellipsis: { overflow: 'hidden', whiteSpace: 'nowrap' },
        clip: { overflow: 'revert', whiteSpace: 'revert' },
      },
    },
  },
  {
    key: 'textIndent',
    grammar: '<length-percentage>',
    family: 'text-basic',
    tokens: ['spacing'],
    scalar: '<length-percentage>',
  },
  {
    key: 'lineClamp',
    grammar: 'none | <integer [1,\u221E]>',
    family: 'text-basic',
    // The legacy clamp, which every target runs. `none` gives a block box
    // back: a `-webkit-box` without a clamp is a flex box in some engines.
    bundle: {
      property: 'WebkitLineClamp',
      sets: {
        '<integer>': {
          display: '-webkit-box',
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
        },
        // `initial` is `none` here: BCD records `none` only for the
        // unprefixed property, which no target runs.
        none: {
          display: 'block',
          overflow: 'visible',
          WebkitLineClamp: 'initial',
        },
      },
    },
  },
]);

/** CSS names of these rows and of what their bundles declare. */
export function textPropertyNames() {
  const keys = TEXT_ROWS.flatMap(({ key, bundle }) =>
    bundle == null
      ? [key]
      : [
          key,
          bundle.property ?? key,
          ...Object.values(bundle.sets).flatMap(Object.keys),
        ],
  );
  return [...new Set(keys)].map((key) =>
    key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  );
}
