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
 * value is `grammar-unsupported` and not a claim that CSS lacks it. A
 * `<custom-ident>` branch admits the identifiers a definition names.
 *
 * A row that takes tokens (CE-04.3) names their categories, the numeric
 * constraint of one value (`scalar`), the number of values (`count`) and the
 * keywords a token may hold (`identifiers`).
 *
 * A keyword that no pinned support statement records, and that came after its
 * property, is left out: it would pass every target in silence.
 */

// One keyword for each of align-*, justify-* and place-*: a `place*` row takes
// the keywords that both of its longhands take.
const SELF = 'center | start | end | flex-start | flex-end';
const SELF_POSITION = `${SELF} | self-start | self-end`;
const DISTRIBUTION = 'space-between | space-around | space-evenly | stretch';
const BASELINES = ['first baseline', 'last baseline'];
const OVERFLOW_SELF = '<overflow-position> <self-position>';

// CE-04.3 (#56): scrolling, overflow, tables, columns and containers.
const OVERFLOW = 'visible | hidden | clip | scroll | auto';
const OVERSCROLL = 'auto | contain | none';
const AXES = ['X', 'Y', 'Block', 'Inline'];
const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
const SNAP_AXES = ['x', 'y', 'block', 'inline', 'both'];
const SNAP_TYPES = SNAP_AXES.flatMap((axis) =>
  ['mandatory', 'proximity'].map((strictness) => `${axis} ${strictness}`),
);
const SNAP = ['none', 'start', 'end', 'center'];
// One value for both axes, or a different one for each.
const SNAP_PAIRS = SNAP.flatMap((block) =>
  SNAP.filter((inline) => inline !== block).map(
    (inline) => `${block} ${inline}`,
  ),
);
const BREAKS =
  'auto | avoid | avoid-page | page | left | right | recto | verso | avoid-column | column';

// #582: `auto` keeps the last size that the browser drew, before the one given.
const LAST_SIZE = 'auto [ none | <length [0,\u221E]> ]';
const intrinsicSize = (suffix, more) => ({
  key: `containIntrinsic${suffix}`,
  grammar: `none | <length [0,\u221E]> | ${LAST_SIZE}`,
  family: 'containment',
  tokens: ['sizes', 'spacing'],
  scalar: '<length [0,\u221E]>',
  ...more,
});

/** Grammar branch -> its reader, as those of `motion-domains.js`. */
export const LAYOUT_READERS = new Map([
  [
    LAST_SIZE,
    (value, { numeric }) => {
      const [first, size, ...others] = String(value).trim().split(/\s+/);
      const text =
        size?.toLowerCase() === 'none'
          ? 'none'
          : numeric('<length [0,\u221E]>', size ?? '');
      return first.toLowerCase() === 'auto' && text != null && others.length < 1
        ? { canonical: `auto ${text}` }
        : { rule: 'grammar-mismatch' };
    },
  ],
]);

const kebab = (key) =>
  key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** A shorthand over its two or four longhands, as `css` names. */
const over = (base, suffixes) => suffixes.map((s) => kebab(base + s));

/**
 * The eleven forms of `scrollMargin` or `scrollPadding`: the shorthand, its
 * sides, and the two logical pairs with their ends.
 */
function scrollBox(base, row) {
  const box = (suffix, count, longhands) => ({
    key: base + suffix,
    family: 'overflow-scroll',
    tokens: ['spacing'],
    count,
    ...row,
    ...(longhands == null ? {} : { longhands: over(base, longhands) }),
  });
  return [
    box('', 4, SIDES),
    ...SIDES.map((side) => box(side, 1)),
    ...['Block', 'Inline'].flatMap((axis) => [
      box(axis, 2, [`${axis}Start`, `${axis}End`]),
      box(`${axis}Start`, 1),
      box(`${axis}End`, 1),
    ]),
  ];
}

const keywordRow = (key, grammar, family = 'overflow-scroll') => ({
  key,
  grammar,
  family,
});

const SCROLL_ROWS = [
  ...AXES.map((axis) => keywordRow(`overflow${axis}`, OVERFLOW)),
  {
    key: 'overflowClipMargin',
    grammar: 'content-box | padding-box | border-box | <length [0,\u221E]>',
    family: 'overflow-scroll',
    tokens: ['spacing'],
    scalar: '<length [0,\u221E]>',
  },
  {
    ...keywordRow('overscrollBehavior', OVERSCROLL),
    longhands: over('overscrollBehavior', ['X', 'Y']),
  },
  ...AXES.map((axis) => keywordRow(`overscrollBehavior${axis}`, OVERSCROLL)),
  {
    ...keywordRow(
      'scrollSnapType',
      `none | ${SNAP_AXES.join(' | ')} | [ x | y | block | inline | both ] [ mandatory | proximity ]`,
    ),
    opaqueValues: SNAP_TYPES,
  },
  {
    ...keywordRow(
      'scrollSnapAlign',
      `${SNAP.join(' | ')} | [ none | start | end | center ]{2}`,
    ),
    opaqueValues: SNAP_PAIRS,
  },
  keywordRow('scrollSnapStop', 'normal | always'),
  {
    ...keywordRow('scrollbarGutter', 'auto | stable | stable && both-edges'),
    opaqueValues: ['stable both-edges'],
  },
  keywordRow('scrollBehavior', 'auto | smooth'),
  // #582. The two colors of a scrollbar are a `scrollbarColors` resource.
  keywordRow('overflowAnchor', 'auto | none'),
  keywordRow('scrollbarWidth', 'auto | thin | none'),
  keywordRow('scrollbarColor', 'auto | <color>{2}'),
  ...scrollBox('scrollMargin', { grammar: '<length>', scalar: '<length>' }),
  ...scrollBox('scrollPadding', {
    grammar: 'auto | <length-percentage [0,\u221E]>',
    scalar: '<length-percentage [0,\u221E]>',
    identifiers: ['auto'],
  }),
  keywordRow('tableLayout', 'auto | fixed', 'tables'),
  keywordRow('captionSide', 'top | bottom', 'tables'),
  keywordRow('emptyCells', 'show | hide', 'tables'),
  {
    ...keywordRow(
      'columns',
      'auto | <length [0,\u221E]> | <integer [1,\u221E]>',
      'multicol',
    ),
    longhands: ['column-width', 'column-count'],
  },
  keywordRow('columnCount', 'auto | <integer [1,\u221E]>', 'multicol'),
  {
    ...keywordRow('columnWidth', 'auto | <length [0,\u221E]>', 'multicol'),
    tokens: ['sizes', 'spacing'],
    scalar: '<length [0,\u221E]>',
    identifiers: ['auto'],
  },
  keywordRow('columnFill', 'auto | balance', 'multicol'),
  keywordRow('columnSpan', 'none | all', 'multicol'),
  keywordRow('breakBefore', BREAKS, 'fragmentation-print'),
  keywordRow('breakAfter', BREAKS, 'fragmentation-print'),
  keywordRow(
    'breakInside',
    'auto | avoid | avoid-page | avoid-column',
    'fragmentation-print',
  ),
  keywordRow('orphans', '<integer [1,\u221E]>', 'fragmentation-print'),
  keywordRow('widows', '<integer [1,\u221E]>', 'fragmentation-print'),
  keywordRow('containerType', 'normal | size | inline-size', 'containers'),
  keywordRow('containerName', 'none | <custom-ident>', 'containers'),
];

/**
 * The names that the two historical resolution modes replace by a physical
 * property, the wrong one in a vertical writing mode: refused there.
 */
export const PROPERTY_SPECIFICITY_ONLY = Object.freeze(
  new Set([
    'overflowBlock',
    'overflowInline',
    'scrollMarginBlockStart',
    'scrollMarginBlockEnd',
    'containIntrinsicBlockSize',
    'containIntrinsicInlineSize',
  ]),
);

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
  // #582: `footnote` and the page floats have no browser engine.
  {
    key: 'float',
    grammar: 'none | left | right | inline-start | inline-end',
    family: 'display-box',
  },
  {
    key: 'clear',
    grammar: 'none | left | right | both | inline-start | inline-end',
    family: 'display-box',
  },
  {
    key: 'zoom',
    grammar: '<number [0,\u221E]> | <percentage [0,\u221E]>',
    family: 'display-box',
  },
  {
    key: 'boxDecorationBreak',
    grammar: 'slice | clone',
    family: 'display-box',
  },
  // The name of a page: it breaks the print where the name changes.
  {
    key: 'page',
    grammar: 'auto | <custom-ident>',
    family: 'fragmentation-print',
  },
  intrinsicSize('Size', {
    longhands: over('containIntrinsic', ['Width', 'Height']),
  }),
  ...['Width', 'Height', 'BlockSize', 'InlineSize'].map((suffix) =>
    intrinsicSize(suffix),
  ),
  ...SCROLL_ROWS,
]);

/** #582: `[{ thumb, track }]`, two color tokens. */
function composeScrollbar(value, tools) {
  const [colors] = value;
  const keys =
    value.length === 1 && colors != null && typeof colors === 'object'
      ? Reflect.ownKeys(colors)
      : [];
  if (keys.length !== 2 || !keys.includes('thumb') || !keys.includes('track')) {
    tools.refuse([], 'scrollbar-colors');
    return null;
  }
  return ['thumb', 'track']
    .map((part) => tools.color(colors[part], ['0', part]))
    .join(' ');
}

export const LAYOUT_RESOURCE_KINDS = Object.freeze({
  scrollbarColors: {
    properties: ['scrollbarColor'],
    approved: ['scrollbarColor'],
    compose: composeScrollbar,
  },
});

/** The CSS names of these rows. */
export function layoutPropertyNames() {
  return LAYOUT_ROWS.map(({ key }) => kebab(key));
}
